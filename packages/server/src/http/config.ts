/**
 * Server configuration, resolved from the environment once at startup.
 *
 * tm8-server binds loopback only and is published through a TLS reverse proxy.
 * S2 Host, exact S3 Origin, S4 same-origin and S6 cookie-mutation checks are
 * resolved here and enforced in ./security.ts on HTTP and upgrade paths.
 */

import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

import { FILE_MAX_SIZE_BYTES_DEFAULT } from '@tm8/contract';

import { DEFAULT_CHAT_IDLE_TIMEOUT_MS, DEFAULT_CHAT_TOOL_TIMEOUT_MS } from '../chat/fenced-turn.js';
import {
  CLIPBOARD_MAX_BYTES_DEFAULT,
  CLIPBOARD_RETENTION_DAYS_DEFAULT,
} from '../files/clipboard-store.js';
import { MCP_AUDIT_RETENTION_DAYS_DEFAULT } from '../scheduler/jobs/mcp-audit-retention.js';
import { EVENT_RETENTION_DAYS_DEFAULT, VERSION_RETENTION_DAYS_DEFAULT } from '../scheduler/jobs/retention-sweeps.js';
import { DEFAULT_AUTH_RATE_LIMITS, type AuthRateLimits } from './auth-rate-limit.js';
import { DEFAULT_STYLE_RATE_LIMITS, type StyleRateLimits } from './style-rate-limit.js';
import type { SpaceSessionsMode } from './types.js';
import { DEFAULT_MOBILE_APP_ID } from './well-known.js';

