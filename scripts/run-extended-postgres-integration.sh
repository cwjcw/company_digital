#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
major="$(node -p 'Number(process.versions.node.split(".")[0])')"
if (( major < 24 )); then echo "PostgreSQL integration requires Node.js 24+" >&2; exit 1; fi
if [[ "$(pnpm --version)" != "11.20.0" ]]; then echo "PostgreSQL integration requires pnpm 11.20.0" >&2; exit 1; fi
command -v docker >/dev/null || { echo "Docker is required for isolated PostgreSQL integration" >&2; exit 1; }

run_id="${BASHPID}-$(date +%s)"
container="kdos-pg-integration-${run_id}"
mkdir -p /tmp/kdos-abnormal-pg
abnormal_socket="$(mktemp -d "/tmp/kdos-abnormal-pg/${run_id}.XXXXXX")"
rd_socket="$(mktemp -d "/tmp/rd-bom-waiting-integration-${run_id}.XXXXXX")"
monthly_socket_root="$(mktemp -d "/tmp/mb-${run_id}.XXXXXX")"
monthly_socket="$monthly_socket_root/test/monthly_base_generation/pg_socket"
mkdir -p "$monthly_socket"
v51_socket_root="$ROOT/test/abnormal-v51/i-${run_id}"
v51_socket="$v51_socket_root/pg_socket"
mkdir -p "$v51_socket"
task_log_dir="$ROOT/outputs/logs/$(TZ=Asia/Shanghai date +%F)/postgres-integration"
mkdir -p "$task_log_dir"
chmod 700 "$task_log_dir"
run_stamp="$(TZ=Asia/Shanghai date +%Y%m%dT%H%M%S%z)"
proxy_log="$task_log_dir/$run_stamp-pg-proxy-${BASHPID}-01.log"
integration_results="$task_log_dir/$run_stamp-jest-results-${BASHPID}-01.json"
chmod 0777 "$abnormal_socket" "$rd_socket" "$monthly_socket" "$v51_socket"
port=25440
proxy_pid=""
cleanup() {
  if [[ -n "$proxy_pid" ]]; then kill "$proxy_pid" >/dev/null 2>&1 || true; wait "$proxy_pid" >/dev/null 2>&1 || true; fi
  docker rm -f "$container" >/dev/null 2>&1 || true
  rm -rf -- "$abnormal_socket" "$rd_socket" "$monthly_socket_root" "$v51_socket_root"
}
trap cleanup EXIT INT TERM

if python3 -c 'import socket; s=socket.socket(); s.settimeout(.2); r=s.connect_ex(("127.0.0.1",25440)); s.close(); raise SystemExit(0 if r else 1)'; then :; else
  echo "Dedicated integration port 25440 is already in use; stop the conflicting local test service and retry." >&2
  exit 1
fi
echo "Starting a disposable PostgreSQL 18 container with network=none and a loopback-only Unix-socket bridge."
# The migration whitelist is a compiled operator CLI; build it from the exact
# source under test before preparing the disposable database (release builds run later).
pnpm --filter @tracker/api build
docker run -d --name "$container" --network none \
  --label kdos.test.integration=true \
  --tmpfs /var/lib/postgresql:rw,size=1g \
  -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=isolated-test-only \
  -v "$abnormal_socket:/test/abnormal" -v "$rd_socket:/test/rd" -v "$v51_socket:/test/abnormal-v51" \
  -v "$monthly_socket:/test/monthly_base_generation/pg_socket" \
  -v "$ROOT/test/supervision_delete/pg_socket:/test/supervision" \
  -v "$ROOT/test/equipment-register-dashboard-fix/pg_socket:/test/equipment" \
  postgres:18.4 -c unix_socket_directories=/var/run/postgresql,/test/abnormal,/test/abnormal-v51,/test/rd,/test/monthly_base_generation/pg_socket,/test/supervision,/test/equipment >/dev/null

for attempt in $(seq 1 60); do
  if docker exec "$container" pg_isready -h /test/abnormal -U postgres -d postgres >/dev/null 2>&1; then break; fi
  if (( attempt == 60 )); then echo "Disposable PostgreSQL did not become ready" >&2; exit 1; fi
  sleep 1
