import { browseRoute, isBrowsePath } from '../browse/routes.js';
/**
 * The request pipeline — the frame every W2 handler runs inside.
 *
 * Order is load-bearing, so it is written out once here and nowhere else:
 *
 *   1. mint a requestId (before anything can fail, so every response has one)
 *   2. transport checks (./security.ts — S1 aside, deferred no-ops today)
 *   3. `/health` — the liveness probe, deliberately OUTSIDE the catalog and
 *      outside the envelope: it is infrastructure, not an operation. So are
 *      the phone's two `/.well-known/` app-association files (./well-known.ts),
 *      answered here so that the static handler's SPA fallback never does
 *   4. narrowly matched support transports (the `/p/` artifact-preview
 *      route — capability-token auth, never cookie identity — and the raw
 *      FileUploadGrant PUT)
 *   5. read + JSON-parse the body → `payload_too_large` / `invalid_input`
 *   6. route against the catalog → `not_found`
 *   7. resolve identity (S5 auto-owner today)
 *   8. handler lookup → `not_implemented` when unbuilt (DEV-13)
 *   9. zod-validate the input → `invalid_input`
 *  10. run the handler, wrap in the DEV-6 envelope
 *  11. anything thrown → the single DEV-8 error writer
 *
 * Two orderings are worth defending because they look arbitrary and are not:
 *
 * - **parse before route** (4 before 5). A malformed body is malformed
 *   whatever it was aimed at, and the conformance envelope suite asserts
 *   `POST /v2/entities` + `'{not json'` → 400 regardless of routing. The
 *   conformance stub does the same; matching it keeps the two servers
 *   comparable.
 * - **501 before validate** (7 before 8). An operation nobody implemented
 *   must say *that*, not complain about its input. Validating first would
 *   make an unbuilt operation answer 400 for a missing field instead of the
 *   501 the contract demands (DEV-13). `GET /v2/search` was the case in point
 *   while it was reserved; it is built now, so a missing `q` there is an
 *   honest 400 from its own handler.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { BASE_PATH, CONTRACT_VERSION, envelope } from '@tm8/contract';
import type { ZodTypeAny } from 'zod';
import { HandlerRegistry, INPUT_SCHEMAS } from '../facade/index.js';
import { AuthRateLimiter } from './auth-rate-limit.js';
import { assertPersonRequest } from './person-only.js';
import { readJsonBody } from './body.js';
import type { ServerConfig } from './config.js';
import { fail, notImplemented, sendWireError } from './errors.js';
import { normalizeCommandInputForIdempotencyMode } from './idempotency.js';
import { nextRequestId } from './request-id.js';
import { Router } from './router.js';
import {
  autoOwnerResolver,
  BASE_SECURITY_HEADERS,
  checkHost,
  checkTransport,
  checkUpgradeTransport,
} from './security.js';
import type { StaticHandler } from './static.js';
import { wsClientKey } from './ws-admission.js';
import {
  refuseUpgrade,
  resolveRelayCaller,
  upgradeRefusalStatus,
  type RemoteServerProxy,
} from './remote-proxy.js';
import type { W2FileUploadRoute } from './w2-file-upload.js';
import type { VaultCapturePage } from '../vault/capture-page.js';
import type { VaultRelay } from '../vault/relay.js';
import type { SavedLoginsRoute } from '../saved-logins/route.js';
import { CLIPBOARD_UPLOAD_PATH, type ClipboardUploadRoute } from './clipboard-upload.js';
import type { RemoteSpaceLinkRoute } from '../facade/handlers/w2/space-link-remote-route.js';
import type { VoiceTalkRoute } from './voice-talk.js';
import { VOICE_WEBHOOK_PATH, type VoiceWebhookRoute } from './voice-webhook.js';
import { OAUTH_RETURN_SHELL_PAGE, oauthReturnForShell, oauthReturnRedirect } from './oauth-return.js';
import { BRIDGE_RUNTIME_PATH_PREFIX, type BridgeRuntimeRoute } from '../bridges/runtime/routes.js';
import { createWellKnownRoute } from './well-known.js';
import { MCP_ENDPOINT_PATH, type McpEndpointRoute } from '../mcp/endpoint.js';
import type { ReadAdmission } from './read-admission.js';
import { requireWriteApiScope } from '../identity/api-scope.js';
import { assertSpaceGate } from './space-gate.js';
import {
  isHandlerResult,
  type HandlerResult,
  type IdentityResolver,
  type RequestContext,
} from './types.js';

const FILE_UPLOAD_SUPPORT_PATH = /^\/v2\/files\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/content$/;

/**
 * The WS side of the frame, kept behind a structural type so the HTTP
 * pipeline never imports the event block directly — the socket
 * implementation is swappable (see ../events/ws-server.ts).
 */
export interface UpgradeTarget {
  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> | void;
  closeAll?(): void;
}