export interface ServerConfig {
  /** Bind address. Loopback only — see S1 above. */
  readonly host: string;
  readonly port: number;
  /**
   * Directory holding the built web UI bundle, served for non-`/v2` paths.
   * Undefined in dev, where Vite serves the UI on 4611 (AM-1: no desktop shell).
   */
  readonly uiDir: string | undefined;
  /** Request body cap — over this the frame answers `payload_too_large` (413). */
  readonly maxBodyBytes: number;
  /**
   * Postgres connection string for the graph (`TM8_DATABASE_URL`).
   *
   * Undefined leaves the handler registry empty, so every operation keeps
   * answering an honest 501 — a node with no database should say it has no
   * database, not boot and then fail at the first query.
   */
  readonly databaseUrl: string | undefined;
  /**
   * Absolute Server-owned state root. `loadConfig` always resolves it; the
   * optional marker preserves compatibility for narrow tests that construct a
   * frame-only config and never compose filesystem-backed services.
   */
  readonly dataDir?: string;
  /**
   * One effective per-blob ceiling shared by file grants, the file service,
   * and the blob store. `loadConfig` always supplies a positive safe integer.
   */
  readonly fileMaxSizeBytes?: number;
  /**
   * Where pasted clipboard images land so an agent can read them by path
   * (`TM8_CLIPBOARD_DIR`, default `<dataDir>/clipboard`).
   *
   * It is a CONVENTION, not an implementation detail: the same value is
   * exported to every spawned agent as `TM8_CLIPBOARD_DIR`, so an agent can
   * resolve where a pasted image lives without anything being hardcoded, and
   * it differs per node, which is what keeps a prod path from being handed to
   * a staging session.
   */
  readonly clipboardDir?: string;
  /** Per-image ceiling for a clipboard paste (`TM8_CLIPBOARD_MAX_BYTES`). */
  readonly clipboardMaxBytes?: number;
  /** Days a clipboard date-bucket survives (`TM8_CLIPBOARD_RETENTION_DAYS`, 0 = keep). */
  readonly clipboardRetentionDays?: number;
  /** Days an MCP call audit row survives (`TM8_MCP_AUDIT_RETENTION_DAYS`, 0 = keep). §5.6. */
  readonly mcpAuditRetentionDays?: number;
  /** Days an event survives (`TM8_EVENT_RETENTION_DAYS`, at least 7, 0 = keep). */
  readonly eventRetentionDays?: number;
  /** Days a version beyond an entity's newest 50 survives (`TM8_VERSION_RETENTION_DAYS`, at least 7, 0 = keep). */
  readonly versionRetentionDays?: number;
  /** Seed/repair launchable personas and the current project at boot. */
  readonly launchBootstrap?: boolean;
  /** Absolute current project registered by launch bootstrap. */
  readonly launchProjectDir?: string;
  /**
   * Enables command-ledger replay and recording. **Defaults to ON**, and
   * `TM8_IDEMPOTENCY_ENABLED=0` is the only way to turn it off.
   *
   * The default is load-bearing, not a preference. With it off,
   * `normalizeCommandInputForIdempotencyMode` REPLACES every incoming
   * `clientMutationId` with a fresh UUID before validation — so replay dedup
   * and ledger idempotency silently stop working while every command still
   * succeeds and every event still arrives. Only the id differs, which surfaces
   * as a cmid round-trip mismatch that reads exactly like a pump or load flake
   * (found that way twice: `ws-e2e.pg.test.ts` A9 timed out for 15s looking
   * like load). A correctness feature defaults ON; anyone who wants it off for
   * a local loop can say so in their environment.
   */
  readonly idempotencyEnabled?: boolean;
  /**
   * Disables the loopback auto-owner arm (`TM8_DISABLE_AUTO_OWNER=1`).
   * Bearer authentication remains available. This is a deployment kill
   * switch, not an authorization signal supplied by an HTTP header.
   */
  readonly disableAutoOwner?: boolean;
  /**
   * Auth rate limits. Absent means the built-in defaults, which are what a
   * node should run — these exist for an operator with an unusual topology
   * (a shared NAT putting a whole office in one client bucket, say), not as a
   * thing anyone needs to set. Setting a limit to 0 disables THAT dimension.
   */
  readonly authRateLimits?: Partial<AuthRateLimits>;
  /**
   * Style write limits (styles spec §6.7, `style-rate-limit.ts`). Absent means
   * the built-in defaults; 0 disables that window. Env: TM8_STYLE_EDIT_MAX,
   * TM8_STYLE_EDIT_BURST, TM8_STYLE_PUBLISH_MAX, TM8_STYLE_PUBLISH_BURST,
   * TM8_STYLE_RESOLVE_MAX, TM8_STYLE_PREFS_MAX, TM8_STYLE_DEFAULT_MAX.
   */
  readonly styleRateLimits?: Partial<StyleRateLimits>;
  /**
   * How this node admits people (`TM8_NODE_MODE`, design D4). Default `single`.
   *
   * `single` — a loopback caller with no credential resolves as the owner, so
   * the operator never sees a gate on the server's own machine. `multi` — the
   * auto-owner arm is off and everyone signs in, everywhere.
   *
   * IT IS CONFIG, AND DELIBERATELY NOT A GRAPH ROW. The mode gates a security
   * arm, and before a node is claimed "node admin" means anyone who can reach
   * loopback — precisely the population the mode exists to constrain. A row
   * would make the switch writable over the network by exactly the party it is
   * meant to bound. Converting a node is an env edit and a restart; no
   * operation writes this, and `tm8 node mode` only reads it.
   *
   * `multi` IMPLIES `disableAutoOwner`. The combination "multi + auto-owner
   * live" is refused in `loadConfig` rather than left to convention, because a
   * multiplayer node that still auto-authenticates its loopback caller is the
   * silent version of the bug this whole design closes.
   */
  readonly nodeMode?: 'single' | 'multi';
  /**
   * `TM8_SPACE_SESSIONS=off|agents|enforce`, default `agents` (plan W0a).
   * Whether a session's `auth_sessions.space_id` is bound as the
   * `tm8.session_space_id` claim, and (`enforce`, W3) whether a human gate
   * session is confined to the gate's ops. Read once here; a change is a restart.
   */
  readonly spaceSessions?: SpaceSessionsMode;
  /**
   * The origin this node is actually reachable at from a browser
   * (`TM8_PUBLIC_ORIGIN`), when that differs from its bind address.
   *
   * Exists for exactly one reason: the first-run claim link. S1 keeps the bind
   * loopback, so behind nginx or a tailnet the server's own `url` is
   * `http://127.0.0.1:<port>` — a link the off-box claimant cannot open, which
   * defeats the entire point of a ceremony designed to run from another device.
   * The design specified this and the first implementation shipped without it.
   *
   * Display only. It never widens who is trusted, and nothing authorizes
   * against it — an operator who sets it wrong prints an unreachable link, not
   * an insecure one.
   */
  readonly publicOrigin?: string;
  /**
   * The phone app named by `/.well-known/apple-app-site-association` and
   * `/.well-known/assetlinks.json` (./well-known.ts). Always set by
   * `loadConfig`; a hand-built config without it serves both as unconfigured.
   */
  readonly mobileApp?: MobileAppConfig;
  /**
   * W9c: space links across servers (`TM8_REMOTE_SPACE_LINKS=on`). Ships DARK:
   * default off, and off is today's behaviour exactly — a link to another
   * server refuses `space_link_remote_disabled`, `spaceLinks.inbound.grant`
   * refuses, and the server-to-server routes (`/link/v1/*`) answer 404.
   */
  readonly remoteSpaceLinks?: boolean;
  /**
   * DEV ONLY (`TM8_REMOTE_SPACE_LINKS_ALLOW_LOOPBACK=1`): lets the remote-link
   * client reach a server whose base URL is plain http on a loopback address,
   * so two servers on one machine can link. The guarded HTTPS client and its
   * SSRF policy are untouched; every other target still goes through it.
   */
  readonly remoteSpaceLinksAllowLoopback?: boolean;
  /**
   * Upper bound on the Postgres pool (`TM8_DB_POOL_MAX`). Default 8.
   *
   * This number IS the node's read concurrency: the pool queues past it and
   * callers time out after `connectionTimeoutMillis` as 503s. It was a
   * hardcoded default in db/client.ts with no way to raise it per deployment
   * while every other operational knob had an env var — on a box whose
   * Postgres can take more, the only fix was a rebuild.
   */
  readonly dbPoolMax?: number;
  /**
   * Server-enforced ceiling on a single statement, in ms
   * (`TM8_DB_STATEMENT_TIMEOUT_MS`). Default 12000.
   *
   * Must stay below the 15s client deadline. Exposed as an env var for the
   * same reason `dbPoolMax` is: it was a hardcoded 30s in db/client.ts, and
   * on a contended box the only way to stop abandoned queries outliving their
   * caller was a rebuild. See the field doc in db/client.ts for why 30s was
   * the wrong ceiling.
   */
  readonly dbStatementTimeoutMs?: number;
  /**
   * How long a chat turn tolerates TOTAL silence from the harness before it is
   * stopped (`TM8_CHAT_IDLE_TIMEOUT_MS`). Default 1800000 (30 min).
   *
   * This is the idle limit only: it does NOT apply while a tool call is in
   * flight — see `chatToolTimeoutMs`, which exists because the Claude adapter
   * emits no observation between a tool starting and its result arriving, so
   * for two releases any tool slower than this limit killed the turn and
   * reported it to the human as an interrupted delivery.
   *
   * Lower this to fail a wedged agent faster, but not far: a tool result is
   * followed by silence until the next COMPLETE assistant message, and that
   * gap spends THIS budget rather than the tool one.
   */
  readonly chatIdleTimeoutMs?: number;
  /**
   * The silence a chat turn tolerates while at least one tool call is running
   * (`TM8_CHAT_TOOL_TIMEOUT_MS`). Default 1800000, equal to the idle default,
   * so out of the box the two behave as one 30-minute limit. Raised to
   * `chatIdleTimeoutMs` if set below it.
   *
   * The runtime lease is heartbeaten every 30s and each beat extends it by ten
   * minutes, so a wait this long never loses the lease.
   */
  readonly chatToolTimeoutMs?: number;
  /**
   * Self-hosted LiveKit SFU, for voice channels. All three or none — a node
   * with a URL and no secret cannot mint a token, so a half-set environment is
   * a configuration error, not a degraded mode.
   *
   * Absent leaves voice unconfigured, and `voice.token.create` answers a clear
   * refusal rather than a 500. Audio never reaches this process: the browser
   * connects to `url` directly with the token this server signs (voice plan §2).
   */
  readonly livekit?: LiveKitConfig;
  /**
   * Extra hostnames the S2 Host allowlist and S3 Origin check accept beyond
   * the loopback trio (`TM8_ALLOWED_HOSTNAMES`, comma-separated). When the
   * artifact-preview listener is configured, the preview hostname is
   * PARTITIONED OUT of this seam (security.ts): the app socket refuses the
   * preview name, the preview socket answers only to it (design §9.3).
   */
  readonly extraAllowedHostnames?: readonly string[];
  /**
   * Exact browser origins accepted by HTTP and WebSocket transport checks.
   * When set, this supersedes hostname-only Origin matching, so an HTTPS
   * deployment cannot be called from HTTP or from an unexpected port on the
   * same host (`TM8_ALLOWED_ORIGINS`, comma-separated origins only).
   */
  readonly allowedOrigins?: readonly string[];
  /**
   * The artifact-preview origin. DEFAULT: the app origin itself — previews
   * are served as a `/p/` route on the app socket, so a default-config node
   * renders artifacts with no extra listener and no extra hostname. An
   * explicit `TM8_PREVIEW_HOST`/`TM8_PREVIEW_PORT`/`TM8_PREVIEW_PUBLIC_ORIGIN`
   * opts back into the SECOND listener on its own origin
   * (TM8-ARTIFACTS-DESIGN §9, true origin isolation). Absent when
   * `TM8_PREVIEW_ENABLED=0`, or in tests that
   * construct a frame-only config — `artifacts.preview.start` then mints
   * capabilities with no URL to spend them at.
   */
  readonly preview?: PreviewConfig;
  /**
   * The container feature gate (`TM8_CONTAINERS`, `on`/`off`, default OFF
   * until the phase ships) and the node's container settings (§10.1).
   *
   * OFF IS AN HONEST ANSWER, NOT A HIDDEN FEATURE. With the gate off every
   * container RUNTIME operation answers `501 not_implemented` — never 404,
   * never a silent success. Graph-only reads keep working, because a
   * container that already exists is still an entity and a node that has
   * stopped serving runtimes has not stopped being able to describe them.
   *
   * THE BIRTH VERB IS NOT HIDDEN, AND NOTHING HERE HIDES IT. This docblock
   * claimed it was; that was false when written. The gate has exactly ONE
   * production reader — the 501 site in `handlers/w2/containers.ts` — and it
   * structurally cannot reach an advertisement path: `capabilitiesOf(row)`
   * takes a row, `entity-read.ts` never imports `ServerConfig`, and the kind
   * registry receives no config. So `containers.create` is still advertised
   * with the gate off; calling it answers 501.
   *
   * Whether to implement the hiding (thread config to an advertisement path),
   * let the client hide it from something already served, or drop the claim
   * from P0's criterion is an open design call, NOT an oversight to patch
   * here. It is the second thing this signature has silently swallowed — see
   * `canControl` in `entity-read.ts`, where the same shape absorbed the
   * actor term.
   */
  readonly containers?: ContainersConfig;
}

