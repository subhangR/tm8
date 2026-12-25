#!/usr/bin/env bash
# Guard test for dev-node.sh's database port: `up` must never default to, or accept,
# the production cluster's port (PROD_PG_PORT, db/target.mjs). Needs bash and node;
# no Postgres, no network, no build. A stub `psql` first on PATH records any call, so
# "refused" here means refused BEFORE the script reached a database.
#   bash tools/rigs/context-eval/dev-node.test.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
SCRIPT="$HERE/dev-node.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
PASS=0 FAIL=0

PROD=$(node --input-type=module -e 'const { PROD_PG_PORT } = await import(process.argv[1]); process.stdout.write(PROD_PG_PORT)' "$REPO/db/target.mjs")
[ -n "$PROD" ] || { echo "FAIL: could not read PROD_PG_PORT from db/target.mjs"; exit 1; }

mkdir -p "$TMP/bin"
cat > "$TMP/bin/psql" <<STUB
#!/bin/sh
echo "psql \$*" >> "$TMP/psql-calls"
exit 1
STUB
chmod +x "$TMP/bin/psql"

ok() { PASS=$((PASS + 1)); echo "ok   - $1"; }
bad() { FAIL=$((FAIL + 1)); echo "FAIL - $1"; [ -n "${2:-}" ] && printf '       %s\n' "$2"; }

# run <script> <CTX_EVAL_PG_PORT or __unset__>: an `up` with valid eval args and a
# build dir that has no dist, so a port the guard accepts stops at the dist check.
run() {
  local script=$1 port=$2
  rm -f "$TMP/psql-calls"
  local envset=(CTX_EVAL_HOME="$TMP/home")
  [ "$port" = __unset__ ] || envset+=(CTX_EVAL_PG_PORT="$port")
  OUT=$(env -u CTX_EVAL_PG_PORT PATH="$TMP/bin:$PATH" "${envset[@]}" \
    bash "$script" up 4621 tm8_eval1 "$TMP/node1" "$TMP/no-build" 2>&1)
  RC=$?
}

# expect_refused <name> <script> <port> <message regex>
expect_refused() {
  run "$2" "$3"
  if [ "$RC" -eq 0 ]; then bad "$1: exit 0" "$OUT"; return; fi
  if ! grep -qE "$4" <<<"$OUT"; then bad "$1: message does not match /$4/" "$OUT"; return; fi
  if [ -e "$TMP/psql-calls" ]; then bad "$1: psql was called before the refusal" "$(cat "$TMP/psql-calls")"; return; fi
  if [ -e "$TMP/node1" ]; then bad "$1: datadir was created before the refusal"; return; fi
  ok "$1"
}

expect_refused "unset port is refused (no default)" "$SCRIPT" __unset__ 'CTX_EVAL_PG_PORT is not set'
expect_refused "empty port is refused" "$SCRIPT" '' 'CTX_EVAL_PG_PORT is not set'
expect_refused "the production port is refused" "$SCRIPT" "$PROD" 'production database port'
expect_refused "the production port with a leading zero is refused" "$SCRIPT" "0$PROD" 'production database port'
expect_refused "a non-numeric port is refused" "$SCRIPT" '54x2' 'is not a port'

# Control: a test port passes the guard and stops at the NEXT check (no build), still
# before psql. Without this, a guard that refused everything would pass the cases above.
run "$SCRIPT" 5443
if [ "$RC" -ne 0 ] && grep -q 'has no server/cli dist' <<<"$OUT" && ! grep -q 'CTX_EVAL_PG_PORT' <<<"$OUT" && [ ! -e "$TMP/psql-calls" ]; then
  ok "a test port passes the port guard"
else
  bad "a test port passes the port guard" "$OUT"
fi

# Fail closed: a copy of the script with no db/target.mjs beside it refuses every port.
mkdir -p "$TMP/tree/tools/rigs/context-eval"
cp "$SCRIPT" "$TMP/tree/tools/rigs/context-eval/dev-node.sh"
expect_refused "no db/target.mjs: refused (fail closed)" "$TMP/tree/tools/rigs/context-eval/dev-node.sh" 5443 'could not read PROD_PG_PORT'

# stop/status touch no database, so they need no port.
if out=$(env -u CTX_EVAL_PG_PORT CTX_EVAL_HOME="$TMP/home" bash "$SCRIPT" status 4621 2>&1); then
  ok "status needs no CTX_EVAL_PG_PORT"
else
  bad "status needs no CTX_EVAL_PG_PORT" "$out"
fi

# Static: no port default and no --i-mean-prod passed to migrate.mjs (comments aside).
code=$(grep -vE '^[[:space:]]*#' "$SCRIPT")
if grep -qE 'CTX_EVAL_PG_PORT:-[^}]' <<<"$code"; then bad "no CTX_EVAL_PG_PORT default in code" "$(grep -nE 'CTX_EVAL_PG_PORT:-[^}]' "$SCRIPT")"; else ok "no CTX_EVAL_PG_PORT default in code"; fi
if grep -q -- '--i-mean-prod' <<<"$code"; then bad "migrate.mjs is never given --i-mean-prod" "$(grep -n -- '--i-mean-prod' "$SCRIPT")"; else ok "migrate.mjs is never given --i-mean-prod"; fi

echo "dev-node.test.sh: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && [ "$PASS" -gt 0 ]
