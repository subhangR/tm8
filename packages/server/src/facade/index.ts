import { registerToolHandlers } from '../tools/handlers.js';
import { registerLoopHandlers, type LoopHandlerDeps } from '../loops/handlers.js';
import { loopAuthorityGuard } from '../loops/authority.js';
import { registerBridgeHandlers, type BridgeHandlerOptions } from '../bridges/handlers.js';
import { registerCraftHandlers } from '../crafts/handlers.js';
import { registerLabelHandlers } from '../labels/handlers.js';
import { registerLoopRunHandlers } from '../loops/run-handlers.js';
import type { ToolRuntime } from '../tools/runtime.js';
import { registerMcpRuntimeHandlers, type McpRuntimeHandlerOptions } from '../mcp/handlers.js';
import { registerMcpDefinitionHandlers, type McpAccountNotes } from '../mcp/definitions.js';
import { registerMcpAuditHandlers } from '../mcp/audit.js';
import { registerMcpTokenHandlers } from '../mcp/tokens.js';
import { registerMcpRegistryHandlers, type McpRegistryClient } from '../mcp/registry.js';
import { installedPluginsFor, registerSkillHandlers } from '../skills/handlers.js';
import { registerSkillMutations } from '../skills/mutations.js';
import { registerGitHubRepoHandlers } from '../github/repos.js';
import { registerJevHandlers } from '../jev/handlers.js';
import { registerLaunchDefaultsHandler } from '../launch/defaults.js';
import { registerChatDefaultsHandlers } from '../chat/defaults.js';
import { registerMembershipHandlers, type MembershipHandlerDeps } from '../membership/handlers.js';
import { registerNodeMetricsHandlers } from '../node-metrics/handlers.js';
import { registerTelemetryHandlers, type TelemetryHandlerOptions } from '../telemetry/handlers.js';
import { registerComeBackHandlers } from '../come-back/handlers.js';
import { registerWorkBoardHandlers } from '../work-board/handlers.js';
import { registerPullRequestReadHandlers } from '../work-board/pull-request-read.js';
import { registerTalkHandlers, type TalkHandlerOptions } from '../talk/handlers.js';
import type { JevAdvisorResolver } from '../jev/port.js';
import type { SessionSocketPort } from '../identity/session-sockets.js';
/**
 * The facade block: the handler registry, the operation→input-schema table,
 * and the one function the composition root calls to mount everything.
 *
 * Derived truth (EntityDetail assembly, capabilities, badges, PullState,
 * titles/excerpts/tombstones) is computed server-side and lives in
 * ./entity-read.ts — the contract's rule is that the client never derives, it
 * renders (L3).
 *
 * WHAT IS MOUNTED, AND WHAT DELIBERATELY IS NOT. `registerFacadeHandlers`
 * registers exactly the operations that are BUILT. Everything else keeps
 * answering an honest `501 not_implemented` (DEV-13) — the registry's whole
 * design point. So the list below is not a to-do written as code: it is the
 * truthful answer to "what does this node actually do?", and `/health` reports
 * its size.
 */
export { HandlerRegistry } from './registry.js';
export { INPUT_SCHEMAS, UNBOUND_COMMAND_OPERATIONS } from './input-schemas.js';
export type { FacadeDeps } from './deps.js';

/**
 * The single EntitySummary assembler. Exported as a plain function, free of any
 * handler or registry coupling, so the event stream projects entities through
 * the SAME code the REST reads use. Two assemblers would let a WorkspaceEvent
 * and an `entities.get` disagree about one entity — for some kinds and not
 * others, which is the kind of divergence that ships unnoticed.
 */
export {
  assembleSummaries,
  loadEntitySummariesByIds,
  toEntitySummary,
  capabilitiesOf,
  contentOf,
  ENTITY_COLUMNS,
  ENTITY_FROM,
  type EntityRow,
} from './entity-read.js';

export { queryCollection } from './handlers/collections.js';
export { buildDetail } from './handlers/entities.js';
export { loadActivity } from './handlers/activity.js';