export interface ContainersConfig {
  /** `TM8_CONTAINERS=on`. Default false. */
  readonly enabled: boolean;
  /** `TM8_CONTAINER_PROVIDERS`, comma list IN PREFERENCE ORDER. */
  readonly providers: readonly string[];
  /** `TM8_CONTAINER_CAP` — live containers per node. Default 4. */
  readonly cap: number;
  /** `TM8_CONTAINER_EXEC_CAP` — exec terminals per node. Default 8. */
  readonly execCap: number;
  /** `TM8_CONTAINER_DATA_DIR`, default `<dataDir>/containers`. */
  readonly dataDir: string;
  /** `TM8_CONTAINER_IMAGE_REGISTRY`. */
  readonly imageRegistry: string;
  /** `TM8_CONTAINER_KEEP_FAILED=1` keeps a failed runtime for debugging. */
  readonly keepFailed: boolean;
}

/** The artifact-preview route's resolved identity (design §9.2/§9.3). */
export interface PreviewConfig {
  /**
   * The hostname the preview is REACHED BY. In the same-origin default this
   * is the app host; in second-origin mode it is the origin's identity,
   * enforced per-request by the preview listener's own Host check. Distinct
   * from the bind address: both listeners bind the same loopback interface,
   * and behind a TLS proxy (`TM8_PREVIEW_PUBLIC_ORIGIN`) this is the PUBLIC
   * name the proxy forwards in `Host`, which the bind address never is.
   */
  readonly host: string;
  /** The loopback port the second listener BINDS. Not part of `origin` when proxied. */
  readonly port: number;
  /**
   * The origin a BROWSER reaches previews at — the string minted into
   * previewUrl and into every CSP source list. `http://<host>:<port>` unless
   * `TM8_PREVIEW_PUBLIC_ORIGIN` names the proxied public origin, in which
   * case it is that, verbatim.
   */
  readonly origin: string;
  /**
   * True in the default deployment: previews are a `/p/` route on the app
   * socket, no second listener starts, and the app's host allowlist is left
   * alone. False only when an operator sets an explicit TM8_PREVIEW_HOST /
   * TM8_PREVIEW_PORT — the second-origin mode, which keeps every boot
   * refusal and the allowlist partition.
   */
  readonly sameOrigin: boolean;
  /**
   * Origins allowed to FRAME a preview (`frame-ancestors`). Always contains
   * the app origin; `TM8_PREVIEW_FRAME_ANCESTORS` (space-separated) adds more
   * — the dev vite host, for one.
   */
  readonly frameAncestors: readonly string[];
}

/**
 * The TM8 phone app this node vouches for in its `/.well-known/`
 * app-association files (./well-known.ts, s-lld §3). One app id names the app
 * on both platforms: it is the iOS bundle id and the Android package name. The
 * other two values are the identities that SIGN the app, issued by the Apple
 * and Google accounts the owner opens later (decide Q3), so each file is served
 * only once its value is set.
 */
export interface MobileAppConfig {
  /** `TM8_MOBILE_APP_ID`, default `sh.tm8.mobile` (decide Q3). */
  readonly appId: string;
  /**
   * `TM8_MOBILE_APPLE_TEAM_ID`: the 10-character Apple Developer Team ID that
   * prefixes the app id in the AASA (`<Team ID>.sh.tm8.mobile`). Absent: the
   * AASA path answers 404.
   */
  readonly appleTeamId?: string;
  /**
   * `TM8_MOBILE_ANDROID_CERT_SHA256`, comma-separated: the SHA-256
   * fingerprints of the certificates that sign the Android app (Play App
   * Signing's key, plus the upload key's for a build installed outside the
   * store), as `AA:BB:…`. Empty: the assetlinks.json path answers 404.
   */
  readonly androidCertSha256: readonly string[];
}

/** The three values a LiveKit deployment needs, resolved together. */
export interface LiveKitConfig {
  /** Client-facing signalling URL, e.g. `ws://localhost:7880` (dev) or `wss://…`. */
  readonly url: string;
  /** Where this process asks it, over HTTP: `TM8_LIVEKIT_API_URL`, else the same address. */
  readonly apiUrl: string;
  readonly apiKey: string;
  readonly apiSecret: string;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

export function isLoopback(host: string): boolean {
  return LOOPBACK.has(host);
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

function expandHome(path: string): string {
  if (path === '~') return homedir();
  if (path.startsWith('~/')) return join(homedir(), path.slice(2));
  return path;
}

function envBoolean(value: string | undefined, name: string, fallback: boolean): boolean {
  const normalized = value?.trim().toLowerCase();
  if (normalized === undefined || normalized === '') return fallback;
  if (['1', 'true', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'off'].includes(normalized)) return false;
  throw new ConfigError(`${name} must be one of 1/0, true/false, or on/off`);
}

/** Resolve the shared tm8 state root without reading any unrelated config. */
export function resolveServerDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const mode = env.TM8_ENV === 'prod' ? 'prod' : 'dev';
  const configured = env.TM8_DATA_DIR?.trim()
    || join(homedir(), mode === 'prod' ? '.tm8' : '.tm8-dev');
  const dataDir = resolve(expandHome(configured));
  if (!isAbsolute(dataDir)) {
    throw new ConfigError(`TM8_DATA_DIR must resolve to an absolute path, got ${JSON.stringify(configured)}`);
  }
  return dataDir;
}

/**
 * The clipboard handoff root — `<dataDir>/clipboard` unless overridden.
 *
 * Derived from `dataDir` on purpose. Two nodes on one box (prod and staging)
 * already have different data directories, so their clipboard paths cannot
 * collide, and a path minted by one node is visibly not the other's.
 */
export function resolveClipboardDir(env: NodeJS.ProcessEnv, dataDir: string): string {
  const configured = env.TM8_CLIPBOARD_DIR?.trim();
  const dir = configured ? resolve(expandHome(configured)) : join(dataDir, 'clipboard');
  if (!isAbsolute(dir)) {
    throw new ConfigError(
      `TM8_CLIPBOARD_DIR must resolve to an absolute path, got ${JSON.stringify(configured)}`,
    );
  }
  return dir;
}

/**
 * The container block's per-node settings (§10.1).
 *
 * `TM8_CONTAINERS` is `on`/`off` rather than a boolean-ish 0/1 because it is
 * the gate an operator reads in a runbook, and because "off" must be the
 * DEFAULT until the phase ships — a node that has never been configured for
 * containers must not start accepting them after an upgrade.
 */
export function resolveContainersConfig(
  env: NodeJS.ProcessEnv,
  dataDir: string,
): ContainersConfig {
  const gate = env.TM8_CONTAINERS?.trim().toLowerCase();
  if (gate !== undefined && gate !== 'on' && gate !== 'off') {
    throw new ConfigError(`TM8_CONTAINERS must be "on" or "off", got ${JSON.stringify(gate)}`);
  }
  const configuredDir = env.TM8_CONTAINER_DATA_DIR?.trim();
  const containerDir = configuredDir
    ? resolve(expandHome(configuredDir))
    : join(dataDir, 'containers');
  if (!isAbsolute(containerDir)) {
    throw new ConfigError(
      `TM8_CONTAINER_DATA_DIR must resolve to an absolute path, got ${JSON.stringify(configuredDir)}`,
    );
  }
  const providers = (env.TM8_CONTAINER_PROVIDERS ?? 'docker,gvisor,android-emulator')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
  return {
    enabled: gate === 'on',
    providers,
    cap: envPositiveInt(env.TM8_CONTAINER_CAP, 'TM8_CONTAINER_CAP', 4),
    execCap: envPositiveInt(env.TM8_CONTAINER_EXEC_CAP, 'TM8_CONTAINER_EXEC_CAP', 8),
    dataDir: containerDir,
    imageRegistry: env.TM8_CONTAINER_IMAGE_REGISTRY?.trim() || 'ghcr.io/subhangr/tm8',
    keepFailed: envBoolean(env.TM8_CONTAINER_KEEP_FAILED, 'TM8_CONTAINER_KEEP_FAILED', false),
  };
}

function envPositiveInt(raw: string | undefined, name: string, fallback: number): number {
  const trimmed = raw?.trim();
  if (!trimmed) return fallback;
  const value = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new ConfigError(`${name} must be a positive integer, got ${JSON.stringify(raw)}`);
  }
  return value;
}

