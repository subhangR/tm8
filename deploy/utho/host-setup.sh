#!/usr/bin/env bash
# =============================================================================
# The session host, once: agents then live in a small service beside tm8, and a deploy ends
# none of them (docs/ops/SESSION-HOST.md).
#
#   ./deploy/utho/host-setup.sh <staging|prod> --install   # put it on the box. tm8 does not use it yet
#   ./deploy/utho/host-setup.sh <staging|prod> --on        # tm8 uses it: one line in its settings, one restart
#   ./deploy/utho/host-setup.sh <staging|prod> --status    # is it on, who lives in it, and what to type if something is wrong
#   ./deploy/utho/host-setup.sh <staging|prod> --undo      # take all of that back, whatever was done
#
# You type them on your own computer, in an updated checkout, as with deploy.sh. Each can be
# typed twice: what is done already is left alone. --on and --undo restart tm8. They say first
# who ends by that, and on prod they ask for a typed word.
#
# HOWEVER IT ENDS, tm8 RUNS AGAIN, or the last lines say that it does not and what to type. The
# box does not need the connection to finish. --on takes its line back when tm8 does not come up
# with it, but only what it has put there itself: where it is on already, it restarts tm8 at most.
#
# The rules that all of this keeps, and what a host is, stand in host-box.sh.
# =============================================================================
set -euo pipefail

SSH_HOST="${TM8_UTHO_SSH:-utho}"
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/host-box.sh"

BOLD=$'\033[1m'; RED=$'\033[31m'; OFF=$'\033[0m'
die()   { printf '\n%serror:%s %s\n' "$RED" "$OFF" "$*" >&2; exit 1; }
usage() { sed -n '3,14p' "$0"; exit "${1:-0}"; }

TARGET=""; WORD=""; ASSUME_YES=0
for arg; do
  case "$arg" in
    staging|prod)                    [[ -z "$TARGET" ]] || die "two targets given"; TARGET="$arg" ;;
    --install|--on|--undo|--status)  [[ -z "$WORD" ]] || die "one of --install, --on, --undo and --status at a time"; WORD="${arg#--}" ;;
    --yes|-y)                        ASSUME_YES=1 ;;
    -h|--help)                       usage 0 ;;
    *)                               die "unknown word $arg (try --help)" ;;
  esac
done
[[ -n "$TARGET" && -n "$WORD" ]] || usage 2
cd "$HERE/../.."   # git is asked about this checkout, from wherever this is typed
case "$TARGET" in
  staging) PORT=8887 ;;
  prod)    PORT=17777 ;;
esac

AT=""   # the commit that the files for systemd come from (`unit_files`)
remote_script() { ssh -o ConnectTimeout=15 "$SSH_HOST" bash -s -- "$@" <<<"$(host_ahead "$HERE" $AT; cat)"; }

on_the_box() { # <commit|install|look-on|on|look-undo|undo|status>. It ends with 0 or 1, or 3 when there is nothing to do. All else is ssh
  remote_script "$1" "$TARGET" "$PORT" <<'REMOTE'
set -euo pipefail
DO="$1"; SLOT="$2"; PORT="$3"
DIR="/opt/tm8/$SLOT"; ENVFILE="/etc/tm8/$SLOT.env"; UNIT="tm8-$SLOT"
LOCK="/run/tm8-deploy-$SLOT.lock"; NOTE="/var/backups/tm8/RAN_BEFORE_$SLOT"
ME="./deploy/utho/host-setup.sh $SLOT"

# When the connection is gone nobody reads this any more, and the box goes to the end all the same.
case "$DO" in install|on|undo) trap '' HUP INT TERM PIPE ;; esac
say()  { printf '      %s\n' "$*" 2>/dev/null || true; }
rok()  { say $'\033[32m✓\033[0m '"$*"; }
rdie() { WHY="$*"; exit 1; }              # at_exit says it, and how tm8 is
type_it() { FOR="$1"; WHAT="$2"; }        # what a person types next, where it is not the same again

