/**
 * THE CONFIG REGISTRY — every knob that shapes tm8's behaviour, in one place.
 *
 * Settings → Configs renders whatever `spaces.configs` answers, and that
 * answer is built from this file alone. A new knob is one entry here; there is
 * no list in the UI to keep in step.
 *
 * Five families:
 *   - NODE_ENV    — read by the server process (server + execution run in it).
 *                   Node-admin only on the wire; a secret is presence-only.
 *   - CLI_ENV     — read by the `tm8` CLI in the caller's own shell. The server
 *                   cannot see those values, so it reports the definition only.
 *   - TEAMMATE_KNOBS — per-teammate launch settings: persona
 *                   `capabilities.launch.*` and the teammate row, under the node
 *                   env that outranks them.
 *   - PROFILE_KNOBS  — per-interaction-profile values, against the core default.
 *   - CODE_CONSTANTS — policy that only a code change moves. `read` imports the
 *                   real constant; it is never a copy.
 *
 * Every entry names its FILE (`definedIn`), never a line: `locate.ts` finds the
 * line from source, so an edit above a knob in a busy file cannot make this
 * registry stale. `test/configs/registry.test.ts` fails when a knob no longer
 * resolves to a line that names it. The same suite fails when a
 * `env.TM8_*` read appears in a package source without an entry here or on
 * `NOT_CONFIG_ENV` below.
 */
import {
  AUTHORED_HEADER_LIMITS,
  CONTEXT_FLOOR_DEFAULTS,
  FILE_MAX_SIZE_BYTES_DEFAULT,
  HEADER_WHEN_TO_USE_BACKSTOP_CHARS,
  SPAWN_SELECTION_GROUP_LIMIT,
} from '@tm8/contract';
import type { ConfigChangeRoute } from '@tm8/contract';
import { DISPATCHER_ROSTER_READ_MAX, LANE_BUNDLED_SKILLS_OFF, LANE_SKILLS_ALWAYS_ON, MINIMAL_MCP_CONFIG } from '@tm8/execution';
import { ACCEPTANCE_MANIFEST_MAX, ATTACHMENT_MANIFEST_MAX, BYTE_BUDGETS, INDEX_DERIVED_HEADER_CHARS, LINKED_MANIFEST_MAX } from '@tm8/prompt';

import { LINKED_ROW_CAP } from '../facade/execution-handlers.js';
import {
  CLIPBOARD_IMAGE_MIME_TYPES,
  CLIPBOARD_MAX_BYTES_DEFAULT,
  CLIPBOARD_RETENTION_DAYS_DEFAULT,
} from '../files/clipboard-store.js';
import { MCP_AUDIT_RETENTION_DAYS_DEFAULT } from '../scheduler/jobs/mcp-audit-retention.js';
import { EVENT_RETENTION_DAYS_DEFAULT, VERSION_RETENTION_DAYS_DEFAULT } from '../scheduler/jobs/retention-sweeps.js';
import { DEFAULT_AUTH_RATE_LIMITS, RATE_LIMITED_AUTH_OPS } from '../http/auth-rate-limit.js';
import { DEFAULT_STYLE_RATE_LIMITS } from '../http/style-rate-limit.js';
import { DEFAULT_MOBILE_APP_ID } from '../http/well-known.js';
import { CANDIDATE_LIMIT, TEXT_LIMIT } from '../jev/candidates.js';
import { CRITICAL_SCORE } from '../jev/groups.js';

export interface EnvKnob {
  name: string;
  group: string;
  summary: string;
  /** Text of the value used when the variable is unset; `null` when there is none. */
  default: string | null;
  /** The defining file, from the repo root. The line is resolved from source (`locate.ts`). */
  definedIn: string;
  /** Credentials and keys: reported as present/absent, never as a value. */
  secret?: boolean;
}

export interface CodeConstant {
  name: string;
  group: string;
  summary: string;
  /** The defining file; the line is found by the constant's own declaration. */
  definedIn: string;
  /** The live value, imported from where it is defined. */
  read: () => unknown;
}

/** A per-subject knob: its value is resolved per teammate or per profile. */
export interface SubjectKnob {
  name: string;
  summary: string;
  default: string | null;
  /** The defining file. The line is found by the knob's last path segment unless `anchor` is given. */
  definedIn: string;
  /** An exact substring of the defining line, for a knob its own name cannot locate. */
  anchor?: string;
  change: ConfigChangeRoute;
  /**
   * What of the stored value may be shown. A value that can carry credentials
   * (an MCP server's headers or env) is reduced here, server-side, before it
   * is serialized.
   */
  display?: (value: unknown) => unknown;
}

const CONFIG = 'packages/server/src/http/config.ts';
const SIDECAR = 'packages/server/src/sidecar/config.ts';
const DESKTOP = 'packages/server/src/desktop.ts';
const MANIFEST = 'packages/execution/src/spawn/manifest.ts';
const SPAWN = 'packages/execution/src/spawn/SpawnService.ts';
const EXEC_HANDLERS = 'packages/server/src/facade/execution-handlers.ts';
const MAIN = 'packages/server/src/main.ts';
const TRANSCRIBE = 'packages/server/src/bridges/runtime/transcribe.ts';
const SLACK_RUNTIME = 'packages/server/src/bridges/runtime/slack-runtime.ts';
const NODE_KEYS = 'packages/server/src/facade/services/w2/space-credential-catalog.ts';
const DOCTOR = 'packages/cli/src/commands/doctor.ts';
const VAULT = 'packages/server/src/vault/config.ts';
const VAULT_GATE = 'packages/server/src/vault/agent-isolation.ts';
const SEARCH = 'packages/server/src/search/config.ts';

