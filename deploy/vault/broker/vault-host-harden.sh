#!/usr/bin/env bash
#
# Host preconditions for the vault relay's boot checks R2 to R6 (review F03;
# packages/server/src/vault/boundary.ts), as ONE idempotent script.
#
# WHY THIS EXISTS. With TM8_VAULT_AGENT_RUN_AS set, the tm8 server refuses to boot
# on any R1-R6 failure, and production requires that knob. deploy/vault/README.md
# says of a host shaped like this one: "On a host shaped like today's (the server
# in the docker group, /proc without hidepid, cores piped to a program), setting it
# stops boot." This script is what changes that shape.
#
# WHAT EACH CHECK WANTS, and what --apply does about it:
#
#   R2  the key paths are canonical, and no directory above them up to / is
#       group- or other-writable
#       -> creates /etc/tm8/vault at 0755 and the three halves at 0700.
#          vault-keygen.sh --check verifies the files themselves.
#   R3  the SERVER's uid is not in the docker group and cannot open a container
#       daemon socket
#       -> NOT APPLIED by default. Removing tm8 from the docker group is owner
#          decision D1 and breaks every docker user on this host, so it needs
#          --allow-docker-group-change. Reported as a failure either way.
#   R4  no agent uid holds a group that reaches root, the journal, the vault or
#       the server
#       -> reports every agent user that does. Fixing it is the spawner's half
#          (part 1 of this work), not this script's.
#   R5  Yama ptrace_scope >= 1, and every proc mount has hidepid
#       -> writes the sysctl and adds hidepid=invisible to /etc/fstab, then
#          remounts /proc.
#   R6  the core limit is 0 soft and hard, and kernel.core_pattern does not pipe
#       -> writes kernel.core_pattern=core, disables apport (which re-pipes it at
#          every boot) and adds LimitCORE=0 to the tm8-prod unit as a drop-in.
#
# MODES
#   --check               read the host, change NOTHING, print a line per check,
#                         exit 1 if any fails. Safe to run anywhere, as any user.
#   --apply               make the changes. Root only. Idempotent: each action
#                         reads the state first and says `ok` or `changed`.
#   --apply --dry-run     print the exact command each action would run.
#   --prefix DIR          TESTING ONLY. Re-roots every file this script writes
#                         under DIR and refuses to run any kernel, mount, systemd
#                         or group command, printing it instead. Lets the
#                         file-writing half be exercised without touching a host.
#
# WHAT IT NEVER TOUCHES: /etc/tm8/prod.env, any database, the firewall, any key
# material, and the broker and server units themselves (R6 goes in a drop-in).
# It never starts, stops or restarts tm8-prod: it says when a restart is needed
# and leaves it to the operator.
set -euo pipefail

MODE=check
DRY=0
PREFIX=
SERVER_USER=tm8
BROKER_USER=tm8-vault-broker
AGENT_UIDS=
KEY_DIR=/etc/tm8/vault
ALLOW_DOCKER=0
SERVER_UNIT=tm8-prod.service
PROC_GID=

usage() {
  cat <<USAGE
Host hardening for the vault relay's boot checks R2-R6.

Usage: $0 --check | --apply [options]
  --check                     read-only; one line per check; exit 1 on any failure
  --apply                     make the changes (root)
  --dry-run                   with --apply, print commands instead of running them
  --prefix DIR                testing only: re-root file writes under DIR and
                              print, never run, kernel/mount/systemd/group commands
  --server-user USER          the uid the tm8 server runs as (default $SERVER_USER)
  --broker-user USER          the uid the broker runs as (default $BROKER_USER)
  --server-unit NAME          unit to carry the LimitCORE drop-in (default $SERVER_UNIT)
  --agent-uids FIRST-LAST     the agent uid range, as TM8_VAULT_AGENT_RUN_AS names
                              it. Without it, R4 and the proc gid half of R5 are
                              reported as not checked.
  --key-dir DIR               where the vault material lives (default $KEY_DIR)
  --proc-gid GROUP            mount /proc with gid=GROUP as well as
                              hidepid=invisible, so members of GROUP keep seeing
                              every process. Use it for the group that runs the
                              host's own tooling (on the tm8 prod node: tm8).
                              R5 accepts this as long as GROUP's gid is OUTSIDE
                              the agent uid range and no agent account is a
                              member, which --check verifies. Unset by default:
                              hidepid then hides other uids' processes from
                              everyone but root.
  --allow-docker-group-change remove --server-user from the docker group (owner
                              decision D1: this breaks docker for that user, and
                              on the tm8 prod node that means the lane test
                              databases, the op-01a1c74e app and ContainerService)
  -h, --help                  this text
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    --check) MODE=check; shift ;;
    --apply) MODE=apply; shift ;;
    --dry-run) DRY=1; shift ;;
    --prefix) PREFIX=${2:?}; shift 2 ;;
    --server-user) SERVER_USER=${2:?}; shift 2 ;;
    --broker-user) BROKER_USER=${2:?}; shift 2 ;;
    --server-unit) SERVER_UNIT=${2:?}; shift 2 ;;
    --agent-uids) AGENT_UIDS=${2:?}; shift 2 ;;
    --key-dir) KEY_DIR=${2:?}; shift 2 ;;
    --proc-gid) PROC_GID=${2:?}; shift 2 ;;
    --allow-docker-group-change) ALLOW_DOCKER=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) printf 'vault-host-harden: unknown option %s\n' "$1" >&2; exit 2 ;;
  esac
