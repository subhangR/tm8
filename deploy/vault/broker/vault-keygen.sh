#!/usr/bin/env bash
#
# Generates the vault's mutual-TLS material and the relay's Ed25519 signing key,
# in the shape packages/server/src/vault/config.ts and boundary.ts (checks R1, R2
# and R8) and packages/vault/src/broker/main.ts require.
#
# WHAT IT WRITES (nothing else, and never outside --dir):
#
#   <dir>/ca/ca.key               0600 root    private CA key
#   <dir>/ca/ca.crt               0644 root    the CA certificate
#   <dir>/broker/broker-tls.key   0600 broker  mTLS listener key
#   <dir>/broker/broker-tls.crt   0640 broker  mTLS listener certificate
#   <dir>/broker/ca.crt           0640 broker  issuer of the relay's client cert
#   <dir>/broker/relay-sign.pub   0640 broker  Ed25519 public half, SPKI PEM
#   <dir>/relay/relay-tls.key     0600 relay   mTLS client key
#   <dir>/relay/relay-tls.crt     0640 relay   mTLS client certificate
#   <dir>/relay/ca.crt            0640 relay   issuer of the broker's cert
#   <dir>/relay/relay-sign.key    0600 relay   Ed25519 PKCS#8 signing key
#
# The relay and broker halves are separate directories with separate owners
# BECAUSE the relay must not be able to read the broker's listener key and the
# broker must never hold the relay's signing key. Do not merge them.
#
# R2 requires each path the relay reads to be canonical and to have no
# group-writable or other-writable directory above it, up to /, so --dir must be
# a real path with no symbolic link in it, and this tree is made 0755/0700 only.
#
# MODES
#   --check        read and verify an existing tree; writes nothing; exit 1 on drift
#   --selftest     generate into a throwaway directory, verify it against the real
#                  R8 rules and a real TLS 1.3 mutual handshake, delete it; exit 1
#                  on failure. Needs no root and touches nothing else.
#   (default)      generate. Refuses to overwrite existing material without --force.
#
# This script never installs a unit, never writes an env file, never restarts
# anything and never touches /etc/tm8/prod.env.
set -euo pipefail

DIR=/etc/tm8/vault
BROKER_HOST=vault-broker.tm8.internal
RELAY_USER=tm8
BROKER_USER=tm8-vault-broker
CA_DAYS=3650
DAYS=365
MODE=generate
FORCE=0
CHOWN=1

usage() {
  cat <<USAGE
Generates the vault mTLS material and the relay Ed25519 signing key.

Usage: $0 [options]
  --dir DIR             where the material lives (default $DIR)
  --broker-host NAME    SAN/CN of the broker's listener certificate (default
                        $BROKER_HOST). TM8_VAULT_BROKER_URL must use exactly
                        this name; the certificate also carries IP:127.0.0.1 and
                        IP:::1, so an https://127.0.0.1:PORT URL validates too.
  --relay-user USER     owner of the relay half (default $RELAY_USER)
  --broker-user USER    owner of the broker half (default $BROKER_USER)
  --days N              leaf certificate lifetime (default $DAYS)
  --ca-days N           CA certificate lifetime (default $CA_DAYS)
  --check               verify an existing tree and print the pin; writes nothing
  --selftest            generate into a temporary directory, verify, delete
  --force               replace existing material (ROTATION: read the runbook first)
  --no-chown            skip chown (for --selftest and unprivileged dry runs)
  -h, --help            this text
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DIR=${2:?}; shift 2 ;;
    --broker-host) BROKER_HOST=${2:?}; shift 2 ;;
    --relay-user) RELAY_USER=${2:?}; shift 2 ;;
    --broker-user) BROKER_USER=${2:?}; shift 2 ;;
    --days) DAYS=${2:?}; shift 2 ;;
    --ca-days) CA_DAYS=${2:?}; shift 2 ;;
    --check) MODE=check; shift ;;
    --selftest) MODE=selftest; shift ;;
    --force) FORCE=1; shift ;;
    --no-chown) CHOWN=0; shift ;;
    -h|--help) usage; exit 0 ;;
    *) printf 'vault-keygen: unknown option %s\n' "$1" >&2; exit 2 ;;
  esac
