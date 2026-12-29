#!/usr/bin/env bash
# =============================================================================
# tm8 UTHO deploy — build and deploy a pushed git ref to the Utho box.
#
#   ./deploy/utho/deploy.sh staging <ref> [--from-scratch]
#   ./deploy/utho/deploy.sh prod    <ref> [--no-backup]
#   ./deploy/utho/deploy.sh <staging|prod> --status
#   ./deploy/utho/deploy.sh <staging|prod> <ref> --plan     # show, change nothing
#
#   <ref> is a BRANCH, TAG or SHA THAT ALREADY EXISTS ON origin. This script never
#   pushes and never rsyncs your working tree: the box fetches from GitHub, so what
#   runs there is always a commit you can name. Uncommitted local edits are, by
#   design, invisible to it.
#
# TOPOLOGY (verified on the box 2026-08-05, not assumed)
#
#              | STAGING                        | PROD
#   -----------|--------------------------------|------------------------------
#   checkout   | /opt/tm8/staging  detached HEAD| /opt/tm8/prod  detached HEAD
#   server     | 127.0.0.1:8887                 | 127.0.0.1:17777
#   nginx      | :8888                          | :7777
#   UI         | vite DEV on 18888 — NO BUILD   | built dist — SEPARATE vite build
#   database   | tm8_staging @ 5443             | tm8_prod @ 5442
#   units      | tm8-staging, tm8-staging-ui    | tm8-prod
#
#   There is a THIRD unit on the box, tm8-private.service. It is not a deploy
#   target and nothing here touches it.
#
# THE FIVE THINGS THAT MAKE THE OBVIOUS RECIPE WRONG
#
#  1. STAGING HAS NO UI BUILD; PROD'S IS SEPARATE. `bun run build` is `tsc -b`
#     only. Prod serves TM8_UI_DIR=packages/tm8-ui/dist, so prod needs a second,
#     explicit `vite build` — skip it and you ship a stale UI against a new server
#     with no error anywhere. Staging runs vite DEV against source, so the
#     checkout alone updates its UI and a build there is wasted work.
#
#  2. ROOT FETCHES, tm8 BUILDS. The tm8 user has no ~/.ssh and cannot reach
#     GitHub ("Host key verification failed"). Root can. But root building leaves
#     root-owned files the services cannot read, so the build is handed to tm8 and
#     the tree is chowned between the two.
#
#  3. /etc/tm8/*.env IS 0600 root:root — tm8 CANNOT READ IT. The recipe that says
#     `runuser -u tm8 -- ... . /etc/tm8/prod.env` fails with "Permission denied"
#     (confirmed 2026-08-05). Env is resolved as ROOT and the values needed are
#     passed explicitly.
#
#  4. THE SERVICE URL CANNOT MIGRATE. staging.env's TM8_DATABASE_URL is a tm8_app
#     URL, which gets "permission denied for schema public" creating
#     applied_migrations. Migrations therefore run under an explicit SUPERUSER URL
#     derived from the env's host/port/database, never the env's own URL.
#
#  5. NEVER SIGNAL THE SERVICE. A clean Node shutdown exits 0, so with
#     Restart=on-failure systemd leaves the unit INACTIVE — a `kill -TERM` "restart"
#     silently leaves prod DOWN. Only systemctl stop/start/restart appear here.
#
# The migration delta is printed IN FULL and prod requires typed confirmation
# before anything is stopped. That gate is not optional: a migration that reached
# prod unread once killed every messages.post on the box.
#
# The delta is for the PERSON. What is really pending, the box asks its database: the
# checkout cannot tell, because a run that failed may already have moved it.
#
# AGENTS. Where tm8 uses session hosts (docs/ops/SESSION-HOST.md) they live in a service of
# their own, and a deploy ends none of them: it starts a new host beside the old one, and
# switches an old one off when nobody is in it. Only a tm8 that cannot look into a host, as
# when you go back far enough, ends the host first. The plan says so, with the number of
# agents, before you confirm. The rule and its reason are in host-box.sh.
# =============================================================================
set -euo pipefail

SSH_HOST="${TM8_UTHO_SSH:-utho}"
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/host-box.sh"

BOLD=$'\033[1m'; DIM=$'\033[2m'; RED=$'\033[31m'; GRN=$'\033[32m'; YEL=$'\033[33m'; OFF=$'\033[0m'
step_n=0
step() { step_n=$((step_n+1)); printf '\n%s[%d] %s%s\n' "$BOLD" "$step_n" "$*" "$OFF"; }
info() { printf '      %s\n' "$*"; }
dim()  { printf '      %s%s%s\n' "$DIM" "$*" "$OFF"; }
ok()   { printf '      %s✓%s %s\n' "$GRN" "$OFF" "$*"; }
warn() { printf '      %s!%s %s\n' "$YEL" "$OFF" "$*"; }
die()  { printf '\n%serror:%s %s\n' "$RED" "$OFF" "$*" >&2; exit 1; }

usage() { sed -n '2,12p' "$0"; exit "${1:-0}"; }

# --- arguments ---------------------------------------------------------------
TARGET=""; REF=""; MODE=deploy; FROM_SCRATCH=0; DO_BACKUP=1; ASSUME_YES=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    staging|prod)   [[ -z "$TARGET" ]] || die "two targets given: $TARGET and $1"; TARGET="$1" ;;
    --status)       MODE=status ;;
    --plan)         MODE=plan ;;
    --from-scratch) FROM_SCRATCH=1 ;;
    --no-backup)    DO_BACKUP=0 ;;
    --yes|-y)       ASSUME_YES=1 ;;
    -h|--help)      usage 0 ;;
    -*)             die "unknown flag $1 (try --help)" ;;
    *)              [[ -z "$REF" ]] || die "two refs given: $REF and $1"; REF="$1" ;;
  esac
  shift
done
[[ -n "$TARGET" ]] || usage 2
cd "$HERE/../.."   # git is asked about this checkout, from wherever this is typed

