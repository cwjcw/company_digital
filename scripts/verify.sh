#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

python_runner() {
  if [[ -n "${KDOS_PYTHON:-}" ]]; then
    printf '%s\n' "$KDOS_PYTHON"
  elif [[ -x /data/automation/code/work/basci/basic_code/.venv/bin/python ]]; then
    # ERP reader tests import the same pytds-backed shared SQL Server adapter
    # used by production scripts. Never read its .env during unit tests.
    printf '%s\n' /data/automation/code/work/basci/basic_code/.venv/bin/python
  else
    command -v python3
  fi
}

usage() {
  cat <<'USAGE'
用法：
  scripts/verify.sh quick <web|api|contracts|tplus|erp-python|wecom-python> <相对测试文件路径>
  scripts/verify.sh full
  scripts/verify.sh release

quick只运行指定文件的lint/测试及对应模块类型检查；full顺序运行完整本地验证；
release要求main、工作区干净且GitHub main同步，完成full后执行生产版本回退保护预检。
USAGE
}

require_node24() {
  local major
  major="$(node -p 'Number(process.versions.node.split(".")[0])')"
  if (( major < 24 )); then
    echo "错误：验证要求Node.js 24或更高版本，当前为 $(node --version)。" >&2
    return 1
  fi
  if [[ "$(pnpm --version)" != "11.20.0" ]]; then
    echo "错误：项目锁定pnpm 11.20.0，当前为 $(pnpm --version)。" >&2
    return 1
  fi
}

quick() {
  local scope="${1:-}" target="${2:-}"
  [[ -n "$scope" && -n "$target" ]] || { usage >&2; return 2; }
  require_node24
  case "$scope" in
    web)
      [[ -f "apps/web/$target" ]] || { echo "Web目标文件不存在：apps/web/$target" >&2; return 2; }
      pnpm --filter @tracker/web exec eslint "$target"
      pnpm --filter @tracker/web exec vitest run "$target"
      pnpm --filter @tracker/web typecheck
      ;;
    api)
      [[ -f "apps/api/$target" ]] || { echo "API目标文件不存在：apps/api/$target" >&2; return 2; }
      pnpm --filter @tracker/api exec eslint "$target"
      pnpm --filter @tracker/api exec jest --runInBand --runTestsByPath "$target"
      pnpm --filter @tracker/api typecheck
      ;;
    contracts)
      [[ -f "packages/contracts/$target" ]] || { echo "Contracts目标文件不存在：packages/contracts/$target" >&2; return 2; }
      pnpm --filter @kdos/contracts lint
      pnpm --filter @kdos/contracts exec vitest run "$target"
      pnpm --filter @kdos/contracts typecheck
      ;;
    tplus)
      [[ -f "data-operations/tplus/$target" ]] || { echo "T+目标文件不存在：data-operations/tplus/$target" >&2; return 2; }
      node --test "data-operations/tplus/$target"
      ;;
    erp-python)
      [[ -f "$target" ]] || { echo "Python目标文件不存在：$target" >&2; return 2; }
      "$(python_runner)" -m unittest discover -s "$(dirname "$target")" -p "$(basename "$target")"
      ;;
    wecom-python)
      [[ -f "$target" ]] || { echo "Python目标文件不存在：$target" >&2; return 2; }
      "$(python_runner)" -m unittest discover -s "$(dirname "$target")" -p "$(basename "$target")"
      ;;
    *) usage >&2; return 2 ;;
  esac
}

