#!/usr/bin/env bash
# The voice server of tm8.sh: LiveKit, one program beside tm8. Run as root on the box; each step may be run again.
#
#   scp deploy/utho/voice/voice.sh utho:/root/tm8-voice.sh
#   ssh utho bash /root/tm8-voice.sh install    # the program, its user, its key, its unit, nginx's way in, two firewall rules
#   ssh utho bash /root/tm8-voice.sh on         # four lines in /etc/tm8/prod.env. tm8 reads them at its next start
#   ssh utho bash /root/tm8-voice.sh status
#   ssh utho bash /root/tm8-voice.sh off        # those lines out, the program stopped, both ports shut
#   ssh utho bash /root/tm8-voice.sh remove     # off, and everything `install` made is deleted
#
# It never restarts tm8, and never prints a key. What it changes of others' files it copies first, to /var/backups/tm8-voice.
# As tried for lvlup's Party (ADR 0295 there), which has run so since 28 December 2026 on a box of its own.
set -Eeuo pipefail
trap 'echo "VOICE_FAIL line $LINENO: $BASH_COMMAND" >&2' ERR
stop() { echo "VOICE_FAIL $*" >&2; exit 1; }

VERSION=1.14.1
SHA256=29343c0fec9fd0ef87e68fd339eb7aae4b8c9c22217db7b5695bb0290f91eb54 # livekit_1.14.1_linux_amd64.tar.gz, from the release's checksums.txt
ADDRESS=150.241.246.170
TM8=http://127.0.0.1:17777
ENVFILE=/etc/tm8/prod.env
SITE=/etc/nginx/sites-available/tm8-sh
SNIPPET=/etc/nginx/snippets/tm8-voice.conf
USERNAME=tm8-voice UNIT=tm8-voice BIN=/opt/tm8-voice ETC=/etc/tm8-voice BACKUPS=/var/backups/tm8-voice
INCLUDE='  include /etc/nginx/snippets/tm8-voice*.conf;'

[ "$(id -u)" = 0 ] || stop "not root"
[ "$(uname -m)" = x86_64 ] || stop "the pinned program is for x86_64"
[ -f "$ENVFILE" ] && [ -f "$SITE" ] || stop "this is not the box of tm8.sh: $ENVFILE or $SITE is missing"
install -d -m 0700 $BACKUPS
keep() { cp -a "$1" "$BACKUPS/$(basename "$1").$(date -u +%Y%m%dT%H%M%SZ)"; }

without_settings() { grep -v '^TM8_LIVEKIT_' "$ENVFILE" || true; }
# Written beside it and moved over it, with its owner and rights, so that nobody ever reads half a file.
write_env() { local t; t=$(mktemp "$ENVFILE.XXXXXX"); cat > "$t"; chown --reference="$ENVFILE" "$t"; chmod --reference="$ENVFILE" "$t"; mv "$t" "$ENVFILE"; }

reload_nginx() { # $1: what to put back where when nginx refuses
  if ! nginx -t 2>/dev/null; then
    nginx -t || true
    eval "$1"
    stop "nginx refused the change; what was there before is back, and nothing was reloaded"
  fi
  systemctl reload nginx
}

