import {browserCaptureOrigin} from './browser/capture-origin.js';
import { createConfiguredSimpleBrowser } from './browser/configured-simple.js';
import { SavedLoginStore } from './saved-logins/store.js';
import { createSavedLoginsRoute } from './saved-logins/route.js';
import { createConfiguredGeneralBrowserProviders } from './bridges/general-browser-provider.js';
import { seatAgentEnabled } from '@tm8/contract';
import type { BridgeBrowserConversations } from './bridges/browser-conversations.js';
import { ToolRuntime } from './tools/runtime.js';
import { McpSessionBindings } from './mcp/session-bindings.js';
import type { McpEndpointRoute } from './mcp/endpoint.js';
import { loadMcpServer } from './mcp/definitions.js';
import type { GoogleHostOptions } from './mcp/first-party/google/endpoints.js';
import { WorkspaceBridge } from './workspace/bridge.js';
import { WorkspaceService } from './workspace/service.js';
import { memberForClaims } from './workspace/handlers.js';
import { McpTestResultSchema } from '@tm8/contract';
/**
 * Bootstrap — assembles the frame and starts listening.
 *
 * This is the whole server today: a catalog-driven HTTP frame with an EMPTY
 * handler registry, a WS scaffold on `/v2/ws`, and a static seam for the
 * built UI bundle. It answers an honest `501 not_implemented` for every
 * operation, which is exactly what a node with no graph engine should say.
 *
 * W2 changes one line here — the registry gains handlers — and nothing else
 * about the frame moves.
 */
