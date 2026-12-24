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
# Whoever starts tm8 without these scripts is kept to it by tm8's own service (guard_put).
#
# WHAT CANNOT BE ASKED IS NEVER A "NO". "Nobody is there" ends in a tm8 that does not look. So
# whoever is there is asked with bash alone: a program that does not start, without memory
# say, prints nothing, and nothing would read as nobody.
#
# WHAT ROOT PUTS THERE, PEOPLE HAVE MERGED. The files for systemd come out of main (`unit_files`),
# from the computer of the person who types. And what is deployed, root has noted (`ran_last`): the
# checkout on the box belongs to tm8, its .git too, so root does not go by what it says.
#
# Both scripts send this file ahead of their own. `unit_files`, `host_ahead` and `host_facts` run on
# the person's computer (bash 3.2 on a Mac), all of it on the box, as root. There the script that
# follows has set SLOT (prod), DIR (its checkout) and ENVFILE (its settings), and it comes in
# on stdin, so nothing here may read that (</dev/null).
# =============================================================================
HOSTS=/opt/tm8-host                        # a folder for each host. root writes it, so no agent changes one
HOST_GROUPS=/sys/fs/cgroup/system.slice    # where Slice= in the unit puts them

say() { printf '      %s\n' "$*"; }

# Which commit the files for systemd come from, for a host of <commit>: that one when it is in main, or else main. Who
# deploys a branch wants to see it at work, and has not read what root installs. Nothing when GitHub does not answer.
unit_files() { # <commit>
  git fetch -q origin refs/heads/main 2>/dev/null || return 0
  if git merge-base --is-ancestor "$1" FETCH_HEAD 2>/dev/null; then echo "$1"; else git rev-parse FETCH_HEAD; fi
}