do_install() {
  ip -4 addr | grep -qF "$ADDRESS/" || stop "$ADDRESS is not on a card of this box, so LiveKit would tell browsers an address that is not here. Ask before changing node_ip."
  for p in 7880 7881; do ! ss -ltnH "sport = :$p" | grep -q . || systemctl is-active --quiet $UNIT || stop "port $p is taken"; done
  ! ss -lunH 'sport = :7882' | grep -q . || systemctl is-active --quiet $UNIT || stop "port 7882/udp is taken"

  # About 75 MB unpacked, all of it on /. The archive goes again.
  [ "$(df --output=avail -k / | tail -1)" -gt 400000 ] || stop "less than 400 MB left on /"
  if [ "$(cat $BIN/version 2>/dev/null || true)" != "$VERSION" ]; then
    local t; t=$(mktemp -d)
    curl -fsSL --max-time 300 -o "$t/a.tar.gz" "https://github.com/livekit/livekit/releases/download/v$VERSION/livekit_${VERSION}_linux_amd64.tar.gz"
    echo "$SHA256  $t/a.tar.gz" | sha256sum -c --quiet - || stop "the download is not the pinned release"
    tar -xzf "$t/a.tar.gz" -C "$t" livekit-server
    install -d -m 0755 $BIN
    install -m 0755 "$t/livekit-server" $BIN/livekit-server
    echo "$VERSION" > $BIN/version
    rm -rf "$t"
  fi

  id $USERNAME >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin $USERNAME
  install -d -m 0755 $ETC
  cat > $ETC/livekit.yaml <<YAML
# Written by voice.sh. No secret is here: the key comes from keys.env.
port: 7880
bind_addresses: ["127.0.0.1"] # only nginx and tm8 reach it here
rtc:
  udp_port: 7882 # all sound
  tcp_port: 7881 # the way round, for a network that blocks UDP
  use_external_ip: false
  node_ip: $ADDRESS
room:
  auto_create: true # a room begins with the first who comes in
  empty_timeout: 60
  departure_timeout: 20
  max_participants: 25
  enabled_codecs: [{mime: audio/opus}, {mime: audio/red}] # voice only
token_revocation: {enabled: true, ttl: 5m} # who was put out cannot use an old pass; a pass lasts a minute
webhook:
  api_key: tm8
  urls: ["$TM8/v2/voice/webhook"]
logging: {level: warn}
YAML
  # Made here once, and never shown. LiveKit reads it as LIVEKIT_KEYS, systemd reads the file as root.
  [ -s $ETC/keys.env ] || ( umask 077; echo "LIVEKIT_KEYS=\"tm8: $(openssl rand -hex 32)\"" > $ETC/keys.env )
  chown root:root $ETC/keys.env; chmod 0600 $ETC/keys.env

  cat > /etc/systemd/system/$UNIT.service <<UNITFILE
[Unit]
Description=tm8 voice rooms (LiveKit $VERSION)
After=network-online.target
Wants=network-online.target

[Service]
User=$USERNAME
ExecStart=$BIN/livekit-server --config $ETC/livekit.yaml
EnvironmentFile=$ETC/keys.env
Restart=on-failure
RestartSec=3
# Asked to stop, LiveKit waits until the last person has left.
TimeoutStopSec=5
# In lvlup's try 80 people with 20 talking took 263 MB and 29% of one core. tm8 and its agents come first on this box.
Environment=GOMEMLIMIT=350MiB
MemoryHigh=400M
MemoryMax=512M
CPUQuota=100%
CPUWeight=50
TasksMax=256
LimitNOFILE=8192
NoNewPrivileges=true
CapabilityBoundingSet=
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
RestrictNamespaces=true
LockPersonality=true
SystemCallArchitectures=native

[Install]
WantedBy=multi-user.target
UNITFILE
  systemctl daemon-reload
  systemctl enable --quiet $UNIT
  systemctl restart $UNIT
  local ok=0
  for _ in $(seq 1 20); do curl -fs --max-time 2 http://127.0.0.1:7880/ >/dev/null && { ok=1; break; }; sleep 1; done
  [ $ok = 1 ] || { journalctl -u $UNIT -n 20 --no-pager >&2; stop "LiveKit does not answer on 127.0.0.1:7880"; }

  # A browser's way in. LiveKit's own questions (/twirp/) are not passed on: tm8 asks those on this box.
  # A pass stands in the address, so nothing of it is logged.
  install -d -m 0755 /etc/nginx/snippets
  [ ! -f $SNIPPET ] || keep $SNIPPET
  cat > $SNIPPET <<'NGINX'
# Written by deploy/utho/voice/voice.sh.
location ^~ /voice-server/rtc {
  access_log off;
  error_log /var/log/nginx/tm8-error.log crit;
  rewrite ^/voice-server/(.*)$ /$1 break;
  proxy_pass http://127.0.0.1:7880;
  proxy_http_version 1.1;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $remote_addr;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection $tm8_connection_upgrade;
  proxy_read_timeout 120s;
}
NGINX
  if ! grep -qF 'snippets/tm8-voice' "$SITE"; then
    keep "$SITE"; local was; was=$(ls -t $BACKUPS/$(basename "$SITE").* | head -1)
    # The size itself differs: 8m in the repository, 64m on the box.
    [ "$(grep -cE '^  client_max_body_size [0-9]+m;$' "$SITE")" = 1 ] || stop "$SITE is not as in the repository. Put this line into its server block for 443 by hand, and run install again: $INCLUDE"
    sed -i -E "s|^  client_max_body_size [0-9]+m;\$|&\n$INCLUDE|" "$SITE"
    reload_nginx "cp -a '$was' '$SITE'; rm -f $SNIPPET"
  else
    reload_nginx "rm -f $SNIPPET"
  fi
  # nginx takes a moment after a reload: until then the old workers answer with the page of tm8.
  local code=
  for _ in $(seq 1 15); do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 --resolve tm8.sh:443:127.0.0.1 'https://tm8.sh/voice-server/rtc/validate?access_token=x' || true)
    [ "$code" != 401 ] || break
    sleep 1
  done
  [ "$code" = 401 ] || stop "https://tm8.sh/voice-server/rtc answered $code and not 401 (a refused pass), so browsers would not get in"

  ufw allow 7882/udp comment 'tm8 voice: sound' >/dev/null
  ufw allow 7881/tcp comment 'tm8 voice: sound where UDP is blocked' >/dev/null
  echo "VOICE_INSTALLED LiveKit $VERSION. tm8 does not use it yet: run 'on'. If Utho has a firewall of its own before this box, 7882/udp and 7881/tcp have to be open there too."
}