done

AGENT_FIRST=; AGENT_LAST=
if [ -n "$AGENT_UIDS" ]; then
  if [[ ! $AGENT_UIDS =~ ^([1-9][0-9]*)-([1-9][0-9]*)$ ]]; then
    printf 'vault-host-harden: --agent-uids must be FIRST-LAST, decimal, no zero\n' >&2
    exit 2
  fi
  AGENT_FIRST=${BASH_REMATCH[1]}; AGENT_LAST=${BASH_REMATCH[2]}
  if [ "$AGENT_FIRST" -gt "$AGENT_LAST" ]; then
    printf 'vault-host-harden: --agent-uids first is above last\n' >&2; exit 2
  fi
fi

PROC_GID_NUM=
if [ -n "$PROC_GID" ]; then
  if [[ $PROC_GID =~ ^[0-9]+$ ]]; then PROC_GID_NUM=$PROC_GID
  else PROC_GID_NUM=$(getent group "$PROC_GID" | cut -d: -f3 || true); fi
  if [ -z "$PROC_GID_NUM" ]; then
    printf 'vault-host-harden: --proc-gid %s: no such group\n' "$PROC_GID" >&2; exit 2
  fi
  # R5 refuses a proc gid an agent could hold, so catch it before anything is written.
  if [ -n "$AGENT_UIDS" ] && [ "$PROC_GID_NUM" -ge "$AGENT_FIRST" ] && [ "$PROC_GID_NUM" -le "$AGENT_LAST" ]; then
    printf 'vault-host-harden: --proc-gid %s has gid %s, inside the agent range %s: R5 would refuse it\n' \
      "$PROC_GID" "$PROC_GID_NUM" "$AGENT_UIDS" >&2
    exit 2
  fi
fi

if [ "$MODE" = apply ] && [ -z "$PREFIX" ] && [ "$DRY" -eq 0 ] && [ "$(id -u)" -ne 0 ]; then
  printf 'vault-host-harden: --apply needs root (or use --dry-run or --prefix)\n' >&2
  exit 2
fi

# Groups an agent must not be in. Kept in step with FORBIDDEN_AGENT_GROUPS in
# packages/server/src/vault/boundary.ts; R4 fails on any of them.
FORBIDDEN_GROUPS=(adm disk docker kmem libvirt lxd root shadow sudo systemd-journal tm8 tm8-relay tm8-vault wheel)

# The container daemon sockets R3 checks, as CONTAINER_SOCKETS lists them.
CONTAINER_SOCKETS=(
  /run/docker.sock /var/run/docker.sock
  /run/containerd/containerd.sock /var/run/containerd/containerd.sock
  /run/podman/podman.sock /var/run/podman/podman.sock
  /run/crio/crio.sock /var/run/crio/crio.sock
  /run/buildkit/buildkitd.sock /var/run/buildkit/buildkitd.sock
)

fails=0
changes=0
line() { printf '  %-7s %-4s %s\n' "$1" "$2" "$3"; }
pass()    { line 'ok'      "$1" "$2"; }
failure() { line 'FAIL'    "$1" "$2"; fails=$((fails + 1)); }
unknown() { line 'UNKNOWN' "$1" "$2"; fails=$((fails + 1)); }
changed() { line 'changed' "$1" "$2"; changes=$((changes + 1)); }
skipped() { line 'skip'    "$1" "$2"; }

