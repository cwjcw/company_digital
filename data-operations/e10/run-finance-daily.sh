#!/usr/bin/env bash
# One daily orchestration entry. All data writes and delivery remain in KDOS.
set -Eeuo pipefail
cd /data/automation/code/work/PMC/knweb
mode="${1:---run}"
case "$mode" in --run|--update-only) ;; *) echo 'Usage: run-finance-daily.sh [--run|--update-only]' >&2; exit 64 ;; esac
exec 8>/tmp/kdos-finance-daily.lock
flock -n 8 || { echo 'Finance daily orchestration already running' >&2; exit 75; }

validate_result() {
  python3 -c '
import json, sys
try:
    result = json.loads([line for line in sys.stdin.read().splitlines() if line.strip()][-1])
    if result.get("status") != "SUCCESS": raise ValueError("unsuccessful task")
    allowed=("id","taskName","businessDate","status","alreadyCompleted","rawOrderRunId","movementRunId","attempts","maxAttempts","retryDelaySeconds","changedCount","enqueued","skipped","completedAt","lastSuccessfulSyncAt")
    print(json.dumps({key: result.get(key) for key in allowed if key in result}))
except (ValueError, IndexError, AttributeError):
    sys.exit("Finance daily stage did not return SUCCESS; inspect the task run history")
'
}

# Never send a summary after a failed/incomplete update, even if a command exits 0.
if ! update_output="$(bash data-operations/e10/sync-finance-movements.sh INCREMENTAL)"; then
  if [[ -n "$update_output" ]]; then printf '%s\n' "$update_output" | tail -n 1; else printf '%s\n' '{"status":"FAILED","code":"FINANCE_SYNC_COMMAND_FAILED"}'; fi
  exit 1
fi
update_result="$(printf '%s\n' "$update_output" | validate_result)"
if [[ "$mode" == --update-only ]]; then
  summary_result='{"enqueued":0,"skipped":"UPDATE_ONLY_NO_NOTIFICATION"}'
else
  summary_max_attempts="${FINANCE_SUMMARY_MAX_ATTEMPTS:-4}"
  summary_retry_delay="${FINANCE_SUMMARY_RETRY_DELAY_SECONDS:-300}"
  [[ "$summary_max_attempts" =~ ^[1-4]$ && "$summary_retry_delay" =~ ^[1-9][0-9]{0,3}$ ]] || { echo '{"status":"FAILED","code":"FINANCE_SUMMARY_RETRY_CONFIGURATION_INVALID"}'; exit 1; }
  summary_result=''
  for ((summary_attempt=1; summary_attempt<=summary_max_attempts; summary_attempt++)); do
    if summary_output="$(timeout 120s bash data-operations/e10/push-finance-monthly-summary.sh)" && summary_result="$(printf '%s\n' "$summary_output" | validate_result)"; then
      break
    fi
    summary_result=''
    if (( summary_attempt < summary_max_attempts )); then sleep "$summary_retry_delay"; fi
  done
  if [[ -z "$summary_result" ]]; then
    failure_json="$(python3 - "$summary_attempt" "$summary_max_attempts" "$summary_retry_delay" "$update_result" <<'PY'
import datetime,json,sys
from zoneinfo import ZoneInfo
attempts,maximum,delay=map(int,sys.argv[1:4]);update=json.loads(sys.argv[4])
print(json.dumps({"businessDate":datetime.datetime.now(ZoneInfo("Asia/Shanghai")).date().isoformat(),"stage":"SUMMARY_ENQUEUE","code":"FINANCE_SUMMARY_ENQUEUE_FAILED","attempts":attempts,"maxAttempts":maximum,"retryDelaySeconds":delay,"lastSuccessfulSyncAt":update.get("lastSuccessfulSyncAt"),"publishedBalance":True,"publishedLedger":True,"watermarkAdvanced":True,"lineCount":None,"coverage":[]}))
PY
)"
    alert_result='{"status":"FAILED","reason":"ALERT_ENQUEUE_FAILED"}'
    if alert_output="$(printf '%s\n' "$failure_json" | timeout 120s bash data-operations/e10/push-finance-monthly-summary.sh --record-failure)"; then alert_result="$(printf '%s\n' "$alert_output" | tail -n 1)"; fi
    python3 - "$failure_json" "$alert_result" <<'PY'
import json,sys
failure,alert=map(json.loads,sys.argv[1:]);print(json.dumps({"status":"FAILED",**failure,"normalSummary":"NOT_GENERATED","failureAlert":alert},ensure_ascii=False))
PY
    exit 1
  fi
fi
python3 - "$update_result" "$summary_result" <<'PY'
import datetime, json, sys
update, summary = map(json.loads, sys.argv[1:])
print(json.dumps({"status": "SUCCESS", "taskName":update.get("taskName"),"businessDate":update.get("businessDate"),
                  "updateRunId": update.get("movementRunId",update.get("id")),"alreadyCompleted":update.get("alreadyCompleted",False),
                  "rawOrderRunId":update.get("rawOrderRunId"),"movementRunId":update.get("movementRunId"),
                  "attempts":update.get("attempts"),"changedCount": update.get("changedCount",0), "enqueued": summary.get("enqueued") or 0,
                  "maxAttempts":update.get("maxAttempts"),"retryDelaySeconds":update.get("retryDelaySeconds"),"lastSuccessfulSyncAt":update.get("lastSuccessfulSyncAt"),
                  "skipped": summary.get("skipped"),
                  "completedAt": datetime.datetime.now(datetime.timezone.utc).isoformat()}))
PY