case "$TARGET" in
  # UNITS is COMMA-joined, never space-joined: it crosses ssh as one argument.
  staging) DIR=/opt/tm8/staging; PORT=8887; ENVFILE=/etc/tm8/staging.env
           UNITS="tm8-staging,tm8-staging-ui"; BUILD_UI=0 ;;
  prod)    DIR=/opt/tm8/prod;    PORT=17777; ENVFILE=/etc/tm8/prod.env
           UNITS="tm8-prod";     BUILD_UI=1 ;;
esac

if [[ "$FROM_SCRATCH" == 1 && "$TARGET" == prod ]]; then
  die "--from-scratch is staging-only. Branch builds land in the staging slot (ruled
      2026-08-05); a from-scratch wipe of prod's checkout is not a deploy, it is an
      outage. Deploy the ref to staging first, then promote it to prod."
fi

remote() { ssh -o ConnectTimeout=15 "$SSH_HOST" "$@"; }
# Remote logic is piped to `bash -s`, never interpolated into an ssh command line.
# Quoting a script through an ssh argument mangles it silently — backticks and
# $(...) get eaten by the local shell first, and the corruption shows up as a
# nonsense remote error a long way from its cause.
#
# Every argument must be a SINGLE SHELL WORD. `ssh host bash -s -- a b "c d"` does
# NOT preserve quoting: ssh joins the arguments into one command string and the
# remote shell re-parses it, so "c d" arrives as two positional parameters and
# every argument after it shifts down by one. That silently turned $ENVFILE into a
# unit name here. Multi-word values are passed comma-joined and split remotely;
# multi-line values (the migration diff) are not passed as arguments at all.
AT=""   # the commit that the files for systemd come from (`unit_files`)
remote_script() { ssh -o ConnectTimeout=15 "$SSH_HOST" bash -s -- "$@" <<<"$(host_ahead "$HERE" $AT; cat)"; }
# The deploy on the box ends with 0 or 1. Anything else is ssh: 255 for Ctrl-C and the network.
connection_ended() {
  [[ "$1" != 1 ]] || exit 1
  die "the connection to $SSH_HOST ended. A deploy that had not stopped tm8 yet gives up and leaves it as it
      is; from the stop on, the box finishes it by itself. To see how it went, type:
          $0 $TARGET --status"
}

# =============================================================================
# status
# =============================================================================
if [[ "$MODE" == status ]]; then
  printf '\n%stm8 %s on %s%s\n' "$BOLD" "$TARGET" "$SSH_HOST" "$OFF"
  remote_script "$DIR" "$PORT" "$UNITS" "$ENVFILE" <<'REMOTE'
set -u
DIR="$1"; PORT="$2"; UNITS="$(echo "$3" | tr ',' ' ')"; ENVFILE="$4"; SLOT="${DIR##*/}"
sha="$(git -c safe.directory="$DIR" -C "$DIR" rev-parse --short HEAD 2>/dev/null || echo '?')"
desc="$(git -c safe.directory="$DIR" -C "$DIR" log -1 --format='%s' 2>/dev/null || true)"
echo "      checkout $DIR @ $sha"
echo "      subject  $desc"
down=0
for u in $UNITS; do
  s="$(systemctl is-active "$u" 2>/dev/null)" || down=1
  printf '      %-18s %s\n' "$u" "${s:-inactive}"
done
host_status
# Health on the SERVER port directly. nginx :8888 redirects http→https and the
# server enforces a host allowlist, so a curl through the proxy returns 301 or
# "is not this node" and neither means the deploy is broken.
echo "      health   $(curl -s --max-time 5 "http://127.0.0.1:$PORT/health" || echo UNREACHABLE)"
# How the last deploy ended, for whoever was cut off before reading it: see "however this ends".
RUN="/run/tm8-deploy-$SLOT"; ran=""; [[ ! -s "/var/backups/tm8/RAN_BEFORE_$SLOT" ]] || ran="$(ran_last)"
busy=0; [[ ! -e "$RUN.lock" ]] || { flock -n "$RUN.lock" true; busy=$?; }   # 1: a deploy holds it
copy="$(cat /run/tm8-nightly-copy 2>/dev/null)"
if [[ "$busy" == 1 && -n "$copy" && "$copy" == "$(cat "$RUN.lock")" ]]; then
  busy=0; echo "      the nightly copy of the database is being made. A deploy does not wait for it: it goes first."
fi
if [[ "$busy" == 1 && "$(cat "$RUN.lock")" == host-setup.sh* ]]; then
  echo "      ! $(cat "$RUN.lock") is at work right now, and ends by itself. Look again in a minute."
elif [[ "$busy" == 1 ]]; then
  echo "      ! a deploy is going on right now. Look again in a minute."
  if [[ -e "$RUN.log" ]]; then cat "$RUN.log"   # it has stopped tm8 and finishes by itself: never end it here
  else echo "      It has not stopped tm8. If it hangs, end it on the box: kill $(cat "$RUN.lock")"; fi
elif [[ -n "$ran" ]]; then
  echo "      ! the last deploy did not get through. Before it, ${ran:0:12} ran."
  [[ ! -e "$RUN.log" ]] || cat "$RUN.log"   # it got as far as the stop, and this is how it went on
  # Its last lines name what to type. One that was killed on the box has not got that far.
  if [[ -e "$RUN.log" && "$(<"$RUN.log")" == *", type:"* ]]; then :
  elif [[ "$down" == 1 ]]; then
    printf '      To have it back, type:\n          ./deploy/utho/deploy.sh %s %s\n' "$SLOT" "${ran:0:12}"
  elif [[ -e "$RUN.log" ]]; then
    wanted="$(sed -n '1s/.* → //p' "$RUN.log")"   # its first line names the commit
    printf '      It was ended in the middle, and tm8 runs. To finish it, type:\n          ./deploy/utho/deploy.sh %s %s\n' "$SLOT" "${wanted:-${ran:0:12}}"
  else
    echo "      Do not restart it before a deploy got through: the files it starts from are the new ones already."
  fi