import type { IncomingMessage } from 'node:http';
import { resolve as pathResolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { CollabError, FILE_MAX_SIZE_BYTES_DEFAULT } from '@tm8/contract';
import { CredentialSessionLauncher, loadTenantUsers, TENANT_USERS_KNOB, useTenantUsers, type HarnessRegistry, type TenantUsers, type WarmLanePool } from '@tm8/execution';
import { ensureLaunchResources } from './bootstrap/launch-resources.js';
import { gatePosture, writeNodePolicy } from './projects/node-policy.js';

import { createDb } from './db/index.js';
import type { Db, DbClaims } from './db/types.js';
import { bootDesktopSidecar, desktopNodeId, desktopServerConfig, isDesktopProfile, report, returnOAuthToShell } from './desktop.js';
import { SidecarError } from './sidecar/errors.js';
import type { SidecarManager } from './sidecar/manager.js';
import {
  createControlChannel,
  createDurableEventPump,
  createWsServer,
  DbSubscriptionAuthorizer,
  InMemoryPresenceStore,
  InMemorySeqSource,
  PgDurableEventLog,
  PgDurableSeqSource,
  registerEventHandlers,
  SubscriptionRegistry,
  WorkspaceEventPublisher,
} from './events/index.js';
import { createExecutionRuntime, createLoopExecutorPort } from './facade/execution-handlers.js';
import type { LoopExecutorPort } from './scheduler/jobs/loops.js';
import type { ExecutionRuntime } from './facade/execution-handlers.js';
import { createDefaultScheduler, type Scheduler } from './scheduler/index.js';
import { commandEnvelope } from './facade/context.js';
import { createW2ExecutionDelivery, verifyDeliveryPrincipal, type W2ExecutionDeliveryWiring } from './facade/services/w2/execution.js';
import { HandlerRegistry, registerFacadeHandlers } from './facade/index.js';
import type { McpRegistryClient } from './mcp/registry.js';
import { jevAdvisorForKey } from './jev/jev-adapter.js';
import { createJevAdvisorResolver } from './jev/advisor.js';
import type { SpaceCredentialProbe } from './credentials/space-credential-probe.js';
import { DbServiceKeyStore } from './credentials/service-key-store.js';
import { SpaceLoginHomes } from './credentials/space-credential-home.js';
import { createW2BlobStore } from './files/w2-blob-store.js';
import { createDeletedFileBlobPurgeJob, createFileUploadSweepJob } from './scheduler/jobs/file-uploads.js';
import { createSpaceCredentialSweepJob } from './scheduler/jobs/space-credential-sweep.js';
import { createCompletedAutoCloseJob, createLostSessionReaperJob, lostAfterMsFromEnv } from './scheduler/jobs/lost-session-reaper.js';
import { createSessionArtifactReclaimJob, sessionHomeRetentionFromEnv } from './scheduler/jobs/session-artifact-reclaim.js';
import { createWorktreePoolJob } from './scheduler/jobs/worktree-pool.js';
import { createCredentialBindingSweepJob } from './scheduler/jobs/credential-binding-sweep.js';
import { createCredentialSessionEndingSweepJob } from './scheduler/jobs/credential-session-ending-sweep.js';
import { createMcpAuditRetentionJob } from './scheduler/jobs/mcp-audit-retention.js';
import { createMcpOAuthPendingSweepJob } from './scheduler/jobs/mcp-oauth-pending-sweep.js';
import { createBridgeFixSweepJob } from './scheduler/jobs/bridge-fix-sweep.js';
import { createBridgeMemoryProposalExpiryJob } from './scheduler/jobs/bridge-memory-proposal-expiry.js';
import { DbSpaceCredentialStore } from './credentials/space-credential-store.js';
import { createEventSubjectBackfillJob } from './scheduler/jobs/event-subject-backfill.js';
import { createRetentionSweeps } from './scheduler/jobs/retention-sweeps.js';
import { createSkillScanCleanupJob } from './scheduler/jobs/skill-scan-cleanup.js';
import { createSearchIndexerJob, createSearchMaintenanceJob, type EmbedStage } from './scheduler/jobs/search-indexer.js';
import { readSearchConfig } from './search/config.js';
import { ModelHost } from './search/model-host.js';
import { createSearchCapabilities } from './search/query.js';
import { embedCommand, embedEnvironment, embedProgramArgs, findEmbedProgram, VectorRuntime } from './search/vectors.js';
import { createClipboardStore } from './files/clipboard-store.js';
import { createLoopbackOwnerResolver } from './identity/loopback.js';
import { sessionIssuedHere } from './identity/pg-auth.js';
import { createTrackingObserverJob } from './tracking/observer.js';
import { createCommitRecorderJob } from './tracking/commit-recorder.js';
import { createSessionIdentityResolver, createSocketIdentityResolver } from './http/identity-resolver.js';
import { createForgeWatcherJob } from './tracking/loops.js';
import { createAttentionDeliveryJob } from './facade/services/attention/index.js';
import { createTaskNudgeJob } from './tracking/task-nudges.js';
import { createFormDeliveryJob, FormDeliveryDrain } from './facade/services/w2/form-delivery.js';
import { createSpawnModeHandlers } from './facade/services/w2/form-delivery-spawn.js';
import {
  dispatchSessionMessages,
  type DispatchableRoute,
  type MessageDeliveryPort,
} from './facade/services/w2/message-dispatch.js';
import {
  loadConfig,
  resolveClipboardDir,
  resolveServerDataDir,
  type ServerConfig,
} from './http/config.js';
import { createArtifactPreviewHandler, createArtifactPreviewServer } from './http/artifact-preview.js';
import { createFacadeServer, type FacadeServer, type UpgradeTarget } from './http/server.js';
import { ReadAdmission, readLimitForPool } from './http/read-admission.js';
import type { IdentityResolver, RequestIdentity } from './http/types.js';
import { autoOwnerResolver } from './http/security.js';
import { announceNodeClaim } from './identity/node-claim-boot.js';
import { createStaticHandler } from './http/static.js';
import { createRemoteServerProxy } from './http/remote-proxy.js';
import { HttpsRemoteInvokeForwarder } from './remote/link-forwarder.js';
import { DbServerStore } from './remote/server-store.js';
import { DbSpaceLinkStore } from './credentials/space-link-store.js';
import type { RemoteSpaceLinkRoute } from './facade/handlers/w2/space-link-remote-route.js';
import { directoryTargetResolver } from './remote/directory-resolver.js';
import { createW2FileUploadRoute } from './http/w2-file-upload.js';
import { createClipboardUploadRoute } from './http/clipboard-upload.js';
import { createVaultCapturePage } from './vault/capture-page.js';
import { productionAttestation } from './vault/agent-isolation.js';
import { vaultPasteGuardFromEnv, vaultRelayConfigFromEnv } from './vault/config.js';
import { createPasteGuard } from './vault/paste-guard.js';
import { createVaultRelay } from './vault/relay.js';
import { createVoiceWebhookRoute } from './http/voice-webhook.js';
import { ConnectionAuthRelay, lazyRuntimeLink } from './bridges/connection-auth.js';
import { InMemoryVoiceRosterStore } from './voice/roster.js';
import {
  createCredentialStreamSweepJob,
  createPtyAttachAuthorizer,
  createPtyAuditLogger,
  createPtyCredentialRecheck,
  createPtyWsServer,
  isPtyUpgrade,
  type CredentialStreamPort,
  type PtyAttachAuthorizer,
  type PtyWsServer,
} from './pty/index.js';
import { readTm8SessionCookie } from './http/session-cookie.js';
import { BridgeRuntimeHub, isBridgeRuntimeUpgrade } from './bridges/runtime/hub.js';
import { bridgeGroupPort, createBridgeCommands, createBridgeKeeper } from './bridges/commands/index.js';
import { createBridgeRuntimeRoute } from './bridges/runtime/routes.js';
import { createBridgeAsks } from './bridges/asks/service.js';
import { createBridgePostApprovals } from './bridges/post-approvals/service.js';
import { createMemoryOneTimeSink } from './bridges/asks/sink.js';
import { BridgeRuntimeSupervisor } from './bridges/runtime/supervisor.js';
import { slackRuntimePlan } from './bridges/runtime/slack-runtime.js';
import { REPO_ROOT } from './configs/locate.js';
import { BridgeMediaFetcher } from './bridges/runtime/media.js';
import { createLocalTranscriber, findTranscriber } from './bridges/runtime/transcribe.js';
import { createBridgeSessionDelivery } from './bridges/runtime/deliver.js';
import type { BridgeCommandHook } from './bridges/runtime/command-hook.js';
import { bridgeWatchdogJob } from './scheduler/jobs/bridge-watchdog.js';
import { createTelemetry, type Telemetry } from './telemetry/index.js';
import { MachineReader } from './telemetry/machine.js';
import { TranscriptFeed } from './transcript/feed.js';
import { createSessionTranscripts } from './transcript/session-transcript.js';
import { TALK_JOB_NAME, TalkRecorder, createTalkJob } from './talk/recorder.js';
import { HostMetricsSampler } from './node-metrics/host-metrics.js';
import { createTokenRenewalJob } from './come-back/held.js';
import { createComeBackJob } from './come-back/job.js';
import { createTakeUpLaunchesJob, createTypeWaitingJob, waitingMessages } from './come-back/taken.js';
import { SessionHosts } from './hosts/index.js';
import { LOCAL_KEY_ID, localKeyProvider } from './credentials/key-provider.js';
import pg from 'pg';
import { WsAdmissionController } from './http/ws-admission.js';
import {
  ChatOrchestrator,
  ChatTurnPublisher,
  composeChatBootstrap,
  type AgentRuntime,
  type ResolveChatLaunchConfig,
  type ResolveChatCredentialEnv,
  type ResolveChatMcpSelection,
  type ResolveChatPreparedLaunch,
  type ChatHarnessComposition,
} from './chat/index.js';
import { ChatCleanupRetryQueue } from './chat/cleanup-retries.js';

export interface ChatBootstrapOptions {
  readonly runtime: AgentRuntime;
  readonly resolveLaunchConfig: ResolveChatLaunchConfig;
  readonly resolveCredentialEnv?: ResolveChatCredentialEnv;
  /** §5.3: lets a changed connector selection reach the next turn. */
  readonly resolveMcpSelection?: ResolveChatMcpSelection;
  readonly harnessRegistry?: HarnessRegistry;
  readonly resolvePreparedLaunch?: ResolveChatPreparedLaunch;
  readonly onError?: (error: unknown) => void;
}

/**
 * Factory form: bootstrap owns db/dataDir construction, so a production
 * caller cannot build the chat block up front. main() passes
 * `composeChatBootstrap`; the factory runs only once a database exists.
 */
export type ChatBootstrapFactory = (ctx: {
  db: Db;
  dataDir: string;
  baseUrl: string;
  nodeId: string;
  onCleanupFailure?: ChatHarnessComposition['onCleanupFailure'];
  generalBrowser?: ChatHarnessComposition['generalBrowser'];
}) => ChatBootstrapOptions;

export interface BootstrapOptions {
  readonly generalBrowserProvider?: import('@tm8/execution').GeneralBrowserLaunchProvider;
  /** Authenticated remote browser launch provider; absent stays off for every chat origin. */
  readonly generalBrowser?: ChatHarnessComposition['generalBrowser'];
  /** Reviewed, authenticated fixture browser capability for every WhatsApp session. Absent stays off. */
  readonly browserConversations?: BridgeBrowserConversations;
  readonly config?: ServerConfig;
  /** Provider runtime block or factory; absent stays 501. */
  readonly chat?: ChatBootstrapOptions | ChatBootstrapFactory;
  /**
   * Start the R26 scheduler and its periodic jobs.
   *
   * DEFAULT FALSE, and that default is the point. `bootstrap()` is called by
   * every production-parity test harness in the suite, each of which creates a
   * server against a scratch database and then drops it. A scheduler started
   * there is never stopped by anyone — it keeps polling a database that no
   * longer exists, for the lifetime of the test PROCESS, interfering with every
   * later test in the same worker. (Measured: four `w3/agentic` files started
   * failing when the observer was started unconditionally.)
   *
   * Background work belongs to a process that owns its own lifetime and can
   * shut it down. That is `main()`, which passes true and stops it on signal.
   */
  readonly startBackgroundJobs?: boolean;
  /** Settles when tm8 is told to stop while it still starts. Then the start waits for no tidying up any more. */
  readonly stopAsked?: Promise<unknown>;
  /**
   * Handlers to mount. Empty by default — see facade/registry.ts for why an
   * empty registry is the current acceptance criterion rather than a gap.
   */
  readonly registry?: HandlerRegistry;
  /**
   * The vendor probe `credentials.space.create`/`rekey` run before storing a
   * pasted key (SC-3, I6). Absent means the real vendor probe. A harness passes
   * a deterministic one so a test run never calls a vendor over the network.
   */
  readonly spaceCredentialProbe?: SpaceCredentialProbe;
  /**
   * The Google first-party connector host (§8.1). Absent means the real one:
   * Google's static endpoints and the client from TM8_GOOGLE_OAUTH_CLIENT_ID and
   * TM8_MCP_CLIENT_SECRET_GOOGLE. A harness passes a fixture provider so a test
   * run never calls Google.
   */
  readonly googleConnectors?: GoogleHostOptions;
  /**
   * The MCP Registry reader (`mcp.registry.*`). Absent means the live registry.
   * A harness passes one with a fixture fetch so a test run never calls it.
   */
  readonly mcpRegistry?: McpRegistryClient;
}

export interface BootstrappedServer {
  readonly server: FacadeServer;
  /**
   * Present only when `startBackgroundJobs` was set. Whoever asked for it owns
   * stopping it — a started scheduler with no owner is the defect the option's
   * own docblock describes.
   */
  readonly scheduler?: Scheduler | undefined;
  readonly subscriptions: SubscriptionRegistry;
  readonly events: WorkspaceEventPublisher;
  readonly url: string;
  /**
   * The execution block, when this node has one. Exposed so whoever owns the
   * process lifetime can call `recordShutdown` before exiting — the reason a
   * session died is only knowable first-hand from the process it died with,
   * and after that only inferable (171).
   */
  readonly execution?: ExecutionRuntime | undefined;
  /** The programs that hold the agents (490). Whoever owns the process closes them last: the agents go on there. */
  readonly sessionHosts?: Pick<SessionHosts, 'away' | 'close'> | undefined;
  /**
   * The recorder of the Observe dashboard, with the background jobs. Whoever owns
   * the process tells it when the process is asked to stop: without that word the
   * next start can only say that this one died.
   */
  readonly telemetry?: Pick<Telemetry, 'stop'> | undefined;
  /**
   * The graph connection, when one was configured. Undefined on a
   * database-less node — see the guard in `bootstrap`. Callers that own the
   * process lifetime must `await db.end()` at shutdown.
   */
  readonly db: Db | undefined;
  /**
   * Shutdown handle for the W2 B2 delivery pool, when one was configured.
   *
   * Deliberately narrowed. The wiring object also carries
   * `messageDelivery`, and exposing that here would make the delivery identity
   * reachable from anything holding a `BootstrappedServer` — which is every
   * test that boots a node. The pool, the port and the principal stay private
   * to the delivery service; this hands out the ability to CLOSE it, to take no
   * more from the line before that, and to ask whether something is on its way.
   */
  readonly delivery: Pick<W2ExecutionDeliveryWiring, 'typeNoMore' | 'isBusy' | 'close'> | undefined;
  /**
   * The SECOND-ORIGIN artifact-preview listener (design §9), only when the
   * node is explicitly configured with one (TM8_PREVIEW_HOST/PORT) AND has a
   * database to resolve capabilities against. In the same-origin default the
   * renderer is a `/p/` route on the app socket and this stays undefined.
   * Narrowed to `url` + `close` for the same reason `delivery` is.
   */
  readonly preview: { readonly url: string; readonly port: number; close(): Promise<void> } | undefined;
  /**
   * Kills the supervised bridge runtimes (WhatsApp, Slack) synchronously and
   * stops restarting them. The shutdown path calls it FIRST: `server.close()`
   * can wait on a runtime's own live connections, and a runtime left running
   * past the process outlives it (stop_prod SIGKILLs this process, never its
   * children), then picks up the next server's token and runs twice.
   */
  readonly stopBridgeRuntimes: () => void;
  /**
   * The `#claim=` URL, present only while this node is UNCLAIMED.
   *
   * It is already printed to stdout, which is the whole story for a server
   * install. It is returned as well because a double-clicked `.app` has no
   * stdout anyone will ever read: the desktop shell opens this instead of the
   * bare origin, so the first-run ceremony is a screen rather than a treasure
   * hunt through a terminal that does not exist.
   */
  readonly claimUrl: string | undefined;
}

export async function bootstrap(opts: BootstrapOptions = {}): Promise<BootstrappedServer> {
  const config = opts.config ?? loadConfig();
  const registry = opts.registry ?? new HandlerRegistry();

  /**
   * The composition root, and the only place lanes are joined.
   *
   * Each block owns a directory and EXPORTS a `register*Handlers`; none of
   * them import each other and none of them construct a pool. That is what
   * keeps four concurrent lanes from editing the same file — and it is why
   * this is the one function that knows the whole server exists.
   *
   * No database configured means no handlers registered, which means every
   * operation keeps answering an honest 501 (DEV-13). That is deliberate: a
   * node with nowhere to read from should say it has not implemented the
   * operation, rather than boot successfully and then fail per-request with a
   * connection error that looks like an outage.
   */
  const db = config.databaseUrl
    // `!== false`, not `=== true`: an absent field means "not overridden", and
    // must inherit the ON default rather than read as off.
    ? createDb(config.databaseUrl, {
        idempotencyEnabled: config.idempotencyEnabled !== false,
        ...(config.dbPoolMax !== undefined ? { max: config.dbPoolMax } : {}),
        ...(config.dbStatementTimeoutMs !== undefined
          ? { statementTimeoutMillis: config.dbStatementTimeoutMs }
          : {}),
      })
    : undefined;
  // Decision 29: pin this node's project-folders policy (owner role, before
  // anything serves). A failed write refuses boot; see projects/node-policy.ts.
  if (config.databaseUrl) {
    // A node whose app role is not the owner (the desktop app's own Postgres) names an owner
    // connection for this one write; elsewhere the app URL already is the owner.
    const ownerUrl = process.env.TM8_OWNER_DATABASE_URL?.trim() || config.databaseUrl;
    const folders = await writeNodePolicy(ownerUrl, gatePosture(config));
    console.log(`  project folders: ${folders === 'shared' ? 'shared across spaces (loopback-only node)' : 'one space per folder'}`);
  }
  // Say who the loopback socket trusts. An ssh -L tunnel lands on 127.0.0.1
  // with no forwarding header, so on a single node it IS the owner — the one
  // fact an operator letting a second machine in must not have to infer.
  if ((config.nodeMode ?? 'single') === 'multi') {
    console.log('  node mode: multi — no loopback auto-owner; every caller signs in');
  } else if (config.disableAutoOwner !== true) {
    console.log(
      `  node mode: single — anything reaching ${config.host}:${config.port} directly (an ssh -L tunnel ` +
        'included) is the owner. To let another machine in: TM8_NODE_MODE=multi behind a TLS proxy, ' +
        'see docs/ops/OPERATOR-GUIDE.md',
    );
  }
  const dataDir = config.dataDir ?? resolveServerDataDir();
  const configuredBrowser = db && process.env.TM8_BROWSER_SIMPLE !== '1' ? await createConfiguredGeneralBrowserProviders({env:process.env,dataDir,db}) : null;
  const fileMaxSizeBytes = config.fileMaxSizeBytes ?? FILE_MAX_SIZE_BYTES_DEFAULT;
  const owner = db ? createLoopbackOwnerResolver(db) : undefined;
  const blobStore = db ? createW2BlobStore({ dataDir, maxSizeBytes: fileMaxSizeBytes }) : undefined;
  // Node-local by construction: the directory hangs off THIS node's dataDir, so
  // a path minted here is only ever handed to a PTY this node owns.
  const clipboardStore = db
    ? createClipboardStore({
        clipboardDir: config.clipboardDir ?? resolveClipboardDir(process.env, dataDir),
        ...(config.clipboardMaxBytes !== undefined ? { maxBytes: config.clipboardMaxBytes } : {}),
        ...(config.clipboardRetentionDays !== undefined
          ? { retentionDays: config.clipboardRetentionDays }
          : {}),
      })
    : undefined;

  /**
   * ONE identity path for every transport — the rule lives in
   * `http/identity-resolver.ts` so a test can reach it; this is the wiring.
   */
  const identityResolver: IdentityResolver | undefined = db
    ? createSessionIdentityResolver({
        db,
        owner: owner!,
        ...(config.spaceSessions ? { spaceSessions: config.spaceSessions } : {}),
      })
    : undefined;

  // One node id for every row this process records against itself: its work
  // sessions, worktree allocations and ghost candidates, and its tool runs
  // (ToolRuntime below). `<host>:<port>` is the default, but the desktop app's
  // ephemeral port would change it on every launch, orphaning all of them. See
  // `desktopNodeId`.
  const nodeId = isDesktopProfile() && dataDir ? desktopNodeId(dataDir) : `${config.host}:${config.port}`;

  // The programs beside tm8 that hold its agents, so that a restart of tm8 ends nobody (490, hosts/index.ts). Unset, tm8
  // holds them itself, and they end with it.
  const hostSockets = process.env.TM8_SESSION_HOSTS?.trim();
  // Customers whose Spaces run as a system user of their own, each in a host of its own (hosts/index.ts). Unset: none,
  // and nothing below reads it. A list that is wrong stops the start here, before anything runs as the wrong user.
  const tenants = readTenantUsers(process.env, { hostSockets, dataDir, autoOwnerOff: (config.nodeMode ?? 'single') === 'multi' || config.disableAutoOwner === true });
  useTenantUsers(tenants);
  const sessionHosts = db && hostSockets ? new SessionHosts({ sockets: hostSockets, nodeId, db, tenants }) : undefined;

  /**
   * The execution block builds its OWN PtyHostService and hands it back.
   *
   * It has to. `PtyHostService` takes `onSessionStatus` only at construction,
   * and that sink must close over the SpawnService holding the spawner's
   * claims — `work_session_transition` → `require_space_member` →
   * `require_identity` has no node-admin bypass (002_identity.sql:297). A host
   * constructed here and passed in could not carry that sink, so a PTY exiting
   * would raise 42501, the transition would be dropped, and the work_session
   * would sit at 'running' forever: a ghost the UI paints as a live agent and
   * the concurrency cap counts against every future spawn. Silent, and it
   * compounds. Hence `createExecutionRuntime` rather than a symmetrical
   * `registerExecutionHandlers` here.
   */
  const execution = db
    ? createExecutionRuntime({
        generalBrowserProvider: opts.generalBrowserProvider ?? configuredBrowser?.worker,
        onBrowserSessionEnd: configuredBrowser?.releaseSession,
        db,
        config,
        dataDir,
        owner,
        nodeId,
        hosts: sessionHosts,
      })
    : undefined;

  if (db && config.launchBootstrap) {
    const seeded = await ensureLaunchResources({
      db,
      owner: await owner!(),
      projectDir: config.launchProjectDir ?? process.cwd(),
    });
    if (seeded.spaces > 0) {
      console.log(
        `  launch bootstrap: ${seeded.spaces} space(s), project ${seeded.projectId}, ` +
          `${seeded.teammatesCreated} teammate(s) created, ${seeded.teammatesUpdated} repaired, ` +
          `${seeded.teammatesRetired} per-model teammate(s) retired`,
      );
    }
  }

  // Ephemeral presence (DEV-4): in-process, no table, dies with the process.
  // Declared before the registration block because `presence.get` is only
  // mounted when a presence source exists — see registerEventHandlers.
  const presence = new InMemoryPresenceStore();
  // The Workspace remote bridge (Spec C): live windows and in-flight forwards,
  // in memory like presence, shared by the socket and the HTTP handlers.
  const workspaceBridge = new WorkspaceBridge();
  // Spec D: the stored workspaces, written through the shared reducer and
  // pushed to the owner's own windows over that bridge.
  const workspaceService = db ? new WorkspaceService({ db, bridge: workspaceBridge }) : undefined;
  const subscriptions = new SubscriptionRegistry();
  // Bridges §2.5: begin's QR or pairing code, to the begin caller's own human sockets only, never stored.
  const bridgeConnectionAuth = new ConnectionAuthRelay(subscriptions);
  const chatCleanupRetries = new ChatCleanupRetryQueue();
  // Factory callers get the composed context; block callers pass through
  // unchanged (every test harness injects the block form directly).
  const chatBlock: ChatBootstrapOptions | undefined =
    db && opts.chat
      ? typeof opts.chat === 'function'
        ? opts.chat({ db, dataDir, baseUrl: `http://127.0.0.1:${config.port}`, nodeId: desktopNodeId(dataDir),
            onCleanupFailure: chatCleanupRetries.schedule, generalBrowser: opts.generalBrowser ?? configuredBrowser?.chat })
        : opts.chat
      : undefined;
  // Lease-critical chat writes get their own two connections (see
  // ChatOrchestratorOptions.leaseDb): a turn whose renewals and failure record
  // queued behind a saturated main pool froze on 2026-10-20 with its lease
  // unreleased. Same role, claims and server-side timeouts as `db`.
  const chatLeaseDb = db && chatBlock && config.databaseUrl
    ? createDb(config.databaseUrl, {
        max: 2,
        idempotencyEnabled: config.idempotencyEnabled !== false,
        ...(config.dbStatementTimeoutMs !== undefined
          ? { statementTimeoutMillis: config.dbStatementTimeoutMs }
          : {}),
      })
    : undefined;
  const chat = db && chatBlock
    ? new ChatOrchestrator({
        db,
        ...(chatLeaseDb ? { leaseDb: chatLeaseDb } : {}),
        runtime: chatBlock.runtime,
        publisher: new ChatTurnPublisher(subscriptions),
        resolveLaunchConfig: chatBlock.resolveLaunchConfig,
        // The two observation budgets are operational knobs, so they come from
        // the environment rather than from a rebuild (see ServerConfig).
        turnTimeouts: {
          ...(config.chatIdleTimeoutMs !== undefined ? { observation: config.chatIdleTimeoutMs } : {}),
          ...(config.chatToolTimeoutMs !== undefined ? { tool: config.chatToolTimeoutMs } : {}),
        },
        ...(chatBlock.harnessRegistry ? {
          registry: chatBlock.harnessRegistry,
          resolvePreparedLaunch: chatBlock.resolvePreparedLaunch!,
          nodeId: desktopNodeId(dataDir),
        } : {}),
        ...(chatBlock.resolveCredentialEnv ? { resolveCredentialEnv: chatBlock.resolveCredentialEnv } : {}),
        ...(chatBlock.resolveMcpSelection ? { resolveMcpSelection: chatBlock.resolveMcpSelection } : {}),
        ...(chatBlock.onError ? { onError: chatBlock.onError } : {}),
        // Attached files reach the teammate as content, not just ids.
        ...(blobStore ? { attachmentBlobs: blobStore } : {}),
        // F2: only the production (factory) composition gets the boot sweep —
        // block-form test harnesses must never see sweep queries.
        ...(typeof opts.chat === 'function'
          ? { sweepClaims: { identityId: (await owner!()).identityId, nodeAdmin: true } }
          : {}),
      })
    : undefined;

  // Voice-channel roster (voice plan §2). Ephemeral for the same reason
  // presence is, but sourced from LiveKit webhooks rather than from client
  // claims — see voice/roster.ts on why they are two stores and not one.
  const voiceRoster = new InMemoryVoiceRosterStore();

  /**
   * W2 B2's live delivery, and THE ONE PLACE A SECOND DATABASE IDENTITY IS
   * DECIDED ON.
   *
   * `TM8_DELIVERY_DATABASE_URL` must authenticate as `tm8_delivery_worker`.
   * Absent it, delivery is simply not wired and the node behaves exactly as it
   * did before — a stored message is still stored, it is just never pushed at a
   * live terminal. That is the honest degraded mode: `tm8_app` provably cannot
   * assume this role, so there is no fallback to invent.
   */
  const deliveryUrl = process.env['TM8_DELIVERY_DATABASE_URL'];
  // Fails the BOOT on a wrong-role URL — above the deliberately empty catch at
  // messages-handoffs.ts:351 that swallows delivery failures. A lazy check would
  // be discarded there and the node would boot clean while silently delivering
  // nothing. This runs before `server.listen()`, so the node never serves.
  if (execution && deliveryUrl) await verifyDeliveryPrincipal(deliveryUrl);
  const delivery =
    execution && deliveryUrl
      ? createW2ExecutionDelivery({
          connectionString: deliveryUrl,
          pty: execution.pty,
          promptSettlement: execution.promptSettlement,
          ...(db ? { waiting: waitingMessages(db, nodeId) } : {}),
        })
      : undefined;

  /**
   * Tier B credentials. Built HERE because it needs the PTY host, and the PTY
   * host is a composition-root object: `createExecutionRuntime` owns it (it
   * takes `onSessionStatus` only at construction), and `delivery` above is
   * handed the very same instance. A second PtyHostService would be a second
   * process registry, so a login terminal started through one would be
   * invisible to the other's kill.
   *
   * Conditional on `execution` for the same reason `delivery` is: with no
   * runtime there is no PTY, and these four operations start real processes.
   * Absent, they are simply not mounted — the honest degraded mode.
   */
  /**
   * Doc 13 §3h / R9 (257): after a switch to private or a revoke commits, the
   * space-credential catalog (W10b) closes every already-open PTY socket the
   * credential no longer admits. LATE-BOUND because the PTY socket server is
   * composed below, after the facade deps; until it exists nothing is open.
   */
  let credentialStreamTarget: Pick<PtyWsServer, 'recheckCredentialStreams'> | undefined;
  const credentialStreams: CredentialStreamPort = {
    closeUnpermittedStreams: async (sessionIds) =>
      credentialStreamTarget ? credentialStreamTarget.recheckCredentialStreams(sessionIds) : 0,
  };

  const credentials = execution
    ? {
        launcher: new CredentialSessionLauncher({ pty: execution.pty }),
        agentSessions: execution.spawnService,
        streams: credentialStreams,
        ...(chat ? { credentialsChanged: () => chat.recheckCredentials() } : {}),
        dataDir,
        ...(opts.spaceCredentialProbe ? { probeSpaceCredential: opts.spaceCredentialProbe } : {}),
      }
    : undefined;

  /**
   * Forms W2 (214): the form_deliveries drain. Built here because it needs the
   * delivery seam, which reaches no handler through FacadeDeps. It runs under
   * the node owner's claims — the server delivers, resumes and spawns, not the
   * respondent (coordinator ruling) — and is driven four ways: the submit and
   * cancel post-commit hooks, drain-on-live below, and the backstop tick.
   */
  const formDelivery = db && owner
    ? new FormDeliveryDrain({
        db,
        claims: async () => {
          const o = await owner();
          return { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'forms-delivery' };
        },
        ...(delivery ? { delivery: delivery.messageDelivery as unknown as MessageDeliveryPort } : {}),
        // §7.3's spawn modes (215): resume, spawn_new, target=new_session. Only
        // where this node can spawn; without it those rows wait like `queue`.
        ...(execution ? { notLive: createSpawnModeHandlers({ spawner: execution.spawnService }) } : {}),
      })
    : undefined;
  if (formDelivery) execution?.spawnService.onSessionLive((sessionId) => formDelivery.onSessionLive(sessionId));
  if (delivery) execution?.spawnService.onSessionLive(() => delivery.typeWaiting());

  let remoteSpaceLinkRoute: RemoteSpaceLinkRoute | undefined;
  // §7.1 / G14: handed over by `registerMcpRuntimeHandlers`, built from the same
  // proxy ports as `mcp.proxy.request`, and mounted on the HTTP frame below.
  let mcpEndpointRoute: McpEndpointRoute | undefined;
  // The loop executor port, when this node can fire a loop (see below).
  let loopExecutor: LoopExecutorPort | undefined;
  // Tools v2 PR-C: also handed to the loop executor below, so a loop can run a tool.
  let tools: ToolRuntime | undefined;
  /**
   * Bridges B1b-4: the command executor (v2 §4), built once where the spawn
   * service exists. The SAME instance fills the `bridgeCommands` slot below,
   * which the runtime's inbound route and the watchdog's sweep read; without
   * it nothing a group sends is a command.
   */
  /**
   * Secure Vault's chat paste guard (MSG 6 Journey A step 3; vault/paste-guard.ts), read once
   * here. TM8_VAULT_PASTE_GUARD=off, the default, builds nothing and every message is stored as
   * sent; any value but off or on refuses to boot. On, secret-shaped text a person sends through
   * messages.post, messages.edit, chat.start or a bridged chat is redacted before it is stored.
   */
  const pasteGuardConfig = vaultPasteGuardFromEnv(process.env);
  const pasteGuard = pasteGuardConfig ? createPasteGuard(pasteGuardConfig) : undefined;
  if (pasteGuardConfig) console.info(`[tm8] vault paste guard on (vault ${pasteGuardConfig.vaultAvailable ? 'on' : 'off'})`);
  // 426: set once the runtime hub below exists; the group port reads it per command.
  let bridgeHubRef: BridgeRuntimeHub | undefined;
  /**
   * L4 bridge asks (448): choices, single-use approval tokens and hidden
   * one-time values over a bridge. Off unless TM8_BRIDGE_ASKS=1. The sink is
   * memory-only until L2's one-time values store (PR #1527) replaces it.
   */
  /**
   * Search (510/511). Keyword search needs nothing but the index. The object
   * is shared with the model host, which fills in the query embedder and the
   * reranker once its program and model files are found, and clears them again
   * if it goes away: `search.query` reads it on every request.
   */
  const searchConfig = readSearchConfig(process.env, dataDir);
  const searchCapabilities = createSearchCapabilities({ budgetMs: searchConfig.budgetMs, indexing: searchConfig.indexer });
  const bridgeAsks = db && process.env.TM8_BRIDGE_ASKS === '1'
    ? createBridgeAsks({ db, sink: createMemoryOneTimeSink(), log: (line) => console.warn(line) })
    : undefined;
  /** 494: campaign posts approved by a quoted WhatsApp reply. Off unless TM8_BRIDGE_POST_APPROVALS=1. */
  const bridgePostApprovals = db && process.env.TM8_BRIDGE_POST_APPROVALS === '1'
    ? createBridgePostApprovals({ db, log: (line) => console.warn(line) })
    : undefined;
  if (bridgeAsks) {
    const sweep = setInterval(() => { void bridgeAsks.expire().catch((err) => console.warn(`[bridge asks] expire failed: ${(err as Error).message}`)); }, 60_000);
    sweep.unref();
  }
  const bridgeCommandExecutor = db && execution
    ? createBridgeCommands({
        db,
        spawnService: execution.spawnService,
        logger: { warn: (message) => console.warn(`[bridges] ${message}`) },
        // 426: the hub is built further down; the port reads it when a command runs.
        groups: bridgeGroupPort(db, () => bridgeHubRef),
      })
    : undefined;
  if (db) {
    if (config.remoteSpaceLinks === true) {
      console.warn(`remote space links: ON (TM8_REMOTE_SPACE_LINKS)${
        config.remoteSpaceLinksAllowLoopback === true ? ' — DEV loopback targets allowed' : ''}`);
    }
    const mcpBindings = new McpSessionBindings(db);
    const serviceKeys = new DbServiceKeyStore({ db, dataDir });
    const spaceServiceKeys = new DbSpaceCredentialStore({ db, dataDir });
    tools = execution ? new ToolRuntime({ db, pty: execution.pty, spawnService: execution.spawnService, dataDir,
      baseUrl: config.publicOrigin ?? `http://${config.host}:${config.port}`, nodeId }) : undefined;
    /**
     * Loops (design 01a182d4 §3.3): ONE executor port, shared by the scheduler
     * job below and by `loops.runNow` / `loops.runs.stop`, so a manual run
     * fires and stops through exactly the path a scheduled one does. The
     * delivery seam is the same one `execution.dispatch` gets: without it a
     * null-runner loop still STORES its request on the task — the dispatcher
     * finds it on its next wake — but nothing is pushed at a live terminal.
     */
    loopExecutor = execution && owner
      ? createLoopExecutorPort({
          db,
          pty: execution.pty,
          spawnService: execution.spawnService,
          resolveOwner: owner,
          nodeId: execution.nodeId,
          // Tools v2 PR-C: the scheduled-run entry point a tool loop fires.
          ...(tools ? { tools } : {}),
          ...(delivery ? { dispatchDelivery: delivery.messageDelivery } : {}),
        })
      : undefined;
    registerFacadeHandlers(registry, {
      ...(opts.mcpRegistry ? { mcpRegistry: opts.mcpRegistry } : {}),
      telemetry: { nodeId, jobs: () => scheduler?.status().jobs },
      talk: { nodeId, recordNow: () => { if (scheduler?.has(TALK_JOB_NAME)) void scheduler.runNow(TALK_JOB_NAME); } },
      ...(tools ? { tools } : {}),
      // Bridges B1b-5/B1b-7: the QR relay, and the runtime hub (built further down,
      // so reached per call; B1b-7 closed the gap where begin answered 'offline').
      bridges: { connectionAuth: bridgeConnectionAuth, runtime: lazyRuntimeLink(() => bridgeHub) },
      // The same instance as the `bridgeCommands` slot below.
      ...(bridgeCommandExecutor ? { bridgeCommands: bridgeCommandExecutor } : {}),
      ...(bridgeAsks ? { bridgeAsks } : {}),
      search: searchCapabilities,
      ...(bridgePostApprovals ? { bridgePostApprovals } : {}),
      ...(loopExecutor && execution ? { loops: {
        executor: loopExecutor,
        unmetSetting: (claims, request) => execution.spawnService.unmetSetting(claims, request),
      } } : {}),
      mcp: {
        dataDir,
        callbackUrl: `${config.publicOrigin ?? `http://${config.host}:${config.port}`}/mcp/oauth/callback`,
        definition: (claims, serverId) => db.tx(claims, q => loadMcpServer(q, serverId)),
        google: opts.googleConnectors ?? {
          client: () => {
            const clientId = process.env.TM8_GOOGLE_OAUTH_CLIENT_ID;
            const clientSecret = process.env.TM8_MCP_CLIENT_SECRET_GOOGLE;
            return clientId && clientSecret ? { clientId, clientSecret } : undefined;
          },
        },
        figma: { client: () => {
          const clientId=process.env.TM8_MCP_CLIENT_ID_FIGMA_API;
          const clientSecret=process.env.TM8_MCP_CLIENT_SECRET_FIGMA_API;
          return clientId && clientSecret ? {clientId,clientSecret} : undefined;
        } },
        authorize: async (claims, sessionId, serverId) => {
          if (claims.authKind === 'agent_runtime') {
            if (!claims.authSessionId) throw new CollabError('forbidden', 'MCP runtime unavailable');
            await db.rpc(claims, 'authorize_chat_runtime_effect', [sessionId, claims.authSessionId]);
          }
          return mcpBindings.authorize(claims, sessionId, serverId);
        },
        maxBodyBytes: config.maxBodyBytes,
        onChatConnector: (chatId, serverId) => chat?.connectorAnswered(chatId, serverId),
        onEndpoint: (route: McpEndpointRoute) => { mcpEndpointRoute = route; },
        recordTest: async (claims, serverId, result) => {
          const health = McpTestResultSchema.parse(result);
          await db.rpc(claims, 'record_mcp_server_health', [serverId, JSON.stringify(health)]);
        },
      },
      db,
      config,
      owner,
      files: { blobStore: blobStore!, maxSizeBytes: fileMaxSizeBytes },
      folderUploads: {
        blobStore: blobStore!,
        maxSizeBytes: fileMaxSizeBytes,
        // Node-local by construction, like the clipboard directory.
        stateDir: pathResolve(dataDir, 'folder-uploads'),
      },
      ...(credentials ? { credentials } : {}),
      // W9c, dark by default: only with TM8_REMOTE_SPACE_LINKS on does a link
      // to another server forward, and does this node answer /link/v1/*.
      ...(config.remoteSpaceLinks === true
        ? {
            remoteInvokeForwarder: new HttpsRemoteInvokeForwarder({
              servers: new DbServerStore({ db, dataDir }),
              links: new DbSpaceLinkStore({ db, dataDir }),
              client: config.remoteSpaceLinksAllowLoopback === true ? { allowLoopback: true } : {},
            }),
            onRemoteSpaceLinkRoute: (route: RemoteSpaceLinkRoute) => { remoteSpaceLinkRoute = route; },
          }
        : {}),
      ...(chat ? { chat: { orchestrator: chat, dataDir } } : {}),
      ...(pasteGuard ? { pasteGuard } : {}),
      membership: {
        sockets: subscriptions,
        ...(execution ? { sessions: execution.spawnService } : {}),
        // W10a T41b: a revoked member credential's login home, as delete removes it.
        ...(credentials
          ? { removeCredentialHome: (home: { spaceId: string; credentialId: string }) => new SpaceLoginHomes({ dataDir }).remove(home) }
          : {}),
      },
      // W4: auth.sessions.revoke closes the revoked sessions' event sockets.
      sessionSockets: subscriptions,
      ...(delivery ? { messageDelivery: delivery.messageDelivery } : {}),
      ...(formDelivery
        ? {
            formDelivery: {
              onResponseSubmitted: formDelivery.onResponseSubmitted,
              onFormCancelled: formDelivery.onFormCancelled,
              onResponseRedelivered: formDelivery.onResponseSubmitted,
            },
          }
        : {}),
      // launch.suggest's Jev key, chosen PER REQUEST (Lane K; server_only_space_credentials): the
      // space's `typesafe` credential (my_default for a human, else the space
      // default), else — release 1 only — the caller's own 203 key from
      // Settings → agent credentials, else this node's TYPESAFE_API_KEY, else
      // none — and every group answers `no_key` (design 01a0cb80 §8). The key
      // is used here, server-side, and nowhere on the spawn path.
      resolveJevAdvisor: createJevAdvisorResolver({
        readSpaceKey: async (claims, spaceId) =>
          (await spaceServiceKeys.readServiceKey(claims, spaceId, 'typesafe'))?.secret ?? null,
        readMemberKey: (claims) => serviceKeys.resolve(claims, 'typesafe'),
        nodeKey: process.env.TYPESAFE_API_KEY,
        advisorForKey: jevAdvisorForKey,
        logger: { warn: (message, fields) => console.warn(`[jev] ${message}`, fields ?? {}) },
      }),
      resolveAuthoredFromWorkSessionId: async (ctx) => {
        const claimed = commandEnvelope(ctx).workSessionId ?? null;
        const pinned = ctx.identity.kind === 'bearer'
          ? ctx.identity.workSessionId ?? null
          : null;
        if (pinned && claimed && pinned !== claimed) {
          throw new CollabError(
            'forbidden',
            'workSessionId does not match the authenticated agent session',
            { details: { reason: 'work_session_identity_mismatch' } },
          );
        }
        return pinned ?? claimed;
      },
    });
    registerEventHandlers(registry, {
      db,
      config,
      presence,
      workspace: workspaceBridge,
      ...(workspaceService ? { workspaceService } : {}),
    });
    // The delivery seam again, and narrow for the same reason it is narrow
    // above: `execution.dispatch` pushes a trusted envelope at a dispatcher's
    // terminal, which only the delivery role may do. Absent, a dispatch still
    // stores its request on the task and answers `undelivered`.
    execution?.register(registry, {
      ...(delivery ? { dispatchDelivery: delivery.messageDelivery } : {}),
      // The capacity read's `ghosts` uses the reaper's own stale window (403).
      ghostStaleAfterMs: lostAfterMsFromEnv(),
    });
  }

  // NOT a stand-in for the durable sequence — that misreading is why this
  // comment was rewritten. The durable per-Space seq is a committed table row
  // (`public.space_event_seq`, 003:282) minted by the capture trigger inside
  // the mutating transaction, and the server only ever READS it. What the
  // publisher needs an in-memory counter for is the EPHEMERAL presence channel,
  // whose seq is channel-local by contract (DEV-4, contract §5) and is required
  // to reset on restart. `InMemorySeqSource` is an alias for `PresenceSeqSource`
  // (seq.ts:82); the old text told the next implementer to replace exactly the
  // thing that is already correct.
  const events = new WorkspaceEventPublisher(new InMemorySeqSource(), subscriptions);

  // The live event path. Before this, `publishDurable` had no production caller
  // at all, so no durable event reached a socket however well the log worked.
  const eventLog = db ? new PgDurableEventLog(db) : undefined;
  const wsClaimsFor = async (identity: RequestIdentity): Promise<DbClaims> => {
    if (!identity.identityId || identity.kind === 'anonymous') {
      throw new CollabError('unauthenticated', 'authentication is required');
    }
    return {
      identityId: identity.identityId,
      // K6 (W3): the resolver already clears nodeAdmin for a pinned session.
      nodeAdmin: identity.sessionSpaceId ? false : identity.nodeAdmin === true,
      ...(identity.sessionSpaceId ? { sessionSpaceId: identity.sessionSpaceId } : {}),
      ...(identity.viaLinkId ? { viaLinkId: identity.viaLinkId } : {}),
      ...(identity.authKind ? { authKind: identity.authKind } : {}),
      ...(identity.kind === 'bearer' && identity.sessionId ? { authSessionId: identity.sessionId } : {}),
    };
  };

  // A quarter of the pool is held back from catalog reads so a UI re-read
  // wave cannot starve spawn/complete of a connection (read-admission.ts).
  const readAdmission = db ? new ReadAdmission({ limit: readLimitForPool(config.dbPoolMax ?? 8) }) : undefined;

  // Observe (467): what this process counts about itself, on a connection of its
  // own. Only with the background jobs, for the reason they are opt-in.
  const telemetry = db && config.databaseUrl && opts.startBackgroundJobs === true
    ? createTelemetry({
        databaseUrl: config.databaseUrl,
        dataDir,
        nodeId,
        // The recorder's doors take this claim and no person's (467). It names nobody.
        claims: { backgroundJob: 'telemetry', requestId: 'telemetry' },
        jobs: () => scheduler?.status().jobs ?? [],
        queues: () => {
          const pool = db.load();
          return {
            dbInUse: pool.inUse, dbWaiting: pool.waiting,
            readsWaiting: readAdmission?.stats().queued ?? 0, connections: subscriptions.size(),
          };
        },
      })
    : undefined;

  const pump = db && eventLog
    ? createDurableEventPump({
        registry: subscriptions,
        publisher: events,
        log: eventLog,
        claimsFor: wsClaimsFor,
        onError: (message) => console.warn(`event pump: ${message}`),
        ...(telemetry ? { onRound: telemetry.onEventRound } : {}),
      })
    : undefined;

  /**
   * The durable high-water mark, read AS THE CALLER.
   *
   * This is `PgDurableSeqSource`'s first production caller. It is what lets a
   * fresh `subscribe` start at NOW instead of replaying the retained log, and
   * it is deliberately a per-request bound read: `space_event_seq` became
   * member-readable in db/migrations/035 (grant AND policy), so there is no
   * privileged or identity-less path here. `latest` returns null when the mark
   * cannot be established, and the control channel leaves such a subscription
   * unseeded rather than guessing zero.
   */
  const highWaterMark = db
    ? async (identity: RequestIdentity, spaceId: string): Promise<number | null> =>
        db.tx(await wsClaimsFor(identity), (q) => new PgDurableSeqSource(q).latest(spaceId))
    : undefined;

  const transcriptFeed = db && execution
    ? new TranscriptFeed({
        transcripts: createSessionTranscripts({ db, dataDir, pidOf: (sessionId) => execution.pty.pidOf(sessionId) }),
        claimsFor: wsClaimsFor,
        onError: (message) => console.warn(`[transcript] ${message}`),
      })
    : undefined;

  const control = db && eventLog
    ? createControlChannel({
        registry: subscriptions,
        // The REAL authorizer, invoked on every subscribe and every resume.
        // There is no allow-all implementation left in the tree to fall back to.
        authorizer: new DbSubscriptionAuthorizer(db, wsClaimsFor, {
          ...(config.spaceSessions ? { spaceSessions: config.spaceSessions } : {}),
        }),
        log: eventLog,
        claimsFor: wsClaimsFor,
        presence,
        workspace: {
          bridge: workspaceBridge,
          memberFor: async (identity, spaceId) => memberForClaims(db, await wsClaimsFor(identity), spaceId),
          ...(workspaceService ? { service: workspaceService } : {}),
        },
        ...(transcriptFeed ? { transcripts: transcriptFeed } : {}),
        ...(pump ? { cursors: pump } : {}),
        ...(highWaterMark ? { highWaterMark } : {}),
        onError: (message) => console.warn(`ws control frame: ${message}`),
      })
    : undefined;

  /** Browser sockets authenticate with the Secure HttpOnly session cookie. */
  const resolveSocketIdentity = createSocketIdentityResolver(
    identityResolver ?? autoOwnerResolver,
    config.disableAutoOwner === true,
  );

  /**
   * PTY grants are bearer capabilities and therefore work for the CLI without
   * a browser cookie. When a cookie is present, resolve it so the database can
   * additionally require the grant's exact subject identity.
   */
  const resolveOptionalSocketIdentityId = async (
    req: IncomingMessage,
  ): Promise<{ identityId: string; sessionSpaceId?: string; viaLinkId?: string; authKind?: string; authSessionId?: string } | undefined> => {
    if (!readTm8SessionCookie(req.headers) && req.headers.authorization === undefined) return undefined;
    const identity = await resolveSocketIdentity(req);
    if (!identity.identityId) return undefined;
    // W3: a pinned session may attach only to a work session in its space.
    return {
      identityId: identity.identityId,
      ...(identity.sessionSpaceId ? { sessionSpaceId: identity.sessionSpaceId } : {}),
      ...(identity.viaLinkId ? { viaLinkId: identity.viaLinkId } : {}),
      ...(identity.authKind ? { authKind: identity.authKind } : {}),
      ...(identity.kind === 'bearer' && identity.sessionId ? { authSessionId: identity.sessionId } : {}),
    };
  };

  const wsAdmission = new WsAdmissionController();
  const ws = createWsServer({
    registry: subscriptions,
    admission: wsAdmission,
    authorize: resolveSocketIdentity,
    ...(control ? { onClientMessage: (conn, text) => void control.handle(conn, text) } : {}),
    onDisconnect: (connId) => {
      presence.dropConnection(connId);
      workspaceBridge.dropConnection(connId);
      pump?.forget(connId);
      transcriptFeed?.dropConnection(connId);
    },
  });
  pump?.start();

  /**
   * The LIVE terminal socket, sharing the WS path with the event stream.
   *
   * Both sockets upgrade at `events.subscribe`'s catalog path; they are told
   * apart by the `sessionId` query param, which is exactly what the
   * `execution.streams.attach` grant hands the client
   * (`/v2/ws?sessionId=<id>`). Dispatching here keeps events/ws-server.ts
   * untouched and avoids inventing a second, off-contract path — tm8's WS path
   * is catalog-derived and must not be written as a literal.
   *
   * It is handed `execution.pty` — the SAME PtyHostService the spawn handlers
   * write to. A second host would have its own session map and every attach
   * would find no live PTY.
   */
  /**
   * PTY attach authorization (Identity v2 Stage 1, trap 5).
   *
   * Identity: the short-lived capability is offered in Sec-WebSocket-Protocol
   * and never echoed; an optional Secure cookie binds browser uses to the exact
   * verified identity. Non-browser clients need no long-lived credential on
   * the socket because the one-shot grant already carries that authority.
   *
   * Authorization lives in pty/attach-authz.ts, and the policy is not restated
   * here or anywhere else in TypeScript: it atomically CALLS
   * `public.consume_stream_attach`, binding hash + session + mode + optional
   * browser identity in the same replay-protected database update.
   */
  const ptyAuditLogger = createPtyAuditLogger();
  const ptyAuthorize: PtyAttachAuthorizer | undefined = db
    ? createPtyAttachAuthorizer({
        db,
        resolveIdentityId: resolveOptionalSocketIdentityId,
        logger: ptyAuditLogger,
      })
    : undefined;

  const ptyWs = execution
    ? createPtyWsServer({
        pty: execution.pty,
        awaitTerminal: (sessionId) => execution.spawnService.awaitTerminal(sessionId),
        admission: wsAdmission,
        ...(ptyAuthorize ? { authorize: ptyAuthorize } : {}),
        ...(db ? { credentialRecheck: createPtyCredentialRecheck(db) } : {}),
        logger: ptyAuditLogger,
      })
    : undefined;
  credentialStreamTarget = ptyWs;
  /**
   * Bridges B1b-2 (398): the connector runtime's end on this node — its push
   * socket, the allowlist push and the outbox dispatch (bridges/runtime/hub.ts).
   * Idle until a runtime connects. The command executor (B1b-4) is assigned to
   * `bridgeCommands`; until then nothing a group sends is a command.
   */
  let bridgeCommands: BridgeCommandHook | undefined = bridgeCommandExecutor;
  const bridgeHub = db && config.databaseUrl
    ? new BridgeRuntimeHub({
        db,
        nodeKey: () => localKeyProvider(dataDir).keyFor(LOCAL_KEY_ID),
        authorize: async (req) => {
          const identity = await (identityResolver ?? autoOwnerResolver)(req.headers, {
            remoteAddress: req.socket.remoteAddress,
            disableAutoOwner: config.disableAutoOwner === true,
            bridgeRuntime: true,
          });
          if (identity.kind === 'anonymous') throw new CollabError('unauthenticated', 'authentication is required');
          return identity;
        },
        listen: async (channel, onNotify) => {
          const client = new pg.Client({ connectionString: config.databaseUrl });
          await client.connect();
          client.on('notification', () => onNotify());
          client.on('error', (err) => console.warn(`[bridges] LISTEN connection: ${err.message}`));
          await client.query(`listen ${channel}`);
          return async () => { await client.end().catch(() => undefined); };
        },
        log: (line) => console.warn(line),
      })
    : undefined;
  bridgeHubRef = bridgeHub || undefined;

  const baseUpgrades: UpgradeTarget = ptyWs
    ? {
        handleUpgrade: (req, socket, head) =>
          isPtyUpgrade(req)
            ? ptyWs.handleUpgrade(req, socket, head)
            : ws.handleUpgrade(req, socket, head),
        closeAll: () => {
          ptyWs.closeAll();
          ws.closeAll();
        },
      }
    : ws;
  const upgrades: UpgradeTarget = bridgeHub
    ? {
        handleUpgrade: (req, socket, head) =>
          isBridgeRuntimeUpgrade(req)
            ? bridgeHub.handleUpgrade(req, socket, head)
            : baseUpgrades.handleUpgrade(req, socket, head),
        closeAll: () => {
          baseUpgrades.closeAll?.();
          void bridgeHub.stop();
        },
      }
    : baseUpgrades;

  // 442 §3: voice notes are transcribed by a program on this host (no API);
  // without one a voice note keeps its file only.
  const transcriber = db && bridgeHub && blobStore ? findTranscriber() : null;
  if (db && bridgeHub && blobStore) {
    console.warn(transcriber ? `[bridges] voice notes are transcribed by ${transcriber}` : '[bridges] no voice-note transcriber (tm8-transcribe): voice notes keep their file only');
  }
  const bridgeMedia = db && bridgeHub && blobStore
    ? new BridgeMediaFetcher({
        db, hub: bridgeHub, blobStore, maxBytes: fileMaxSizeBytes, log: (line) => console.warn(line),
        ...(transcriber ? { transcribe: createLocalTranscriber(transcriber) } : {}),
      })
    : undefined;
  // 413 §5: session targets and directed workers, through the same delivery
  // loop every message uses. Absent with no execution runtime: stored only.
  const bridgeDeliver = db && delivery
    ? createBridgeSessionDelivery({ db, delivery: delivery.messageDelivery as unknown as MessageDeliveryPort })
    : undefined;
  // R11 (425): a bridge's stopped session is resumed, else replaced, before delivery.
  const bridgeKeeper = db && execution
    ? createBridgeKeeper({ db, spawnService: execution.spawnService, log: (line) => console.warn(line) })
    : undefined;
  const savedLogins = db ? new SavedLoginStore({ db, dataDir }) : undefined;
  const simpleBrowser = db && identityResolver && process.env.TM8_BROWSER_SIMPLE==='1'
    ? createConfiguredSimpleBrowser({db,dataDir,...(savedLogins?{logins:savedLogins}:{}),resolveIdentity:identityResolver,asks:bridgeAsks,captureOrigin:browserCaptureOrigin(process.env.TM8_PUBLIC_ORIGIN,process.env.TM8_BROWSER_CAPTURE_ORIGIN,message=>console.warn(message))}) : undefined;
  const bridgeRuntimeRoute = db && bridgeHub
    ? createBridgeRuntimeRoute({
        db,
        resolveIdentity: identityResolver ?? autoOwnerResolver,
        disableAutoOwner: config.disableAutoOwner === true,
        hub: bridgeHub,
        ...(blobStore ? { blobStore } : {}),
        // B1b-7: the auth door relays the QR, the state door settles it (B1b-5's relay).
        connectionAuth: bridgeConnectionAuth,
        ...(simpleBrowser&&db?{browserRuntimeHello:async(runtimeId:string,bootId:string,connectionIds:string[])=>{
          // Through a definer: the worker's claims name no identity, so a plain select sees no bridge at all (466 §6).
          // Browsing waits for the next hello when this fails; WhatsApp itself must not.
          try{
            const rows=await db.query<{id:string}>({backgroundJob:'bridges.runtime'},'select internal.bridge_ids_on_connections($1::uuid[]) as id',[connectionIds]);
            await simpleBrowser.service.bridgeHello(runtimeId,bootId,rows.map(r=>r.id));
          }catch(error){console.warn(`[browser] WhatsApp chats cannot browse until the runtime reconnects: ${error instanceof Error?error.message:String(error)}`);}
        }}:{}),
        commands: () => bridgeCommands,
        asks: () => bridgeAsks,
        postApprovals: () => bridgePostApprovals,
        ...(seatAgentEnabled(process.env) && opts.browserConversations
          ? { browserConversations: () => opts.browserConversations } : {}),
        ...(bridgeMedia ? { media: bridgeMedia } : {}),
        ...(bridgeDeliver ? { deliver: bridgeDeliver } : {}),
        ...(bridgeKeeper ? { keepSession: (bridgeId: string, messageId: string) => bridgeKeeper.ensure(bridgeId, messageId) } : {}),
        ...(chat ? { wakeChat: (chatId: string, identityId: string) => { void chat.wake(chatId, identityId); } } : {}),
        ...(pasteGuard ? { pasteGuard } : {}),
        log: (line) => console.warn(line),
      })
    : undefined;

  const rawUpload = db && blobStore
    ? createW2FileUploadRoute({ deps: { db, config, owner: owner! }, blobStore })
    : undefined;

  const clipboardUpload = db && clipboardStore
    ? createClipboardUploadRoute({ deps: { db, config, owner: owner! }, store: clipboardStore })
    : undefined;

  const remoteServerProxy = db && owner
    ? createRemoteServerProxy(directoryTargetResolver(db, owner))
    : undefined;

  /**
   * Secure Vault (task 01a1fa87-dd1a, WS-A). TM8_VAULT_MODE defaults to off,
   * and off reads no other knob: every /v2/vault call answers 503
   * vault_disabled and /vault/capture/* answers 404, never the SPA. Any other
   * mode refuses to boot on a missing or unsafe key file, socket or URL
   * (vault/config.ts) rather than start a vault that cannot keep its promises.
   *
   * production ALSO has to pass the gate in vault/agent-isolation.ts, and its
   * first check (G1) asks the SPAWNER where agent processes end up. Nothing in
   * this process can answer that, so the fact is injected. The third argument
   * is left at its default, {@link unenforcedAgentIsolation}, which reports
   * "not enforced": while it stands, TM8_VAULT_MODE=production refuses to boot
   * HERE, whatever the host checks say. packages/execution now exports
   * `agentIsolationFact` (task 01a25228-5f70, PR #1567); the moment that is on
   * main, wiring it is this one argument:
   *   vaultRelayConfigFromEnv(process.env, systemHostView, agentIsolationFact)
   * Do not hand this a hand-written probe that returns `enforced: true`: it is
   * the only thing standing between production mode and agent-readable keys.
   */
  const vaultRelayConfig = vaultRelayConfigFromEnv(process.env);
  const vaultRelay = db && owner
    ? createVaultRelay({ config: vaultRelayConfig, deps: { db, config, owner } })
    : undefined;
  const vaultCapturePage = createVaultCapturePage({ enabled: vaultRelayConfig !== null && vaultRelay !== undefined });
  if (vaultRelayConfig) {
    console.info(`[tm8] vault relay on (mode=${vaultRelayConfig.mode}, broker=${vaultRelayConfig.broker.kind})`);
    // The operator's attestation that the staging forgery test passed (gate G3). Printed so the
    // boot log carries it: the gate required it, and nothing at boot can verify it.
    const attestation = vaultRelayConfig.mode === 'production' ? productionAttestation(process.env) : null;
    if (attestation !== null) console.info(`[tm8] vault production attestation: ${attestation}`);
  }

  /**
   * The LiveKit webhook, and the FIRST PRODUCTION CALLER `publishPresence` has
   * ever had.
   *
   * Everything the ephemeral channel needs was already built — the seq source,
   * the validated envelope, the separate presence fan-out — and none of it was
   * wired to anything: `publishPresence` appeared exactly once in
   * `packages/server/src`, at its own definition, and every caller was a test.
   * Voice is what connects it. Nothing about presence changes here.
   *
   * The room→space lookup runs under the NODE OWNER's claims, not a caller's:
   * there is no request identity on a server-to-server callback, and the
   * webhook has already been proven to come from the SFU by its signature.
   */
  const voiceWebhook = config.livekit && db && owner
    ? createVoiceWebhookRoute({
        livekit: config.livekit,
        roster: voiceRoster,
        spaceOf: async (voiceChannelId) => {
          const nodeOwner = await owner();
          const rows = await db.query<{ space_id: string }>(
            { identityId: nodeOwner.identityId, nodeAdmin: nodeOwner.isNodeAdmin },
            `select space_id from public.voice_channels where entity_id = $1`,
            [voiceChannelId],
          );
          return rows[0]?.space_id;
        },
        publish: async (spaceId, voiceChannelId, participants) => {
          // No `spaceId` in the body: it is an envelope key, and
          // `publishPresence` stamps it along with the channel-local seq.
          // Passing it here would be the one place the two could disagree.
          await events.publishPresence(spaceId, {
            type: 'voice.participants.changed',
            voiceChannelId,
            participants: [...participants],
          });
        },
        log: (message) => console.warn(message),
      })
    : undefined;

  // Declared before the server so /health can late-bind to it; assigned only
  // when background jobs are enabled below.
  let scheduler: Scheduler | undefined;

  /**
   * The DEFAULT preview deployment (amended 2026-08-16): the renderer mounted
   * as the `/p/` route on the app socket. Same handler, same header set as
   * the second-origin listener below — one code path by design. Only when a
   * database exists to resolve capabilities against: a preview route that can
   * authenticate nothing should not be mounted.
   *
   * Harness caveat: `config.preview.origin` is precomputed from the
   * CONFIGURED port, so an in-process harness that substitutes `port: 0`
   * after validation should substitute its preview config too if it needs
   * `previewUrl` to carry the real ephemeral port.
   */
  const artifactPreviewRoute = config.preview?.sameOrigin && db && blobStore && owner
    ? createArtifactPreviewHandler({ preview: config.preview, db, blobStore, owner })
    : undefined;

  /** When this tm8 took the port. What it finds dead ended later than that (467). */
  let upAt = new Date();
  const server = createFacadeServer({
    ...(artifactPreviewRoute ? { artifactPreviewRoute } : {}),
    config,
    registry,
    upgrades,
    jobsStatus: () => scheduler?.status(),
    // `select 1` through the SAME claim-binding pool the reads use — the only
    // probe that goes red when the pool is exhausted, which is the one outage
    // /health has actually failed to report.
    ...(db ? { healthProbe: async () => { await db.query({ nodeAdmin: false }, 'select 1'); } } : {}),
    ...(readAdmission ? { readAdmission } : {}),
    ...(telemetry ? { onAnswered: telemetry.onAnswered } : {}),
    ...(identityResolver ? { identityResolver } : {}),
    ...(rawUpload ? { fileUploadRoute: rawUpload } : {}),
    ...(clipboardUpload ? { clipboardUploadRoute: clipboardUpload } : {}),
    ...(voiceWebhook ? { voiceWebhookRoute: voiceWebhook } : {}),
    ...(bridgeRuntimeRoute ? { bridgeRuntimeRoute } : {}),
    ...(simpleBrowser ? {simpleBrowserRoute:simpleBrowser.route} : {}),
    ...(savedLogins ? { savedLoginsRoute: createSavedLoginsRoute({ store: savedLogins, agentsCanUse: simpleBrowser !== undefined }) } : {}),
    ...(mcpEndpointRoute ? { mcpEndpointRoute } : {}),
    ...(isDesktopProfile() ? { oauthReturnToShell: returnOAuthToShell } : {}),
    ...(remoteSpaceLinkRoute ? { remoteSpaceLinkRoute } : {}),
    ...(remoteServerProxy ? { remoteServerProxy } : {}),
    ...(vaultRelay ? { vaultRelay } : {}),
    vaultCapturePage,
    ...(db ? { sessionIssuedHere: (token: string) => sessionIssuedHere(db, token) } : {}),
    ...(config.uiDir ? { staticHandler: createStaticHandler(config.uiDir) } : {}),
    /**
     * Whoever serves the port has the agents, the chats and the tool runs of this server. So the port comes first, and then
     * whatever a former tm8 has left of them. A second one that finds the port taken has touched nobody.
     */
    beforeServing: async () => {
      upAt = new Date();
      await simpleBrowser?.service.recover();
      if (chat && typeof opts.chat === 'function') {
        void chat.reconcileOnBoot();
        // Expired leases are recovered while the node runs, not only at the next boot.
        chat.startRecoverySweep();
      }
      if (sessionHosts && execution) {
        const judge = async () => { await repairToolRuns(); await retireGhosts(execution); };
        // Less than the 15 seconds that an agent's command line waits for an answer.
        await sessionHosts.arrive({ pty: execution.pty, sessions: execution.spawnService, tools, judge }, 10_000);
      } else await repairToolRuns();
    },
  });

  server.http.once('close', () => {
    chatCleanupRetries.stop(); chat?.stopRecoverySweep();simpleBrowser?.service.close();
    void chatLeaseDb?.end().catch(() => undefined);
    void telemetry?.close();
  });
  const { url } = await server.listen();

  // Bridges (§2.5): the hub starts pushing once a runtime connects; with a
  // token file configured, the node mints the runtime's bridge_runtime session
  // (and starts the sidecar, if a command is given) now that it is listening.
  let bridgeSupervisor: BridgeRuntimeSupervisor | undefined;
  let slackSupervisor: BridgeRuntimeSupervisor | undefined;
  // stop() kills synchronously; see BootstrappedServer.stopBridgeRuntimes.
  const stopBridgeRuntimes = (): void => { void bridgeSupervisor?.stop(); void slackSupervisor?.stop(); };
  if (bridgeHub) {
    await bridgeHub.start();
    // Backstop for any exit that skips the shutdown path: process.exit does not
    // take a child process along. Removed with the listener, so a process that
    // boots many servers (tests) does not pile up listeners.
    process.once('exit', stopBridgeRuntimes);
    server.http.once('close', () => { void bridgeHub.stop(); stopBridgeRuntimes(); process.off('exit', stopBridgeRuntimes); });
    const ownerClaims = async () => {
      const o = await owner!();
      return { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'bridges.runtime-mint' };
    };
    const tokenFile = process.env.TM8_BRIDGE_RUNTIME_TOKEN_FILE;
    if (tokenFile && db && owner) {
      const command = process.env.TM8_BRIDGE_RUNTIME_COMMAND
        ? (JSON.parse(process.env.TM8_BRIDGE_RUNTIME_COMMAND) as string[])
        : undefined;
      bridgeSupervisor = new BridgeRuntimeSupervisor({
        db,
        ownerClaims,
        tokenFile,
        label: process.env.TM8_BRIDGE_RUNTIME_LABEL ?? 'whatsapp-runtime',
        ...(command && command.length > 0
          ? { command: { file: command[0]!, args: command.slice(1), ...(process.env.TM8_BRIDGE_RUNTIME_CWD ? { cwd: process.env.TM8_BRIDGE_RUNTIME_CWD } : {}) } }
          : {}),
        serverUrl: url,
        log: (line) => console.warn(line),
      });
      await bridgeSupervisor.start().catch((err: unknown) => console.warn(`[bridges] runtime supervisor: ${String(err)}`));
    }
    // The Slack runtime (integrations/slack-bridge): a second sidecar with its
    // own label and token file; TM8_SLACK_RUNTIME=1 is the whole laptop setup.
    const slack = slackRuntimePlan(process.env, { repoRoot: REPO_ROOT, dataDir, execPath: process.execPath });
    if (slack?.problem) {
      console.warn(`[bridges] slack-runtime not started: ${slack.problem}`);
    } else if (slack && db && owner) {
      slackSupervisor = new BridgeRuntimeSupervisor({
        db,
        ownerClaims,
        tokenFile: slack.tokenFile,
        label: slack.label,
        ...(slack.command ? { command: slack.command } : {}),
        serverUrl: url,
        log: (line) => console.warn(line.replace('[bridges] runtime', '[bridges] slack-runtime')),
      });
      await slackSupervisor.start().then(
        () => console.warn(`[bridges] slack-runtime ${slack.command ? 'started' : 'token file kept fresh'}; sealed state in ${slack.stateDir}`),
        (err: unknown) => console.warn(`[bridges] slack-runtime supervisor: ${String(err)}`));
    } else if (slack) {
      console.warn('[bridges] slack-runtime not started: the node has no database or owner');
    }
  }

  // Retention, on boot and never on the request path: an expired date-bucket is
  // a directory removal, so this is cheap, and doing it here means a node that
  // is up keeps its handoff directory bounded without a scheduler.
  if (clipboardStore) {
    void clipboardStore
      .sweepExpired()
      .then((removed) => {
        if (removed > 0) console.log(`clipboard: swept ${removed} expired date bucket(s)`);
      })
      .catch((error: unknown) => {
        console.warn(`clipboard: retention sweep failed: ${String(error)}`);
      });
  }

  /**
   * The SECOND listener (design §9.2/§9.3): untrusted bundle content, on its
   * own origin, sharing no middleware with the app pipeline above. Started
   * only in explicit second-origin mode (TM8_PREVIEW_HOST/TM8_PREVIEW_PORT
   * set — the same-origin default mounted the `/p/` route above instead) —
   * loadConfig has already refused a second origin that collides with the
   * app origin — and only when a database exists to resolve capabilities
   * against: a preview listener that can authenticate nothing should not be
   * listening.
   */
  let preview: BootstrappedServer['preview'];
  if (config.preview && !config.preview.sameOrigin && db && blobStore && owner) {
    const previewServer = createArtifactPreviewServer({
      preview: {
        ...config.preview,
        // An ephemeral APP port is the test harnesses' fingerprint (loadConfig
        // refuses 0 from an operator; tests substitute it after validation).
        // The preview listener follows suit so parallel harness boots never
        // race each other for 4613.
        port: config.port === 0 ? 0 : config.preview.port,
      },
      bindHost: config.host,
      db,
      blobStore,
      owner,
    });
    const listening = await previewServer.listen();
    preview = { url: listening.url, port: listening.port, close: () => previewServer.close() };
    // Ride the composed server's close: every existing caller — harnesses
    // included — tears down with `server.close()` and must not leak the
    // second listener for not knowing it exists.
    const composedClose = server.close.bind(server);
    (server as { close: FacadeServer['close'] }).close = async () => {
      await previewServer.close().catch(() => undefined);
      await composedClose();
    };
  }

  /**
   * Retire the sessions this node left behind when it last died.
   *
   * A PTY lives in THIS process, so every restart kills its agents — but their
   * `work_sessions` rows stay at 'running', because the exit transition is
   * written by a sink that never runs for a process killed with its host. Those
   * ghosts show in the UI as live agents and each one burns a slot against the
   * 8-session concurrency cap permanently: a handful of dev restarts is enough
   * to make spawning fail with `session concurrency cap reached`.
   *
   * AFTER listen(), deliberately: this is cleanup, not a precondition, and it
   * must never be able to delay or prevent the node accepting connections. It
   * never rejects, so there is nothing to catch.
   *
   * (The tracking observer below it is started first only because it is a
   * timer, not a sweep — nothing in either depends on the other.)
   */

  /**
   * The tracking observer — 006's queue finally gets its worker.
   *
   * Started AFTER listen() and on the R26 runner every future periodic job
   * belongs on; a second timer subsystem is the thing `scheduler.ts` exists to
   * prevent. Only this job is registered — backup and retention have their own
   * wiring decisions and are not this change's business.
   *
   * The scheduler's timers are `unref`'d, so it cannot by itself keep the
   * process alive and shutdown needs no new coordination.
   */
  if (db && owner && opts.startBackgroundJobs === true) {
    // Loops (§4.4) join the same runner when this node has an execution block.
    // NO SIDECAR IS PASSED, deliberately: attaching one would register the
    // daily `pg_dump` and silently begin taking backups on nodes that have
    // never taken one — that decision belongs to whoever owns backups. Of the
    // retention jobs registered alongside, two trim (499); the others are stubs.
    scheduler = createDefaultScheduler({
      retention: {
        sweeps: createRetentionSweeps({
          db,
          ...(config.eventRetentionDays !== undefined ? { eventDays: config.eventRetentionDays } : {}),
          ...(config.versionRetentionDays !== undefined ? { versionDays: config.versionRetentionDays } : {}),
          claims: async () => {
            const o = await owner();
            return { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'retention' };
          },
        }),
      },
      ...(loopExecutor ? { loops: { db, port: loopExecutor } } : {}),
    });
    // 306 (P0e): the tracking jobs span EVERY space. They run as the node's
    // owner, who is a member of its own spaces only, so before 306 every PR
    // linked anywhere else was never polled. `backgroundJob` is the claim the
    // tracking doors accept instead of membership; only these two jobs bind it,
    // and nodeAdmin is deliberately NOT what opens them.
    const trackingCredentials = new DbSpaceCredentialStore({ db, dataDir });
    const trackingClaims = (job: 'tracking.observer' | 'tracking.forge-watcher', requestId: string) =>
      async () => {
        const o = await owner();
        return {
          identityId: o.identityId,
          nodeAdmin: o.isNodeAdmin,
          requestId,
          backgroundJob: job,
        };
      };
    // Each space's own GitHub token credential reads that space's PRs only;
    // a space without one falls back to the env token, else unauthenticated.
    const trackingToken = (job: 'tracking.observer' | 'tracking.forge-watcher') =>
      async (spaceId: string): Promise<string | undefined> => {
        const token = await trackingCredentials.readTrackingToken(
          await trackingClaims(job, `${job}:credential`)(), spaceId);
        return token ?? undefined;
      };
    scheduler.register(
      createTrackingObserverJob({
        db,
        claims: trackingClaims('tracking.observer', 'tracking-observer'),
        resolveToken: trackingToken('tracking.observer'),
      }),
    );
    // Tier 4 git×graph: session→commit provenance from local worktrees, same
    // claims posture as the observer above.
    scheduler.register(
      createCommitRecorderJob({
        db,
        claims: async () => {
          const o = await owner();
          return {
            identityId: o.identityId,
            nodeAdmin: o.isNodeAdmin,
            requestId: 'commit-recorder',
          };
        },
      }),
    );
    const nudgeDispatch = (source: string) => (delivery
      ? {
          dispatch: async ({ routes, workSessionId }: {
            routes: unknown;
            workSessionId: string;
          }) => {
            await dispatchSessionMessages({
              routes: Array.isArray(routes) ? (routes as DispatchableRoute[]) : [],
              parentsById: new Map(),
              requestId: `${source}:${workSessionId}`,
              // A loop is not a session, so there is no authoring session and
              // attribution is `recorded_only` — the same value 019 derives for
              // any writer that is not an agent.
              sourceWorkSessionId: null,
              senderAttribution: 'recorded_only',
              delivery: delivery.messageDelivery as unknown as MessageDeliveryPort,
            });
          },
        }
      : {});
    // Tier 3 forge closed loops: the WATCHER, which is the complement of the
    // queue drainer above. It decides for itself what to poll (the watch
    // list) and turns semantic changes into messages in the owning session.
    // `runOnStart` is false — it makes provider calls, and a node that restarts
    // three times during a deploy should not make three rounds of them.
    scheduler.register(
      createForgeWatcherJob({
        db,
        claims: trackingClaims('tracking.forge-watcher', 'forge-watcher'),
        resolveToken: trackingToken('tracking.forge-watcher'),
        // The same delivery machinery the `messages.post` request path uses, so
        // a nudge reaches an agent's terminal by exactly the route a human's
        // message does. Absent when there is no execution runtime: the nudge is
        // still stored, it is simply never injected — the honest degraded mode,
        // and the same one `registerFacadeHandlers` takes above.
        ...nudgeDispatch('forge-watcher'),
      }),
    );
    // Prompt v2 §4 task-keyed loops (207): today only task_state — a live
    // session whose task is cancelled, completed by someone else, or whose
    // teammate is unassigned is told to stop and report. No provider calls.
    scheduler.register(
      createTaskNudgeJob({
        db,
        claims: async () => {
          const o = await owner();
          return {
            identityId: o.identityId,
            nodeAdmin: o.isNodeAdmin,
            requestId: 'task-nudges',
          };
        },
        ...nudgeDispatch('task-nudges'),
      }),
    );
    // Attention v2 (256): a resolve's note reaches the raising session (or
    // the task, once it has ended) ~8s later, unless the resolver undid it.
    scheduler.register(
      createAttentionDeliveryJob({
        db,
        ownerClaims: async () => {
          const o = await owner();
          return { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'attention-delivery' };
        },
        ...nudgeDispatch('attention-note'),
        ...(chat ? { wakeChat: (chatId: string, identityId: string) => { void chat.wake(chatId, identityId); } } : {}),
      }),
    );
    // Bridges D19 (398): the watchdog — degraded runtimes, failed turns, stuck
    // dispatches — and the command executor's sweep.
    if (bridgeHub) {
      scheduler.register(bridgeWatchdogJob({
        db, commands: () => bridgeCommands, ...(bridgeMedia ? { media: bridgeMedia } : {}), onChanged: () => bridgeHub.kick(),
      }));
    }
    // Forms W2 (214): the backstop for the hooks above — a restart, a lost
    // hook, or a session that went live through a path that fired none.
    if (formDelivery) scheduler.register(createFormDeliveryJob({ drain: formDelivery }));
    // Doc 13 §3h / R9 (257): the backstop for W10b's post-commit close — every
    // open PTY socket re-asked, as its own subject, whether a private
    // credential still admits it. Process-local like the sockets themselves.
    if (ptyWs) scheduler.register(createCredentialStreamSweepJob({ streams: ptyWs }));
    // Migration 205's online subject_ids backfill. It runs on every node that
    // applied 205 — until it finishes, the change feed refuses windows below
    // the watermark — and each batch is its own short transaction.
    scheduler.register(
      createEventSubjectBackfillJob({
        db,
        claims: async () => {
          const o = await owner();
          return { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'event-subject-backfill' };
        },
      }),
    );
    // 498: what skill scans wrote while nothing had changed.
    scheduler.register(
      createSkillScanCleanupJob({
        db,
        claims: async () => {
          const o = await owner();
          return { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'skill-scan-cleanup' };
        },
      }),
    );
    // The search index (510). Writes only queue an entity id; this job turns
    // the queue into index rows about a second later, walks a node that
    // predates the index, and re-checks drift. `TM8_SEARCH_INDEXER=off` stops
    // it: queries then answer from an index that goes stale.
    if (searchConfig.indexer) {
      const searchClaims = (requestId: string) => async () => {
        const o = await owner();
        return { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId };
      };
      // Local vectors and reranking (DESIGN.md §9, §10): only where somebody
      // asked for them (`TM8_SEARCH_MODELS=on`) and the model host program is
      // installed. It loads its models in the background; until it is ready,
      // and whenever it is not, search answers with keywords.
      let embed: EmbedStage | undefined;
      const embedProgram = findEmbedProgram(searchConfig, process.env, REPO_ROOT);
      if (embedProgram) {
        const searchLog = {
          info: (message: string, detail?: Record<string, unknown>) => console.log(`[search] ${message}`, detail ?? ''),
          warn: (message: string, detail?: Record<string, unknown>) => console.warn(`[search] ${message}`, detail ?? ''),
        };
        let vectors: VectorRuntime | undefined;
        const start = embedCommand(embedProgram);
        const modelHost = new ModelHost({
          command: start.command,
          args: [...start.args, ...embedProgramArgs(searchConfig)],
          env: embedEnvironment(),
          logger: searchLog,
          // A host with no model files yet fails the same way every time:
          // retry quickly after a crash, rarely after many failures in a row.
          maxBackoffMs: 10 * 60_000,
          onReady: (info) => { void vectors?.setup(info); },
        });
        vectors = new VectorRuntime({
          db,
          claims: searchClaims('search-vectors'),
          host: modelHost,
          capabilities: searchCapabilities,
          rerank: searchConfig.rerank,
          logger: searchLog,
        });
        embed = vectors.embedStage;
        const stopModelHost = (): void => modelHost.stop();
        process.once('exit', stopModelHost);
        server.http.once('close', () => { stopModelHost(); process.off('exit', stopModelHost); });
        modelHost.warm();
      }
      scheduler.register(createSearchIndexerJob({ db, claims: searchClaims('search-indexer'), ...(embed ? { embed } : {}) }));
      scheduler.register(createSearchMaintenanceJob({ db, claims: searchClaims('search-maintenance') }));
    }
    // The file-upload slot sweep — expiry + staged-byte cleanup (094). Only
    // where a blob store exists; the doors are node-admin-only by design.
    if (blobStore) {
      const sweepClaims = (requestId: string) => async () => {
        const o = await owner();
        return { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId };
      };
      scheduler.register(
        createFileUploadSweepJob({ db, blobStore, claims: sweepClaims('file-upload-sweep') }),
      );
      scheduler.register(
        createDeletedFileBlobPurgeJob({ db, blobStore, claims: sweepClaims('file-blob-purge') }),
      );
    }
    // R2 gate 2 (session_credential_binding): a session still `pending` past the grace never recorded
    // the credential it runs on and can never run; ended in SQL. Every other
    // binding violation is logged, not killed (release 1 is additive).
    scheduler.register(
      createCredentialBindingSweepJob({
        db,
        claims: async () => {
          const o = await owner();
          return { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'credential-binding-sweep' };
        },
      }),
    );
    // 374: a login terminal's work session has no node_id, so the boot
    // reconciliation and the reaper below never see it. One whose login lease
    // ran out is ended here (`failed / lost`); runs at boot, then every 5 min.
    scheduler.register(
      createCredentialSessionEndingSweepJob({
        db,
        claims: async () => {
          const o = await owner();
          return { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'credential-session-ending-sweep' };
        },
      }),
    );
    // §5.4 (342, 377): pending MCP sign-ins past their 10-minute expiry.
    scheduler.register(
      createMcpOAuthPendingSweepJob({
        db,
        claims: async () => {
          const o = await owner();
          return { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'mcp-oauth-pending-sweep' };
        },
      }),
    );
    // Bridges F (412): the fix-notice waits that need a clock (D70, D72).
    scheduler.register(createBridgeFixSweepJob({ db }));
    // Bridges D63 (416): /remember proposals nobody decided expire after 14 days.
    scheduler.register(
      createBridgeMemoryProposalExpiryJob({
        db,
        claims: async () => {
          const o = await owner();
          return { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'bridge-memory-proposal-expiry' };
        },
      }),
    );
    // §5.6 (346): MCP call audit rows past the node's retention window.
    scheduler.register(
      createMcpAuditRetentionJob({
        db,
        ...(config.mcpAuditRetentionDays !== undefined ? { retentionDays: config.mcpAuditRetentionDays } : {}),
        claims: async () => {
          const o = await owner();
          return { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'mcp-audit-retention' };
        },
      }),
    );
    // Spec D1 §4.4 (299): the ghost reaper. A session recorded live with no
    // process on this node for N minutes (TM8_LOST_SESSION_AFTER_MIN, default
    // 10) becomes `failed / lost` — a process fact; its work stays open.
    if (execution) {
      const runtime = execution;
      scheduler.register(createLostSessionReaperJob({
        reap: (staleAfterMs) => runtime.reapLost(staleAfterMs),
        staleAfterMs: lostAfterMsFromEnv(),
      }));
      // Owner ruling Q3: completed sessions idle past the space's window close.
      scheduler.register(createCompletedAutoCloseJob({ close: () => runtime.closeIdleCompleted() }));
      // Per-session Codex homes, space-key homes and manifest files that
      // nothing can read again (TM8_SESSION_HOME_RETENTION_DAYS opts in to
      // removing the homes of older ended sessions too).
      scheduler.register(createSessionArtifactReclaimJob({
        reclaim: (retention) => runtime.reclaimSessionArtifacts(retention),
        retention: sessionHomeRetentionFromEnv(),
      }));
      // 480: the sessions a restart ended come back. Their list is written with
      // the record of the start, so without telemetry there is none.
      if (telemetry) {
        scheduler.register(createComeBackJob({
          db,
          nodeId,
          machine: new MachineReader({ sampler: new HostMetricsSampler({ dataDir }) }),
          resume: (auth, request) => runtime.spawnService.resume(auth, request),
          away: () => runtime.spawnService.mayNotStart(),
        }));
      }
      scheduler.register(createTakeUpLaunchesJob(() => runtime.spawnService.takeUpLaunches()));
      if (delivery) scheduler.register(createTypeWaitingJob(() => delivery.typeWaiting()));
      // 490: an agent that is never resumed keeps the token it began with, and that lasts a week.
      if (sessionHosts) scheduler.register(createTokenRenewalJob({ db, nodeId, live: () => runtime.pty.liveSessionIds() }));
      // 489: what the agents inside a session write to each other, out of the
      // records that the sessions of this node leave on its disk.
      scheduler.register(createTalkJob(new TalkRecorder({ db, nodeId, dataDir })));
      // Warm worktree lanes follow their project's default base and refill
      // after bursts (TM8_WORKTREE_POOL; worktree reconciliation warms them at
      // boot).
      const pool = runtime.worktreePool;
      if (pool) scheduler.register(createWorktreePoolJob({ maintain: () => pool.maintainAll() }));
    }
    // W10b (R8 / N8): the backstop for revoke and switch-to-private. It runs
    // once at boot — the post-boot re-check — and then every minute, killing
    // any live session left on a revoked credential, or on a private one its
    // owner did not launch. Only with an execution runtime: no PTY, nothing to kill.
    if (credentials) {
      scheduler.register(
        createSpaceCredentialSweepJob({
          store: new DbSpaceCredentialStore({ db, dataDir }),
          agentSessions: credentials.agentSessions,
          claims: async () => {
            const o = await owner();
            return { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'space-credential-sweep' };
          },
        }),
      );
    }
    if (telemetry) scheduler.registerAll(telemetry.jobs);
    scheduler.start();
    console.log('  tracking: observer draining the refresh queue every 60s');
    console.log('  tracking: commit recorder walking active worktrees every 60s');
    console.log('  tracking: forge watcher closing CI/conflict/review loops every 90s');
    if (ptyWs) console.log('  pty: private-credential stream sweep re-checking open terminals every 15s');
    console.log('  attention: delivering resolve notes to raising sessions every 2s (after the 8s undo window)');
    console.log('  events: subject_ids backfill indexing older events every 60s until done');
    if (blobStore) {
      console.log('  files: upload-slot sweep expiring slots and purging staged bytes every 10m');
      console.log('  files: deleted-blob purge reclaiming soft-deleted file bytes daily (30d grace)');
    }
  }

  async function repairToolRuns(): Promise<void> {
    if (!tools || !owner) return;
    const o = await owner();
    await tools.reconcile({ identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'tool-startup-reconcile' });
  }

  async function retireGhosts(execution: ExecutionRuntime): Promise<void> {
    for (let refused = 0; ;) {
      const ghosts = await execution.reconcileGhosts();
      if (ghosts.retired > 0) {
        console.log(`  reconciled: retired ${ghosts.retired} ghost session(s) left by a previous run`);
      }
      if (ghosts.notRecorded > 0) {
        console.log(`  reconciled: ${ghosts.notRecorded} ghost session(s) had already ended before the write`);
      }
      // Printed for the same reason the worktree errors below are, and it is the
      // omission of exactly this that hid a node reconciling nothing on every boot:
      // a refusal here leaves rows claiming to be running with no process, which
      // the UI paints as live agents and the concurrency cap counts forever.
      for (const problem of ghosts.errors) {
        console.log(`  ghost reconciliation could not finish: ${problem.message}`);
      }
      // Whoever is left reads as if he lived, and does not come back. So it is repeated: until the database has said who
      // is there, and then for the ones that it did not take. A row that it refuses ten times holds up nobody else.
      if (ghosts.errors.length === 0 || (ghosts.candidates > 0 && (refused += 1) === 10)) return;
      if (sessionHosts?.away()) return; // They ask for all of this again when they are back.
      await delay(1_000, undefined, { ref: false });
    }
  }

  const cleanUp = async (execution: ExecutionRuntime): Promise<void> => {
    // With hosts, who is gone was judged before anybody was answered, or is as soon as the last of them answers.
    if (sessionHosts) await sessionHosts.whole();
    else {
      await execution.sweepSecrets();
      await retireGhosts(execution);
    }
    // After the sweep, because what it ended is part of what this restart cost.
    await telemetry?.begin(upAt, sessionHosts?.found());
    if (sessionHosts) {
      sessionHosts.recorded();
      await execution.sweepSecrets();
    }
    // Worktree allocations, same posture, same place in the sequence. Kept
    // separate from the ghost sweep because they answer different questions: a
    // ghost is a stuck row, a stranded allocation is a leaked Git checkout —
    // and the second one costs disk and can be hiding someone's uncommitted
    // work.
    const worktrees = await execution.reconcileWorktrees();
    if (worktrees.repaired.length > 0) {
      console.log(`  reconciled: repaired ${worktrees.repaired.length} worktree allocation(s)`);
      for (const repair of worktrees.repaired) {
        console.log(`    ${repair.worktreeId}: ${repair.observed} → ${repair.action}`);
      }
    }
    // Quarantine is reported LOUDLY and acted on NEVER: these are Git worktrees
    // inside the node's own area that it does not recognise, and the repository
    // may be shared with a human's own (§6.3).
    for (const foreign of worktrees.quarantined) {
      console.log(`  quarantined worktree (untouched): ${foreign.path} — ${foreign.reason}`);
    }
    for (const problem of worktrees.errors) {
      console.log(`  worktree reconciliation could not finish: ${problem.message}`);
    }
    // Warm lanes are nobody's work, so what the sweep found it removed.
    if (worktrees.pool) {
      const { removed, unexpected, errors, warming } = worktrees.pool;
      if (removed.length > 0) console.log(`  worktree pool: removed ${removed.length} warm lane(s) left by a previous run`);
      for (const path of unexpected) console.log(`  worktree pool: not a warm lane, left in place: ${path}`);
      for (const problem of errors) console.log(`  worktree pool could not remove ${problem.path}: ${problem.message}`);
      if (warming.length > 0) console.log(`  worktree pool: warming lanes for ${warming.length} project(s)`);
    }
  };
  // With hosts it runs beside: one of them may be silent for minutes.
  const cleanedUp = execution ? cleanUp(execution) : Promise.resolve();
  cleanedUp.catch((error: unknown) => { console.error('  what a former tm8 has left could not be cleaned up:', error); });
  if (!sessionHosts) await Promise.race([cleanedUp, ...(opts.stopAsked ? [opts.stopAsked] : [])]);

  let claimUrl: string | undefined;
  // LAST, and after the listener is up, so the printed URL is one the reader
  // can actually click. A node with no credential on it cannot be signed into
  // at all, and its own output is the only channel to the person who just
  // installed it — see identity/node-claim-boot.ts.
  if (db) {
    claimUrl = await announceNodeClaim({
      db,
      dataDir,
      // The bind address is loopback by S1, so behind a proxy or a tailnet the
      // server's own url is one the claimant cannot open. TM8_PUBLIC_ORIGIN is
      // how an operator says where the node actually answers.
      url: config.publicOrigin ?? url,
      nodeMode: config.nodeMode ?? 'single',
      loopbackOwner: (config.nodeMode ?? 'single') === 'single' && config.disableAutoOwner !== true,
      // The claim ceremony credentials the EXISTING owner row, so the row has
      // to exist before the token is advertised. `owner` is the same memoised
      // loopback bootstrap every other path uses.
      ensureOwner: () => owner!(),
    });
  }

  if (configuredBrowser) {
    const closeServer = server.close.bind(server);
    (server as {close:FacadeServer['close']}).close = async () => {
      try { await configuredBrowser.close(); } finally { await closeServer(); }
    };
  }
  if (opts.browserConversations) {
    const closeServer = server.close.bind(server);
    (server as { close: FacadeServer['close'] }).close = async () => {
      try { await opts.browserConversations!.close(); }
      finally { await closeServer(); }
    };
  }
  return { server, subscriptions, events, url, db, delivery, preview, scheduler, execution, sessionHosts, telemetry, claimUrl, stopBridgeRuntimes };
}

/** How long shutdown waits for the warm lane pool to remove its lanes. */
const WORKTREE_POOL_DRAIN_BOUND_MS = 3_000;

/**
 * Close the pool and wait at most `boundMs` for its lanes to leave the disk.
 * Never rejects and never outlasts the bound: what is left, the next boot's
 * sweep removes.
 */
async function drainWorktreePool(pool: WarmLanePool | null, boundMs: number): Promise<void> {
  if (!pool) return;
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    pool.drain().catch(() => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, boundMs);
      timer.unref();
    }),
  ]);
  clearTimeout(timer);
}

