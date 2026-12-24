#!/usr/bin/env bash
# Sandbox test for deploy/utho/deploy.sh: the REAL script, against a "box" that is a temp dir.
# Needs bash, git and GNU coreutils (Linux, as the box is); no network, no root, no install.
#   bash deploy/utho/deploy.test.sh
# tools/ci/check.sh runs it (CI: test-small). DEPLOY=<path> tests another copy (mutation proofs).
#
# IT CANNOT REACH A REAL HOST, SERVICE OR DATABASE. The script runs under `env -i` with ONE
# directory on its PATH: the stubs below, and links to the plain tools it needs. A command that is
# neither does not exist there. The `ssh` stub runs the remote half right here, with /opt/tm8,
# /etc/tm8, /var/backups and /run/tm8 moved into the sandbox, and refuses it if it names another
# such path. The database is a text file, and the `node` stub answers for db/migrate.mjs from it;
# the sandbox's own migrate.mjs is a placeholder.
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
mkdir -p "$BIN" "$TMP/tmp"
for tool in awk bash cat chmod cp cut date df env flock grep mkdir mkfifo mktemp rm sed seq sha256sum stat tail tar tr true; do
  ln -s "$(type -P "$tool")" "$BIN/$tool"   # the file: `command -v` answers "true" for a builtin
done
stub() { { echo '#!/usr/bin/env bash'; cat; } >"$BIN/$1"; chmod +x "$BIN/$1"; }   # <name>, body on stdin

stub step <<'EOF'
# Whatever changes the box, or asks its database, calls `step <word>`: the word goes to $BOX/log, so a run
# reads as what was done, in order. $BOX/cut-at-<word> ends the connection during the step, and
# $BOX/<word>-fails holds how many times it still fails.
echo "$1" >>"$BOX/log"
if [[ -e $BOX/cut-at-$1 ]]; then
  rm "$BOX/cut-at-$1"; line=$(<"$BOX/line.pid"); kill -9 "$line"
  while kill -0 "$line" 2>/dev/null; do :; done
fi
left=$(cat "$BOX/$1-fails" 2>/dev/null || echo 0)
[[ $left == 0 ]] || { echo $((left - 1)) >"$BOX/$1-fails"; exit 1; }
EOF
stub ssh <<'EOF'
# ssh -o ConnectTimeout=15 <host> <words>: joins the words, and a shell parses them again, as ssh does.
# The box is a process of its own, as under sshd: when the line (the cat) is cut, ssh ends with 255 and
# the box goes on, until it writes to the line.
shift 3
reroot() { sed "s#/opt/tm8#$BOX&#g; s#/etc/tm8#$BOX&#g; s#/var/backups#$BOX&#g; s#/run/tm8#$BOX&#g"; }
script=$(reroot)
if grep -nE '/(opt|etc|var|srv|home|root|run|usr)/' <<<"${script//"$BOX/"/}" >&2; then
  echo "ssh stub: not run, it names a path outside the sandbox: move it in reroot()" >&2; exit 97
