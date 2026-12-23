#!/usr/bin/env bash
# =============================================================================
# The session host, once: agents then live in a small service beside tm8, and a deploy ends
# none of them (docs/ops/SESSION-HOST.md).
#
#   ./deploy/utho/host-setup.sh <staging|prod> --install   # put it on the box. tm8 does not use it yet
#   ./deploy/utho/host-setup.sh <staging|prod> --on        # tm8 uses it: one line in its settings, one restart
#   ./deploy/utho/host-setup.sh <staging|prod> --status    # is it on, and who lives in it
#   ./deploy/utho/host-setup.sh <staging|prod> --undo      # take all of that back, whatever was done
#
# You type them on your own computer, in an updated checkout, as with deploy.sh. Each can be
# typed twice: what is done already is left alone. --on and --undo restart tm8. They say first
# who ends by that, and on prod they ask for a typed word.
#
# --on takes its line back by itself when tm8 does not come up with it. From the first change on
# the box goes to the end by itself, also when the connection does not last.
#
# The rule that all of this keeps, and what a host is, stand in host-box.sh.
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
case "$TARGET" in
  staging) PORT=8887 ;;
  prod)    PORT=17777 ;;
esac

remote_script() { ssh -o ConnectTimeout=15 "$SSH_HOST" bash -s -- "$@" <<<"$(host_ahead "$HERE"; cat)"; }

on_the_box() { # <install|look-on|on|look-undo|undo|status>
  remote_script "$1" "$TARGET" "$PORT" <<'REMOTE'
set -euo pipefail
DO="$1"; SLOT="$2"; PORT="$3"
DIR="/opt/tm8/$SLOT"; ENVFILE="/etc/tm8/$SLOT.env"; UNIT="tm8-$SLOT"
ME="./deploy/utho/host-setup.sh $SLOT"

# When the connection is gone nobody reads this any more, and the box goes on all the same.
say()  { printf '      %s\n' "$*" 2>/dev/null || true; }
rok()  { say $'\033[32m✓\033[0m '"$*"; }
rdie() { printf '\n\033[31mremote error:\033[0m %s\n' "$*" >&2 || true; exit 1; }

inhabited() { local n; for n in $(host_found); do host_empty "$(host_ask "$n")" || return 0; done; return 1; }

up() { # tm8 answers, and with the line in its settings it has found its host. A minute at most
  local i end=$((SECONDS + 60))
  for i in $(seq 1 60); do
    case "$(curl -s --max-time 3 "http://127.0.0.1:$PORT/health" 2>/dev/null || true)" in
      *'"db"'*ok*) if ! host_on || host_used; then return 0; fi ;;
    esac
    (( SECONDS < end )) || break   # a host that hangs takes 5 seconds for each question
    sleep 1
  done
  return 1
}

look_at_tm8() { echo "Why: ssh $SSH_HOST journalctl -u $UNIT -n 200 --no-pager"; }

# tm8 holds its agents itself again. They come back INTO the host whenever tm8 starts with it, so somebody
# can be in there at any time. So the host ends, is seen to be empty, and only then does tm8 start without it.
without_host() {
  local n
  systemctl stop "$UNIT" || rdie "systemctl stop failed. Nothing was changed. Type the same again."
  for n in $(host_found); do
    if host_end "$n"; then rok "host $SLOT-$n has ended, and nothing of it lives"; continue; fi
    [[ "$NUMBER" == none ]] || host_put "$NUMBER" || true
    systemctl start "$UNIT" || true
    up || rdie "something in host $SLOT-$n cannot be ended, so tm8 was started WITH that host again, and it does NOT answer.
      $(look_at_tm8)"
    rdie "something in host $SLOT-$n cannot be ended, so tm8 may not start without that host: what lives there would be
      there twice. tm8 runs WITH it again, as before. $(come_back "$BACK")
      Type the same again later. If it says this again, the machine needs a restart."
  done
  sed -i '/^TM8_SESSION_HOSTS=/d' "$ENVFILE"
  systemctl start "$UNIT" || rdie "systemctl start failed: tm8 is DOWN. $(look_at_tm8)"
  up || rdie "tm8 was started without the host, and does not answer. $(look_at_tm8)"
}

look() { # <on|undo>: before anything changes. Ends with 3 when there is nothing to do
  if [[ "$1" == on ]]; then
    if host_used; then rok "it is on already: tm8 uses host $SLOT-$NUMBER. Nothing was changed."; return 3; fi
    say "This restarts tm8. From then on its agents live in host $SLOT-$NUMBER."
    inside_ends "$BACK"
  elif [[ -z "$(host_found)" && ! -e "$HOSTS" ]] && ! host_on; then
    rok "there is nothing to take back."; return 3
  elif restarts; then
    say "This restarts tm8, and takes the session host away. From then on tm8 holds its agents itself."
    NUMBER=none SPEAKS=none host_plan "$BACK" || true
  else
    say "This takes the session host away. tm8 does not use it: it is not restarted, and nobody ends."
  fi
}