export async function main(): Promise<void> {
  let sidecar: SidecarManager | undefined;
  // It is heard from the first moment. As soon as tm8 is up it stops in the same order as ever: what is served meanwhile
  // may be half done. A start that hangs, on a database that never answers, does not get there. It ends after ten seconds,
  // or at once when it is asked a second time.
  let asked: string | undefined, late: NodeJS.Timeout | undefined, hurry!: () => void;
  const stopAsked = new Promise<void>((resolve) => { hurry = resolve; });
  let stop = (signal: string): void => {
    if (asked !== undefined) process.exit(1);
    asked = signal;
    late = setTimeout(() => process.exit(1), 10_000);
    hurry();
  };
  process.on('SIGINT', () => { stop('SIGINT'); });
  process.on('SIGTERM', () => { stop('SIGTERM'); });
  // The desktop shell asks over IPC rather than by signal: `before-quit` runs
  // while the child is still a well-behaved child, and a message can be
  // acknowledged where a signal cannot.
  process.on('message', (msg: unknown) => {
    if ((msg as { type?: string } | null)?.type === 'tm8:shutdown') stop('IPC shutdown');
  });
  try {
    // The desktop app owns its Postgres. Everything about that lives behind
    // this one flag in `desktop.ts`; a server install takes neither branch.
    if (isDesktopProfile()) sidecar = await bootDesktopSidecar();

    // TRUE only here: this is the one caller that owns the process lifetime and
    // can therefore stop what it starts (see BootstrapOptions.startBackgroundJobs).
    const { server, url, db, delivery, preview, scheduler, execution, sessionHosts, telemetry, claimUrl, stopBridgeRuntimes } = await bootstrap({
      startBackgroundJobs: true,
      stopAsked,
      ...(sidecar ? { config: await desktopServerConfig() } : {}),
      // The shared registry owns Claude/Codex execution. The orchestrator owns
      // durable turn claims, portable history and generation-fenced launch grants.
      // TM8_CHAT_SKILLS_DIR, when set, is the tm8-curated Claude Code plugin
      // directory that turns the chat `Skill` tool on; unset ⇒ Skill is offered
      // but resolves nothing (no behaviour change).
      chat: (chatCtx) => composeChatBootstrap({
        ...chatCtx,
        ...(process.env.TM8_CHAT_SKILLS_DIR?.trim()
          ? { skillsPluginDir: process.env.TM8_CHAT_SKILLS_DIR.trim() }
          : {}),
      }),
    });
    const { registry, router } = server;
    console.log(`tm8-server listening on ${url}`);
    console.log(
      `  artifact preview: ${
        preview
          // Both facts, because behind a TLS proxy they differ and each one
          // answers a different question: the first is the URL a browser gets
          // minted, the second is the socket nginx must be pointed at.
          ? `${preview.url} (second origin, design §9; bound ${server.config.host}:${preview.port})`
          : server.config.preview?.sameOrigin && db
            ? `${url}/p/... (same-origin route on the app socket)`
            : 'NOT RUNNING (needs a database and TM8_PREVIEW_ENABLED not 0)'
      }`,
    );
    // The prod version of this is a boot refusal (config.ts). Off prod it is
    // this line, because the failure is otherwise INVISIBLE: the node boots,
    // previews render, and the only thing standing between an agent-authored
    // bundle and the session cookie is one CSP directive.
    if (
      server.config.preview?.sameOrigin
      && server.config.publicOrigin?.startsWith('https:')
    ) {
      console.warn(
        `  WARNING: previews are served SAME-ORIGIN from ${server.config.publicOrigin} — untrusted ` +
          `bundle HTML on the origin that holds the session cookie, contained by the response CSP's ` +
          `sandbox alone. Set TM8_PREVIEW_PUBLIC_ORIGIN to a separate hostname (design §9.2).`,
      );
    }
    console.log(
      `  catalog: ${router.mounted().length} HTTP operations mounted · ` +
        `${registry.size} implemented · the rest answer 501 not_implemented (DEV-13)`,
    );
    console.log(`  graph: ${db ? 'connected' : 'NOT CONFIGURED (set TM8_DATABASE_URL) — all operations answer 501'}`);
    console.log(`  delivery: ${delivery ? 'wired' : 'NOT CONFIGURED (set TM8_DELIVERY_DATABASE_URL) — messages are stored but never pushed to a live terminal'}`);
    console.log(
      `  scheduler: ${scheduler ? `${scheduler.status().jobs.length} job(s) running (loops + retention stubs; backup NOT attached)` : 'NOT RUNNING (needs a database and an execution block)'}`,
    );
    console.log(`  ws: /v2/ws  ·  health: ${url}/health`);

    // Close the pool as well as the listener. A pool left open holds the
    // process alive past the point the operator asked it to stop, which reads
    // as a hang rather than as the clean exit it nearly was.
    const shutdown = (signal: string): void => {
      stop = () => undefined;
      console.log(`\n${signal} — shutting down`);
      report({ phase: 'stopping', message: 'Shutting down…' });
      // Before anything awaits: the bridge runtimes are child processes, and a
      // close() that never resolves must not leave them running (see the field).
      stopBridgeRuntimes();
      // What waits for the agents is for the next tm8 (491).
      delivery?.typeNoMore();
      // Agents in a session host go on. So from the first moment nobody gets in any more: an agent's command line asks
      // again when nobody listens, and the next tm8 hears it. The jobs end, too. And what is just being typed is finished.
      const leave = async (execution: ExecutionRuntime): Promise<void> => {
        server.closePort();
        let jobsRun = true;
        void scheduler?.stop(2_000).catch(() => undefined).then(() => { jobsRun = false; });
        await execution.spawnService.leaveAgents(() => (scheduler !== undefined && jobsRun) || server.isBusy() || delivery?.isBusy() === true);
      };
      // FIRST, before anything is torn down: tell every live session why it is
      // about to die (171). This process holds their PTYs, so they die with it
      // either way — but this is the only moment the reason is known
      // first-hand rather than inferred by the next process from an empty PTY
      // map. Without it a deploy is indistinguishable, in the graph, from four
      // agents finishing their work, which is exactly how 2026-08-22 11:04 hid.
      //
      // Bounded and non-throwing by contract (see recordShutdown), and awaited
      // before the listener closes so the writes actually land. TimeoutStopSec
      // on the unit remains the outer bound.
      void Promise.all([
        Promise.resolve(sessionHosts && execution ? leave(execution) : execution?.recordShutdown(signal)).catch(() => undefined),
        // That it was asked to stop, and when: what tells a restart from a crash.
        telemetry?.stop(new Date()),
        // Warm lanes go with the process that made them. Bounded: a drain
        // still running when the bound passes is finished by the next boot's
        // sweep, and must never hold the exit.
        drainWorktreePool(execution?.worktreePool ?? null, WORKTREE_POOL_DRAIN_BOUND_MS),
      ])
        .then(([annotated]) => {
          if (typeof annotated === 'number' && annotated > 0) {
            console.log(`  recorded shutdown reason on ${annotated} live session(s)`);
          }
        })
        .then(() => scheduler?.stop(2_000))
        .catch(() => undefined)
        .then(() => server.close())
        // Nothing is typed any more. The agents go on, and the next tm8 finds them.
        .then(() => sessionHosts?.close())
        .then(() => preview?.close())
        .then(() => delivery?.close())
        .then(() => db?.end())
        // Postgres goes last and only in the desktop profile: every client of
        // it above has to be closed before `pg_ctl -m fast` runs, or the
        // shutdown races its own connections. A server install does not own
        // its cluster and must not stop it.
        .then(() => sidecar?.stop())
        .then(
          () => process.exit(0),
          () => process.exit(1),
        );
    };
    stop = shutdown;
    clearTimeout(late);
    if (asked !== undefined) return shutdown(asked);

    report({ phase: 'ready', message: 'Ready', url: claimUrl ?? url });
  } catch (err) {
    report({
      phase: 'failed',
      message: err instanceof Error ? err.message : String(err),
      ...(err instanceof SidecarError ? { code: err.code, ...(err.detail ? { detail: err.detail } : {}) } : {}),
    });
    await sidecar?.stop().catch(() => undefined);
    // A config refusal (S1: non-loopback without token auth) lands here and
    // must be loud — a server that silently declines to start is worse than
    // one that never started.
    console.error(`tm8-server failed to start: ${err instanceof Error ? err.message : String(err)}`);
    // Its connections would keep the process there, and whoever started it would take it for a server.
    process.exit(1);
  }
}