function envNonNegativeInt(raw: string | undefined, name: string, fallback: number): number {
  const trimmed = raw?.trim();
  if (!trimmed) return fallback;
  const value = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new ConfigError(`${name} must be a non-negative integer, got ${JSON.stringify(raw)}`);
  }
  return value;
}

/** Days for a trim that cannot be undone: 0 keeps everything, and the database refuses less than a week (499). */
function envRetentionDays(raw: string | undefined, name: string, fallback: number): number {
  const days = envNonNegativeInt(raw, name, fallback);
  if (days > 0 && days < 7) throw new ConfigError(`${name} must be 0 (keep) or at least 7, got ${String(days)}`);
  return days;
}

/**
 * One bare-origin parser for every env var that names a browser origin.
 *
 * "Bare" is the whole point: no path, no query, no credentials, and the
 * round-trip `normalized === parsed.origin` rejects the forms that LOOK like
 * an origin and compare unequal against one (`https://tm8.sh:443`,
 * `https://tm8.sh/`). These values are compared for EXACT equality by the S3
 * check and are pasted verbatim into CSP source lists, so a value that merely
 * parses is not good enough.
 *
 * `name` names the variable for the parse failure; `subject` is the noun
 * phrase for the shape failures, so a list variable can say "entries".
 */
function parseBareOrigin(
  value: string,
  name: string,
  env: NodeJS.ProcessEnv,
  subject: string = `${name} entries`,
): URL {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new ConfigError(`${name} contains an invalid URL: ${JSON.stringify(value)}`);
  }
  const normalized = value.endsWith('/') ? value.slice(0, -1) : value;
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
    || parsed.username !== ''
    || parsed.password !== ''
    || parsed.pathname !== '/'
    || parsed.search !== ''
    || parsed.hash !== ''
    || normalized !== parsed.origin
  ) {
    throw new ConfigError(`${subject} must be bare http(s) origins, got ${JSON.stringify(value)}`);
  }
  if ((env.TM8_ENV ?? '').trim() === 'prod' && parsed.protocol !== 'https:') {
    throw new ConfigError(`production ${subject} must use https, got ${JSON.stringify(value)}`);
  }
  return parsed;
}

/**
 * The `TM8_MOBILE_*` variables, refused at boot when malformed rather than
 * published. A malformed value delegates nothing, but these files exist to
 * delegate: they hand this host's links, and its saved sign-in credentials, to
 * the app identity they name. So only the exact shapes Apple and Google issue
 * get through, and nothing is guessed for a value that is absent.
 */