# --- however this ends -------------------------------------------------------
WHY=""; FOR=""; WHAT=""
HOLDING=0   # 1: the lock is ours, and so are the files beside the settings
STOPPED=0   # 1 from the moment on that this run takes tm8 down, until it has seen it answer
ENDED=0     # 1: agents have ended by this run
UP=""       # how `up` has found tm8 last
at_exit() {
  local rc=$?
  trap - EXIT; set +e
  if [[ $STOPPED == 1 ]] && [[ -z "$UP" || "$(systemctl is-active "$UNIT")" != active ]]; then
    say "One moment: tm8 is started again."; start_again; up
  fi
  [[ $HOLDING == 0 ]] || rm -f "$WITH" "$WITHOUT"
  [[ $rc != 0 && $rc != 3 ]] || exit "$rc"
  {
    printf '\n\033[31mremote error:\033[0m %s\n' "${WHY:-a step on $SSH_HOST failed, see above.}"
    if [[ $STOPPED == 1 ]]; then
      case "$UP" in
        0) if host_on; then say "tm8 runs, with its session host as before."; else say "tm8 runs, and holds its agents itself."; fi
           [[ $ENDED == 0 ]] || say "$(come_back "$BACK")" ;;
        1) if [[ -n "$HELD" ]]; then say $'\033[31mtm8 is NOT started:\033[0m '"it would not see who lives in $HELD, and start each of them once more."
           else say $'\033[31mtm8 does NOT answer.\033[0m '"$(look_at_tm8)"; fi ;;
        2) say "tm8 runs, but host $SLOT-$NUMBER takes no agents from it, so none can start." ;;
      esac
      [[ -n "$WHAT" ]] || type_it "To go on from here" "$ME --$DO"
    fi
    [[ -z "$WHAT" ]] || { say "$FOR, type:"; say "    $WHAT"; }
  } >&2
  exit 1
}
trap at_exit EXIT

# Every start of tm8 in here. The one rule once more, at the last moment: nobody is in a host that it will not look into.
HELD=""
start_tm8() { # <start|restart>
  local n
  HELD=""; host_found
  for n in $FOUND; do
    if host_on && [[ ",$SPEAKS," == *",$n,"* ]]; then continue; fi
    host_empty "$(host_ask "$n")" || { HELD="host $SLOT-$n"; return 1; }
  done
  systemctl "$1" "$UNIT"
}

start_again() { # tm8, with the settings that fit those who are there now
  host_found
  if [[ -z "$FOUND" && -e "$WITHOUT" ]]; then mv -f "$WITHOUT" "$ENVFILE"
  elif [[ "$NUMBER" != none ]] && { [[ -n "$FOUND" ]] || host_on; }; then
    host_on || mv -f "$WITH" "$ENVFILE"   # somebody may be there, so tm8 has to look
    host_put "$NUMBER"                    # its own host may have ended already
  fi
  start_tm8 start
}

look_at_tm8() { echo "Why: ssh $SSH_HOST journalctl -u $UNIT -n 200 --no-pager"; }