# A path this script may write. Under --prefix everything moves inside it.
at() { printf '%s%s' "$PREFIX" "${1:?}"; }

# Whether host commands really run. They never do under --prefix or --dry-run.
did_run() { [ -z "$PREFIX" ] && [ "$DRY" -eq 0 ]; }

# A host command that changes kernel, mount, systemd or account state. Printed,
# never run, under --prefix or --dry-run. Returns non-zero if it really ran and
# failed, and then shows what it said: a silent failure here would leave the host
# half-hardened while this script reported success.
run_host() {
  if ! did_run; then
    printf '  %-7s %-4s %s\n' 'would' '' "$*"
    return 0
  fi
  local output status=0
  output=$("$@" 2>&1) || status=$?
  if [ "$status" -ne 0 ]; then
    failure '' "command failed ($status): $*"
    [ -n "$output" ] && printf '          %s\n' "$output"
    return "$status"
  fi
  return 0
}

read_first() { [ -r "$1" ] && head -n1 "$1" || return 1; }

# ------------------------------------------------------------------ R2
check_r2() {
  local dir mode
  for dir in "$(at "$KEY_DIR")" "$(at "$KEY_DIR")/ca" "$(at "$KEY_DIR")/broker" "$(at "$KEY_DIR")/relay"; do
    if [ ! -d "$dir" ]; then failure R2 "missing directory $dir (run vault-keygen.sh)"; continue; fi
    mode=$(stat -c '%a' "$dir")
    case "$mode" in
      [0-7][0-7][2367]|[0-7][2367][0-7]|[0-7][0-7][0-7][2367]|[0-7][0-7][2367][0-7])
        failure R2 "$dir is mode $mode: group or other writable" ;;
      *) pass R2 "$dir mode $mode" ;;
    esac
  done
  # Every directory above the tree, up to /, matters just as much.
  local parent; parent=$(dirname "$(at "$KEY_DIR")")
  while :; do
    mode=$(stat -c '%a' "$parent" 2>/dev/null || echo '?')
    case "$mode" in
      '?') unknown R2 "cannot stat $parent" ;;
      # Sticky directories are allowed: only an entry's owner can replace it there.
      [0-7][0-7][0-7]) case "$mode" in
          [0-7][2367][0-7]|[0-7][0-7][2367]) failure R2 "$parent is mode $mode: group or other writable" ;;
        esac ;;
      1[0-7][0-7][0-7]) : ;;
      *) case "$mode" in
          [0-7][0-7][2367][0-7]|[0-7][0-7][0-7][2367]) failure R2 "$parent is mode $mode: group or other writable" ;;
        esac ;;
    esac
    [ "$parent" = '/' ] && break
    parent=$(dirname "$parent")
  done
}

apply_r2() {
  local root; root=$(at "$KEY_DIR")
  if [ -d "$root" ]; then pass R2 "$root exists"; else
    mkdir -p "$root"; changed R2 "created $root"
  fi
  [ "$(stat -c '%a' "$root")" = '755' ] || { chmod 0755 "$root"; changed R2 "chmod 0755 $root"; }
  local half
  for half in ca broker relay; do
    if [ ! -d "$root/$half" ]; then mkdir -p "$root/$half"; changed R2 "created $root/$half"; fi
    [ "$(stat -c '%a' "$root/$half")" = '700' ] || { chmod 0700 "$root/$half"; changed R2 "chmod 0700 $root/$half"; }
  done
  pass R2 'key directory tree is 0755/0700'
  skipped R2 'file owners and modes: vault-keygen.sh does those'
}

