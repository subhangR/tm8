# shellcheck shell=bash
# =============================================================================
# The session hosts of the box, for deploy.sh and host-setup.sh.
#
# A session host is a small service beside tm8 that holds the agents' terminals, so that a
# restart of tm8 ends none of them (docs/ops/SESSION-HOST.md). Its number is in its name:
# prod-1, and later prod-2 beside it.
#
# THE ONE RULE: NO tm8 STARTS BESIDE AGENTS THAT IT WILL NOT SEE. It takes them for lost and
# brings them back, and then each of them is there twice. So a host that the next tm8 does
# not look into ends first, and it has ended when the kernel finds nothing alive in its group.
#
# Both scripts send this file ahead of their own. `host_ahead` and `host_facts` run on the
# person's computer (bash 3.2 on a Mac), all of it on the box, as root. There the script that
# follows has set SLOT (prod), DIR (its checkout) and ENVFILE (its settings), and it comes in
# on stdin, so nothing here may read that (</dev/null).
# =============================================================================
HOSTS=/opt/tm8-host                        # a folder for each host. root writes it, so no agent changes one
HOST_GROUPS=/sys/fs/cgroup/system.slice    # where Slice= in the unit puts them

say() { printf '      %s\n' "$*"; }

# The unit files go along from the person's checkout. In the one on the box an agent could write
# `User=root` into them.
host_ahead() { # <the folder of this file>
  printf 'SSH_HOST=%q\n' "$SSH_HOST"
  printf 'UNIT_SERVICE=%q\nUNIT_SOCKET=%q\n' "$(cat "$1/../host/tm8-host@.service")" "$(cat "$1/../host/tm8-host@.socket")"
  cat "$1/host-box.sh"
}

# The host that a commit brings, and the ones that its tm8 can speak to: NUMBER=2 SPEAKS=1,2.
# "none" for a tm8 that uses no hosts. Text without the numbers is an error, never a "none":
# that would end every agent.
host_facts() { # <packages/host/package.json of that commit, or nothing>
  local text="${1//[[:space:]]/}" re='"tm8Host":\{"protocol":([0-9]+),"tm8Speaks":\[([0-9,]*)\]\}'
  NUMBER=none SPEAKS=none
  [[ -n "$text" ]] || return 0
  [[ "$text" =~ $re ]] || return 1
  [[ -z "${BASH_REMATCH[2]}" ]] || { NUMBER="${BASH_REMATCH[1]}"; SPEAKS="${BASH_REMATCH[2]}"; }
}

# --- what is there -----------------------------------------------------------
host_on() { grep -q '^TM8_SESSION_HOSTS=.' "$ENVFILE"; }   # tm8 looks for hosts

host_alive() { # <number>: asked of the kernel. systemd says "failed" also while something lives on
  grep -qs '^populated 1' "$HOST_GROUPS/tm8-host@$SLOT-$1.service/cgroup.events"
}

host_found() { # the numbers of the hosts that wait on a socket, or have something alive in their group
  local f n
  for f in /run/tm8-host/"$SLOT"-*.sock "$HOST_GROUPS/tm8-host@$SLOT"-*.service; do
    n="${f##*-}"; n="${n%%.*}"
    if [[ -e "$f" && "$f" == *.sock ]] || host_alive "$n"; then echo "$n"; fi
  done | sort -nu
}

# As the agents' user, not as root: its program comes from a checkout that agents can write. It wakes a host that sleeps.
host_says() { # <number>
  runuser -u tm8 -- node "$HOSTS/$SLOT-$1/dist/main.js" --ask "/run/tm8-host/$SLOT-$1.sock" </dev/null
}

host_ask() { # <number>: "... agents=5 others=2 ended=0 draining=no tm8=yes", or "silent"
  local said="agents=0 others=0 ended=0 draining=no tm8=no" re='^protocol=[0-9]+ agents=[0-9]+ others=[0-9]+ ended=[0-9]+ draining=(yes|no) tm8=(yes|no)$'
  if host_alive "$1"; then said="$(host_says "$1" 2>/dev/null || true)"; [[ "$said" =~ $re ]] || said=silent; fi
  echo "$said"
}