do_on() {
  systemctl is-active --quiet $UNIT || stop "the voice server does not run: install first"
  local secret; secret=$(sed -n 's/^LIVEKIT_KEYS="tm8: \(.*\)"$/\1/p' $ETC/keys.env)
  [ ${#secret} -ge 32 ] || stop "$ETC/keys.env is not as this script writes it"
  keep "$ENVFILE"
  { without_settings; printf '%s\n' "TM8_LIVEKIT_URL=wss://tm8.sh/voice-server" "TM8_LIVEKIT_API_URL=http://127.0.0.1:7880" "TM8_LIVEKIT_API_KEY=tm8" "TM8_LIVEKIT_API_SECRET=$secret"; } | write_env
  echo "VOICE_ON in $ENVFILE. tm8 has voice rooms from its next start or deploy."
}

do_off() {
  if grep -q '^TM8_LIVEKIT_' "$ENVFILE"; then keep "$ENVFILE"; without_settings | write_env; fi
  systemctl disable --now $UNIT 2>/dev/null || true
  ufw delete allow 7882/udp >/dev/null || true
  ufw delete allow 7881/tcp >/dev/null || true
  echo "VOICE_OFF nobody can talk any more. tm8 goes on as it is; from its next start or deploy it shows no rooms."
}

do_remove() {
  do_off
  rm -f $SNIPPET /etc/systemd/system/$UNIT.service
  systemctl daemon-reload
  nginx -t 2>/dev/null && systemctl reload nginx
  rm -rf $BIN $ETC
  userdel $USERNAME 2>/dev/null || true
  echo "VOICE_REMOVED. Copies of the changed files stay in $BACKUPS. The include in $SITE may stay: without the file it does nothing."
}

do_status() {
  echo "program:  $(cat $BIN/version 2>/dev/null || echo none), $(systemctl is-active $UNIT 2>/dev/null || true), $(systemctl show -p MemoryCurrent --value $UNIT 2>/dev/null || true) bytes of memory"
  echo "here:     $(curl -s -o /dev/null -w '%{http_code}' --max-time 3 http://127.0.0.1:7880/) (200 is right)"
  echo "through:  $(curl -s -o /dev/null -w '%{http_code}' --max-time 5 'https://tm8.sh/voice-server/rtc/validate?access_token=x') (401 is right: a wrong pass is refused)"
  echo "tm8.env:  $(grep -c '^TM8_LIVEKIT_' "$ENVFILE" || true) of 4 settings"
  echo "webhook:  $(curl -s -o /dev/null -w '%{http_code}' --max-time 3 -X POST "$TM8/v2/voice/webhook" -d '{}') (401: tm8 has voice. 404: it has not, or was not started since 'on')"
  echo "ufw:      $(ufw status | grep -E '^(7881/tcp|7882/udp) ' | wc -l) of 2 rules"
}

case "${1:-}" in
  install) do_install ;; on) do_on ;; off) do_off ;; remove) do_remove ;; status) do_status ;;
  *) stop "usage: voice.sh install|on|status|off|remove" ;;
esac