# ------------------------------------------------------------------ R3
# The SERVER's reach, not the broker's: R3 is a relay check. The broker has its
# own equivalent (check B3) and the same two facts decide both.
check_r3() {
  local user groups socket
  for user in "$SERVER_USER" "$BROKER_USER"; do
    if ! id "$user" >/dev/null 2>&1; then
      [ "$user" = "$BROKER_USER" ] && failure R3 "user $user does not exist yet (create it before starting the broker)" \
        || failure R3 "user $user does not exist"
      continue
    fi
    groups=$(id -nG "$user" 2>/dev/null || echo '')
    if printf '%s\n' $groups | grep -qx docker; then
      failure R3 "$user is in the docker group: it can start a container that mounts the host"
    else
      pass R3 "$user is not in the docker group"
    fi
  done
  for socket in "${CONTAINER_SOCKETS[@]}"; do
    [ -e "$socket" ] || continue
    # The check that matters is whether the server's uid may connect, which is
    # what the relay tests with access(W_OK) as itself.
    if [ "$(id -u)" -eq 0 ] && id "$SERVER_USER" >/dev/null 2>&1; then
      if setpriv --reuid "$(id -u "$SERVER_USER")" --regid "$(id -g "$SERVER_USER")" --clear-groups \
           test -w "$socket" 2>/dev/null; then
        failure R3 "$SERVER_USER can connect to $socket"
      else
        pass R3 "$SERVER_USER cannot connect to $socket"
      fi
    else
      # Not root: report the socket's group, which is what grants the access.
      local sgroup; sgroup=$(stat -c '%G' "$socket")
      if id -nG "$SERVER_USER" 2>/dev/null | tr ' ' '\n' | grep -qx "$sgroup"; then
        failure R3 "$SERVER_USER reaches $socket through group $sgroup"
      else
        pass R3 "$socket is group $sgroup, which $SERVER_USER is not in"
      fi
    fi
  done
}

apply_r3() {
  if [ "$ALLOW_DOCKER" -eq 0 ]; then
    skipped R3 "docker group NOT changed: pass --allow-docker-group-change to remove $SERVER_USER from it"
    skipped R3 'this is owner decision D1; until it is made, the relay cannot pass R3'
    return
  fi
  local user
  for user in "$SERVER_USER" "$BROKER_USER"; do
    id "$user" >/dev/null 2>&1 || continue
    if id -nG "$user" | tr ' ' '\n' | grep -qx docker; then
      run_host gpasswd -d "$user" docker
      changed R3 "removed $user from the docker group (its processes must be restarted to lose it)"
    else
      pass R3 "$user is already out of the docker group"
    fi
  done
  skipped R3 'a container socket reachable by mode or ACL rather than by group is not changed here'
}

# The accounts whose uid falls in the agent range, by name. Empty without
# --agent-uids, or before the spawner's accounts exist.
agent_account_names() {
  [ -n "$AGENT_UIDS" ] || return 0
  local name uid
  while IFS=: read -r name _ uid _; do
    [ -n "$uid" ] || continue
    if [ "$uid" -ge "$AGENT_FIRST" ] && [ "$uid" -le "$AGENT_LAST" ]; then printf '%s\n' "$name"; fi
  done < "$(at /etc/passwd)"
}

# ------------------------------------------------------------------ R4
check_r4() {
  if [ -z "$AGENT_UIDS" ]; then
    skipped R4 'not checked: pass --agent-uids FIRST-LAST to check it'
    return
  fi
  local names name group members bad=0
  names=$(agent_account_names | tr '\n' ' ')
  if [ -z "${names// /}" ]; then
    pass R4 "no account in uid range $AGENT_UIDS exists yet"
  fi
  for group in "${FORBIDDEN_GROUPS[@]}"; do
    members=$(getent group "$group" 2>/dev/null | cut -d: -f4 | tr ',' ' ') || continue
    for name in $names; do
      if printf '%s\n' $members | grep -qx "$name"; then
        failure R4 "agent user $name is in the forbidden group $group"; bad=1
      fi
    done
    # R4 also fails when an agent's private gid equals a forbidden group's gid.
    local gid; gid=$(getent group "$group" 2>/dev/null | cut -d: -f3 || echo '')
    if [ -n "$gid" ] && [ "$gid" -ge "$AGENT_FIRST" ] 2>/dev/null && [ "$gid" -le "$AGENT_LAST" ] 2>/dev/null; then
      failure R4 "group $group has gid $gid, inside the agent uid range: an agent's private group would be it"; bad=1
    fi
  done
  # Every group the server itself is in is forbidden to agents too.
  local sgroup
  for sgroup in $(id -nG "$SERVER_USER" 2>/dev/null || echo ''); do
    for name in $names; do
      if getent group "$sgroup" | cut -d: -f4 | tr ',' ' ' | tr ' ' '\n' | grep -qx "$name"; then
        failure R4 "agent user $name shares group $sgroup with $SERVER_USER"; bad=1
      fi
    done
  done
  [ "$bad" -eq 0 ] && [ -n "$names" ] && pass R4 "no agent account is in a forbidden group"
  return 0
}

