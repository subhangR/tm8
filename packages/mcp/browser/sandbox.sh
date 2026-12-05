#!/usr/bin/env bash
# tm8 per-task sandboxed browser: the pinned @playwright/mcp@0.0.86 server AND the headless Chromium
# it drives run inside ONE gVisor container per task. Spawned by tm8-browser-guard, never by an
# agent directly: the guard is the agent-facing MCP server, this is its upstream.
#
# Same boundary as the installed connector launcher (doc 01a22588-060f): runsc, --cap-drop ALL,
# no-new-privileges, this user's uid, read-only rootfs, tmpfs /tmp, memory/cpu/pids caps, bridge
# network, no published ports, package mounted read-only, file:// blocked, --no-webmcp.
# Added per task:
#   --out <dir>        the ONLY writable host path (step screenshots, snapshots) -> /out
#   --egress <args>    newline-separated Chromium switches from chromiumEgressArgs(): a dead proxy
#                      that only allowlisted hosts bypass + resolver rules that fail every other
#                      name. This is the in-browser egress allowlist (sub-resources, fetch, WS, IPs).
#   --storage-state <file>  OPT-IN shared cookies; mounted read-only. Default: empty profile.
#
# stdout is the MCP stdio channel: only the MCP server writes there; everything else is stderr.
set -euo pipefail

BROWSER_MCP_HOME="${TM8_BROWSER_MCP_HOME:-/home/tm8/tools/browser-mcp}"
IMAGE='mcr.microsoft.com/playwright@sha256:06a9939e57531807f8d5fd76ce44b53165ffb7d7501d87ab10e285c20b1e971f'
CHROME='/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell'

OUT='' EGRESS='' STATE=''
while [ $# -gt 0 ]; do
  case "$1" in
    --out) OUT="$2"; shift 2 ;;
    --egress) EGRESS="$2"; shift 2 ;;
    --storage-state) STATE="$2"; shift 2 ;;
    *) echo "sandbox.sh: unknown argument $1" >&2; exit 2 ;;
  esac
done
[ -n "$OUT" ] && [ -d "$OUT" ] || { echo "sandbox.sh: --out <existing dir> is required" >&2; exit 2; }
[ -n "$EGRESS" ] || { echo "sandbox.sh: --egress is required; there is no allow-all browser" >&2; exit 2; }
[ -d "$BROWSER_MCP_HOME/node_modules/@playwright/mcp" ] || { echo "sandbox.sh: pinned @playwright/mcp not found under $BROWSER_MCP_HOME" >&2; exit 2; }

NAME="tm8-browser-task-$$-$(date +%s)"
STATE_MOUNT=()
MCP_EXTRA=''
if [ -n "$STATE" ]; then
  [ -f "$STATE" ] || { echo "sandbox.sh: --storage-state file not found" >&2; exit 2; }
  STATE_MOUNT=(-v "$STATE:/in/storage-state.json:ro")
  MCP_EXTRA='--storage-state /in/storage-state.json'
fi

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; kill %1 2>/dev/null || true; }
trap cleanup EXIT
trap 'exit 143' INT TERM HUP

# Runs inside the container. EGRESS arrives as an env var, one switch per line.
# shellcheck disable=SC2016
CONTAINER_MAIN='
mapfile -t EGRESS_ARGS <<<"$EGRESS"
cdp_up() { node -e "require(\"http\").get(\"http://127.0.0.1:9222/json/version\",r=>process.exit(r.statusCode===200?0:1)).on(\"error\",()=>process.exit(1))"; }
"$CHROME" --headless --no-sandbox --disable-gpu --disable-dev-shm-usage \
  --user-data-dir=/tmp/profile --remote-debugging-port=9222 \
  --disable-background-networking --disable-component-update --disable-sync \
  --disable-default-apps --disable-domain-reliability --disable-breakpad \
  --disable-features=OptimizationHints,MediaRouter,Translate,AutofillServerCommunication \
  --metrics-recording-only --no-pings --no-first-run --no-default-browser-check \
  "${EGRESS_ARGS[@]}" \
  about:blank </dev/null >/dev/null 2>/tmp/chrome.log &
for _ in $(seq 1 60); do cdp_up && break; sleep 0.5; done
cdp_up || { echo "sandbox: Chromium did not start" >&2; cat /tmp/chrome.log >&2; exit 2; }
echo "sandbox: Chromium up in gVisor with task egress allowlist" >&2
# shellcheck disable=SC2086
exec node /opt/browser-mcp/node_modules/@playwright/mcp/cli.js \
  --cdp-endpoint http://127.0.0.1:9222 --output-dir /out --no-webmcp $MCP_EXTRA
'

docker run -i --rm --init --name "$NAME" \
  --runtime runsc \
  --user "$(id -u):$(id -g)" \
  --cap-drop ALL --security-opt no-new-privileges \
  --read-only --tmpfs /tmp:rw,size=512m \
  --shm-size 1g --memory 3g --cpus 2 --pids-limit 1024 \
  --network bridge \
  -e HOME=/tmp -e CHROME="$CHROME" -e EGRESS="$EGRESS" -e MCP_EXTRA="$MCP_EXTRA" -e PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
  -v "$BROWSER_MCP_HOME/node_modules:/opt/browser-mcp/node_modules:ro" \
  -v "$OUT:/out:rw" \
  "${STATE_MOUNT[@]}" \
  --entrypoint bash \
  "$IMAGE" -c "$CONTAINER_MAIN" <&0 &
# A waited background job, so a TERM to this script runs the trap at once instead of after docker.
wait $!
