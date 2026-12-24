#!/usr/bin/env bash
# Sandbox test for deploy/utho/deploy.sh and host-setup.sh: the REAL scripts, against a "box" that is a temp dir.
# Needs bash, git and GNU coreutils (Linux, as the box is); no network, no root, no install.
#   bash deploy/utho/deploy.test.sh
# tools/ci/check.sh runs it (CI: test-small). DEPLOY=<path> tests another copy (mutation proofs), with
# what lies beside it.
#
# IT CANNOT REACH A REAL HOST, SERVICE OR DATABASE. The script runs under `env -i` with ONE
# directory on its PATH: the stubs below, and links to the plain tools it needs. A command that is
# neither does not exist there. The `ssh` stub runs the remote half right here, with /opt/tm8,
# /etc/tm8, /etc/systemd, /var/backups, /run/tm8 and /sys/fs moved into the sandbox, and refuses it if it
# names another such path. The database is a text file, and the `node` stub answers for db/migrate.mjs from
# it; the sandbox's own migrate.mjs is a placeholder.
#
# NEVER TWO OF ONE AGENT. The stub of tm8 looks at each start for agents that this tm8 will not see, and
# notes them in $BOX/wrong. No case below may leave a word in there.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
DEPLOY="$(realpath "${DEPLOY:-$HERE/deploy.sh}")"
SETUP="$(dirname "$DEPLOY")/host-setup.sh"
FILES="$(dirname "$DEPLOY")/../host"   # for systemd
GUIDE="${GUIDE:-$REPO/docs/ops/OPERATOR-GUIDE.md}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
BIN="$TMP/bin" ORIGIN="$TMP/origin" DEV="$TMP/dev" BOX="$TMP/box"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null

# ---- stubs ---------------------------------------------------------------------------------
mkdir -p "$BIN" "$TMP/tmp"
for tool in awk bash cat chmod cp cut date diff dirname env find flock grep ln mkdir mkfifo mktemp mv prlimit realpath rm rmdir sed sha256sum stat tail tr true; do
  ln -s "$(type -P "$tool")" "$BIN/$tool"   # the file: `command -v` answers "true" for a builtin
done
stub() { { printf '#!/usr/bin/env bash\nulimit -Sf hard\n'; cat; } >"$BIN/$1"; chmod +x "$BIN/$1"; }   # <name>, body on stdin. No full disk keeps the sandbox from writing down what happens

stub step <<'EOF'
# Whatever changes the box, or asks its database, calls `step <word>`: the word goes to $BOX/log, so a run
# reads as what was done, in order. Files in $BOX say what goes wrong meanwhile (`goes_wrong` below): the
# connection ends (cut-at-<word>), somebody kills the script on the box (dies-at-<word>), the disk is full from
# then on (full-at-<word>), or the step fails that many times (<word>-fails). $BOX/at-<word> is a sed script:
# what the session hosts say from then on, because agents come and go. $BOX/git-at-<word>: the commit that .git
# names from then on.
echo "$1" >>"$BOX/log"
[[ ! -e $BOX/at-$1 ]] || sed -i "$(<"$BOX/at-$1")" "$BOX"/host/*
[[ ! -e $BOX/git-at-$1 ]] || cat "$BOX/git-at-$1" >"$BOX/opt/tm8/prod/.git/HEAD"
goes-wrong "$1"
left=$(cat "$BOX/$1-fails" 2>/dev/null || echo 0)
[[ $left == 0 ]] || { echo $((left - 1)) >"$BOX/$1-fails"; exit 1; }
EOF
stub goes-wrong <<'EOF'
# <word>: a file holds how many times nothing happens there first
now() { local left; left=$(cat "$BOX/$1" 2>/dev/null) || return 1; rm "$BOX/$1"; [[ ${left:-0} == 0 ]] || { echo $((left - 1)) >"$BOX/$1"; return 1; }; }
end() { kill -9 "$1"; while kill -0 "$1" 2>/dev/null; do :; done; }   # <pid>
if now "cut-at-$1"; then end "$(<"$BOX/line.pid")"; fi
if now "full-at-$1"; then : >"$BOX/disk-full"; prlimit --pid "$(<"$BOX/box.pid")" --fsize=0:; fi
if now "dies-at-$1"; then end "$(<"$BOX/box.pid")"; fi
EOF
stub ssh <<'EOF'
# ssh -o ConnectTimeout=15 <host> <words>: joins the words, and a shell parses them again, as ssh does.
# The box is a process of its own, as under sshd: when the line (the cat) is cut, ssh ends with 255 and
# the box goes on, until it writes to the line.
shift 3
reroot() { sed "s#/opt/tm8#$BOX&#g; s#/etc/tm8#$BOX&#g; s#/etc/systemd#$BOX&#g; s#/var/backups#$BOX&#g; s#/run/tm8#$BOX&#g; s#/sys/fs#$BOX&#g"; }
script=$(reroot)
# The unit files go along as text (UNIT_...). They name what systemd starts, and nothing starts it here.
if grep -v '^UNIT_' <<<"${script//"$BOX/"/}" | grep -nE '/(opt|etc|var|srv|home|root|run|sys|usr)/' >&2; then
  echo "ssh stub: not run, it names a path outside the sandbox: move it in reroot()" >&2; exit 97
fi
rm -f "$BOX/line" "$BOX/ended"; mkfifo "$BOX/line"
cat "$BOX/line" & line=$!; echo "$line" >"$BOX/line.pid"
# On a full disk nothing can be written into a file any more. All else still works: a rename, a folder, an empty file.
full=""; [[ ! -e $BOX/disk-full ]] || full="ulimit -Sf 0;"
path=$PATH; [[ ! -e $BOX/nth ]] || path=${PATH%/bin}/flaky   # one program does not start (see there)
{ env --default-signal=PIPE --ignore-signal=XFSZ PATH="$path" bash -c "echo \$\$ >'$BOX/box.pid'; $full exec $(reroot <<<"$*")" < <(printf '%s\n' "$script"); echo $? >"$BOX/ended"; } >"$BOX/line" 2>&1 &
wait "$line" 2>/dev/null || exit 255
code=$(<"$BOX/ended"); (( code <= 128 )) || code=255   # somebody has killed it: ssh has no better word for that
exit "$code"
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
[[ "$1 $2 $3" == "-u tm8 --" ]] || { echo "runuser stub: unexpected: $*" >&2; exit 97; }
export AS=tm8; shift 3
[[ "$1 $2" == "bash -lc" ]] || exec "$@"
if [[ -e $BOX/steps-leave && $3 == *"bun run build"* ]]; then tail -f /dev/null >/dev/null 2>&1 & echo $! >>"$BOX/left.pids"; fi
exec bash -c "$3"
EOF
stub node <<'EOF'
# node db/migrate.mjs <status|up> [--i-mean-prod], in the runner's words, from a ledger of "<file> <sum>".
[[ $1 != */dist/main.js ]] || exec host-program "$@"
if [[ $* == "-p require.resolve('node-pty/package.json')" ]]; then
  for up in . ../..; do [[ ! -e $up/node_modules/node-pty/package.json ]] || { realpath "$up/node_modules/node-pty/package.json"; exit; }; done
  echo "Cannot find module 'node-pty/package.json'" >&2; exit 1
fi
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
stub df <<EOF
# The real one, but for the disk of tm8's data.
[[ \$* != *"\$BOX/data"* ]] || { echo "size avail"; cat "\$BOX/data-disk"; exit; }
exec "$(type -P df)" "\$@"
EOF
stub psql <<'EOF'
case $* in
  *pg_database_size*) cat "$BOX/db-bytes" ;;
  *"internal.live_work_session_count()"*) cat "$BOX/at-work" ;;   # how many agents are at work, wherever they live
  *"'sessions_come_back'"*) [[ ! -e $BOX/come-back-off ]] || echo off ;;
  *) echo "psql stub: unexpected: $*" >&2; exit 97 ;;
esac
EOF
stub pg_dump <<'EOF'
for arg; do [[ $arg != --file=* ]] || cat "$BOX/ledger" >"${arg#--file=}"; done
step dump   # when it fails, what it wrote so far is still there, as with the real one
EOF
stub bun <<'EOF'
[[ $* == "run build" ]] || exit 0   # bun install
if [[ $PWD == */packages/tm8-ui ]]; then step ui && mkdir -p dist && : >dist/index.html; exit; fi
[[ ! -e $BOX/build-reads ]] || cat >/dev/null   # its stdin, which is the rest of the script
step build && mkdir -p packages/server/dist && : >packages/server/dist/index.js || exit 1
[[ -e packages/host/package.json ]] || exit 0
mkdir -p packages/host/dist; cp packages/host/main.ts packages/host/dist/main.js
# bun has two layouts: a link beside the package, or the root of the checkout ($BOX/bun-hoists).
pty=node_modules/.bun/node-pty@1/node_modules/node-pty; [[ ! -e $BOX/bun-hoists ]] || pty=node_modules/node-pty
mkdir -p $pty/{lib,build/Release}; for f in package.json lib/index.js build/Release/pty.node src; do echo "$f" >$pty/$f; done
[[ -e $BOX/bun-hoists ]] || { mkdir -p packages/host/node_modules; ln -sfn "$PWD/$pty" packages/host/node_modules/node-pty; }
EOF