fi
REMOTE
  exit 0
fi

[[ -n "$REF" ]] || die "no ref given. Usage: $0 $TARGET <branch|tag|sha>"

# =============================================================================
# 1. the ref must already be on origin
# =============================================================================
step "resolve $REF on origin"
pushed() { [[ -n "$(git branch -r --contains "$1" 2>/dev/null)" ]]; }   # <commit>
SHA=""; cand=""
if [[ "$REF" =~ ^[0-9a-f]{7,40}$ ]]; then
  # A COMMIT, by its number or the beginning of it, as these scripts print it. Never a name: a branch or a tag
  # can be called like that too, and then `git rev-parse` takes the tag.
  commits() { local c; for c in $(git rev-parse --disambiguate="$REF"); do [[ "$(git cat-file -t "$c")" != commit ]] || echo "$c"; done; }
  cand="$(commits)"
  [[ -n "$cand" ]] && pushed "${cand%%$'\n'*}" || { git fetch -q origin 2>/dev/null || true; cand="$(commits)"; }
  [[ "$cand" != *$'\n'* ]] || die "more than one commit begins with $REF. Type more of it."
else
  # A NAME. ls-remote, not rev-parse: a local branch that was never pushed resolves fine
  # locally and then fails on the box, after it has already been stopped. And the whole
  # name: `git ls-remote origin main` also finds a branch x/main.
  refs="$(git ls-remote origin "refs/heads/$REF" "refs/tags/$REF" "refs/tags/$REF^{}" 2>/dev/null || true)"
  named() { awk -v name="$1" '$2 == name { print $1 }' <<<"$refs"; }
  branch="$(named "refs/heads/$REF")"; tag="$(named "refs/tags/$REF^{}")"   # what a tag with a message stands for
  [[ -n "$tag" ]] || tag="$(named "refs/tags/$REF")"
  [[ -z "$branch" || -z "$tag" ]] || die "$REF is a branch and a tag on origin. Name the commit: ${branch:0:12} is the branch, ${tag:0:12} the tag."
  SHA="$branch$tag"
  [[ -n "$SHA" ]] || cand="$(git rev-parse -q --verify "$REF^{commit}" 2>/dev/null || true)"   # HEAD, say
fi
if [[ -z "$SHA" ]]; then
  [[ -n "$cand" ]] || die "$REF does not exist on origin: it is no commit there, no branch and no tag."
  # Only an ancestor of something on origin, so we never deploy a local-only commit.
  pushed "$cand" || die "$REF exists locally (${cand:0:12}) but is on NO remote branch.
      This script deploys pushed refs only. Push it first:
          git push origin HEAD:refs/heads/<branch>"
  SHA="$cand"
fi
ok "$REF → $SHA"

# =============================================================================
# 2. plan: what changes, and above all WHICH MIGRATIONS
# =============================================================================
step "plan against the deployed checkout"
# What RAN last, by root's note (`ran_last`). And what is in the checkout, where no failed deploy has moved it.
CURRENT="$(remote_script "$DIR" <<'REMOTE'
set -u
SLOT="${1##*/}"; ran="$(ran_last)"
head="$(git -c safe.directory="$1" -C "$1" rev-parse HEAD 2>/dev/null || echo unknown)"
echo "${ran:-$head} $([[ -s "/var/backups/tm8/RAN_BEFORE_$SLOT" ]] || echo "$head")"
REMOTE
)"
read -r CURRENT CHECKOUT <<<"${CURRENT//$'\r'/}"
info "deployed: ${CURRENT:0:12}"
[[ -z "$CHECKOUT" || "$CHECKOUT" == "$CURRENT" || "$CHECKOUT" == unknown ]] || warn "the checkout on the box is at ${CHECKOUT:0:12}, and this script has not put that there.
        If tm8 has to go back, it goes back to ${CURRENT:0:12}."
info "target:   ${SHA:0:12}"

if [[ "$CURRENT" == "$SHA" ]]; then
  warn "this commit is what ran last ALREADY — a deploy would rebuild it and restart"
fi

# The delta is computed LOCALLY, so it works even when the box has not fetched the
# target yet. It needs both commits present locally.
git cat-file -e "$SHA^{commit}" 2>/dev/null || { info "fetching $SHA locally"; git fetch -q origin "$REF" 2>/dev/null || true; }
MIGRATION_DELTA=""
if [[ "$CURRENT" != unknown ]] && git cat-file -e "$CURRENT^{commit}" 2>/dev/null && git cat-file -e "$SHA^{commit}" 2>/dev/null; then
  MIGRATION_DELTA="$(git diff --name-status "$CURRENT" "$SHA" -- db/migrations/ || true)"
  commits="$(git rev-list --count "$CURRENT..$SHA" 2>/dev/null || echo '?')"
  info "commits to apply: $commits"
else
  warn "cannot compute the delta locally (a commit is missing) — treating migrations as UNKNOWN"
  MIGRATION_DELTA="UNKNOWN"
fi

printf '\n      %smigrations in this deploy%s\n' "$BOLD" "$OFF"
if [[ -z "$MIGRATION_DELTA" ]]; then
  ok "none — no file under db/migrations/ changed since the commit that ran last."
  info "The box still asks its database, and backs up and migrates if anything is pending there."
elif [[ "$MIGRATION_DELTA" == UNKNOWN ]]; then
  warn "UNKNOWN — cannot enumerate. Treat as risky."
else
  printf '%s\n' "$MIGRATION_DELTA" | sed 's/^/      /'
  printf '\n      %sfull text of the migrations above%s\n' "$BOLD" "$OFF"
  # Printed in full ON PURPOSE. "I read the filenames" is how a migration that
  # broke every message send on this box got deployed.
  git diff "$CURRENT" "$SHA" -- db/migrations/ | sed 's/^/      /'
fi