import { HandlerRegistry } from './registry.js';
import type { Db } from '../db/types.js';
import type { ServerConfig } from '../http/config.js';
import { createLoopbackOwnerResolver } from '../identity/loopback.js';
import type { FacadeDeps } from './deps.js';
import type { W2FilesServiceOptions } from './services/w2/files.js';

import { registerW2AuthHandlers } from './handlers/w2/auth.js';
import { registerW2MetaHandlers } from './handlers/w2/meta.js';
import { registerW2EdgesPlacementsHandlers } from './handlers/w2/edges-placements.js';
import { registerW2EntitiesCommandsTrackingHandlers } from './handlers/w2/entities-commands-tracking.js';
import { registerAttentionHandlers } from './services/attention/index.js';
import { registerW2EntityKindsProfileHandlers } from './handlers/w2/entity-kinds-profiles.js';
import { registerW2FeedContextHandlers } from './handlers/w2/feed-context.js';
import { registerW2FileHandlers } from './handlers/w2/files.js';
import { registerW2ArtifactHandlers } from './handlers/w2/artifacts.js';
import { registerW2FormHandlers } from './handlers/w2/forms.js';
import type { W2FormsServiceOptions } from './services/w2/forms.js';
import { registerW2CollectionsGraphUndoHandlers } from './handlers/w2/graph-undo.js';
import { registerSearchHandlers } from './handlers/w2/search.js';
import type { SearchCapabilities } from '../search/query.js';
import { registerW2IdentitySpacesHandlers } from './handlers/w2/identity-spaces.js';
import { registerW2InboxReadMarksHandlers } from './handlers/w2/inbox-read-marks.js';
import { registerW2MenuDefaultChannelHandlers } from './handlers/w2/menu-default-channel.js';
import { registerW2ConfigsHandlers } from './handlers/w2/configs.js';
import { registerW2StyleHandlers } from './handlers/w2/styles.js';
import {
  registerW2MessagesHandoffsHandlers,
  type W2MessagesHandoffsServiceOptions,
} from './handlers/w2/messages-handoffs.js';
import { registerW2ProjectFilesHandlers } from './handlers/w2/project-files.js';
import {
  registerW2ProjectFolderUploadHandlers,
  type W2ProjectFolderUploadHandlerDeps,
} from './handlers/w2/project-folder-uploads.js';
import { registerW2ProjectsAssociationsHandlers } from './handlers/w2/projects-associations.js';
import { registerPathGrantHandlers } from './handlers/w2/path-grants.js';
import { registerW2ContainerHandlers } from './handlers/w2/containers.js';
import { registerW2SavedViewsActionsHandlers } from './handlers/w2/saved-views-actions.js';
import { registerContentionHandlers } from './services/contention.js';
import { registerExecutionGitHandlers } from './services/execution-git.js';
import { registerW2ServerConnectionHandlers } from './handlers/w2/server-connections.js';
import {
  registerCredentialHandlers,
  type CredentialHandlerDeps,
} from './handlers/w2/credentials.js';
import { registerSpaceLinkHandlers, type SpaceLinkHandlerDeps } from './handlers/w2/space-links.js';
import type { RemoteSpaceLinkRoute } from './handlers/w2/space-link-remote-route.js';
import { registerServerHandlers } from './handlers/w2/servers.js';
import { DisabledRemoteInvokeForwarder, type RemoteInvokeForwarder } from '../remote/forwarder.js';
import { registerVoiceHandlers } from './handlers/voice.js';
import { registerChatHandlers, type ChatHandlerDeps } from '../chat/handlers.js';
import type { PasteGuard } from '../vault/paste-guard.js';
import type { BridgeCommandHook } from '../bridges/runtime/command-hook.js';
import type { BridgeAsks } from '../bridges/asks/service.js';
import type { BridgePostApprovals } from '../bridges/post-approvals/service.js';

