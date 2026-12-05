#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
if test "${1:-}" != --locked; then
  test "$#" -eq 1 || { echo 'usage: bash review/a2/final.sh <reviewed-sha>' >&2; exit 2; }
  exec flock /tmp/vault-mother-heavy.lock nice -n 10 bash review/a2/final.sh --locked "$1"
fi
target=$(git rev-parse "$2^{commit}")
git diff --exit-code "$target" -- . ':!review/a2'
export TM8_VAULT_PG_URL=postgres://tm8@127.0.0.1:55532/postgres
export TM8_MIGRATION_DATABASE_URL="$TM8_VAULT_PG_URL"
export TM8_W1_ADMIN_DATABASE_URL="$TM8_VAULT_PG_URL"
export TM8_VAULT_BROWSER_E2E=1
export TM8_VAULT_MODE=off
export TMPDIR=/dev/shm/a2-pg
export BUN_INSTALL_CACHE_DIR=/home/tm8/prod-data/tools/bun-cache
export PLAYWRIGHT_BROWSERS_PATH=/dev/shm/a2-pg/browsers
export LD_LIBRARY_PATH=/home/tm8/prod-data/tools/browser/libs/usr/lib/x86_64-linux-gnu
export LD_PRELOAD=/home/tm8/prod-data/tools/browser/nopkey.so
mkdir -p review/a2/results
printf '%s\n' "$target" > review/a2/results/final-target.txt
if ! test -f node_modules/.bun/node-pty@1.1.0/node_modules/node-pty/build/Release/pty.node; then
  # Rebuild this lane's optional native dependency with installed headers; no download.
  (cd node_modules/.bun/node-pty@1.1.0/node_modules/node-pty &&
    node /usr/lib/node_modules/npm/node_modules/node-gyp/bin/node-gyp.js rebuild --nodedir=/usr --devdir=/dev/shm/a2-pg/node-gyp --jobs=2) > review/a2/results/native-build.log 2>&1
fi
node node_modules/typescript/bin/tsc -b packages/vault packages/server > review/a2/results/final-build.log 2>&1
result=0
node packages/vault/node_modules/vitest/vitest.mjs run --config review/a2/vitest.config.ts > review/a2/results/final-vault.log 2>&1 || result=1
cp review/a2/results/latest.json review/a2/results/final-full.json
python3 review/a2/summarize.py review/a2/results/final-full.json review/a2/results/final-summary.json "$target"
node packages/server/node_modules/vitest/vitest.mjs run --config review/a2/server.config.ts > review/a2/results/final-server.log 2>&1 || result=1
python3 review/a2/summarize.py review/a2/results/server.json review/a2/results/server-summary.json "$target"
git diff --exit-code "$target" -- . ':!review/a2'
exit "$result"
