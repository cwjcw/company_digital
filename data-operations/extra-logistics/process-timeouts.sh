#!/usr/bin/env bash
# Sole n8n/operator entry; this script never installs or enables a schedule.
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"
mode="${1:-DUE}"
execution_id="${2:-}"
task_tenant="${KDOS_ABNORMAL_TIMEOUT_TENANT_ID:-KAINAN}"
case "$mode" in DUE|REPORT_INTERRUPTED) ;; *) echo EXTRA_LOGISTICS_TIMEOUT_COMMAND_INVALID >&2; exit 2;; esac
[[ "$task_tenant" =~ ^[a-zA-Z0-9_-]{1,64}$ ]] || { echo EXTRA_LOGISTICS_TIMEOUT_COMMAND_INVALID >&2; exit 2; }
if [[ -n "$execution_id" && ! "$execution_id" =~ ^[0-9]{1,20}$ ]]; then echo EXTRA_LOGISTICS_TIMEOUT_COMMAND_INVALID >&2; exit 2; fi
log_dir="$ROOT/outputs/logs/$(TZ=Asia/Shanghai date +%F)/extra-logistics-timeout"
mkdir -p "$log_dir" "$ROOT/data/locks"
chmod 700 "$log_dir"
stamp="$(TZ=Asia/Shanghai date +%Y%m%dT%H%M%S%z)"
log="$log_dir/$stamp-${mode,,}-01.log"
exec 9>"$ROOT/data/locks/extra-logistics-timeout.lock"
if ! flock -n 9; then echo EXTRA_LOGISTICS_TIMEOUT_ALREADY_RUNNING >&2; exit 75; fi
printf 'mode=%s\n' "$mode" >"$log"
chmod 600 "$log"
set +e
timeout --signal=TERM --kill-after=10s 150 docker compose exec -T -e "KDOS_ABNORMAL_TIMEOUT_TENANT_ID=$task_tenant" api \
  timeout --signal=TERM --kill-after=10s 120 node dist/extra-logistics-timeout-cli.js "$mode" "$execution_id" >>"$log" 2>&1
status=$?
set -e
if (( status != 0 )); then
  printf 'status=FAILED exit=%s\n' "$status" >>"$log"
  timeout --signal=TERM --kill-after=10s 60 docker compose exec -T -e "KDOS_ABNORMAL_TIMEOUT_TENANT_ID=$task_tenant" api \
    timeout --signal=TERM --kill-after=10s 40 node dist/extra-logistics-timeout-cli.js REPORT_INTERRUPTED "$execution_id" >>"$log" 2>&1 || true
  printf 'EXTRA_LOGISTICS_TIMEOUT_FAILED log=%s\n' "$log" >&2
  exit "$status"
fi
printf 'status=COMPLETED\n' >>"$log"
printf 'EXTRA_LOGISTICS_TIMEOUT_COMPLETED log=%s\n' "$log"