host_used() { # tm8 has its line to the host of its own number, and that one takes new agents
  host_on && [[ "$NUMBER" != none && "$(host_ask "$NUMBER")" == *"draining=no tm8=yes" ]]
}

# One that has ended counts until tm8 has noted it. Otherwise tm8 takes that agent for lost.
host_empty() { [[ "$1" == *"agents=0 others=0 ended=0"* ]]; }   # <what it says>

host_who() { # <what it says>: in words
  local a="${1#*agents=}" o="${1#*others=}" words=""
  [[ "$1" != silent ]] || { echo "it does not answer, so nobody can say who lives in it"; return; }
  a="${a%% *}" o="${o%% *}"
  [[ "$a" == 0 ]] || { words="$a agents"; [[ "$a" != 1 ]] || words="1 agent"; }
  [[ "$o" == 0 ]] || words+="${words:+ and }$o other program$([[ "$o" == 1 ]] || echo s)"
  echo "${words:-nobody lives in it}"
}

# --- who ends ----------------------------------------------------------------
# What becomes of a host when the tm8 of NUMBER and SPEAKS starts:
#   stays   that tm8 looks into it, or nobody uses hosts and nobody is in it
#   off     nobody is in it, and nobody new comes
#   ends    that tm8 does not look into it, so it ends first, with whoever is in it
host_fate() { # <number> <what it says>
  if ! host_on; then if host_empty "$2"; then echo stays; else echo ends; fi
  elif [[ ",$SPEAKS," != *",$1,"* ]]; then echo ends
  elif [[ "$1" -lt "$NUMBER" && "$2" == *"draining=yes"* ]] && host_empty "$2"; then echo off
  else echo stays; fi
}

ask_db() { # <sql>: of tm8's own database. Nothing when it does not answer
  local url; url="$(sed -n 's/^TM8_DATABASE_URL=//p' "$ENVFILE" | tail -n 1)"; url="${url##*/}"
  psql -XAtc "$1" "postgres://tm8@127.0.0.1:$(sed -n 's/^TM8_PG_PORT=//p' "$ENVFILE" | tail -n 1)/${url%%\?*}" </dev/null 2>/dev/null || true
}

# tm8 starts nobody by itself while less than 3 GB or 5% is free on the disk of its data (`noRoomOn` in
# packages/server/src/come-back/job.ts), and after an hour it gives up. Memory and load come and go, a disk stays full.
disk_full() { # says how much is free, when that is too little
  local dir size free gb=1073741824
  dir="$(sed -n 's/^TM8_DATA_DIR=//p' "$ENVFILE" | tail -n 1)"
  read -r size free <<<"$(df -B1 --output=size,avail "$dir" 2>/dev/null | tail -n 1)"
  [[ -n "$free" ]] && (( free < 3 * gb || free * 20 < size )) && echo "$((free / gb)) of $((size / gb)) GB"
}

come_back() { # <yes|no: does the tm8 that starts bring sessions back (480)>
  local room
  if [[ "$1" != yes ]]; then
    echo "The agents do NOT come back by themselves: the tm8 that starts is too old for that. A person resumes them."
  elif [[ "$(ask_db "select value from internal.node_policy where key = 'sessions_come_back'")" == off ]]; then
    echo "The agents do NOT come back by themselves: that is switched off in tm8 (Settings, Server). A person resumes them."
  elif room="$(disk_full)"; then
    echo "The agents do NOT come back by themselves as things are: only $room are free on the disk of tm8's data. Make room there FIRST."
  else
    echo "The agents come back by themselves, a minute or two after the start. Terminals and tools do not."
  fi
}