export interface FacadeServerOptions {
  readonly config: ServerConfig;
  readonly registry: HandlerRegistry;
  readonly router?: Router;
  readonly identityResolver?: IdentityResolver;
  readonly upgrades?: UpgradeTarget;
  readonly staticHandler?: StaticHandler;
  /** Non-catalog support transport: FileUploadGrant raw-byte PUT. */
  readonly fileUploadRoute?: W2FileUploadRoute;
  /**
   * W9c: the target side of remote space links (`/link/v1/*`), POST only.
   * Authenticates itself (pairing code or a remote link session), so it is
   * dispatched before identity resolution, like the voice webhook. Answers
   * nothing while `TM8_REMOTE_SPACE_LINKS` is off.
   */
  readonly remoteSpaceLinkRoute?: RemoteSpaceLinkRoute;
  /**
   * Non-catalog support transport: clipboard image paste, raw bytes POST.
   * Dispatched before `readJsonBody` for the same reason as the upload PUT —
   * an image is not JSON and must never reach the JSON reader.
   */
  readonly clipboardUploadRoute?: ClipboardUploadRoute;
  /**
   * The LiveKit webhook callback. Like the upload route it is dispatched
   * before `readJsonBody`, because LiveKit signs the RAW body and a
   * re-serialized one has a different digest.
   */
  readonly voiceWebhookRoute?: VoiceWebhookRoute;
  /**
   * 398 (Bridges B1b-2): the connector runtime's doors, `POST
   * /v2/bridge-runtime/<route>`. Not catalog operations (see routes.ts); they
   * resolve their own identity, admitting only a `bridge_runtime` session,
   * and read their own body. Dispatched before `readJsonBody`.
   */
  readonly bridgeRuntimeRoute?: BridgeRuntimeRoute;
  /**
   * Private browser entry bypasses the catalog body/audit path. Its page, `/browser-input`, is where a
   * one-time link from an agent opens, so it is dispatched ahead of the static handler.
   */
  readonly simpleBrowserRoute?: (req:IncomingMessage,res:ServerResponse)=>Promise<boolean>;
  /**
   * A person's saved website logins (466), for Settings, Secure vault. Not catalog operations: a
   * password never enters the catalog's body or audit path. Dispatched before `readJsonBody`.
   */
  readonly savedLoginsRoute?: SavedLoginsRoute;
  /** What is said in a voice room, for the pages of those who are in it. Spoken words, so they pass no catalog body and no audit. */
  readonly voiceTalkRoute?: VoiceTalkRoute;
  /**
   * §7.1 / G14: the remote MCP endpoint, `POST /mcp`. Not a catalog operation —
   * it speaks JSON-RPC, not the DEV-6 envelope — and it resolves its own bearer,
   * because the ONE credential it takes (an `mcp` token) is refused by the
   * shared identity resolver on every other transport. Dispatched before
   * `readJsonBody` for the same reason the link routes are: it reads its own
   * body under its own cap. Absent: `/mcp` is an honest 404.
   *
   * It matches the EXACT path. `/mcp/oauth/callback` is the browser redirect
   * target served by the UI, so a prefix match here would swallow it.
   */
  readonly mcpEndpointRoute?: McpEndpointRoute;
  /** Desktop only: takes the query an app's sign-in returned to the person's browser with. */
  readonly oauthReturnToShell?: (search: string) => void;
  /** Same-origin relay for node-local named Server connections. */
  readonly remoteServerProxy?: RemoteServerProxy;
  /**
   * Secure Vault (WS-A): `/v2/vault/*` to the vault broker. Dispatched after
   * identity resolution and before `readJsonBody`, because the attestation it
   * signs digests the exact body bytes it forwards. Absent: the catalog's 404.
   */
  readonly vaultRelay?: VaultRelay;
  /**
   * Secure Vault (WS-A): the standalone capture page, `/vault/capture/*`,
   * GET/HEAD. Ahead of the static handler, so the SPA never renders at a
   * capture URL, whose fragment carries the capture link's key.
   */
  readonly vaultCapturePage?: VaultCapturePage;
  /**
   * Did this node ever issue the session id in this token, in any state? The
   * relay drops such an `Authorization` instead of forwarding it as a remote's
   * pass (`resolveRelayCaller`, 236).
   */
  readonly sessionIssuedHere?: (token: string) => Promise<boolean>;
  /**
   * The artifact-preview renderer mounted same-origin (the default preview
   * deployment): every `/p/...` request is handed to it wholesale. It
   * authenticates by the capability token IN THE PATH and must never go
   * through `resolveIdentity` — a preview is viewer-bound by its token, not
   * by whoever's cookie happens to ride the request. It is dispatched after
   * S2 (host allowlist) but BEFORE the rest of checkTransport — the sandboxed
   * document's own fetches arrive as `Origin: null`, which S3 rightly refuses
   * everywhere credentials live (see the dispatch site). The handler owns
   * everything under `/p/`, refusals included, with its own hardened headers.
   */
  readonly artifactPreviewRoute?: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
  /**
   * Answers "can this node actually serve a read right now?" — in practice, a
   * `select 1` through the SAME pool every space-scoped read uses. `/health`
   * without this reported only in-memory router state, which stays green while
   * the pool is exhausted — the exact outage it exists to detect (observed in
   * the field: `/health` 200 while every `/v2/spaces/:id/*` read hung).
   * Optional because a node wired without a database has no pool to probe and
   * its honest health is the 501s it serves.
   */
  readonly healthProbe?: () => Promise<void>;
  /**
   * Background-job observability. Late-bound because the scheduler starts
   * after the server; absent (or returning undefined) simply omits the field.
   */
  readonly jobsStatus?: () => {
    running: boolean;
    jobs: ReadonlyArray<{
      name: string;
      state: string;
      lastRunAt: string | null;
      lastError: string | null;
      runs: number;
      failures: number;
      overruns: number;
      nextRunAt: string | null;
      /** 306: read only for the forge watcher's `detail.health`. */
      lastOutcome?: { detail?: Record<string, unknown> } | null;
    }>;
  } | undefined;