done

network_mode="$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$container")"
tmpfs="$(docker inspect -f '{{json .HostConfig.Tmpfs}}' "$container")"
ports="$(docker inspect -f '{{json .NetworkSettings.Ports}}' "$container")"
[[ "$network_mode" == "none" && "$tmpfs" == *"/var/lib/postgresql"* && ( "$ports" == "{}" || "$ports" == "null" ) ]] || {
  echo "Disposable PostgreSQL isolation check failed" >&2; exit 1;
}

PG_TEST_SOCKET="$abnormal_socket/.s.PGSQL.5432" node -e 'const net=require("node:net");const p=process.env.PG_TEST_SOCKET;net.createServer(client=>{const server=net.createConnection(p);client.pipe(server);server.pipe(client);client.on("error",()=>server.destroy());server.on("error",()=>client.destroy())}).listen(25440,"127.0.0.1")' >"$proxy_log" 2>&1 &
proxy_pid=$!
for attempt in $(seq 1 30); do
  if python3 -c 'import socket; s=socket.socket(); s.settimeout(.2); r=s.connect_ex(("127.0.0.1",25440)); s.close(); raise SystemExit(0 if r==0 else 1)'; then break; fi
  sleep .1
  if (( attempt == 30 )); then echo "Loopback-to-test-socket proxy did not start" >&2; exit 1; fi
done

export DATABASE_HOST=127.0.0.1 DATABASE_PORT="$port" DATABASE_USER=postgres DATABASE_PASSWORD=isolated-test-only
export DATABASE_NAME=kdos_mps_integration PGPASSWORD=isolated-test-only
export KDOS_DEFAULT_TENANT_CODE=KAINAN
node -e 'const {Client}=require("pg");(async()=>{const c=new Client({host:process.env.DATABASE_HOST,port:+process.env.DATABASE_PORT,user:process.env.DATABASE_USER,password:process.env.DATABASE_PASSWORD,database:"postgres"});await c.connect();await c.query("CREATE DATABASE kdos_mps_integration");await c.query("CREATE DATABASE monthly_base_test");await c.end()})().catch(e=>{console.error(e);process.exit(1)})'
node scripts/prepare-postgres-integration.mjs

if [[ "${KDOS_FINANCE_E2E_ONLY:-false}" == true ]]; then
  suite_paths=(src/modules/finance/finance-orders.protocol.postgres.spec.ts src/modules/finance/finance-daily-entry.postgres.spec.ts)
  echo "Running the two finance PostgreSQL contract/entry suites on the disposable migrated database."
else
  suite_paths=(
    src/modules/master-plan-system/master-plan.demand-links.postgres.spec.ts
    src/modules/master-plan-system/master-plan.demand-quantity.postgres.spec.ts
    src/modules/master-plan-system/master-plan.review-application.postgres.spec.ts
    src/modules/master-plan-system/master-plan.monthly-base.postgres.spec.ts
    src/modules/master-plan-system/master-plan.shipping-window.postgres.spec.ts
    src/modules/master-plan-system/master-plan.allocation-division-transfer.postgres.spec.ts
    src/modules/master-plan-system/master-plan.dashboard-gaps.postgres.spec.ts
    src/modules/master-plan-system/master-plan.order-progress.postgres.spec.ts
    src/modules/supervision/supervision.task-creation.postgres.spec.ts
    src/modules/supervision/supervision.delete.postgres.spec.ts
    src/modules/abnormal-cost/abnormal-cost.postgres.spec.ts
    src/modules/abnormal-responsibility/responsibility-history.postgres.spec.ts
    src/modules/extra-logistics/abnormal-expense-foundation.postgres.spec.ts
    src/modules/contact-sync/contact-sync.postgres.spec.ts
    src/data-operations/order-sync/sales-delivery-sync.postgres.spec.ts
    src/data-operations/order-sync/e10-inbound.postgres.spec.ts
    src/modules/marketing/logistics.postgres.spec.ts
    src/modules/rd/plm-progress.postgres.spec.ts
    src/modules/rd/rd-allocation-bom.postgres.spec.ts
    src/modules/rd/tplus-bom-sync.postgres.spec.ts
    src/modules/rd/rd-bom-master-index-sync.postgres.spec.ts
    src/modules/equipment/equipment-register-edit.postgres.spec.ts
    src/modules/finance/finance-orders.protocol.postgres.spec.ts
    src/modules/finance/finance-daily-entry.postgres.spec.ts
  )
  echo "Running the 24 PostgreSQL integration suites (including finance daily entry and real finance SQL contracts)."
