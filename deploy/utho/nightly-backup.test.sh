#!/usr/bin/env bash
# Sandbox test for deploy/utho/nightly-backup.sh: the REAL script, against a "box" that is a temp dir.
#   bash deploy/utho/nightly-backup.test.sh
# tools/ci/check.sh runs it (CI: test-small). BACKUP=<path> tests another copy (mutation proofs).
#
# IT CANNOT REACH A REAL DATABASE OR SERVICE. As in deploy.test.sh the script runs under `env -i`
# with ONE directory on its PATH, and every path of the box is moved into the sandbox. pg_dump and
# pg_restore are stubs: a "dump" is a text file that says from which night it is.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKUP="$(realpath "${BACKUP:-$HERE/nightly-backup.sh}")"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
BIN="$TMP/bin"; mkdir -p "$BIN"
for tool in basename bash cat chmod cmp date find flock head mkdir mv realpath rm sed setpriv sleep sort stat sync tail tr true wc; do
  ln -s "$(type -P "$tool")" "$BIN/$tool"
done
stub() { { echo '#!/usr/bin/env bash'; cat; } >"$BIN/$1"; chmod +x "$BIN/$1"; }   # <name>, body on stdin
stub nice <<<'shift 2; exec "$@"'
stub ionice <<<'shift 2; exec "$@"'
stub id <<<'cat "$BOX/uid"'
stub chown <<<':'
stub install <<<'while [[ $1 == -* ]]; do shift 2; done; cp "$1" "$2"; chmod 600 "$2"'
ln -s "$(type -P cp)" "$BIN/cp"
stub df <<<'echo Avail; echo "$(<"$BOX/free-mb")M"'
stub pg_dump <<'EOF'
echo "pg_dump $*" >>"$BOX/calls"
for a in "$@"; do [[ $a == --file=* ]] && file=${a#--file=}; done
echo "half of a copy" >"$file"
# Whoever asks during the dump finds the lock of deploy.sh taken.
flock -n "$BOX/run/tm8-deploy-prod.lock" true && echo "the deploy lock was free during the dump" >>"$BOX/calls"
[[ ! -e $BOX/dump-fails ]] || { echo "pg_dump: error: sandbox" >&2; exit 1; }
if [[ -e $BOX/dump-hangs ]]; then echo $$ >"$BOX/dump.pid"; sleep 30 & s=$!; trap 'kill $s; exit 143' TERM; wait $s; fi
[[ ! -e $BOX/disk-fills ]] || { echo 2000 >"$BOX/free-mb"; sleep 5 & s=$!; trap 'kill $s; exit 143' TERM; wait $s; }
echo "copy of night $(<"$BOX/night")" >"$file"; [[ ! -e $BOX/pad ]] || cat "$BOX/pad" >>"$file"
EOF
stub pg_restore <<'EOF'
echo "pg_restore $*" >>"$BOX/calls"
flock -n "$BOX/run/tm8-deploy-prod.lock" true || echo "the deploy lock was still held while reading back" >>"$BOX/calls"
[[ ! -e $BOX/unreadable ]] || { echo "pg_restore: error: could not read" >&2; exit 1; }
[[ $1 == --file=/dev/null && $(<"$2") == "copy of night"* ]]
EOF

PASS=0 FAILED=0
report() { if [[ $2 == 0 ]]; then PASS=$((PASS + 1)); echo "ok   $1"; else FAILED=$((FAILED + 1)); echo "FAIL $1"; echo "     | $3"; sed 's/^/     | /' "$BOX/out" 2>/dev/null | tail -8; fi; }
is() { [[ $2 == "$3" ]]; report "$1" $? "want [$2], got [$3]"; }
has() { grep -qF -- "$2" <<<"$3"; report "$1" $? "[$2] is not in [$3]"; }

box() { # a machine on which --install has run
  BOX="$(mktemp -d -p "$TMP")"; DIR="$BOX/data/backups/tm8-nightly"
  mkdir -p "$DIR" "$BOX"/{run,root,tm8data,etc/tm8,etc/cron.d,usr/local/sbin,var/log}
  echo 0 >"$BOX/uid"; echo 11000 >"$BOX/free-mb"; echo 1 >"$BOX/night"; : >"$BOX/calls"
  sed "s#/data/backups#$BOX&#g; s#/etc/#$BOX&#g; s#/run/tm8#$BOX&#g; s#/usr/local/sbin#$BOX&#g; s#KEYS=/root#KEYS=$BOX/root#; s#/var/log#$BOX&#g" \
    "$BACKUP" >"$BOX/usr/local/sbin/tm8-nightly-backup"
  chmod +x "$BOX/usr/local/sbin/tm8-nightly-backup"
}
run() { env -i PATH="$BIN" HOME="$TMP" BOX="$BOX" TM8_BACKUP_LOOK=0.1 TM8_BACKUP_WAIT=1 "$BOX/usr/local/sbin/tm8-nightly-backup" "$@" >"$BOX/out" 2>&1; CODE=$?; }
night() { echo "$1" >"$BOX/night"; sleep 1.1; run; }   # the name of a copy carries the second
held() { find "$DIR" -maxdepth 1 -type f -name 'tm8_prod-*' | sort | while read -r f; do sed 's/copy of night //' "$f"; done | tr '\n' ' '; }
rest() { find "$DIR" -maxdepth 1 -name '.part-*' | wc -l; }
STATUS() { cat "$DIR/STATUS" 2>/dev/null; }

box; run
is "a night makes one copy" "0 1 " "$CODE $(held)"
has "... STATUS says so" "OK " "$(STATUS)"
is "... only root reads the copy, anybody reads STATUS" "600 644" "$(stat -c %a "$DIR"/tm8_prod-*.dump) $(stat -c %a "$DIR/STATUS")"
is "... it was read back, and a deploy could not begin during the dump but could after it" "pg_dump pg_restore " "$(cut -d' ' -f1 "$BOX/calls" | tr '\n' ' ')"
night 2; night 3
is "the third night takes the oldest away" "2 3 " "$(held)"
touch "$DIR/mine.dump" "$BOX/dump-fails"; before="$(held)"; night 4
is "a dump that fails: this night has none, the others stay" "1 $before" "$CODE $(held)"
has "... STATUS says why, and which one is the last good" "FAILED" "$(STATUS)"
run --status; is "... --status shows it, and does not call it fine" "1 $(STATUS)" "$CODE $(<"$BOX/out")"
has "... by its name" "$(find "$DIR" -name 'tm8_prod-*' -printf '%f\n' | sort | tail -1)" "$(STATUS)"
is "... and no half copy stays" 0 "$(rest)"
rm "$BOX/dump-fails"; touch "$BOX/unreadable"; night 5
is "a copy that cannot be read back is none, and takes no old one away" "1 $before 0" "$CODE $(held) $(rest)"
rm "$BOX/unreadable"; night 6
is "the next night is good again, and a file that is not ours is still there" "0 3 6  yes" "$CODE $(held) $([[ -e $DIR/mine.dump ]] && echo yes)"

echo 2900 >"$BOX/free-mb"; : >"$BOX/calls"; night 7
is "no room: nothing is dumped" "1 " "$CODE $(<"$BOX/calls")"
has "... and STATUS has both numbers" "only 2900 MB are free" "$(STATUS)"
echo 11000 >"$BOX/free-mb"; touch "$BOX/disk-fills"; night 8
is "the disk fills up during the dump: it ends, and its half copy goes" "1 0" "$CODE $(rest)"
has "... and says so" "got too full" "$(STATUS)"
rm "$BOX/disk-fills"; echo 11000 >"$BOX/free-mb"

exec 7>>"$BOX/run/tm8-deploy-prod.lock"; flock 7; : >"$BOX/calls"; night 9
is "a deploy is going on: it waits, and then makes none" "1 " "$CODE $(<"$BOX/calls")"
has "... and says why" "a deploy held its lock" "$(STATUS)"
exec 7>&-

touch "$BOX/dump-hangs"; rm -f "$BOX/dump.pid"; before="$(held)"
env -i PATH="$BIN" HOME="$TMP" BOX="$BOX" TM8_BACKUP_LOOK=0.1 "$BOX/usr/local/sbin/tm8-nightly-backup" >"$BOX/out" 2>&1 & P=$!
for _ in $(seq 1 50); do [[ -e "$BOX/dump.pid" ]] && break; sleep 0.1; done
is "the lock names the process that deploy.sh --status tells to end" "$P" "$(<"$BOX/run/tm8-deploy-prod.lock")"
was="$(STATUS)"; run
is "a second one at the same time makes none and leaves STATUS alone" "1 $was" "$CODE $(STATUS)"
kill "$P"; wait "$P" 2>/dev/null; sleep 0.3
is "ended by hand: the dump ends too, no half copy, the others stay" "gone 0 $before" "$(kill -0 "$(<"$BOX/dump.pid")" 2>/dev/null && echo alive || echo gone) $(rest) $(held)"
has "... and STATUS says so" "ended by hand" "$(STATUS)"
is "... and a deploy can begin" 0 "$(flock -n "$BOX/run/tm8-deploy-prod.lock" true; echo $?)"
rm "$BOX/dump-hangs"

box; run --status
is "--status before the first one: says that there is none" "1" "$CODE"
has "... in words" "no copy was ever made" "$(<"$BOX/out")"

box; rm -rf "$DIR"; printf 'TM8_DATA_DIR=%s\n' "$BOX/tm8data" >"$BOX/etc/tm8/prod.env"; echo secret >"$BOX/tm8data/.git-credential.key"; run
is "without --install it makes nothing" "1 no" "$CODE $([[ -e $DIR ]] && echo yes || echo no)"
echo 1000 >"$BOX/uid"; run --install
is "--install is for root" "1 no" "$CODE $([[ -e $BOX/etc/cron.d/tm8-backup ]] && echo yes || echo no)"
echo 0 >"$BOX/uid"; run --install
is "--install puts it into cron and makes the first copy" "0 1 " "$CODE $(held)"
has "... every night, as root, by its own path" "15 22 * * * root $BOX/usr/local/sbin/tm8-nightly-backup" "$(<"$BOX/etc/cron.d/tm8-backup")"
is "... the key is kept apart, for root alone" "secret 600 700" "$(<"$BOX/root/tm8-keys/.git-credential.key") $(stat -c %a "$BOX/root/tm8-keys/.git-credential.key") $(stat -c %a "$BOX/root/tm8-keys")"
is "... and never beside the copies" 0 "$(grep -rl secret "$DIR" | wc -l)"
has "... a key that is not there is said aloud" "! .file-upload-grant.key was not found" "$(<"$BOX/out")"
cp "$BOX/usr/local/sbin/tm8-nightly-backup" "$BOX/elsewhere"; env -i PATH="$BIN" BOX="$BOX" "$BOX/elsewhere" --install >"$BOX/out" 2>&1
is "... and not from a place that others can write to" 1 $?

echo other >"$BOX/tm8data/.git-credential.key"; sleep 1.1; run --install
is "--install again, and the server has another key by now: the one that opens the old logins stays too" "other secret" \
  "$(<"$BOX/root/tm8-keys/.git-credential.key") $(cat "$BOX"/root/tm8-keys/.git-credential.key.until-*)"

# Root writes there, and agents are on the machine: whoever can swap a folder above the copies decides where to.
box; chmod 777 "$BOX/data/backups"; run
is "others can write to a folder above the copies: nothing is written" "1 " "$CODE $(ls -A "$DIR")"
has "... and it says what to type" "chown root $BOX/data/backups && chmod 1775 $BOX/data/backups" "$(<"$BOX/out")"
run --status; has "... --status does not vouch for what is there" "do not trust" "$(<"$BOX/out")"
chmod 1777 "$BOX/data/backups"; run
is "... with the sticky bit nobody else moves root's folder: it goes on" "0 1 " "$CODE $(held)"
box; rmdir "$DIR"; mkdir "$BOX/elsewhere"; ln -s "$BOX/elsewhere" "$DIR"; run
is "a link in the place of the folder: nothing goes through it" "1 " "$CODE $(ls -A "$BOX/elsewhere")"
box; run
is "only root can open the lock, so only root can hold it" 600 "$(stat -c %a "$BOX/run/tm8-deploy-prod.lock")"

head -c 4000 /dev/zero | tr '\0' x >"$BOX/pad"; night 2; night 3; rm "$BOX/pad"; night 4; night 5; night 6
is "the database is emptied: its small copies take no real one away" "2 3 4 5 6 " "$(held | tr -d x)"
has "... and STATUS says so" "LESS THAN HALF" "$(STATUS)"
touch -d '2 days ago' "$DIR/STATUS"; run --status
has "--status says that the last one is too old" "more than 26 hours old" "$(<"$BOX/out")"
box; run; sleep 1.1; echo 2 >"$BOX/night"
env -i PATH="$BIN" HOME="$TMP" BOX="$BOX" TM8_BACKUP_LOOK=0.1 "$BOX/usr/local/sbin/tm8-nightly-backup" >/dev/full 2>&1
is "the disk under the log is full: the copy counts all the same" "0 1 2  OK" "$? $(held) $(STATUS | cut -c1-2)"
touch "$BOX/dump-hangs"; sleep 1.1
env -i PATH="$BIN" HOME="$TMP" BOX="$BOX" TM8_BACKUP_LOOK=0.1 TM8_BACKUP_LIMIT=1 "$BOX/usr/local/sbin/tm8-nightly-backup" >"$BOX/out" 2>&1
is "a dump that hangs is ended" "1 1 2  0" "$? $(held) $(rest)"
has "... and STATUS says so" "was not done after 1 s" "$(STATUS)"
rm -f "$BOX/dump.pid"; env -i PATH="$BIN" HOME="$TMP" BOX="$BOX" TM8_BACKUP_LOOK=0.1 "$BOX/usr/local/sbin/tm8-nightly-backup" >"$BOX/out" 2>&1 & P=$!
for _ in $(seq 1 50); do [[ -e "$BOX/dump.pid" ]] && break; sleep 0.1; done
kill -9 "$P"; wait "$P" 2>/dev/null; sleep 0.5
is "killed outright: the dump does not stay behind and hold the tables" gone "$(kill -0 "$(<"$BOX/dump.pid")" 2>/dev/null && echo alive || echo gone)"

echo; echo "nightly-backup.test.sh: $PASS passed, $FAILED failed"
[[ $FAILED == 0 ]]