# Which hosts the new tm8 can look into is read out of its commit. Who lives in them, the box knows.
printf '\n      %sagents in this deploy%s\n' "$BOLD" "$OFF"
ENDS=no
if git cat-file -e "$SHA^{commit}" 2>/dev/null; then
  host_facts_of "$SHA" git \
    || die "cannot read the numbers in packages/host/package.json of $REF, so nobody can say which agents it ends."
  BACK=no; ! git cat-file -e "$SHA:db/migrations/480_sessions_come_back.sql" 2>/dev/null || BACK=yes
  AT="$(unit_files "$SHA")"
  [[ "$NUMBER" == none || -z "$AT" || "$AT" == "$SHA" ]] || warn "$REF is not in main. A new host gets its files for systemd, which root installs, from main."
  remote_script "$DIR" "$ENVFILE" "$NUMBER" "$SPEAKS" "$BACK" <<'REMOTE' || { [[ $? == 3 ]] || die "$SSH_HOST did not say who lives where."; ENDS=yes; }
SLOT="${1##*/}"; ENVFILE="$2"; NUMBER="$3"; SPEAKS="$4"
host_plan "$5"
REMOTE
else
  warn "UNKNOWN — the commit is not here. If it has to end somebody in a session host, the box refuses."
fi

if [[ "$MODE" == plan ]]; then
  printf '\n      %s--plan: nothing was changed.%s\n' "$DIM" "$OFF"
  exit 0
fi

# =============================================================================
# 3. the gate
# =============================================================================
if [[ "$TARGET" == prod && "$ASSUME_YES" == 0 ]]; then
  step "confirm"
  info "This will STOP tm8-prod, apply the migrations printed above to tm8_prod (and any a"
  info "failed run left pending), and restart on the new build. Read them before answering."
  [[ "$ENDS" == no ]] || info "It also ENDS who lives in the session host named above."
  printf '\n      type %sdeploy prod%s to proceed: ' "$BOLD" "$OFF"
  read -r reply
  [[ "$reply" == "deploy prod" ]] || die "aborted — nothing was changed."
  ok "confirmed"
fi

# =============================================================================
# 4. do it, on the box
# =============================================================================
step "deploy $TARGET → ${SHA:0:12}"
remote_script "$DIR" "$SHA" "$PORT" "$ENVFILE" "$UNITS" "$BUILD_UI" "$DO_BACKUP" "$FROM_SCRATCH" "$ENDS" \
  <<'REMOTE' || connection_ended "$?"
set -euo pipefail
DIR="$1"; SHA="$2"; PORT="$3"; ENVFILE="$4"; UNITS="$(echo "$5" | tr ',' ' ')"; BUILD_UI="$6"
DO_BACKUP="$7"; FROM_SCRATCH="$8"; ENDS="$9"; SLOT="${DIR##*/}"

rok()  { printf '      \033[32m✓\033[0m %s\n' "$*"; }
rdie() { printf '\n\033[31mremote error:\033[0m %s\n' "$*" >&2; exit 1; }

[[ $(id -u) -eq 0 ]] || rdie "must run as root on the box (root fetches; tm8 builds)."

