#!/usr/bin/env bash
# tm8's own service runs this before each start of tm8, as tm8's user and with tm8's settings.
# On the box it is /opt/tm8-host/prod-before-tm8, put there by guard_put in deploy/utho/host-box.sh.
#
# NO tm8 STARTS BESIDE AGENTS THAT IT WILL NOT SEE. It takes them for lost and starts each of them a second
# time. deploy.sh keeps to that by itself. This is for every other start: from an old copy of deploy.sh, by
# hand, or by systemd after a crash.
#
# It ends with 3, and tm8 does not start, only when it is sure: agents live in a host, and this tm8 will not
# look there. When nobody lives in it, when it does not answer, or when something is wrong in here, tm8 starts.
slot="$1"; folder="/opt/tm8/$slot"

# The hosts that the tm8 in the folder speaks to, as host_facts reads them. No such file: it is from before the hosts.
# One that cannot be read says nothing, and is no reason to hold it back.
numbers="$folder/packages/host/package.json"; speaks=""; re='"tm8Speaks":\[([0-9,]*)\]'
if [[ -e "$numbers" ]]; then
  facts="$(<"$numbers")"; [[ "${facts//[[:space:]]/}" =~ $re ]] || exit 0
  speaks="${BASH_REMATCH[1]}"
fi

for socket in "/run/tm8-host/$slot"-*.sock; do
  host="${socket##*/}"; host="${host%.sock}"
  if [[ ",$speaks," != *",${host##*-},"* ]]; then
    why="The tm8 in $folder does not look there, and would start each of them a second time."
    ran="$(cat "/etc/tm8/$slot.deployed" 2>/dev/null)"; ran="${ran:-main}"   # what deploy.sh got through with last
    how="To have back what ran before"; what="deploy.sh $slot ${ran:0:12}"
  elif [[ -z "${TM8_SESSION_HOSTS:-}" ]]; then
    why="The settings of tm8 do not name it, so tm8 would start each of them a second time."
    how="To put that right, which ends nobody"; what="host-setup.sh $slot --on"
  else continue; fi   # tm8 looks there itself
  # Nobody lives in a host that sleeps, and a question would wake it.
  grep -qs '^populated 1' "/sys/fs/cgroup/system.slice/tm8-host@$host.service/cgroup.events" || continue
  for try in 1 2 3; do   # a busy machine answers late
    [[ $try == 1 ]] || sleep 1
    said="$(node "/opt/tm8-host/$host/dist/main.js" --ask "$socket" 2>/dev/null)" && break
  done
  [[ "$said" =~ " agents="([1-9][0-9]*)" " ]] || continue
  who="${BASH_REMATCH[1]} agents live"; [[ "$who" != "1 agents live" ]] || who="1 agent lives"
  echo "tm8 does not start: $who in session host $host."
  echo "$why"
  echo "$how, type on your own computer, in an updated checkout:"
  echo "    ./deploy/utho/$what"
  exit 3
done