inside_ends() { # <yes|no, as above>: for the agents that tm8 holds itself. The database counts them
  local n
  if [[ "$(systemctl is-active "tm8-$SLOT" || true)" != active ]]; then say "tm8 is not running, so nobody is at work inside it."
  else
    n="$(ask_db 'select internal.live_work_session_count()')"
    case "$n" in
      0) say "No agent is at work."; return ;;
      1) say "1 agent is at work inside tm8. It ENDS when tm8 restarts." ;;
      *) say "${n:-All} agents are at work inside tm8. They END when tm8 restarts." ;;
    esac
  fi
  say "$(come_back "$1")"
}

# Before anything changes, for a person: who goes on and who ends when the tm8 of NUMBER and SPEAKS
# starts. Ends with 3 when it ends somebody who lives in a host.
host_plan() { # <yes|no: does that tm8 bring sessions back>
  local n said here="" held=0 ends=0
  for n in $(host_found); do
    said="$(host_ask "$n")"; here+=" $n"
    if [[ "$said" == *"tm8=yes"* ]] || ! host_empty "$said"; then held=1; fi
    case "$(host_fate "$n" "$said") $(host_empty "$said" && echo empty)" in
      "stays empty") ! host_on || say "host $SLOT-$n: nobody lives in it." ;;
      "stays ")      say "host $SLOT-$n: $(host_who "$said"). Nobody there ends." ;;
      "off empty")   say "host $SLOT-$n: nobody lives in it, and nobody new comes. It is switched off." ;;
      "ends empty")  say "host $SLOT-$n: nobody lives in it, and the tm8 that starts does not use it. It is switched off." ;;
      "ends ")       ends=3
                     say "! host $SLOT-$n: $(host_who "$said"). The tm8 that starts will not look into this host,"
                     say "  so ALL OF THEM END, with the host, while tm8 is stopped."
                     say "  $(come_back "$1")" ;;
    esac
  done
  [[ "$held" == 1 ]] || inside_ends "$1"
  if host_on && [[ "$NUMBER" != none && " $here " != *" $NUMBER "* ]]; then say "host $SLOT-$NUMBER is new. New agents start there."; fi
  return "$ends"
}

# Who lives where. It changes nothing and wakes nobody.
host_status() {
  local n said rest found=0
  for n in $(host_found); do
    found=1; said="$(host_ask "$n")"; rest=""
    [[ "$said" != *"draining=yes"* ]] || rest+=". Nobody new comes. Once nothing runs in it any more, the next deploy switches it off"
    ! host_on || [[ "$said" != *"tm8=no"* ]] || rest+=". ! tm8 has no line to it"
    say "host     $SLOT-$n: $(host_who "$said")$rest"
  done
  host_facts "$(cat "$DIR/packages/host/package.json" 2>/dev/null || true)" || true
  if [[ "$found" == 1 ]] && host_on; then return 0
  elif host_on && [[ "$NUMBER" != none ]]; then say "! tm8 is told to use a session host, and there is none: ./deploy/utho/host-setup.sh $SLOT --on"
  elif host_on; then say "agents   live inside tm8, and end when it restarts. The next tm8 that knows session hosts brings its own along"
  else say "agents   live inside tm8, and end when it restarts$([[ "$found" == 0 ]] || echo ". The host is not switched on")"; fi
}

