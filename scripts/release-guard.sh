#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

require_main() {
  local branch upstream ahead
  branch="$(git -C "$ROOT" branch --show-current)"
  if [[ "$branch" != main ]]; then
    echo "错误：KDOS 正式开发与部署必须在 main 分支（当前：${branch:-detached}）。" >&2
    return 1
  fi
  upstream="$(git -C "$ROOT" rev-parse --abbrev-ref --symbolic-full-name 'main@{upstream}' 2>/dev/null || true)"
  if [[ -z "$upstream" ]]; then
    echo "错误：main 未配置远端跟踪分支，无法确认正式代码已推送。" >&2
    return 1
  fi
  ahead="$(git -C "$ROOT" rev-list --count "$upstream..main")"
  if (( ahead > 0 )); then
    echo "错误：main 有 $ahead 个提交尚未推送到 $upstream；请完成 GitHub 同步后再开始正式开发。" >&2
    return 1
  fi
}

require_ancestor() {
  local deployed="$1" target="$2"
  [[ "$deployed" =~ ^[0-9a-f]{40}$ && "$target" =~ ^[0-9a-f]{40}$ ]] || {
    echo "错误：部署版本不可读，拒绝部署以避免覆盖未知版本。" >&2
    return 1
  }
  git -C "$ROOT" cat-file -e "$deployed^{commit}" 2>/dev/null || {
    echo "错误：当前生产版本 $deployed 不在本地 Git 历史中，拒绝部署。" >&2
    return 1
  }
  git -C "$ROOT" merge-base --is-ancestor "$deployed" "$target" || {
    echo "错误：目标版本不是当前生产版本的后代，拒绝回退部署（生产 $deployed，目标 $target）。" >&2
    return 1
  }
}

case "${1:-}" in
  branch) require_main ;;
  ancestor)
    [[ $# == 3 ]] || { echo "用法：$0 ancestor <deployed-sha> <target-sha>" >&2; exit 2; }
    require_ancestor "$2" "$3"
    ;;
  *) echo "用法：$0 {branch|ancestor <deployed-sha> <target-sha>}" >&2; exit 2 ;;
esac