export const NODE_ENV: readonly EnvKnob[] = [
  // ── Network & access ──────────────────────────────────────────────────
  { name: 'TM8_ENV', group: 'Network & access', summary: 'dev or prod. Picks the default data directory and, in prod, requires an https public origin.', default: 'dev', definedIn: CONFIG },
  { name: 'TM8_BIND', group: 'Network & access', summary: 'Address the server binds. Loopback only; publish through a TLS reverse proxy.', default: '127.0.0.1', definedIn: CONFIG },
  { name: 'TM8_PORT', group: 'Network & access', summary: 'Port the server listens on.', default: '4610', definedIn: CONFIG },
  { name: 'TM8_PUBLIC_ORIGIN', group: 'Network & access', summary: 'Origin a browser reaches this node at, when it differs from the bind address. Used for the first-run claim link.', default: null, definedIn: CONFIG },
  { name: 'TM8_ALLOWED_HOSTNAMES', group: 'Network & access', summary: 'Extra Host header names accepted (comma-separated).', default: null, definedIn: CONFIG },
  { name: 'TM8_ALLOWED_ORIGINS', group: 'Network & access', summary: 'Extra browser origins accepted (comma-separated).', default: null, definedIn: CONFIG },
  { name: 'TM8_NODE_MODE', group: 'Network & access', summary: 'single: a loopback caller is the owner. multi: everyone signs in.', default: 'single', definedIn: CONFIG },
  { name: 'TM8_BROWSER_SIMPLE', group: 'Network & access', summary: 'Set to 1 for the sandboxed local browser in authenticated WhatsApp runtime chats. Requires the requester/restart host; website JavaScript runs and ordinary forms submit freely, while paying/checkout stays with the user and only public destinations are reachable. Legacy or unbound sessions refuse.', default: 'off', definedIn: 'packages/execution/src/spawn/general-browser.ts' },
  { name: 'TM8_BROWSER_CAPTURE_ORIGIN', group: 'Network & access', summary: 'Optional no-save entry origin for the browser requester. Must exactly match the existing HTTPS TM8_PUBLIC_ORIGIN; otherwise capture remains unavailable. Requires a signed-in requester browser session.', default: null, definedIn: 'packages/server/src/main.ts' },
  { name: 'TM8_BROWSER_HEADED', group: 'Network & access', summary: 'Set to 1 (with TM8_BROWSER_DISPLAY) to run the SIMPLE browser as normal headed Chrome on a virtual display (Xvfb). Default flags, no user-agent or fingerprint change; every guard is unchanged. Off: headless.', default: 'off', definedIn: 'packages/execution/src/spawn/general-browser.ts' },
  { name: 'TM8_BROWSER_DISPLAY', group: 'Network & access', summary: 'X display for TM8_BROWSER_HEADED, e.g. :99 from `Xvfb :99`. Anything but :N leaves the browser headless.', default: null, definedIn: 'packages/execution/src/spawn/general-browser.ts' },
  { name: 'TM8_BROWSER_EXECUTABLE_PATH', group: 'Network & access', summary: 'Optional absolute matching Chromium executable path for SIMPLE browser mode. Unset uses the pinned playwright-core executable path.', default: null, definedIn: 'packages/mcp/src/browser/simple-cli.ts' },
  { name: 'TM8_GENERAL_BROWSER_NODE_CONFIG', group: 'Network & access', summary: 'Absolute owner-only node config for the approved remote lease broker. Read only with both general browser flags on; broker credentials never enter agent descriptors.', default: null, definedIn: 'packages/server/src/bridges/general-browser-provider.ts', secret: true },
  { name: 'TM8_GENERAL_BROWSER', group: 'Network & access', summary: 'Set to 1 to permit the trusted remote browser capability provider. Requires the read-only flag and authenticated scoped configuration; no local Chromium fallback.', default: 'off', definedIn: 'packages/execution/src/spawn/general-browser.ts' },
  { name: 'TM8_GENERAL_BROWSER_READONLY', group: 'Network & access', summary: 'Set to 1 with TM8_GENERAL_BROWSER for approved public HTTPS navigation, snapshots and screenshots. Input and mutation tools remain unavailable.', default: 'off', definedIn: 'packages/execution/src/spawn/general-browser.ts' },
  { name: 'TM8_BROWSE_CHAT', group: 'Network & access', summary: 'Set to 1 with all seat fixture gates to permit the browsing conversation controller; not live activation.', default: 'off', definedIn: 'packages/contract/src/seat-change.ts' },
  { name: 'TM8_WHATSAPP_SEAT_AGENT', group: 'Network & access', summary: 'Set to 1 with browsing, fixture mode and bridge asks for the authenticated WhatsApp seat fixture provider. No airline account access.', default: 'off', definedIn: 'packages/contract/src/seat-change.ts' },
  { name: 'TM8_BROWSE_MODE', group: 'Network & access', summary: 'off disables browsing. fixture permits local synthetic tests; server routes refuse until owner authentication is available.', default: 'off', definedIn: 'packages/server/src/browse/routes.ts' },
  { name: 'TM8_REMOTE_SPACE_LINKS', group: 'Network & access', summary: 'W9c: space links across servers. On: a link to a space on another server forwards spaceLinks.invoke over HTTPS, spaceLinks.inbound.grant works, and this node answers /link/v1/claim|invoke|revoke. Off (default): today\'s behaviour, remote links refuse space_link_remote_disabled. Read once at boot.', default: 'off', definedIn: CONFIG },
  { name: 'TM8_REMOTE_SPACE_LINKS_ALLOW_LOOPBACK', group: 'Network & access', summary: 'DEV ONLY. Lets the remote-link client reach a server whose base URL is plain http(s) on a loopback address, so two servers on one machine can link. Every other target still goes through the SSRF-guarded HTTPS client.', default: 'off', definedIn: CONFIG },
  { name: 'TM8_SPACE_SESSIONS', group: 'Network & access', summary: 'off | agents | enforce. agents pins agent tokens to their session\'s space (226/227); enforce also refuses a human gate session (no space) everything but spaces.list, auth.* and node admin until it calls auth.space.enter (W3). Every mode but off binds a human session auth.space.enter pinned. Read once at boot.', default: 'agents', definedIn: CONFIG },
  { name: 'TM8_DISABLE_AUTO_OWNER', group: 'Network & access', summary: 'Turns off the loopback auto-owner arm. Implied by multi.', default: 'false', definedIn: CONFIG },
  { name: 'TM8_MAX_BODY_BYTES', group: 'Network & access', summary: 'Request body cap; larger bodies answer 413.', default: String(8 * 1024 * 1024), definedIn: CONFIG },
  { name: 'TM8_IDEMPOTENCY_ENABLED', group: 'Network & access', summary: 'Command-ledger replay and dedup. Off only for a local loop.', default: 'true', definedIn: CONFIG },
  { name: 'TM8_AUTH_MAX_ATTEMPTS', group: 'Network & access', summary: 'Auth attempts per client per window.', default: String(DEFAULT_AUTH_RATE_LIMITS.maxAttemptsPerClient), definedIn: CONFIG },
  { name: 'TM8_AUTH_ATTEMPT_WINDOW_MS', group: 'Network & access', summary: 'Window for the per-client auth attempt count.', default: String(DEFAULT_AUTH_RATE_LIMITS.attemptWindowMs), definedIn: CONFIG },
  { name: 'TM8_AUTH_MAX_FAILURES', group: 'Network & access', summary: 'Consecutive auth failures per principal before refusal.', default: String(DEFAULT_AUTH_RATE_LIMITS.maxFailuresPerPrincipal), definedIn: CONFIG },
  { name: 'TM8_AUTH_FAILURE_WINDOW_MS', group: 'Network & access', summary: 'Window for the per-principal failure count.', default: String(DEFAULT_AUTH_RATE_LIMITS.failureWindowMs), definedIn: CONFIG },
  { name: 'TM8_STYLE_EDIT_MAX', group: 'Network & access', summary: 'Style edits (personal create/update/delete, pull) per identity per minute; 0 disables.', default: String(DEFAULT_STYLE_RATE_LIMITS.editPerMinute), definedIn: CONFIG },
  { name: 'TM8_STYLE_EDIT_BURST', group: 'Network & access', summary: 'Style edit burst per identity per 5 s; 0 disables.', default: String(DEFAULT_STYLE_RATE_LIMITS.editBurst), definedIn: CONFIG },
  { name: 'TM8_STYLE_PUBLISH_MAX', group: 'Network & access', summary: 'Style push/remove per identity per minute; 0 disables.', default: String(DEFAULT_STYLE_RATE_LIMITS.publishPerMinute), definedIn: CONFIG },
  { name: 'TM8_STYLE_PUBLISH_BURST', group: 'Network & access', summary: 'Style push/remove burst per identity per 10 s; 0 disables.', default: String(DEFAULT_STYLE_RATE_LIMITS.publishBurst), definedIn: CONFIG },
  { name: 'TM8_STYLE_RESOLVE_MAX', group: 'Network & access', summary: 'styles.resolve per identity per minute; 0 disables.', default: String(DEFAULT_STYLE_RATE_LIMITS.resolvePerMinute), definedIn: CONFIG },
  { name: 'TM8_STYLE_PREFS_MAX', group: 'Network & access', summary: 'Style preference writes per identity per minute; 0 disables.', default: String(DEFAULT_STYLE_RATE_LIMITS.prefsPerMinute), definedIn: CONFIG },
  { name: 'TM8_STYLE_DEFAULT_MAX', group: 'Network & access', summary: 'Space default-style writes per space per minute; 0 disables.', default: String(DEFAULT_STYLE_RATE_LIMITS.defaultPerMinute), definedIn: CONFIG },
  { name: 'TM8_UI_DIR', group: 'Network & access', summary: 'Built web UI bundle served for non-/v2 paths. Unset in dev, where Vite serves the UI.', default: null, definedIn: CONFIG },
  { name: 'TM8_MOBILE_APP_ID', group: 'Network & access', summary: 'iOS bundle id and Android package name of the phone app that /.well-known/apple-app-site-association and assetlinks.json vouch for.', default: DEFAULT_MOBILE_APP_ID, definedIn: CONFIG },
  { name: 'TM8_MOBILE_APPLE_TEAM_ID', group: 'Network & access', summary: 'Apple Developer Team ID that signs the phone app. Unset: /.well-known/apple-app-site-association answers 404.', default: null, definedIn: CONFIG },
  { name: 'TM8_MOBILE_ANDROID_CERT_SHA256', group: 'Network & access', summary: 'SHA-256 fingerprints of the certificates that sign the Android app (comma-separated AA:BB:…). Unset: /.well-known/assetlinks.json answers 404.', default: null, definedIn: CONFIG },

  // ── Storage & database ───────────────────────────────────────────────
  { name: 'TM8_DATABASE_URL', group: 'Storage & database', summary: 'Postgres connection string for the graph.', default: null, definedIn: CONFIG, secret: true },
  { name: 'TM8_DELIVERY_DATABASE_URL', group: 'Storage & database', summary: 'Separate Postgres connection for message delivery.', default: null, definedIn: MAIN, secret: true },
  { name: 'TM8_OWNER_DATABASE_URL', group: 'Storage & database', summary: 'Owner connection for the one owner-only write at start (node policy), when the app role is not the owner. The desktop app sets it.', default: 'TM8_DATABASE_URL', definedIn: MAIN, secret: true },
  { name: 'TM8_DB_POOL_MAX', group: 'Storage & database', summary: 'Postgres pool size — the node\'s read concurrency.', default: '8', definedIn: CONFIG },
  { name: 'TM8_DB_STATEMENT_TIMEOUT_MS', group: 'Storage & database', summary: 'Per-statement timeout.', default: '12000', definedIn: CONFIG },
  { name: 'TM8_DATA_DIR', group: 'Storage & database', summary: 'Server-owned state root.', default: '~/.tm8 (prod) or ~/.tm8-dev (dev)', definedIn: CONFIG },
  { name: 'TM8_FILE_MAX_SIZE_BYTES', group: 'Storage & database', summary: 'Per-blob ceiling for file grants, the file service and the blob store.', default: String(FILE_MAX_SIZE_BYTES_DEFAULT), definedIn: CONFIG },
  { name: 'TM8_CLIPBOARD_DIR', group: 'Storage & database', summary: 'Where pasted clipboard images land; exported to every agent.', default: '<data dir>/clipboard', definedIn: CONFIG },
  { name: 'TM8_CLIPBOARD_MAX_BYTES', group: 'Storage & database', summary: 'Per-image ceiling for a clipboard paste.', default: String(CLIPBOARD_MAX_BYTES_DEFAULT), definedIn: CONFIG },
  { name: 'TM8_CLIPBOARD_RETENTION_DAYS', group: 'Storage & database', summary: 'Days a clipboard bucket survives (0 = keep).', default: String(CLIPBOARD_RETENTION_DAYS_DEFAULT), definedIn: CONFIG },
  { name: 'TM8_MCP_AUDIT_RETENTION_DAYS', group: 'Storage & database', summary: 'Days an MCP call audit row survives (0 = keep).', default: String(MCP_AUDIT_RETENTION_DAYS_DEFAULT), definedIn: CONFIG },
  { name: 'TM8_EVENT_RETENTION_DAYS', group: 'Storage & database', summary: 'Days an event of the change log survives (at least 7, 0 = keep). Merges and closings of pull requests are always kept.', default: String(EVENT_RETENTION_DAYS_DEFAULT), definedIn: CONFIG },
  { name: 'TM8_VERSION_RETENTION_DAYS', group: 'Storage & database', summary: 'Days an old version of an item survives (at least 7, 0 = keep). The newest 50 of each item and every approved version are always kept.', default: String(VERSION_RETENTION_DAYS_DEFAULT), definedIn: CONFIG },
  { name: 'TM8_BACKUP_STATUS_FILE', group: 'Storage & database', summary: 'One line that begins with OK or FAILED: how the last nightly copy of the database went. tm8 warns whoever runs the server when it failed, or when the file is older than 26 hours. No such file: no warning.', default: '/data/backups/tm8-nightly/STATUS', definedIn: 'packages/server/src/telemetry/warnings.ts' },
  { name: 'TM8_PG_PORT', group: 'Storage & database', summary: 'Port of the bundled Postgres sidecar.', default: '5442', definedIn: SIDECAR },
  { name: 'TM8_PG_APP_ROLE', group: 'Storage & database', summary: 'Role the server connects as.', default: 'tm8_app', definedIn: SIDECAR },
  { name: 'TM8_PG_DATABASE', group: 'Storage & database', summary: 'Sidecar database name.', default: 'tm8', definedIn: SIDECAR },
  { name: 'TM8_PG_SUPERUSER', group: 'Storage & database', summary: 'Sidecar superuser (migrations).', default: 'tm8', definedIn: SIDECAR },
  { name: 'TM8_REPO_ROOT', group: 'Storage & database', summary: 'Checkout the sidecar reads migrations from.', default: 'the running checkout', definedIn: SIDECAR },
  { name: 'TM8_PG_BIN_DIR', group: 'Storage & database', summary: 'Postgres binaries the sidecar runs.', default: 'discovered on PATH', definedIn: SIDECAR },
  { name: 'TM8_PG_SOCKET_DIR', group: 'Storage & database', summary: 'Directory the sidecar Postgres binds its unix socket in. Falls back under $TMPDIR when the path would exceed sun_path.', default: '<dataDir>/run', definedIn: SIDECAR },
  { name: 'TM8_PG_LISTEN_ADDRESSES', group: 'Storage & database', summary: 'TCP addresses the sidecar Postgres listens on; empty for a socket-only node (the desktop app).', default: '127.0.0.1', definedIn: SIDECAR },
  { name: 'TM8_DESKTOP', group: 'Storage & database', summary: 'Set to 1 by the desktop app (apps/desktop): the server starts its own bundled Postgres and reports readiness to the Electron shell.', default: null, definedIn: DESKTOP },
  { name: 'TM8_PG_LOCALE_PROVIDER', group: 'Storage & database', summary: 'initdb locale provider.', default: 'builtin', definedIn: 'packages/server/src/sidecar/cluster.ts' },
  { name: 'TM8_PG_LOCALE', group: 'Storage & database', summary: 'initdb locale.', default: 'C.UTF-8', definedIn: 'packages/server/src/sidecar/cluster.ts' },
  { name: 'TM8_PG_ENCODING', group: 'Storage & database', summary: 'initdb encoding.', default: 'UTF8', definedIn: 'packages/server/src/sidecar/cluster.ts' },
  { name: 'TM8_LOG_LEVEL', group: 'Storage & database', summary: 'Sidecar log level: error, warn, info or debug.', default: 'info', definedIn: 'packages/server/src/sidecar/log.ts' },

  // ── Lane launch ──────────────────────────────────────────────────────
  { name: 'TM8_AGENT_CMD', group: 'Lane launch', summary: 'Replaces the agent binary for every lane (an operator wrapper).', default: null, definedIn: MANIFEST, secret: true },
  { name: 'TM8_HARNESS_SURFACE', group: 'Lane launch', summary: 'minimal or inherit for every Claude lane. Outranks the persona setting.', default: 'minimal', definedIn: MANIFEST },
  { name: 'TM8_READ_HINTS', group: 'Lane launch', summary: 'Installs the large-read hint hook on every Claude lane. Outranks the persona setting.', default: 'off', definedIn: MANIFEST },
  { name: 'TM8_CONTEXT_INDEX', group: 'Lane launch', summary: 'Deprecated, no effect: every launch renders <context_index> (memories, skills, references, teammates with headers, trimmed per group) in place of <skills> (launch card v3, index always on).', default: 'unset (ignored; always on)', definedIn: 'packages/execution/src/spawn/context-index.ts' },
  { name: 'TM8_PERMISSION_MODE', group: 'Lane launch', summary: 'Permission mode for every lane that does not request an access mode. Outranks the persona.', default: 'auto', definedIn: MANIFEST },
  { name: 'TM8_REQUIRE_CODEX_SANDBOX', group: 'Lane launch', summary: 'Refuses a Codex lane whose sandbox cannot be verified (1).', default: 'off', definedIn: SPAWN },
  { name: 'TM8_AUTO_TRUST_WORKSPACE', group: 'Lane launch', summary: 'Pre-trusts a lane\'s worktree in the agent config so it starts without a trust prompt (false turns it off).', default: 'true', definedIn: 'packages/execution/src/spawn/workspace-trust.ts' },
  { name: 'TM8_LOST_SESSION_AFTER_MIN', group: 'Lane launch', summary: 'Minutes without a live process before an open session is marked lost.', default: '10', definedIn: 'packages/server/src/scheduler/jobs/lost-session-reaper.ts' },
  { name: 'TM8_SESSION_HOME_RETENTION_DAYS', group: 'Lane launch', summary: 'Days an ended session keeps its per-session homes (Codex home, space-key home). After that they are removed, and the session can no longer be resumed or its transcript read (0 = keep while resumable).', default: '0', definedIn: 'packages/server/src/scheduler/jobs/session-artifact-reclaim.ts' },
  { name: 'TM8_CODEX_HOME_RETENTION_DAYS', group: 'Lane launch', summary: 'Older name, Codex homes only: used when TM8_SESSION_HOME_RETENTION_DAYS is unset.', default: '0', definedIn: 'packages/server/src/scheduler/jobs/session-artifact-reclaim.ts' },
  { name: 'TM8_SESSION_HOSTS', group: 'Lane launch', summary: 'Sockets of the session hosts, with a * for the number. They hold the agents, so a restart of tm8 ends nobody. Unset, tm8 holds them itself and they end with it. End the hosts before you take it away (host-setup.sh does both), or tm8 starts a second one of each agent.', default: null, definedIn: MAIN },
  { name: 'TM8_TENANT_USERS', group: 'Lane launch', summary: 'A root-owned list of customers whose Spaces run as a system user of their own, each in a session host of its own (deploy/host/tm8-tenant@.service). Needs TM8_SESSION_HOSTS. In those Spaces terminals run there; agents, tool runs, logins, chats and program connectors are refused until they can run there too. Unset: no Space changes.', default: null, definedIn: MAIN },
  { name: 'TM8_SESSION_CAP', group: 'Lane launch', summary: 'Concurrent agent sessions this node runs.', default: '64', definedIn: EXEC_HANDLERS },
  { name: 'TM8_TERMINAL_CAP', group: 'Lane launch', summary: 'Concurrent human terminals this node runs.', default: '4', definedIn: EXEC_HANDLERS },
  { name: 'TM8_WORKTREE_CAP', group: 'Lane launch', summary: 'Concurrent worktree lanes (0 = unlimited).', default: '0', definedIn: EXEC_HANDLERS },
  { name: 'TM8_WORKTREE_POOL', group: 'Lane launch', summary: 'Warm worktree lanes kept checked out per project, so a launch skips its git checkout (0 = off, at most 8). They live in <dataDir>/worktrees-pool and never count as lanes.', default: '2', definedIn: EXEC_HANDLERS },
  { name: 'TM8_NODE_AGENT_LOGIN_CHECK', group: 'Lane launch', summary: 'Refuses a source=node spawn on a host with no claude/codex login, and answers Node admin\'s usable-login row (0 turns it off, for a node whose login the probe cannot see).', default: 'on', definedIn: EXEC_HANDLERS },
  { name: 'TM8_LAUNCH_BOOTSTRAP', group: 'Lane launch', summary: 'Seeds launchable personas and the current project at boot (0 turns it off).', default: 'on', definedIn: CONFIG },
  { name: 'TM8_PROJECT_DIR', group: 'Lane launch', summary: 'Project the launch bootstrap registers.', default: 'the server\'s working directory', definedIn: CONFIG },
  { name: 'TM8_PROJECT_ROOTS', group: 'Lane launch', summary: 'Directories offered when linking a project.', default: null, definedIn: 'packages/server/src/facade/services/w2/project-directories.ts' },
  { name: 'CLAUDE_CONFIG_DIR', group: 'Lane launch', summary: 'Claude Code config home a lane uses when no credential home is chosen.', default: '~/.claude', definedIn: SPAWN },
  { name: 'CODEX_HOME', group: 'Lane launch', summary: 'Codex config home a lane uses when no credential home is chosen; also scanned for skills.', default: '~/.codex', definedIn: SPAWN },
  { name: 'HERMES_HOME', group: 'Lane launch', summary: 'Hermes home scanned for skills.', default: null, definedIn: 'packages/server/src/skills/service.ts' },
  { name: 'CLAUDE_MANAGED_SETTINGS_DIR', group: 'Lane launch', summary: 'Claude Code managed-settings directory scanned for skills.', default: '/etc/claude-code', definedIn: 'packages/server/src/skills/service.ts' },
  { name: 'TM8_CHAT_SKILLS_DIR', group: 'Lane launch', summary: 'Skills plugin directory chat threads load.', default: null, definedIn: MAIN },
  { name: 'TM8_CHAT_IDLE_TIMEOUT_MS', group: 'Lane launch', summary: 'Total silence a chat turn tolerates from the agent before it is stopped. Does not apply while a tool runs.', default: '1800000', definedIn: CONFIG },
  { name: 'TM8_CHAT_TOOL_TIMEOUT_MS', group: 'Lane launch', summary: 'Silence a chat turn tolerates while one of the agent\'s tool calls is still running. Raised to the idle limit if set below it.', default: '1800000', definedIn: CONFIG },

  // ── Containers ───────────────────────────────────────────────────────
  { name: 'TM8_CONTAINERS', group: 'Containers', summary: 'Container runtime gate (off disables it).', default: 'on', definedIn: CONFIG },
  { name: 'TM8_CONTAINER_DATA_DIR', group: 'Containers', summary: 'Container state directory.', default: '<data dir>/containers', definedIn: CONFIG },
  { name: 'TM8_CONTAINER_PROVIDERS', group: 'Containers', summary: 'Enabled container providers.', default: 'docker,gvisor,android-emulator', definedIn: CONFIG },
  { name: 'TM8_CONTAINER_CAP', group: 'Containers', summary: 'Concurrent containers.', default: '4', definedIn: CONFIG },
  { name: 'TM8_CONTAINER_EXEC_CAP', group: 'Containers', summary: 'Concurrent container execs.', default: '8', definedIn: CONFIG },
  { name: 'TM8_CONTAINER_IMAGE_REGISTRY', group: 'Containers', summary: 'Registry container images are pulled from.', default: 'ghcr.io/subhangr/tm8', definedIn: CONFIG, secret: true },
  { name: 'TM8_CONTAINER_KEEP_FAILED', group: 'Containers', summary: 'Keeps failed containers for inspection.', default: 'false', definedIn: CONFIG },

  // ── Previews & voice ─────────────────────────────────────────────────
  { name: 'TM8_PREVIEW_ENABLED', group: 'Previews & voice', summary: 'Artifact preview server.', default: 'true', definedIn: CONFIG },
  { name: 'TM8_PREVIEW_FRAME_ANCESTORS', group: 'Previews & voice', summary: 'Extra origins allowed to frame previews.', default: null, definedIn: CONFIG },
  { name: 'TM8_PREVIEW_HOST', group: 'Previews & voice', summary: 'Preview server bind host.', default: 'derived from TM8_BIND', definedIn: CONFIG },
  { name: 'TM8_PREVIEW_PORT', group: 'Previews & voice', summary: 'Preview server port.', default: 'derived from TM8_PORT', definedIn: CONFIG },
  { name: 'TM8_PREVIEW_PUBLIC_ORIGIN', group: 'Previews & voice', summary: 'Origin browsers load previews from.', default: null, definedIn: CONFIG },
  { name: 'TM8_LIVEKIT_URL', group: 'Previews & voice', summary: 'LiveKit server for voice.', default: null, definedIn: CONFIG },
  { name: 'TM8_LIVEKIT_API_URL', group: 'Previews & voice', summary: 'Where this node asks LiveKit who is in a room, when that is another address than the one browsers use.', default: 'TM8_LIVEKIT_URL over http(s)', definedIn: CONFIG },
  { name: 'TM8_LIVEKIT_API_KEY', group: 'Previews & voice', summary: 'LiveKit API key.', default: null, definedIn: CONFIG, secret: true },
  { name: 'TM8_LIVEKIT_API_SECRET', group: 'Previews & voice', summary: 'LiveKit API secret.', default: null, definedIn: CONFIG, secret: true },

  // ── Bridges (398: the connector runtime sidecar) ─────────────────────
  { name: 'TM8_BRIDGE_RUNTIME_TOKEN_FILE', group: 'Bridges', summary: 'File the node writes the connector runtime\'s bridge_runtime bearer to (0600) and keeps fresh; set it to mint at boot.', default: null, definedIn: MAIN },
  { name: 'TM8_BRIDGE_RUNTIME_COMMAND', group: 'Bridges', summary: 'JSON argv of the connector runtime to start and supervise; unset, the deployment runs it.', default: null, definedIn: MAIN },
  { name: 'TM8_BRIDGE_RUNTIME_LABEL', group: 'Bridges', summary: 'Label of the runtime\'s session; one live token per label.', default: 'whatsapp-runtime', definedIn: MAIN },
  { name: 'TM8_BRIDGE_ASKS', group: 'Bridges', summary: 'Set to 1 to let agents ask a bridged member to choose, approve one exact action (a single-use token) through the existing bridge contract. Private one-time input in chat is disabled; secure capture requires a separate verified link. Off by default.', default: null, definedIn: MAIN },
  { name: 'TM8_BRIDGE_POST_APPROVALS', group: 'Bridges', summary: 'Set to 1 to let the campaign-post tool send a post card to a bridged WhatsApp group and schedule the post once a code-linked person the Buffer key owner allows replies approve to that card. Off by default.', default: null, definedIn: MAIN },
  { name: 'TM8_BRIDGE_RUNTIME_CWD', group: 'Bridges', summary: 'Working directory the supervised runtime command starts in.', default: null, definedIn: MAIN },
  { name: 'TM8_SLACK_RUNTIME', group: 'Bridges', summary: 'Set to 1 to run and supervise the Slack connector runtime from this checkout (integrations/slack-bridge, `node --import tsx src/runtime-main.ts`); needs `npm ci` in that directory once.', default: null, definedIn: SLACK_RUNTIME },
  { name: 'TM8_SLACK_RUNTIME_TOKEN_FILE', group: 'Bridges', summary: 'File the node writes the Slack runtime\'s bridge_runtime bearer to and keeps fresh. Set alone, the deployment runs the runtime (a container) and the node only mints. Keep it in a directory of its own: a container mounts that directory, since each mint replaces the file.', default: '<TM8_DATA_DIR>/bridges/slack-runtime-secrets/runtime.token', definedIn: SLACK_RUNTIME },
  { name: 'TM8_SLACK_RUNTIME_COMMAND', group: 'Bridges', summary: 'JSON argv of the Slack runtime to start and supervise instead of the checkout default.', default: null, definedIn: SLACK_RUNTIME },
  { name: 'TM8_SLACK_RUNTIME_CWD', group: 'Bridges', summary: 'Working directory the supervised Slack runtime starts in.', default: '<repo>/integrations/slack-bridge', definedIn: SLACK_RUNTIME },
  { name: 'TM8_SLACK_STATE_DIR', group: 'Bridges', summary: 'Where the Slack runtime keeps each connection\'s sealed tokens. Keep it on persistent disk and back it up: losing it means pasting the tokens again.', default: '<TM8_DATA_DIR>/bridges/slack-runtime', definedIn: SLACK_RUNTIME },
  { name: 'TM8_SLACK_API_URL', group: 'Bridges', summary: 'Slack Web API base the supervised runtime calls; set only to point it at a fake Slack in tests.', default: 'https://slack.com/api/', definedIn: SLACK_RUNTIME },
  { name: 'TM8_SLACK_PROXY_URL', group: 'Bridges', summary: 'HTTP(S) proxy the supervised Slack runtime uses for all Slack traffic (Web API, Socket Mode, files); user:password@ in the URL is sent as Proxy-Authorization. Unset, the runtime uses HTTPS_PROXY / NO_PROXY; the link to tm8 never goes through a proxy.', default: null, definedIn: SLACK_RUNTIME, secret: true },
  { name: 'TM8_SLACK_RUNTIME_ID', group: 'Bridges', summary: 'Id the supervised Slack runtime reports in hello.', default: 'slack-<hostname>', definedIn: SLACK_RUNTIME },
  { name: 'TM8_TRANSCRIBE_BIN', group: 'Bridges', summary: 'Program that turns a bridged voice note into text on this host (442), run as `<program> -` with the audio on stdin; unset, tm8-transcribe on PATH or in ~/.local/bin; set but empty, voice notes keep their file only.', default: 'tm8-transcribe', definedIn: TRANSCRIBE },

  // ── Secure Vault (task 01a1fa87-dd1a): off by default, read once at boot ──
  { name: 'TM8_VAULT_MODE', group: 'Secure Vault', summary: 'off, dev, pre_review or production. Off reads no other vault knob: /v2/vault answers 503 vault_disabled and /vault/capture answers 404. Any other mode refuses to boot on a missing or unsafe key file, socket or URL. production boots only through the gate (review F03, src/vault/agent-isolation.ts): the spawner must report that it runs agent sessions on exactly the uid range TM8_VAULT_AGENT_RUN_AS names, TM8_VAULT_RETIRED_KEY_SHA256 must list at least one rotated key, and TM8_VAULT_PRODUCTION_ATTESTATION must record the staging forgery test. Any of the three missing refuses the boot.', default: 'off', definedIn: VAULT },
  { name: 'TM8_VAULT_BROKER_SOCKET', group: 'Secure Vault', summary: 'Absolute path of the vault broker\'s owner-only Unix socket. dev and pre_review only; refused in production. Set this or TM8_VAULT_BROKER_URL, not both.', default: null, definedIn: VAULT },
  { name: 'TM8_VAULT_BROKER_URL', group: 'Secure Vault', summary: 'https origin of the vault broker\'s mutual-TLS listener. Required in production; the socket is dev and pre_review only. No credentials, path, query or fragment.', default: null, definedIn: VAULT },
  { name: 'TM8_VAULT_RELAY_TLS_KEY_FILE', group: 'Secure Vault', summary: 'Absolute path of the relay\'s TLS client key for TM8_VAULT_BROKER_URL. Must be chmod 600 and owned by the server\'s user, or boot fails.', default: null, definedIn: VAULT },
  { name: 'TM8_VAULT_RELAY_TLS_CERT_FILE', group: 'Secure Vault', summary: 'Absolute path of the relay\'s TLS client certificate for TM8_VAULT_BROKER_URL.', default: null, definedIn: VAULT },
  { name: 'TM8_VAULT_RELAY_TLS_CA_FILE', group: 'Secure Vault', summary: 'Absolute path of the CA bundle the broker\'s TLS certificate must chain to. Nothing else is trusted.', default: null, definedIn: VAULT },
  { name: 'TM8_VAULT_RELAY_PRIVATE_KEY_FILE', group: 'Secure Vault', summary: 'Absolute path of the PKCS#8 Ed25519 key the relay signs every vault request with; the broker holds only the public half. Must be chmod 600 and owned by the server\'s user, or boot fails.', default: null, definedIn: VAULT },
  { name: 'TM8_VAULT_RETIRED_KEY_SHA256', group: 'Secure Vault', summary: 'Comma-separated SHA-256s of retired relay keys (DER SubjectPublicKeyInfo; 64 hex digits or colon pairs; at most 256). Boot fails if the signing key or the TLS client key is on the list, or if the list is malformed (review F03). The broker reads the same knob. Empty by default.', default: null, definedIn: VAULT },
  { name: 'TM8_VAULT_AGENT_RUN_AS', group: 'Secure Vault', summary: 'Where agent sessions run, apart from the server: uid:<uid>, uids:<first>-<last> or gvisor:<first>-<last>, in host uids (root cannot be named). When set, boot checks the host before any key file is opened (review F03, R1 to R6: agent ownership and write access on the key paths, docker and container sockets, forbidden groups, Yama and hidepid, core dumps) and the TLS material after (R8), and refuses on any failure in every mode. Required in production, where the gate also refuses unless the spawner reports that it enforces this exact range (G1). The checks constrain the range; what puts an agent inside it is the spawner.', default: null, definedIn: VAULT },
  { name: 'TM8_VAULT_PRODUCTION_ATTESTATION', group: 'Secure Vault', summary: 'Required in production (review F03 gate G3), ignored elsewhere: the operator\'s one-line record of the staging agent-reach probe and cross-member forgery test, at most 300 characters, printed in the boot log. An attestation, not a proof: nothing at boot can verify that the test ran.', default: null, definedIn: VAULT_GATE },
  { name: 'TM8_VAULT_RELAY_TIMEOUT_MS', group: 'Secure Vault', summary: 'How long the relay waits for the broker to answer, 10000 to 600000 ms. The default outlasts the broker\'s longest fill.', default: '190000', definedIn: VAULT },
  { name: 'TM8_VAULT_PASTE_GUARD', group: 'Secure Vault', summary: 'off or on. On, secret-shaped text a person sends in a message, a chat start or a bridged chat is replaced with [redacted:<kind>] before it is stored, and the sender is warned to rotate it. Independent of TM8_VAULT_MODE. Any other value refuses to boot.', default: 'off', definedIn: VAULT },

  // ── Keys ─────────────────────────────────────────────────────────────
  { name: 'TYPESAFE_API_KEY', group: 'Keys', summary: 'Node key for Jev (TypeSafe), used when a member has none.', default: null, definedIn: MAIN, secret: true },
  { name: 'ANTHROPIC_API_KEY', group: 'Keys', summary: 'Node fallback Anthropic key for launches.', default: null, definedIn: NODE_KEYS, secret: true },
  { name: 'OPENAI_API_KEY', group: 'Keys', summary: 'Node fallback OpenAI key for launches.', default: null, definedIn: NODE_KEYS, secret: true },
  { name: 'GH_TOKEN', group: 'Keys', summary: 'Node fallback GitHub token (launches and PR tracking).', default: null, definedIn: NODE_KEYS, secret: true },
  { name: 'GITHUB_TOKEN', group: 'Keys', summary: 'Alternative name for the node GitHub token.', default: null, definedIn: NODE_KEYS, secret: true },
  { name: 'TM8_GOOGLE_OAUTH_CLIENT_ID', group: 'Keys', summary: 'Client ID of this node\'s Google OAuth client, for the Gmail, Calendar and Drive connectors. Read at each connect and refresh.', default: null, definedIn: MAIN },
  { name: 'TM8_MCP_CLIENT_ID_FIGMA_API', group: 'Keys', summary: 'Deployment-owned Figma API OAuth client ID.', default: null, definedIn: MAIN },
  { name: 'TM8_MCP_CLIENT_SECRET_FIGMA_API', group: 'Keys', summary: 'Deployment-owned Figma API OAuth client secret. Never sent to a session.', default: null, definedIn: MAIN, secret: true },
  { name: 'TM8_MCP_CLIENT_SECRET_GOOGLE', group: 'Keys', summary: 'Client secret of the Google OAuth client named by TM8_GOOGLE_OAUTH_CLIENT_ID. Never stored in a connection.', default: null, definedIn: MAIN, secret: true },
  { name: 'TM8_GITHUB_TOKEN', group: 'Keys', summary: 'GitHub token PR tracking prefers over GITHUB_TOKEN / GH_TOKEN.', default: null, definedIn: 'packages/server/src/tracking/github.ts', secret: true },
  // ── Search ────────────────────────────────────────────────────────────
  { name: 'TM8_SEARCH_INDEXER', group: 'Search', summary: 'off stops the search indexer. Queries still answer from the index that exists, which then goes stale.', default: 'on', definedIn: SEARCH },
  { name: 'TM8_SEARCH_MODELS', group: 'Search', summary: 'on lets search use two small local models, for meaning and for order: the deploy scripts then install their program and files, and the server starts it. Otherwise nothing is downloaded or started, and search answers with keywords.', default: 'off', definedIn: SEARCH },
  { name: 'TM8_EMBED_BIN', group: 'Search', summary: 'A local model program to use in place of the bundled tm8-embed. Empty means none, also with TM8_SEARCH_MODELS=on.', default: null, definedIn: SEARCH },
  { name: 'TM8_SEARCH_MODELS_DIR', group: 'Search', summary: 'Directory holding the verified model files. Models are never downloaded while answering a search.', default: '<TM8_DATA_DIR>/models', definedIn: SEARCH },
  { name: 'TM8_SEARCH_EMBED_THREADS', group: 'Search', summary: 'CPU threads the local model program may use, so indexing cannot starve agent sessions.', default: '2', definedIn: SEARCH },
  { name: 'TM8_SEARCH_BUDGET_MS', group: 'Search', summary: 'Milliseconds one search request may spend. Keyword search always runs; vectors and reranking are skipped when they would not fit.', default: '800', definedIn: SEARCH },
  { name: 'TM8_SEARCH_RERANK', group: 'Search', summary: 'off skips the local reranking model.', default: 'on', definedIn: SEARCH },
];