fi
rm -f "$BOX/line" "$BOX/ended"; mkfifo "$BOX/line"
cat "$BOX/line" & line=$!; echo "$line" >"$BOX/line.pid"
{ env --default-signal=PIPE bash -c "$(reroot <<<"$*")" < <(printf '%s\n' "$script"); echo $? >"$BOX/ended"; } >"$BOX/line" 2>&1 &
wait "$line" 2>/dev/null || exit 255
exit "$(<"$BOX/ended")"
EOF
stub git <<EOF
# The real one, on throwaway repositories.
[[ " \$* " != *" checkout "* ]] || step checkout || exit 1
[[ " \$* " != *" clean "* ]] || step wipe || exit 1
if [[ " \$* " == *" fetch "* && -e \$BOX/fetch-leaves-gc ]]; then tail -f /dev/null >/dev/null 2>&1 & echo \$! >"\$BOX/gc.pid"; fi
exec "$(command -v git)" "\$@"
EOF
stub runuser <<'EOF'
# Without the -l: a login shell reads /etc/profile, which puts the real PATH back.
[[ "$1 $2 $3 $4 $5" == "-u tm8 -- bash -lc" ]] || { echo "runuser stub: unexpected: $*" >&2; exit 97; }
if [[ -e $BOX/steps-leave && $6 == *"bun run build"* ]]; then tail -f /dev/null >/dev/null 2>&1 & echo $! >>"$BOX/left.pids"; fi
exec bash -c "$6"
EOF
stub node <<'EOF'
# node db/migrate.mjs <status|up> [--i-mean-prod], in the runner's words, from a ledger of "<file> <sum>".
[[ $1 == db/migrate.mjs && -f $1 ]] || { echo "node stub: unexpected: $* (in $PWD)" >&2; exit 97; }
if [[ $TM8_DATABASE_URL == *:5442/* && $* != *--i-mean-prod* ]]; then
  echo "db/migrate.mjs: refusing to run: port 5442" >&2; exit 1
fi
step "$2" || { [[ $2 == up ]] && echo "ERROR:  canceling statement due to lock timeout" || echo "database unreachable: sandbox"; exit 1; }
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
  echo "$p" >>"$BOX/ledger"; echo "  apply  ${p% *} ... ok"
done
EOF
stub psql <<'EOF'
[[ $* == *pg_database_size* ]] || { echo "psql stub: unexpected: $*" >&2; exit 97; }
cat "$BOX/db-bytes"
EOF
stub pg_dump <<'EOF'
for arg; do [[ $arg != --file=* ]] || cat "$BOX/ledger" >"${arg#--file=}"; done
step dump   # when it fails, what it wrote so far is still there, as with the real one
EOF
stub bun <<'EOF'
[[ $* == "run build" ]] || exit 0   # bun install
if [[ $PWD == */packages/tm8-ui ]]; then step ui && mkdir -p dist && : >dist/index.html; exit; fi
[[ ! -e $BOX/build-reads ]] || cat >/dev/null   # its stdin, which is the rest of the script
step build && mkdir -p packages/server/dist && : >packages/server/dist/index.js
EOF
stub systemctl <<'EOF'
# $BOX/active names the release that the running server was started from.
case $1 in
  is-active) if [[ -e $BOX/$2-dead ]]; then echo failed; exit 3; fi
             if [[ -e $BOX/active ]]; then echo active; else echo inactive; exit 3; fi ;;
  stop) step stop && rm -f "$BOX/active" ;;
  *) step "$1" && git -C "$BOX"/opt/tm8/* log -1 --format=%s >"$BOX/active" ;;
esac
EOF
stub curl <<<'[[ ! -e $BOX/active || -e $BOX/health-fails ]] || echo "{\"db\":\"ok\"}"'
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
OLD=$(git -C "$ORIGIN" rev-parse old); OLD=${OLD:0:12}
git clone -q "$ORIGIN" "$DEV"

sandbox() { env -i PATH="$BIN" HOME="$TMP" TMPDIR="$TMP/tmp" BOX="$BOX" "$@"; }
box() { # <prod|staging> <port>: it runs `old`, its database has 001, and one older dump is there
  rm -rf "$BOX"; mkdir -p "$BOX/opt/tm8" "$BOX/etc/tm8" "$BOX/var/backups/tm8" "$BOX/run"
  git clone -q --branch old "$ORIGIN" "$BOX/opt/tm8/$1"; git -C "$BOX/opt/tm8/$1" checkout -q --detach
  printf 'TM8_DATABASE_URL=postgres://tm8_app@127.0.0.1:%s/tm8_%s\nTM8_PG_PORT=%s\n' "$2" "$1" "$2" >"$BOX/etc/tm8/$1.env"
  : >"$BOX/ledger"; echo old >"$BOX/active"; echo 1000 >"$BOX/db-bytes"; echo older >"$BOX/var/backups/tm8/older.dump"
  (cd "$BOX/opt/tm8/$1" && sandbox TM8_DATABASE_URL=sandbox node db/migrate.mjs up >/dev/null)
}
fails() { echo "${2:-99}" >"$BOX/$1-fails"; }   # <step> [times]
cut_at() { : >"$BOX/cut-at-$1"; }               # <step>: Ctrl-C, or the network, during it
deploy() { # <args of deploy.sh>: as a person runs it, from a clone, typing the confirmation
  : >"$BOX/log"
  OUT=$(cd "$DEV" && sandbox bash "$DEPLOY" "$@" 2>&1 <<<"deploy prod" | sed 's/\x1b\[[0-9;]*m//g'); RC=$?
  for _ in {1..200}; do [[ ! -s $BOX/ended ]] || break; sleep 0.05; done   # after a cut, the box goes on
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
applied() { sed 's/_.*//' "$BOX/ledger" | tr '\n' ' '; }
dumps() { sed 's/_.*//' "$BOX"/var/backups/tm8/*.dump | tr '\n' ' '; }   # what each one holds
now() { echo "$(cat "$BOX/active" 2>/dev/null || echo nothing) runs, on $(applied)"; }   # the box, as a person finds it
typed() { sed -n 's#^ *\./deploy/utho/deploy\.sh ##p' <<<"$OUT"; }   # the commands the person is told to type
stopped() { # <name> <what was done> <the box, as a person finds it> <what to type> <text>...: a deploy that failed
  local did="it did" said="it did" new=""
  ran "$1" failed "$2"; is "... the box" "$3" "$(now)"; is "... what to type" "$4" "$(typed)"; says "... why" "${@:5}"
  [[ $2 == *stop* || $2 == *restart* ]] || did="it did not"
  ! grep -qF 'This run has stopped nothing' <<<"$OUT" || said="it did not"
  is "... and whether it stopped tm8" "$did" "$said"
  [[ $did == "it did" || $2 != *checkout* || $3 == nothing* ]] || new="      Do not restart it"   # old server, new files
  is "... and whether a restart is safe" "$new" "$(grep -o '^ *Do not restart it' <<<"$OUT")"
}
BUILT="status dump checkout build ui"
MIGRATED="$BUILT stop up start status"
RESTARTED="status checkout build ui restart status"
OLD_RUNS="old runs, on 001 " NEXT_RUNS="next runs, on 001 002 003 "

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
box prod 5442; fails build; deploy prod next
rm "$BOX/build-fails"; deploy prod next
ran "repeated after a failed build: takes a backup, applies what is pending" deployed "$MIGRATED"
is "... the box" "$NEXT_RUNS" "$(now)"
says "... and the plan prints it all in full again" "deployed: $OLD" "create table two();" "create table three();"

box prod 5442; deploy prod broken; deploy prod broken
ran "repeated after a failed migration, without a fix: fails again" failed "$BUILT stop up up up"
deploy prod next
ran "... with the fix: takes a backup, goes on, starts the services" deployed "$MIGRATED"
is "... the database has all of it, once" "$NEXT_RUNS" "$(now)"

box prod 5442; fails status; deploy prod next
stopped "the database does not answer" "status" "$OLD_RUNS" "" "database unreachable" "nothing was changed"
box prod 5442; sed -i 's/$/0/' "$BOX/ledger"; deploy prod next
stopped "an applied migration was edited since" "status" "$OLD_RUNS" "" "DRIFT    001_one.sql" "nothing was changed"

# ==== 2. the backup ===========================================================================
box prod 5442; echo 9000000000000000000 >"$BOX/db-bytes"; deploy prod next
stopped "too little room for it" "status" "$OLD_RUNS" "" \
  "no room for the backup" "tm8_prod is 8583068847656 MB" "Nothing was changed" "tm8-prod is active"
is "... and the older dump is there" "older " "$(dumps)"
deploy prod next --no-backup
ran "--no-backup asks for no room" deployed "status checkout build ui stop up start status"
deploy prod next
ran "nothing pending asks for no room" deployed "$RESTARTED"
box staging 5443; echo 9000000000000000000 >"$BOX/db-bytes"; deploy staging next --from-scratch
ran "staging --from-scratch, too little room: nothing is wiped" failed "status"
echo 1000 >"$BOX/db-bytes"; deploy staging next --from-scratch
ran "staging --from-scratch" deployed "status dump checkout wipe build stop up start status"

box prod 5442; fails dump; deploy prod next
stopped "it fails" "status dump" "$OLD_RUNS" "" "pg_dump failed" "tm8-prod is active"
is "... its broken file is gone, the older dump is not" "older.dump" "$(ls "$BOX/var/backups/tm8")"
rm "$BOX/dump-fails"; deploy prod next
ran "repeated after a failed backup" deployed "$MIGRATED"

# ==== 3. the connection ends: Ctrl-C, or the network ==========================================
# Before the stop, tm8 runs on. From the stop on, the box finishes the deploy by itself.
ends_during() { # <step> <what is done all the same> <the box, as a person finds it>
  box prod 5442; cut_at "$1"; deploy prod next
  is "cut at '$1'" "[$2] $3" "[$DID] $(now)"
  says "... and what to type" "$DEPLOY prod --status"
}
ends_during dump  "status dump"                "$OLD_RUNS"
ends_during build "status dump checkout build" "$OLD_RUNS"
ends_during ui    "$BUILT"                     "$OLD_RUNS"
deploy prod --status
says "... --status does not take the checkout for what runs" "did not get through" "$OLD" "Do not restart it"
deploy prod next
ran "... and repeated, it gets through" deployed "$MIGRATED"
ends_during stop  "$MIGRATED"                  "$NEXT_RUNS"
ends_during up    "$MIGRATED"                  "$NEXT_RUNS"
ends_during start "$MIGRATED"                  "$NEXT_RUNS"
deploy prod --status
is "... --status has nothing to add" '      health   {"db":"ok"}' "$(tail -n 1 <<<"$OUT")"
cut_at restart; deploy prod next
is "cut at 'restart'" "[$RESTARTED] $NEXT_RUNS" "[$DID] $(now)"

box prod 5442; cut_at stop; fails up 3; deploy prod next
is "cut at 'stop', and every try to migrate fails" "[$BUILT stop up up up] nothing runs, on 001 " "[$DID] $(now)"
deploy prod --status
says "... --status says what state tm8 is in, and why" "tm8 is DOWN" "tm8-prod is inactive" "lock timeout"
is "... and the one thing to type" "prod $OLD" "$(typed)"
read -r -a command < <(typed); deploy "${command[@]:-none}"
ran "... which brings tm8 back" deployed "$RESTARTED"
is "... the box" "$OLD_RUNS" "$(now)"

box prod 5442; cut_at start; fails health; deploy prod next; deploy prod --status
says "cut at 'start', and the new server does not answer: --status says so" "unhealthy after 30s" "tm8-prod is active"
is "... and the one thing to type" "prod $OLD" "$(typed)"

# The box may still be finishing when the person types the same command again.
box prod 5442; exec 8>"$BOX/run/tm8-deploy-prod.lock"; flock 8
deploy prod next
ran "a second deploy while one is going on: does nothing" failed ""
says "... and where to look" "still going on" "deploy.sh prod --status"
deploy prod --status
says "... --status says so" "a deploy is going on right now"
exec 8>&-; : >"$BOX/fetch-leaves-gc"; deploy prod next
ran "... and once it is over, the same command works" deployed "$MIGRATED"
deploy prod --status; kill "$(<"$BOX/gc.pid")"; rm "$BOX/fetch-leaves-gc"
is "... a gc that git leaves behind does not keep the lock" "" "$(grep -F 'going on right now' <<<"$OUT")"
: >"$BOX/steps-leave"; deploy prod next; deploy prod --status; kill $(<"$BOX/left.pids"); rm "$BOX/steps-leave"
is "... nor does what a build leaves behind" "" "$(grep -F 'going on right now' <<<"$OUT")"
exec 8>>"$BOX/run/tm8-deploy-prod.lock"; flock 8; echo 4711 >"$BOX/run/tm8-deploy-prod.lock"; deploy prod --status
says "a deploy that hangs before the stop: --status says how to end it" "It has not stopped tm8" "kill 4711"
echo "stopping" >"$BOX/run/tm8-deploy-prod.log"; deploy prod --status; exec 8>&-; rm "$BOX/run/tm8-deploy-prod.log"
is "... and after the stop it does not" "" "$(grep -F 'kill 4711' <<<"$OUT")"

# The nightly copy of the database (nightly-backup.sh) holds the same lock, and gives way: tm8 may be down.
box prod 5442; fails up; deploy prod next; rm "$BOX/up-fails"
(exec 8>>"$BOX/run/tm8-deploy-prod.lock"; flock 8; me=$BASHPID; echo "$me" >"$BOX/run/tm8-deploy-prod.lock"; echo "$me" >"$BOX/run/tm8-nightly-copy"; exec tail -f /dev/null) >/dev/null 2>&1 & copy=$!
for _ in {1..100}; do [[ -s "$BOX/run/tm8-nightly-copy" ]] && break; sleep 0.05; done
deploy prod --status
says "tm8 is down and the nightly copy is being made: --status still says what to type" "goes first" "tm8 is DOWN"
is "... the one thing" "prod $OLD" "$(typed)"
deploy prod old
ran "... and that deploy ends the copy and brings tm8 back" deployed "$RESTARTED"
is "... the box" "$OLD_RUNS" "$(now)"; kill "$copy" 2>/dev/null
is "... only root can open the lock, so only root can hold it" 600 "$(stat -c %a "$BOX/run/tm8-deploy-prod.lock")"
box prod 5442; deploy prod next

rm "$BOX/active"; fails build; deploy prod old; deploy prod --status
is "tm8 is down and the last deploy did not reach the stop: --status still has the one thing to type" \
  "prod $(git -C "$ORIGIN" rev-parse next | cut -c1-12)" "$(typed)"

# ==== 4. a step fails: is tm8 up, and what to type ============================================
box prod 5442; rm -rf "$BOX/opt/tm8/prod"; deploy prod next
ran "there is no checkout on the box" failed ""
says "... and it does not blame the connection" "remote error: $BOX/opt/tm8/prod is not a checkout"
box prod 5442; fails checkout; deploy prod next
stopped "the checkout fails" "status dump checkout" "$OLD_RUNS" "" "checkout --detach failed" "tm8-prod is active"
box prod 5442; fails build; deploy prod next
stopped "the build fails" "status dump checkout build" "$OLD_RUNS" "" "build failed" "tm8-prod is active"
box prod 5442; fails ui; deploy prod next
stopped "the UI build fails" "$BUILT" "$OLD_RUNS" "" "vite build failed" "tm8-prod is active"
box prod 5442; : >"$BOX/build-reads"; deploy prod next
stopped "a step swallows the rest of the script" "status dump checkout build" "$OLD_RUNS" "" "did not reach its end" "tm8-prod is active"

box prod 5442; fails stop; deploy prod next
stopped "the stop fails" "$BUILT stop" "$OLD_RUNS" "prod $OLD" "systemctl stop failed" "tm8-prod is active"
box prod 5442; fails up 2; deploy prod next
ran "a lock is in the way twice: the third try gets through" deployed "$BUILT stop up up up start status"
box prod 5442; fails up 3; deploy prod next
stopped "a lock is in the way three times" "$BUILT stop up up up" "nothing runs, on 001 " "prod $OLD" \
  "tm8 is DOWN" "lock timeout" "one transaction" "new, empty database" "$BOX/var/backups/tm8/tm8_prod_before_"
fails ui; deploy prod next
stopped "... repeated, and the UI build fails: tm8 is still down, and the commit to go back to is not the failed one" \
  "$BUILT" "nothing runs, on 001 " "prod $OLD" "vite build failed" "tm8 is DOWN"
box prod 5442; deploy prod broken --no-backup
stopped "a migration is broken, and no backup was taken" "status checkout build ui stop up up up" "nothing runs, on 001 002 " \
  "prod $OLD" "tm8 is DOWN" "003_three.sql ... FAILED" "none (--no-backup)"
box prod 5442; fails start; deploy prod next
stopped "the start fails" "$BUILT stop up start" "nothing runs, on 001 002 003 " "prod $OLD" "systemctl start failed" "tm8 is DOWN"
box prod 5442; deploy prod next; fails restart; deploy prod old
stopped "the restart fails" "status checkout build ui restart" "$NEXT_RUNS" \
  "prod $(git -C "$ORIGIN" rev-parse next | cut -c1-12)" "systemctl restart failed" "tm8-prod is active"

box prod 5442; fails health; deploy prod next
stopped "the new server does not answer" "$BUILT stop up start" "$NEXT_RUNS" "prod $OLD" "unhealthy after 30s" "tm8-prod is active"
box staging 5443; : >"$BOX/tm8-staging-ui-dead"; deploy staging next
stopped "one of two units is not up" "status dump checkout build stop up start" "$NEXT_RUNS" "staging $OLD" \
  "tm8-staging-ui is failed after deploy" "tm8 is DOWN" "tm8-staging is active"
box prod 5442; : >"$BOX/up-skips"; deploy prod next
stopped "something is still pending after the start" "$MIGRATED" "next runs, on 001 " "prod $OLD" \
  "deploy FAILED" "1 applied, 2 pending, 0 drifted" "tm8-prod is active"

OUT=$(grep -nE 'pg_restore.*(--clean| -c )' "$GUIDE"; grep -n 'pg_restore --create' "$GUIDE" | grep -v -- '--exit-on-error')
[[ -z $OUT ]]; report "the operator guide restores no dump over a live database" $? "it says:"

# ==== the sandbox itself ======================================================================
is "no run leaves its temp dir behind" "" "$(ls "$TMP/tmp")"
grep -qF '${pending} pending, ${drifted} drifted`' "$REPO/db/migrate.mjs"
report "the real db/migrate.mjs ends 'status' with the line the node stub copies" $? "not found in db/migrate.mjs"

echo
echo "deploy.test.sh: $PASS passed, $FAIL failed"
[[ $FAIL == 0 ]]
