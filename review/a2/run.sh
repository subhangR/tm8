#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p review/a2/results
export TM8_VAULT_PG_URL=postgres://tm8@127.0.0.1:55532/postgres
export TM8_MIGRATION_DATABASE_URL="$TM8_VAULT_PG_URL"
export TM8_VAULT_BROWSER_E2E=1
export TMPDIR=/dev/shm/a2-pg
export BUN_INSTALL_CACHE_DIR=/home/tm8/prod-data/tools/bun-cache
export PLAYWRIGHT_BROWSERS_PATH=/dev/shm/a2-pg/browsers
export LD_LIBRARY_PATH=/home/tm8/prod-data/tools/browser/libs/usr/lib/x86_64-linux-gnu
export LD_PRELOAD=/home/tm8/prod-data/tools/browser/nopkey.so
if test "$#" -eq 0; then
  flock /tmp/vault-mother-heavy.lock nice -n 10 node packages/vault/node_modules/vitest/vitest.mjs run --config review/a2/vitest.config.ts
else
  node packages/vault/node_modules/vitest/vitest.mjs run --config review/a2/vitest.config.ts "$@"
fi