  /**
   * Overrides the auth rate limiter. Present so tests can inject a fake clock;
   * production leaves it absent and gets one built from `config`. Pass `null`
   * to run with no auth limiting at all — the escape hatch for a conformance
   * harness that legitimately floods `auth.login`.
   */
  readonly authRateLimiter?: AuthRateLimiter | null;
  /**
   * Caps concurrent catalog `kind: 'read'` operations below the pool size so
   * a wave of reads cannot starve commands of a connection (read-admission.ts).
   * Absent: no cap, the historical behaviour (tests, database-less nodes).
   */
  readonly readAdmission?: ReadAdmission;
  /**
   * Called when a catalog operation has been answered: how long that took, the
   * wait for its turn included, and what its handler threw (undefined: nothing).
   * For counting only (telemetry/). It must not throw and must not wait.
   */
  readonly onAnswered?: (tookMs: number, error: unknown) => void;
  /**
   * What has to be done once the port is taken and before anybody is answered. Whoever comes meanwhile waits, and
   * `/health` says `starting`. When somebody else has the port, `listen` rejects and this never runs.
   */
  readonly beforeServing?: (() => Promise<void>) | undefined;
}

export interface FacadeServer {
  readonly http: Server;
  readonly config: ServerConfig;
  readonly registry: HandlerRegistry;
  readonly router: Router;
  listen(): Promise<{ host: string; port: number; url: string }>;
  /** From now on nobody is heard any more, and whoever has asked already is answered. `close` comes later. */
  closePort(): void;
  /** Whether a command that came in before is still being carried out. */
  isBusy(): boolean;
  close(): Promise<void>;
}