# A session host is its socket and its group, where the real ones are, and $BOX/host/<prod-1>: what it says of itself.
stub systemctl <<'EOF'
# $BOX/active names the release that the running server was started from.
unit=${!#}; name=${unit#tm8-host@}; name=${name%.socket}
sock="$BOX/run/tm8-host/$name.sock"; group="$BOX/sys/fs/cgroup/system.slice/tm8-host@$name.service"
hangs_up() { for host in "$BOX"/host/*; do [[ ! -e $host ]] || sed -i 's/tm8=yes/tm8=no/' "$host"; done; }
case $1 in
  is-active) if [[ -e $BOX/$2-dead ]]; then echo failed; exit 3; fi
             if [[ -e $BOX/active ]]; then echo active; else echo inactive; exit 3; fi ;;
  daemon-reload) echo again >>"$BOX/units-read" ;;
  enable) for f in service socket; do [[ -s $BOX/etc/systemd/system/tm8-host@$name.$f ]] || { echo "Unit file tm8-host@$name.$f does not exist." >&2; exit 1; }; done
          if [[ ! -e $sock && -e $BOX/host/$name ]]; then echo "Socket service tm8-host@$name.service already active, refusing." >&2; exit 1; fi
          rm -f "$BOX/not-after-a-reboot"; [[ -e $sock ]] || { step "+$name" && mkdir -p "${sock%/*}" && : >"$sock"; } ;;
  is-enabled) [[ -e $sock && ! -e $BOX/not-after-a-reboot ]] ;;
  disable) [[ -e $sock ]] || exit 0
           step "-$name" && rm -f "$sock" "$BOX/host/$name" || exit 1
           [[ -e $BOX/ignores-the-end ]] || rm -rf "$group" ;;
  stop) step stop && rm -f "$BOX/active" && hangs_up ;;
  *) step "$1" && hangs_up && rm -f "$BOX/active" && before-tm8 && tm8-starts ;;
esac
EOF
stub before-tm8 <<'EOF'
# What tm8's own service runs before tm8, where a drop-in names something: with tm8's settings, as tm8's user, and
# with $$ for a $. What it says is in the journal, and when it fails tm8 does not start.
for conf in "$BOX"/etc/systemd/system/tm8-*.service.d/*.conf; do
  [[ -e $conf ]] || continue
  command=$(sed -n 's/^ExecStartPre=//p' "$conf")
  ( while IFS= read -r line || [[ -n $line ]]; do export "$line"; done < <(cat "$BOX"/etc/tm8/*.env)
    export AS=tm8; eval "${command//'$$'/'$'}" ) >>"$BOX/journal" 2>&1 \
    || { echo "Job for tm8 failed because the control process exited with error code." >&2; exit 1; }
done
EOF
stub tar <<EOF
# The real one. What lies in the checkout, agents can change: root may not read it for them.
[[ \$1 != -ch || \${AS-} == tm8 ]] || echo "root read out of the checkout" >>"\$BOX/wrong"
[[ ! -e \$BOX/disk-full ]] || ulimit -Sf 0
exec "$(type -P tar)" "\$@"
EOF
stub tm8-starts <<'EOF'
# tm8 takes an agent that it does not see for lost and brings it back. If that one lives on, it is there twice.
# It sees who lives in a host when its settings have the line, the socket is there, and it speaks that number.
checkout=("$BOX"/opt/tm8/*); release=$(git -C "${checkout[0]}" log -1 --format=%s); echo "$release" >"$BOX/active"
number() { sed -n "s/.*\"$1\": \[*\([0-9,]*[0-9]\).*/\1/p" "${checkout[0]}/packages/host/package.json" 2>/dev/null; }
speaks=$(number tm8Speaks); grep -q '^TM8_SESSION_HOSTS=' "$BOX"/etc/tm8/*.env || speaks=""
wrong() { echo "$release started, and $*" >>"$BOX/wrong"; }
for group in "$BOX"/sys/fs/cgroup/system.slice/*; do
  grep -qs 'populated 1' "$group/cgroup.events" || continue
  name=${group##*@}; name=${name%.service}
  if [[ ,$speaks, == *",${name##*-},"* && -e $BOX/run/tm8-host/$name.sock ]]; then continue; fi
  [[ $(cat "$BOX/host/$name" 2>/dev/null) == *"agents=0 others=0 ended=0"* ]] || wrong "did not see who lives in $name"
done
[[ -n $speaks ]] || exit 0
top=0
for sock in "$BOX"/run/tm8-host/*.sock; do
  name=${sock##*/}; name=${name%.sock}; n=${name##*-}
  [[ -e $sock && ,$speaks, == *",$n,"* ]] || { wrong "found $name, which it cannot speak to"; continue; }
  wake "$name"; [[ -e $BOX/no-line ]] || sed -i 's/tm8=no/tm8=yes/' "$BOX/host/$name"
  drain=no; [[ ! -e $BOX/stays-drained ]] && (( n >= $(number protocol) )) || drain=yes   # said to each of them, at each connect
  sed -i "s/draining=[a-z]*/draining=$drain/" "$BOX/host/$name"
  (( n <= top )) || top=$n
done
[[ $top == "$(number protocol)" ]] || wrong "its own host is not there"
[[ ! -e $BOX/comes-back ]] || sed -i 's/agents=0/agents=3/' "$BOX/host/$name"   # 480: into the host that tm8 uses
EOF
stub wake <<'EOF'
# <prod-1>: systemd starts a host when somebody connects to its socket.
[[ ! -e $BOX/host/$1 ]] || exit 0
group="$BOX/sys/fs/cgroup/system.slice/tm8-host@$1.service"; mkdir -p "$BOX/host" "$group"
echo "populated 1" >"$group/cgroup.events"; echo "agents=0 others=0 ended=0 draining=no tm8=no" >"$BOX/host/$1"
EOF
stub host-program <<'EOF'
# <its folder>/dist/main.js --version, or --ask <socket>
[[ ${AS-} == tm8 ]] || echo "root ran a program that agents can write" >>"$BOX/wrong"
if [[ -e $BOX/steps-leave ]]; then tail -f /dev/null >/dev/null 2>&1 & echo $! >>"$BOX/left.pids"; fi
home=${1%/dist/main.js}
for f in lib/index.js build/Release/pty.node; do [[ -e $home/node_modules/node-pty/$f ]] || { echo "Cannot find node-pty/$f" >&2; exit 1; }; done
number=$(sed -n 's/.*"protocol": \([0-9]*\).*/\1/p' "$home/package.json")
if [[ $2 == --version ]]; then echo "tm8-host, protocol $number"; exit 0; fi
name=${3##*/}; name=${name%.sock}
late=$(cat "$BOX/$name-late" 2>/dev/null || echo 0)   # on a busy machine it leaves that many questions without an answer
[[ $late == 0 ]] || { echo $((late - 1)) >"$BOX/$name-late"; exit 1; }
[[ $2 == --ask && -e $3 && ! -e $BOX/$name-silent ]] || { echo "no answer from $3" >&2; exit 1; }
wake "$name"; echo "protocol=$number $(<"$BOX/host/$name")"
EOF
stub curl <<'EOF'
[[ -e $BOX/active && ! -e $BOX/health-fails ]] || exit 7
[[ ! -e $BOX/sick-with-hosts ]] || ! grep -q '^TM8_SESSION_HOSTS=' "$BOX"/etc/tm8/*.env || exit 7
if [[ -e $BOX/no-database ]]; then echo '{"status":"ok","db":"unavailable","tracking":{"status":"ok"}}'; else echo '{"db":"ok"}'; fi
EOF
stub id <<<'goes-wrong begin; echo 0'   # each script asks first of all who it is
stub chown <<<':'
stub sleep <<'EOF'
# Nobody waits here. Only the kernel has done meanwhile what somebody wrote into cgroup.kill.
for kill in "$BOX"/sys/fs/cgroup/system.slice/*/cgroup.kill; do
  [[ ! -e $kill || -e $BOX/cannot-die ]] || { rm "$kill"; echo "populated 0" >"${kill%/*}/cgroup.events"; }
done
EOF

stub timeout <<'EOF'
# <seconds> <command>: nobody waits for one that hangs either.
[[ ! -e $BOX/hangs ]] || exit 124
exec "${@:2}"
EOF
# Every program that the script on the box calls, but the one with the number $BOX/nth does not start.
mkdir "$TMP/flaky"; cat >"$TMP/flaky/any" <<EOF
#!$(type -P bash)
exec 7>>"\$BOX/calls.lock"; "$(type -P flock)" 7; n=\$((\$(<"\$BOX/calls") + 1)); echo \$n >"\$BOX/calls"; exec 7>&-
name=\${0##*/}; if [[ \$n == "\$(<"\$BOX/nth")" ]]; then echo "\$name \$*" >"\$BOX/did-not-start"; echo "\$name: Cannot allocate memory" >&2; exit 1; fi
PATH="$BIN" exec "$BIN/\$name" "\$@"
EOF
chmod +x "$TMP/flaky/any"
for tool in "$BIN"/*; do case ${tool##*/} in bash|env) ln -s "$tool" "$TMP/flaky/" ;; *) ln -s any "$TMP/flaky/${tool##*/}" ;; esac; done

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
host() { # <number> <the numbers its tm8 speaks> <code>: the next release brings this session host, with the files for systemd of this checkout
  mkdir -p "$ORIGIN/packages/host" "$ORIGIN/deploy"; rm -rf "$ORIGIN/deploy/host"; cp -r "$FILES" "$ORIGIN/deploy/host"; echo "$3" >"$ORIGIN/packages/host/main.ts"
  printf '{\n  "name": "@tm8/host",\n  "tm8Host": { "protocol": %s, "tm8Speaks": [%s] }\n}\n' "$1" "$2" >"$ORIGIN/packages/host/package.json"
}
release old 001_one='create table one();'
release broken 002_two='create table two();' 003_three=BREAKS
release next 003_three='create table three();'
release back 480_sessions_come_back='create table session_comebacks();'   # brings sessions back, and knows no hosts
host 1 "" a;    release unused   # brings a host that its tm8 does not use yet
host 1 1 a;     release host1
host 1 1 b;     release host1b   # another program under the same number
host 1 1 a; sed -i 's/^MemoryMax=.*/MemoryMax=1G/' "$ORIGIN/deploy/host/tm8-host@.service"; release tighter   # ... and other limits under it
host 2 1,2 c;   release host2
host 3 2,3 d;   release host3
sed -i 's/"tm8Speaks"/"speaks"/' "$ORIGIN/packages/host/package.json"; release garbled
commit() { git -C "$ORIGIN" rev-parse "$1" | cut -c1-12; }   # <release>
OLD=$(commit old)
git -C "$ORIGIN" checkout -q -b somebodys host2   # a branch that is not in main, with a host for another user
sed -i 's/^User=.*/User=somebody/' "$ORIGIN/deploy/host/tm8-host@.service"; git -C "$ORIGIN" commit -qam somebodys; git -C "$ORIGIN" checkout -q main
git clone -q "$ORIGIN" "$DEV"
# The person's checkout, with the scripts under test in it.
scripts_in() { mkdir -p "$1/deploy/utho"; cp -r "$SCRIPTS/." "$1/deploy/utho"; }   # <checkout>
SCRIPTS="$(dirname "$DEPLOY")"; scripts_in "$DEV"; DEPLOY="$DEV/deploy/utho/${DEPLOY##*/}" SETUP="$DEV/deploy/utho/host-setup.sh"

sandbox() { env -i PATH="$BIN" HOME="$TMP" TMPDIR="$TMP/tmp" BOX="$BOX" "$@"; }
box() { # <prod|staging> <port> [release]: it runs that release (`old`), its database has what it needs, and one older dump is there
  rm -rf "$BOX"; mkdir -p "$BOX/opt/tm8" "$BOX/etc/tm8" "$BOX/etc/systemd/system" "$BOX/var/backups/tm8" "$BOX/run"
  git clone -q --branch "${3:-old}" "$ORIGIN" "$BOX/opt/tm8/$1"; git -C "$BOX/opt/tm8/$1" checkout -q --detach
  printf 'TM8_DATABASE_URL=postgres://tm8_app@127.0.0.1:%s/tm8_%s\nTM8_PG_PORT=%s\nTM8_DATA_DIR=%s/data\n' "$2" "$1" "$2" "$BOX" >"$BOX/etc/tm8/$1.env"
  echo "200000000000 50000000000" >"$BOX/data-disk"; : >"$BOX/ledger"; echo "${3:-old}" >"$BOX/active"; echo 1000 >"$BOX/db-bytes"; echo older >"$BOX/var/backups/tm8/older.dump"; echo 5 >"$BOX/at-work"
  git -C "$ORIGIN" rev-parse "${3:-old}" >"$BOX/etc/tm8/$1.deployed"   # deploy.sh has put that release there
  (cd "$BOX/opt/tm8/$1" && sandbox TM8_DATABASE_URL=sandbox node db/migrate.mjs up >/dev/null && sandbox bun run build)
}
git_says() { git -C "$ORIGIN" rev-parse "$1" >"$BOX/opt/tm8/prod/.git/HEAD"; }   # <release>: which commit lies on the box, says that file. It belongs to tm8
fails() { echo "${2:-99}" >"$BOX/$1-fails"; }   # <step> [times]
cut_at() { : >"$BOX/cut-at-$1"; }               # <step>: Ctrl-C, or the network, during it
goes_wrong() { echo "${3:-0}" >"$BOX/$1-at-$2"; }   # <cut|dies|full> <step> [how many times nothing happens there first]
types() { # <what the person types when asked> <script> <its args>: from a clone, as a person runs it
  : >"$BOX/log"
  OUT=$(cd "${FROM:-$DEV}" && sandbox bash "${@:2}" 2>&1 <<<"$1" | sed 's/\x1b\[[0-9;]*m//g'); RC=$?
  for _ in {1..200}; do [[ ! -s $BOX/ended ]] || break; sleep 0.05; done   # after a cut, the box goes on
  DID=$(tr '\n' ' ' <"$BOX/log"); DID=${DID% }
  [[ ! -s $BOX/wrong ]] || { report "NO tm8 STARTS BESIDE AGENTS THAT IT DOES NOT SEE ($*)" 1 "$(<"$BOX/wrong")"; rm "$BOX/wrong"; }
}
deploy() { types "deploy prod" "$DEPLOY" "$@"; }   # <args of deploy.sh>
setup() { types "${2#--} $1" "$SETUP" "$@"; }      # <args of host-setup.sh>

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
noted() { git -C "$ORIGIN" log -1 --format=%s "$(<"$BOX/etc/tm8/prod.deployed")"; ls "$BOX/etc/tm8" | grep -v -e '^prod.env$' -e '^prod.deployed$'; }   # what deploy.sh got through with last, and what else lies there
typed() { sed -nE 's#^ *\./deploy/utho/(deploy\.sh )?##p' <<<"$OUT"; }   # the commands the person is told to type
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
FROM="$TMP"; deploy prod next --plan; FROM=""; says "... from whichever folder it is typed in" 002_two.sql "create table two();" "create table three();"
# A name means the branch or the tag that is called exactly that.
git -C "$ORIGIN" branch aaa/next somebodys; git -C "$ORIGIN" branch both next; git -C "$ORIGIN" tag -am both both old; git -C "$ORIGIN" tag -am tagged tagged next
deploy prod next --plan; says "a branch that only ends in that name is another one" "next → $(git -C "$ORIGIN" rev-parse next)"
deploy prod tagged --plan; says "a tag stands for its commit" "tagged → $(git -C "$ORIGIN" rev-parse next)"
deploy prod both; is "a branch and a tag of one name: refused" "exit 1 []" "exit $RC [$DID]"; says "... and what to type instead" "$(commit next) is the branch, $OLD the tag"
# A number, as every line names one that says what to type, is a commit. A branch or a tag can be called like it.
like=$(commit next); git -C "$ORIGIN" branch "$like" somebodys; deploy prod "$like" --plan; says "a number is a commit, and not the branch of that name" "→ $(git -C "$ORIGIN" rev-parse next)"
git -C "$ORIGIN" branch -qD "$like"; git -C "$ORIGIN" tag "$like" somebodys; git -C "$DEV" fetch -q origin; deploy prod "$like" --plan; says "... nor the tag" "→ $(git -C "$ORIGIN" rev-parse next)"
git -C "$ORIGIN" tag -d "$like" >/dev/null; git -C "$DEV" tag -d "$like" >/dev/null
git -C "$ORIGIN" checkout -q -b later next; git -C "$ORIGIN" commit -q --allow-empty -m later; git -C "$ORIGIN" checkout -q main
deploy prod "$(commit later)" --plan; says "... one that this computer has not seen yet is fetched" "→ $(git -C "$ORIGIN" rev-parse later)"
deploy prod 123456789abc; is "... one that nobody has: refused" "exit 1 []" "exit $RC [$DID]"; says "... and why" "does not exist on origin"
git -C "$DEV" commit -q --allow-empty -m mine; deploy prod "$(git -C "$DEV" rev-parse HEAD)"; is "... one that was never pushed: refused" "exit 1 []" "exit $RC [$DID]"; says "... and why" "NO remote branch"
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
says "cut at 'start', and the new server does not answer: --status says so" "unhealthy after 60s" "tm8-prod is active"
is "... and the one thing to type" "prod $OLD" "$(typed)"

# Somebody kills the script on the box, or the server goes down. Then nobody has written how to go on, and --status says it.
for step in stop up start; do
  box prod 5442; goes_wrong dies $step; deploy prod next; deploy prod --status
  if [[ -e $BOX/active ]]; then is "killed at '$step', and tm8 runs: --status says how to finish it" "prod $(commit next)" "$(typed)"
  else is "killed at '$step', and tm8 is down: --status says how to have it back" "prod $OLD" "$(typed)"; fi
  read -r -a command < <(typed); deploy "${command[@]:-none}"; is "... which gets through" "0 yes" "$RC $([[ -e $BOX/active ]] && echo yes)"
  rm -rf "$TMP"/tmp/*   # its temp dir: a script that is killed takes nothing away
done

# What a deploy goes back to, it reads in a note that only root writes. .git on the box belongs to tm8.
box prod 5442; deploy prod next; is "a deploy that got through is noted" next "$(noted)"
fails build; deploy prod back; is "... one that failed is not" next "$(noted)"
deploy prod back --plan; is "... and the plan does not wonder at what that one has left in the checkout" "" "$(grep 'has not put that there' <<<"$OUT")"
git -C "$ORIGIN" rev-parse somebodys >"$BOX/var/backups/tm8/RAN_BEFORE_prod"; deploy prod --status
says "an older deploy.sh has failed, and has noted what .git named: this note counts more" "Before it, $(commit next) ran"
box prod 5442; git_says somebodys; deploy prod next --plan
says "the plan goes by that note, and says when .git names something else" "deployed: $OLD" "the checkout on the box is at $(commit somebodys)" "it goes back to $OLD"
fails up 3; deploy prod next; is "... and so does the way back" "prod $OLD" "$(typed)"
deploy prod --status; is "... also in --status" "prod $OLD" "$(typed)"
box prod 5442; rm "$BOX/etc/tm8/prod.deployed"; fails up 3; deploy prod next; is "no deploy has noted anything yet: the way back is what lay there" "prod $OLD" "$(typed)"
rm "$BOX/up-fails"; deploy prod next; ran "... and it gets through" deployed "$MIGRATED"; is "... and is noted" next "$(noted)"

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
stopped "a step swallows the rest of the script" "$BUILT" "$OLD_RUNS" "" "did not reach its end" "tm8-prod is active"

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
stopped "the new server does not answer" "$BUILT stop up start" "$NEXT_RUNS" "prod $OLD" "unhealthy after 60s" "tm8-prod is active"
box prod 5442; : >"$BOX/no-database"; deploy prod next
stopped "it answers, and has no database: that is not well, whatever else in its answer is ok" "$BUILT stop up start" "$NEXT_RUNS" "prod $OLD" "unhealthy after 60s"
box staging 5443; : >"$BOX/tm8-staging-ui-dead"; deploy staging next
stopped "one of two units is not up" "status dump checkout build stop up start" "$NEXT_RUNS" "staging $OLD" \
  "tm8-staging-ui is failed after deploy" "tm8 is DOWN" "tm8-staging is active"
box prod 5442; : >"$BOX/up-skips"; deploy prod next
stopped "something is still pending after the start" "$MIGRATED" "next runs, on 001 " "prod $OLD" \
  "deploy FAILED" "1 applied, 2 pending, 0 drifted" "tm8-prod is active"

OUT=$(grep -nE 'pg_restore.*(--clean| -c )' "$GUIDE"; grep -n 'pg_restore --create' "$GUIDE" | grep -v -- '--exit-on-error')
[[ -z $OUT ]]; report "the operator guide restores no dump over a live database" $? "it says:"

# ==== 5. agents live in a session host ========================================================
did() { [[ "$RC [$DID]" == "$2 [$3]" ]]; report "$1" $? "want exit $2 [$3], got exit $RC [$DID]"; }   # <name> <exit> <what was done>
hosts() { # those that tm8 finds, and the settings line that makes it look
  local s p u; s=$(ls "$BOX/run/tm8-host" 2>/dev/null | sed 's/\.sock$//' | xargs) p=$(ls "$BOX/opt/tm8-host" 2>/dev/null | grep -v before-tm8 | xargs)
  u=$(ls "$BOX/etc/systemd/system" | sed -n 's/^tm8-host@\(.*\)\.service$/\1/p' | xargs)
  [[ "$s, $s" == "$p, $u" ]] || s="sockets of [$s], programs of [$p], units of [$u]"
  if grep -q '^TM8_SESSION_HOSTS=' "$BOX"/etc/tm8/*.env; then echo "on: ${s:-none}"; else echo "off: ${s:-none}"; fi
}
lives() { sed -i "s/agents=[0-9]* others=[0-9]* ended=[0-9]*/agents=$2 others=$3 ended=${4:-0}/" "$BOX/host/$1"; }   # <prod-1> <agents> <others> [ended]
who() { sed 's/ ended.*//' "$BOX/host/$1" 2>/dev/null || echo gone; }   # <prod-1>
all_files() { (cd "$BOX" && find etc run opt/tm8-host sys host ! -name '*.lock' ! -name '*.deployed' -type f -exec sha256sum {} + 2>/dev/null | sort); }
hosted() { # <release> <host>: a box that runs it, with 7 agents and 2 other programs in its host
  [[ -e $TMP/$1 ]] || { box prod 5442 "$1"; setup prod --on; cp -a "$BOX" "$TMP/$1"; }
  rm -rf "$BOX"; cp -a "$TMP/$1" "$BOX"; rm "$BOX/units-read"; lives "$2" 7 2
}
ends_with() { is "$1" "$(printf '%s\n' "${@:2}")" "$(tail -n $(($# - 1)) <<<"$OUT" | sed 's/^ *//')"; }   # <name> <line>...: the last ones, word for word
ALL="on 001 002 003 480 " BACKWARD="status checkout build ui stop -prod-1 start status"
MISSING="Missing: who lived in host prod-1 (7 agents and 2 other programs)."
THEY_COME="The agents come back by themselves, a minute or two after the start. Terminals and tools do not."

# ---- putting it there ----
box prod 5442 back; setup prod --install
did "--install, and tm8 knows no hosts: refused" 1 ""; says "... and what comes first" "does not use session hosts yet" "./deploy/utho/deploy.sh prod main"
box prod 5442 unused; setup prod --on
did "--on, and tm8 has the program but does not use it yet: refused" 1 ""
box prod 5442 host1; before=$(all_files); setup prod --install
did "--install" 0 "+prod-1"
is "... tm8 goes on as before" "host1 runs, $ALL off: prod-1" "$(now) $(hosts)"
says "... and what to type next" "host-setup.sh prod --status" "host-setup.sh prod --on" "host-setup.sh prod --undo"
is "... of what was built, only what a host needs is there" \
  "dist/main.js node_modules/node-pty/build/Release/pty.node node_modules/node-pty/lib/index.js node_modules/node-pty/package.json package.json service socket" \
  "$(cd "$BOX/opt/tm8-host/prod-1" && find . -type f | sed 's#^\./##' | sort | xargs)"
for f in service socket; do
  is "... its unit file, the $f, is the one of this checkout" "$(<"$FILES/tm8-host@.$f")" "$(sed "s#$BOX##g" "$BOX/etc/systemd/system/tm8-host@prod-1.$f")"
done
setup prod --install; did "... typed twice: nothing is done" 0 ""
box prod 5442 host1; mkdir "$TMP/elsewhere"; FROM="$TMP/elsewhere"; setup prod --install; did "... typed in another folder" 0 "+prod-1"
deploy prod host1; ran "... and so is a deploy" deployed "$RESTARTED"; FROM=""
setup prod --status; says "... --status" "prod-1: nobody lives in it" "live inside tm8, and end when it restarts. The host is not switched on"
deploy prod host1b; ran "a deploy while it is not switched on leaves it alone" deployed "$RESTARTED"
says "... and the plan says who ends" "5 agents are at work inside tm8. They END" "come back by themselves"
setup prod --install; did "... then --install brings the newer program: nobody lives there" 0 "-prod-1 +prod-1"
is "... it does" b "$(<"$BOX/opt/tm8-host/prod-1/dist/main.js")"
setup prod --undo; did "--undo, and nobody uses it: tm8 is not restarted" 0 "-prod-1"
is "... nothing of it is left" "$before" "$(all_files)"
setup prod --undo; did "... typed twice: nothing is done" 0 ""; says "... and says so" "nothing to take back"
box prod 5442 host1; : >"$BOX/prod-1-silent"; setup prod --on
did "the host does not answer: tm8 is not touched" 1 "+prod-1"; says "... and how to take it back" "tm8 was not touched" "host-setup.sh prod --undo"
is "... it is not on" "off: prod-1" "$(hosts)"
setup prod --install; did "... and it is not taken for good the second time" 1 ""
box prod 5442 host1; before=$(all_files); fails +prod-1; setup prod --install
did "systemd does not take the host: --install says so" 1 "+prod-1"; says "... and what to type" "systemd does not take" "host-setup.sh prod --undo"
setup prod --undo; is "... which leaves nothing of that try behind" "$before" "$(all_files)"
# Agents can write in the checkout, and root copies out of it.
box prod 5442 host1; mkfifo "$BOX/opt/tm8/prod/packages/host/dist/pipe"; setup prod --install
did "in the checkout lies something that is no plain file: root makes no copy of it" 1 ""; is "... and leaves nothing behind" "$before" "$(all_files)"
rm "$BOX/opt/tm8/prod/packages/host/dist/pipe"; chmod 4777 "$BOX/opt/tm8/prod/packages/host/dist/main.js"; setup prod --install
is "... no file brings a right of its own along, and the host can read all of it" "755 755" "$(stat -c %a "$BOX/opt/tm8-host/prod-1/dist/main.js" "$BOX/opt/tm8-host/prod-1" | xargs)"
box prod 5442 host1; rm "$BOX/opt/tm8/prod/packages/host/node_modules/node-pty/build/Release/pty.node"; setup prod --install
did "the build is not whole: it does not get there" 1 ""; is "... and nothing is left of the try" "$before" "$(all_files)"
rm -r "$BOX/opt/tm8/prod/node_modules" "$BOX/opt/tm8/prod/packages/host/node_modules"; setup prod --install
did "... nor without the package it needs" 1 ""; says "... and it says which" "there is no node-pty"
: >"$BOX/bun-hoists"; (cd "$BOX/opt/tm8/prod" && sandbox bun run build); setup prod --install
did "bun has put that package at the root of the checkout: it is found" 0 "+prod-1"

# ---- switching it on ----
box prod 5442 host1; types "no" "$SETUP" prod --on
did "--on, and the person does not type the word" 1 ""; is "... nothing was changed" "off: none" "$(hosts)"
says "... who ends stood there first" "5 agents are at work inside tm8. They END" "come back by themselves, a minute or two after the start"
: >"$BOX/come-back-off"; types "no" "$SETUP" prod --on
says "... also that they do not come back, where that is switched off" "do NOT come back by themselves" "switched off in tm8"
rm "$BOX/come-back-off"; echo "200000000000 9000000000" >"$BOX/data-disk"; types "no" "$SETUP" prod --on
says "... nor when the disk is too full for them" "do NOT come back by themselves as things are: only 8 of 186 GB are free" "Make room there FIRST"
echo "200000000000 50000000000" >"$BOX/data-disk"; printf 'LAST=has no newline' >>"$BOX/etc/tm8/prod.env"; chmod 600 "$BOX/etc/tm8/prod.env"; setup prod --on
did "--on, also without --install" 0 "+prod-1 restart"; is "... it is on" "on: prod-1" "$(hosts)"
is "... by one line in the settings" "LAST=has no newline TM8_SESSION_HOSTS=$BOX/run/tm8-host/prod-*.sock" "$(tail -n 2 "$BOX/etc/tm8/prod.env" | tr '\n' ' ' | sed 's/ $//')"
is "... which stay closed to everybody else" 600 "$(stat -c %a "$BOX/etc/tm8/prod.env")"
setup prod --on; did "... typed twice: no second restart" 0 ""; says "... and says so" "on already"
lives prod-1 1 0; setup prod --status; says "... --status says who lives there" "prod-1: 1 agent"
box prod 5442 host1; git -C "$BOX/opt/tm8/prod" checkout -q --detach "$(commit host1b)"; setup prod --on
says "an older deploy.sh has put there what runs: --on cannot name it, and names the newest" "deploy.sh prod main     deploy.sh has not put there what runs now"
box staging 5443 host1; types "" "$SETUP" staging --on; did "staging asks for no word" 0 "+staging-1 restart"

# THE EASIEST PLACE TO GET TWO OF ONE AGENT: tm8 starts with the host, the agents come back into it, and then tm8
# is to run without it after all. `comes-back` puts them there, and the stub of tm8 looks at the start whether it sees them.
for trouble in sick-with-hosts no-line; do
  box prod 5442 host1; before=$(all_files); : >"$BOX/$trouble"; : >"$BOX/comes-back"; setup prod --on
  did "--on, and tm8 does not come up with the host ($trouble): the host ends BEFORE tm8 starts without it" 1 "+prod-1 restart stop -prod-1 start"
  is "... the line is out again, and tm8 runs" "host1 runs, $ALL off: none" "$(now) $(hosts)"
  says "... and says so" "the line is taken back" "tm8 runs as before, without the host"
done
box prod 5442 host1; for f in sick-with-hosts comes-back ignores-the-end cannot-die; do : >"$BOX/$f"; done; setup prod --on
did "... and somebody in the host cannot be ended: tm8 starts WITH it, and sees them" 1 "+prod-1 restart stop -prod-1 +prod-1 start"
is "... the line stays" "on: prod-1" "$(hosts)"; says "... and why" "cannot be ended" "tm8 does NOT answer"; is "... and what to type" "host-setup.sh prod --undo" "$(typed)"

# ---- --undo, with agents in the host ----
hosted host1 prod-1; types "no" "$SETUP" prod --undo
did "--undo, and the person does not type the word" 1 ""
says "... who ends stood there first" "host prod-1: 7 agents and 2 other programs." "ALL OF THEM END" "come back by themselves"
setup prod --undo; did "--undo: the host ends BEFORE tm8 starts without it" 0 "stop -prod-1 start"
is "... nothing of it is left" "$before" "$(all_files)"
hosted host1 prod-1; : >"$BOX/ignores-the-end"; setup prod --undo
did "... also when somebody in it does not end when asked: the kernel ends them" 0 "stop -prod-1 start"
hosted host1 prod-1; : >"$BOX/ignores-the-end"; : >"$BOX/cannot-die"; setup prod --undo
did "... and when nothing ends them, tm8 starts WITH the host, as before" 1 "stop -prod-1 +prod-1 start"
is "... it is still on" "host1 runs, $ALL on: prod-1" "$(now) $(hosts)"; says "... and why" "cannot be ended" "there twice"
for step in stop -prod-1 start; do
  hosted host1 prod-1; cut_at "$step"; setup prod --undo
  is "--undo, cut at '$step': the box finishes it" "[stop -prod-1 start] host1 runs, $ALL off: none" "[$DID] $(now) $(hosts)"
  says "... and what to type" "$SETUP prod --status"
done
box prod 5442 host1; cut_at restart; setup prod --on
is "--on, cut at 'restart': the box finishes it" "[+prod-1 restart] host1 runs, $ALL on: prod-1" "[$DID] $(now) $(hosts)"

# ---- when not to begin ----
box prod 5442 host1; exec 8>"$BOX/run/tm8-deploy-prod.lock"; flock 8
for word in --install --on --undo; do
  setup prod $word; did "$word while the lock is held: nothing is done" 1 ""; says "... and by whom it can be" "a deploy is still going on here, or the nightly copy of the database"
done
exec 8>&-; is "... only root can open that lock: whoever can, can hold it" 600 "$(stat -c %a "$BOX/run/tm8-deploy-prod.lock")"
fails build; deploy prod host2; setup prod --on
did "--on after a deploy that did not get through: it would start the wrong files" 1 ""; says "... and why" "did not get through"
is "... and what comes first" "prod $(commit host1)" "$(typed)"
hosted host1 prod-1; fails build; deploy prod back; setup prod --undo; is "... the same for --undo" "1 prod $(commit host1)" "$RC $(typed)"
rm "$BOX/build-fails"; read -r -a command < <(typed); deploy "${command[@]:-none}"; setup prod --undo; did "... which then gets through" 0 "stop -prod-1 start"

# ---- --on, where it is on already ----
# It restarts tm8 at most and takes nothing away. Before the word stands who lives in the host.
no_line() { sed -i 's/tm8=yes/tm8=no/' "$BOX"/host/*; }   # tm8 has no line to its hosts
down() { rm "$BOX/active"; no_line; }                     # ... because it does not run
live_on() { is "... nobody in the host has ended, and it is still on" "agents=7 others=2 on: prod-1" "$(who prod-1) $(hosts)"; }
hosted host1 prod-1; echo 3 >"$BOX/prod-1-late"; setup prod --on
did "a busy machine, and the host answers late: --on waits, sees that it is on, and does nothing" 0 ""; live_on; says "... and says so" "on already"
hosted host1 prod-1; down; types no "$SETUP" prod --on
says "tm8 is down, and its agents live on in the host: --on says so" "host prod-1: 7 agents and 2 other programs. Nobody there ends."
is "... and not that nobody is at work, or that anybody ends" "" "$(grep -iE 'at work|END |come back' <<<"$OUT")"
setup prod --on; did "... after the word it starts tm8" 0 restart; live_on
hosted host1 prod-1; down; fails health; setup prod --on; did "... and tm8 does not come up: nothing is taken away" 1 restart; live_on
says "... what it says" "tm8 does NOT answer" "journalctl -u tm8-prod"; is "... and what to type: what ends nobody" "prod $(commit host1)" "$(typed)"
hosted host1 prod-1; no_line; : >"$BOX/no-line"; setup prod --on
did "tm8 does not find its host, and does not after a restart either: nothing is taken away" 1 restart; live_on
says "... what it says" "host prod-1 takes no agents from it"; is "... and what to type: what ends nobody" "prod $(commit host1)" "$(typed)"
hosted host1 prod-1; no_line; echo 's/ ended=/ ended:/' >"$BOX/at-restart"; setup prod --on
did "the host makes no sense any more after the restart: nothing is taken away" 1 restart; live_on
hosted host1 prod-1; : >"$BOX/prod-1-silent"; setup prod --on
did "the host does not answer at all: tm8 is not touched" 1 ""; live_on; says "... and why" "host prod-1 does not answer" "tm8 was not touched"
hosted host1 prod-1; sed -i '/^TM8_SESSION_HOSTS=/d' "$BOX/etc/tm8/prod.env"; down; : >"$BOX/sick-with-hosts"; setup prod --on
did "somebody had taken the line out while they live there, and tm8 does not come up with it: nobody ends" 1 restart; live_on
# An --on that was killed between the line and the restart: tm8 has never run with the host.
box prod 5442 host1; setup prod --install; echo "TM8_SESSION_HOSTS=$BOX/run/tm8-host/prod-*.sock" >>"$BOX/etc/tm8/prod.env"; : >"$BOX/sick-with-hosts"
types no "$SETUP" prod --on; says "the line is there, and tm8 holds its agents itself: --on says that they end" "5 agents are at work inside tm8. They END"
setup prod --on; is "... and when tm8 does not come up with the host, how to go back" "1 host-setup.sh prod --undo" "$RC $(typed)"
setup prod --undo; did "... which does" 0 "stop -prod-1 start"; is "... the box" "host1 runs, $ALL off: none" "$(now) $(hosts)"
# Two releases with new hosts came between --install and --on.
box prod 5442 host1; setup prod --install; deploy prod host3; setup prod --on
did "an empty host that this tm8 does not speak to is switched off first" 0 "-prod-1 +prod-3 restart"; is "... the box" "host3 runs, $ALL on: prod-3" "$(now) $(hosts)"
box prod 5442 host1; setup prod --install; deploy prod host3; lives prod-1 1 0; setup prod --on
did "... and when somebody lives in it: nothing is done" 1 ""; is "... and what to type" "prod $(commit host3)" "$(typed)"

# ---- the disk is full ----
# What is needed after the stop is written before it. After it there is only a rename.
settings() { stat -c '%a %n' "$BOX"/etc/tm8/* | sed "s#$BOX/etc/tm8/##" | xargs; cat "$BOX/etc/tm8/prod.env"; }   # each file there, and what stands in the one that counts
ready() { chmod 600 "$BOX/etc/tm8/prod.env"; echo 'PASSWORD=a b' >>"$BOX/etc/tm8/prod.env"; was=$(settings); }
hosted host1 prod-1; ready; : >"$BOX/disk-full"; setup prod --undo
did "--undo on a full disk: nothing is stopped" 1 ""; live_on; says "... and why" "Is the disk full?" "tm8 was not touched"; is "... no copy of the settings is left" "$was" "$(settings)"
hosted host1 prod-1; ready; goes_wrong full stop; setup prod --undo
did "... full from the stop on: it gets through" 0 "stop -prod-1 start"; is "... the box" "host1 runs, $ALL off: none" "$(now) $(hosts)"
is "... its settings are whole, closed, and alone there" "$(grep -v '^TM8_SESSION_HOSTS=' <<<"$was")" "$(settings)"
box prod 5442 host1; ready; : >"$BOX/disk-full"; setup prod --install; did "--install on a full disk" 1 ""; says "... and why" "Is the disk full?"
box prod 5442 host1; ready; setup prod --install; : >"$BOX/disk-full"; setup prod --on
did "--on on a full disk: tm8 is not touched" 1 ""; is "... no copy of the settings is left" "$was" "$(settings)"
hosted host1 prod-1; down; : >"$BOX/disk-full"; setup prod --on
did "tm8 is down, its agents live on in the host, and the disk is full: --on starts tm8 all the same" 0 restart; live_on
box prod 5442 host1; ready; : >"$BOX/sick-with-hosts"; goes_wrong full restart; setup prod --on
did "... full from the restart on, and tm8 does not come up with the host: the line goes all the same" 1 "+prod-1 restart stop -prod-1 start"
is "... the box" "host1 runs, $ALL off: none $was" "$(now) $(hosts) $(settings)"

# ---- --undo ends with the question whether tm8 runs ----
hosted host1 prod-1; fails start 1; setup prod --undo
did "tm8 does not start at the first try: it is started again" 1 "stop -prod-1 start start"; is "... the box" "host1 runs, $ALL off: none" "$(now) $(hosts)"
says "... and it says so" "systemctl start failed" "tm8 runs, and holds its agents itself"; is "... and what to type" "host-setup.sh prod --undo" "$(typed)"
hosted host1 prod-1; fails start; setup prod --undo
did "it does not start at all" 1 "stop -prod-1 start start"; says "... and it says so" "tm8 does NOT answer" "journalctl -u tm8-prod"; is "... and what to type" "host-setup.sh prod --undo" "$(typed)"
setup prod --undo; did "... typed again, and it still does not: no success" 1 "start start"; says "... and it says so" "tm8 does NOT answer"
is "... and what else to type" "prod $(commit host1)" "$(typed)"
rm "$BOX/start-fails"; setup prod --undo; did "... typed again later: it starts tm8" 0 start; is "... the box" "host1 runs, $ALL off: none" "$(now) $(hosts)"
hosted host1 prod-1; fails health; setup prod --undo; setup prod --undo; is "it runs and does not answer, also when --undo is typed twice: no success" "1 prod $(commit host1)" "$RC $(typed)"
hosted host1 prod-1; : >"$BOX/no-database"; setup prod --undo; did "it answers, and has no database: no success" 1 "stop -prod-1 start"
box prod 5442 host1; rm "$BOX/active"; setup prod --undo; did "nothing is to be taken back, but tm8 is down: --undo starts it" 0 start
# Somebody has taken the line out while 7 agents live in the host. Then the host does not end, and tm8 has to look into it again.
hosted host1 prod-1; sed -i '/^TM8_SESSION_HOSTS=/d' "$BOX/etc/tm8/prod.env"; fails -prod-1 1; setup prod --undo
did "the line is out already, and systemd does not end the host: tm8 starts WITH it" 1 "stop -prod-1 start"; live_on
is "... nobody has ended, and nobody reads that they come back" "" "$(sed '1,/proceed:/d' <<<"$OUT" | grep 'come back')"
hosted host1 prod-1; git -C "$BOX/opt/tm8/prod" checkout -q --detach "$(commit back)"; fails -prod-1; setup prod --undo
is "... and a tm8 that knows no hosts does not start at all, beside them" "1 nothing agents=7 others=2" "$RC $(cat "$BOX/active" 2>/dev/null || echo nothing) $(who prod-1)"
says "... and it says so" "tm8 is NOT started" "who lives in host prod-1"; is "... and what to type" "host-setup.sh prod --undo" "$(typed)"

# ---- the connection ends, or the script on the box, at every step of all four ----
# Does tm8 run, is nobody there twice (`types` looks), and was it said? The person does what he reads: --status, and
# whatever that names. Then he types the same again, and it gets through.
at_every_step() { # <the box: hosted, inside or sick> <--word> <how it is in the end> <step, or begin-2 for the second connection>...
  local step how name told next left
  for step in "${@:4}"; do for how in cut dies; do
    name="$2 ($1), the $([[ $how == cut ]] && echo connection || echo script) ends at '$step'"
    if [[ $1 == hosted ]]; then hosted host1 prod-1; else box prod 5442 host1; [[ $1 != sick ]] || : >"$BOX/sick-with-hosts"; fi
    case $step in begin-*) goes_wrong $how begin $((${step#begin-} - 1)) ;; *) goes_wrong $how "$step" ;; esac; setup prod "$2"
    case "$2 $step" in
      --status*|*" begin"|"--on begin-2"|"--undo begin-2") told="Type the same again" ;;   # it has only asked so far
      *) told="$SETUP prod --status" ;;
    esac
    left=$RC; says "$name: he reads what to do" "the connection to" "$told"
    setup prod --status; next=$(typed)
    [[ $left != 0 && ( -e $BOX/active || -n $next ) ]]; report "... tm8 runs, or he reads that it does not and what to type" $? "exit $left, [$(now)], what to type: [$next]"
    [[ -z $next ]] || RC=1
    for _ in 1 2 3; do
      [[ $RC != 0 ]] || break
      read -r -a command < <(typed); setup "${command[@]:1}"
    done
    [[ -e $BOX/active ]]; report "... which brings tm8 back" $? "it is down"
    setup prod "$2"; is "... and the same typed again gets through" "$3" "$(cat "$BOX/active" 2>/dev/null || echo nothing) runs, $(hosts)"
  done; done
}
at_every_step inside --install "host1 runs, off: prod-1" begin begin-2 +prod-1
at_every_step inside --on      "host1 runs, on: prod-1"  begin begin-2 begin-3 +prod-1 restart
at_every_step sick   --on      "host1 runs, off: none"   restart stop -prod-1 start
at_every_step hosted --undo    "host1 runs, off: none"   begin begin-2 begin-3 stop -prod-1 start
at_every_step hosted --status  "host1 runs, on: prod-1"  begin

# ---- one program on the box does not start ----
# There is no memory for it, say. What cannot be asked is never a "no": before the stop nothing happens, after it tm8
# runs again, and nobody reads that it went well when it did not.
hosted host1 prod-1; cp -a "$BOX" "$TMP/whole"; nth=0 odd=""
while :; do
  rm -rf "$BOX"; cp -a "$TMP/whole" "$BOX"; echo $((nth += 1)) >"$BOX/nth"; echo 0 >"$BOX/calls"; setup prod --undo
  [[ -s $BOX/did-not-start ]] || break
  bad=""
  [[ -e $BOX/active ]] || bad="tm8 is down"
  [[ $DID == *stop* || $(who prod-1) == "agents=7 others=2" ]] || bad="somebody has ended before the stop"
  if [[ $RC == 0 ]]; then [[ $(hosts) == "off: none" ]] || bad="it is called a success"; else grep -q 'error:' <<<"$OUT" || bad="nothing is said"; fi
  [[ -z $bad ]] || odd+=$'\n'"       $bad: number $nth, $(<"$BOX/did-not-start")"
done
is "--undo, and one program does not start, whichever it is" "" "$odd"
[[ $nth -gt 20 ]]; report "... which was tried for $((nth - 1)) of them" $? "that few?"
(sed "s#/opt/tm8#$BOX&#g; s#/run/tm8#$BOX&#g; s#/sys/fs#$BOX&#g" "$(dirname "$DEPLOY")/host-box.sh" >"$TMP/box.sh"; hosted host2 prod-2; mkdir -p "$BOX/sys/fs/cgroup/system.slice/tm8-host@prod-10.service"
  echo "populated 1" >"$BOX/sys/fs/cgroup/system.slice/tm8-host@prod-10.service/cgroup.events"
  SLOT=prod ENVFILE="$BOX/etc/tm8/prod.env"; . "$TMP/box.sh"; PATH=/nowhere; host_on && host_found; echo "$FOUND" >"$TMP/found") 2>&1
is "who is there is asked of the kernel with no other program at all" "2 10" "$(cat "$TMP/found")"

# ---- what --status and the plan say ----
hosted host1 prod-1; setup prod --undo; exec 8<"$BOX/run/tm8-deploy-prod.lock"; flock 8; rm "$BOX/active"
for look in deploy setup; do
  $look prod --status; says "--undo is at work and has stopped tm8, and $look asks for --status" "host-setup.sh --undo is at work right now"
  is "... no word of ending it, or of what to type" "" "$(grep -E 'kill|has not stopped' <<<"$OUT")$(typed)"
done; exec 8<&-
box prod 5442 host1; : >"$BOX/steps-leave"; setup prod --install; flock -n "$BOX/run/tm8-deploy-prod.lock" true
is "what a program of the host leaves behind does not hold the lock" 0 $?; kill $(<"$BOX/left.pids")
hosted host1 prod-1; lives prod-1 0 0 1; types no "$SETUP" prod --undo
says "one that has ended, and tm8 has not noted it: the plan says what is in there" "host prod-1: 1 agent that has ended and is not noted yet"
box prod 5442 host1; setup prod --status; is "nothing is wrong: --status names no command" "" "$(typed)"

# ---- a deploy ends nobody ----
hosted host1 prod-1; deploy prod host1
ran "a deploy, and 7 agents live in the host" deployed "$RESTARTED"
is "... all of them go on" "agents=7 others=2 on: prod-1" "$(who prod-1) $(hosts)"
is "... and systemd is not asked to read its units again" "" "$(cat "$BOX/units-read" 2>/dev/null)"
says "... the plan had said so" "host prod-1: 7 agents and 2 other programs. Nobody there ends."
deploy prod --status; says "... --status says who lives where" "host     prod-1: 7 agents and 2 other programs"
: >"$BOX/not-after-a-reboot"; deploy prod host1
is "its socket would not be there after a reboot: a deploy sees to that, and nobody ends" "yes agents=7 others=2" "$([[ -e $BOX/not-after-a-reboot ]] || echo yes) $(who prod-1)"
deploy prod host1b; ran "another program under the same number" deployed "$RESTARTED"
is "... the host that runs is not touched" "a, agents=7 others=2" "$(<"$BOX/opt/tm8-host/prod-1/dist/main.js"), $(who prod-1)"
says "... and it says so" "only a new number goes live"
# systemd gives new limits to a service that runs as soon as it reads its files (deploy/host/systemd.test.sh).
units() { cat "$BOX"/etc/systemd/system/tm8-host@*; }
as_before=$(units); rm -f "$BOX/units-read"; deploy prod tighter
ran "a release has tighter limits for the same number" deployed "$RESTARTED"; says "... and it says that they do not go live" "or its limits under the same number"
is "... they do not reach the agents that live there" "$as_before" "$(units)$(cat "$BOX/units-read" 2>/dev/null)"
deploy prod host2; ran "a new host starts beside the old one" deployed "status checkout build ui +prod-2 restart status"
is "... nobody in the old one ends" "agents=7 others=2 on: prod-1 prod-2" "$(who prod-1) $(hosts)"; says "... the plan had said so" "host prod-2 is new. New agents start there"
deploy prod --status; says "... --status says that nobody new comes to the old one" "prod-1: 7 agents and 2 other programs. Nobody new comes"
lives prod-1 0 0 1; deploy prod host2
ran "in the old one an agent has ended, and tm8 has not noted it: it stays" deployed "$RESTARTED"
lives prod-1 0 0; lives prod-2 3 0; deploy prod host2
ran "nobody lives in the old one any more: it is switched off, while tm8 is stopped" deployed "$BACKWARD"
is "... and those in the new one go on" "agents=3 others=0 on: prod-2" "$(who prod-2) $(hosts)"
hosted host1 prod-1; lives prod-1 0 0; deploy prod host2
ran "nobody lives in the old one, but new ones could come until the restart: it stays for now" deployed "status checkout build ui +prod-2 restart status"
fails -prod-1; deploy prod host2
ran "an empty old one that cannot be switched off holds nothing up" deployed "$BACKWARD"; says "... and it says so" "prod-1 could not be switched off"
rm "$BOX"/-prod-1-fails
lives prod-1 1 0; lives prod-2 3 0; deploy prod host3
ran "a host two numbers back, and the new tm8 does not speak to it any more" deployed "status checkout build ui +prod-3 stop -prod-1 start status"
says "... the plan had said who ends and who does not" "! host prod-1: 1 agent. The tm8 that starts will not look into this host" "host prod-2: 3 agents. Nobody there ends."
# The files for systemd belong to the host that they start: they come out of its commit, whatever lies on the person's computer.
cp -r "$DEV" "$TMP/older"; sed -i 's/^KillMode=.*/KillMode=control-group/' "$TMP/older/deploy/host/tm8-host@.service"
hosted host1 prod-1; types "deploy prod" "$TMP/older/deploy/utho/deploy.sh" prod host2
ran "a new host comes with an older copy of these files" deployed "status checkout build ui +prod-2 restart status"
is "... and with the files that belong to it" "$(<"$FILES/tm8-host@.service")" "$(sed "s#$BOX##g" "$BOX/etc/systemd/system/tm8-host@prod-2.service")"
git clone -q --no-local --single-branch --branch old "$ORIGIN" "$TMP/stranger"; git -C "$TMP/stranger" remote set-url origin "$TMP/nowhere"; scripts_in "$TMP/stranger"
hosted host1 prod-1; mv "$DEV" "$TMP/dev-aside"; mv "$TMP/stranger" "$DEV"; setup prod --undo
did "the person's computer cannot ask GitHub for main: --undo needs no files" 0 "stop -prod-1 start"
box prod 5442 host1; setup prod --install; did "... and --install does: it says so" 1 ""; says "... and why" "the files for systemd of host prod-1 did not come along" "fetch main from GitHub"
rm -rf "$DEV"; mv "$TMP/dev-aside" "$DEV"
# What root puts there, people have merged. And what is deployed, root has noted: what .git on the box says does not count.
users() { sed -n 's/^User=//p' "$BOX"/etc/systemd/system/tm8-host@*.service | sort -u | xargs; }
hosted host1 prod-1; deploy prod somebodys; ran "a branch that is not in main brings a new host" deployed "status checkout build ui +prod-2 restart status"
is "... the files for systemd are those of main" tm8 "$(users)"; says "... and the plan says so" "somebodys is not in main"
box prod 5442 somebodys; setup prod --install; did "... the same with --install" 0 "+prod-2"; is "... those of main" tm8 "$(users)"; says "... and it says so" "$(commit somebodys) is not in main"
box prod 5442 host1; setup prod --install; is "... and not of what is in main" "" "$(grep 'not in main' <<<"$OUT")"
box prod 5442 host1; git_says somebodys; setup prod --install
did "--install, and .git on the box names a branch of somebody's" 0 "+prod-1"; is "... the files for systemd are those of what deploy.sh has deployed" tm8 "$(users)"
setup prod --on; is "... and nothing names that branch as what to type" "" "$(grep "$(commit somebodys)" <<<"$OUT")"
hosted host1 prod-1; git_says somebodys; git -C "$ORIGIN" rev-parse somebodys >"$BOX/git-at-ui"; deploy prod host2
stopped "a new host, and .git names that branch before the plan, and after the build" "status checkout build ui +prod-2 restart" "somebodys runs, $ALL" "prod $(commit host1)" "expected $(commit host2)"
is "... the files for systemd are those of the commit that was typed" tm8 "$(users)"
box prod 5442 host1; rm "$BOX/etc/tm8/prod.deployed"; setup prod --install
did "nothing is noted, because an older deploy.sh has put this tm8 there: --install does nothing" 1 ""; says "... and why" "an older deploy.sh"
is "... and what comes first" "prod main" "$(typed)"; setup prod --undo; did "... --undo needs no note" 0 ""

# ---- going back ----
hosted host2 prod-2; deploy prod host1 --plan
did "back to a tm8 that does not speak to the host: --plan changes nothing" 0 ""
says "... and says who ends" "! host prod-2: 7 agents and 2 other programs." "ALL OF THEM END" "come back by themselves" "host prod-1 is new"
types "no" "$DEPLOY" prod host1; did "... and without the typed word nothing happens" 1 ""
deploy prod host1; ran "... with it: that host ends before the older tm8 starts" deployed "status checkout build ui +prod-1 stop -prod-2 start status"
is "... and is gone" "host1 runs, $ALL on: prod-1" "$(now) $(hosts)"
hosted host1 prod-1; deploy prod back
ran "back to a tm8 that knows no hosts" deployed "$BACKWARD"; is "... the host is gone" "back runs, $ALL on: none" "$(now) $(hosts)"
deploy prod --status; says "... --status says where they live now" "live inside tm8, and end when it restarts. The next tm8 that knows session hosts brings its own along"
deploy prod host1; ran "... and forward again: it brings its host along" deployed "status checkout build ui +prod-1 restart status"
says "... the plan had said that those inside tm8 end" "5 agents are at work inside tm8. They END"
hosted host1 prod-1; deploy prod next
ran "back to a tm8 that brings no sessions back" deployed "$BACKWARD"; says "... the plan had said that too" "do NOT come back by themselves" "too old for that. A person resumes them"
hosted host1 prod-1; : >"$BOX/ignores-the-end"; deploy prod back
ran "back, and somebody in the host does not end when asked: the kernel ends them" deployed "$BACKWARD"
hosted host1 prod-1; : >"$BOX/ignores-the-end"; : >"$BOX/cannot-die"; deploy prod back
ran "back, and nothing ends them: the older tm8 does not start, what ran before does" failed "status checkout build ui stop -prod-1 checkout build ui +prod-1 start status"
is "... with its host" "host1 runs, $ALL on: prod-1" "$(now) $(hosts)"; is "... what to type" "prod $(commit back)" "$(typed)"
says "... and why" "cannot be ended" "there twice"
ends_with "... what runs, who is missing, what to type" "tm8-prod is active." "What runs now is $(commit host1)." "$MISSING" "$THEY_COME" \
  "That is what ran before. To try this deploy again later, type:" "./deploy/utho/deploy.sh prod $(commit back)"
is "... and a restart is safe" "" "$(cat "$BOX/var/backups/tm8/RAN_BEFORE_prod" 2>/dev/null)"; is "... and that is what is noted" host1 "$(noted)"
hosted host1 prod-1; sed -i '/^TM8_SESSION_HOSTS=/d' "$BOX/etc/tm8/prod.env"; deploy prod host1
ran "somebody took the line out by hand, and agents live in the host: it ends first" deployed "$BACKWARD"
hosted host1 prod-1; lives prod-1 0 0; echo 's/agents=0/agents=4/' >"$BOX/at-status"; deploy prod back
stopped "after the plan somebody came into a host that has to end: refused" "status" "host1 runs, $ALL" "prod $(commit back)" "4 agents" "Nobody has ended"
hosted host1 prod-1; lives prod-1 0 0; echo 's/agents=0/agents=4/' >"$BOX/at-build"; deploy prod back
stopped "... or during the build: refused before tm8 stops" "status checkout build ui" "host1 runs, $ALL" "prod $(commit back)" "4 agents" "Nobody has ended"
is "... and they go on" "agents=4 others=0 on: prod-1" "$(who prod-1) $(hosts)"
hosted host1 prod-1; deploy prod host2; lives prod-2 1 0; deploy prod host1
ran "back, and the older host is still there: only the newer one ends" deployed "status checkout build ui stop -prod-2 start status"
is "... those in the older one go on, and it takes new ones again" "agents=7 others=2 ended=0 draining=no tm8=yes on: prod-1" "$(<"$BOX/host/prod-1") $(hosts)"
hosted host1 prod-1; : >"$BOX/prod-1-silent"; deploy prod back --plan
says "the host does not answer: the plan says that nobody knows who ends" "it does not answer, so nobody can say who lives in it" "ALL OF THEM END"
hosted host1 prod-1; sed -i 's/agents=7/agents=seven/' "$BOX/host/prod-1"; deploy prod back --plan
says "... the same when its answer makes no sense" "it does not answer, so nobody can say who lives in it"
hosted host1 prod-1; rm -r "$BOX/run/tm8-host" "$BOX/sys" "$BOX/host"; deploy prod --status
says "the host is gone, and tm8 is told to use it: --status says what to type" "there is none: ./deploy/utho/host-setup.sh prod --on"
rm -r "$BOX/opt/tm8-host"; setup prod --on
did "... and that brings it back" 0 "+prod-1 restart"; is "... with the one line that was there" 1 "$(grep -c '^TM8_SESSION_HOSTS=' "$BOX/etc/tm8/prod.env")"

# ---- a deploy with hosts fails ----
hosted host1 prod-1; sed -i '/^480_/d' "$BOX/ledger"; fails up 3; deploy prod back
stopped "a migration fails before the host had to end" "$BUILT stop up up up" "nothing runs, on 001 002 003 " "prod $(commit host1)" "tm8 is DOWN" "lock timeout"
is "... nobody in it has ended" "agents=7 others=2 on: prod-1" "$(who prod-1) $(hosts)"
deploy prod "$(commit host1)"; ran "... and tm8 finds them again when it is back" deployed "$MIGRATED"
is "... all of them" "agents=7 others=2 on: prod-1" "$(who prod-1) $(hosts)"
hosted host1 prod-1; fails start; deploy prod back
stopped "the start fails, and the host has ended" "status checkout build ui stop -prod-1 start" "nothing runs, $ALL" "prod $(commit host1)" \
  "systemctl start failed" "tm8 is DOWN"
ends_with "... what runs, who is missing, what to type" "tm8 is DOWN. tm8-prod is inactive." "$MISSING" "$THEY_COME It has to be up within two hours for that." \
  "To have back what ran before, type:" "./deploy/utho/deploy.sh prod $(commit host1)" "Then fix the cause and run this deploy again. It applies what is still pending."
rm "$BOX/start-fails"; read -r -a command < <(typed); deploy "${command[@]:-none}"
ran "... what it says to type brings tm8 and its host back" deployed "status checkout build ui +prod-1 restart status"
says "... and its plan knows that nobody is at work" "tm8 is not running, so nobody is at work inside it"
hosted host1 prod-1; fails health; deploy prod next
stopped "the older tm8 does not answer, and the host has ended" "status checkout build ui stop -prod-1 start" "next runs, $ALL" "prod $(commit host1)" \
  "unhealthy after 60s"
ends_with "... what runs, who is missing, what to type" "tm8-prod is active." "What runs now is $(commit next)." "$MISSING" \
  "The agents do NOT come back by themselves: the tm8 that starts is too old for that. A person resumes them." \
  "To have back what ran before, type:" "./deploy/utho/deploy.sh prod $(commit host1)" "Then fix the cause and run this deploy again. It applies what is still pending."
hosted host1 prod-1; : >"$BOX/no-line"; deploy prod host1b
stopped "the new tm8 does not find its host, though that answers: back to the one before" "$RESTARTED" "host1b runs, $ALL" "prod $(commit host1)" "host prod-1 does not take agents from it"
hosted host1 prod-1; : >"$BOX/prod-1-silent"; deploy prod host1b
stopped "the host hangs: going back would not help" "$RESTARTED" "host1b runs, $ALL" "host-setup.sh prod --undo" "host prod-1 does not answer" "host prod-1 does not take agents from it"
setup prod --undo; did "... and what it says to type gets through" 0 "stop -prod-1 start"
hosted host1 prod-1; : >"$BOX/stays-drained"; deploy prod host1b
stopped "tm8 has its line, but its host takes nobody new" "$RESTARTED" "host1b runs, $ALL" "prod $(commit host1)" "host prod-1 does not take agents from it"
hosted host1 prod-1; : >"$BOX/prod-2-silent"; deploy prod host2
stopped "the new host does not answer: it goes again, before tm8 is stopped" "status checkout build ui +prod-2 -prod-2" "host1 runs, $ALL" "" "host prod-2 does not answer"
is "... and the old one was not touched" "agents=7 others=2 on: prod-1" "$(who prod-1) $(hosts)"
hosted host1 prod-1; rm "$BOX/run/tm8-host/prod-1.sock"; deploy prod host1
stopped "somebody has removed the socket of a host that lives, and systemd makes no new one: the deploy stops" "status checkout build ui" "host1 runs, $ALL" "" "systemd does not take"
is "... and nobody in it ends: this run has not brought it" "agents=7 others=2" "$(who prod-1)"
hosted host1 prod-1; fails +prod-2; deploy prod host2
stopped "systemd does not take the new host" "status checkout build ui +prod-2" "host1 runs, $ALL" "" "systemd does not take"
hosted host1 prod-1; cut_at +prod-2; deploy prod host2
is "cut while the new host starts: it goes again, and nothing was stopped" "[status checkout build ui +prod-2 -prod-2] host1 runs, $ALL on: prod-1" "[$DID] $(now) $(hosts)"
hosted host1 prod-1; cut_at -prod-1; deploy prod back
is "cut while the host ends: the box finishes the deploy" "[$BACKWARD] back runs, $ALL on: none" "[$DID] $(now) $(hosts)"
hosted host1 prod-1; deploy prod garbled
did "a commit whose numbers cannot be read: refused before anything" 1 ""; says "... and which file" "packages/host/package.json"

# ---- tm8 is started without these scripts ----
# With an old copy of deploy.sh, by hand, or by systemd itself after a crash. tm8's own service looks first.
by_hand() { # <release>: its files are in the folder, and tm8 is started
  git -C "$BOX/opt/tm8/prod" checkout -q --detach "$(commit "$1")"; : >"$BOX/journal"
  sandbox systemctl restart tm8-prod 2>/dev/null; RC=$?; OUT=$(<"$BOX/journal")
}
held() { # <name> <release> <what to type> <text>...: tm8 does not start
  by_hand "$2"; is "$1: it does not start" "exit 1, nothing runs, agents=7 others=2" "exit $RC, $(cat "$BOX/active" 2>/dev/null || echo nothing) runs, $(who prod-1)"
  is "... what to type" "$3" "$(typed)"; says "... and why" "tm8 does not start: 7 agents live in session host prod-1." "each of them a second time" "${@:4}"
}
starts() { # <name> <release>: nobody can say that agents live there, so tm8 starts. The stub of tm8 is stricter, and is not asked
  by_hand "$2"; rm -f "$BOX/wrong"; is "$1: it starts" "exit 0, $2 runs" "exit $RC, $(cat "$BOX/active" 2>/dev/null || echo nothing) runs"
}
RAN_BEFORE="prod $(commit host1)"
hosted host1 prod-1; held "a tm8 that knows no hosts, and agents live in the host" back "$RAN_BEFORE" "The tm8 in $BOX/opt/tm8/prod does not look there" "To have back what ran before"
setup prod --status; is "... and --status names the same" "$RAN_BEFORE" "$(typed)"
by_hand host1; is "... the one that ran before starts, and they went on" "host1 agents=7 others=2" "$(<"$BOX/active") $(who prod-1)"
by_hand back; read -r -a command < <(typed); deploy "${command[@]:-none}"
ran "... as it does with what there is to type" deployed "$RESTARTED"; is "... and they went on" "host1 runs, $ALL on: prod-1 agents=7 others=2" "$(now) $(hosts) $(who prod-1)"
by_hand back; deploy prod back; ran "... who wants the older one, deploys it, and the host ends first" deployed "$BACKWARD"; is "... the box" "back runs, $ALL on: none" "$(now) $(hosts)"
hosted host1 prod-1; held "one that brings a host and does not use it yet" unused "$RAN_BEFORE"
hosted host1 prod-1; held "one that speaks to other hosts only" host3 "$RAN_BEFORE"
setup prod --status; is "... and --status names the same" "$RAN_BEFORE" "$(typed)"
hosted host1 prod-1; fails build; deploy prod back; held "a deploy back has failed, and systemd starts what it left there" back "$RAN_BEFORE"
hosted host1 prod-1; echo 2 >"$BOX/prod-1-late"; held "a busy machine, and the host answers only the third question" back "$RAN_BEFORE"
hosted host1 prod-1; rm "$BOX/etc/tm8/prod.deployed"; held "no deploy has noted anything" back "prod main"
hosted host1 prod-1; sed -i '/^TM8_SESSION_HOSTS=/d' "$BOX/etc/tm8/prod.env"
held "somebody took the line out of the settings" host1 "host-setup.sh prod --on" "The settings of tm8 do not name it" "which ends nobody"
setup prod --on; did "... what it says to type puts it back" 0 restart; is "... and nobody has ended" "host1 runs, $ALL on: prod-1 agents=7 others=2" "$(now) $(hosts) $(who prod-1)"

hosted host1 prod-1; lives prod-1 1 0; by_hand back; says "one agent is enough" "1 agent lives in session host prod-1"
hosted host1 prod-1; lives prod-1 0 0;               starts "nobody lives in the host" back
hosted host1 prod-1; lives prod-1 0 2 1;             starts "terminals live there, and an agent that has ended: tm8 brings none of them back twice" back
hosted host1 prod-1; : >"$BOX/prod-1-silent";        starts "the host does not answer" back
hosted host1 prod-1; sed -i 's/agents=7/agents=seven/' "$BOX/host/prod-1"; starts "its answer makes no sense" back
hosted host1 prod-1; rm -r "$BOX/sys" "$BOX/host";   starts "the host sleeps" back; is "... and nobody wakes it" "gone" "$(who prod-1)"
hosted host1 prod-1; rm "$BOX/run/tm8-host/prod-1.sock"; starts "there is no host any more" back
hosted host1 prod-1; : >"$BOX/prod-1-silent";        starts "tm8 looks into the host itself, which is not even asked" host1
hosted host1 prod-1; starts "nobody can read which hosts the tm8 in the folder speaks to" garbled
hosted host1 prod-1; : >"$BOX/opt/tm8/prod/packages/host/package.json"; starts "... or that file is empty" host1
for guard in gone broken failing hanging; do
  hosted host1 prod-1; file="$BOX/opt/tm8-host/prod-before-tm8"
  case $guard in gone) rm "$file" ;; broken) echo 'if' >"$file" ;; failing) printf '#!/usr/bin/env bash\nexit 1\n' >"$file" ;; hanging) : >"$BOX/hangs" ;; esac
  starts "the guard itself is $guard" back