export const CLI_ENV: readonly EnvKnob[] = [
  { name: 'TM8_BASE_URL', group: 'CLI', summary: 'Server the tm8 CLI talks to.', default: 'http://127.0.0.1:4610', definedIn: 'packages/cli/src/env.ts' },
  { name: 'TM8_RETRY_WINDOW_MS', group: 'CLI', summary: 'How long an agent\'s call keeps retrying while the server is down across a restart (0 = fail on the first refusal): its tm8 command, its connectors and its browser tool. A human shell (no session id) fails at once.', default: '240000 for agents', definedIn: 'packages/cli/src/context.ts' },
  { name: 'TM8_CONFIG_PATH', group: 'CLI', summary: 'CLI config file.', default: '$XDG_CONFIG_HOME/tm8/config.json', definedIn: 'packages/cli/src/context.ts' },
  { name: 'TM8_CREDENTIALS_PATH', group: 'CLI', summary: 'CLI credentials file (forces the file store).', default: '$XDG_CONFIG_HOME/tm8/credentials.json', definedIn: 'packages/cli/src/credentials.ts' },
  { name: 'TM8_CREDENTIALS_MODE', group: 'CLI', summary: 'CLI credential store: keychain or file.', default: 'platform default', definedIn: 'packages/cli/src/credentials.ts' },
  { name: 'TM8_NO_CACHE', group: 'CLI', summary: 'Turns off the lane read cache.', default: null, definedIn: 'packages/cli/src/read-cache.ts' },
  { name: 'TM8_NO_RECEIPTS', group: 'CLI', summary: 'Turns off write receipts (1).', default: null, definedIn: 'packages/cli/src/receipt.ts' },
  { name: 'TM8_NO_TERSE_DEFAULT', group: 'CLI', summary: 'Full output instead of the terse default (1).', default: null, definedIn: 'packages/cli/src/args.ts' },
  { name: 'TM8_JOURNAL_CLASS', group: 'CLI', summary: 'Overrides the journal\'s agent class.', default: 'detected', definedIn: 'packages/cli/src/journal-stats.ts' },
  { name: 'TM8_GITHUB_API_BASE', group: 'CLI', summary: 'GitHub API base for tm8 task link-pr.', default: 'https://api.github.com', definedIn: 'packages/cli/src/commands/task.ts' },
  { name: 'DATABASE_URL', group: 'CLI', summary: 'tm8 doctor database, when TM8_DATABASE_URL is unset.', default: null, definedIn: DOCTOR, secret: true },
  { name: 'TM8_PG_HOST', group: 'CLI', summary: 'tm8 doctor Postgres host.', default: '127.0.0.1', definedIn: DOCTOR },
  { name: 'TM8_PG_USER', group: 'CLI', summary: 'tm8 doctor Postgres user.', default: '$USER', definedIn: DOCTOR },
  { name: 'TM8_DB', group: 'CLI', summary: 'tm8 doctor database name.', default: 'tm8_dev', definedIn: DOCTOR },
  { name: 'TM8_PG_MAJOR', group: 'CLI', summary: 'tm8 doctor expected Postgres major.', default: null, definedIn: DOCTOR },
  { name: 'TM8_PSQL', group: 'CLI', summary: 'tm8 doctor psql binary.', default: 'psql on PATH', definedIn: DOCTOR },
  { name: 'TM8_MIGRATIONS_DIR', group: 'CLI', summary: 'tm8 doctor migrations directory.', default: '<repo>/db/migrations', definedIn: DOCTOR },
];

