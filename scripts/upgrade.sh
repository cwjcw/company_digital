#!/usr/bin/env bash
set -Eeuo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/deploy-common.sh"
"$PROJECT_ROOT/scripts/deploy.sh" preflight
require_safe_env

"$PROJECT_ROOT/scripts/backup.sh"
repository_head="$(git rev-parse HEAD)"
"${COMPOSE[@]}" build --build-arg "KDOS_BUILD_SHA=$repository_head"
"${COMPOSE[@]}" stop web api
"${COMPOSE[@]}" run --rm api node node_modules/typeorm/cli.js -d dist/data-source.js migration:run
"${COMPOSE[@]}" up -d
"$PROJECT_ROOT/scripts/healthcheck.sh"
"$PROJECT_ROOT/scripts/deploy.sh" check
