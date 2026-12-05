#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
export TM8_MIGRATION_DATABASE_URL=postgres://tm8@127.0.0.1:55532/postgres
export TM8_W1_ADMIN_DATABASE_URL="$TM8_MIGRATION_DATABASE_URL"
export TM8_VAULT_MODE=off
export TMPDIR=/dev/shm/a2-pg
if test "$#" -eq 0; then
  flock /tmp/vault-mother-heavy.lock nice -n 10 node packages/server/node_modules/vitest/vitest.mjs run --config review/a2/server.config.ts
else
  node packages/server/node_modules/vitest/vitest.mjs run --config review/a2/server.config.ts "$@"
fi