host_ahead() { # <the folder of this file> [the commit that the files for systemd come from]
  local file
  printf 'SSH_HOST=%q\n' "$SSH_HOST"
  for file in SERVICE=tm8-host@.service SOCKET=tm8-host@.socket GUARD=before-tm8.sh; do
    printf 'UNIT_%s=%q\n' "${file%%=*}" "$([[ -z "${2:-}" ]] || git show "$2:deploy/host/${file#*=}" 2>/dev/null)"
  done
  cat "$1/host-box.sh"
}

# The commit that tm8 goes back to: the last one that deploy.sh got through with (`DEPLOYED`, written by root, and all may
# read it). Before there is that note, the one that a deploy has noted before it failed.
ran_last() {
  local file commit=""
  for file in "/etc/tm8/$SLOT.deployed" "/var/backups/tm8/RAN_BEFORE_$SLOT"; do
    [[ ! -s "$file" ]] || { read -r commit <"$file"; break; }
  done
  echo "$commit"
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

host_facts_of() { # <commit> <git, and where>: the same, of a commit. False too when git cannot say whether the file is there
  local file=packages/host/package.json there text=""
  NUMBER=none SPEAKS=none
  there="$("${@:2}" ls-tree --full-tree --name-only "$1" "$file")" || return 1
  [[ -z "$there" ]] || { text="$("${@:2}" show "$1:$file")" && [[ -n "$text" ]]; } || return 1
  host_facts "$text"
}

host_facts_here() { # the same, of the checkout on the box
  local file="$DIR/packages/host/package.json" text=""
  NUMBER=none SPEAKS=none
  [[ ! -e "$file" ]] || { text="$(<"$file")" && [[ -n "$text" ]]; } || return 1
  host_facts "$text"
}

# --- what is there: asked with bash alone (see above) ------------------------
host_on() { # tm8 looks for hosts
  local line
  while IFS= read -r line || [[ -n "$line" ]]; do [[ "$line" != TM8_SESSION_HOSTS=?* ]] || return 0; done <"$ENVFILE"
  return 1
}

host_alive() { # <number>: asked of the kernel. systemd says "failed" also while something lives on
  local group="$HOST_GROUPS/tm8-host@$SLOT-$1.service" word value
  [[ -e "$group/cgroup.events" ]] || return 1
  while read -r word value; do [[ "$word $value" != "populated 0" ]] || return 1; done 2>/dev/null <"$group/cgroup.events"
  return 0
}

host_found() { # FOUND: the numbers of the hosts that wait on a socket, or have something alive in their group
  local f n numbers=()
  for f in /run/tm8-host/"$SLOT"-*.sock "$HOST_GROUPS/tm8-host@$SLOT"-*.service; do
    n="${f##*-}"; n="${n%%.*}"
    [[ "$n" != *[!0-9]* ]] || continue
    if [[ "$f" == *.sock && -e "$f" ]] || host_alive "$n"; then numbers[10#$n]=1; fi
  done
  FOUND="${!numbers[*]}"
}

# What agents can write runs as their user, not as root, and without the lock (9): a program that it leaves behind
# would hold it.
as_tm8() { runuser -u tm8 -- "$@" </dev/null 9>&-; }

host_says() { # <number>. It wakes a host that sleeps
  as_tm8 node "$HOSTS/$SLOT-$1/dist/main.js" --ask "/run/tm8-host/$SLOT-$1.sock"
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
  local a="${1#*agents=}" o="${1#*others=}" e="${1#*ended=}" words=""
  [[ "$1" == *"agents="*"others="*"ended="* ]] || { echo "it does not answer, so nobody can say who lives in it"; return; }
  a="${a%% *}" o="${o%% *}" e="${e%% *}"
  [[ "$a" == 0 ]] || { words="$a agents"; [[ "$a" != 1 ]] || words="1 agent"; }
  [[ "$o" == 0 ]] || { words+="${words:+ and }$o other program"; [[ "$o" == 1 ]] || words+=s; }
  [[ -n "$words" || "$e" == 0 ]] || { words="$e agents that have ended and are not noted yet"; [[ "$e" != 1 ]] || words="1 agent that has ended and is not noted yet"; }
  echo "${words:-nobody lives in it}"
}

# --- who ends ----------------------------------------------------------------
# What becomes of a host when the tm8 of NUMBER and SPEAKS starts:
#   stays   that tm8 looks into it, or nobody uses hosts and nobody is in it
#   off     nobody is in it, and nobody new comes
#   ends    that tm8 does not look into it, so it ends first, with whoever is in it
host_fate() { # <number> <what it says>: FATE
  if ! host_on; then if host_empty "$2"; then FATE=stays; else FATE=ends; fi
  elif [[ ",$SPEAKS," != *",$1,"* ]]; then FATE=ends
  elif [[ "$1" -lt "$NUMBER" && "$2" == *"draining=yes"* ]] && host_empty "$2"; then FATE=off
  else FATE=stays; fi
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
  local n said held=0 ends=0
  host_found
  for n in $FOUND; do
    said="$(host_ask "$n")"; host_fate "$n" "$said"
    if [[ "$said" == *"tm8=yes"* ]] || ! host_empty "$said"; then held=1; fi
    if host_empty "$said"; then
      case "$FATE" in
        stays) ! host_on || say "host $SLOT-$n: nobody lives in it." ;;
        off)   say "host $SLOT-$n: nobody lives in it, and nobody new comes. It is switched off." ;;
        ends)  say "host $SLOT-$n: nobody lives in it, and the tm8 that starts does not use it. It is switched off." ;;
      esac
    elif [[ "$FATE" == stays ]]; then say "host $SLOT-$n: $(host_who "$said"). Nobody there ends."
    else
      ends=3
      say "! host $SLOT-$n: $(host_who "$said"). The tm8 that starts will not look into this host,"
      if [[ "$said" == *"agents=0 others=0 ended="* ]]; then say "  so it takes whoever has ended there for lost, and starts them once more."
      else
        say "  so ALL OF THEM END, with the host, while tm8 is stopped."
        say "  $(come_back "$1")"
      fi
    fi
  done
  [[ "$held" == 1 ]] || inside_ends "$1"
  if host_on && [[ "$NUMBER" != none && " $FOUND " != *" $NUMBER "* ]]; then say "host $SLOT-$NUMBER is new. New agents start there."; fi
  return "$ends"
}

# Who lives where. It changes nothing and wakes nobody.
host_status() {
  local n said rest
  host_found
  for n in $FOUND; do
    said="$(host_ask "$n")"; rest=""
    [[ "$said" != *"draining=yes"* ]] || rest+=". Nobody new comes. Once nothing runs in it any more, the next deploy switches it off"
    ! host_on || [[ "$said" != *"tm8=no"* ]] || rest+=". ! tm8 has no line to it"
    say "host     $SLOT-$n: $(host_who "$said")$rest"
  done
  host_facts_here || true
  if [[ -n "$FOUND" ]] && host_on; then return 0
  elif host_on && [[ "$NUMBER" != none ]]; then say "! tm8 is told to use a session host, and there is none: ./deploy/utho/host-setup.sh $SLOT --on"
  elif host_on; then say "agents   live inside tm8, and end when it restarts. The next tm8 that knows session hosts brings its own along"
  elif [[ -n "$FOUND" ]]; then say "agents   live inside tm8, and end when it restarts. The host is not switched on"
  else say "agents   live inside tm8, and end when it restarts"; fi
}

