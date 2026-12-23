#!/usr/bin/env bash
# =============================================================================
# A copy of tm8's live database every night, on the disk the database is not on.
#
#   tm8-nightly-backup --install   once, as root: puts it into cron and makes the first copy
#   tm8-nightly-backup             makes a copy (what cron runs)
#   tm8-nightly-backup --status    when was the last good one? Anybody may ask
#
# WHAT COUNTS AS A COPY. Only one that pg_restore has read from end to end. The newest KEEP
# good ones stay, and an old one goes only when a newer one is good.
#
# IT MAY NOT STOP tm8. tm8's files lie on the disk it writes to: with less than RESERVE_MB
# left there it ends itself, takes its half copy away and says so. And it holds the lock of
# deploy.sh while it dumps. A dump holds every table, so a deploy beside it would stop tm8 and
# then fail on its migrations; like this the deploy is refused before it changes anything.
#
# WHAT IS NOT IN IT, on purpose or for want of room:
#   - the key that opens stored logins. A copy with the key beside it opens every account
#     (docs/ops/OPERATOR-GUIDE.md section 7). --install puts the key where only root reads it.
#   - the uploaded files (blobs/ in tm8's data directory).
#   - another machine. A copy on the same one does not survive that one.
# =============================================================================
set -euo pipefail

URL="${TM8_BACKUP_URL:-postgres://tm8@127.0.0.1:5442/tm8_prod}"
DIR="${TM8_BACKUP_DIR:-/data/backups/tm8-nightly}"
KEEP="${TM8_BACKUP_KEEP:-2}"
RESERVE_MB="${TM8_BACKUP_RESERVE_MB:-3000}"
ENVFILE=/etc/tm8/prod.env
DEPLOY_LOCK=/run/tm8-deploy-prod.lock
SELF=/usr/local/sbin/tm8-nightly-backup
CRON=/etc/cron.d/tm8-backup
KEYS=/root/tm8-keys

say() { printf '%s  %s\n' "$(date -u +%FT%TZ)" "$*"; }
free_mb() { df --output=avail -BM "$DIR" | tail -1 | tr -dc 0-9; }
copies() { find "$DIR" -maxdepth 1 -name 'tm8_prod-*.dump' -printf '%f\n' | sort; }   # the name carries the time: oldest first
status() { printf '%s\n' "$*" >"$DIR/STATUS.new"; chmod 644 "$DIR/STATUS.new"; mv "$DIR/STATUS.new" "$DIR/STATUS"; }

show_status() {
  if [[ -r "$DIR/STATUS" ]]; then cat "$DIR/STATUS"; else echo "no copy was ever made in $DIR"; return 1; fi
}

make_copy() {
  local name size last
  PART=''; DUMP=''; BEGAN=0; WHY='it was ended'
  # Whatever ends it, the dump ends too, no half copy stays, and STATUS says that this night has none.
  trap 'code=$?; [[ -z $DUMP ]] || kill "$DUMP" 2>/dev/null || true; [[ -z $PART ]] || rm -f "$PART"; [[ $code == 0 ]] || ended_badly' EXIT
  trap 'WHY="it was ended by hand"; exit 143' HUP INT TERM
  ended_badly() {
    last="$(copies | tail -1)"
    status "FAILED $(date -u +%FT%TZ): $WHY. The last good copy is ${last:-none}."
    say "FAILED: $WHY" >&2
  }

  exec 8>>"$DIR/.lock"; chmod 600 "$DIR/.lock"
  flock -n 8 || { trap - EXIT; say "another copy is being made right now" >&2; exit 1; }
  rm -f "$DIR"/.part-*   # of a run that a power cut ended

  WHY="a deploy held its lock for half an hour"
  exec 9>>"$DEPLOY_LOCK"
  flock -w "${TM8_BACKUP_WAIT:-1800}" 9
  echo "$$" >"$DEPLOY_LOCK"   # deploy.sh --status names who to end

  WHY="only $(free_mb) MB are free in $DIR, and $RESERVE_MB MB must stay"
  (( $(free_mb) > RESERVE_MB ))

  name="tm8_prod-$(date -u +%Y%m%dT%H%M%SZ).dump"; PART="$DIR/.part-$name"; BEGAN=$SECONDS
  WHY='pg_dump failed'
  ( umask 077; exec nice -n 15 ionice -c 3 pg_dump --format=custom --compress=zstd:6 --lock-wait-timeout=60s \
      --dbname="$URL" --file="$PART" 8>&- 9>&- ) & DUMP=$!
  while kill -0 "$DUMP" 2>/dev/null; do
    if (( $(free_mb) < RESERVE_MB )); then
      WHY="the disk of $DIR got too full: less than $RESERVE_MB MB were left"; exit 1
    fi
    sleep "${TM8_BACKUP_LOOK:-2}"
  done
  wait "$DUMP"; DUMP=''
  flock -u 9   # the dump lets go of the tables: a deploy may go on

  WHY='the copy could not be read back'
  nice -n 15 ionice -c 3 pg_restore --file=/dev/null "$PART" 8>&-

  sync "$PART"; mv "$PART" "$DIR/$name"; PART=''
  size=$(( $(stat -c %s "$DIR/$name") / 1048576 ))
  copies | head -n "-$KEEP" | while read -r old; do rm -f "$DIR/$old"; say "took away $old"; done
  status "OK $(date -u +%FT%TZ): $name, $size MB, made and read back in $((SECONDS - BEGAN)) s. Copies here: $(copies | wc -l). Free on this disk: $(free_mb) MB."
  say "$(cat "$DIR/STATUS")"
}

install_it() {
  local data key
  [[ $(id -u) == 0 ]] || { echo "--install needs root" >&2; exit 1; }
  # Not from a pipe, and not from a place where somebody else could change it afterwards.
  [[ "$(realpath "$0")" == "$SELF" ]] || { echo "first put this file at $SELF" >&2; exit 1; }
  chown root:root "$SELF"; chmod 755 "$SELF"
  mkdir -p "$DIR"; chown root:root "$DIR"; chmod 755 "$DIR"

  # The keys apart from the copies: on the other disk, for root alone.
  data="$(sed -n 's/^TM8_DATA_DIR=//p' "$ENVFILE" 2>/dev/null | tail -1)"
  mkdir -p "$KEYS"; chmod 700 "$KEYS"
  for key in .git-credential.key .file-upload-grant.key; do
    if [[ -n "$data" && -f "$data/$key" ]]; then
      install -m 600 -o root -g root "$data/$key" "$KEYS/$key"; echo "kept $key in $KEYS"
    else
      echo "! $key was not found in '${data:-no TM8_DATA_DIR in $ENVFILE}': without it nobody's stored logins open after a restore"
    fi
  done

  printf '%s\n' "# Every night a copy of tm8's database. Made by $SELF --install; delete this file to end it." \
    "15 22 * * * root $SELF >>/var/log/tm8-nightly-backup.log 2>&1" >"$CRON"
  chmod 644 "$CRON"
  echo "every night at 22:15 UTC, into $DIR. The first copy is made now; this can take some minutes."
  make_copy
}

case "${1:-}" in
  '')        [[ -d "$DIR" ]] || { echo "$DIR does not exist: run --install once" >&2; exit 1; }; make_copy ;;
  --install) install_it ;;
  --status)  show_status ;;
  *)         sed -n '4,7p' "$0"; exit 2 ;;
esac