/**
 * `TM8_TENANT_USERS`, read once. A tenant's programs run only in its own host, so without session hosts there is no
 * place for them, and tm8 says so instead of starting.
 */
export function readTenantUsers(env: NodeJS.ProcessEnv, { hostSockets, dataDir, autoOwnerOff }: {
  hostSockets: string | undefined; dataDir: string | null | undefined; autoOwnerOff: boolean;
}): TenantUsers | null {
  const path = env.TM8_TENANT_USERS?.trim();
  if (!path) return null;
  if (!hostSockets) throw new Error(`${TENANT_USERS_KNOB} is set, but TM8_SESSION_HOSTS is not: a tenant's programs run only in session hosts.`);
  // A customer's programs may reach tm8's port on this machine. A call from there without a login must never be the owner.
  if (!autoOwnerOff) throw new Error(`${TENANT_USERS_KNOB} is set, but a call from this machine without a login still counts as the owner: set TM8_NODE_MODE=multi or TM8_DISABLE_AUTO_OWNER=1.`);
  const tenants = loadTenantUsers(path, { dataDir: dataDir ?? null });
  console.log(`[tenants] ${String(tenants.all.length)} tenant${tenants.all.length === 1 ? '' : 's'} from ${path}: ${tenants.all.map(({ user, spaces }) => `${user} (${String(spaces.length)} Space${spaces.length === 1 ? '' : 's'})`).join(', ') || 'none'}`);
  return tenants;
}