done

command -v openssl >/dev/null || { echo 'vault-keygen: openssl is required' >&2; exit 2; }

fails=0
note() { printf '  %-5s %s\n' "$1" "$2"; }
ok()   { note 'ok' "$1"; }
bad()  { note 'FAIL' "$1"; fails=$((fails + 1)); }

ca_dir()     { printf '%s/ca' "${1:?}"; }
broker_dir() { printf '%s/broker' "${1:?}"; }
relay_dir()  { printf '%s/relay' "${1:?}"; }

# ---------------------------------------------------------------- generate
generate() {
  local dir=${1:?} work ca_d broker_d relay_d f existing=
  ca_d=$(ca_dir "$dir"); broker_d=$(broker_dir "$dir"); relay_d=$(relay_dir "$dir")

  if [ "$FORCE" -eq 0 ]; then
    for f in "$ca_d/ca.key" "$broker_d/broker-tls.key" "$relay_d/relay-tls.key" "$relay_d/relay-sign.key"; do
      [ -e "$f" ] && existing="$existing $f"
    done
    if [ -n "$existing" ]; then
      printf 'vault-keygen: refusing to overwrite:%s\n' "$existing" >&2
      printf 'Rotation replaces the relay key AND the broker pin, with an outage in between, and\n' >&2
      printf 'every retired key must go on TM8_VAULT_RETIRED_KEY_SHA256 on both sides. Read the\n' >&2
      printf 'runbook, then pass --force.\n' >&2
      exit 1
    fi
  fi

  umask 077
  mkdir -p "$dir" "$ca_d" "$broker_d" "$relay_d"
  chmod 0755 "$dir"
  chmod 0700 "$ca_d" "$broker_d" "$relay_d"

  work=$(mktemp -d "${TMPDIR:-/tmp}/vault-keygen.XXXXXX")
  chmod 0700 "$work"
  # openssl writes each key here before it is installed, so the directory goes
  # away on every exit path, not only the happy one.
  trap 'rm -rf "${work:?}"' EXIT

  printf 'Generating into %s (broker host %s)\n' "$dir" "$BROKER_HOST"

  # --- CA. pathlen:0, so it can issue these leaves and nothing below them.
  if [ ! -e "$ca_d/ca.key" ]; then
    openssl req -x509 -new -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -noenc -sha256 \
      -days "$CA_DAYS" -subj '/CN=tm8 vault mTLS CA' \
      -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
      -addext 'keyUsage=critical,keyCertSign,cRLSign' \
      -keyout "$ca_d/ca.key" -out "$ca_d/ca.crt"
    chmod 0600 "$ca_d/ca.key"; chmod 0644 "$ca_d/ca.crt"
    ok "CA written to $ca_d/ca.crt"
  else
    ok "CA already present, kept: $ca_d/ca.crt"
  fi

  # --- broker listener certificate: serverAuth, plus the loopback addresses so
  # either an https://NAME or an https://127.0.0.1 broker URL validates.
  cat > "$work/broker.ext" <<EXT
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:${BROKER_HOST},IP:127.0.0.1,IP:0:0:0:0:0:0:0:1
EXT
  openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -noenc -sha256 \
    -subj "/CN=${BROKER_HOST}" -keyout "$work/broker-tls.key" -out "$work/broker.csr"
  openssl x509 -req -in "$work/broker.csr" -CA "$ca_d/ca.crt" -CAkey "$ca_d/ca.key" \
    -CAcreateserial -days "$DAYS" -sha256 -extfile "$work/broker.ext" \
    -out "$work/broker-tls.crt"
  install -m 0600 "$work/broker-tls.key" "$broker_d/broker-tls.key"
  install -m 0640 "$work/broker-tls.crt" "$broker_d/broker-tls.crt"
  install -m 0640 "$ca_d/ca.crt" "$broker_d/ca.crt"
  ok "broker listener certificate for $BROKER_HOST"

  # --- relay client certificate: clientAuth. The broker pins its SHA-256, so the
  # name in it is for operators, not for authentication.
  cat > "$work/relay.ext" <<'EXT'
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=clientAuth
subjectAltName=DNS:tm8-vault-relay
EXT
  openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -noenc -sha256 \
    -subj '/CN=tm8-vault-relay' -keyout "$work/relay-tls.key" -out "$work/relay.csr"
  openssl x509 -req -in "$work/relay.csr" -CA "$ca_d/ca.crt" -CAkey "$ca_d/ca.key" \
    -CAcreateserial -days "$DAYS" -sha256 -extfile "$work/relay.ext" \
    -out "$work/relay-tls.crt"
  install -m 0600 "$work/relay-tls.key" "$relay_d/relay-tls.key"
  install -m 0640 "$work/relay-tls.crt" "$relay_d/relay-tls.crt"
  install -m 0640 "$ca_d/ca.crt" "$relay_d/ca.crt"
  ok 'relay client certificate'

  # --- relay signing key: PKCS#8 Ed25519 for the relay, SPKI public half for the
  # broker. loadAttestationPublicKey() accepts exactly these encodings.
  openssl genpkey -algorithm ed25519 -out "$work/relay-sign.key"
  openssl pkey -in "$work/relay-sign.key" -pubout -out "$work/relay-sign.pub"
  install -m 0600 "$work/relay-sign.key" "$relay_d/relay-sign.key"
  install -m 0640 "$work/relay-sign.pub" "$broker_d/relay-sign.pub"
  ok 'relay Ed25519 signing key: private to the relay, public half to the broker'

  rm -rf "${work:?}"
  trap - EXIT

  if [ "$CHOWN" -eq 1 ]; then
    if [ "$(id -u)" -ne 0 ]; then
      printf 'vault-keygen: not root, cannot set owners. Re-run as root, or pass --no-chown.\n' >&2
      exit 1
    fi
    chown root:root "$ca_d" "$ca_d/ca.key" "$ca_d/ca.crt"
    chown -R "$BROKER_USER:$BROKER_USER" "$broker_d"
    chown -R "$RELAY_USER:$RELAY_USER" "$relay_d"
    ok "owners set: broker half $BROKER_USER, relay half $RELAY_USER, CA root"
  else
    note 'skip' 'chown (--no-chown): the modes are right, the owners are not'
  fi
}