# --- how it is ---------------------------------------------------------------
answers() { [[ "$(curl -s --max-time 3 "http://127.0.0.1:$PORT/health" 2>/dev/null || true)" == *'"db":"ok"'* ]]; }   # tm8, and its database

finds_its_host() { # A busy machine answers late, and what follows a "no" is a restart, or worse. So a minute or two
  local i
  for ((i = 0; i < 12; i++)); do ! host_used || return 0; sleep 5; done
  return 1
}

up() { # UP: 0 all is well, 1 tm8 has not answered for a minute, 2 it answers and does not find its host
  local i end=$((SECONDS + 60))
  UP=1
  for ((i = 0; i < 60 && SECONDS < end; i++)); do if answers; then UP=0; break; fi; sleep 1; done
  [[ $UP == 1 ]] || ! host_on || finds_its_host || UP=2
  return "$UP"
}

inhabited() { # somebody lives in a host, or nobody can say
  local n
  host_found; for n in $FOUND; do host_empty "$(host_ask "$n")" || return 0; done
  return 1
}

overlooks() { # somebody lives in a host that the tm8 that is there does not speak to
  local n
  host_found; for n in $FOUND; do [[ ",$SPEAKS," == *",$n,"* ]] || host_empty "$(host_ask "$n")" || return 0; done
  return 1
}

restarts() { inhabited || { host_on && [[ "$NUMBER" != none ]]; }; }   # does --undo need to?

traces() { # is there anything for --undo to take away
  host_found; [[ -n "$FOUND" ]] || host_on || compgen -G "$HOSTS/$SLOT-*" >/dev/null || compgen -G "$HOSTS/.new-$SLOT" >/dev/null \
    || compgen -G "/etc/systemd/system/tm8-host@$SLOT-*" >/dev/null
}

# --- the settings ------------------------------------------------------------
# With the line and without it, beside the file itself, as closed as it is, and gone when this ends. They are written
# before tm8 stops: on a full disk nothing can be written any more, and a rename still works.
WITH="$ENVFILE.with-host"; WITHOUT="$ENVFILE.without-host"
settings_ready() {
  ( umask 077
    cp -p "$ENVFILE" "$WITHOUT" && sed '/^TM8_SESSION_HOSTS=/d' "$ENVFILE" >"$WITHOUT" \
      && cp -p "$ENVFILE" "$WITH" && sed "\$a TM8_SESSION_HOSTS=/run/tm8-host/$SLOT-*.sock" "$WITHOUT" >"$WITH" ) && [[ -s "$WITHOUT" && -s "$WITH" ]] \
    || rdie "nothing can be written beside $ENVFILE. Is the disk full? tm8 was not touched, and nobody has ended."
}

# --- changing it -------------------------------------------------------------
# tm8 holds its agents itself again. They come back INTO the host whenever tm8 starts with it, so somebody can be
# in there at any time. So the host ends, is seen to be gone, and only then does tm8 start without it.
without_host() {
  local n said
  [[ -e "$WITHOUT" ]] || settings_ready
  STOPPED=1 UP=""
  systemctl stop "$UNIT" || rdie "systemctl stop failed."
  host_found
  for n in $FOUND; do
    said="$(host_ask "$n")"
    host_end "$n" || rdie "something in host $SLOT-$n cannot be ended, so tm8 may not start without that host: what lives there
      would be there twice. If it says this again another time, the machine needs a restart."
    host_empty "$said" || ENDED=1
    rok "host $SLOT-$n has ended, and nothing of it lives"
  done
  host_found; [[ -z "$FOUND" ]] || rdie "host $SLOT-${FOUND%% *} is there again."
  mv -f "$WITHOUT" "$ENVFILE" || rdie "$ENVFILE cannot be changed."
  start_tm8 start || rdie "systemctl start failed."
  up || rdie "tm8 was started without the host."
  STOPPED=0
}

look() { # <on|undo>: before anything changes, for a person. Ends with 3 when there is nothing to do
  local n said
  if [[ "$1" == on ]] && host_on; then
    if answers && { host_used || { say "tm8 answers. Does it find its host? On a busy server that takes a minute or two."; finds_its_host; }; }; then
      rok "it is on already: tm8 uses host $SLOT-$NUMBER. Nothing was changed."; return 3
    fi
    say "It is switched on already. This restarts tm8 at most, and takes nothing away."
    host_plan "$BACK" || true
  elif [[ "$1" == on ]]; then
    say "This restarts tm8. From then on its agents live in host $SLOT-$NUMBER."
    inside_ends "$BACK"
    host_found
    for n in $FOUND; do said="$(host_ask "$n")"; host_empty "$said" || say "host $SLOT-$n: $(host_who "$said"). Nobody there ends."; done
  elif ! traces; then
    if answers; then rok "there is nothing to take back."; return 3; fi
    say "There is nothing to take back, but tm8 does not answer. This starts it."
  elif restarts; then
    say "This restarts tm8, and takes the session host away. From then on tm8 holds its agents itself."
    NUMBER=none SPEAKS=none host_plan "$BACK" || true
  else
    say "This takes the session host away. tm8 does not use it: it is not restarted, and nobody ends."
    answers || say "But tm8 does not answer, so this starts it."
  fi
}

install() {
  # Where it is on and its host answers, nothing has to be put there: a full disk may not keep tm8 from starting.
  if host_on && host_says "$NUMBER" >/dev/null 2>&1; then rok "host $SLOT-$NUMBER answers"; return; fi
  if host_put "$NUMBER" && host_answers "$NUMBER"; then rok "host $SLOT-$NUMBER is there and answers"; return; fi
  if host_on || inhabited; then
    type_it "On a busy server it answers late. After some minutes" "$ME --$DO"
    rdie "tm8 was not touched, and nobody has ended."
  fi
  type_it "To take back what was done" "$ME --undo"
  rdie "the host is not there. tm8 was not touched, and nobody has ended."
}

# Hosts that this tm8 cannot speak to, from releases in between. It may not meet one, and nobody in one may be overlooked.
only_its_own() {
  local n said
  host_found
  for n in $FOUND; do
    [[ ",$SPEAKS," != *",$n,"* ]] || continue
    said="$(host_ask "$n")"
    if ! host_empty "$said"; then
      type_it "To have back what ran before (the plan says who ends)" "$(deploy_it)"
      rdie "host $SLOT-$n: $(host_who "$said"). The tm8 that is there cannot look into it, and would start each of them once more.
      tm8 was not touched."
    fi
    host_end "$n" || rdie "host $SLOT-$n cannot be switched off, and the tm8 that is there cannot speak to it. tm8 was not touched."
    rok "host $SLOT-$n is switched off: nobody lives in it, and the tm8 that is there cannot speak to it"
  done
}

deploy_it() { # the command that builds and starts what deploy.sh got through with last. The newest, where it has noted nothing
  local ran; ran="$(ran_last)"; ran="${ran:-main}"; echo "./deploy/utho/deploy.sh $SLOT ${ran:0:12}"
}

switch_on() {
  local before=no   # yes: the line was there before this run, or somebody lived in a host. Then nothing is taken away
  if host_on; then
    before=yes
    if answers && host_used; then rok "it is on already: tm8 uses host $SLOT-$NUMBER"; return; fi
  fi
  only_its_own
  install
  ! inhabited || before=yes
  if ! host_on; then
    settings_ready
    mv -f "$WITH" "$ENVFILE" || rdie "$ENVFILE cannot be changed. tm8 was not touched."
    ENDED=1   # whoever lives inside tm8
  fi
  STOPPED=1 UP=""
  start_tm8 restart || true
  if up; then
    STOPPED=0
    rok "tm8 is up, and its agents live in host $SLOT-$NUMBER from now on"
    [[ $ENDED == 0 ]] || say "$(come_back "$BACK")"
    say "check:      $ME --status     in some minutes: how many are back"
    if [[ "$(git -c safe.directory="$DIR" -C "$DIR" rev-parse HEAD)" == "$(ran_last)" ]]; then
      say "then:       $(deploy_it)     the same version once more: nobody ends"
    else say "then:       ./deploy/utho/deploy.sh $SLOT main     deploy.sh has not put there what runs now, so it cannot name it"; fi
    say "take back:  $ME --undo"
    return
  fi
  if [[ $before == yes ]]; then
    if inhabited; then
      type_it "To build and start it once more, which ends nobody (--undo would end who lives in the host)" "$(deploy_it)"
    else type_it "To let tm8 hold its agents itself again, without the host" "$ME --undo"; fi
    rdie "tm8 was restarted, and that was not enough. Nothing was taken away, and nobody in a host has ended."
  fi
  say "! tm8 did not come up with the host, so the line is taken back"
  type_it "To take it away all the same" "$ME --undo"
  without_host
  WHAT=""
  rdie "it is not on. tm8 runs as before, without the host. $(come_back "$BACK")
      $(look_at_tm8)"
}

undo() {
  local n
  if restarts; then
    without_host
    rok "tm8 is up, and holds its agents itself"
    [[ $ENDED == 0 ]] || say "$(come_back "$BACK")"
  else
    host_found
    for n in $FOUND; do host_end "$n" || { type_it "To try that again" "$ME --undo"; rdie "host $SLOT-$n cannot be ended. tm8 was not touched."; }; done
    if host_on; then settings_ready; mv -f "$WITHOUT" "$ENVFILE" || rdie "$ENVFILE cannot be changed. tm8 was not touched."; fi
  fi
  # What a try that failed has left behind. The folder stays while the other slot has a host in it.
  rm -rf "$HOSTS/$SLOT"-* "$HOSTS/.new-$SLOT" "/etc/systemd/system/tm8-host@$SLOT"-*.{service,socket} \
    || { type_it "To try that again" "$ME --undo"; rdie "some files of the session host cannot be removed."; }
  rm -f "/etc/systemd/system/$UNIT.service.d/session-host.conf"   # what guard_put has added to tm8's own service
  systemctl daemon-reload || true; rmdir "/etc/systemd/system/$UNIT.service.d" "$HOSTS" 2>/dev/null || true
  # Also where this run did not stop it: one before it may have.
  if ! answers; then
    say "tm8 does not answer, so it is started"
    STOPPED=1 UP=""
    start_tm8 start || true
    up || { type_it "To build and start it once more" "$(deploy_it)"
            rdie "nothing of the session host is left, and tm8 was started."; }
    STOPPED=0; rok "tm8 is up"
  fi
  rok "nothing of the session host is left"
}

status() { # changes nothing. Its last line is what to type, when something is wrong
  local by
  say "tm8      $(systemctl is-active "$UNIT" || true)"
  host_status
  if [[ -e "$LOCK" ]] && ! flock -n "$LOCK" true; then
    by="$(cat "$LOCK")"
    [[ "$by" == host-setup.sh* ]] || by="a deploy, or the nightly copy of the database,"
    say "! $by is at work right now. Look again in a minute."
    return
  fi
  if ! answers; then say "! tm8 does not answer."
  elif ! host_on || [[ "$NUMBER" == none || " $FOUND " == *" $NUMBER "* && "$(host_ask "$NUMBER")" != *"tm8=no" ]]; then return; fi
  if [[ -s "$NOTE" ]]; then say "The last deploy did not get through. To have back what ran before it, type:"; say "    $(deploy_it)"
  elif [[ "$NUMBER" == none ]] || overlooks; then say "To have back what ran before (the plan says who ends), type:"; say "    $(deploy_it)"
  elif host_on || inhabited; then say "To put that right, type:"; say "    $ME --on"
  else say "To start it, type:"; say "    $ME --undo"; fi
}

main() {
  [[ $(id -u) -eq 0 ]] || rdie "must run as root on the box."
  [[ -r "$ENVFILE" ]] || rdie "$ENVFILE cannot be read. Nothing was changed."
  if [[ "$DO" == status ]]; then status; return; fi
  if [[ "$DO" == commit ]]; then ran_last; return; fi
  host_facts_here || rdie "the numbers in $DIR/packages/host/package.json cannot be read. Nothing was changed."

  ( umask 077; : >>"$LOCK" ) && chmod 600 "$LOCK"   # root's alone: whoever can open it can hold it
  exec 9>>"$LOCK"
  flock -n 9 || rdie "a deploy is still going on here, or the nightly copy of the database (some minutes).
      Nothing was changed. Type the same again when it is over. How a deploy goes:
          ./deploy/utho/deploy.sh $SLOT --status"
  HOLDING=1; rm -f "$WITH" "$WITHOUT"
  echo "host-setup.sh --${DO#look-}" >"$LOCK" || true   # for whoever asks who is at work
  if [[ -s "$NOTE" ]]; then
    type_it "First, to put back what runs now" "$(deploy_it)"
    rdie "the last deploy did not get through, so a restart would not start what runs now. Nothing was changed.
      When what follows is done, type the same again."
  fi
  if [[ "$DO" != *undo && "$NUMBER" == none ]]; then
    type_it "To deploy one that does" "./deploy/utho/deploy.sh $SLOT main"
    rdie "the tm8 that runs here does not use session hosts yet. Nothing was changed."
  elif [[ "$DO" != *undo && -z "$(ran_last)" ]]; then
    type_it "To deploy it with this one" "./deploy/utho/deploy.sh $SLOT main"
    rdie "an older deploy.sh has put this tm8 there, and has not noted which commit it is. Nothing was changed."
  fi
  BACK=no; [[ ! -e "$DIR/db/migrations/480_sessions_come_back.sql" ]] || BACK=yes

  case "$DO" in
    install) install
             if host_on; then say "tm8 uses it."; else say "tm8 does not use it yet, and goes on as before."; fi
             say "check:      $ME --status"
             host_on || say "next:       $ME --on"
             say "take back:  $ME --undo" ;;
    look-*)  look "${DO#look-}" ;;
    on)      switch_on ;;
    undo)    undo ;;
  esac
}
main
REMOTE
}