export function createFacadeServer(opts: FacadeServerOptions): FacadeServer {
  const { config, registry, staticHandler, upgrades } = opts;
  const router = opts.router ?? new Router();
  const resolveIdentity = opts.identityResolver ?? autoOwnerResolver;
  // `undefined` means "build the default"; `null` means "explicitly none".
  // Defaulting to ON is the point: a limiter you have to remember to enable is
  // one that is off on every node whose operator never read this file.
  const authRateLimiter = opts.authRateLimiter === undefined
    ? new AuthRateLimiter(config.authRateLimits ?? {})
    : opts.authRateLimiter;
  // Built from config alone, so every frame has it: no composition can leave
  // these paths to the SPA fallback.
  const wellKnown = createWellKnownRoute(config.mobileApp);

  let serving = opts.beforeServing === undefined, serve!: () => void;
  const ready = new Promise<void>((resolve) => { serve = () => { serving = true; resolve(); }; });
  let refusing = false, closed: Promise<void> | undefined;
  const answering = new Set<ServerResponse>();

  const http = createServer((req, res) => {
    // Over a connection from before. It gets no answer, because after one an agent's command line does not ask again.
    if (refusing) return void req.socket.destroy();
    answering.add(res);
    void handle(req, res).catch((err: unknown) => {
      // Last-resort net: `handle` already funnels its own failures, so
      // reaching here means the error writer itself threw.
      try {
        sendWireError(res, err, nextRequestId());
      } catch {
        res.destroy();
      }
    }).finally(() => { answering.delete(res); });
  });

  if (upgrades || opts.remoteServerProxy) {
    http.on('upgrade', (req, socket, head) => {
      // One that breaks before a socket server has it is closed, and that is all.
      socket.on('error', () => undefined);
      if (serving) dispatchUpgrade(req, socket, head);
      else void ready.then(() => { if (!socket.destroyed) dispatchUpgrade(req, socket, head); });
    });

    const dispatchUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
      // S2/S3 on the upgrade path. This listener never reaches `handle`, so
      // the transport checks there do NOT cover it (design C3: "two wiring
      // changes, not one") — a rebound Host or a foreign browser Origin must
      // be refused before any socket server sees the request.
      const upgradeDecision = checkUpgradeTransport(req.headers, config);
      if (upgradeDecision.refusal) {
        socket.write(
          'HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n' +
            `${upgradeDecision.refusal.message}\n`,
        );
        socket.destroy();
        return;
      }
      const pathname = new URL(req.url ?? '/', 'http://tm8.invalid').pathname;
      const relay = opts.remoteServerProxy;
      if (relay?.matches(pathname)) {
        // Same gate as the HTTP relay: a human session, resolved here, before
        // anything is looked up or dialled.
        void resolveRelayCaller(req.headers, resolveIdentity, {
          remoteAddress: req.socket.remoteAddress,
          disableAutoOwner: config.disableAutoOwner === true,
        }, opts.sessionIssuedHere).then(
          (caller) => {
            requireWriteApiScope(caller.identity);
            return relay.handleUpgrade(req, socket, head, caller);
          },
          (error: unknown) => refuseUpgrade(socket, upgradeRefusalStatus(error),
            error instanceof Error ? error.message : String(error)),
        ).catch(() => socket.destroy());
        return;
      }
      if (!upgrades) {
        socket.destroy();
        return;
      }
      // Socket input bypasses HandlerRegistry. Resolve the same verified bearer
      // and refuse read scope before terminal/event upgrade dispatch.
      void Promise.resolve().then(() => resolveIdentity(req.headers, {
        remoteAddress: req.socket.remoteAddress,
        disableAutoOwner: config.disableAutoOwner === true,
        // 398: the connector runtime's push socket is the one upgrade a
        // bridge_runtime session may open; the upgrade target routes it to the hub.
        bridgeRuntime: new URL(req.url ?? '/', 'http://tm8.invalid').searchParams.has('bridgeRuntime'),
      })).then(identity => {
        requireWriteApiScope(identity);
        return upgrades.handleUpgrade(req, socket, head);
      }).catch((error: unknown) => {
        refuseUpgrade(socket, upgradeRefusalStatus(error),
          error instanceof Error ? error.message : String(error));
      });
    };
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const requestId = nextRequestId();
    const method = req.method ?? 'GET';
    // The base is a placeholder: only pathname + search are ever read from it.
    const url = new URL(req.url ?? '/', 'http://tm8.invalid');
    const pathname = url.pathname;
    // Whoever comes too early waits, and is not sent away: an agent's command line sends a command again when nobody
    // listens, and never after an answer.
    if (!serving && pathname !== '/health') await ready;
    // Held for the whole of a catalog read, released however it ends.
    let releaseRead: (() => void) | undefined;
    const arrivedAt = performance.now();
    let counts = false;
    let failure: unknown;

    try {
      // Artifact previews dispatch BEFORE checkTransport, deliberately — but
      // AFTER S2: the host allowlist still applies (DNS-rebinding names are
      // refused). What `/p/` skips is S3/S4/CSRF, the browser-origin gates
      // that exist to protect COOKIE-backed endpoints: this route carries no
      // ambient credentials at all (capability token in the path, GET/HEAD
      // only, enforced by the handler). It MUST skip S3, because the
      // sandboxed preview document is an opaque origin and its cors-mode
      // fetch() of its OWN `/p/` files arrives as `Origin: null` — S3's
      // refusal of exactly that value is what protects the cookie'd API, and
      // it would otherwise refuse the bundle's own data fetches (found live,
      // 2026-08-17). Every API path below still passes the full transport
      // gate, so `Origin: null` remains refused where credentials live.
      if (opts.artifactPreviewRoute && (pathname === '/p' || pathname.startsWith('/p/'))) {
        const host = checkHost(req.headers, config);
        if (host.refusal) throw fail(host.refusal.code, host.refusal.message);
        await opts.artifactPreviewRoute(req, res);
        return;
      }

      const decision = checkTransport(method, req.headers, config);
      if (decision.refusal) throw fail(decision.refusal.code, decision.refusal.message);

      if (isBrowsePath(pathname)) { browseRoute(req, res); return; }

      const oauthReturn = oauthReturnRedirect(method, url);
      if (oauthReturn) {
        res.writeHead(303, { location: oauthReturn, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
        res.end();
        return;
      }

      const shellReturn = opts.oauthReturnToShell ? oauthReturnForShell(method, url) : null;
      if (shellReturn !== null) {
        opts.oauthReturnToShell!(shellReturn);
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
        });
        res.end(OAUTH_RETURN_SHELL_PAGE);
        return;
      }

      if (pathname === '/health') {
        // Unenveloped on purpose: `/health` is not a catalog operation, so it
        // must not look like one. It is a liveness probe for the dev
        // orchestrator, the conformance global-setup, and `doctor`. It also
        // reports how much of the catalog is actually built — the honest
        // answer to "is this a real server or a stub?".
        //
        // The DB probe is bounded at 2s: a health check that can hang is a
        // health check that lies by omission, and 2s is an eternity for
        // `select 1` on a local node — anything slower IS the outage. `db`
        // is reported as its own field (and flips `ok`) so a probe reading
        // only `ok` and a human reading the body both get the truth.
        if (!serving) {
          // Without `db`: a deploy takes `db: ok` for the sign that tm8 is up.
          sendRaw(res, 503, requestId, { ok: false, starting: true, server: 'tm8-server', contractVersion: CONTRACT_VERSION });
          return;
        }
        let dbOk: boolean | undefined;
        if (opts.healthProbe) {
          try {
            await Promise.race([
              opts.healthProbe(),
              new Promise((_, reject) => {
                const t = setTimeout(() => reject(new Error('health probe timed out')), 2_000);
                (t as { unref?: () => void }).unref?.();
              }),
            ]);
            dbOk = true;
          } catch {
            dbOk = false;
          }
        }
        // Background jobs ride along so `doctor` and an operator's curl can
        // see whether the sweeps actually run — a scheduler whose only
        // observable surface is a boot-time console line is not observable.
        const jobs = opts.jobsStatus?.();
        // 306 (P0e): is PR/commit tracking actually running? The forge
        // watcher computes it every tick; published here so staleness and the
        // no-token state are visible without a catalog operation.
        const tracking = jobs?.jobs.find((job) => job.name === 'tracking.forge-watcher')
          ?.lastOutcome?.detail?.['health'];
        sendRaw(res, dbOk === false ? 503 : 200, requestId, {
          ok: dbOk !== false,
          server: 'tm8-server',
          contractVersion: CONTRACT_VERSION,
          operations: router.mounted().length,
          implemented: registry.size,
          ...(dbOk === undefined ? {} : { db: dbOk ? 'ok' : 'unavailable' }),
          // The read gate in front of the pool: `queued` > 0 is a read wave
          // being held off the connections commands need.
          ...(opts.readAdmission ? { readAdmission: opts.readAdmission.stats() } : {}),
          ...(tracking === undefined ? {} : { tracking }),
          ...(jobs === undefined ? {} : {
            jobs: jobs.jobs.map((job) => ({
              name: job.name,
              state: job.state,
              lastRunAt: job.lastRunAt,
              lastError: job.lastError,
              runs: job.runs,
              failures: job.failures,
              overruns: job.overruns,
              nextRunAt: job.nextRunAt,
            })),
          }),
        });
        return;
      }

      // s-lld §3: the phone's app-association files, infrastructure for the
      // reason `/health` is. Apple's CDN and Android's verifier fetch them with
      // no credentials and accept only a 200 of bare JSON, so no identity is
      // resolved, and they come AHEAD OF THE STATIC HANDLER: its SPA fallback
      // answers the extension-less AASA path with index.html and a 200.
      if (wellKnown.serve(method, pathname, res, requestId)) return;

      // NOTE: the interim `GET /pty/output` 500ms scrollback poll used to live
      // here. It was replaced by the real push stream — the PTY WebSocket in
      // ../pty/, which shares the events WS path and is told apart by its
      // `sessionId` query param. The poll WAS the terminal lag: it re-rendered
      // on a fixed 500ms tick regardless of output, so a fast agent arrived in
      // visible bursts. Do not reintroduce it as a fallback; a live PTY has one
      // delivery path and a second one desynchronizes the offset accounting.

      // NOTE: the `/p/` artifact-preview dispatch lives at the TOP of this
      // try block, ahead of checkTransport — see the comment there for why.

      const isApiPath = pathname === BASE_PATH || pathname.startsWith(`${BASE_PATH}/`);

      // §7.1 / G14: the remote MCP endpoint. No transport identity — it resolves
      // the one bearer the shared resolver refuses (identity/mcp-token.ts) — and
      // AHEAD OF THE STATIC HANDLER, so a client's `GET /mcp` (Streamable
      // HTTP's optional server-to-client stream) gets the route's honest 405
      // instead of the SPA's index.html with a 200. EXACT path only:
      // `/mcp/oauth/callback` is the browser redirect target the UI serves, and
      // a prefix match here would swallow it.
      if (opts.mcpEndpointRoute && pathname === MCP_ENDPOINT_PATH) {
        if (await opts.mcpEndpointRoute(req, res, { requestId })) return;
      }

      // Secure Vault capture page: no identity here (the page's API calls go
      // through the relay below, which authenticates them), and AHEAD OF THE
      // STATIC HANDLER, whose SPA fallback would otherwise answer a capture URL.
      if (opts.vaultCapturePage?.matches(pathname)) {
        opts.vaultCapturePage.serve(method, pathname, res, requestId);
        return;
      }

      // The page a one-time link from an agent opens, AHEAD OF THE STATIC HANDLER
      // for the same reason: behind it, every such link opened the app instead of
      // the form, on every node, from the day it shipped until 2026-12-22.
      if (opts.simpleBrowserRoute && (pathname === '/browser-input' || pathname.startsWith('/browser-input/'))) {
        if (await opts.simpleBrowserRoute(req, res)) return;
      }

      // Static assets never get a chance to shadow the API surface: an unknown
      // `/v2/...` path is an honest `not_found`, never an index.html with a 200.
      if (!isApiPath && method === 'GET') {
        if (staticHandler && (await staticHandler.serve(pathname, res, req.headers['accept-encoding']))) return;
      }

      if (method === 'PUT' && FILE_UPLOAD_SUPPORT_PATH.test(pathname) && opts.fileUploadRoute) {
        const identity = await resolveIdentity(req.headers, {
          remoteAddress: req.socket.remoteAddress,
          disableAutoOwner: config.disableAutoOwner === true,
        });
        requireWriteApiScope(identity);
        // W3: a gate session under enforce has no space to upload into.
        assertSpaceGate(config.spaceSessions, identity, undefined);
        if (await opts.fileUploadRoute(req, res, { requestId, identity })) return;
      }

      if (method === 'POST' && pathname === CLIPBOARD_UPLOAD_PATH && opts.clipboardUploadRoute) {
        const identity = await resolveIdentity(req.headers, {
          remoteAddress: req.socket.remoteAddress,
          disableAutoOwner: config.disableAutoOwner === true,
        });
        requireWriteApiScope(identity);
        // W3: a gate session under enforce has no space to upload into.
        assertSpaceGate(config.spaceSessions, identity, undefined);
        if (await opts.clipboardUploadRoute(req, res, { requestId, identity })) return;
      }

      // Secure Vault: the relay admits only a member's or an agent's own
      // session, sent as a bearer or as the session cookie (the browser's
      // vault screens send only the cookie), and resolves the space itself.
      // Under enforce, a gate session must enter a space first, as for the
      // other support routes.
      if (opts.vaultRelay?.matches(pathname)) {
        const identity = await resolveIdentity(req.headers, {
          remoteAddress: req.socket.remoteAddress,
          disableAutoOwner: config.disableAutoOwner === true,
        });
        assertSpaceGate(config.spaceSessions, identity, undefined);
        await opts.vaultRelay.handleHttp(req, res, { requestId, identity, url });
        return;
      }

      // Never the loopback auto-owner: an agent on this machine reaches loopback too.
      if (opts.savedLoginsRoute?.matches(pathname)) {
        const identity = await resolveIdentity(req.headers, { remoteAddress: req.socket.remoteAddress, disableAutoOwner: true });
        assertSpaceGate(config.spaceSessions, identity, undefined);
        await opts.savedLoginsRoute.handleHttp(req, res, { requestId, identity, pathname });
        return;
      }

      if (opts.voiceTalkRoute?.matches(pathname)) {
        const identity = await resolveIdentity(req.headers, { remoteAddress: req.socket.remoteAddress, disableAutoOwner: config.disableAutoOwner === true });
        assertSpaceGate(config.spaceSessions, identity, undefined);
        await opts.voiceTalkRoute.handleHttp(req, res, { requestId, identity, pathname });
        return;
      }

      // The named-Server relay. AFTER identity resolution, and only for a human
      // session (G1): it used to dispatch straight after checkTransport, so a
      // caller with no session — or an agent's token — could drive every
      // registered remote as the node owner. Before readJsonBody, because the
      // body is piped upstream untouched.
      if (opts.remoteServerProxy?.matches(pathname)) {
        const caller = await resolveRelayCaller(req.headers, resolveIdentity, {
          remoteAddress: req.socket.remoteAddress,
          disableAutoOwner: config.disableAutoOwner === true,
        }, opts.sessionIssuedHere);
        requireWriteApiScope(caller.identity);
        await opts.remoteServerProxy.handleHttp(req, res, caller);
        return;
      }

      // No identity resolution: the SFU is not a tm8 identity, and the route
      // authenticates it by signature instead. Before readJsonBody, deliberately.
      if (method === 'POST' && pathname === VOICE_WEBHOOK_PATH && opts.voiceWebhookRoute) {
        if (await opts.voiceWebhookRoute(req, res, { requestId })) return;
      }

      // 398: the runtime's frames. The route resolves its own bearer (the only
      // place a bridge_runtime session is admitted) and reads its own body.
      if (opts.simpleBrowserRoute && await opts.simpleBrowserRoute(req,res)) return;
      if (method === 'POST' && pathname.startsWith(BRIDGE_RUNTIME_PATH_PREFIX) && opts.bridgeRuntimeRoute) {
        if (await opts.bridgeRuntimeRoute(req, res, { requestId })) return;
      }

      // W9c: no transport identity either: the route resolves its own bearer
      // (a link session, accepted on this route only) or takes a pairing code.
      if (method === 'POST' && pathname.startsWith('/link/v1/') && opts.remoteSpaceLinkRoute) {
        if (await opts.remoteSpaceLinkRoute(req, res, { requestId })) return;
      }

      const { value: body } = await readJsonBody(req, config.maxBodyBytes);

      const match = router.match(method, pathname);
      if (!match) throw fail('not_found', `no operation bound to ${method} ${pathname}`);
      counts = opts.onAnswered !== undefined;

      // BEFORE identity resolution, deliberately. Resolution reaches Postgres
      // (`resolveBearerIdentity`) and, for the exchange operations, can run
      // TWICE — so a flood that is going to be refused anyway must be refused
      // before it can spend a connection. It is after routing because the
      // limiter only guards the auth operations and needs `opName` to know.
      authRateLimiter?.check(match.opName, wsClientKey(req), body);

      // BEFORE identity resolution too: resolution itself takes a pooled
      // connection (`resolve_auth_session`/`touch_auth_session`), and a queued
      // read must not hold one while it waits. Commands never wait here.
      if (opts.readAdmission && match.op.kind === 'read') {
        // A client that leaves while its read is queued takes the read with it:
        // the waiter is dropped and the handler never runs (read-admission.ts).
        // `res` 'close' before a response is written is the disconnect. Not
        // `req` 'close' or `req.destroyed`: Node closes and destroys the
        // request stream as soon as its body has been consumed, which by now
        // it always has, so those would drop every read.
        const client = new AbortController();
        const onClose = (): void => {
          if (!res.writableFinished) client.abort();
        };
        res.once('close', onClose);
        if (res.destroyed || req.socket.destroyed) client.abort();
        try {
          releaseRead = await opts.readAdmission.acquire(client.signal);
        } catch (err) {
          // Nobody is left to answer.
          if (client.signal.aborted) {
            counts = false;
            return;
          }
          throw err;
        } finally {
          res.off('close', onClose);
        }
      }

      let identity: Awaited<ReturnType<typeof resolveIdentity>>;
      try {
        identity = await resolveIdentity(req.headers, {
          remoteAddress: req.socket.remoteAddress,
          disableAutoOwner: config.disableAutoOwner === true,
        });
      } catch (err) {
        /*
         * A CREDENTIAL EXCHANGE STANDS ON THE CREDENTIAL IN ITS BODY.
         *
         * Found live (2026-08-15, staging): a password reset revokes every
         * session, the browser keeps the revoked token in its HttpOnly
         * `tm8_session` cookie, fetch attaches it to every request — and this
         * resolution refused `auth.login` with `invalid token` BEFORE the
         * password was ever read. The correct new password was reported as
         * wrong, and no client-side act short of manually deleting the cookie
         * could ever break the loop (HttpOnly is out of script's reach).
         *
         * So for the two exchange operations only, a dead SESSION carrier is
         * stripped and resolution runs again — landing on the loopback
         * auto-owner or anonymous, exactly as if the stale cookie were absent.
         * Every other operation keeps refusing: presenting an invalid token
         * to a session-bearing call is still a refusal, not a downgrade.
         */
        const exchange = match.opName === 'auth.login' || match.opName === 'auth.signup';
        const unauthenticated = err instanceof Error && (err as { code?: string }).code === 'unauthenticated';
        /*
         * `auth.space.enter` (W3) is the one call where an explicit
         * `Authorization` beats a conflicting cookie: the header is the gate
         * session, the cookie is the pinned session of the space the browser
         * is leaving. Only the cookie is dropped; the header must still verify.
         */
        const enter = match.opName === 'auth.space.enter' && typeof req.headers.authorization === 'string';
        if (!(exchange || enter) || !unauthenticated) {
          throw err;
        }
        if (enter) {
          const { cookie: _cookie, ...headerOnly } = req.headers;
          identity = await resolveIdentity(headerOnly, {
            remoteAddress: req.socket.remoteAddress,
            disableAutoOwner: config.disableAutoOwner === true,
          });
        } else {
          const { authorization: _authorization, cookie: _cookie, ...bare } = req.headers;
          identity = await resolveIdentity(bare, {
            remoteAddress: req.socket.remoteAddress,
            disableAutoOwner: config.disableAutoOwner === true,
          });
        }
      }

      // W3 (T8c). Under enforce, a gate session reaches only the gate's ops.
      assertSpaceGate(config.spaceSessions, identity, match.opName);

      assertPersonRequest(identity, match.op);

      // W5: the per-(identity, space) failure bucket for auth.space.enter —
      // it needs the verified identity, so it cannot sit with `check` above.
      authRateLimiter?.checkIdentity(match.opName, identity.identityId, body);

      const handler = registry.get(match.opName);
      if (!handler) throw notImplemented(match.opName);

      const schema: ZodTypeAny | undefined = INPUT_SCHEMAS[match.opName];
      const requestBody = normalizeCommandInputForIdempotencyMode(
        match.op,
        body,
        // `!== false`, not `=== true`. This is the site that REWRITES the
        // caller's clientMutationId when idempotency is off, so reading an
        // absent field as "off" silently discards every caller's id.
        config.idempotencyEnabled !== false,
        schema,
      );
      const input = schema ? validate(schema, requestBody) : requestBody;

      const ctx: RequestContext = {
        op: match.op,
        opName: match.opName,
        params: match.params,
        query: url.searchParams,
        body: input,
        requestId,
        identity,
        headers: req.headers,
        method,
        path: pathname,
      };

      // The outcome, not just the attempt, feeds the per-principal failure
      // counter — see auth-rate-limit.ts for why counting attempts there would
      // be a lockout weapon rather than a defence. Any throw counts as a
      // failure: `invalid_credentials` is the one that matters, and the others
      // (a refused signup, a dead invite) are equally not-a-success.
      let result: HandlerResult | unknown;
      try {
        result = await handler(ctx);
      } catch (err) {
        authRateLimiter?.recordOutcome(match.opName, body, true, identity.identityId, wsClientKey(req));
        throw err;
      }
      authRateLimiter?.recordOutcome(match.opName, body, false, identity.identityId, wsClientKey(req));
      writeResult(res, requestId, result);
    } catch (err) {
      failure = err;
      sendWireError(res, err, requestId);
    } finally {
      releaseRead?.();
      if (counts) opts.onAnswered?.(performance.now() - arrivedAt, failure);
    }
  }

  return {
    http,
    config,
    registry,
    router,
    async listen() {
      const bound = await new Promise<{ host: string; port: number; url: string }>((resolveListen, rejectListen) => {
        http.once('error', rejectListen);
        http.listen(config.port, config.host, () => {
          http.removeListener('error', rejectListen);
          // Read the port back off the socket rather than trusting config:
          // `port: 0` (tests) binds an ephemeral port and must report the real one.
          const address = http.address();
          const port = typeof address === 'object' && address !== null ? address.port : config.port;
          resolveListen({
            host: config.host,
            port,
            url: `http://${config.host}:${port}`,
          });
        });
      });
      await opts.beforeServing?.();
      serve();
      return bound;
    },
    closePort() {
      refusing = true;
      // Each of the last answers ends its connection. Over one that stays open the next command would come here, unread.
      for (const res of answering) res.shouldKeepAlive = false;
      void closeHttp().catch(() => undefined);
    },
    isBusy: () => [...answering].some(({ req }) => req.method !== 'GET' && req.method !== 'HEAD'),
    close() {
      upgrades?.closeAll?.();
      return closeHttp();
    },
  };

  function closeHttp(): Promise<void> {
    return closed ??= new Promise((resolveClose, rejectClose) => {
      http.close((e) => (e ? rejectClose(e) : resolveClose()));
    });
  }
}

