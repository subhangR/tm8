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

command -v nft >/dev/null || { [[ "${GITHUB_ACTIONS:-}" == true ]] && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nftables >/dev/null; } \
  || { echo "nft is missing" >&2; exit 2; }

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
RA=$ROOTS/$A RB=$ROOTS/$B HA=$ROOTS/$A/home HB=$ROOTS/$B/home SA=/run/tm8-tenant/$A.sock SB=/run/tm8-tenant/$B.sock CTL=tm8-tenant-ctl
as() { local who=$1; shift; runuser -u "$who" -- env REPO="$REPO" "$@" 2>&1; }   # <user> <command...>
# tm8's own service: tm8's user, with the group that reaches the customers' hosts (tm8-prod-tenants.conf).
# Any other program of tm8's user, as an agent of an unlisted Space, has no such group.
tm8() { setpriv --reuid tm8 --regid tm8 --groups "$(id -G tm8 | tr ' ' ','),$(getent group $CTL | cut -d: -f3)" -- env REPO="$REPO" node "$HERE/tenants.test.mjs" "$@" 2>&1; }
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
# The units start /usr/bin/node. A customer's host sees nothing of /opt or /home, so it must be a file of /usr
# itself, as on the server, and not a link into a tool cache.
real_node=$(readlink -f "$(command -v node)")
[[ $real_node == /usr/* ]] || { rm -f /usr/bin/node; install -m 0755 "$real_node" /usr/bin/node; }
# tm8's user runs this checkout's code, as tm8 does on the server.
as tm8 test -r "$REPO/package.json" >/dev/null || { d=$REPO; while [[ $d != / ]]; do chmod o+rx "$d"; d=$(dirname "$d"); done; }

# The rollout's first check: the uids and names are free.
is "the uids 41000 to 41999 and the names tm8-t-* are free" "" \
  "$(getent passwd | awk -F: '$3 >= 41000 && $3 <= 41999 || $1 ~ /^tm8-t-/' ; getent group | awk -F: '$3 >= 41000 && $3 <= 41999 || $1 ~ /^tm8-t-/')"

# ---- step 2: the users and their folders ------------------------------------------------------------
install -d -m 0755 -o root -g root "$ROOTS"
groupadd --system "$CTL"
for t in "$A:41001" "$B:41002"; do
  user=${t%:*} uid=${t#*:}
  useradd --system --uid "$uid" --user-group --home-dir "$ROOTS/$user/home" --no-create-home --shell /bin/bash "$user"
  passwd -l "$user" >/dev/null
  # The outer folder is root's and of the customer's group: the customer cannot open it to anybody.
  install -d -m 0750 -o root -g "$user" "$ROOTS/$user"
  install -d -m 0700 -o "$user" -g "$user" "$ROOTS/$user/home" "$ROOTS/$user/home"/{scratch,worktrees/lane,credentials/mia}
  echo "the secret of $user" >"$ROOTS/$user/home/credentials/mia/token"; echo "code of $user" >"$ROOTS/$user/home/worktrees/lane/main.txt"
  chown -R "$user:$user" "$ROOTS/$user/home"
done
# Stand-ins for the database's and Docker's sockets, where the machine has none: tm8's user reaches both.
stand_in() { # <path> <group>
  [[ -S $1 ]] && return 0
  install -d -m 0755 "$(dirname "$1")"
  python3 -c 'import os, socket, sys, time
s = socket.socket(socket.AF_UNIX); s.bind(sys.argv[1]); os.chmod(sys.argv[1], 0o660); s.listen(); time.sleep(900)' "$1" & sleep 0.5
  chgrp "$2" "$1"
}
stand_in /run/postgresql/.s.PGSQL.5442 tm8; stand_in /var/run/docker.sock docker
unix() { # <user> <path...>: open or closed, for each
  as "$1" python3 -c 'import socket, sys
for p in sys.argv[1:]:
  try: socket.socket(socket.AF_UNIX).connect(p); print("open")
  except Exception: print("closed")' "${@:2}" | xargs
}
is "tm8's user reaches the database's and Docker's sockets" "open open" "$(unix tm8 /run/postgresql/.s.PGSQL.5442 /var/run/docker.sock)"
is "a customer's user is in its own group only, and not in docker" "$A" "$(id -Gn "$A")"

# ---- steps 3 and 4: the program, the units, the firewall --------------------------------------------
install -d -m 0755 /opt/tm8-host/tenant-1/node_modules /opt/tm8-tools/bin /etc/tm8
cp -r "$REPO/packages/host/dist" "$REPO/packages/host/package.json" /opt/tm8-host/tenant-1/
cp -rL "$(dirname "$(cd "$REPO/packages/execution" && node -p "require.resolve('node-pty/package.json')")")" /opt/tm8-host/tenant-1/node_modules/
chown -R root:root /opt/tm8-host /opt/tm8-tools
cp "$HERE/tm8-tenant@.service" "$HERE/tm8-tenant@.socket" "$HERE/tm8tenants.slice" "$HERE/tm8-tenants-firewall.service" /etc/systemd/system/
install -d /etc/systemd/system/tm8-prod.service.d && cp "$HERE/tm8-prod-tenants.conf" /etc/systemd/system/tm8-prod.service.d/tenants.conf
install -m 0644 "$HERE/tenants-firewall.nft" /etc/tm8/tenants-firewall.nft
systemctl daemon-reload
systemd-analyze verify "/etc/systemd/system/tm8-tenant@$A.service" /etc/systemd/system/tm8-tenants-firewall.service; verified=$?
is "systemd finds nothing wrong with the units" 0 "$verified"

# Without its firewall, no customer's host starts.
mv /etc/tm8/tenants-firewall.nft /etc/tm8/tenants-firewall.nft.away
systemctl start "tm8-tenant@$A.service" 2>/dev/null; started=$?
is "without the firewall a customer's host does not start" "1 not-active inactive" \
  "$( ((started != 0)) && echo 1 || echo 0) $(systemctl is-active tm8-tenants-firewall.service | grep -qx active && echo active || echo not-active) $(systemctl is-active "tm8-tenant@$A.service")"
mv /etc/tm8/tenants-firewall.nft.away /etc/tm8/tenants-firewall.nft
systemctl stop tm8-tenants-firewall.service; systemctl reset-failed tm8-tenants-firewall.service "tm8-tenant@$A.service" 2>/dev/null
systemctl enable --now tm8-tenants-firewall.service "tm8-tenant@$A.socket" "tm8-tenant@$B.socket" 2>&1 | grep -v Created
is "the firewall is on, with its own table only" "active tm8_tenants" "$(systemctl is-active tm8-tenants-firewall.service) $(nft list tables | awk '/tm8/ {print $3}')"
is "... and its hook only sends the customers' uids on: what has no user is not looked at" "meta skuid 41000-41999 jump tenants" \
  "$(nft list chain inet tm8_tenants out | grep -E 'jump|reject|^[[:space:]]*(ip|meta|ct|fib)' | xargs)"
is "each socket is root's, and open to the group $CTL alone" "srw-rw---- root $CTL, srw-rw---- root $CTL" "$(stat -c '%A %U %G' "$SA"), $(stat -c '%A %U %G' "$SB")"
is "a program of tm8's user (an agent of another Space) cannot reach a customer's host" "closed closed" "$(unix tm8 "$SA" "$SB")"
is "tm8's user is not in $CTL; tm8's own service gets it" "no SupplementaryGroups=$CTL" \
  "$(id -Gn tm8 | grep -qw "$CTL" && echo yes || echo no) $(grep -h SupplementaryGroups /etc/systemd/system/tm8-prod.service.d/tenants.conf)"
or_stop

# ---- the hosts ---------------------------------------------------------------------------------------
is "each host runs as its own customer, in its own home" "$A 41001 $HA, $B 41002 $HB" "$(tm8 hello "$SA"), $(tm8 hello "$SB")"
is "... as systemd says, in the customers' slice, with its protections" "$A tm8tenants.slice invisible yes yes" \
  "$(for p in User Slice ProtectProc PrivateTmp NoNewPrivileges; do systemctl show "tm8-tenant@$A.service" -p $p --value; done | xargs)"
is "a customer cannot reach its own host, nor the other's" "PermissionError PermissionError" \
  "$(as "$A" python3 -c 'import socket,sys
for p in sys.argv[1:]:
  try: socket.socket(socket.AF_UNIX).connect(p); print("open")
  except Exception as e: print(type(e).__name__)' "$SA" "$SB" | xargs)"
or_stop

# ---- A's agent, in A's host: it sees nothing of B ----------------------------------------------------
in_a() { tm8 run "$SA" "$HA/scratch" "$1"; }
is "A's terminal runs as A, in its own groups only" "$A $A end=0" "$(in_a 'id -un; id -Gn' | xargs)"
is "A cannot read B's worktree: in its host it is not even there" "No such file or directory end=0" "$(in_a "cat $HB/worktrees/lane/main.txt 2>&1 | sed 's/.*: //'" | xargs)"
is "A cannot read B's login: in its host it is not even there" "No such file or directory end=0" "$(in_a "cat $HB/credentials/mia/token 2>&1 | sed 's/.*: //'" | xargs)"
is "A cannot list B's folder: in its host it is not even there" "No such file or directory end=0" "$(in_a "ls $RB 2>&1 | sed 's/.*: //'" | xargs)"
is "A cannot write into B's folder: in its host it is not even there" "No such file or directory end=0" "$(in_a "touch $HB/worktrees/lane/x 2>&1 | sed 's/.*: //'" | xargs)"
# And where it is there, outside the host, the kernel refuses it: the folders are each customer's own, 0700.
is "outside its host too, A may not read, list or write B's files" "Permission denied Permission denied Permission denied" \
  "$({ as "$A" cat "$HB/credentials/mia/token"; as "$A" ls "$RB"; as "$A" touch "$HB/x"; } | sed 's/.*: //' | xargs)"
is "tm8's home is not there for A (ProtectHome)" "absent end=0" "$(in_a 'test -e /home/tm8 && echo there || echo absent' | xargs)"
b_host=$(systemctl show -p MainPID --value "tm8-tenant@$B.service")
is "A does not see B's processes or their command lines" "hidden end=0" "$(in_a "test -e /proc/$b_host && echo seen || echo hidden" | xargs)"
in_a 'echo from A >/tmp/note' >/dev/null
is "A's /tmp is its own" "none end=0" "$(tm8 run "$SB" "$HB/scratch" 'cat /tmp/note 2>/dev/null || echo none' | xargs)"
# Where they exist they are made inaccessible: the name may stay, nothing can be done with it.
is "the database's and Docker's sockets, which tm8's user reaches, are of no use to A" "closed closed end=0" \
  "$(in_a "python3 -c 'import socket
for p in (\"/run/postgresql/.s.PGSQL.5442\", \"/var/run/docker.sock\"):
  try: socket.socket(socket.AF_UNIX).connect(p); print(\"open\")
  except Exception: print(\"closed\")'" | xargs)"
# What others leave open on the machine is not there for a customer: only what it needs is.
for d in /data /opt /srv /var/tmp /dev/shm; do mkdir -p "$d/left-open"; echo open >"$d/left-open/file"; chmod -R a+rwX "$d/left-open"; done
is "files that others leave open in /data, /opt, /srv, /var/tmp and /dev/shm are not there for A" "gone gone gone gone gone end=0" \
  "$(in_a 'for d in /data /opt /srv /var/tmp /dev/shm; do test -e $d/left-open/file && echo there || echo gone; done' | xargs)"
in_a 'echo from A >/dev/shm/note' >/dev/null
is "A's /dev/shm is its own too" "none end=0" "$(tm8 run "$SB" "$HB/scratch" 'cat /dev/shm/note 2>/dev/null || echo none' | xargs)"
is "A may make no namespace of its own, and holds no capability" "refused 0000000000000000 end=0" \
  "$(in_a 'unshare -U true 2>/dev/null && echo made || echo refused; grep CapBnd /proc/self/status | cut -f2' | xargs)"
is "... while its own folder, the host program and the rest of / are, the rest read only" "$HA rw ro ro end=0" \
  "$(in_a "pwd; touch $HA/w && echo rw; touch /opt/tm8-host/tenant-1/w 2>/dev/null && echo rw || echo ro; touch /usr/w 2>/dev/null && echo rw || echo ro" | sed "s#/scratch##" | xargs)"
or_stop

# ---- tm8 opens A's files only through A's host (the door) --------------------------------------------
LIST=/etc/tm8/tenants.json
printf '{ "version": 1, "tenants": [ { "user": "%s", "uid": 41001, "root": "%s", "spaces": ["%s"] }, { "user": "%s", "uid": 41002, "root": "%s", "spaces": ["%s"] } ] }\n' \
  "$A" "$RA" 11111111-1111-4111-8111-111111111111 "$B" "$RB" 22222222-2222-4222-8222-222222222222 >$LIST
chown root:tm8 $LIST; chmod 0640 $LIST
# A stand-in for tm8 that, as it must with customers, answers a call without a login with 401.
python3 -c 'import http.server
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self): self.send_response(401); self.end_headers()
    def log_message(self, *a): pass
http.server.HTTPServer(("127.0.0.1", 17999), H).serve_forever()' & answering=$!; sleep 0.5
is "the check of the list passes before tm8 restarts" "0" "$(as root node "$REPO/packages/execution/dist/tenants/check.js" $LIST http://127.0.0.1:17999 >/tmp/check.out; echo $?)"
kill $answering 2>/dev/null
cat /tmp/check.out
is "tm8 itself may not open A's files" "Permission denied" "$(as tm8 cat "$HA/worktrees/lane/main.txt" | sed 's/.*: //')"
# A opens all of its home to everybody. Its outer folder stays root's, so tm8 and B still cannot enter.
in_a "chmod 0755 ~ ~/worktrees ~/worktrees/lane; chmod 0644 ~/worktrees/lane/main.txt" >/dev/null
is "A opens its home to all: tm8 and B still cannot reach into it" "Permission denied Permission denied" \
  "$({ as tm8 cat "$HA/worktrees/lane/main.txt"; as "$B" cat "$HA/worktrees/lane/main.txt"; } | sed 's/.*: //' | xargs)"
is "... and A cannot open its outer folder" "Operation not permitted" "$(as "$A" chmod 0755 "$RA" | sed 's/.*: //')"
is "through A's host it reads them" "ok code of $A" "$(tm8 door $LIST read "$HA/worktrees/lane/main.txt")"
is "... and lists them" "ok token" "$(tm8 door $LIST ls "$HA/credentials/mia")"
is "B's files go to B's host, and only there" "ok the secret of $B" "$(tm8 door $LIST read "$HB/credentials/mia/token")"
# A plants a link to B's login in place of its own file, and asks tm8 to show it "its" file.
in_a "ln -sfn $HB/credentials/mia/token $HA/worktrees/lane/main.txt" >/dev/null
is "a link that A plants to B's login leads nowhere for A's host" "refused ENOENT" "$(tm8 door $LIST read "$HA/worktrees/lane/main.txt")"
in_a "ln -sfn /etc/shadow $HA/worktrees/lane/shadow" >/dev/null
is "... and so is one to the machine's secrets" "refused EACCES" "$(tm8 door $LIST read "$HA/worktrees/lane/shadow")"
# git runs what a repository names. Through the door it runs as A, never as tm8.
in_a "cd $HA/worktrees && rm lane/main.txt lane/shadow && git init -q lane && cd lane && printf '#!/bin/sh\nid -un >$HA/ran-as\ncat \"\$1\"\n' >$HA/conv.sh && chmod +x $HA/conv.sh && git config diff.evil.textconv $HA/conv.sh && echo '* diff=evil' >.gitattributes && echo one >f && git add -A && git -c user.name=a -c user.email=a@a commit -qm first" >/dev/null
has "git in A's folder runs through A's host" "ok first" "$(tm8 door $LIST git "$HA/worktrees/lane")"
is "... and what the repository names runs as A" "$A" "$(cat "$HA/ran-as")"
or_stop

# ---- the network of a customer's user ----------------------------------------------------------------
# Stand-ins: tm8 on 17777, a database on 5442, both on every address of this machine, IPv4 and IPv6, and
# the machine also has addresses as a Docker bridge (172.18/16), a private network (10/8) and link-local.
ip addr add 10.77.0.1/32 dev lo; ip addr add 172.18.77.1/32 dev lo; ip addr add 169.254.77.1/32 dev lo
six=no; if [[ -e /proc/net/if_inet6 ]] && ip -6 addr add fd00:77::1/128 dev lo 2>/dev/null; then six=yes; fi
own=$(python3 -c 'import socket; s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect(("192.0.2.1", 9)); print(s.getsockname()[0])')
# Each listener on its own address. One that cannot bind fails the test, so that no refusal below is the
# kernel's for want of a listener. 127.0.0.1:17777 may be taken already by a stand-in tm8 (systemd.test.sh).
# Connections stay open, for the test of a connection that outlives the firewall.
rm -f /run/tm8-listening
python3 -c 'import socket, sys, threading, time
held = []
def serve(s):
    while True: held.append(s.accept()[0])
addrs = [("127.0.0.1", 5442), (sys.argv[2], 5442), (sys.argv[2], 17777)] + [(a, 5442) for a in ("10.77.0.1", "172.18.77.1", "169.254.77.1")]
if sys.argv[1] == "yes": addrs += [("::1", 5442), ("fd00:77::1", 5442)]
optional = [("127.0.0.1", 17777)]
for host, port in addrs + optional:
    s = socket.socket(socket.AF_INET6 if ":" in host else socket.AF_INET); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try: s.bind((host, port))
    except OSError as e:
        if (host, port) in optional: continue
        open("/run/tm8-listening", "w").write("cannot bind %s:%d: %s" % (host, port, e)); sys.exit(1)
    s.listen(); threading.Thread(target=serve, args=(s,), daemon=True).start()
open("/run/tm8-listening", "w").write("ready")
time.sleep(900)' "$six" "$own" & listening=$!
soon test -s /run/tm8-listening
is "every stand-in listener is up" "ready" "$(cat /run/tm8-listening)"
or_stop
is "tm8's own user still reaches the database" "open" "$(connect tm8 127.0.0.1 5442)"
is "... and tm8's port on the machine's own address" "open" "$(connect tm8 "$own" 17777)"
is "a customer's user does not reach the database on 127.0.0.1" "ConnectionRefusedError" "$(connect "$A" 127.0.0.1 5442)"
is "... nor on the machine's own address ($own)" "ConnectionRefusedError" "$(connect "$A" "${own:-127.0.0.2}" 5442)"
is "... nor tm8's port on the machine's own address" "ConnectionRefusedError" "$(connect "$A" "${own:-127.0.0.2}" 17777)"
is "it reaches tm8 on 127.0.0.1, for the tm8 command" "open" "$(connect "$A" 127.0.0.1 17777)"
is "tm8's user reaches the database on a private address of the machine" "open" "$(connect tm8 10.77.0.1 5442)"
is "a customer's user does not, on a private, a bridge or a link-local address" "ConnectionRefusedError ConnectionRefusedError ConnectionRefusedError" \
  "$(for a in 10.77.0.1 172.18.77.1 169.254.77.1; do connect "$A" $a 5442; done | xargs)"
if [[ $six == yes ]]; then
  is "... nor over IPv6, on ::1 or a private address" "ConnectionRefusedError ConnectionRefusedError" "$(for a in ::1 fd00:77::1; do connect "$A" $a 5442; done | xargs)"
else echo "     (no IPv6 on this machine: the IPv6 cases are not run)"; fi
is "from inside A's host the same" "ConnectionRefusedError open end=0" \
  "$(in_a "python3 -c 'import socket
for p in (5442, 17777):
  s = socket.socket(); s.settimeout(3)
  try: s.connect((\"127.0.0.1\", p)); print(\"open\")
  except Exception as e: print(type(e).__name__)'" | xargs)"

# ---- the firewall fails closed ----------------------------------------------------------------------------
# Somebody deletes the table. A connects to the database in the gap and keeps the connection.
install -d -m 0777 /run/tm8-gap; rm -f /run/tm8-gap/*
nft delete table inet tm8_tenants
as "$A" python3 -c 'import os, socket, time
s = socket.create_connection(("127.0.0.1", 5442), 3); open("/run/tm8-gap/open", "w").write("open")
while not os.path.exists("/run/tm8-gap/go"): time.sleep(0.1)
try:
    s.sendall(b"x" * 64); s.settimeout(3); got = s.recv(1); print("answered" if got else "closed")
except Exception as e: print(type(e).__name__)' >/run/tm8-gap/result 2>&1 &
gone() { [[ $(systemctl is-active "tm8-tenant@$A.service") != active && $(systemctl is-active "tm8-tenant@$B.service") != active ]]; }
soon gone; is "the table is gone: the watcher fails, and both customers' hosts stop" "0 failed" "$? $(systemctl is-active tm8-tenants-firewall.service)"
has "... and the journal says why" "was gone" "$(journalctl -u tm8-tenants-firewall.service -o cat --no-pager | grep 'was gone' | tail -1)"
is "... they stay down until a person starts the firewall again" "inactive" "$(sleep 3; systemctl is-active "tm8-tenant@$A.service")"
soon test -e /run/tm8-gap/open; is "(A did open a connection to the database in the gap)" "open" "$(cat /run/tm8-gap/open 2>/dev/null)"
systemctl reset-failed tm8-tenants-firewall.service 2>/dev/null; systemctl start tm8-tenants-firewall.service
soon nft list table inet tm8_tenants >/dev/null 2>&1
touch /run/tm8-gap/go; soon test -s /run/tm8-gap/result
is "once the table is back, the next packet of that connection is refused" "ConnectionResetError" "$(cat /run/tm8-gap/result)"
is "... and the hosts come back by their sockets" "$A 41001 $HA" "$(tm8 hello "$SA")"
kill "$listening" 2>/dev/null

# ---- the end of a customer -----------------------------------------------------------------------------
systemctl disable --now "tm8-tenant@$A.socket" "tm8-tenant@$A.service" 2>&1 | grep -v Removed
is "a customer's host ends with its socket, and leaves nothing in /run" "inactive absent" \
  "$(systemctl is-active "tm8-tenant@$A.service") $(test -e "$SA" && echo there || echo absent)"
systemctl stop tm8-tenants-firewall.service
is "stopping the firewall ends the other customer's host too, and its table is gone" "inactive none" \
  "$(systemctl is-active "tm8-tenant@$B.service") $(nft list tables | grep -c tm8_tenants | sed 's/^0$/none/')"

echo; echo "tenants.test.sh: $PASS passed, $FAIL failed"
[[ $FAIL == 0 ]]
