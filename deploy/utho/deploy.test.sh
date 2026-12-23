#!/usr/bin/env bash
# Sandbox test for deploy/utho/deploy.sh: the REAL script, against a "box" that is a temp dir.
# Needs bash, git and GNU coreutils (Linux, as the box is); no network, no root, no install.
#   bash deploy/utho/deploy.test.sh
# tools/ci/check.sh runs it (CI: test-small). DEPLOY=<path> tests another copy (mutation proofs).
#
# IT CANNOT REACH A REAL HOST, SERVICE OR DATABASE. The script runs under `env -i` with ONE
# directory on its PATH: the stubs below, and links to the plain tools it needs. A command that is
# neither does not exist there. The `ssh` stub runs the remote half right here, with /opt/tm8,
# /etc/tm8 and /var/backups moved into the sandbox, and refuses it if it names another such path.
# The database is a text file, and the `node` stub answers for db/migrate.mjs from it; the
# sandbox's own migrate.mjs is a placeholder.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
DEPLOY="$(realpath "${DEPLOY:-$HERE/deploy.sh}")"
GUIDE="${GUIDE:-$REPO/docs/ops/OPERATOR-GUIDE.md}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
BIN="$TMP/bin" ORIGIN="$TMP/origin" DEV="$TMP/dev" BOX="$TMP/box"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null

# ---- stubs ---------------------------------------------------------------------------------
# Whatever changes the box, or asks its database, adds a word to $BOX/log, so a run reads as what
# was done, in order. A file <step>-fails in $BOX makes that step fail.
mkdir -p "$BIN" "$TMP/tmp"
for tool in awk bash cat chmod cp date df grep mkdir mktemp rm sed seq sha256sum stat tail tar tr; do
  ln -s "$(command -v "$tool")" "$BIN/$tool"
done
stub() { { echo '#!/usr/bin/env bash'; cat; } >"$BIN/$1"; chmod +x "$BIN/$1"; }   # <name>, body on stdin

stub ssh <<'EOF'
# ssh -o ConnectTimeout=15 <host> <words>: joins the words, and a shell parses them again, as ssh does.
shift 3
reroot() { sed "s#/opt/tm8#$BOX&#g; s#/etc/tm8#$BOX&#g; s#/var/backups#$BOX&#g"; }
script=$(reroot)
if grep -nE '/(opt|etc|var|srv|home|root|run|usr)/' <<<"${script//"$BOX/"/}" >&2; then
  echo "ssh stub: not run, it names a path outside the sandbox: move it in reroot()" >&2; exit 97
fi
exec bash -c "$(reroot <<<"$*")" < <(printf '%s\n' "$script")
EOF
stub git <<EOF
[[ " \$* " != *" checkout "* ]] || echo checkout >>"\$BOX/log"
[[ " \$* " != *" clean "* ]] || echo wipe >>"\$BOX/log"
exec "$(command -v git)" "\$@"   # the real one, on throwaway repositories
EOF
stub runuser <<'EOF'
# Without the -l: a login shell reads /etc/profile, which puts the real PATH back.
[[ "$1 $2 $3 $4 $5" == "-u tm8 -- bash -lc" ]] || { echo "runuser stub: unexpected: $*" >&2; exit 97; }
exec bash -c "$6"
EOF
stub node <<'EOF'
# node db/migrate.mjs <status|up> [--i-mean-prod], in the runner's words, from a ledger of "<file> <sum>".
[[ $1 == db/migrate.mjs && -f $1 ]] || { echo "node stub: unexpected: $* (in $PWD)" >&2; exit 97; }
echo "$2" >>"$BOX/log"
if [[ -e $BOX/database-fails ]]; then echo "database unreachable: sandbox"; exit 1; fi
if [[ $TM8_DATABASE_URL == *:5442/* && $* != *--i-mean-prod* ]]; then
  echo "db/migrate.mjs: refusing to run: port 5442" >&2; exit 1
fi
files=0 drifted=0 pending=()
for f in db/migrations/*.sql; do
  name=${f##*/} files=$((files + 1)) sum=$(sha256sum <"$f" | tr -d ' -')
  have=$(sed -n "s/^$name //p" "$BOX/ledger") state="  applied  $name"
  if [[ -z $have ]]; then pending+=("$name $sum"); state="  pending  $name"
  elif [[ $have != "$sum" ]]; then drifted=$((drifted + 1)); state="  DRIFT    $name"; fi
  [[ $2 != status ]] || echo "$state"
done
if [[ $2 == status ]]; then
  echo "$files migration(s): $((files - ${#pending[@]} - drifted)) applied, ${#pending[@]} pending, $drifted drifted"
  exit $((drifted > 0))
fi
[[ $drifted == 0 ]] || { echo "db/migrate.mjs: these applied migrations were edited" >&2; exit 1; }
[[ ! -e $BOX/up-skips ]] || { echo "migrations applied"; exit 0; }
for p in "${pending[@]}"; do
  if grep -q BREAKS "db/migrations/${p% *}"; then echo "  apply  ${p% *} ... FAILED"; exit 1; fi
  echo "$p" >>"$BOX/ledger"
done
EOF
stub psql <<'EOF'
[[ $* == *pg_database_size* ]] || { echo "psql stub: unexpected: $*" >&2; exit 97; }
cat "$BOX/db-bytes"
EOF
stub pg_dump <<'EOF'
echo dump >>"$BOX/log"
for arg; do [[ $arg != --file=* ]] || cat "$BOX/ledger" >"${arg#--file=}"; done
[[ ! -e $BOX/dump-fails ]]
EOF
stub bun <<'EOF'
[[ $* == "run build" ]] || exit 0   # bun install
if [[ $PWD == */packages/tm8-ui ]]; then mkdir -p dist; : >dist/index.html; exit 0; fi
echo build >>"$BOX/log"
[[ ! -e $BOX/build-fails ]] || exit 1
mkdir -p packages/server/dist; : >packages/server/dist/index.js
EOF
stub systemctl <<'EOF'
case $1 in
  is-active) [[ -e $BOX/active ]] && echo active || echo inactive ;;
  stop) echo stop >>"$BOX/log"; rm -f "$BOX/active" ;;
  *) echo "$1" >>"$BOX/log"; : >"$BOX/active" ;;
