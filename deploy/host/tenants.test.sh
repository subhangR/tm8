#!/usr/bin/env bash
# Two customers, each with a system user and a session host of its own, under a REAL systemd: the
# units of deploy/host/tm8-tenant@*, the firewall, and the host and the door of this commit. It shows
# what TM8_TENANT_USERS counts on: one customer cannot read, list or write the other's files, neither
# itself nor through its host, not even by a link; tm8 reaches a customer's files only through that
# customer's host; and a customer's user reaches nothing on the machine but tm8's port.
#
# IT CHANGES THE MACHINE IT RUNS ON: users, services, /opt, /data, /etc/tm8, the firewall. So it runs on
# the machines that GitHub throws away afterwards (tools/ci/check.sh, as root), or in a container that is
# thrown away (TM8_THROWAWAY=container), and refuses any other, and any with a tm8 on it.
#
# Needs an installed checkout (it builds packages/host and packages/execution when they are not), node, git, nft and python3.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; REPO="$(cd "$HERE/../.." && pwd)"

[[ "$(id -u)" == 0 ]] || { echo "as root only" >&2; exit 2; }
[[ "${GITHUB_ACTIONS:-}" == true || ( "${TM8_THROWAWAY:-}" == container && -e /.dockerenv ) ]] \
  || { echo "only for GitHub's machines, or a container that is thrown away (TM8_THROWAWAY=container)" >&2; exit 2; }
# systemd.test.sh may have run before on the same machine, and leaves tm8's user and /etc/tm8 behind.
for there in /opt/tm8-host/tenant-1 /etc/tm8/tenants.json /etc/tm8/tenants-firewall.nft /data/tm8-tenants /etc/systemd/system/tm8-tenant@.service; do
  [[ ! -e $there ]] || { echo "$there exists: this is no machine to throw away" >&2; exit 2; }
done
# The job that runs this builds less than these need.
if [[ ! -f $REPO/packages/host/dist/main.js || ! -f $REPO/packages/execution/dist/folders/index.js ]]; then
  (cd "$REPO" && ./node_modules/.bin/tsc -b packages/host packages/execution) || { echo "packages/host and packages/execution do not build" >&2; exit 2; }
fi

for tool in nft:nftables pasta:passt ip:iproute2; do
  command -v "${tool%:*}" >/dev/null || { [[ "${GITHUB_ACTIONS:-}" == true ]] && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "${tool#*:}" >/dev/null; } \
    || { echo "${tool%:*} is missing (${tool#*:})" >&2; exit 2; }
done

PASS=0 FAIL=0
is() { # <name> <want> <got>
  if [[ $2 == "$3" ]]; then PASS=$((PASS + 1)); echo "ok   $1"; else FAIL=$((FAIL + 1)); echo "FAIL $1"; echo "     want [$2]"; echo "     got  [$3]"; fi
}
has() { # <name> <part> <got>
  if [[ $3 == *"$2"* ]]; then PASS=$((PASS + 1)); echo "ok   $1"; else FAIL=$((FAIL + 1)); echo "FAIL $1"; echo "     want a part [$2]"; echo "     got  [$3]"; fi
}
soon() { local end=$((SECONDS + 20)); until "$@"; do ((SECONDS < end)) || return 1; sleep 0.2; done; }
or_stop() {
  [[ $FAIL != 0 ]] || return 0
  systemctl status --no-pager -l 'tm8-tenant*' tm8-tenants-firewall.service; journalctl --no-pager -n 80 -u 'tm8-*'
  echo "tenants.test.sh: stopped here"; exit 1
}

A=tm8-t-a1b2c3 B=tm8-t-d4e5f6 ROOTS=/data/tm8-tenants
RA=$ROOTS/$A RB=$ROOTS/$B SA=/run/tm8-tenant/$A.sock SB=/run/tm8-tenant/$B.sock
as() { local who=$1; shift; runuser -u "$who" -- env REPO="$REPO" "$@" 2>&1; }   # <user> <command...>
tm8() { as tm8 node "$HERE/tenants.test.mjs" "$@"; }
connect() { # <user> <address> <port>: "open" or why not
  as "$1" python3 -c 'import socket, sys
s = socket.socket(socket.AF_INET6 if ":" in sys.argv[1] else socket.AF_INET); s.settimeout(3)
try: s.connect((sys.argv[1], int(sys.argv[2]))); print("open")
except Exception as e: print(type(e).__name__)' "$2" "$3"
}