apply_r4() {
  skipped R4 'group membership of agent accounts belongs to the spawner (part 1), not here'
}

# ------------------------------------------------------------------ R5
SYSCTL_FILE=/etc/sysctl.d/80-tm8-vault.conf

check_r5() {
  local scope
  if scope=$(read_first "$(at /proc/sys/kernel/yama/ptrace_scope)" 2>/dev/null) && [[ $scope =~ ^[0-9]$ ]]; then
    if [ "$scope" -ge 1 ]; then pass R5 "Yama ptrace_scope is $scope"
    else failure R5 "Yama ptrace_scope is $scope: it must be 1 or more"; fi
  else
    unknown R5 'Yama ptrace_scope is unreadable'
  fi
  # Durability: a live value that no sysctl file sets goes away at the next boot.
  if [ -r "$(at "$SYSCTL_FILE")" ] && grep -qE '^kernel\.yama\.ptrace_scope *= *[1-9]' "$(at "$SYSCTL_FILE")"; then
    pass R5 "$SYSCTL_FILE sets ptrace_scope, so it survives a reboot"
  else
    failure R5 "$SYSCTL_FILE does not set kernel.yama.ptrace_scope: the live value is not durable"
  fi

  # hidepid on every proc mount this process can see.
  local mountinfo; mountinfo=$(at /proc/self/mountinfo)
  if [ ! -r "$mountinfo" ]; then unknown R5 'cannot read mountinfo'; return 0; fi
  local found=0 point options
  while IFS= read -r entry; do
    case "$entry" in *' - proc '*) ;; *) continue ;; esac
    found=1
    point=$(printf '%s' "$entry" | awk '{print $5}')
    options=$(printf '%s' "$entry" | sed 's/.* - proc [^ ]* //')
    case ",$options," in
      *,hidepid=invisible,*|*,hidepid=2,*|*,hidepid=4,*|*,hidepid=ptraceable,*)
        pass R5 "proc at $point has hidepid" ;;
      *) failure R5 "proc at $point is mounted without hidepid=invisible" ;;
    esac
    # A proc gid= inside the agent range would let agents see every process.
    local pgid
    pgid=$(printf ',%s,' "$options" | grep -o ',gid=[0-9]*,' | head -n1 | tr -dc '0-9' || true)
    if [ -n "$pgid" ] && [ -n "$AGENT_UIDS" ]; then
      if [ "$pgid" -ge "$AGENT_FIRST" ] && [ "$pgid" -le "$AGENT_LAST" ]; then
        failure R5 "proc at $point has gid=$pgid, an agent group: it would see every process"
      else
        pass R5 "proc at $point has gid=$pgid, outside the agent range"
        # The gid being outside the range is not enough: an agent ACCOUNT listed
        # in that group holds it too, and R5 fails on that as well.
        local pgname pgmembers aname
        pgname=$(getent group "$pgid" | cut -d: -f1 || echo "$pgid")
        pgmembers=$(getent group "$pgid" | cut -d: -f4 | tr ',' ' ' || echo '')
        for aname in $(agent_account_names); do
          if printf '%s\n' $pgmembers | grep -qx "$aname"; then
            failure R5 "agent account $aname is in group $pgname, which proc exempts: it would see every process"
          fi
        done
      fi
    elif [ -n "$pgid" ]; then
      skipped R5 "proc at $point has gid=$pgid; pass --agent-uids to check it is not an agent group"
    fi
  done < "$mountinfo"
  [ "$found" -eq 1 ] || unknown R5 'no proc mount is visible'
  if [ -r "$(at /etc/fstab)" ] && grep -qE '^[^#]*[[:space:]]/proc[[:space:]].*hidepid=' "$(at /etc/fstab)"; then
    pass R5 '/etc/fstab carries the hidepid option, so it survives a reboot'
  else
    failure R5 '/etc/fstab has no hidepid option for /proc: a remount is not durable'
  fi
  return 0
}

