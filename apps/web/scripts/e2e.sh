#!/usr/bin/env bash
# Runs Playwright against a throwaway database. Usage: pnpm --filter @visapath/web e2e:stack [playwright args]
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
COMPOSE="$ROOT/infra/docker-compose.test.yml"

docker compose -f "$COMPOSE" up -d --wait
trap 'docker compose -f "$COMPOSE" down -v >/dev/null 2>&1' EXIT

DATABASE_URL_MIGRATOR="postgres://visapath_owner:test_owner_pw@127.0.0.1:55432/visapath_test" \
  pnpm --dir "$ROOT/apps/api" db:migrate

(cd "$HERE" && API_ORIGIN="http://127.0.0.1:4419" NEXT_TELEMETRY_DISABLED=1 pnpm exec next build >/dev/null)
cd "$HERE" && pnpm exec playwright test "$@"