# --- changing it -------------------------------------------------------------
# Puts the host that lies in the checkout at its place and lets its socket wait. One that is there
# already stays as it is, unless no tm8 uses hosts and nobody lives in it.
#
# Its two unit files are part of it, written once. systemd gives new limits to a running service as soon
# as it reads its files again, so a file for all hosts would let a release, or a try on staging, end agents.
host_put() { # <number>
  local name="tm8-host@$SLOT-$1" home="$HOSTS/$SLOT-$1" new="$HOSTS/.new-$SLOT" pty odd service socket
  service="$UNIT_SERVICE" socket="$UNIT_SOCKET"
  if [[ -z "$service" && -e "$home/service" ]]; then service="$(<"$home/service")" socket="$(<"$home/socket")"; fi   # the ones it has
  [[ -n "$service" && -n "$socket" ]] || { say "! the files for systemd of host $SLOT-$1 did not come along. Either your computer cannot fetch main from GitHub, or there are none in main yet."; return 1; }
  rm -rf "$new"; mkdir -p "$HOSTS" && chmod 755 "$HOSTS" && mkdir -m 700 "$new" || return 1
  # bun puts node-pty beside the package or at the root of the checkout. Node knows.
  pty="$(cd "$DIR/packages/host" && as_tm8 node -p "require.resolve('node-pty/package.json')")" \
    || { rm -rf "$new"; say "! there is no node-pty for $DIR/packages/host"; return 1; }
  # Agents can write in that checkout. So tm8 reads it, or a link could make root copy a secret, and only plain
  # files without a right of their own come across. root writes, so that no agent changes a host.
  as_tm8 tar -ch --transform 's,^node-pty/,node_modules/node-pty/,' -C "$DIR/packages/host" dist package.json \
      -C "${pty%/node-pty/package.json}" node-pty/{package.json,lib,build/Release} \
    | tar -x --no-same-owner --no-same-permissions -C "$new" \
    && odd="$(find "$new" ! -type f ! -type d)" && [[ -z "$odd" ]] \
    && printf '%s\n' "$service" >"$new/service" && printf '%s\n' "$socket" >"$new/socket" && chmod -R u=rwX,go=rX "$new" \
    || { rm -rf "$new"; say "! cannot copy $DIR/packages/host to $HOSTS. Is the disk full?"; return 1; }
  [[ "$(as_tm8 node "$new/dist/main.js" --version)" == "tm8-host, protocol $1" ]] \
    || { rm -rf "$new"; say "! what was built in $DIR/packages/host is not a working host $1"; return 1; }
  if [[ -e "$home" ]] && ! diff -rq "$new" "$home" >/dev/null; then
    if host_on || ! host_empty "$(host_ask "$1")"; then
      say "! host $SLOT-$1 stays as it is. This release changes the host or its limits under the same number, and only a new number goes live."
    else host_end "$1" || return 1; fi
  fi
  if [[ -e "$home" ]]; then rm -rf "$new"; else mv "$new" "$home" || return 1; fi
  guard_put || say "! tm8's service could not be told to look for agents in a host before it starts"

  # Its socket waits, and will after a reboot: nothing to do, as in most deploys.
  if [[ -e "/run/tm8-host/$SLOT-$1.sock" ]] && systemctl is-enabled --quiet "$name.socket"; then return 0; fi
  cp "$home/service" "/etc/systemd/system/$name.service" && cp "$home/socket" "/etc/systemd/system/$name.socket" \
    && systemctl daemon-reload && systemctl enable --now --quiet "$name.socket" </dev/null \
    || { say "! systemd does not take $name.socket"; return 1; }
}

# The one rule, for a start of tm8 that none of these scripts sees: tm8's own service runs the guard first
# (deploy/host/before-tm8.sh). It stands beside the unit of tm8 and not in it, and outside the checkout, so
# it also holds for a tm8 from before the hosts. Only a 3 keeps tm8 from starting: not when the guard is
# missing, breaks or hangs.
guard_put() {
  local guard="$HOSTS/$SLOT-before-tm8" conf="/etc/systemd/system/tm8-$SLOT.service.d/session-host.conf" text
  if [[ -n "$UNIT_GUARD" && "$(cat "$guard" 2>/dev/null)" != "$UNIT_GUARD" ]]; then
    printf '%s\n' "$UNIT_GUARD" >"$guard.new" && chmod 755 "$guard.new" && mv -f "$guard.new" "$guard" || return 1
  fi
  text="[Service]"$'\n'"ExecStartPre=/bin/sh -c 'timeout 60 $guard $SLOT; [ \$\$? != 3 ]'"   # three questions of 5 seconds, for each host
  [[ -e "$guard" && "$(cat "$conf" 2>/dev/null)" != "$text" ]] || return 0
  mkdir -p "${conf%/*}" && printf '%s\n' "$text" >"$conf" && systemctl daemon-reload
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