fi
env -u DATABASE_URL \
  KDOS_POSTGRES_INTEGRATION=true \
  KDOS_SYNC_RELIABILITY_TEST_SOCKET="$ROOT/test/mps_sync_reliability/pg_socket" \
  KDOS_FINANCE_DAILY_ENTRY_TEST_SOCKET="$abnormal_socket" \
  KDOS_MONTHLY_BASE_TEST_SOCKET="$monthly_socket" \
  KDOS_SUPERVISION_DELETE_TEST_SOCKET="$ROOT/test/supervision_delete/pg_socket" \
  ABNORMAL_V51_TEST_PG_SOCKET="$v51_socket" \
  KDOS_ABNORMAL_TEST_SOCKET="$abnormal_socket" \
  PLM_TEST_SOCKET="$rd_socket" RD_BOM_INDEX_TEST_SOCKET="$rd_socket" \
  KDOS_EQUIPMENT_TEST_SOCKET="$ROOT/test/equipment-register-dashboard-fix/pg_socket" \
  KDOS_LOGISTICS_LOCAL_TEST=true KDOS_LOGISTICS_LOCAL_PORT="$port" \
  PGPASSWORD=isolated-test-only \
  pnpm --filter @tracker/api exec jest --runInBand --json --outputFile="$integration_results" --runTestsByPath \
    "${suite_paths[@]}"

node - "$integration_results" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const report = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const allExpected = [
  'master-plan.demand-links.postgres.spec.ts', 'master-plan.demand-quantity.postgres.spec.ts',
  'master-plan.review-application.postgres.spec.ts', 'master-plan.monthly-base.postgres.spec.ts',
  'master-plan.shipping-window.postgres.spec.ts', 'master-plan.allocation-division-transfer.postgres.spec.ts',
  'master-plan.dashboard-gaps.postgres.spec.ts', 'master-plan.order-progress.postgres.spec.ts',
  'supervision.task-creation.postgres.spec.ts', 'supervision.delete.postgres.spec.ts',
  'responsibility-history.postgres.spec.ts', 'abnormal-expense-foundation.postgres.spec.ts', 'contact-sync.postgres.spec.ts', 'sales-delivery-sync.postgres.spec.ts', 'e10-inbound.postgres.spec.ts',
  'abnormal-cost.postgres.spec.ts', 'logistics.postgres.spec.ts', 'plm-progress.postgres.spec.ts',
  'rd-allocation-bom.postgres.spec.ts', 'tplus-bom-sync.postgres.spec.ts',
  'rd-bom-master-index-sync.postgres.spec.ts', 'equipment-register-edit.postgres.spec.ts',
  'finance-orders.protocol.postgres.spec.ts', 'finance-daily-entry.postgres.spec.ts',
];
const expected = process.env.KDOS_FINANCE_E2E_ONLY === 'true'
  ? ['finance-orders.protocol.postgres.spec.ts', 'finance-daily-entry.postgres.spec.ts'] : allExpected;
const results = new Map(report.testResults.map(result => [path.basename(result.name), result.status]));
for (const name of expected) console.log(`${results.get(name) === 'passed' ? 'PASS' : 'NOT PASSED'} ${name}: ${results.get(name) ?? 'not discovered'}`);
const missing = expected.filter(name => results.get(name) !== 'passed');
if (report.numPassedTestSuites !== expected.length || missing.length) {
  console.error(`Expected ${expected.length} executed passing suites; missing or non-passing: ${missing.join(', ') || 'suite count mismatch'}`);
  process.exit(1);
}
NODE
