#!/usr/bin/env bash
set -Eeuo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/deploy-common.sh"

usage() {
  echo "用法：$0 {web|api|all|check|preflight}" >&2
}

assert_deployable_worktree() {
  local record path
  local -a blocked=()
  while IFS= read -r record; do
    [[ -z "$record" ]] && continue
    path="${record:3}"
    [[ "$path" == *" -> "* ]] && path="${path##* -> }"
    path="${path#\"}"; path="${path%\"}"
    [[ "$path" == outputs/* ]] || blocked+=("$record")
  done < <(git status --porcelain=v1 --untracked-files=all)
  if (( ${#blocked[@]} > 0 )); then
    echo "错误：工作区存在未提交的源码或配置修改，拒绝部署；只允许 outputs/** 记录文件有修改。" >&2
    printf '  %s\n' "${blocked[@]}" >&2
    return 1
  fi
}

assert_deployment_will_not_rollback() {
  local scope="$1" deployed
  case "$scope" in
    web) deployed="$(read_web_commit 2>/dev/null || true)" ;;
    api) deployed="$(read_api_commit 2>/dev/null || true)" ;;
    all)
      deployed="$(read_api_commit 2>/dev/null || true)"
      scripts/release-guard.sh ancestor "$deployed" "$REPOSITORY_HEAD"
      deployed="$(read_web_commit 2>/dev/null || true)"
      ;;
    *) echo "错误：未知部署范围 $scope" >&2; return 2 ;;
  esac
  scripts/release-guard.sh ancestor "$deployed" "$REPOSITORY_HEAD"
  if [[ "$scope" == api || "$scope" == all ]]; then assert_ai_worker_will_not_rollback; fi
}

wait_for_url() {
  local name="$1" url="$2"
  local attempt
  for attempt in $(seq 1 60); do
    if curl --fail --silent --show-error --max-time 5 "$url" >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  echo "错误：等待 $name 健康检查超时：$url" >&2
  return 1
}

json_field() {
  local field="$1"
  node -e '
    const field = process.argv[1].split(".");
    let input = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => { input += chunk; });
    process.stdin.on("end", () => {
      try {
        let value = JSON.parse(input);
        for (const key of field) value = value?.[key];
        if (typeof value !== "string" || value.length === 0) process.exit(2);
        process.stdout.write(value);
      } catch { process.exit(2); }
    });
  ' "$field"
}

read_web_commit() {
  curl --fail --silent --show-error --max-time 10 "$BASE_URL/build-info.json?deploy-check=$(date +%s)" | json_field commit
}

read_api_commit() {
  curl --fail --silent --show-error --max-time 10 "$BASE_URL/api/v1/health" | json_field version.commit
}

read_ai_worker_commit() {
  local worker_id
  worker_id="$("${COMPOSE[@]}" ps -q abnormal-ai-worker)"
  [[ -n "$worker_id" ]] || return 1
  docker exec "$worker_id" node -e 'process.stdout.write(process.env.KDOS_BUILD_SHA||"unknown")'
}

assert_ai_worker_will_not_rollback() {
  local worker_id deployed
  worker_id="$("${COMPOSE[@]}" ps -aq abnormal-ai-worker)"
  [[ -n "$worker_id" ]] || return 0
  deployed="$(read_ai_worker_commit)"
  scripts/release-guard.sh ancestor "$deployed" "$REPOSITORY_HEAD"
}

display_commit() {
  local value="$1"
  if [[ "$value" =~ ^[0-9a-f]{40}$ ]]; then printf '%s' "${value:0:7}"; else printf '%s' "$value"; fi
}

check_versions() {
  local scope="${1:-all}"
  local web_commit="not-checked" api_commit="not-checked" ai_commit="not-checked" consistent=true
  if [[ "$scope" == "all" || "$scope" == "web" ]]; then web_commit="$(read_web_commit 2>/dev/null || echo unavailable)"; fi
  if [[ "$scope" == "all" || "$scope" == "api" ]]; then api_commit="$(read_api_commit 2>/dev/null || echo unavailable)"; fi

  printf 'Repository HEAD : %s\n' "$(display_commit "$REPOSITORY_HEAD")"
  if [[ "$scope" == "all" || "$scope" == "web" ]]; then
    printf 'Web Build       : %s\n' "$(display_commit "$web_commit")"
    [[ "$web_commit" == "$REPOSITORY_HEAD" ]] || consistent=false
  fi
  if [[ "$scope" == "all" || "$scope" == "api" ]]; then
    printf 'API Build       : %s\n' "$(display_commit "$api_commit")"
    [[ "$api_commit" == "$REPOSITORY_HEAD" ]] || consistent=false
    ai_commit="$(read_ai_worker_commit 2>/dev/null || echo unavailable)"
    printf 'AI Worker Build : %s\n' "$(display_commit "$ai_commit")"
    [[ "$ai_commit" == "$REPOSITORY_HEAD" ]] || consistent=false
  fi
  if [[ "$consistent" == true ]]; then
    printf '\nSTATUS          : CONSISTENT\n'
    return 0
  fi
  printf '\nSTATUS          : MISMATCH\n' >&2
  return 1
}

build_services() {
  local compose_version bake_file build_status=0
  compose_version="$(docker compose version --short)"
  if [[ "${compose_version#v}" != 5.* ]]; then
    "${COMPOSE[@]}" build --build-arg "KDOS_BUILD_SHA=$REPOSITORY_HEAD" "$@"
    return
  fi
  # Compose 5 omits network.host from Bake's --allow flags. Use its exact
  # generated targets, granting host networking only when a target declares it.
  bake_file="$(mktemp /tmp/kdos-build-targets.XXXXXX.json)"
  if ! "${COMPOSE[@]}" build --build-arg "KDOS_BUILD_SHA=$REPOSITORY_HEAD" --print "$@" > "$bake_file"; then
    rm -f "$bake_file"
    return 1
  fi
  local -a bake_args=(--file "$bake_file" --load --allow "fs.read=$PROJECT_ROOT")
  if node -e 'const fs=require("fs"); const config=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); process.exit(Object.values(config.target??{}).some(t=>t.network==="host")?0:1)' "$bake_file"; then
    bake_args+=(--allow network.host)
  fi
  docker buildx bake "${bake_args[@]}" || build_status=$?
  rm -f "$bake_file"
  return "$build_status"
}

deploy_web() {
  assert_deployment_will_not_rollback web
  build_services web
  "${COMPOSE[@]}" up -d --no-deps web
  wait_for_url Web "$BASE_URL/health"
  wait_for_url "Web build info" "$BASE_URL/build-info.json"
  check_versions web
}

deploy_document_worker() {
  # Create the new internal network without recreating the retained PostgreSQL service.
  "${COMPOSE[@]}" up --no-start --no-deps document-worker
  local postgres_id network
  postgres_id="$("${COMPOSE[@]}" ps -q postgres)"
  network="$(docker inspect "$("${COMPOSE[@]}" ps -aq document-worker)" --format '{{range $name, $details := .NetworkSettings.Networks}}{{$name}}{{end}}')"
  [[ -n "$postgres_id" && -n "$network" ]] || { echo "Worker database network unavailable" >&2; return 1; }
  local attached alias_ready
  attached="$(docker inspect "$postgres_id" --format '{{json .NetworkSettings.Networks}}' | NETWORK_NAME="$network" node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>process.stdout.write(JSON.parse(s)[process.env.NETWORK_NAME]?"yes":"no"));')"
  alias_ready="$(docker inspect "$postgres_id" --format '{{json .NetworkSettings.Networks}}' | NETWORK_NAME="$network" node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>process.stdout.write(JSON.parse(s)[process.env.NETWORK_NAME]?.Aliases?.includes("postgres")?"yes":"no"));')"
  if [[ "$alias_ready" != yes ]]; then
    # Reattach only the new Worker network; the existing API network stays connected.
    [[ "$attached" == no ]] || docker network disconnect "$network" "$postgres_id"
    docker network connect --alias postgres "$network" "$postgres_id"
  fi
  "${COMPOSE[@]}" up -d --no-deps document-worker
  local attempt state
  for attempt in $(seq 1 60); do
    state="$(docker inspect "$("${COMPOSE[@]}" ps -q document-worker)" --format '{{.State.Health.Status}}')"
    [[ "$state" == healthy ]] && return 0
    sleep 1
  done
  echo "Document worker health check timed out" >&2
  return 1
}

deploy_ai_worker() {
  "${COMPOSE[@]}" up -d --no-deps abnormal-ai-worker
  local attempt state worker_id
  for attempt in $(seq 1 60); do
    worker_id="$("${COMPOSE[@]}" ps -q abnormal-ai-worker)"
    state="$(docker inspect "$worker_id" --format '{{.State.Health.Status}}' 2>/dev/null || true)"
    [[ "$state" == healthy ]] && return 0
    sleep 1
  done
  echo "Abnormal AI worker health check timed out" >&2
  return 1
}

deploy_api() {
  assert_deployment_will_not_rollback api
  build_services api document-worker abnormal-ai-worker
  "${COMPOSE[@]}" up -d --no-deps api
  wait_for_url API "$BASE_URL/api/v1/health"
  deploy_document_worker
  deploy_ai_worker
  check_versions api
}

deploy_all() {
  assert_deployment_will_not_rollback all
  build_services api web document-worker abnormal-ai-worker
  "${COMPOSE[@]}" up -d --no-deps api
  wait_for_url API "$BASE_URL/api/v1/health"
  "${COMPOSE[@]}" up -d --no-deps web
  wait_for_url Web "$BASE_URL/health"
  wait_for_url "Web build info" "$BASE_URL/build-info.json"
  wait_for_url API "$BASE_URL/api/v1/health"
  deploy_document_worker
  deploy_ai_worker
  check_versions all
}

main() {
  local command="${1:-}" web_port
  [[ "$command" =~ ^(web|api|all|check|preflight)$ ]] || { usage; return 2; }
  scripts/release-guard.sh branch
  require_safe_env
  assert_deployable_worktree
  REPOSITORY_HEAD="$(git rev-parse HEAD)"
  web_port="${WEB_PORT_OVERRIDE:-$(env_value WEB_PORT)}"
  BASE_URL="http://127.0.0.1:${web_port:-15172}"
  case "$command" in
    web) deploy_web ;;
    api) deploy_api ;;
    all) deploy_all ;;
    check)
      wait_for_url Web "$BASE_URL/health"
      wait_for_url API "$BASE_URL/api/v1/health"
      check_versions all
      ;;
    preflight)
      assert_deployment_will_not_rollback all
      printf 'Deployment preflight: main=%s, target=%s; production versions are ancestors.\n' "$(git branch --show-current)" "$(display_commit "$REPOSITORY_HEAD")"
      ;;
  esac
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then main "$@"; fi
