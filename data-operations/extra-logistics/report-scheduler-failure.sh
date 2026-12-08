#!/usr/bin/env bash
# Invoked only by the two new workflows' Error Trigger, never a schedule.
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"
job="${1:-}"; execution_id="${2:-}"
case "$job" in KdosAbnormalTimeoutV1|KdosSalesDeliveriesDailyV1) ;; *) exit 2;; esac
[[ "$execution_id" =~ ^[0-9]{1,20}$ ]] || exit 2
log_dir="$ROOT/outputs/logs/$(TZ=Asia/Shanghai date +%F)/abnormal-scheduler-failure"
mkdir -p "$log_dir"; chmod 700 "$log_dir"
log="$log_dir/$(TZ=Asia/Shanghai date +%Y%m%dT%H%M%S%z)-report-01.log"
touch "$log"; chmod 600 "$log"
if timeout --signal=TERM --kill-after=10s 60 docker compose exec -T -e KDOS_ABNORMAL_TIMEOUT_TENANT_ID=KAINAN api node dist/extra-logistics-timeout-cli.js REPORT_SCHEDULER "$job" "$execution_id" >"$log" 2>&1; then
  echo KDOS_SCHEDULER_FAILURE_RECORDED
else
  echo KDOS_SCHEDULER_FAILURE_REPORT_FAILED >&2; exit 1
fi
