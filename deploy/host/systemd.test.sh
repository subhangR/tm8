#!/usr/bin/env bash
# The session host under a REAL systemd: the two unit files, host-box.sh and host-setup.sh.
# deploy/utho/deploy.test.sh shows what the scripts decide. This shows that systemd and the kernel do
# what they count on: who may connect, what a stop ends, what survives, and what comes back.
#
# IT CHANGES THE MACHINE IT RUNS ON: a user, services, /opt/tm8, /etc/tm8. So it runs on the machines that
# GitHub throws away afterwards (tools/ci/check.sh, as root), and refuses any other, and any with a tm8 on it.
#
# The host and tm8 are stand-ins of a few lines, with the command line and the socket of the real ones.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; REPO="$(cd "$HERE/../.." && pwd)"

[[ "${GITHUB_ACTIONS:-}" == true && "$(id -u)" == 0 ]] || { echo "only for GitHub's machines, as root" >&2; exit 2; }
for there in /opt/tm8 /opt/tm8-host /etc/tm8 /etc/systemd/system/tm8-prod.service; do
  [[ ! -e $there ]] || { echo "$there exists: this is no machine to throw away" >&2; exit 2; }
done
! id tm8 >/dev/null 2>&1 || { echo "there is a user tm8: this is no machine to throw away" >&2; exit 2; }

PASS=0 FAIL=0
is() { # <name> <want> <got>
  if [[ $2 == "$3" ]]; then PASS=$((PASS + 1)); echo "ok   $1"; else FAIL=$((FAIL + 1)); echo "FAIL $1"; echo "     want [$2], got [$3]"; fi
}
soon() { local end=$((SECONDS + 20)); until "$@"; do ((SECONDS < end)) || return 1; sleep 0.2; done; }   # <command>: true within 20 seconds
or_stop() { # after a check without which the rest says nothing
  [[ $FAIL != 0 ]] || return 0
  systemctl status --no-pager -l tm8-host@prod-1.socket tm8-host@prod-1.service tm8-prod.service; journalctl --no-pager -n 60 -u 'tm8-*'
  echo "systemd.test.sh: stopped here"; exit 1
}