export interface RegisterFacadeHandlersDeps {
  readonly tools?: ToolRuntime;
  /**
   * What the Observe reads need from this process: its node id and its scheduler.
   * Absent: they answer for `<host>:<port>`, and count no job of this run.
   */
  readonly telemetry?: TelemetryHandlerOptions;
  /** What the reads of Talk need from this process: its recorder. Absent: an old session waits for the server that has one. */
  readonly talk?: TalkHandlerOptions;
  /**
   * The MCP Registry reader behind `mcp.registry.*`. Absent means the live
   * registry. A harness passes one with a fixture fetch so a test run never
   * calls registry.modelcontextprotocol.io.
   */
  readonly mcpRegistry?: McpRegistryClient;
  /** Bridges B1b-4: the command executor main.ts builds once; it becomes `FacadeDeps.bridgeCommands`. */
  readonly bridgeCommands?: BridgeCommandHook;
  /** L4 bridge asks; becomes `FacadeDeps.bridgeAsks`. */
  readonly bridgeAsks?: BridgeAsks;
  /** What `search.query` may use beyond keyword search; becomes `FacadeDeps.search`. */
  readonly search?: SearchCapabilities;
  /** 494 post approvals; becomes `FacadeDeps.bridgePostApprovals`. */
  readonly bridgePostApprovals?: BridgePostApprovals;
  /**
   * Loops PR2: the executor port `loops.runNow` fires through and
   * `loops.runs.stop` stops through — the SAME instance the scheduler job
   * runs, built once in main.ts. A parameter here rather than a field on
   * `FacadeDeps`, for the reason this header gives for `credentials`: it
   * reaches the loops and no other handler. Absent: runs are listed and read;
   * Run now and stop answer 501. With it, what no run could have is refused
   * when a loop is saved (`unmetSetting`), here and through `entities.*`.
   */
  readonly loops?: LoopHandlerDeps;
  /**
   * Bridges B1b-5: the runtime hub `bridges.connections.begin` asks to connect
   * (B1b-2's BridgeRuntimeHub) and the relay that carries the QR to the caller
   * only. Absent: begin records the connection and answers runtime 'offline'.
   */
  readonly bridges?: BridgeHandlerOptions;
  readonly mcp?: McpRuntimeHandlerOptions;
  readonly db: Db;
  readonly config: ServerConfig;
  readonly owner?: FacadeDeps['owner'];
  readonly files?: W2FilesServiceOptions;
  /**
   * projects.folderUploads.* (R7 folder import). Separate from `files` because
   * it also needs a node-local state directory for the frozen manifests; a
   * node without one simply does not mount the family.
   */
  readonly folderUploads?: W2ProjectFolderUploadHandlerDeps;
  /**
   * W2 B2's live-delivery seam, and the ONE deliberate exception to the rule
   * `deps.ts` states in its own header.
   *
   * It is a parameter HERE and not a field on `FacadeDeps` on purpose, and the
   * distinction is the whole safeguard. `FacadeDeps` reaches every handler; a
   * field on it would turn one reviewed decision into a permanently open door
   * for every seam that comes after. This parameter reaches exactly one call —
   * `registerW2MessagesHandoffsHandlers` below — so the blast radius is visible
   * in the signature and cannot widen without another edit here.
   *
   * What it carries is a SECOND DATABASE IDENTITY: a pool authenticating as
   * `tm8_delivery_worker`, which `internal.require_delivery_principal` demands
   * and which `tm8_app` provably cannot assume (pg_catalog: no membership, no
   * EXECUTE on any of the three delivery RPCs). That is precisely what the
   * narrow shape exists to make expensive, and it stayed expensive: it could
   * not be reached from inside the tree, so it had to be decided here.
   */
  readonly messageDelivery?: W2MessagesHandoffsServiceOptions['messageDelivery'];
  /**
   * Forms W2's post-commit delivery hooks (214). Built at the composition root
   * with the delivery seam above, so that seam still reaches no handler here.
   */
  readonly formDelivery?: W2FormsServiceOptions;
  /**
   * Server-owned message provenance resolver. Optional because the default
   * below covers the token-pinned case; `main.ts` overrides it with the
   * envelope-aware resolver, which also reconciles a claimed `workSessionId`
   * against the pinned one.
   */
  readonly resolveAuthoredFromWorkSessionId?: W2MessagesHandoffsServiceOptions['resolveAuthoredFromWorkSessionId'];
  /** 176's chat twin. Defaults below to the bearer's own `runtime_chat_id`. */
  readonly resolveAuthoredFromChatId?: W2MessagesHandoffsServiceOptions['resolveAuthoredFromChatId'];
  /**
   * Tier B per-member credentials (sub-doc 11 §D).
   *
   * OPTIONAL, and a parameter HERE rather than a field on `FacadeDeps`, for the
   * reason this file's own header gives above: it reaches exactly one call, so
   * its blast radius is visible in the signature.
   *
   * What it carries is a PTY HOST and a filesystem root — the login terminal is
   * a real process started as the tm8 OS user. Neither is derivable inside the
   * facade: `PtyHostService` is built by `createExecutionRuntime` and `dataDir`
   * is resolved in the composition root. A node that has no execution runtime
   * (no database, or a test harness) simply does not mount these four, which is
   * the same conditional shape `deps.files` already uses.
   */
  readonly credentials?: CredentialHandlerDeps;
  /**
   * W6 space links. Absent: the node key's root comes from `credentials`, so a
   * composition with credentials still mounts them; with neither, `spaceLinks.*`
   * is not mounted (no key to seal a stored session with).
   */
  readonly spaceLinks?: SpaceLinkHandlerDeps;
  /**
   * W9c: the forwarder for links whose target is on another server. The
   * composition root passes `HttpsRemoteInvokeForwarder` only while
   * `TM8_REMOTE_SPACE_LINKS` is on; absent, `DisabledRemoteInvokeForwarder`.
   */
  readonly remoteInvokeForwarder?: RemoteInvokeForwarder;
  /** W9c: receives the target-side `/link/v1/*` route for the HTTP server to mount. */
  readonly onRemoteSpaceLinkRoute?: (route: RemoteSpaceLinkRoute) => void;
  /** TM8 Chat runtime composition; absent mounts a narrowed 503 degraded mode. */
  readonly chat?: ChatHandlerDeps;
  /**
   * Secure Vault's chat paste guard, present only with TM8_VAULT_PASTE_GUARD=on
   * (vault/paste-guard.ts). It reaches messages.post, messages.edit and
   * chat.start, and reads only text a person wrote. Absent changes nothing.
   */
  readonly pasteGuard?: PasteGuard;
  /**
   * `launch.suggest`'s per-request choice of Jev key (the caller's own, else
   * the node's). Absent: the handler is still mounted and answers every group
   * `failed: no_key`.
   */
  readonly resolveJevAdvisor?: JevAdvisorResolver;
  /**
   * G6 (migration 232): what `spaces.leave` / `spaces.members.remove` /
   * `accounts.disable` reach after their commit — the PTYs of the sessions SQL
   * recorded ended, and the open event sockets. A parameter here, like
   * `credentials`, because it reaches exactly one call. Absent: the three are
   * still mounted and the revocation still happens; only the kill and the
   * socket close are skipped (a node with no execution runtime has no PTYs).
   */
  readonly membership?: MembershipHandlerDeps;
  /**
   * W4: the live event sockets `auth.sessions.revoke` closes for the sessions
   * it ended. Absent: the revoke still happens; only the close is skipped.
   */
  readonly sessionSockets?: SessionSocketPort;
}