# ONE AT A TIME. When ssh ended, the box may still be finishing that deploy, and the dump of
# a second one would hold the very locks the first one's migrations wait for.
# The lock is this shell's alone (9>&- on every step that could leave a process behind).
RUN="/run/tm8-deploy-${DIR##*/}"
( umask 077; : >>"$RUN.lock" ); chmod 600 "$RUN.lock"   # root's alone: whoever can read it can hold it
exec 9>>"$RUN.lock"
if ! flock -n 9; then
  # The nightly copy of the database (nightly-backup.sh) gives way. This may be the deploy that brings tm8 back.
  copy="$(cat /run/tm8-nightly-copy 2>/dev/null || true)"
  if [[ -n "$copy" && "$copy" == "$(cat "$RUN.lock")" ]]; then
    say "the nightly copy of the database is being made: ending it, this goes first"
    kill "$copy" 2>/dev/null || true; flock -w 60 9 || copy=""
  else copy=""; fi
  [[ -n "$copy" ]] || rdie "a deploy is still going on here. To see how it goes, and how to end one that hangs, type:
          ./deploy/utho/deploy.sh ${DIR##*/} --status"
fi
echo "$$" >"$RUN.lock"

# --- however this ends -------------------------------------------------------
# A person reads whether tm8 is up and, if it is not, the ONE thing to type: the commit
# that ran before (`ran_last`). A deploy that fails has moved the checkout: the note RAN_BEFORE
# says so, and goes when a deploy got through. Then DEPLOYED has the new commit.
NOTE="/var/backups/tm8/RAN_BEFORE_$SLOT"; DEPLOYED="/etc/tm8/$SLOT.deployed"; LOG="$RUN.log"
rm -f "$LOG"   # from here on a log means that this deploy got as far as the stop
RAN="$(git -c safe.directory="$DIR" -C "$DIR" rev-parse HEAD)" || rdie "$DIR is not a checkout"
noted="$(ran_last)"; RAN="${noted:-$RAN}"   # what lies there counts only where nothing is noted
ASIDE=""; STOPPING=0; THROUGH=0
# For the session hosts: the one this run has added, those it has ended, the commit that tm8 was
# started on, why that is not the one asked for (WANTED), and what to type where it is not the usual way back.
ADDED=""; ENDED=""; RUNS=""; INSTEAD=""; WANTED="$SHA"; NEXT=""; WHY_NEXT=""
brings_back() { # <commit>: can its tm8 bring sessions back (480)
  if git -c safe.directory="$DIR" -C "$DIR" cat-file -e "$1:db/migrations/480_sessions_come_back.sql" 2>/dev/null; then echo yes; else echo no; fi
}
at_exit() {
  local rc=$? u s units="" up=1
  rm -rf "$ASIDE" "$DEPLOYED.new"
  [[ $STOPPING == 1 || -z "$ADDED" ]] || host_end "$ADDED" || true   # no tm8 has used it yet
  # Not by the exit status alone: it is 0 when this shell is killed, and when a step ate
  # the rest of the script, which comes in on stdin.
  if [[ $THROUGH == 0 ]]; then
    [[ $rc != 0 ]] || say "the script on the box did not reach its end"
    for u in $UNITS; do
      s="$(systemctl is-active "$u")" || up=0
      units+="${units:+, }$u is $s"
    done
    [[ $STOPPING == 1 ]] || units+=". This run has stopped nothing"
    if [[ $up == 1 ]]; then printf '\n      %s.\n' "$units"
    else printf '\n      \033[31mtm8 is DOWN.\033[0m %s.\n' "$units"; fi
    [[ $up == 0 || -z "$RUNS" ]] || say "What runs now is ${RUNS:0:12}."
    if [[ -n "$ENDED" ]]; then
      say "Missing: who lived in $ENDED."
      if [[ $up == 1 ]]; then say "$(come_back "$(brings_back "$RUNS")")"
      else say "$(come_back "$(brings_back "$RAN")") It has to be up within two hours for that."; fi
    fi
    if [[ -n "$NEXT" ]]; then
      say "$WHY_NEXT"
      say "    $NEXT"
    elif [[ $up == 0 || $STOPPING == 1 ]]; then
      say "To have back what ran before, type:"
      say "    ./deploy/utho/deploy.sh ${DIR##*/} ${RAN:0:12}"
      say "Then fix the cause and run this deploy again. It applies what is still pending."
    elif [[ -s "$NOTE" ]]; then
      say "Do not restart it before a deploy got through: the files it starts from are the new ones already."
    fi
  fi >&2
  [[ $STOPPING == 0 ]] || cat "$LOG" >&3
  [[ $THROUGH == 0 && -z "$NEXT" ]] || rm -f "$LOG"
  exit $((1 - THROUGH))
}
trap at_exit EXIT

# --- env, read as ROOT -------------------------------------------------------
# tm8 cannot read this file (0600 root:root), so the values must be lifted here.
[[ -r "$ENVFILE" ]] || rdie "$ENVFILE is unreadable even as root"
SERVICE_DB_URL="$(sed -n 's/^TM8_DATABASE_URL=//p' "$ENVFILE" | tail -1)"
PG_PORT="$(sed -n 's/^TM8_PG_PORT=//p' "$ENVFILE" | tail -1)"
DB_NAME="${SERVICE_DB_URL##*/}"; DB_NAME="${DB_NAME%%\?*}"
[[ -n "$DB_NAME" && -n "$PG_PORT" ]] || rdie "could not read the database name/port out of $ENVFILE"
# Superuser URL for migrations. The service's own URL may be a tm8_app one, which
# cannot create applied_migrations.
MIGRATE_URL="postgres://tm8@127.0.0.1:$PG_PORT/$DB_NAME"
say "database $DB_NAME @ $PG_PORT (migrating as superuser tm8, not the service role)"

# --- fetch, as root ----------------------------------------------------------
# 9>&-: git may leave a gc behind in the background, which must not keep the lock.
git -c safe.directory="$DIR" -C "$DIR" fetch --quiet origin 9>&- || rdie "git fetch failed as root"
git -c safe.directory="$DIR" -C "$DIR" cat-file -e "${SHA}^{commit}" 2>/dev/null \
  || rdie "$SHA is not on the box after fetch — is it pushed to origin?"
rok "fetched; $SHA present"

# --- what is pending, asked of the DATABASE ----------------------------------
# Never read off the checkout's commit. A run that failed after moving the checkout
# left it on the new commit, so the next run saw no change, took no dump, skipped the
# migrations, started the new server on the old database and said "deployed".
#
# It is asked with the new commit's db/, laid out aside: until the backup is on the
# disk the checkout does not move, so everything that stops here changes nothing.
#
# migrate.mjs refuses port 5442 (prod) unless told --i-mean-prod; this deploy
# migrates whichever database the env file names, so it says so only for 5442.
MIGRATE_FLAGS=""; [[ "$PG_PORT" == 5442 ]] && MIGRATE_FLAGS="--i-mean-prod"
migrate() { # <directory that holds db/> <status|up>
  runuser -u tm8 -- bash -lc "cd '$1' && TM8_DATABASE_URL='$MIGRATE_URL' node db/migrate.mjs $2 $MIGRATE_FLAGS" 9>&-
}
ASIDE="$(mktemp -d)"; chmod 755 "$ASIDE"   # tm8 reads it; at_exit removes it
git -c safe.directory="$DIR" -C "$DIR" archive "$SHA" db | tar -x -C "$ASIDE" || rdie "cannot read db/ out of $SHA"
DB_STATE="$(migrate "$ASIDE" status || true)"
case "$DB_STATE" in
  *" 0 pending, 0 drifted") HAS_MIGRATIONS=0 ;;
  *" pending, 0 drifted")   HAS_MIGRATIONS=1 ;;
  *) sed '/^  applied /d; s/^/      /' <<<"$DB_STATE"
     rdie "$DB_NAME cannot be migrated as it is — nothing was changed" ;;
esac
rok "$DB_NAME has ${DB_STATE##*$'\n'}"
sed -n 's/^  pending /        pending/p' <<<"$DB_STATE"

# --- the session hosts: which of them go -------------------------------------
# The rule is in host-box.sh. Agents come and go: whoever ends by this deploy, the plan has named,
# or it stops here. Asked once more before tm8 stops, because the build takes minutes.
who_goes() { # GOING: the hosts that this deploy ends or switches off
  local n said
  GOING=""; host_found
  for n in $FOUND; do
    said="$(host_ask "$n")"; host_fate "$n" "$said"
    [[ "$FATE" != stays ]] || continue
    [[ "$FATE" == off || "$ENDS" == yes ]] || host_empty "$said" || rdie "host $SLOT-$n has to end for this: $(host_who "$said"). The plan did not say so.
      Nobody has ended. Type it again, and read the plan:
          ./deploy/utho/deploy.sh $SLOT ${SHA:0:12}"
    GOING+="$n "
  done
}
host_facts_of "$SHA" git -c safe.directory="$DIR" -C "$DIR" || rdie "cannot read the numbers in packages/host/package.json of ${SHA:0:12}"
who_goes