/**
 * Env names tm8 reads that are NOT configuration: tm8 sets them itself on a
 * spawned session (identity, paths, tokens), or they are the OS's own. The
 * completeness test accepts a read of one of these without a registry entry.
 */
export const NOT_CONFIG_ENV: Readonly<Record<string, string>> = {
  TM8_BROWSER_HOST_URL: 'private loopback requester/restart endpoint supplied by the authenticated browser launcher, not a node setting',
  TM8_BROWSER_HOST_TOKEN: 'scoped runtime bearer supplied by the authenticated browser launcher; never a user-facing configuration value',
  TM8_BROWSER_CONFIG_PATH: 'private config file path issued by the trusted browser launch provider',
  TM8_BROWSER_CONFIG_SHA256: 'config byte digest pinned by the trusted browser launch provider',
  TM8_BROWSER_TASK_ID: 'exact graph task bound by the trusted browser launch provider',
  TM8_BROWSER_SESSION_ID: 'exact session bound by the trusted browser launch provider',
  TM8_BROWSER_OWNER_ID: 'authenticated owner bound by the trusted browser launch provider',
  TM8_BROWSER_ALLOWED_HOSTS: 'approved host policy pinned by the trusted browser launch provider',

  TM8_CHAT_ID: 'set by tm8 on each chat thread for the connector bridge',
  TM8_SESSION_ID: 'set by tm8 on each spawned session',
  TM8_AGENT_TOKEN: 'set by tm8 on each spawned session',
  TM8_AGENT_RUNTIME_TOKEN: 'set by tm8 on each chat thread',
  TM8_TEAM_MEMBER_ID: 'set by tm8 on each spawned session',
  TM8_SPACE_ID: 'set by tm8 on each spawned session',
  TM8_ACTOR_ID: 'set by tm8 on each spawned session',
  TM8_MANIFEST_PATH: 'set by tm8 on each spawned session',
  TM8_JOURNAL_PATH: 'set by tm8 on each spawned session',
  TM8_PROJECT_ID: 'set by tm8 on each spawned session',
  TM8_MODEL: 'set by tm8 on each spawned session',
  TM8_MODE: 'set by tm8 on each spawned session (the session mode; read by tm8 whoami)',
  TM8_GIT_LOGIN: 'set by tm8 on each spawned session',
  TM8_CHAT_MODE: 'set by tm8 on each chat thread',
};