esac
EOF
stub curl <<<'[[ ! -e $BOX/active ]] || echo "{\"db\":\"ok\"}"'
stub id <<<'echo 0'
stub chown <<<':'
stub sleep <<<':'

# ---- what is on GitHub, and a box ------------------------------------------------------------
git init -q -b main "$ORIGIN"
mkdir -p "$ORIGIN/db/migrations" "$ORIGIN/packages/tm8-ui"
echo "throw new Error('a placeholder: the node stub answers for this file')" >"$ORIGIN/db/migrate.mjs"
echo '{}' >"$ORIGIN/packages/tm8-ui/package.json"
release() { # <name> <file=sql>...: a commit that adds or edits these migrations, on a branch <name>
  local name=$1 m; shift
  for m; do echo "${m#*=}" >"$ORIGIN/db/migrations/${m%%=*}.sql"; done
  git -C "$ORIGIN" add -A && git -C "$ORIGIN" commit -qm "$name" && git -C "$ORIGIN" branch "$name"
}
release old 001_one='create table one();'
release broken 002_two='create table two();' 003_three=BREAKS
release next 003_three='create table three();'
git clone -q "$ORIGIN" "$DEV"

sandbox() { env -i PATH="$BIN" HOME="$TMP" TMPDIR="$TMP/tmp" BOX="$BOX" "$@"; }
box() { # <prod|staging> <port>: it runs `old`, its database has 001, and one older dump is there
  rm -rf "$BOX"; mkdir -p "$BOX/opt/tm8" "$BOX/etc/tm8" "$BOX/var/backups/tm8"
  git clone -q --branch old "$ORIGIN" "$BOX/opt/tm8/$1"; git -C "$BOX/opt/tm8/$1" checkout -q --detach
  printf 'TM8_DATABASE_URL=postgres://tm8_app@127.0.0.1:%s/tm8_%s\nTM8_PG_PORT=%s\n' "$2" "$1" "$2" >"$BOX/etc/tm8/$1.env"
  : >"$BOX/ledger"; : >"$BOX/active"; echo 1000 >"$BOX/db-bytes"; echo older >"$BOX/var/backups/tm8/older.dump"
  (cd "$BOX/opt/tm8/$1" && sandbox TM8_DATABASE_URL=sandbox node db/migrate.mjs up)
}
deploy() { # <args of deploy.sh>: as a person runs it, from a clone, typing the confirmation
  : >"$BOX/log"
  OUT=$(cd "$DEV" && sandbox bash "$DEPLOY" "$@" 2>&1 <<<"deploy prod" | sed 's/\x1b\[[0-9;]*m//g'); RC=$?
  DID=$(tr '\n' ' ' <"$BOX/log"); DID=${DID% }
}