done

# A box that has its host from before the guard: the next deploy brings it, and later ones leave it alone.
hosted host1 prod-1; whole=$(all_files); rm -r "$BOX/opt/tm8-host/prod-before-tm8" "$BOX/etc/systemd/system/tm8-prod.service.d"; deploy prod host1
is "a deploy puts the guard there, and tells systemd once" "$whole again" "$(all_files) $(cat "$BOX/units-read")"
rm "$BOX/units-read"; echo older >"$BOX/opt/tm8-host/prod-before-tm8"; deploy prod host1
is "... and a newer one in its place, which systemd need not hear of" "$whole " "$(all_files) $(cat "$BOX/units-read" 2>/dev/null)"

# ==== the sandbox itself ======================================================================
is "no run leaves its temp dir behind" "" "$(ls "$TMP/tmp")"
grep -qF '${pending} pending, ${drifted} drifted`' "$REPO/db/migrate.mjs"
report "the real db/migrate.mjs ends 'status' with the line the node stub copies" $? "not found in db/migrate.mjs"
grep -q '^Slice=system.slice$' "$HERE/../host/tm8-host@.service" && grep -q '^HOST_GROUPS=/sys/fs/cgroup/system.slice ' "$HERE/host-box.sh"
report "the unit puts a host into the group where the script looks for what lives on" $? "Slice= and HOST_GROUPS differ"
grep -qF 'free < 3 * GB || free < 0.05 * m.diskTotal' "$REPO/packages/server/src/come-back/job.ts"
report "tm8 calls a disk full where disk_full does" $? "not found in packages/server/src/come-back/job.ts"
if [[ -e $REPO/packages/host/package.json ]]; then   # comes with the program itself
  (. "$HERE/host-box.sh"; host_facts "$(<"$REPO/packages/host/package.json")")
  report "the numbers of the real host can be read" $? "host_facts does not understand packages/host/package.json"
fi

echo
echo "deploy.test.sh: $PASS passed, $FAIL failed"
[[ $FAIL == 0 ]]