# One sysctl drop-in carries every value R5 and R6 need.
write_sysctl() {
  local path; path=$(at "$SYSCTL_FILE")
  local want
  want=$(cat <<'CONF'
# Written by deploy/vault/broker/vault-host-harden.sh for the tm8 Secure Vault.
# Relay boot checks R5 and R6 (review F03); see deploy/vault/README.md.

# R5: an agent must not be able to ptrace the process holding the relay keys.
kernel.yama.ptrace_scope = 1

# R6: a core must go to a file, never to a program. The kernel IGNORES
# LimitCORE=0 when core_pattern pipes (core(5)), so a piped pattern would let a
# helper read the relay's or the broker's memory.
kernel.core_pattern = core

# Belt and braces: a set-uid process writes no core either.
fs.suid_dumpable = 0
CONF
)
  mkdir -p "$(dirname "$path")"
  if [ -f "$path" ] && [ "$(cat "$path")" = "$want" ]; then
    pass R5 "$SYSCTL_FILE is already as wanted"
  else
    printf '%s\n' "$want" > "$path"
    chmod 0644 "$path"
    changed R5 "wrote $SYSCTL_FILE"
  fi
  run_host sysctl --system
}

apply_r5() {
  write_sysctl
  local fstab; fstab=$(at /etc/fstab)
  if [ ! -f "$fstab" ]; then
    failure R5 "no $fstab: cannot make hidepid durable"
    return 0
  fi
  # The gid exemption keeps the host's own tooling working: members of that group
  # still see every process. R5 allows it while the gid is outside the agent range
  # and no agent account is in the group (both checked above and in R4).
  local opts='hidepid=invisible'
  [ -n "$PROC_GID_NUM" ] && opts="hidepid=invisible,gid=$PROC_GID_NUM"
  if grep -qE "^[^#]*[[:space:]]/proc[[:space:]].*hidepid=" "$fstab"; then
    pass R5 '/etc/fstab already carries hidepid for /proc'
  elif grep -qE '^[^#]*[[:space:]]/proc[[:space:]]' "$fstab"; then
    # An existing /proc line: add the options to it rather than add a second line.
    cp -p "$fstab" "$fstab.tm8-vault.bak"
    awk -v opts="$opts" '!/^#/ && $2 == "/proc" && !seen { $4 = $4 "," opts; seen = 1 } { print }' \
      "$fstab.tm8-vault.bak" > "$fstab"
    changed R5 "added $opts to the /proc line in /etc/fstab (backup at $fstab.tm8-vault.bak)"
  else
    cp -p "$fstab" "$fstab.tm8-vault.bak"
    printf 'proc /proc proc rw,nosuid,nodev,noexec,relatime,%s 0 0\n' "$opts" >> "$fstab"
    changed R5 "added a /proc line with $opts to /etc/fstab (backup at $fstab.tm8-vault.bak)"
  fi
  if run_host mount -o "remount,$opts" /proc && did_run; then
    pass R5 "remounted /proc with $opts"
  elif ! did_run; then
    skipped R5 "the remount was printed, not run: /proc still has no hidepid"
  fi
  if [ -z "$PROC_GID_NUM" ]; then
    printf '  %-7s %-4s %s\n' 'note' 'R5' 'no --proc-gid: only root now sees other uids processes. Monitoring that runs as another user will stop seeing them.'
  fi
  return 0
}

# ------------------------------------------------------------------ R6
DROPIN_DIR_SUFFIX=.d
check_r6() {
  local pattern
  if pattern=$(read_first "$(at /proc/sys/kernel/core_pattern)" 2>/dev/null); then
    case "$pattern" in
      \|*) failure R6 "kernel.core_pattern pipes cores to a program ($pattern): LimitCORE is ignored" ;;
      *)   pass R6 "kernel.core_pattern writes to a file ($pattern)" ;;
    esac
  else
    unknown R6 'kernel.core_pattern is unreadable'
  fi
  if [ -r "$(at "$SYSCTL_FILE")" ] && grep -qE '^kernel\.core_pattern *= *[^|]' "$(at "$SYSCTL_FILE")"; then
    pass R6 "$SYSCTL_FILE sets core_pattern, so it survives a reboot"
  else
    failure R6 "$SYSCTL_FILE does not set kernel.core_pattern: not durable"
  fi
  # apport rewrites core_pattern to a pipe at every boot, and on package upgrades.
  if [ -z "$PREFIX" ] && command -v systemctl >/dev/null; then
    if systemctl is-enabled apport.service >/dev/null 2>&1; then
      failure R6 'apport.service is enabled: it re-pipes core_pattern at every boot'
    else
      pass R6 'apport.service is not enabled'
    fi
  else
    skipped R6 'apport state not read'
  fi
  # LimitCORE on the units that hold key material or plaintext.
  local unit
  for unit in "$SERVER_UNIT" tm8-vault-broker.service; do
    if [ -n "$PREFIX" ] || ! command -v systemctl >/dev/null; then
      skipped R6 "$unit LimitCORE not read"
      continue
    fi
    if ! systemctl cat "$unit" >/dev/null 2>&1; then
      skipped R6 "$unit is not installed on this host"
      continue
    fi
    local soft; soft=$(systemctl show -p LimitCORE --value "$unit" 2>/dev/null || echo '')
    if [ "$soft" = '0' ]; then pass R6 "$unit has LimitCORE=0"
    else failure R6 "$unit has LimitCORE=$soft, must be 0"; fi
  done
  return 0
}