# ---- a person's checkout, and a box that runs what is in it: tm8 and its host, as stand-ins ----
useradd --create-home tm8
[[ -x /usr/bin/node ]] || ln -s "$(command -v node)" /usr/bin/node   # where the unit looks
DIR=/opt/tm8/prod SOCK=/run/tm8-host/prod-1.sock GROUP=/sys/fs/cgroup/system.slice/tm8-host@prod-1.service
PERSON="$(mktemp -d)"; git init -q -b main "$PERSON"; git -C "$PERSON" remote add origin "$PERSON"; export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
mkdir -p "$PERSON/packages/host/dist" "$PERSON/db/migrations" /opt/tm8 /etc/tm8; cp -r "$REPO/deploy" "$PERSON/"
echo '{ "type": "module", "tm8Host": { "protocol": 1, "tm8Speaks": [1] } }' >"$PERSON/packages/host/package.json"
: >"$PERSON/db/migrations/480_sessions_come_back.sql"
printf 'TM8_DATABASE_URL=postgres://nobody@127.0.0.1/none\nTM8_PG_PORT=1\n' >/etc/tm8/prod.env; chmod 600 /etc/tm8/prod.env
cat >"$PERSON/packages/host/dist/main.js" <<'EOF'
import 'node-pty';
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
const [word, path] = process.argv.slice(2);
if (word === '--version') console.log('tm8-host, protocol 1');
else if (word) { // --ask, or --agent: start one. Prints the answer
  setTimeout(() => process.exit(1), 5000);
  const line = connect(path, () => line.write(word));
  line.on('data', (d) => { console.log(`${d}`); process.exit(0); }).on('error', (e) => { console.error(e.message); process.exit(1); });
} else {
  let tm8 = 0;
  const group = `/sys/fs/cgroup${readFileSync('/proc/self/cgroup', 'utf8').trim().slice(3)}/..`;
  const agents = () => readdirSync(group).filter((n) => n.startsWith('agent-') && readFileSync(`${group}/${n}/cgroup.procs`, 'utf8')).length;
  createServer((line) => line.on('error', () => {}).on('data', (d) => {
    if (`${d}` === '--ask') line.end(`protocol=1 agents=${agents()} others=0 ended=0 draining=no tm8=${tm8 ? 'yes' : 'no'}`);
    else if (`${d}` === '--agent') { // one that does not listen when it is asked to end, in a group of its own with a limit
      const { pid } = spawn('sh', ['-c', 'trap "" TERM HUP INT; while :; do sleep 1; done'], { stdio: 'ignore', detached: true });
      writeFileSync(`${group}/cgroup.subtree_control`, '+memory');
      mkdirSync(`${group}/agent-${pid}`);
      writeFileSync(`${group}/agent-${pid}/memory.max`, '100000000');
      writeFileSync(`${group}/agent-${pid}/cgroup.procs`, `${pid}`);
      line.end(`${pid}`);
    } else { tm8 += 1; line.on('close', () => { tm8 -= 1; }); }
  })).listen({ fd: 3 });
}
EOF
cat >"$PERSON/server.mjs" <<'EOF'
import { readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
if (process.env.TM8_SESSION_HOSTS) for (const f of readdirSync('/run/tm8-host')) connect(`/run/tm8-host/${f}`, function () { this.write('I am tm8'); });
createServer((_, res) => res.end('{"db":"ok"}')).listen(17777, '127.0.0.1');
EOF
commits() { git -C "$PERSON" add -A && git -C "$PERSON" commit -qm "$1"; }   # <name>
on_box() { git -c safe.directory="$DIR" -C "$DIR" "$@"; }
gets() { on_box fetch -q origin && on_box checkout -qf --detach "origin/$1"; }   # <branch>: its files lie on the box
noted() { on_box rev-parse HEAD >/etc/tm8/prod.deployed; }   # as deploy.sh does, when it got through
commits first; git clone -q "$PERSON" "$DIR"; noted; mkdir "$DIR/packages/host/node_modules"
cp -rL "$(dirname "$(cd "$REPO/packages/execution" && node -p "require.resolve('node-pty/package.json')")")" "$DIR/packages/host/node_modules/"
printf '%s\n' '[Service]' 'User=tm8' 'EnvironmentFile=/etc/tm8/prod.env' "ExecStart=/usr/bin/node $DIR/server.mjs" 'Restart=on-failure' 'RestartSec=3' >/etc/systemd/system/tm8-prod.service
chown -R tm8:tm8 /opt/tm8
systemctl daemon-reload; systemctl start tm8-prod

BIN="$(mktemp -d)"; printf '#!/bin/sh\nshift 3; exec "$@"\n' >"$BIN/ssh"; chmod +x "$BIN/ssh"   # the box is this machine
setup() { (cd "$PERSON" && PATH="$BIN:$PATH" bash deploy/utho/host-setup.sh prod "$@" --yes); }
PROGRAM=/opt/tm8-host/prod-1/dist/main.js
host() { runuser -u "${AS:-tm8}" -- node "$PROGRAM" "$1" "$SOCK" 2>&1; }
answers() { [[ $(host --ask) == *"$1"* ]]; }
main() { systemctl show -p MainPID --value tm8-host@prod-1.service; }
host_dies() { local pid; pid=$(main); if ((pid > 1)); then kill -9 "$pid"; fi; }   # 0: it does not run
lives() { [[ $(awk '/^State/ {print $2}' "/proc/$1/status" 2>/dev/null) == [!Z] ]] && echo lives || echo gone; }   # <pid>
by_hand() { systemctl "$1" tm8-host@prod-1.service 2>/dev/null && echo done || echo refused; }

# ---- the units -------------------------------------------------------------------------------
setup --install; is "--install gets through" 0 $?; or_stop
is "the socket is root's, and open to the group tm8 alone" "srw-rw---- root tm8, drwxr-xr-x root root" \
  "$(stat -c '%A %U %G' "$SOCK"), $(stat -c '%A %U %G' /run/tm8-host)"
is "somebody else may not connect" "connect EACCES $SOCK" "$(AS=nobody host --ask)"
is "it is there again after a reboot" enabled "$(systemctl is-enabled tm8-host@prod-1.socket)"
is "the host runs as tm8, beside tm8, in a part of its group" "tm8 0::${GROUP#/sys/fs/cgroup}/host" "$(stat -c %U "/proc/$(main)") $(cat "/proc/$(main)/cgroup")"
is "its limits hold: memory, weight, last to go" "21474836480 50 -500" "$(cat "$GROUP/memory.max" "$GROUP/cpu.weight" "/proc/$(main)/oom_score_adj" | xargs)"
before=$(main)
is "a restart by hand is refused, and so is that of needrestart" "refused $before" "$(by_hand restart) $(main)"
is "a stop too" "refused $before" "$(by_hand stop) $(main)"

# ---- agents outlive tm8, and end with their host -----------------------------------------------
setup --on; is "--on gets through" 0 $?
is "tm8 has its line to the host" "protocol=1 agents=0 others=0 ended=0 draining=no tm8=yes" "$(host --ask)"; or_stop
agent=$(host --agent)
is "an agent gets a group of its own, with its own limit" "1 99999744" "$(grep -cx "$agent" "$GROUP/agent-$agent/cgroup.procs") $(cat "$GROUP/agent-$agent/memory.max")"
systemctl restart tm8-prod; soon answers tm8=yes
is "tm8 restarts: the agent goes on, and tm8 has its line again" "lives protocol=1 agents=1 others=0 ended=0 draining=no tm8=yes" "$(lives "$agent") $(host --ask)"
setup --status

# systemd gives new limits to a service that runs as soon as it reads its files again. So a release with
# other limits under the same number may not get that far.
sed -i 's/^MemoryMax=.*/MemoryMax=10G/' "$PERSON/deploy/host/tm8-host@.service"; commits tighter; gets main; noted
setup --install; through=$?; systemctl daemon-reload; sleep 1
is "a later release has tighter limits: they do not reach a host that runs" "0 21474836480 lives" "$through $(cat "$GROUP/memory.max") $(lives "$agent")"

inode=$(stat -c %i "$SOCK"); host_dies; soon answers agents=0
is "the host dies: its agents end with it, and it is back on the same socket" "gone $inode" "$(lives "$agent") $(stat -c %i "$SOCK")"
cp "$PROGRAM" /tmp/main.js; echo 'process.exit(1)' >"$PROGRAM"; host_dies
for _ in {1..50}; do python3 -c 'import socket, sys; socket.socket(socket.AF_UNIX).connect(sys.argv[1])' "$SOCK"; sleep 0.1; done
cp /tmp/main.js "$PROGRAM"
soon answers agents=0; is "a host that fails at its start again and again keeps its socket" "0 active" "$? $(systemctl is-active tm8-host@prod-1.socket)"

# ---- tm8's own service looks first --------------------------------------------------------------
# An older tm8, which knows no hosts, is put there by hand and started. Nothing of ours is asked but its service.
systemctl restart tm8-prod; soon answers tm8=yes; agent=$(host --agent)
git -C "$PERSON" checkout -qb older; git -C "$PERSON" rm -q packages/host/package.json; commits older; git -C "$PERSON" checkout -q main; gets older
since=$(date +%s); systemctl restart tm8-prod 2>/dev/null
is "an older tm8 does not start beside an agent that it would not see, and that one goes on" "1 lives" "$? $(lives "$agent")"
is "... and the journal says what to type" "./deploy/utho/deploy.sh prod $(cut -c1-12 /etc/tm8/prod.deployed)" "$(journalctl -u tm8-prod --since "@$since" -o cat | sed -n 's/^ *\(.*deploy\/utho.*\)$/\1/p' | sort -u)"
kill -9 "$agent"; soon systemctl is-active --quiet tm8-prod
is "... once nobody lives there any more it starts by itself" 0 $?
gets main; systemctl restart tm8-prod; soon answers tm8=yes; is "... and the newer one starts, with its line to the host" 0 $?

# ---- the end of a host -----------------------------------------------------------------------
agent=$(host --agent); began=$SECONDS
setup --undo; is "--undo gets through, with an agent that does not listen" 0 $?
is "within half a minute" yes "$( ((SECONDS - began < 30)) && echo yes || echo "$((SECONDS - began)) seconds")"
is "the agent is gone, and tm8 runs" "gone active" "$(lives "$agent") $(systemctl is-active tm8-prod)"
is "nothing of the host is left" "" "$(ls -d /run/tm8-host/* /opt/tm8-host /etc/systemd/system/tm8-host@* /etc/systemd/system/tm8-prod.service.d /etc/systemd/system/sockets.target.wants/tm8-host@* "$GROUP" 2>/dev/null; grep SESSION_HOSTS /etc/tm8/prod.env)"
setup --undo; is "--undo, typed twice" 0 $?

# What systemd has lost sight of, the kernel ends: a group without a unit, and somebody in it.
SLOT=prod ENVFILE=/etc/tm8/prod.env SSH_HOST=box; . "$REPO/deploy/utho/host-box.sh"
stray="$HOST_GROUPS/tm8-host@prod-9.service"; mkdir "$stray"
sh -c 'trap "" TERM HUP; while :; do sleep 1; done' & left=$!; echo "$left" >"$stray/cgroup.procs"
host_found; is "somebody lives on without a unit, and is seen" 9 "$FOUND"
host_end 9; through=$?; host_found; is "... and the kernel ends him" "0 gone " "$through $(lives "$left") $FOUND"

echo; echo "systemd.test.sh: $PASS passed, $FAIL failed"
[[ $FAIL == 0 ]]