/** Zod failure → the taxonomy's `invalid_input`, with the issue list as details. */
function validate(schema: ZodTypeAny, body: unknown): unknown {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  throw fail('invalid_input', 'request body failed contract validation', {
    issues: parsed.error.issues,
  });
}

/**
 * DEV-6: a successful response is `{ data, requestId }` and nothing else —
 * in particular `nextCursor` lives inside `data.page` on list shapes, never
 * at the envelope level. The one sanctioned escape is a `raw` result, used by
 * `files.download`, which returns bytes rather than JSON by contract.
 */
function writeResult(res: ServerResponse, requestId: string, result: HandlerResult | unknown): void {
  if (isHandlerResult(result)) {
    if (result.kind === 'raw') {
      res.writeHead(result.status, {
        ...BASE_SECURITY_HEADERS,
        ...result.headers,
        'x-tm8-request-id': requestId,
      });
      res.end(result.body);
      return;
    }
    if (result.kind === 'raw-stream') {
      res.writeHead(result.status, {
        ...BASE_SECURITY_HEADERS,
        ...result.headers,
        'x-tm8-request-id': requestId,
      });
      const { stream } = result;
      // Headers are already on the wire, so a mid-stream read failure cannot
      // become a JSON error envelope — the honest move is to cut the
      // connection so the client sees a short body, never a corrupt 200.
      stream.on('error', () => {
        res.destroy();
      });
      // A departed client must not leave the source stream (and its fd) open.
      res.on('close', () => {
        stream.destroy?.();
      });
      stream.pipe(res);
      return;
    }
    sendJson(res, result.status ?? 200, requestId, result.data, result.headers);
    return;
  }

  sendJson(res, 200, requestId, result);
}

function sendJson(
  res: ServerResponse,
  status: number,
  requestId: string,
  data: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  sendRaw(res, status, requestId, envelope(data, requestId), extraHeaders);
}

/** Writes a JSON body verbatim — used only for `/health`, which is not an operation. */
function sendRaw(
  res: ServerResponse,
  status: number,
  requestId: string,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  res.writeHead(status, {
    ...BASE_SECURITY_HEADERS,
    ...extraHeaders,
    'content-type': 'application/json; charset=utf-8',
    'x-tm8-request-id': requestId,
  });
  res.end(JSON.stringify(body));
}