/**
 * The files whose exported UPPER_CASE constants are behaviour policy. The
 * registry test fails when one of them exports a constant that is neither in
 * `CODE_CONSTANTS` nor in `NOT_POLICY_CONSTANTS` with a reason — so a new
 * policy constant cannot ship without appearing on the Configs page. A new
 * policy file is one line here.
 */
export const POLICY_FILES: readonly string[] = [
  'packages/prompt/src/budgets.ts',
  'packages/prompt/src/templates.ts',
  'packages/execution/src/spawn/harness-surface.ts',
  'packages/server/src/jev/groups.ts',
  'packages/server/src/jev/candidates.ts',
  'packages/server/src/http/auth-rate-limit.ts',
  'packages/server/src/files/clipboard-store.ts',
];

/** Exported constants in `POLICY_FILES` that are vocabulary or plumbing, not a knob. */
export const NOT_POLICY_CONSTANTS: Readonly<Record<string, string>> = {
  HARNESS_SURFACES: 'the closed vocabulary of harnessSurface values, not a setting',
  CHROME_RECORD_NAME: 'the label launch.harness records --no-chrome under, not a setting',
  TRUSTED_CONTROL_TYPES: 'the closed vocabulary of control envelope types',
  DISCOVERY_PROMPT_FORM: 'prompt wording, shown on the Prompts page',
  COORDINATION_INSTRUCTION_CHAT: 'prompt wording for a chat-spawned worker, not a setting',
  COORDINATOR_KINDS: 'the closed vocabulary of coordinator anchors',
  ZERO_COST: 'the zero value of Jev cost accounting',
};