function resolveMobileApp(env: NodeJS.ProcessEnv): MobileAppConfig {
  const appId = env.TM8_MOBILE_APP_ID?.trim() || DEFAULT_MOBILE_APP_ID;
  // Where an iOS bundle id ([A-Za-z0-9.-]) and an Android package name
  // (segments of [A-Za-z0-9_], each starting with a letter) agree, because the
  // one id names the app on both.
  if (!/^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*)+$/.test(appId)) {
    throw new ConfigError(
      `TM8_MOBILE_APP_ID must be a reverse-DNS app id such as ${DEFAULT_MOBILE_APP_ID}: two or more ` +
        `dot-separated parts of letters and digits, each starting with a letter, got ${JSON.stringify(appId)}`,
    );
  }
  const appleTeamId = env.TM8_MOBILE_APPLE_TEAM_ID?.trim() || undefined;
  if (appleTeamId !== undefined && !/^[A-Z0-9]{10}$/.test(appleTeamId)) {
    throw new ConfigError(
      `TM8_MOBILE_APPLE_TEAM_ID must be the 10-character Apple Developer Team ID (A-Z and 0-9, as the ` +
        `membership page shows it), got ${JSON.stringify(appleTeamId)}`,
    );
  }
  const androidCertSha256: string[] = [];
  for (const entry of (env.TM8_MOBILE_ANDROID_CERT_SHA256 ?? '').split(',')) {
    const value = entry.trim();
    if (value === '') continue;
    if (!/^[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){31}$/.test(value)) {
      throw new ConfigError(
        `TM8_MOBILE_ANDROID_CERT_SHA256 entries must be SHA-256 certificate fingerprints, 32 ` +
          `colon-separated hex pairs as keytool and the Play Console print them, got ${JSON.stringify(value)}`,
      );
    }
    const fingerprint = value.toUpperCase();
    if (!androidCertSha256.includes(fingerprint)) androidCertSha256.push(fingerprint);
  }
  return { appId, ...(appleTeamId === undefined ? {} : { appleTeamId }), androidCertSha256 };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const host = env.TM8_BIND?.trim() || '127.0.0.1';
  const port = Number.parseInt(env.TM8_PORT?.trim() || '4610', 10);

  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new ConfigError(`TM8_PORT must be a valid port number, got ${JSON.stringify(env.TM8_PORT)}`);
  }

  // S1. The refusal, not a warning. Token auth (S8) exists now, so the reason
  // is no longer "not implemented": the node binds loopback and a reverse proxy
  // that terminates TLS is the one supported way in from another machine. A
  // bare 0.0.0.0 would hand every client on the network a plaintext password
  // form, and in `single` mode a forwarded-header-free path to the auto-owner.
  if (!isLoopback(host)) {
    throw new ConfigError(
      `refusing to bind ${host}:${port} — tm8 always binds loopback. To reach this node from another ` +
        `machine, keep TM8_BIND unset (127.0.0.1) and put a TLS reverse proxy in front of it with ` +
        `TM8_NODE_MODE=multi and TM8_PUBLIC_ORIGIN=https://<your-host> — see docs/ops/OPERATOR-GUIDE.md.`,
    );
  }

  const maxBodyRaw = env.TM8_MAX_BODY_BYTES?.trim();
  const maxBodyBytes = maxBodyRaw ? Number.parseInt(maxBodyRaw, 10) : 8 * 1024 * 1024;
  if (!Number.isInteger(maxBodyBytes) || maxBodyBytes <= 0) {
    throw new ConfigError(`TM8_MAX_BODY_BYTES must be a positive integer, got ${JSON.stringify(maxBodyRaw)}`);
  }

  const fileMaxRaw = env.TM8_FILE_MAX_SIZE_BYTES?.trim();
  const fileMaxSizeBytes = fileMaxRaw === undefined || fileMaxRaw === ''
    ? FILE_MAX_SIZE_BYTES_DEFAULT
    : Number(fileMaxRaw);
  if (!Number.isSafeInteger(fileMaxSizeBytes) || fileMaxSizeBytes <= 0) {
    throw new ConfigError(
      `TM8_FILE_MAX_SIZE_BYTES must be a positive safe integer, got ${JSON.stringify(fileMaxRaw)}`,
    );
  }

  const dbPoolMaxRaw = env.TM8_DB_POOL_MAX?.trim();
  const dbPoolMax = dbPoolMaxRaw ? Number.parseInt(dbPoolMaxRaw, 10) : 8;
  if (!Number.isInteger(dbPoolMax) || dbPoolMax <= 0 || dbPoolMax > 1000) {
    throw new ConfigError(`TM8_DB_POOL_MAX must be an integer between 1 and 1000, got ${JSON.stringify(dbPoolMaxRaw)}`);
  }

  const dbStatementTimeoutRaw = env.TM8_DB_STATEMENT_TIMEOUT_MS?.trim();
  const dbStatementTimeoutMs = dbStatementTimeoutRaw ? Number.parseInt(dbStatementTimeoutRaw, 10) : 12_000;
  if (!Number.isInteger(dbStatementTimeoutMs) || dbStatementTimeoutMs <= 0) {
    throw new ConfigError(
      `TM8_DB_STATEMENT_TIMEOUT_MS must be a positive integer, got ${JSON.stringify(dbStatementTimeoutRaw)}`,
    );
  }

  // Both chat budgets REFUSE a zero: `deadline(promise, 0)` fires on the next
  // tick, so a zero here would not mean "no limit", it would fail every turn.
  const chatIdleTimeoutMs = envPositiveInt(
    env.TM8_CHAT_IDLE_TIMEOUT_MS, 'TM8_CHAT_IDLE_TIMEOUT_MS', DEFAULT_CHAT_IDLE_TIMEOUT_MS);
  const chatToolTimeoutMs = envPositiveInt(
    env.TM8_CHAT_TOOL_TIMEOUT_MS, 'TM8_CHAT_TOOL_TIMEOUT_MS', DEFAULT_CHAT_TOOL_TIMEOUT_MS);

  // An unrecognised value REFUSES rather than falling back to `single`. A typo
  // (`TM8_NODE_MODE=multiplayer`) silently defaulting to the permissive mode is
  // exactly how a node ends up auto-authenticating everyone who reaches
  // loopback while its operator believes it is locked down.
  const nodeModeRaw = env.TM8_NODE_MODE?.trim().toLowerCase();
  if (nodeModeRaw !== undefined && nodeModeRaw !== '' && nodeModeRaw !== 'single' && nodeModeRaw !== 'multi') {
    throw new ConfigError(
      `TM8_NODE_MODE must be "single" or "multi", got ${JSON.stringify(env.TM8_NODE_MODE)}`,
    );
  }
  const nodeMode: 'single' | 'multi' = nodeModeRaw === 'multi' ? 'multi' : 'single';

  // Refused rather than defaulted, for the reason TM8_NODE_MODE is: a typo
  // must not silently choose a mode the operator did not ask for.
  const spaceSessionsRaw = env.TM8_SPACE_SESSIONS?.trim().toLowerCase();
  if (
    spaceSessionsRaw !== undefined && spaceSessionsRaw !== ''
    && spaceSessionsRaw !== 'off' && spaceSessionsRaw !== 'agents' && spaceSessionsRaw !== 'enforce'
  ) {
    throw new ConfigError(
      `TM8_SPACE_SESSIONS must be "off", "agents" or "enforce", got ${JSON.stringify(env.TM8_SPACE_SESSIONS)}`,
    );
  }
  const spaceSessions: SpaceSessionsMode =
    spaceSessionsRaw === 'off' || spaceSessionsRaw === 'enforce' ? spaceSessionsRaw : 'agents';

  // Validated at load rather than at print time: a malformed origin should stop
  // the operator now, not silently produce a broken claim link on the one boot
  // where it matters.
  const publicOriginRaw = env.TM8_PUBLIC_ORIGIN?.trim();
  let publicOrigin: string | undefined;
  if (publicOriginRaw) {
    let parsed: URL;
    try {
      parsed = new URL(publicOriginRaw);
    } catch {
      throw new ConfigError(`TM8_PUBLIC_ORIGIN must be a valid URL, got ${JSON.stringify(publicOriginRaw)}`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new ConfigError(`TM8_PUBLIC_ORIGIN must be http(s), got ${JSON.stringify(publicOriginRaw)}`);
    }
    publicOrigin = parsed.origin;
  }

  const livekit = resolveLiveKit(env);

  const extraAllowedHostnames = (env.TM8_ALLOWED_HOSTNAMES ?? '')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name.length > 0);

  const allowedOrigins = (env.TM8_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
    .map((value) => parseBareOrigin(value, 'TM8_ALLOWED_ORIGINS', env).origin);

  const preview = resolvePreview(env, host, port, extraAllowedHostnames, publicOrigin, allowedOrigins);

  // The public origin is the name this node is reached by, so it is allowed by
  // default — Host and Origin both. Before this, an operator who set
  // TM8_PUBLIC_ORIGIN (the claim link) also had to repeat its hostname in
  // TM8_ALLOWED_HOSTNAMES, or every proxied browser got a 403 naming neither.
  // Derived AFTER resolvePreview so its boot refusals keep naming the variable
  // the operator actually wrote. The origin joins TM8_ALLOWED_ORIGINS only when
  // that list is in use: a non-empty list switches the Origin check to exact
  // matching, and switching it on here would refuse the loopback origins.
  if (publicOrigin) {
    const publicHost = new URL(publicOrigin).hostname.toLowerCase();
    if (!isLoopback(publicHost) && !extraAllowedHostnames.includes(publicHost)) {
      extraAllowedHostnames.push(publicHost);
    }
    if (allowedOrigins.length > 0 && !allowedOrigins.includes(publicOrigin)) {
      allowedOrigins.push(publicOrigin);
    }
  }
  // An exact-origin list must not lock out the node's OWN loopback origin. With
  // only the public https origin listed, a browser on the box at
  // http://127.0.0.1:<port> — the address install.sh, the claim banner and an
  // ssh tunnel all hand out — had every API call refused and saw a blank page.
  // The Host allowlist already admits the loopback names, so this widens
  // nothing a loopback browser could not already reach. A loopback name the
  // second-origin preview owns stays out (security.ts partitions it).
  if (allowedOrigins.length > 0) {
    for (const name of ['127.0.0.1', 'localhost', '[::1]']) {
      if (preview && !preview.sameOrigin && preview.host === name) continue;
      const own = `http://${name}:${port}`;
      if (!allowedOrigins.includes(own)) allowedOrigins.push(own);
    }
  }

  const dataDir = resolveServerDataDir(env);
  const clipboardDir = resolveClipboardDir(env, dataDir);
  const containers = resolveContainersConfig(env, dataDir);
  const clipboardMaxBytes = envPositiveInt(
    env.TM8_CLIPBOARD_MAX_BYTES,
    'TM8_CLIPBOARD_MAX_BYTES',
    CLIPBOARD_MAX_BYTES_DEFAULT,
  );
  const clipboardRetentionDays = envNonNegativeInt(
    env.TM8_CLIPBOARD_RETENTION_DAYS,
    'TM8_CLIPBOARD_RETENTION_DAYS',
    CLIPBOARD_RETENTION_DAYS_DEFAULT,
  );
  const mcpAuditRetentionDays = envNonNegativeInt(
    env.TM8_MCP_AUDIT_RETENTION_DAYS,
    'TM8_MCP_AUDIT_RETENTION_DAYS',
    MCP_AUDIT_RETENTION_DAYS_DEFAULT,
  );
  const eventRetentionDays = envRetentionDays(env.TM8_EVENT_RETENTION_DAYS, 'TM8_EVENT_RETENTION_DAYS', EVENT_RETENTION_DAYS_DEFAULT);
  const versionRetentionDays = envRetentionDays(env.TM8_VERSION_RETENTION_DAYS, 'TM8_VERSION_RETENTION_DAYS', VERSION_RETENTION_DAYS_DEFAULT);

  return {
    host,
    port,
    extraAllowedHostnames,
    allowedOrigins,
    ...(preview ? { preview } : {}),
    uiDir: env.TM8_UI_DIR?.trim() || undefined,
    maxBodyBytes,
    databaseUrl: env.TM8_DATABASE_URL?.trim() || undefined,
    dataDir,
    fileMaxSizeBytes,
    clipboardDir,
    clipboardMaxBytes,
    clipboardRetentionDays,
    mcpAuditRetentionDays,
    eventRetentionDays,
    versionRetentionDays,
    launchBootstrap: env.TM8_LAUNCH_BOOTSTRAP?.trim() !== '0',
    launchProjectDir: resolve(expandHome(env.TM8_PROJECT_DIR?.trim() || process.cwd())),
    idempotencyEnabled: envBoolean(env.TM8_IDEMPOTENCY_ENABLED, 'TM8_IDEMPOTENCY_ENABLED', true),
    containers,
    nodeMode,
    spaceSessions,
    ...(publicOrigin ? { publicOrigin } : {}),
    mobileApp: resolveMobileApp(env),
    // Present only when on, so an unset switch leaves the config as it was.
    ...(envBoolean(env.TM8_REMOTE_SPACE_LINKS, 'TM8_REMOTE_SPACE_LINKS', false) ? { remoteSpaceLinks: true } : {}),
    ...(envBoolean(env.TM8_REMOTE_SPACE_LINKS_ALLOW_LOOPBACK, 'TM8_REMOTE_SPACE_LINKS_ALLOW_LOOPBACK', false)
      ? { remoteSpaceLinksAllowLoopback: true } : {}),
    // `multi` implies the kill switch. The explicit env var still wins when it
    // asks for MORE restriction (a hardened single-player node), and can never
    // ask for less: `||` here means no combination of the two can produce a
    // multiplayer node with a live auto-owner arm.
    disableAutoOwner:
      nodeMode === 'multi'
      || envBoolean(env.TM8_DISABLE_AUTO_OWNER, 'TM8_DISABLE_AUTO_OWNER', false),
    authRateLimits: {
      // Non-negative, not positive: 0 is the documented "disable this
      // dimension" value and must not be rejected as garbage.
      maxAttemptsPerClient: envNonNegativeInt(
        env.TM8_AUTH_MAX_ATTEMPTS,
        'TM8_AUTH_MAX_ATTEMPTS',
        DEFAULT_AUTH_RATE_LIMITS.maxAttemptsPerClient,
      ),
      attemptWindowMs: envPositiveInt(
        env.TM8_AUTH_ATTEMPT_WINDOW_MS,
        'TM8_AUTH_ATTEMPT_WINDOW_MS',
        DEFAULT_AUTH_RATE_LIMITS.attemptWindowMs,
      ),
      maxFailuresPerPrincipal: envNonNegativeInt(
        env.TM8_AUTH_MAX_FAILURES,
        'TM8_AUTH_MAX_FAILURES',
        DEFAULT_AUTH_RATE_LIMITS.maxFailuresPerPrincipal,
      ),
      failureWindowMs: envPositiveInt(
        env.TM8_AUTH_FAILURE_WINDOW_MS,
        'TM8_AUTH_FAILURE_WINDOW_MS',
        DEFAULT_AUTH_RATE_LIMITS.failureWindowMs,
      ),
    },
    // Same rule as the auth limits: non-negative, 0 = that window off.
    styleRateLimits: {
      editPerMinute: envNonNegativeInt(env.TM8_STYLE_EDIT_MAX, 'TM8_STYLE_EDIT_MAX', DEFAULT_STYLE_RATE_LIMITS.editPerMinute),
      editBurst: envNonNegativeInt(env.TM8_STYLE_EDIT_BURST, 'TM8_STYLE_EDIT_BURST', DEFAULT_STYLE_RATE_LIMITS.editBurst),
      publishPerMinute: envNonNegativeInt(env.TM8_STYLE_PUBLISH_MAX, 'TM8_STYLE_PUBLISH_MAX', DEFAULT_STYLE_RATE_LIMITS.publishPerMinute),
      publishBurst: envNonNegativeInt(env.TM8_STYLE_PUBLISH_BURST, 'TM8_STYLE_PUBLISH_BURST', DEFAULT_STYLE_RATE_LIMITS.publishBurst),
      resolvePerMinute: envNonNegativeInt(env.TM8_STYLE_RESOLVE_MAX, 'TM8_STYLE_RESOLVE_MAX', DEFAULT_STYLE_RATE_LIMITS.resolvePerMinute),
      prefsPerMinute: envNonNegativeInt(env.TM8_STYLE_PREFS_MAX, 'TM8_STYLE_PREFS_MAX', DEFAULT_STYLE_RATE_LIMITS.prefsPerMinute),
      defaultPerMinute: envNonNegativeInt(env.TM8_STYLE_DEFAULT_MAX, 'TM8_STYLE_DEFAULT_MAX', DEFAULT_STYLE_RATE_LIMITS.defaultPerMinute),
    },
    dbPoolMax,
    dbStatementTimeoutMs,
    chatIdleTimeoutMs,
    chatToolTimeoutMs,
    ...(livekit ? { livekit } : {}),
  };
}