# --- changing it -------------------------------------------------------------
# Puts the host that lies in the checkout at its place and lets its socket wait. One that is there
# already stays as it is, unless no tm8 uses hosts and nobody lives in it.
#
# Its two unit files are part of it, written once. systemd gives new limits to a running service as soon
# as it reads its files again, so a file for all hosts would let a release, or a try on staging, end agents.
host_put() { # <number>
  local name="tm8-host@$SLOT-$1" home="$HOSTS/$SLOT-$1" new="$HOSTS/.new-$SLOT" pty odd
  [[ -n "$UNIT_SERVICE" && -n "$UNIT_SOCKET" ]] || return 1
  rm -rf "$new"; mkdir -p "$HOSTS" && chmod 755 "$HOSTS" && mkdir -m 700 "$new" || return 1
  # bun puts node-pty beside the package or at the root of the checkout. Node knows.
  pty="$(cd "$DIR/packages/host" && runuser -u tm8 -- node -p "require.resolve('node-pty/package.json')" </dev/null)" \
    || { rm -rf "$new"; say "! there is no node-pty for $DIR/packages/host"; return 1; }
  # Agents can write in that checkout. So tm8 reads it, or a link could make root copy a secret, and only plain
  # files without a right of their own come across. root writes, so that no agent changes a host.
  runuser -u tm8 -- tar -ch --transform 's,^node-pty/,node_modules/node-pty/,' -C "$DIR/packages/host" dist package.json \
      -C "${pty%/node-pty/package.json}" node-pty/{package.json,lib,build/Release} </dev/null \
    | tar -x --no-same-owner --no-same-permissions -C "$new" \
    && odd="$(find "$new" ! -type f ! -type d)" && [[ -z "$odd" ]] \
    && printf '%s\n' "$UNIT_SERVICE" >"$new/service" && printf '%s\n' "$UNIT_SOCKET" >"$new/socket" && chmod -R u=rwX,go=rX "$new" \
    || { rm -rf "$new"; say "! cannot copy $DIR/packages/host"; return 1; }
  [[ "$(runuser -u tm8 -- node "$new/dist/main.js" --version </dev/null)" == "tm8-host, protocol $1" ]] \
    || { rm -rf "$new"; say "! what was built in $DIR/packages/host is not a working host $1"; return 1; }
  if [[ -e "$home" ]] && ! diff -rq "$new" "$home" >/dev/null; then
    if host_on || ! host_empty "$(host_ask "$1")"; then
      say "! host $SLOT-$1 stays as it is. This release changes the host or its limits under the same number, and only a new number goes live."
    else host_end "$1" || return 1; fi
  fi
  if [[ -e "$home" ]]; then rm -rf "$new"; else mv "$new" "$home" || return 1; fi

  # Its socket waits, and will after a reboot: nothing to do, as in most deploys.
  if [[ -e "/run/tm8-host/$SLOT-$1.sock" ]] && systemctl is-enabled --quiet "$name.socket"; then return 0; fi
  cp "$home/service" "/etc/systemd/system/$name.service" && cp "$home/socket" "/etc/systemd/system/$name.socket" \
    && systemctl daemon-reload && systemctl enable --now --quiet "$name.socket" </dev/null \
    || { say "! systemd does not take $name.socket"; return 1; }
}

host_answers() { # <number>: or says where to look
  host_says "$1" >/dev/null 2>&1 \
    || { say "! host $SLOT-$1 does not answer. Why: ssh $SSH_HOST journalctl -u tm8-host@$SLOT-$1 -n 50 --no-pager"; return 1; }
}

# Ends a host with everybody in it, while tm8 is stopped or does not use it. True only when it is gone:
# no socket that would start it again, and nothing alive in its group.
host_end() { # <number>
  local name="tm8-host@$SLOT-$1"
  # Through its socket: the service refuses a stop by hand (see there). They get 20 seconds to end by themselves.
  systemctl disable --now --quiet "$name.socket" </dev/null || true
  [[ ! -e "/run/tm8-host/$SLOT-$1.sock" ]] || return 1
  if host_alive "$1"; then
    echo 1 >"$HOST_GROUPS/$name.service/cgroup.kill" || true   # now the kernel ends them
    for _ in 1 2 3 4 5 6 7 8 9 10; do host_alive "$1" || break; sleep 1; done
  fi
  ! host_alive "$1" || return 1
  rm -rf "$HOSTS/$SLOT-$1" "/etc/systemd/system/$name.service" "/etc/systemd/system/$name.socket"; systemctl daemon-reload || true
}