# ---------------------------------------------------------------- check
# Verifies what the relay and the broker verify at boot and nothing more: the
# modes and owners they refuse on, R2 on the relay's paths, and the R8 rules.
check() {
  local dir=${1:?} ca_d broker_d relay_d probe parent real pmode here
  ca_d=$(ca_dir "$dir"); broker_d=$(broker_dir "$dir"); relay_d=$(relay_dir "$dir")

  printf 'Checking %s\n' "$dir"

  expect() { # path expected-mode expected-owner kind
    local path=$1 want=$2 who=$3 kind=$4 got_mode got_owner
    if [ "$kind" = dir ] && [ ! -d "$path" ]; then bad "missing directory: $path"; return; fi
    if [ "$kind" != dir ] && [ ! -e "$path" ]; then bad "missing: $path"; return; fi
    got_mode=$(stat -c '%a' "$path" 2>/dev/null || echo '?')
    got_owner=$(stat -c '%U' "$path" 2>/dev/null || echo '?')
    # stat prints 700, not 0700: compare the values, not the spelling.
    if [ "$got_mode" = '?' ] || [ "$((8#$got_mode))" -ne "$((8#$want))" ]; then
      bad "$path is mode $got_mode, must be $want"
    else ok "$path mode $want"; fi
    if [ "$who" != '-' ] && [ "$CHOWN" -eq 1 ] && [ "$got_owner" != "$who" ]; then
      bad "$path is owned by $got_owner, must be $who"
    fi
  }

  expect "$ca_d"     0700 root           dir
  expect "$broker_d" 0700 "$BROKER_USER" dir
  expect "$relay_d"  0700 "$RELAY_USER"  dir
  expect "$ca_d/ca.key"             0600 root           file
  expect "$broker_d/broker-tls.key" 0600 "$BROKER_USER" file
  expect "$broker_d/broker-tls.crt" 0640 "$BROKER_USER" file
  expect "$broker_d/ca.crt"         0640 "$BROKER_USER" file
  expect "$broker_d/relay-sign.pub" 0640 "$BROKER_USER" file
  expect "$relay_d/relay-tls.key"   0600 "$RELAY_USER"  file
  expect "$relay_d/relay-tls.crt"   0640 "$RELAY_USER"  file
  expect "$relay_d/ca.crt"          0640 "$RELAY_USER"  file
  expect "$relay_d/relay-sign.key"  0600 "$RELAY_USER"  file

  # R2: canonical path, and nothing group- or other-writable above it up to /.
  local r2=0
  for probe in "$relay_d/relay-tls.key" "$relay_d/relay-tls.crt" "$relay_d/ca.crt" "$relay_d/relay-sign.key"; do
    [ -e "$probe" ] || continue
    real=$(readlink -f "$probe")
    if [ "$real" != "$probe" ]; then bad "R2: $probe is not canonical (resolves to $real)"; r2=1; continue; fi
    parent=$(dirname "$probe")
    while :; do
      pmode=$(stat -c '%a' "$parent" 2>/dev/null || echo '?')
      # Group- or other-writable fails unless the sticky bit is set (4 digits).
      case "$pmode" in
        [0-7][0-7][2367][0-7]|[0-7][0-7][0-7][2367]) : ;;
        [0-7][2367][0-7]|[0-7][0-7][2367])
          bad "R2: $parent is mode $pmode: group or other writable"; r2=1 ;;
      esac
      [ "$parent" = '/' ] && break
      parent=$(dirname "$parent")
    done
  done
  [ "$r2" -eq 0 ] && ok 'R2: relay paths are canonical with no writable directory above them'

  # R8 and the Ed25519 pairing, checked the way the code checks them, plus a real
  # TLS 1.3 mutual handshake between this exact material.
  here=$(cd "$(dirname "$0")" && pwd)
  if command -v node >/dev/null && [ -f "$here/selftest.mjs" ] && [ -e "$relay_d/relay-tls.crt" ]; then
    if node "$here/selftest.mjs" "$relay_d" "$broker_d" "$BROKER_HOST"; then
      ok 'R8, the Ed25519 pairing and a mutual TLS 1.3 handshake all pass'
    else
      bad 'R8 or the mutual handshake FAILED (output above)'
    fi
  elif ! command -v node >/dev/null; then
    note 'skip' 'node not available: R8 and the handshake not verified'
  elif [ ! -f "$here/selftest.mjs" ]; then
    note 'skip' "selftest.mjs is not next to this script: R8 not verified"
  fi

  # The pin and the rotation fingerprints: all three are hashes of public material.
  if [ -e "$relay_d/relay-tls.crt" ]; then
    printf '\nEnv line for the broker drop-in:\n'
    printf '  TM8_VAULT_RELAY_CLIENT_CERT_SHA256=%s\n' \
      "$(openssl x509 -in "$relay_d/relay-tls.crt" -outform DER | sha256sum | cut -d' ' -f1)"
    printf '\nFor TM8_VAULT_RETIRED_KEY_SHA256 when these keys are retired (not before):\n'
    printf '  relay signing key: %s\n' \
      "$(openssl pkey -in "$relay_d/relay-sign.key" -pubout -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)"
    printf '  relay TLS key:     %s\n' \
      "$(openssl pkey -in "$relay_d/relay-tls.key" -pubout -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)"
  fi

  if [ "$fails" -gt 0 ]; then
    printf '\n%d check(s) failed.\n' "$fails" >&2
    return 1
  fi
  printf '\nAll checks passed.\n'
}

# ---------------------------------------------------------------- selftest
selftest() {
  local root
  root=$(mktemp -d "${TMPDIR:-/tmp}/vault-keygen-selftest.XXXXXX")
  trap 'rm -rf "${root:?}"' EXIT
  printf 'Self-test in %s (nothing outside it is touched)\n\n' "$root"
  CHOWN=0
  FORCE=1
  generate "$root/vault"
  printf '\n'
  check "$root/vault"
}

case "$MODE" in
  generate) generate "$DIR"; printf '\n'; check "$DIR" ;;
  check)    check "$DIR" ;;
  selftest) selftest ;;
esac
