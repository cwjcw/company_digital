#!/usr/bin/env bash
# Sole operator/n8n entry. This file does not install or enable a schedule.
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"
mode="${1:-REFRESH}"
source_key="${2:-ALL}"
since="${3:-2026-01-01}"
task_tenant="${KDOS_SALES_DELIVERY_TENANT_ID:-KAINAN}"
case "$mode" in REFRESH|PROJECT) ;; *) echo 'SALES_DELIVERY_COMMAND_INVALID' >&2; exit 2;; esac
case "$source_key" in ALL|e10-main|tplus-kainan|tplus-kejia) ;; *) echo 'SALES_DELIVERY_COMMAND_INVALID' >&2; exit 2;; esac
[[ "$since" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ && "$task_tenant" =~ ^[a-zA-Z0-9_-]{1,64}$ ]] || { echo 'SALES_DELIVERY_COMMAND_INVALID' >&2; exit 2; }
log_dir="$ROOT/outputs/logs/$(TZ=Asia/Shanghai date +%F)/sales-delivery-sync"
mkdir -p "$log_dir" "$ROOT/data/locks"
chmod 700 "$log_dir"
stamp="$(TZ=Asia/Shanghai date +%Y%m%dT%H%M%S%z)"
log="$log_dir/$stamp-${mode,,}-01.log"
exec 9>"$ROOT/data/locks/sales-delivery-sync.lock"
if ! flock -n 9; then echo 'SALES_DELIVERY_ALREADY_RUNNING' >&2; exit 75; fi
printf 'mode=%s source=%s since=%s\n' "$mode" "$source_key" "$since" >"$log"
chmod 600 "$log"
# The inner timeout runs inside the container and signals the Node/Python
# process group. Killing only the host Docker client would leave a live owner.
set +e
timeout --signal=TERM --kill-after=30s 1950 docker compose exec -T -e "KDOS_SALES_DELIVERY_TENANT_ID=$task_tenant" api \
  timeout --signal=TERM --kill-after=30s 1800 node dist/sales-delivery-sync-cli.js "$mode" "$source_key" "$since" >>"$log" 2>&1
status=$?
set -e
if (( status != 0 )); then
  printf 'status=FAILED exit=%s\n' "$status" >>"$log"
  # Interrupted captures fail durably through Application Commands. Live gate
  # owners are left alone; old projections and all existing schedules survive.
  timeout --signal=TERM --kill-after=10s 150 docker compose exec -T -e "KDOS_SALES_DELIVERY_TENANT_ID=$task_tenant" api \
    timeout --signal=TERM --kill-after=10s 120 node dist/sales-delivery-sync-cli.js REPORT_INTERRUPTED "$source_key" >>"$log" 2>&1 || true
  printf 'SALES_DELIVERY_SYNC_FAILED log=%s\n' "$log" >&2
  exit "$status"
fi
printf 'status=COMPLETED\n' >>"$log"
printf 'SALES_DELIVERY_SYNC_COMPLETED log=%s\n' "$log"