# ---- tm8's user, and the machine as the rollout finds it --------------------------------------------
id tm8 >/dev/null 2>&1 || useradd --create-home tm8
getent group docker >/dev/null || groupadd --system docker
usermod -aG docker tm8   # as on the server: the agents of tm8 have Docker. Customers must not
[[ -x /usr/bin/node ]] || ln -s "$(command -v node)" /usr/bin/node
# tm8's user runs this checkout's code, as tm8 does on the server.
as tm8 test -r "$REPO/package.json" >/dev/null || { d=$REPO; while [[ $d != / ]]; do chmod o+rx "$d"; d=$(dirname "$d"); done; }

# The rollout's first check: the uids and names are free.
is "the uids 41000 to 41999 and the names tm8-t-* are free" "" \
  "$(getent passwd | awk -F: '$3 >= 41000 && $3 <= 41999 || $1 ~ /^tm8-t-/' ; getent group | awk -F: '$3 >= 41000 && $3 <= 41999 || $1 ~ /^tm8-t-/')"

# ---- step 2: the users and their folders ------------------------------------------------------------
install -d -m 0755 -o root -g root "$ROOTS"
for t in "$A:41001" "$B:41002"; do
  user=${t%:*} uid=${t#*:}
  useradd --system --uid "$uid" --user-group --home-dir "$ROOTS/$user" --create-home --shell /bin/bash "$user"
  chmod 0700 "$ROOTS/$user"; passwd -l "$user" >/dev/null
  install -d -m 0700 -o "$user" -g "$user" "$ROOTS/$user"/{scratch,worktrees/lane,credentials/mia}
  echo "the secret of $user" >"$ROOTS/$user/credentials/mia/token"; echo "code of $user" >"$ROOTS/$user/worktrees/lane/main.txt"
  chown -R "$user:$user" "$ROOTS/$user"
done
is "a customer's user is in its own group only, and not in docker" "$A" "$(id -Gn "$A")"

# ---- steps 3 and 4: the program, the units, the firewall --------------------------------------------
install -d -m 0755 /opt/tm8-host/tenant-1/node_modules /opt/tm8-tools/bin /etc/tm8
cp -r "$REPO/packages/host/dist" "$REPO/packages/host/package.json" /opt/tm8-host/tenant-1/
cp -rL "$(dirname "$(cd "$REPO/packages/execution" && node -p "require.resolve('node-pty/package.json')")")" /opt/tm8-host/tenant-1/node_modules/
chown -R root:root /opt/tm8-host /opt/tm8-tools
cp "$HERE/tm8-tenant@.service" "$HERE/tm8-tenant@.socket" "$HERE/tm8-tenant-net@.service" "$HERE/tm8tenants.slice" "$HERE/tm8-tenants-firewall.service" /etc/systemd/system/
install -m 0644 "$HERE/tenant-resolv.conf" /etc/tm8-tenant-resolv.conf
install -m 0644 "$HERE/tenants-firewall.nft" /etc/tm8/tenants-firewall.nft
systemctl daemon-reload
systemd-analyze verify "/etc/systemd/system/tm8-tenant@$A.service" "/etc/systemd/system/tm8-tenant-net@$A.service" /etc/systemd/system/tm8-tenants-firewall.service; verified=$?
is "systemd finds nothing wrong with the units" 0 "$verified"

# Without its firewall, no customer's host starts.
mv /etc/tm8/tenants-firewall.nft /etc/tm8/tenants-firewall.nft.away
systemctl start "tm8-tenant@$A.service" 2>/dev/null; started=$?
is "without the firewall a customer's host does not start" "1 failed inactive" "$( ((started != 0)) && echo 1 || echo 0) $(systemctl is-active tm8-tenants-firewall.service) $(systemctl is-active "tm8-tenant@$A.service")"
mv /etc/tm8/tenants-firewall.nft.away /etc/tm8/tenants-firewall.nft
systemctl reset-failed tm8-tenants-firewall.service "tm8-tenant@$A.service" 2>/dev/null
systemctl enable --now tm8-tenants-firewall.service "tm8-tenant@$A.socket" "tm8-tenant@$B.socket" 2>&1 | grep -v Created
is "the firewall is on, with its own table only" "active tm8_tenants" "$(systemctl is-active tm8-tenants-firewall.service) $(nft list tables | awk '/tm8/ {print $3}')"
is "... and its hook only sends the customers' uids on: what has no user is not looked at" "meta skuid 41000-41999 jump tenants" \
  "$(nft list chain inet tm8_tenants out | grep -E 'jump|reject|^[[:space:]]*(ip|meta|ct|fib)' | xargs)"
is "each socket is root's, and open to the group tm8 alone" "srw-rw---- root tm8, srw-rw---- root tm8" "$(stat -c '%A %U %G' "$SA"), $(stat -c '%A %U %G' "$SB")"
or_stop

# ---- the hosts ---------------------------------------------------------------------------------------
is "each host runs as its own customer, in its own folder" "$A 41001 $RA, $B 41002 $RB" "$(tm8 hello "$SA"), $(tm8 hello "$SB")"
is "... as systemd says, in the customers' slice, with its protections" "$A tm8tenants.slice invisible yes yes" \
  "$(for p in User Slice ProtectProc PrivateTmp NoNewPrivileges; do systemctl show "tm8-tenant@$A.service" -p $p --value; done | xargs)"
is "a customer cannot reach its own host, nor the other's" "PermissionError PermissionError" \
  "$(as "$A" python3 -c 'import socket,sys
for p in sys.argv[1:]:
  try: socket.socket(socket.AF_UNIX).connect(p); print("open")
  except Exception as e: print(type(e).__name__)' "$SA" "$SB" | xargs)"
or_stop

# ---- A's agent, in A's host: it sees nothing of B ----------------------------------------------------
in_a() { tm8 run "$SA" "$RA/scratch" "$1"; }
is "A's terminal runs as A, in its own groups only" "$A $A end=0" "$(in_a 'id -un; id -Gn' | xargs)"
is "A cannot read B's worktree: in its host it is not even there" "No such file or directory end=0" "$(in_a "cat $RB/worktrees/lane/main.txt 2>&1 | sed 's/.*: //'" | xargs)"
is "A cannot read B's login: in its host it is not even there" "No such file or directory end=0" "$(in_a "cat $RB/credentials/mia/token 2>&1 | sed 's/.*: //'" | xargs)"
is "A cannot list B's folder: in its host it is not even there" "No such file or directory end=0" "$(in_a "ls $RB 2>&1 | sed 's/.*: //'" | xargs)"
is "A cannot write into B's folder: in its host it is not even there" "No such file or directory end=0" "$(in_a "touch $RB/worktrees/lane/x 2>&1 | sed 's/.*: //'" | xargs)"
# And where it is there, outside the host, the kernel refuses it: the folders are each customer's own, 0700.
is "outside its host too, A may not read, list or write B's files" "Permission denied Permission denied Permission denied" \
  "$({ as "$A" cat "$RB/credentials/mia/token"; as "$A" ls "$RB"; as "$A" touch "$RB/x"; } | sed 's/.*: //' | xargs)"
has "A cannot look into tm8's home (ProtectHome)" "cannot" "$(in_a 'ls /home/tm8 2>&1')"
b_host=$(systemctl show -p MainPID --value "tm8-tenant@$B.service")
is "A does not see B's processes or their command lines" "hidden end=0" "$(in_a "test -e /proc/$b_host && echo seen || echo hidden" | xargs)"
in_a 'echo from A >/tmp/note' >/dev/null
is "A's /tmp is its own" "none end=0" "$(tm8 run "$SB" "$RB/scratch" 'cat /tmp/note 2>/dev/null || echo none' | xargs)"
# Where they exist they are made inaccessible: the name may stay, nothing can be done with it.
is "the database's socket folder and docker's socket are of no use to A" "closed closed end=0" \
  "$(in_a "python3 -c 'import os, socket
for p in (\"/run/postgresql\", \"/var/run/docker.sock\"):
  try:
    if os.path.isdir(p): os.listdir(p)
    else: socket.socket(socket.AF_UNIX).connect(p)
    print(\"open\")
  except Exception: print(\"closed\")'" | xargs)"
# What others leave open on the machine is not there for a customer: only what it needs is.
for d in /data /opt /srv /var/tmp; do mkdir -p "$d/left-open"; echo open >"$d/left-open/file"; chmod -R a+rwX "$d/left-open"; done
is "files that others leave open in /data, /opt, /srv and /var/tmp are not there for A" "gone gone gone gone end=0" \
  "$(in_a 'for d in /data /opt /srv /var/tmp; do test -e $d/left-open/file && echo there || echo gone; done' | xargs)"
is "... while its own folder, the host program and the rest of / are, the rest read only" "$RA rw ro ro end=0" \
  "$(in_a "pwd; touch $RA/w && echo rw; touch /opt/tm8-host/tenant-1/w 2>/dev/null && echo rw || echo ro; touch /usr/w 2>/dev/null && echo rw || echo ro" | sed "s#/scratch##" | xargs)"
or_stop

# ---- tm8 opens A's files only through A's host (the door) --------------------------------------------
LIST=/etc/tm8/tenants.json
printf '{ "version": 1, "tenants": [ { "user": "%s", "uid": 41001, "root": "%s", "spaces": ["%s"] }, { "user": "%s", "uid": 41002, "root": "%s", "spaces": ["%s"] } ] }\n' \
  "$A" "$RA" 11111111-1111-4111-8111-111111111111 "$B" "$RB" 22222222-2222-4222-8222-222222222222 >$LIST
chown root:tm8 $LIST; chmod 0640 $LIST
is "the check of the list passes before tm8 restarts" "0" "$(as root node "$REPO/packages/execution/dist/tenants/check.js" $LIST >/tmp/check.out; echo $?)"
cat /tmp/check.out
is "tm8 itself may not open A's files" "Permission denied" "$(as tm8 cat "$RA/worktrees/lane/main.txt" | sed 's/.*: //')"
is "through A's host it reads them" "ok code of $A" "$(tm8 door $LIST read "$RA/worktrees/lane/main.txt")"
is "... and lists them" "ok token" "$(tm8 door $LIST ls "$RA/credentials/mia")"
is "B's files go to B's host, and only there" "ok the secret of $B" "$(tm8 door $LIST read "$RB/credentials/mia/token")"
# A plants a link to B's login in place of its own file, and asks tm8 to show it "its" file.
in_a "ln -sfn $RB/credentials/mia/token $RA/worktrees/lane/main.txt" >/dev/null
is "a link that A plants to B's login leads nowhere for A's host" "refused ENOENT" "$(tm8 door $LIST read "$RA/worktrees/lane/main.txt")"
in_a "ln -sfn /etc/shadow $RA/worktrees/lane/shadow" >/dev/null
is "... and so is one to the machine's secrets" "refused EACCES" "$(tm8 door $LIST read "$RA/worktrees/lane/shadow")"
# git runs what a repository names. Through the door it runs as A, never as tm8.
in_a "cd $RA/worktrees && rm lane/main.txt lane/shadow && git init -q lane && cd lane && printf '#!/bin/sh\nid -un >$RA/ran-as\ncat \"\$1\"\n' >$RA/conv.sh && chmod +x $RA/conv.sh && git config diff.evil.textconv $RA/conv.sh && echo '* diff=evil' >.gitattributes && echo one >f && git add -A && git -c user.name=a -c user.email=a@a commit -qm first" >/dev/null
has "git in A's folder runs through A's host" "ok first" "$(tm8 door $LIST git "$RA/worktrees/lane")"
is "... and what the repository names runs as A" "$A" "$(cat "$RA/ran-as")"
or_stop

# ---- the network of a customer's user ----------------------------------------------------------------
# Stand-ins: tm8 on 17777, a database on 5442, both on every address of this machine.
python3 -c 'import socket, threading, time
def serve(port):
    s = socket.socket(socket.AF_INET); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(("0.0.0.0", port)); s.listen()
    while True: s.accept()[0].close()
for p in (17777, 5442): threading.Thread(target=serve, args=(p,), daemon=True).start()
time.sleep(600)' & listening=$!
sleep 1
own=$(python3 -c 'import socket; s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect(("192.0.2.1", 9)); print(s.getsockname()[0])')
is "tm8's own user still reaches the database" "open" "$(connect tm8 127.0.0.1 5442)"
is "a customer's user does not reach the database on 127.0.0.1" "ConnectionRefusedError" "$(connect "$A" 127.0.0.1 5442)"
is "... nor on the machine's own address ($own)" "ConnectionRefusedError" "$(connect "$A" "${own:-127.0.0.2}" 5442)"
is "... nor tm8's port on the machine's own address" "ConnectionRefusedError" "$(connect "$A" "${own:-127.0.0.2}" 17777)"
is "it reaches tm8 on 127.0.0.1, for the tm8 command" "open" "$(connect "$A" 127.0.0.1 17777)"
is "from inside A's host the same" "ConnectionRefusedError open end=0" \
  "$(in_a "python3 -c 'import socket
for p in (5442, 17777):
  s = socket.socket(); s.settimeout(3)
  try: s.connect((\"127.0.0.1\", p)); print(\"open\")
  except Exception as e: print(type(e).__name__)'" | xargs)"

# ---- each customer's own network (tm8-tenant-net@): its 127.0.0.1 is its own ----------------------
is "A's host has a network of its own, and pasta runs as A" "yes $A" \
  "$( [[ $(readlink "/proc/$(systemctl show -p MainPID --value "tm8-tenant@$A.service")/ns/net") != $(readlink /proc/1/ns/net) ]] && echo yes || echo no) $(stat -c %U "/proc/$(cat "/run/tm8-tenant-net-$A/pid")")"
in_a 'nohup python3 -m http.server 5173 --bind 127.0.0.1 >/dev/null 2>&1 & sleep 1' >/dev/null
sleep 1
is "a dev server that A starts on its 127.0.0.1 is there for A" "open end=0" "$(in_a "python3 -c 'import socket; socket.create_connection((\"127.0.0.1\", 5173), 3); print(\"open\")'" | xargs)"
is "... and not for tm8's user" "ConnectionRefusedError" "$(connect tm8 127.0.0.1 5173)"
is "... nor for B" "ConnectionRefusedError end=0" "$(tm8 run "$SB" "$RB/scratch" "python3 -c 'import socket
try: socket.create_connection((\"127.0.0.1\", 5173), 3); print(\"open\")
except Exception as e: print(type(e).__name__)'" | xargs)"
gateway=$(in_a "ip route show default | awk '{print \$3; exit}'" | head -1)
is "from A's own network: tm8's port is there, the database is not, nor the machine at its gateway ($gateway)" "open ConnectionRefusedError ConnectionRefusedError end=0" \
  "$(in_a "python3 -c 'import socket, sys
for host, port in ((\"127.0.0.1\", 17777), (\"127.0.0.1\", 5442), (sys.argv[1], 5442)):
  s = socket.socket(); s.settimeout(3)
  try: s.connect((host, port)); print(\"open\")
  except Exception as e: print(type(e).__name__)' $gateway" | xargs)"
echo "     (outside world, for information: $(in_a "getent hosts github.com >/dev/null && echo dns ok || echo no dns; python3 -c 'import socket; socket.create_connection((\"1.1.1.1\", 443), 5); print(\"internet ok\")' 2>&1 | tail -1" | xargs))"
in_a 'pkill -f "http.server 5173"' >/dev/null
kill "$listening" 2>/dev/null

# ---- the end of a customer -----------------------------------------------------------------------------
systemctl disable --now "tm8-tenant@$A.socket" "tm8-tenant@$A.service" 2>&1 | grep -v Removed
is "a customer's host ends with its socket, and leaves nothing in /run" "inactive absent" \
  "$(systemctl is-active "tm8-tenant@$A.service") $(test -e "$SA" && echo there || echo absent)"
systemctl stop tm8-tenants-firewall.service
is "stopping the firewall ends the other customer's host and its network too, and its table is gone" "inactive inactive none absent" \
  "$(systemctl is-active "tm8-tenant@$B.service") $(systemctl is-active "tm8-tenant-net@$B.service") $(nft list tables | grep -c tm8_tenants | sed 's/^0$/none/') $(test -e "/run/netns/$B" && echo there || echo absent)"

echo; echo "tenants.test.sh: $PASS passed, $FAIL failed"
[[ $FAIL == 0 ]]
