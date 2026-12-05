#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
if test "${1:-}" != --locked; then
  test "$#" -eq 1 || { echo 'usage: bash review/a2/delta.sh <frozen-sha>' >&2; exit 2; }
  exec flock /tmp/vault-mother-heavy.lock nice -n 10 bash review/a2/delta.sh --locked "$1"
fi
target=$(git rev-parse "$2^{commit}")
baseline=3d821f536356332b52a4ce09f27c07b93a8fa586
git diff --exit-code "$target" -- . ':!review/a2'
# The carried full suite is valid only with an identical vault tree.
git diff --exit-code "$baseline" "$target" -- packages/vault
mkdir -p review/a2/results
git diff --stat "$baseline" "$target" -- packages/vault > review/a2/results/carried-vault-tree-proof.txt
printf '%s\n' "$target" > review/a2/results/delta-target.txt
export TM8_VAULT_PG_URL=postgres://tm8@127.0.0.1:55532/postgres
export TM8_MIGRATION_DATABASE_URL="$TM8_VAULT_PG_URL"
export TM8_W1_ADMIN_DATABASE_URL="$TM8_VAULT_PG_URL"
export TM8_VAULT_MODE=off
export TMPDIR=/dev/shm/a2-pg
export BUN_INSTALL_CACHE_DIR=/home/tm8/prod-data/tools/bun-cache
export CI=true
result=0
: > review/a2/results/delta-checks.tsv
run_check() {
  local label="$1"; shift
  if "$@" > "review/a2/results/delta-$label.log" 2>&1; then
    printf '%s\tPASS\n' "$label" >> review/a2/results/delta-checks.tsv
  else
    printf '%s\tFAIL\n' "$label" >> review/a2/results/delta-checks.tsv
    result=1
  fi
}
run_check build node node_modules/typescript/bin/tsc -b packages/vault packages/server tools/conformance
run_check server node packages/server/node_modules/vitest/vitest.mjs run --config review/a2/delta-server.config.ts
python3 review/a2/summarize.py review/a2/results/delta-server-full.json review/a2/results/delta-server-summary.json "$target"
run_check contract bash -c 'cd packages/contract && node node_modules/vitest/vitest.mjs run --maxWorkers=2 --reporter=default --reporter=json --outputFile=../../review/a2/results/delta-contract-full.json'
python3 review/a2/summarize.py review/a2/results/delta-contract-full.json review/a2/results/delta-contract-summary.json "$target"
run_check generated bash -c 'cd tools/conformance && bun run check:generated'
run_check conformance bash -c 'cd tools/conformance && node node_modules/vitest/vitest.mjs run --config vitest.config.ts --maxWorkers=2 --reporter=default --reporter=json --outputFile=../../review/a2/results/delta-conformance-full.json'
python3 review/a2/summarize.py review/a2/results/delta-conformance-full.json review/a2/results/delta-conformance-summary.json "$target"
run_check migrations bash tools/ci/migrations-check.sh
run_check probes node packages/vault/node_modules/vitest/vitest.mjs run --config review/a2/vitest.config.ts ../../review/a2/db-permissions.test.ts ../../review/a2/approval-execution.test.ts ../../review/a2/crypto-probes.test.ts ../../review/a2/audit-api-disclosure.test.ts
cp review/a2/results/latest.json review/a2/results/delta-probes-full.json
python3 review/a2/summarize.py review/a2/results/delta-probes-full.json review/a2/results/delta-probes-summary.json "$target"
run_check typecheck bun run typecheck
git diff --exit-code "$target" -- . ':!review/a2'
cat review/a2/results/delta-checks.tsv
exit "$result"