export const CODE_CONSTANTS: readonly CodeConstant[] = [
  { name: 'BYTE_BUDGETS', group: 'Prompt budgets', summary: 'Byte budgets. The hard ceilings (manifest, kernel, assignmentSnapshot, combinedInitialInjection, handoffEnvelope, incomingMessageInjection) are never larger on any profile. The context sub-caps (memoryInjection, referenceIndex, rosterIndex) are node defaults a profile may reallocate, up or down, through contextBudgets.* within combinedInitialInjection: warned at profile save when they cannot fit; the prompt is trimmed to the ceiling at launch.', definedIn: 'packages/prompt/src/budgets.ts', read: () => BYTE_BUDGETS },
  { name: 'INDEX_DERIVED_HEADER_CHARS', group: 'Prompt budgets', summary: 'Characters a DERIVED summary keeps in the <context_index> (the entry declares the cut in clipped="…"). A whenToUse is never cut there, whatever its source; authored and native text is never cut there; Jev keeps its own 600. Under budget pressure a summary is also the first thing the index drops (dropped="summary"), before any whole entry.', definedIn: 'packages/prompt/src/context-index.ts', read: () => INDEX_DERIVED_HEADER_CHARS },
  { name: 'HEADER_WHEN_TO_USE_BACKSTOP_CHARS', group: 'Jev selection', summary: 'The only cut a selection header\'s whenToUse ever gets, of any source, in every reader (the <context_index>, Jev\'s candidate text, entity get/context): a backstop against a pathological header, declared in clipped. Below it a whenToUse is shown whole; past the 400-character guidance the write warns header_long.', definedIn: 'packages/contract/src/selection-header.ts', read: () => HEADER_WHEN_TO_USE_BACKSTOP_CHARS },
  { name: 'LINKED_MANIFEST_MAX', group: 'Prompt budgets', summary: 'Linked entities listed in a launch prompt.', definedIn: 'packages/prompt/src/templates.ts', read: () => LINKED_MANIFEST_MAX },
  { name: 'ATTACHMENT_MANIFEST_MAX', group: 'Prompt budgets', summary: 'Attached files listed in a prompt; the rest are declared omitted.', definedIn: 'packages/prompt/src/templates.ts', read: () => ATTACHMENT_MANIFEST_MAX },
  { name: 'ACCEPTANCE_MANIFEST_MAX', group: 'Prompt budgets', summary: 'Acceptance criteria listed in a task turn (each cut at 400 chars); the rest are declared omitted.', definedIn: 'packages/prompt/src/templates.ts', read: () => ACCEPTANCE_MANIFEST_MAX },
  { name: 'LINKED_ROW_CAP', group: 'Prompt budgets', summary: 'Linked rows read for a launch before the prompt picks its subset.', definedIn: EXEC_HANDLERS, read: () => LINKED_ROW_CAP },
  { name: 'DISPATCHER_ROSTER_READ_MAX', group: 'Prompt budgets', summary: 'Teammates a dispatcher\'s <context_index> roster reads (context index on). The rest are declared in the teammates group\'s omitted count; rosterIndex then trims what was read.', definedIn: 'packages/execution/src/spawn/context-index.ts', read: () => DISPATCHER_ROSTER_READ_MAX },
  { name: 'CRITICAL_SCORE', group: 'Jev selection', summary: 'Rows at or above this are considered first in the budget fill, and a critical memory is always ticked (spawn never collapses one).', definedIn: 'packages/server/src/jev/groups.ts', read: () => CRITICAL_SCORE },
  { name: 'CONTEXT_FLOOR_DEFAULTS', group: 'Jev selection', summary: 'Node score floors for the Ask Jev budget fill, per group (memories, skills, references, teammates). A row under its floor is never pre-ticked; a profile\'s contextFloors.* replaces each.', definedIn: 'packages/contract/src/context-budgets.ts', read: () => CONTEXT_FLOOR_DEFAULTS },
  { name: 'CANDIDATE_LIMIT', group: 'Jev selection', summary: 'Candidates Jev ranks per group per launch. Defined from SPAWN_SELECTION_GROUP_LIMIT.', definedIn: 'packages/server/src/jev/candidates.ts', read: () => CANDIDATE_LIMIT },
  { name: 'SPAWN_SELECTION_GROUP_LIMIT', group: 'Jev selection', summary: 'Most ids one spawn selection group (memories, skills, references) may name. A safety ceiling equal to the candidate pool; the byte budget is the real limit.', definedIn: 'packages/contract/src/contract.ts', read: () => SPAWN_SELECTION_GROUP_LIMIT },
  { name: 'TEXT_LIMIT', group: 'Jev selection', summary: 'Characters of a memory, persona or skill description that may leave the server.', definedIn: 'packages/server/src/jev/candidates.ts', read: () => TEXT_LIMIT },
  { name: 'AUTHORED_HEADER_LIMITS', group: 'Jev selection', summary: 'Authored selection-header GUIDANCE (characters): whenToUse, summary, keyword count and length. Nothing refuses a longer header (migration 223). A longer whenToUse is shown whole (HEADER_WHEN_TO_USE_BACKSTOP_CHARS bounds it) and its write warns header_long; every reader clips the summary and keywords to these numbers and declares it in `clipped`.', definedIn: 'packages/contract/src/selection-header.ts', read: () => AUTHORED_HEADER_LIMITS },
  { name: 'LANE_BUNDLED_SKILLS_OFF', group: 'Lane launch', summary: 'Bundled Claude Code skills a minimal lane turns off (skillOverrides). Kept: code-review, simplify, security-review, workflow-authoring. Escape: persona harnessSurface inherit, or TM8_HARNESS_SURFACE=inherit.', definedIn: 'packages/execution/src/spawn/harness-surface.ts', read: () => LANE_BUNDLED_SKILLS_OFF },
  { name: 'LANE_SKILLS_ALWAYS_ON', group: 'Lane launch', summary: 'Skills a minimal lane always keeps fully listed. Every other operator skill (~/.claude/skills, claude.ai-synced) the launch did not equip is turned off with skillOverrides; an equipped native one goes name-only. Escape: persona harnessSurface inherit, or TM8_HARNESS_SURFACE=inherit.', definedIn: 'packages/execution/src/spawn/harness-surface.ts', read: () => LANE_SKILLS_ALWAYS_ON },
  { name: 'MINIMAL_MCP_CONFIG', group: 'Lane launch', summary: 'MCP config a minimal lane runs under --strict-mcp-config.', definedIn: 'packages/execution/src/spawn/harness-surface.ts', read: () => MINIMAL_MCP_CONFIG },
  { name: 'DEFAULT_AUTH_RATE_LIMITS', group: 'Network & access', summary: 'Auth rate limits used when the TM8_AUTH_* variables are unset.', definedIn: 'packages/server/src/http/auth-rate-limit.ts', read: () => DEFAULT_AUTH_RATE_LIMITS },
  { name: 'RATE_LIMITED_AUTH_OPS', group: 'Network & access', summary: 'Operations the auth rate limits apply to.', definedIn: 'packages/server/src/http/auth-rate-limit.ts', read: () => [...RATE_LIMITED_AUTH_OPS] },
  { name: 'CLIPBOARD_IMAGE_MIME_TYPES', group: 'Storage & database', summary: 'Image types a clipboard paste accepts.', definedIn: 'packages/server/src/files/clipboard-store.ts', read: () => [...CLIPBOARD_IMAGE_MIME_TYPES] },
  { name: 'FILE_MAX_SIZE_BYTES_DEFAULT', group: 'Storage & database', summary: 'Per-blob ceiling when TM8_FILE_MAX_SIZE_BYTES is unset.', definedIn: 'packages/contract/src/contract.ts', read: () => FILE_MAX_SIZE_BYTES_DEFAULT },
  { name: 'CLIPBOARD_MAX_BYTES_DEFAULT', group: 'Storage & database', summary: 'Clipboard image ceiling when TM8_CLIPBOARD_MAX_BYTES is unset.', definedIn: 'packages/server/src/files/clipboard-store.ts', read: () => CLIPBOARD_MAX_BYTES_DEFAULT },
  { name: 'CLIPBOARD_RETENTION_DAYS_DEFAULT', group: 'Storage & database', summary: 'Clipboard retention when TM8_CLIPBOARD_RETENTION_DAYS is unset.', definedIn: 'packages/server/src/files/clipboard-store.ts', read: () => CLIPBOARD_RETENTION_DAYS_DEFAULT },
];