# --- backup, before anything is changed --------------------------------------
# Only when migrations are actually pending: a dump of an unchanged schema is
# noise, and this box's dumps are large.
if [[ "$DO_BACKUP" == 1 && "$HAS_MIGRATIONS" == 1 ]]; then
  mkdir -p /var/backups/tm8
  # ROOM FIRST: the dump goes to the disk the live database writes to, and a full
  # disk stops that database. A dump is compressed and holds no indexes, so the size
  # of the database is room enough. Nothing here deletes an old dump to make some.
  size="$(psql -XAtc 'select pg_database_size(current_database())' "$MIGRATE_URL")" \
    || rdie "cannot read the size of $DB_NAME — nothing was changed"
  free="$(df -B1 --output=avail /var/backups/tm8 | tail -n 1)"
  (( size > 0 && free >= size )) || rdie "no room for the backup: $DB_NAME is $((size / 1048576)) MB, and /var/backups/tm8
      has $((free / 1048576)) MB free. Nothing was changed. Make room (old dumps there can move
      off the box), then run this deploy again."
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  dump="/var/backups/tm8/${DB_NAME}_before_${SHA:0:12}_${stamp}.dump"
  # The restrictive umask is SCOPED TO THIS SUBSHELL. Leaving the deploy shell at
  # umask 077 once produced root-owned 0600 source and dist files that the tm8
  # services could not read — a working build that would not boot.
  ( umask 077; pg_dump --format=custom --dbname="$MIGRATE_URL" --file="$dump" 9>&- ) \
    || { rm -f "$dump"; rdie "pg_dump failed — refusing to migrate without a backup"; }
  echo "$dump" > /var/backups/tm8/LAST_BACKUP
  rok "backup $dump ($(stat -c %s "$dump") bytes, mode $(stat -c %a "$dump"))"
elif [[ "$HAS_MIGRATIONS" == 1 ]]; then
  say "! --no-backup with pending migrations — you own that"
else
  say "no migrations pending; skipping the dump"
fi