restarts() { inhabited || { host_on && [[ "$NUMBER" != none ]]; }; }   # does --undo need to?

install() {
  host_put "$NUMBER" && host_answers "$NUMBER" || rdie "the host is not there. tm8 was not touched, and nobody ended.
          take it back:  $ME --undo"
  rok "host $SLOT-$NUMBER is there and answers"
}

switch_on() {
  install
  trap '' HUP INT TERM PIPE
  host_on || sed -i "\$a TM8_SESSION_HOSTS=/run/tm8-host/$SLOT-*.sock" "$ENVFILE"
  systemctl restart "$UNIT" || true
  if up; then
    rok "tm8 is up, and its agents live in host $SLOT-$NUMBER from now on"
    say "$(come_back "$BACK")"
    say "check:      $ME --status     in some minutes: how many are back"
    say "            ./deploy/utho/deploy.sh $SLOT $(git -c safe.directory="$DIR" -C "$DIR" rev-parse --short=12 HEAD 2>/dev/null)     then the same version once more: nobody ends"
    say "take back:  $ME --undo"
    return
  fi
  say "! tm8 did not come up with the host within a minute, so the line is taken back"
  without_host
  rdie "it is not on. tm8 runs as before, without the host. $(come_back "$BACK")
      $(look_at_tm8)"
}

undo() {
  trap '' HUP INT TERM PIPE
  if restarts; then
    without_host
    rok "tm8 is up, and holds its agents itself"
    say "$(come_back "$BACK")"
  else
    local n; for n in $(host_found); do host_end "$n" || rdie "host $SLOT-$n cannot be ended. Type the same again."; done
    sed -i '/^TM8_SESSION_HOSTS=/d' "$ENVFILE"
  fi
  # What a try that failed has left behind. The folder stays while the other slot has a host in it.
  rm -rf "$HOSTS/$SLOT"-* "$HOSTS/.new-$SLOT" "/etc/systemd/system/tm8-host@$SLOT"-*.{service,socket}
  systemctl daemon-reload; rmdir "$HOSTS" 2>/dev/null || true
  rok "nothing of the session host is left"
}

main() {
  [[ $(id -u) -eq 0 ]] || rdie "must run as root on the box."
  host_facts "$(cat "$DIR/packages/host/package.json" 2>/dev/null || true)" || rdie "no numbers in $DIR/packages/host/package.json"
  if [[ "$DO" == status ]]; then
    say "tm8      $(systemctl is-active "$UNIT" || true)"
    host_status
    return
  fi

  exec 9>>"/run/tm8-deploy-$SLOT.lock"
  flock -n 9 || rdie "a deploy is still going on here, or the nightly copy of the database (some minutes).
      Nothing was changed. Type the same again when it is over. How a deploy goes:
          ./deploy/utho/deploy.sh $SLOT --status"
  echo "$$" >"/run/tm8-deploy-$SLOT.lock"
  [[ ! -s "/var/backups/tm8/RAN_BEFORE_$SLOT" ]] || rdie "the last deploy did not get through, so a restart would not start what runs now.
      Nothing was changed. First type:
          ./deploy/utho/deploy.sh $SLOT --status"
  [[ "$DO" == *undo || "$NUMBER" != none ]] || rdie "the tm8 that runs here does not use session hosts yet. Nothing was changed.
      First deploy one that does:
          ./deploy/utho/deploy.sh $SLOT main"
  BACK=no; [[ ! -e "$DIR/db/migrations/480_sessions_come_back.sql" ]] || BACK=yes

  case "$DO" in
    install) install
             host_used && say "tm8 uses it." || say "tm8 does not use it yet, and goes on as before."
             say "check:      $ME --status"
             host_used || say "next:       $ME --on"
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
if [[ "$WORD" == on || "$WORD" == undo ]]; then
  on_the_box "look-$WORD" || { [[ $? != 3 ]] || exit 0; exit 1; }
  if [[ "$TARGET" == prod && "$ASSUME_YES" == 0 ]]; then
    printf '\n      type %s%s %s%s to proceed: ' "$BOLD" "$WORD" "$TARGET" "$OFF"
    read -r reply || true
    [[ "$reply" == "$WORD $TARGET" ]] || die "aborted. Nothing was changed."
  fi
fi
on_the_box "$WORD" || {
  [[ $? != 1 ]] || exit 1
  die "the connection to $SSH_HOST ended. The box finishes it by itself, or has not begun. To see which, type:
          $0 $TARGET --status"
}