/**
 * Per-teammate launch settings. The `capabilities.launch.*` rows are the
 * persona's launch bag, parsed by the same `memberLaunchPreferences` the spawn
 * path uses — the registry test fails when that function returns a key with no
 * row here. The rest are the teammate row. Node env named in `envName`
 * outranks the persona, exactly as `resolveLaunchConfig` does.
 */
export const TEAMMATE_KNOBS: readonly (SubjectKnob & { envName?: string })[] = [
  { name: 'capabilities.launch.harnessSurface', summary: 'Harness surface a Claude lane boots with.', default: 'minimal', definedIn: MANIFEST, anchor: 'function memberLaunchPreferences', change: 'persona', envName: 'TM8_HARNESS_SURFACE' },
  { name: 'capabilities.launch.plugins', summary: 'Plugins a minimal lane keeps. Plugins with skill entities belong in equips instead (scripts/migrate-launch-plugins-to-equips.mjs, human-run).', default: 'none', definedIn: MANIFEST, anchor: 'function memberLaunchPreferences', change: 'persona' },
  { name: 'capabilities.launch.mcpServers', summary: 'Legacy raw MCP configuration (disabled for launch). Names only; use registered connectors and account selections.', default: 'none', definedIn: MANIFEST, anchor: 'function memberLaunchPreferences', change: 'persona', display: (v) => (v && typeof v === 'object' ? Object.keys(v as object) : v) },
  { name: 'capabilities.launch.readHints', summary: 'Large-read hint hook on a Claude lane.', default: 'false', definedIn: MANIFEST, anchor: 'function memberLaunchPreferences', change: 'persona', envName: 'TM8_READ_HINTS' },
  { name: 'capabilities.launch.toolsOff', summary: 'Tools the teammate goes without: edit, web, helpers. A launch that cannot hold one is refused.', default: 'none', definedIn: MANIFEST, anchor: 'function memberLaunchPreferences', change: 'persona' },
  { name: 'agent_tool', summary: 'Agent harness the teammate launches.', default: null, definedIn: EXEC_HANDLERS, anchor: 'tm.agent_tool', change: 'persona' },
  { name: 'model', summary: 'Model the teammate launches with.', default: null, definedIn: EXEC_HANDLERS, anchor: 'tm.model', change: 'persona' },
  { name: 'permission_mode', summary: 'Permission mode when the launch requests no access mode.', default: 'auto', definedIn: EXEC_HANDLERS, anchor: 'tm.permission_mode', change: 'persona', envName: 'TM8_PERMISSION_MODE' },
];