/**
 * The artifact-preview origin.
 *
 * DEFAULT — same-origin: no `TM8_PREVIEW_*` set means previews are served as
 * a `/p/` route on the app socket, so the preview origin IS the app origin.
 * No second listener, no second hostname, no allowlist partition. What
 * contains the bundle then is not origin separation but the renderer's
 * server-enforced CSP sandbox (`sandbox allow-scripts` inside the response
 * header) plus the app's own refusal of `Origin: null` callers — see
 * ./artifact-preview.ts and ./security.ts.
 *
 * SECOND-ORIGIN — an explicit `TM8_PREVIEW_HOST`, `TM8_PREVIEW_PORT` or
 * `TM8_PREVIEW_PUBLIC_ORIGIN` opts into the separate listener
 * (TM8-ARTIFACTS-DESIGN §9.2, user-ratified 2026-07-31), and then every boot
 * refusal below still stands:
 *
 * Two refusals, and the second is the one that matters: port-only separation
 * satisfies the browser's origin comparison but NOT cookies, which ignore
 * port — the moment tm8 issues a cookie for host `127.0.0.1`, a preview
 * served from `127.0.0.1:4613` would receive it. So the rule is a HOST rule,
 * enforced here before any listener binds. A node silently serving artifacts
 * from its privileged origin is worse than a node that does not start.
 *
 * A third refusal follows from §9.3: a hostname is only distinct if the
 * other listener refuses it. Listing the preview hostname in
 * `TM8_ALLOWED_HOSTNAMES` would make the app socket ANSWER to the preview
 * name — two names for one socket, cosmetic separation. Refused loudly
 * rather than silently partitioned: an explicit config contradiction is the
 * operator's to resolve.
 *
 * PROXIED (`TM8_PREVIEW_PUBLIC_ORIGIN`, 2026-08-17) — the deployment shape
 * this whole file was NOT written for. Every refusal above compares against
 * the BIND host, and behind a TLS reverse proxy the bind host is `127.0.0.1`
 * for BOTH sockets, which is exactly the case they can no longer see: two
 * listeners on one loopback address, published by nginx under two public
 * names. So the comparisons below widen from "the bind host" to "every name
 * this node is reached by" — `TM8_PUBLIC_ORIGIN` and `TM8_ALLOWED_ORIGINS`
 * included. Without that widening `TM8_PREVIEW_HOST=tm8.sh` on a node bound
 * to `127.0.0.1` passes every check while serving untrusted bundles from the
 * privileged origin — the same shape as the S1 loopback trap, where the
 * check passes because it is measuring the wrong thing.
 *
 * The public origin is the browser's view; `TM8_PREVIEW_PORT` remains the
 * loopback port the listener BINDS. They are different facts and neither can
 * be derived from the other, which is why this could not be inferred.
 */