printf '\n%ssession host of tm8 %s on %s: --%s%s\n' "$BOLD" "$TARGET" "$SSH_HOST" "$WORD" "$OFF"
before_anything() { # <how it ended>
  case $1 in
    3) exit 0 ;;
    1) exit 1 ;;   # the box has said why
    *) die "the connection to $SSH_HOST ended. Nothing was changed. Type the same again." ;;
  esac
}
if [[ "$WORD" != status ]]; then
  RUNS="$(on_the_box commit)" || { ended=$?; printf '%s\n' "$RUNS"; before_anything "$ended"; }
  [[ -z "$RUNS" ]] || AT="$(unit_files "$RUNS")"
  [[ "$WORD" == undo || -z "$AT" || "$AT" == "$RUNS" ]] || printf '      ! %s is not in main. A new host gets its files for systemd, which root installs, from main.\n' "${RUNS:0:12}"
fi
if [[ "$WORD" == on || "$WORD" == undo ]]; then
  on_the_box "look-$WORD" || before_anything $?
  if [[ "$TARGET" == prod && "$ASSUME_YES" == 0 ]]; then
    printf '\n      type %s%s %s%s to proceed: ' "$BOLD" "$WORD" "$TARGET" "$OFF"
    read -r reply || true
    [[ "$reply" == "$WORD $TARGET" ]] || die "aborted. Nothing was changed."
  fi
fi
on_the_box "$WORD" || case $? in
  1) exit 1 ;;
  *) [[ "$WORD" != status ]] || die "the connection to $SSH_HOST ended. Type the same again."
     die "the connection to $SSH_HOST ended, so nobody can say here how it went. The box does not need it to finish.
      How tm8 is now, and what to type if something is wrong, says:
          $0 $TARGET --status" ;;
esac
