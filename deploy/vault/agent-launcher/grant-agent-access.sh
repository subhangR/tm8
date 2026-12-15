#!/bin/sh
# Give the agent uid the directories a lane needs, and NOTHING else (review F03).
#
#   sh grant-agent-access.sh <agent-uid> <data-dir> <launch-project> [more projects...]
#
# Run as ROOT: the directories above the data dir (/home, /) are root-owned, so setfacl on them
# needs root even though the server owns everything below. Needs `setfacl` (Debian:
# apt-get install -y acl). Idempotent — run it again after adding a launch project.
#
# WHY ACLs AND NOT A SHARED GROUP. The relay's R4 refuses any group the server is also in, so a
# shared group is not available: it would hand agents a path back to the server's own files. ACLs
# grant one uid, by name, on one subtree. The DEFAULT ACL (-d) is what matters most — every worktree
# the server creates later inherits it, so no per-spawn host work is needed.
#
# WHAT IS DELIBERATELY NOT LISTED: the relay key files and directory; the Postgres cluster, its
# socket directory and <data>/binaries (the server's own Postgres build); <data>/bridges and
# <data>/journals; the server's own ~/.tm8 config; anything under /etc. Verify after running: the
# negative checks at the bottom of README.md must all fail with EACCES.
#
# NOT LEAST PRIVILEGE ACROSS MEMBERS, and said plainly: <data>/credentials holds every member's
# credential home, and one shared agent uid gets all of it. That is exactly today's reach — agents
# run as the server, which owns the whole tree — so this is not a widening, and the F03 boundary it
# has to buy is agent-versus-RELAY-key. Splitting it per session needs the per-session uid allocator
# (README.md, "What this does not do").
set -eu

if [ $# -lt 3 ]; then
  echo "usage: $0 <agent-uid> <data-dir> <launch-project> [more projects...]" >&2
  exit 64
fi

uid=$1
data=$2
shift 2

if ! command -v setfacl >/dev/null 2>&1; then
  echo "grant-agent-access: setfacl is not installed (apt-get install -y acl)" >&2
  exit 69
fi

# Traverse only (x, no read) down to the data dir: the agent must be able to walk through the
# server's home without being able to list it. Directories that already let everyone traverse
# (/home at 0755, /) are left untouched — no ACL where the mode already says yes.
dir=$data
while [ "$dir" != "/" ] && [ -n "$dir" ]; do
  mode=$(stat -c '%a' "$dir")
  case $mode in
    *1|*3|*5|*7) : ;;                       # o+x already: nothing to grant
    *) setfacl -m "u:$uid:x" "$dir" ;;
  esac
  dir=$(dirname "$dir")
done

# The directories a session's own process reads or writes: its worktree, its manifest, its
# credential home and transcripts, the clipboard, scratch, and the tool-run workspaces (tool runs go
# through the same PTY path, so they become the same uid). Read, write, and the default ACL so every
# directory created later inherits the grant.
for sub in worktrees worktrees-pool manifests clipboard scratch credentials tool-runs tool-workspaces; do
  path=$data/$sub
  # Do NOT create a missing one: this runs as root, so the directory would come out root-owned and
  # the server could not write it. The server creates them; grant again once it has.
  if [ ! -d "$path" ]; then
    echo "grant-agent-access: $path does not exist yet, skipped (re-run after the server creates it)" >&2
    continue
  fi
  setfacl -R -m "u:$uid:rwX" -m "d:u:$uid:rwX" "$path"
done

# Every launch project: a worktree's .git is a link into the project's object store, so a lane that
# cannot write there cannot commit. Needs the whole checkout, not just .git.
for project in "$@"; do
  setfacl -R -m "u:$uid:rwX" -m "d:u:$uid:rwX" "$project"
done

echo "granted uid $uid: $data/{worktrees,worktrees-pool,manifests,clipboard,scratch,credentials,tool-runs,tool-workspaces} and $*"