function resolvePreview(
  env: NodeJS.ProcessEnv,
  appHost: string,
  appPort: number,
  extraAllowedHostnames: readonly string[],
  publicOrigin: string | undefined,
  allowedOrigins: readonly string[],
): PreviewConfig | undefined {
  if (envBoolean(env.TM8_PREVIEW_ENABLED, 'TM8_PREVIEW_ENABLED', true) === false) return undefined;

  /**
   * The UI is served from a DIFFERENT origin than the API socket in every
   * topology this repo ships — vite dev (`:4612` vs `:4610`), local prod
   * (`:7777` vs `:7778`), local staging (`:8888` vs `:8887`), and the nginx
   * boxes, where the browser reaches an `https://…` name while the node binds
   * loopback. `frame-ancestors` derived from the BIND address therefore names
   * an origin that never does the framing, and the preview renders nothing:
   * the browser refuses to paint the frame and the block shows an empty box,
   * because its error state only covers a missing previewUrl.
   *
   * So the framing origin is the origin the node is REACHED BY. Widening
   * `frame-ancestors` to it costs nothing — that is precisely the document
   * meant to embed the preview — and the sandbox is untouched, so the frame
   * stays opaque-origin either way. `TM8_PREVIEW_FRAME_ANCESTORS` remains the
   * escape hatch for topologies this cannot infer (a dev vite port, a second
   * reverse proxy). Duplicates are collapsed: the header is noisy enough.
   */
  const framingOrigins = (extra: string) =>
    Array.from(
      new Set([
        ...(publicOrigin ? [publicOrigin] : []),
        ...(env.TM8_PREVIEW_FRAME_ANCESTORS ?? '')
          .split(/\s+/)
          .map((value) => value.trim())
          .filter((value) => value.length > 0),
        extra,
      ]),
    );

  const explicitHost = env.TM8_PREVIEW_HOST?.trim() || undefined;
  const explicitPort = env.TM8_PREVIEW_PORT?.trim() || undefined;
  const explicitPublicRaw = env.TM8_PREVIEW_PUBLIC_ORIGIN?.trim() || undefined;
  if (explicitHost === undefined && explicitPort === undefined && explicitPublicRaw === undefined) {
    // The same-origin default is safe on a node nobody else can route to, and
    // that is the node it was ratified for (2026-08-16). `TM8_PUBLIC_ORIGIN`
    // naming an https origin says the opposite out loud: this node is
    // published under a public TLS name, so "same origin" means
    // agent-authored bundle HTML executing on the origin that holds
    // `__Host-tm8-session`, with the response CSP's `sandbox allow-scripts`
    // as the SINGLE control between that and session takeover.
    //
    // Refused in PROD only, and that scoping is deliberate rather than timid.
    // Same-origin-behind-https is a shape this repo ships and tests (the
    // frame-ancestors fix exists precisely for "the nginx boxes"), so
    // outlawing it everywhere would overrule a ratified default on every
    // staging box at once. `TM8_ENV=prod` is the operator's own declaration
    // that this node is the real one — the same trigger the https rule on
    // TM8_ALLOWED_ORIGINS above already uses. Off prod this is a loud boot
    // line instead (main.ts), never silence.
    if (
      publicOrigin !== undefined
      && publicOrigin.startsWith('https:')
      && (env.TM8_ENV ?? '').trim() === 'prod'
    ) {
      throw new ConfigError(
        `refusing to start: this is a production node published at ${publicOrigin} ` +
          `(TM8_ENV=prod, TM8_PUBLIC_ORIGIN) and artifact previews would be served SAME-ORIGIN from ` +
          `it. Untrusted bundle content must never share the origin that holds the session cookie ` +
          `(TM8-ARTIFACTS-DESIGN §9.2). Set TM8_PREVIEW_PUBLIC_ORIGIN to a separate hostname you ` +
          `publish to this node's preview listener, or TM8_PREVIEW_ENABLED=0 to keep previews dark.`,
      );
    }
    const host = appHost.toLowerCase();
    const origin = `http://${host}:${appPort}`;
    const frameAncestors = framingOrigins(origin);
    return { host, port: appPort, origin, sameOrigin: true, frameAncestors };
  }

  // Second-origin mode. The host DEFAULT complements the bind host so the
  // host rule holds for every legal TM8_BIND without extra config: app
  // `127.0.0.1` (the ratified pair) or `::1` get preview `localhost`; a node
  // bound to `localhost` gets the mirrored pair. An EXPLICIT
  // TM8_PREVIEW_HOST is never adjusted — a collision there is refused below,
  // not repaired.
  const defaultHost = appHost.toLowerCase() === 'localhost' ? '127.0.0.1' : 'localhost';
  const publicPreview = explicitPublicRaw === undefined
    ? undefined
    : parseBareOrigin(explicitPublicRaw, 'TM8_PREVIEW_PUBLIC_ORIGIN', env, 'TM8_PREVIEW_PUBLIC_ORIGIN');
  // Both set and disagreeing is a contradiction, not a precedence question:
  // one of them would silently lose, and whichever lost would be the value an
  // operator was reading when they convinced themselves the split was real.
  if (publicPreview && explicitHost && explicitHost.toLowerCase() !== publicPreview.hostname) {
    throw new ConfigError(
      `refusing to start: TM8_PREVIEW_HOST is ${JSON.stringify(explicitHost)} but ` +
        `TM8_PREVIEW_PUBLIC_ORIGIN names host ${JSON.stringify(publicPreview.hostname)}. They are the ` +
        `same fact — the name previews are reached by — so set one of them, not both.`,
    );
  }
  const host = (publicPreview?.hostname ?? explicitHost ?? defaultHost).toLowerCase();
  // An EXPLICIT `TM8_PREVIEW_PORT=0` is legal and means ephemeral — the
  // escape hatch for harnesses that boot this server as a CHILD PROCESS and
  // so cannot substitute config after validation (packages/cli integration).
  // Without it, every such boot raced the long-lived local node for the fixed
  // 4613 default and failed EADDRINUSE (ten files at once, 2026-07-31). The
  // in-process harnesses use the `config.port === 0` follow-suit in main.ts.
  const port = Number.parseInt(explicitPort || '4613', 10);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new ConfigError(`TM8_PREVIEW_PORT must be a valid port number, got ${JSON.stringify(env.TM8_PREVIEW_PORT)}`);
  }

  const appOrigin = `http://${appHost.toLowerCase()}:${appPort}`;
  const origin = publicPreview ? publicPreview.origin : `http://${host}:${port}`;

  // Every origin this node is reachable at as the APP: what it binds, what it
  // is published as, and every exact origin its transport checks admit. The
  // bind origin alone was the whole comparison before proxying existed, and
  // behind nginx it is the one origin no browser ever uses.
  const appOrigins = new Set([appOrigin, ...(publicOrigin ? [publicOrigin] : []), ...allowedOrigins]);
  if (appOrigins.has(origin)) {
    throw new ConfigError(
      `refusing to start: the artifact-preview origin ${origin} (TM8_PREVIEW_HOST/TM8_PREVIEW_PORT/` +
        `TM8_PREVIEW_PUBLIC_ORIGIN) is an app origin — this node is the app at ` +
        `${[...appOrigins].join(', ')} (TM8_BIND/TM8_PORT, TM8_PUBLIC_ORIGIN, TM8_ALLOWED_ORIGINS). ` +
        `Untrusted bundle content must never be served from the privileged origin ` +
        `(TM8-ARTIFACTS-DESIGN §9.2).`,
    );
  }
  // The HOST rule, and the one that matters: cookies ignore ports AND schemes,
  // so `https://tm8.sh` and a preview at `http://tm8.sh:9000` are one cookie
  // jar. Compared against every name the app is REACHED BY, for the same
  // reason as above — behind a proxy the bind name is not one of them.
  const appHostnames = new Set([
    appHost.toLowerCase(),
    ...[...(publicOrigin ? [publicOrigin] : []), ...allowedOrigins].map((value) => new URL(value).hostname.toLowerCase()),
  ]);
  if (appHostnames.has(host)) {
    throw new ConfigError(
      `refusing to start: the artifact-preview host of ${origin} (TM8_PREVIEW_HOST/` +
        `TM8_PREVIEW_PUBLIC_ORIGIN) is a hostname this node is already reached by as the app ` +
        `(${appOrigin} — TM8_BIND/TM8_PORT, TM8_PUBLIC_ORIGIN or TM8_ALLOWED_ORIGINS). Port- or ` +
        `scheme-only separation is not separation — cookies ignore both (TM8-ARTIFACTS-DESIGN ` +
        `§9.2). Pick a distinct hostname, e.g. TM8_PREVIEW_HOST=localhost with TM8_BIND=127.0.0.1, ` +
        `or TM8_PREVIEW_PUBLIC_ORIGIN=https://artifacts.example with TM8_PUBLIC_ORIGIN=https://example.`,
    );
  }
  if (extraAllowedHostnames.includes(host)) {
    throw new ConfigError(
      `refusing to start: TM8_ALLOWED_HOSTNAMES lists ${JSON.stringify(host)}, the artifact-preview ` +
        `hostname (TM8_PREVIEW_HOST/TM8_PREVIEW_PUBLIC_ORIGIN). The app socket answering to the ` +
        `preview name makes the origin split cosmetic (TM8-ARTIFACTS-DESIGN §9.3) — remove it from ` +
        `one of the two.`,
    );
  }

  // Second-origin mode has the same reached-by problem: the app socket's BIND
  // origin is not necessarily the origin the browser frames from.
  const frameAncestors = framingOrigins(appOrigin);

  return { host, port, origin, sameOrigin: false, frameAncestors };
}