# ---- assertions ------------------------------------------------------------------------------
PASS=0 FAIL=0 OUT="" RC=0 DID=""
report() { # <name> <ok:0|1> <detail>
  if [[ $2 == 0 ]]; then PASS=$((PASS + 1)); echo "ok   $1"
  else FAIL=$((FAIL + 1)); echo "FAIL $1"; echo "     $3"; sed 's/^/     | /' <<<"$OUT"; fi
}
ran() { # <name> <deployed|failed> <what was done on the box, in order>
  local want="exit 1" got="exit $RC"
  [[ $2 == failed ]] || want="exit 0, says deployed"
  ! grep -q ' deployed  ref ' <<<"$OUT" || got+=", says deployed"
  [[ $got == "$want" && $DID == "$3" ]]
  report "$1" $? "want $want [$3], got $got [$DID]"
}
is() { [[ $2 == "$3" ]]; report "$1" $? "want [$2], got [$3]"; }   # <name> <want> <got>
says() { # <name> <text>...: the person reads each of these
  local name=$1 t missing=""; shift
  for t; do grep -qF -- "$t" <<<"$OUT" || missing+="[$t] "; done
  [[ -z $missing ]]; report "$name" $? "not said: $missing"
}
at() { git -C "$BOX/opt/tm8/prod" log -1 --format=%s; }
applied() { sed 's/_.*//' "$BOX/ledger" | tr '\n' ' '; }
dumps() { sed 's/_.*//' "$BOX"/var/backups/tm8/*.dump | tr '\n' ' '; }   # what each one holds
MIGRATED="status dump checkout build stop up start status"
RESTARTED="status checkout build restart status"

# ==== 1. the database says what is pending, not the checkout ==================================
box prod 5442; deploy prod next --plan
is "--plan changes nothing" "exit 0 []" "exit $RC [$DID]"
says "--plan prints every migration in full" 002_two.sql "create table two();" "create table three();"
deploy prod next
ran "a release with migrations" deployed "$MIGRATED"
is "its dump holds the database from before" "older 001 " "$(dumps)"
deploy prod next
ran "the same commit again: nothing pending, no dump, a restart" deployed "$RESTARTED"
deploy prod old
ran "back to the old commit: the newer database stays, no dump, a restart" deployed "$RESTARTED"

# A run fails, and a person repeats the command.
box prod 5442; : >"$BOX/dump-fails"; deploy prod next
ran "the backup fails" failed "status dump"
is "... and the checkout has not moved" old "$(at)"
rm "$BOX/dump-fails"; deploy prod next
ran "repeated after a failed backup: takes it, applies what is pending" deployed "$MIGRATED"

box prod 5442; : >"$BOX/build-fails"; deploy prod next
ran "the build fails: nothing is stopped" failed "status dump checkout build"
rm "$BOX/build-fails"; deploy prod next
ran "repeated after a failed build: takes a backup, applies what is pending" deployed "$MIGRATED"
is "... and the database has all of it" "001 002 003 " "$(applied)"
says "... which the person reads, though the checkout shows no change" "002_two.sql" "003_three.sql" "failed run"

box prod 5442; deploy prod broken
ran "a migration fails: the services stay stopped" failed "status dump checkout build stop up"
deploy prod broken
ran "repeated without a fix: fails again" failed "status dump checkout build stop up"
deploy prod next
ran "repeated with the fix: takes a backup, goes on, starts the services" deployed "$MIGRATED"
is "... and the database has all of it, once" "001 002 003 " "$(applied)"

box prod 5442; : >"$BOX/database-fails"; deploy prod next
ran "the database does not answer: nothing is changed" failed "status"
says "... and why" "database unreachable" "nothing was changed"
box prod 5442; sed -i 's/$/0/' "$BOX/ledger"; deploy prod next
ran "an applied migration was edited since: nothing is changed" failed "status"
says "... and which" "DRIFT    001_one.sql" "nothing was changed"
box prod 5442; : >"$BOX/up-skips"; deploy prod next
ran "something is still pending after the start: failed" failed "$MIGRATED"
says "... and how much" "deploy FAILED" "1 applied, 2 pending, 0 drifted"

# ==== 2. room for the backup ==================================================================
box prod 5442; echo 9000000000000000000 >"$BOX/db-bytes"; deploy prod next
ran "too little room for the backup: nothing is changed" failed "status"
is "... the checkout has not moved, and the older dump is there" "old, older " "$(at), $(dumps)"
says "... and what is missing" "no room for the backup" "tm8_prod is 8583068847656 MB" "Nothing was changed"
deploy prod next --no-backup
ran "--no-backup asks for no room" deployed "status checkout build stop up start status"
deploy prod next
ran "nothing pending asks for no room" deployed "$RESTARTED"
box staging 5443; echo 9000000000000000000 >"$BOX/db-bytes"; deploy staging next --from-scratch
ran "staging --from-scratch, too little room: nothing is wiped" failed "status"
echo 1000 >"$BOX/db-bytes"; deploy staging next --from-scratch
ran "staging --from-scratch" deployed "status dump checkout wipe build stop up start status"

# ==== 3. the advice after a failed migration ==================================================
box prod 5442; deploy prod broken
says "a failed migration: go on, go back, and where a dump goes" "one transaction" "run this deploy again" \
  "deploy the commit that ran before" "new, empty database" "$BOX/var/backups/tm8/tm8_prod_before_"
deploy prod broken --no-backup
says "... and without a backup it names no older dump as this run's" "none (--no-backup)"
OUT=$(grep -nE 'pg_restore.*(--clean| -c )' "$GUIDE")
[[ -z $OUT ]]; report "the operator guide restores no dump over a live database" $? "it says:"

# ==== the sandbox itself ======================================================================
is "no run leaves its temp dir behind" "" "$(ls "$TMP/tmp")"
grep -qF '${pending} pending, ${drifted} drifted`' "$REPO/db/migrate.mjs"
report "the real db/migrate.mjs ends 'status' with the line the node stub copies" $? "not found in db/migrate.mjs"

echo
echo "deploy.test.sh: $PASS passed, $FAIL failed"
[[ $FAIL == 0 ]]