run_isolated_postgres() {
  local container="${KDOS_TEST_POSTGRES_CONTAINER:-kdos-mps-due-rollup-test}"
  if ! command -v docker >/dev/null 2>&1 || ! docker inspect "$container" >/dev/null 2>&1; then
    echo "错误：缺少8个 network=none PostgreSQL集成套件要求的专用测试容器 $container。" >&2
    echo "完整验证覆盖不完整；请按 docs/operations/TESTING.md 恢复隔离容器后重试。" >&2
    return 1
  fi

  local network tmpfs ports mounts
  network="$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$container")"
  tmpfs="$(docker inspect -f '{{json .HostConfig.Tmpfs}}' "$container")"
  ports="$(docker inspect -f '{{json .NetworkSettings.Ports}}' "$container")"
  mounts="$(docker inspect -f '{{range .Mounts}}{{.Source}}={{.Destination}} {{end}}' "$container")"
  [[ "$network" == "none" ]] || { echo "拒绝运行PG集成：$container 网络模式不是none。" >&2; return 1; }
  [[ "$tmpfs" == *"/var/lib/postgresql"* ]] || { echo "拒绝运行PG集成：$container PostgreSQL数据目录不是tmpfs。" >&2; return 1; }
  [[ "$ports" == "{}" || "$ports" == "null" ]] || { echo "拒绝运行PG集成：$container 暴露了端口。" >&2; return 1; }
  [[ "$mounts" == *"$ROOT/test/mps_sync_reliability/pg_socket=/test/mps_sync_reliability/pg_socket"* ]] || { echo "拒绝运行PG集成：同步可靠性socket不是仓库专用测试挂载。" >&2; return 1; }
  [[ "$mounts" == *"$ROOT/test/monthly_base_generation/pg_socket=/test/monthly_base_generation/pg_socket"* ]] || { echo "拒绝运行PG集成：基础计划socket不是仓库专用测试挂载。" >&2; return 1; }

  docker exec "$container" pg_isready -h /test/mps_sync_reliability/pg_socket -U postgres -d postgres
  docker exec "$container" pg_isready -h /test/monthly_base_generation/pg_socket -U postgres -d postgres
  if [[ "$(docker exec "$container" psql -h /test/mps_sync_reliability/pg_socket -U postgres -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='mps_sync_1a_test'")" != "1" ]]; then
    echo "在已验证隔离容器中初始化合成MPS测试数据库 mps_sync_1a_test。"
    docker exec "$container" createdb -h /test/mps_sync_reliability/pg_socket -U postgres mps_sync_1a_test
  fi

  local -a reliability_specs=(
    src/modules/admin/table-permission-group.postgres.spec.ts
    src/modules/finance/finance-orders.protocol.postgres.spec.ts
    src/modules/master-plan-system/master-plan.fact-protection.postgres.spec.ts
    src/modules/master-plan-system/master-plan.lifecycle-sql.postgres.spec.ts
    src/modules/master-plan-system/master-plan.lifecycle.postgres.spec.ts
    src/modules/master-plan-system/master-plan.monthly-base-lookup.postgres.spec.ts
    src/modules/master-plan-system/master-plan.sync-runner.postgres.spec.ts
    src/modules/master-plan-system/review-due-date-independent.migration.postgres.spec.ts
  )
  if (( ${#reliability_specs[@]} )); then
    echo "运行专用network=none PostgreSQL上的同步可靠性集成测试（${#reliability_specs[@]}个套件）。"
    KDOS_SYNC_RELIABILITY_TEST_SOCKET="$ROOT/test/mps_sync_reliability/pg_socket" \
      pnpm --filter @tracker/api exec jest --runInBand --runTestsByPath "${reliability_specs[@]}"
  fi

  echo "==> 启动network=none临时PostgreSQL并运行剩余20个集成套件"
  "$ROOT/scripts/run-extended-postgres-integration.sh"
}

full() {
  require_node24
  echo "==> 全workspace lint"
  pnpm lint
  echo "==> 全workspace typecheck"
  pnpm typecheck
  echo "==> Contracts全量测试"
  pnpm --filter @kdos/contracts test
  echo "==> API全量测试（外部服务/数据库套件保持默认skip）"
  env -u KDOS_POSTGRES_INTEGRATION -u KDOS_SYNC_RELIABILITY_TEST_SOCKET \
    -u KDOS_MONTHLY_BASE_TEST_SOCKET -u KDOS_ABNORMAL_TEST_SOCKET -u ABNORMAL_V51_TEST_PG_SOCKET \
    -u KDOS_SUPERVISION_DELETE_TEST_SOCKET -u KDOS_EQUIPMENT_TEST_SOCKET \
    -u KDOS_ALLOCATION_COLUMN_REMOVAL_TEST_SOCKET -u PLM_TEST_SOCKET \
    -u RD_BOM_INDEX_TEST_SOCKET -u KDOS_LOGISTICS_LOCAL_TEST \
    pnpm --filter @tracker/api test
  echo "==> Web全量测试"
  pnpm --filter @tracker/web test
  echo "==> ERP同步Node测试"
  pnpm test:tplus-sync
  echo "==> ERP同步Python离线单元测试"
  local python_bin
  python_bin="$(python_runner)"
  "$python_bin" -m unittest discover -s data-operations/e10 -p 'test*.py'
  "$python_bin" -m unittest discover -s data-operations/tplus -p 'test*.py'
  "$python_bin" -m unittest discover -s data-operations/order-sync -p 'test*.py'
  "$python_bin" -m unittest discover -s data-operations/sales-deliveries -p 'test*.py'
  "$python_bin" -m unittest discover -s data-operations/extra-logistics -p 'test*.py'
  echo "==> 有明确network=none挂载的PostgreSQL集成测试"
  run_isolated_postgres
  echo "==> 全workspace build"
  pnpm build
  echo "==> diff检查"
  git diff --check
}

release() {
  "$ROOT/scripts/release-guard.sh" branch
  [[ -z "$(git status --porcelain --untracked-files=all)" ]] || {
    echo "错误：发布验证要求干净工作区；先提交正式改动和保留未跟踪文件。" >&2
    return 1
  }
  git fetch github main
  local local_sha remote_sha
  local_sha="$(git rev-parse main)"
  remote_sha="$(git rev-parse github/main)"
  [[ "$local_sha" == "$remote_sha" ]] || {
    echo "错误：本地main与GitHub main不一致（本地 $local_sha，远程 $remote_sha）。" >&2
    return 1
  }
  full
  "$ROOT/scripts/deploy.sh" preflight
}

case "${1:-}" in
  quick) shift; quick "$@" ;;
  full) full ;;
  release) release ;;
  *) usage >&2; exit 2 ;;
esac