/**
 * All three LiveKit values, or none.
 *
 * A partial set is refused at startup rather than at the first join attempt.
 * The failure it prevents is specific: a URL with no secret produces a token
 * signed with `undefined`, which LiveKit rejects during the WebRTC handshake —
 * i.e. the user sees "cannot join, no reason given" long after the mistake,
 * with nothing in tm8's logs. Booting is the last moment this is still cheap.
 */
function resolveLiveKit(env: NodeJS.ProcessEnv): LiveKitConfig | undefined {
  const url = env.TM8_LIVEKIT_URL?.trim() || '';
  const apiKey = env.TM8_LIVEKIT_API_KEY?.trim() || '';
  const apiSecret = env.TM8_LIVEKIT_API_SECRET?.trim() || '';
  const present = [url, apiKey, apiSecret].filter((value) => value !== '').length;
  if (present === 0) return undefined;
  if (present < 3) {
    throw new ConfigError(
      'TM8_LIVEKIT_URL, TM8_LIVEKIT_API_KEY and TM8_LIVEKIT_API_SECRET must be set together ' +
        '(voice channels); set all three or none.',
    );
  }
  if (!/^wss?:\/\//.test(url)) {
    throw new ConfigError(
      `TM8_LIVEKIT_URL must be a ws:// or wss:// signalling URL, got ${JSON.stringify(url)}`,
    );
  }
  const apiUrl = env.TM8_LIVEKIT_API_URL?.trim() || url.replace(/^ws/, 'http');
  if (!/^https?:\/\//.test(apiUrl)) {
    throw new ConfigError(`TM8_LIVEKIT_API_URL must be an http:// or https:// address, got ${JSON.stringify(apiUrl)}`);
  }
  return { url, apiUrl: apiUrl.replace(/\/+$/, ''), apiKey, apiSecret };
}