/**
 * Mount the built operations onto the registry.
 *
 * Called once, by `main.ts`, with a `Db` the composition root owns. Nothing in
 * this block constructs a pool or resolves configuration for itself — a second
 * pool created deeper in the tree is a pool nobody closes.
 */
export function registerFacadeHandlers(
  registry: HandlerRegistry,
  deps: RegisterFacadeHandlersDeps,
): void {
  const facade: FacadeDeps = {
    db: deps.db,
    config: deps.config,
    owner: deps.owner ?? createLoopbackOwnerResolver(deps.db),
    remoteInvokeForwarder: deps.remoteInvokeForwarder ?? new DisabledRemoteInvokeForwarder(),
    ...(deps.bridgeCommands ? { bridgeCommands: deps.bridgeCommands } : {}),
    ...(deps.bridgeAsks ? { bridgeAsks: deps.bridgeAsks } : {}),
    ...(deps.search ? { search: deps.search } : {}),
    ...(deps.bridgePostApprovals ? { bridgePostApprovals: deps.bridgePostApprovals } : {}),
  };

  /**
   * G02 is registered FIRST among the W2 seams, and it is the only owner of the
   * universal entity surface.
   *
   * The eight operations it shares with the pre-W2 wrappers — `entities.get`,
   * `create`, `patch`, `children`, `activity`, `points.add`, and the two
   * `entities.commands.*` transitions — are REPLACED here, not merged: they were
   * deleted from the inline block rather than left in place. `register()` throws
   * on a duplicate name, so there is no version of this file where both are
   * mounted and the difference goes unnoticed; and two entity readers would let
   * `entities.get` and `entities.children` disagree about the same row.
   */
  registerW2EntitiesCommandsTrackingHandlers(registry, facade, deps.loops);
  const mcpAccounts: McpAccountNotes = {};
  registerMcpDefinitionHandlers(registry, facade, mcpAccounts);
  registerMcpAuditHandlers(registry, facade);
  // §5.5: `mcp.tokens.*` is mounted unconditionally, like the audit read. It
  // needs no MCP runtime — it mints and revokes rows — and a node whose
  // `/mcp` endpoint is not wired still lets a member revoke a token.
  registerMcpTokenHandlers(registry, facade);
  registerMcpRegistryHandlers(registry, deps.mcpRegistry);
  registerToolHandlers(registry, facade, deps.tools);
  registerLoopHandlers(registry, facade, deps.loops);
  // Bridges L (D26): a bridge loop's worker asks its owner before what cannot be undone.
  registry.addGuard(loopAuthorityGuard(facade));
  // Bridges B0a (395): the bridges.* catalog doors.
  registerBridgeHandlers(registry, facade, deps.bridges);
  registerLabelHandlers(registry, facade);
  // Product crafts (472): the one door only a person has.
  registerCraftHandlers(registry, facade);
  // Loops PR2: runNow and runs.*, sharing the scheduler's executor port. Mounted here, beside
  // registerLoopHandlers, so the W1 source inventory (tools/conformance) counts its registrations.
  registerLoopRunHandlers(registry, facade, deps.loops);
  if (deps.mcp) registerMcpRuntimeHandlers(registry, facade, { ...deps.mcp, onLimitedAccess: (limited) => { mcpAccounts.limitedAccess = limited; } });
  // Attention v2: the one attention module owns every attentionRequests.* op.
  registerAttentionHandlers(registry, facade, deps.telemetry?.nodeId);
  registerW2IdentitySpacesHandlers(registry, facade);
  // auth.* (Identity v2 Stage 1): local accounts over the 007 RPC surface.
  registerW2AuthHandlers(registry, facade, deps.sessionSockets ? { sockets: deps.sessionSockets } : {});
  // meta.get (TM8 Mobile S2): what this node speaks; anonymous, like auth.claim.status.
  // Its features are read from this registry per request, so the order here is free.
  registerW2MetaHandlers(registry);
  registerW2ServerConnectionHandlers(registry, facade);
  registerW2EdgesPlacementsHandlers(registry, facade);
  registerW2CollectionsGraphUndoHandlers(registry, facade);
  // search.query (510/511): the reserved slot, built. Keyword search needs only
  // the database; vectors and reranking arrive through `facade.search`.
  registerSearchHandlers(registry, facade);
  registerW2ProjectsAssociationsHandlers(registry, facade);
  registerPathGrantHandlers(registry, facade);
  // skills.preview also lists the Claude plugins a launch could load (the
  // launch ··· menu's Plugins row); that needs the credential root.
  const credentialRoot = deps.credentials?.dataDir;
  registerSkillHandlers(registry, facade, credentialRoot
    ? { installedPluginsFor: (identityId) => installedPluginsFor(credentialRoot, identityId) }
    : {});
  registerSkillMutations(registry, facade);
  registerGitHubRepoHandlers(registry, facade, credentialRoot ? { dataDir: credentialRoot } : {});
  // launch.suggest (Jev, UI-only advice). One registration; see jev/handlers.ts.
  registerJevHandlers(registry, facade, deps.resolveJevAdvisor ? { resolveAdvisor: deps.resolveJevAdvisor } : {});
  // launch.defaults (I9): spawn's own default loaders, for the launch sheet's pre-ticks.
  registerLaunchDefaultsHandler(registry, facade);
  // spaces.chatDefaults.get/set (entity-chat §3.4): per-kind chat defaults, migration 229.
  registerChatDefaultsHandlers(registry, facade);
  // spaces.leave / spaces.members.remove / accounts.disable (G6, migration 232).
  registerMembershipHandlers(registry, facade, deps.membership ?? {});
  // node.metrics.get: host CPU/memory/load/disk for the desktop status strip (node admin).
  registerNodeMetricsHandlers(registry, facade);
  // Observe (469): telemetry.* and node.telemetry.get, one read for each screen.
  const thisServer = deps.telemetry ?? { nodeId: `${deps.config.host}:${deps.config.port}` };
  registerTelemetryHandlers(registry, facade, thisServer);
  // node.comeBack.get/set (480): the sessions a restart ended come back by themselves.
  registerComeBackHandlers(registry, facade, thisServer);
  // The agents board and the pull request pages (477, 478).
  registerWorkBoardHandlers(registry, facade);
  // And what GitHub has of one now: its edits and what was said, with the person's own login.
  registerPullRequestReadHandlers(registry, facade);
  // Talk (489, 492): what agents write to each other.
  registerTalkHandlers(registry, facade, deps.talk);
  // Tier 4 git×graph: the read-only file-contention map over active worktrees.
  registerContentionHandlers(registry, facade);
  // Git UI wave: the session git rail — status/diff reads and the #76 verbs
  // (checkpoint/rollback/commit/merge-from-base) behind the facade, resolved
  // to the session's worktree server-side. Registered unconditionally: the
  // worktree path comes from the graph, not from a dataDir this node may lack.
  registerExecutionGitHandlers(registry, facade);
  // Voice reads its LiveKit deployment off the already-resolved config rather
  // than the environment: one place decides what this node is pointed at.
  registerVoiceHandlers(registry, facade, deps.config.livekit);
  if (deps.files) registerW2FileHandlers(registry, facade, deps.files);
  if (deps.files) registerW2ProjectFilesHandlers(registry, facade, deps.files);
  if (deps.folderUploads) registerW2ProjectFolderUploadHandlers(registry, facade, deps.folderUploads);
  if (deps.files) registerW2ArtifactHandlers(registry, facade, { blobStore: deps.files.blobStore });
  // Forms (211): unconditional — every op is SQL doors and RLS reads. W2's
  // delivery drain (214) plugs into its post-commit hooks when main.ts built one.
  registerW2FormHandlers(registry, facade, deps.formDelivery ?? {});
  registerW2InboxReadMarksHandlers(registry, facade);
  registerW2SavedViewsActionsHandlers(registry, facade);

  /**
   * G04 is the second seam to REPLACE rather than only add. It owns
   * `messages.list` and `messages.post`, both of which this function used to
   * register inline from `./handlers/messages.js` — the second of them as an
   * unconditional `501 not_implemented` stub, which is why nobody could send a
   * message on this node. Those two lines were DELETED above, not left beside
   * this call: `register()` throws on a duplicate name, so a build that kept
   * both would not boot rather than silently prefer one.
   *
   * `messages.list` is the same `messagesList(deps)` reader in both places, so
   * the swap is behaviour-preserving there. `messages.post` is the one operation
   * in this tranche whose behaviour changes rather than begins.
   *
   * G04's service casts `ctx.body` straight to its contract DTO instead of
   * parsing it, so composing it also required binding its five remaining
   * commands in `./input-schemas.ts`. Mounting it without them would put
   * unvalidated input in front of a handler that assumes the contract shape.
   */
  registerW2MessagesHandoffsHandlers(registry, facade, {
    ...(deps.messageDelivery ? { messageDelivery: deps.messageDelivery } : {}),
    resolveAuthoredFromWorkSessionId: deps.resolveAuthoredFromWorkSessionId
      ?? (async (ctx) => (ctx.identity.kind === 'bearer' ? ctx.identity.workSessionId ?? null : null)),
    // NO envelope arm, unlike the session resolver above. A chat id is never
    // accepted from request input — only from the bearer's own session row —
    // so there is nothing to reconcile and nothing a caller can assert.
    resolveAuthoredFromChatId: deps.resolveAuthoredFromChatId
      ?? (async (ctx) => (ctx.identity.kind === 'bearer' ? ctx.identity.runtimeChatId ?? null : null)),
    ...(deps.chat ? {
      onMessagesCommitted: (identityId, messages) => {
        void deps.chat!.orchestrator.wakeForMessages(identityId, messages);
      },
    } : {}),
    ...(deps.pasteGuard ? { pasteGuard: deps.pasteGuard } : {}),
  });
  registerChatHandlers(registry, facade, deps.chat, deps.pasteGuard);

  /**
   * G12, G13 and G14 are pure additions — no operation below was registered by
   * any seam above, so nothing here replaces anything. Each parses its own
   * request bodies, which is why none of them appear in `INPUT_SCHEMAS`.
   *
   * G13 is registered AFTER G09 (`registerW2SavedViewsActionsHandlers`) on
   * purpose: `entities.context` serves its `actions` section through G09's
   * discoverer, so that seam must already be on the registry when the feed
   * service is constructed.
   */
  registerW2EntityKindsProfileHandlers(registry, facade);
  registerW2FeedContextHandlers(registry, facade);
  registerW2MenuDefaultChannelHandlers(registry, facade);
  registerW2ConfigsHandlers(registry, facade);
  // Styles (migration 284, styles spec §4): personal styles, read-only space
  // styles, prefs and the space default. The human-only default door is
  // wrapped inside the registration.
  registerW2StyleHandlers(registry, facade);

  /**
   * Containers (177). REGISTERED UNCONDITIONALLY, unlike `files` or the
   * credential seam above, and the difference is deliberate.
   *
   * Those are conditional because a composition with no PTY host cannot
   * honestly answer them — but "cannot answer" still has to mean 501, and for
   * them the registry's own fall-through would give 404 for operations this
   * node genuinely does not implement in that build. The container family is
   * the opposite case: all 25 rows ARE part of what this node implements, and
   * what varies is whether the RUNTIME is enabled. So the family always
   * registers and answers 501 from inside — `TM8_CONTAINERS=off`, a phase that
   * has not shipped, or no service composed are three reasons with one honest
   * code, and none of them is "this operation does not exist".
   *
   * The service argument is absent in P0: the runtime ops answer 501 through
   * the gate. Wiring the real `ContainerService` here is phase 1's line.
   */
  registerW2ContainerHandlers(registry, { config: deps.config });

  /**
   * Tier B credentials. Conditional on the seam for the same reason `files` is:
   * these four operations start and kill real processes, and a composition
   * without a PTY host cannot honestly answer them.
   *
   * The human-only guard (R2) is applied INSIDE `registerCredentialHandlers`,
   * over the whole record at once. It is deliberately not applied here — a
   * guard the call site has to remember to add is a guard the fifth call site
   * forgets.
   */
  if (deps.credentials) registerCredentialHandlers(registry, facade, deps.credentials);

  // W6 space links: the writes are human-only inside the registration (and in SQL).
  const spaceLinksBase = deps.spaceLinks ?? (deps.credentials ? { dataDir: deps.credentials.dataDir } : undefined);
  const spaceLinks = spaceLinksBase && deps.onRemoteSpaceLinkRoute
    ? { ...spaceLinksBase, remote: { ...spaceLinksBase.remote, onRoute: deps.onRemoteSpaceLinkRoute } }
    : spaceLinksBase;
  if (spaceLinks) registerSpaceLinkHandlers(registry, facade, spaceLinks);
  // W8 servers: the same node-key root; add/adopt/remove are human-only inside.
  if (spaceLinks) registerServerHandlers(registry, facade, { dataDir: spaceLinks.dataDir });
}