apply_r6() {
  # The sysctl file carries core_pattern; write_sysctl is idempotent, and apply_r5
  # may already have run it.
  write_sysctl

  # apport would undo core_pattern at the next boot.
  if [ -f "$(at /etc/default/apport)" ]; then
    if grep -qE '^enabled=0' "$(at /etc/default/apport)"; then
      pass R6 '/etc/default/apport already has enabled=0'
    else
      sed -i 's/^enabled=.*/enabled=0/' "$(at /etc/default/apport)"
      grep -qE '^enabled=' "$(at /etc/default/apport)" || printf 'enabled=0\n' >> "$(at /etc/default/apport)"
      changed R6 'set enabled=0 in /etc/default/apport'
    fi
  fi
  if run_host systemctl disable --now apport.service && did_run; then
    changed R6 'disabled apport.service'
  elif ! did_run; then
    skipped R6 'disabling apport was printed, not run'
  fi

  # LimitCORE=0 for the server, as a drop-in: the shipped unit is not edited.
  local dir file
  dir=$(at "/etc/systemd/system/${SERVER_UNIT}${DROPIN_DIR_SUFFIX}")
  file="$dir/10-vault-hardening.conf"
  mkdir -p "$dir"
  local want
  want=$(cat <<'CONF'
# Written by deploy/vault/broker/vault-host-harden.sh for the tm8 Secure Vault.
# Relay boot check R6 (review F03): the process that holds the relay's signing
# and TLS keys must leave no core dump. kernel.core_pattern must also not pipe,
# or the kernel ignores this limit; the sysctl drop-in handles that.
[Service]
LimitCORE=0
CONF
)
  if [ -f "$file" ] && [ "$(cat "$file")" = "$want" ]; then
    pass R6 "$SERVER_UNIT drop-in is already as wanted"
  else
    printf '%s\n' "$want" > "$file"
    chmod 0644 "$file"
    changed R6 "wrote the LimitCORE=0 drop-in for $SERVER_UNIT"
    printf '  %-7s %-4s %s\n' 'note' 'R6' "$SERVER_UNIT must be restarted to pick up LimitCORE=0. This script does not restart it."
  fi
  run_host systemctl daemon-reload
  return 0
}

# ------------------------------------------------------------------ main
printf 'vault-host-harden: %s%s%s\n' \
  "$MODE" \
  "$( [ "$DRY" -eq 1 ] && printf ' (dry run)' )" \
  "$( [ -n "$PREFIX" ] && printf ' (prefix %s)' "$PREFIX" )"
printf '  server user %s, broker user %s, agent uids %s\n\n' \
  "$SERVER_USER" "$BROKER_USER" "${AGENT_UIDS:-<not given>}"

if [ "$MODE" = check ]; then
  check_r2; check_r3; check_r4; check_r5; check_r6
  printf '\n'
  if [ "$fails" -gt 0 ]; then
    printf '%d check(s) failed. The relay will refuse to boot with TM8_VAULT_AGENT_RUN_AS set.\n' "$fails" >&2
    exit 1
  fi
  printf 'Every check passed. A pass is this host as read right now, not a guarantee:\n'
  printf 'groups, mounts and sysctls can drift, and the periodic re-check is a follow-up.\n'
  exit 0
fi

apply_r2; apply_r3; apply_r4; apply_r5; apply_r6
printf '\n%d change(s) made. Re-run with --check to verify.\n' "$changes"
if [ "$fails" -gt 0 ]; then
  printf '%d item(s) still need attention.\n' "$fails" >&2
  exit 1
fi