const CORE_DRAFT = 'db/migrations/079_core_draft_prompt_policy_repair.sql';

/** Interaction-profile values, by JSON path into the draft, against the core default. */
export const PROFILE_KNOBS: readonly SubjectKnob[] = [
  { name: 'promptPolicy.kernelTemplate', summary: 'Recorded only: since 2026-10-13 every session gets the v2 prompt frame whatever this says.', default: 'tm8.core.v1', definedIn: CORE_DRAFT, change: 'profile' },
  { name: 'promptPolicy.manifestMaxBytes', summary: 'Launch manifest byte ceiling (≤ BYTE_BUDGETS.manifest).', default: '4096', definedIn: CORE_DRAFT, change: 'profile' },
  { name: 'promptPolicy.kernelMaxBytes', summary: 'Kernel prompt byte ceiling (≤ BYTE_BUDGETS.kernel).', default: '6144', definedIn: CORE_DRAFT, change: 'profile' },
  { name: 'promptPolicy.initialContextMaxBytes', summary: 'Initial context byte ceiling.', default: '32768', definedIn: CORE_DRAFT, change: 'profile' },
  { name: 'promptPolicy.rollingControlMaxBytes', summary: 'Rolling control message byte ceiling.', default: '32768', definedIn: CORE_DRAFT, change: 'profile' },
  { name: 'toolDiscoveryPolicy.semanticSearchEnabled', summary: 'Semantic help search on or off.', default: 'true', definedIn: CORE_DRAFT, change: 'profile' },
  { name: 'toolDiscoveryPolicy.semanticMaxMatches', summary: 'Matches a semantic help search returns.', default: '5', definedIn: CORE_DRAFT, change: 'profile' },
  { name: 'toolDiscoveryPolicy.nounShardMaxBytes', summary: 'Byte ceiling of one noun help shard.', default: '8192', definedIn: CORE_DRAFT, change: 'profile' },
  { name: 'toolDiscoveryPolicy.commandShardMaxBytes', summary: 'Byte ceiling of one command help shard.', default: '16384', definedIn: CORE_DRAFT, change: 'profile' },
  { name: 'toolDiscoveryPolicy.entityContextDefaultBytes', summary: 'Default byte budget of entity context.', default: '16384', definedIn: CORE_DRAFT, change: 'profile' },
  { name: 'feedPolicy.pageSize', summary: 'Chat feed page size.', default: '50', definedIn: CORE_DRAFT, change: 'profile' },
  { name: 'feedPolicy.bodyExcerptBytes', summary: 'Chat feed body excerpt bytes.', default: '1024', definedIn: CORE_DRAFT, change: 'profile' },
  { name: 'contextIndex', summary: 'Deprecated, accepted and ignored: every session renders <context_index> (launch card v3, index always on).', default: 'ignored', definedIn: 'packages/contract/src/contract.ts', anchor: 'contextIndex?: boolean;', change: 'profile' },
  { name: 'contextBudgets.memories', summary: 'Bytes of memories injected whole; past it the lowest-ranked collapse into <context_index>. Warned at save if the budgets cannot fit the prompt; the prompt is trimmed to the ceiling at launch.', default: '12288 (BYTE_BUDGETS.memoryInjection)', definedIn: 'packages/contract/src/context-budgets.ts', anchor: 'contextBudgets.memories', change: 'profile' },
  { name: 'contextBudgets.skills', summary: 'Bytes of <context_index> skill entries; unset, skills take what the prompt has left. Warned at save if the budgets cannot fit the prompt; the prompt is trimmed to the ceiling at launch.', default: 'what remains', definedIn: 'packages/contract/src/context-budgets.ts', anchor: 'contextBudgets.skills', change: 'profile' },
  { name: 'contextBudgets.references', summary: 'Bytes of <context_index> reference entries (a worker\'s linked teammates share it unless teammates is set). Warned at save if the budgets cannot fit the prompt; the prompt is trimmed to the ceiling at launch.', default: '8192 (BYTE_BUDGETS.referenceIndex)', definedIn: 'packages/contract/src/context-budgets.ts', anchor: 'contextBudgets.references', change: 'profile' },
  { name: 'contextBudgets.teammates', summary: 'Bytes of <context_index> teammate entries. Warned at save if the budgets cannot fit the prompt; the prompt is trimmed to the ceiling at launch.', default: 'shares references (worker); 8192 (BYTE_BUDGETS.rosterIndex, dispatcher)', definedIn: 'packages/contract/src/context-budgets.ts', anchor: 'contextBudgets.teammates', change: 'profile' },
  { name: 'contextFloors.memories', summary: 'Jev score floor for filling the memories budget; lower-scored items never fill leftover space. Applied by Ask Jev, not spawn.', default: '1.5 (CONTEXT_FLOOR_DEFAULTS.memories)', definedIn: 'packages/contract/src/context-budgets.ts', anchor: 'contextFloors.memories', change: 'profile' },
  { name: 'contextFloors.skills', summary: 'Jev score floor for filling the skills budget; lower-scored items never fill leftover space. Applied by Ask Jev, not spawn.', default: '1.5 (CONTEXT_FLOOR_DEFAULTS.skills)', definedIn: 'packages/contract/src/context-budgets.ts', anchor: 'contextFloors.skills', change: 'profile' },
  { name: 'contextFloors.references', summary: 'Jev score floor for filling the references budget; lower-scored items never fill leftover space. Applied by Ask Jev, not spawn.', default: '1.5 (CONTEXT_FLOOR_DEFAULTS.references)', definedIn: 'packages/contract/src/context-budgets.ts', anchor: 'contextFloors.references', change: 'profile' },
  { name: 'contextFloors.teammates', summary: 'Jev score floor for filling the teammates budget; lower-scored items never fill leftover space. Applied by Ask Jev, not spawn.', default: '1.0 (CONTEXT_FLOOR_DEFAULTS.teammates)', definedIn: 'packages/contract/src/context-budgets.ts', anchor: 'contextFloors.teammates', change: 'profile' },
  { name: 'initialContentSurface', summary: 'Surface a session on this profile opens on: terminal or chat. Unset defers to the pinned template.', default: null, definedIn: 'packages/contract/src/contract.ts', anchor: "initialContentSurface?: 'terminal' | 'chat';", change: 'profile' },
];

/**
 * Leaves of `InteractionProfileDraftSchema` that are not a knob. The registry
 * test walks the schema and fails on any leaf path that is neither a
 * `PROFILE_KNOBS` row nor listed here — so a new profile field (a budget, a
 * floor) cannot ship without a row on the Configs page.
 */
export const NOT_PROFILE_KNOBS: Readonly<Record<string, string>> = {
  name: 'the profile\'s label, shown as the subject heading',
  templateKey: 'the static template the profile pins, shown on the Interaction profiles page',
  templateVersion: 'the static template version',
  'promptPolicy.allowedInjectionKinds': 'a closed vocabulary list, shown on the Interaction profiles page',
  'promptPolicy.untrustedEncoding': 'a single-valued literal',
  'toolDiscoveryPolicy.rootHelpRef': 'a single-valued literal',
  'toolDiscoveryPolicy.preloadNouns': 'a list of help nouns, shown on the Interaction profiles page',
  'toolDiscoveryPolicy.providerToolRegistrationAllowlist': 'an operation list, shown on the Interaction profiles page',
  'feedPolicy.scope': 'a single-valued enum',
  providerCaptureMode: 'a single-valued literal',
  'composerPolicy.schemaRef': 'composer wiring, not a behaviour budget',
  'composerPolicy.supportsReply': 'composer wiring, not a behaviour budget',
  'composerPolicy.supportsAttachments': 'composer wiring, not a behaviour budget',
  'composerPolicy.allowedAttachmentKinds': 'composer wiring, not a behaviour budget',
  'composerPolicy.operationBindings': 'composer wiring, not a behaviour budget',
};