# --- checkout and build ------------------------------------------------------
# A function, because it is needed a second time when what ran before has to start after all.
lay_out() { # <commit>: its files and its build, in the place tm8 starts from
  # Both checkouts are detached HEAD, so --detach is the move for either. It also
  # cannot fast-forward the wrong branch by accident.
  if [[ "$FROM_SCRATCH" == 1 ]]; then
    say "--from-scratch: discarding the checkout's build state"
    git -c safe.directory="$DIR" -C "$DIR" checkout --detach --force "$1" >/dev/null 2>&1 \
      || rdie "checkout --detach failed"
    # -x removes ignored files (dist, node_modules); -e keeps nothing back. This is
    # why --from-scratch is refused for prod.
    git -c safe.directory="$DIR" -C "$DIR" clean -xdff >/dev/null || rdie "git clean failed"
    rok "checkout wiped clean and detached at $1"
  else
    git -c safe.directory="$DIR" -C "$DIR" checkout --detach --force "$1" >/dev/null 2>&1 \
      || rdie "checkout --detach failed"
    rok "detached at $1"
  fi

  # Root just wrote into the tree; hand it back before tm8 tries to build.
  chown -R tm8:tm8 "$DIR"

  # AS tm8. umask 022 explicitly: the services must be able to read what we produce.
  say "building as tm8 (bun install --frozen-lockfile, tsc -b)"
  runuser -u tm8 -- bash -lc "cd '$DIR' && umask 022 && bun install --frozen-lockfile >/dev/null && bun run build" 9>&- \
    || rdie "build failed"
  rok "server + CLI built"

  # Search's local model program (services/embed): a standalone npm package the
  # bun install above does not fill. Installed, with its two models (about 60 MB
  # from huggingface.co, checked against models.json), only when the env file
  # asks for it: TM8_SEARCH_MODELS=on. Without it search answers with keywords
  # alone, so nothing here stops a deploy.
  # --ignore-scripts: ONNX Runtime's install script only fetches GPU libraries.
  if grep -qiE "^TM8_SEARCH_MODELS=[\"']?(1|true|yes|on)[\"']?[[:space:]]*$" "$ENVFILE" \
     && [[ -f "$DIR/services/embed/package-lock.json" ]] && ! grep -q '^TM8_EMBED_BIN=' "$ENVFILE"; then
    if runuser -u tm8 -- bash -lc "cd '$DIR/services/embed' && umask 022 && npm ci --omit=dev --ignore-scripts --no-audit --no-fund >/dev/null" 9>&-; then
      rok "search model program dependencies installed"
      SEARCH_MODELS="$(sed -n 's/^TM8_SEARCH_MODELS_DIR=//p' "$ENVFILE" | tail -1)"
      if [[ -z "$SEARCH_MODELS" ]]; then
        SEARCH_DATA="$(sed -n 's/^TM8_DATA_DIR=//p' "$ENVFILE" | tail -1)"
        [[ -n "$SEARCH_DATA" ]] && SEARCH_MODELS="$SEARCH_DATA/models"
      fi
      if [[ -z "$SEARCH_MODELS" ]]; then
        say "! no TM8_DATA_DIR in $ENVFILE — search models not fetched; search answers with keywords alone"
      elif runuser -u tm8 -- bash -lc "cd '$DIR' && umask 022 && node services/embed/bin/tm8-embed pull --models '$SEARCH_MODELS' >/dev/null 2>&1" 9>&-; then
        rok "search models present and verified ($SEARCH_MODELS)"
      else
        say "! search models were not downloaded — search answers with keywords alone until, as tm8:"
        say "  node $DIR/services/embed/bin/tm8-embed pull --models $SEARCH_MODELS"
      fi
    else
      say "! npm ci failed in services/embed — search will answer with keywords alone"
    fi
  fi

  if [[ "$BUILD_UI" == 1 ]]; then
    # Prod only. `bun run build` above is tsc -b and does NOT touch the UI; prod
    # serves packages/tm8-ui/dist, so skipping this ships a stale UI, silently.
    #
    # ONE BUNDLE SINCE 2026-09-15. packages/tm8-ui is the only UI package; the
    # alternate at /ui-2.0/ and the legacy oracle were both deleted.
    #
    # STALE SYMLINK FIRST. packages/tm8-ui/dist has been a symlink into the (now
    # deleted) alternate package on this box, while a root-owned env named the old
    # path. That makes a vite build write THROUGH it, outside the package. Remove
    # it before building; idempotent, and a no-op on a box that never had one.
    if [[ -L "$DIR/packages/tm8-ui/dist" ]]; then
      rm -f "$DIR/packages/tm8-ui/dist"
      rok "removed stale symlink $DIR/packages/tm8-ui/dist -> (gone)"
    fi

    say "building the UI bundle (separate vite build — prod serves dist)"
    runuser -u tm8 -- bash -lc "cd '$DIR/packages/tm8-ui' && umask 022 && bun run build >/dev/null" 9>&- \
      || rdie "vite build failed"
    [[ -f "$DIR/packages/tm8-ui/dist/index.html" ]] || rdie "vite build reported success but dist/index.html is missing"
    rok "UI bundle built"

    # /etc/tm8/prod.env is 0600 root:root, so the checkout update alone cannot move
    # these pointers — and a stale TM8_UI_DIR serves the WRONG UI, or since the
    # deletion NO UI, with every other check green. Fix them here, where we are
    # root anyway. Both edits are idempotent: no-ops once the env file is right.
    #
    # ANCHORED TO THE TM8_UI_DIR LINE (2026-09-07). It was not, and the unanchored
    # form rewrote TM8_UI_2_0_DIR as collateral while aiming at TM8_UI_DIR,
    # pointing it at a directory that did not exist; the mount then registered
    # nothing and /ui-2.0/ answered "no operation bound" on a box that rebuilt the
    # bundle every deploy. The seeder could not repair it either, because it
    # appended only when the key was ABSENT and the key was present-and-wrong. The
    # pair were a one-way ratchet into the broken state. Both of those blocks are
    # gone with the mount; the ANCHOR stays, because the hazard it fixes is the
    # unanchored sed, not the variable it damaged.
    #
    # THIS REPAIR IS NOW LOAD-BEARING, not defensive: a box whose TM8_UI_DIR still
    # names the deleted package has no bundle to fall back to, so the site serves
    # the API and nothing else.
    if grep -q "^TM8_UI_DIR=.*packages/tm8_ui_2.0/dist" "$ENVFILE"; then
      sed -i '/^TM8_UI_DIR=/ s|packages/tm8_ui_2.0/dist|packages/tm8-ui/dist|' "$ENVFILE"
      rok "TM8_UI_DIR moved to packages/tm8-ui/dist in $ENVFILE"
    fi
    # The second-mount pointers are dead: the server stopped reading them when the
    # alternate package was deleted. They are inert rather than harmful, but a
    # deployed env naming a package that no longer exists is exactly the kind of
    # thing the next reader spends an hour on. Strip them.
    if grep -qE '^TM8_UI_(1|2)_0_DIR=' "$ENVFILE"; then
      sed -i -E '/^TM8_UI_(1|2)_0_DIR=/d' "$ENVFILE"
      rok "removed the dead TM8_UI_1_0_DIR/TM8_UI_2_0_DIR pointers from $ENVFILE"
    fi
  else
    say "staging runs vite DEV against source — no UI build (the checkout already updated it)"
  fi
  [[ -f "$DIR/packages/server/dist/index.js" ]] || rdie "packages/server/dist/index.js missing after build"
}
# Both notes before anything moves: on a full disk a rename still works, and nothing else does.
mkdir -p /var/backups/tm8; echo "$SHA" > "$DEPLOYED.new"; echo "$RAN" > "$NOTE"
lay_out "$SHA"

# --- the session host that this tm8 brings along -----------------------------
# Beside the ones that run, and before the stop: a host that does not start must not cost a running tm8.
own_host() {
  host_facts_here || rdie "cannot read the numbers in $DIR/packages/host/package.json"
  host_on && [[ "$NUMBER" != none ]] || return 0
  host_found; [[ " $FOUND " == *" $NUMBER "* ]] || ADDED="$NUMBER"   # one that lives is not this run's, also when its socket is gone
  host_put "$NUMBER" || rdie "host $SLOT-$NUMBER could not be put there"
  if host_answers "$NUMBER"; then rok "host $SLOT-$NUMBER is there and answers"
  else [[ -z "$ADDED" ]] || rdie "without its host no agent could start"; fi
}
own_host
who_goes

# --- stop, migrate, start ----------------------------------------------------
# systemctl only. A clean node exit is status 0, so Restart=on-failure will NOT
# bring back something killed with a signal — that leaves the unit dead.
#
# FROM HERE ON NOTHING IS WRITTEN TO THE CONNECTION. When ssh ends (Ctrl-C, the network),
# the next printed line kills this script, and that left tm8 stopped with the migrations
# half done. It all goes to a file, which at_exit prints, and --status too if the deploy
# did not get through. On /run, because a full disk must not stop it here either.
say "now stopping, migrating, starting and checking $UNITS; this is printed when it is done"
trap '' HUP INT TERM   # a `kill` typed too late does not leave tm8 down either
exec 3>&1 >"$LOG" 2>&1; STOPPING=1
say "$(date -u +%FT%TZ) $DB_NAME → ${SHA:0:12}"
VERB=restart
if [[ "$HAS_MIGRATIONS" == 1 || -n "$GOING" ]]; then
  VERB=start
  say "stopping $UNITS (the old build must not run against a changing schema, or use a host that ends)"
  systemctl stop $UNITS || rdie "systemctl stop failed — nothing was migrated"
fi
if [[ "$HAS_MIGRATIONS" == 1 ]]; then
  say "migrating $DB_NAME"
  # Three tries: the likeliest failure is a lock in the way, and that is gone seconds later.
  for try in 1 2 3; do
    if migrate "$DIR" up; then break; fi
    [[ "$try" != 3 ]] || rdie "migration FAILED, three times. Each one is one transaction: the failed one left
      nothing behind, those before it stay. Do NOT restore the dump over $DB_NAME: that loses what
      was written since, and leaves a broken database. A dump goes into a new, empty database.
      The dump this run took: ${dump:-none (--no-backup)}"
    say "try $try of 3 failed; the next one is in 10 seconds"; sleep 10
  done
  rok "migrations applied"
fi
# Now that nothing else can fail before the start, the hosts end that this tm8 will not look into.
for n in $GOING; do
  said="$(host_ask "$n")"
  host_empty "$said" || ENDED+="${ENDED:+, }host $SLOT-$n ($(host_who "$said"))"
  host_fate "$n" "$said"
  if host_end "$n"; then rok "host $SLOT-$n has ended, and nothing of it lives"
  elif [[ "$FATE" == off ]]; then say "! host $SLOT-$n could not be switched off. Nobody lives in it, so this goes on"
  else
    INSTEAD="something in host $SLOT-$n cannot be ended, so ${SHA:0:12} may not start: what lives there would be there twice.
      If it says this again another time, the machine needs a restart."
    say "something in host $SLOT-$n cannot be ended, so what ran before starts again, ${RAN:0:12}. Building it takes some minutes"
    SHA="$RAN"; lay_out "$SHA"; own_host
    break
  fi
done
[[ "$VERB" == start ]] || say "no migrations — restarting in place"
systemctl "$VERB" $UNITS || rdie "systemctl $VERB failed"
RUNS="$SHA"

# --- verify ------------------------------------------------------------------
# On the SERVER port. Through nginx you get a 301 (http→https) or a host-allowlist
# refusal, and neither is evidence about the deploy.
# A minute: with session hosts tm8 looks for its agents first, and only then answers.
for ((i = 0; i < 60; i++)); do
  health="$(curl -s --max-time 3 "http://127.0.0.1:$PORT/health" 2>/dev/null || true)"
  [[ "$health" != *'"db":"ok"'* ]] || break   # "ok" alone also stands in the answer of a tm8 without its database
  sleep 1
done
case "$health" in
  *'"db":"ok"'*) rok "health on 127.0.0.1:$PORT — $health" ;;
  *) rdie "unhealthy after 60s: ${health:-no response}
      journalctl -u ${UNITS%% *} -n 50 --no-pager" ;;
esac
for u in $UNITS; do
  a="$(systemctl is-active "$u" || true)"
  [[ "$a" == active ]] || rdie "$u is $a after deploy"
done
rok "units active: $UNITS"
# Prove the checkout is what we asked for, rather than trusting the steps above.
got="$(git -c safe.directory="$DIR" -C "$DIR" rev-parse HEAD)"
[[ "$got" == "$SHA" ]] || rdie "checkout is $got, expected $SHA"
rok "checkout verified at ${SHA:0:12}"
# And the database: /health answers ok on a schema this build cannot work with.
DB_STATE="$(migrate "$DIR" status || true)"; DB_STATE="${DB_STATE##*$'\n'}"
[[ "$DB_STATE" == *" 0 pending, 0 drifted" ]] \
  || rdie "deploy FAILED — the new server runs on a database it does not fit.
      $DB_NAME: ${DB_STATE:-no answer}"
rok "database verified: $DB_STATE"
[[ -n "$INSTEAD" ]] || mv -f "$DEPLOYED.new" "$DEPLOYED"   # from now on this is the commit to go back to
rm -f "$NOTE"
if [[ -n "$INSTEAD" ]]; then
  WHY_NEXT="That is what ran before. To try this deploy again later, type:"; NEXT="./deploy/utho/deploy.sh $SLOT ${WANTED:0:12}"
  rdie "$INSTEAD"
fi

# Last of all: has tm8 found its host? tm8 itself is through, so the note above is gone, and
# host-setup.sh may be typed. What helps depends on who does not answer. A minute or two, because a
# busy machine answers late, and what is typed after a "no" ends agents.
if host_on && [[ "$NUMBER" != none ]]; then
  for ((i = 0; i < 12; i++)); do ! host_used || break; sleep 5; done
  if ! host_used; then
    if host_answers "$NUMBER" && [[ "$RAN" != "$SHA" ]]; then
      WHY_NEXT="To have back what ran before, type:"; NEXT="./deploy/utho/deploy.sh $SLOT ${RAN:0:12}"
    else
      WHY_NEXT="To let tm8 hold its agents itself again, without the host, type:"; NEXT="./deploy/utho/host-setup.sh $SLOT --undo"
    fi
    rdie "tm8 is up, but host $SLOT-$NUMBER does not take agents from it, so none can start"
  fi
  host_found; for n in $FOUND; do rok "host $SLOT-$n: $(host_who "$(host_ask "$n")")"; done
fi
THROUGH=1
REMOTE

printf '\n      %s%s deployed%s  ref %s → %s\n' "$GRN" "$TARGET" "$OFF" "$REF" "${SHA:0:12}"
case "$TARGET" in
  staging) dim "UI https://tm8-server.tail28ac62.ts.net:8888  ·  server 127.0.0.1:8887" ;;
  prod)    dim "UI https://tm8-server.tail28ac62.ts.net:7777  ·  server 127.0.0.1:17777" ;;
esac
dim "A /health pass is not proof the product works. Prove it with a real read or write:"
dim "  TM8_BASE_URL=http://127.0.0.1:$PORT tm8 space list   (on the box)"
