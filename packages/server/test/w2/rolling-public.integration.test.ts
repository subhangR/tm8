import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  FILE_MAX_SIZE_BYTES_DEFAULT,
  getOperation,
  OPERATIONS,
  V1_OPERATIONS,
  type OperationName,
} from '@tm8/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Db, DbClaims, Querier } from '../../src/db/types.js';
import type { FacadeDeps } from '../../src/facade/deps.js';
import {
  INPUT_SCHEMAS,
  registerFacadeHandlers,
  UNBOUND_COMMAND_OPERATIONS,
} from '../../src/facade/index.js';
import { messagesList } from '../../src/facade/handlers/messages.js';
import { HandlerRegistry } from '../../src/facade/registry.js';
import { createW2BlobStore } from '../../src/files/w2-blob-store.js';
import { loadConfig } from '../../src/http/config.js';
import { createFacadeServer, type FacadeServer } from '../../src/http/server.js';
import type { RequestContext } from '../../src/http/types.js';
import {
  errorCode,
  startW3PublicServer,
  type W3PublicServer,
} from '../w3/public-harness.js';

/**
 * The frozen tranche-v1 facade surface (I01): G01/G03/G05/G06/G07/G08/G09 plus
 * the two legacy message reads. Tranche-v2 must not remove or disturb a single
 * row of it — seven of these groups already hold an independent W3 public PASS.
 */
const TRANCHE_V1_FACADE_OPERATIONS = [
  'actions.list',
  'collections.query',
  'commands.undo',
  'edgeTypes.list',
  'edges.create',
  'edges.delete',
  'edges.list',
  'edges.patch',
  'entities.activity',
  'entities.children',
  'entities.commands.complete',
  'entities.commands.work',
  'entities.create',
  'entities.get',
  'entities.patch',
  'entities.points.add',
  'files.download',
  'files.uploadAbort',
  'files.uploadComplete',
  'files.uploadInit',
  'graph.query',
  'identity.get',
  'inbox.list',
  'inbox.markRead',
  'messages.list',
  'messages.post',
  'placements.apply',
  'projects.associations.correct',
  'projects.create',
  'projects.get',
  'projects.link',
  'projects.list',
  'projects.unlink',
  'projects.update',
  'readMarks.upsert',
  'savedViews.create',
  'savedViews.delete',
  'savedViews.list',
  'savedViews.update',
  'spaces.awards',
  'spaces.create',
  'spaces.get',
  'spaces.home',
  'spaces.invites.create',
  'spaces.invites.list',
  'spaces.invites.redeem',
  'spaces.invites.revoke',
  'spaces.leaderboard',
  'spaces.list',
  'spaces.members.list',
  'spaces.navigation',
  'spaces.settings',
  'spaces.taskAxes.create',
  'spaces.taskAxes.delete',
  'spaces.taskAxes.list',
  'spaces.taskAxes.update',
  'spaces.update',
] as const;

/**
 * G02 owns eight operations tranche-v1 already registered from the legacy
 * `handlers/entities.ts` and `handlers/commands.ts` wrappers. Its seam must
 * REPLACE them — the registry throws on a duplicate `register`, so composing
 * both at once is not a merge, it is a crash.
 */
const G02_REPLACED_OPERATIONS = [
  'entities.activity',
  'entities.children',
  'entities.commands.complete',
  'entities.commands.work',
  'entities.create',
  'entities.get',
  'entities.patch',
  'entities.points.add',
] as const;

/** G02's eleven net-new operations — the entire growth of tranche-v2. */
const G02_NET_NEW_OPERATIONS = [
  'attentionRequests.create',
  'attentionRequests.list',
  'attentionRequests.resolveEntity',
  'attentionRequests.update',
  'attentionSignals.clear', // Attention v2 S6
  'attentionSignals.raise', // Attention v2 S6
  'entities.commands.linkCommit',
  'entities.commands.linkPr',
  'entities.commands.pull',
  'entities.connections',
  'entities.delete',
  'entities.hierarchy',
  'entities.move',
  'entities.react',
  'entities.restore',
  'entities.versions',
  'tracking.refresh',
  'tracking.pr.merge',
] as const;

const EXPECTED_TRANCHE_V2_FACADE_OPERATIONS: readonly string[] = [
  ...TRANCHE_V1_FACADE_OPERATIONS,
  ...G02_NET_NEW_OPERATIONS,
].sort();

/**
 * Tranche-v3 (I03) composes the four remaining frozen groups. Each list below
 * is the group's registration seam read as source of truth, not a count.
 *
 * G04 is the one group that REPLACES as well as adds: it owns `messages.list`
 * and `messages.post`, both of which tranche-v1 registered inline from
 * `handlers/messages.ts`. Those two legacy registrations had to be DELETED from
 * `facade/index.ts` — `register()` throws on a duplicate name, so there is no
 * build where both are mounted and the swap goes unnoticed.
 */
const G04_REPLACED_OPERATIONS = [
  'messages.list',
  'messages.post',
] as const;

/** G04's eight net-new operations — messages/attachments/delivery/handoffs. */
const G04_NET_NEW_OPERATIONS = [
  'handoffs.list',
  'handoffs.send',
  'handoffs.withdraw',
  'messages.attachments.add',
  'messages.attachments.remove',
  'messages.delete',
  'messages.delivery.get',
  'messages.edit',
] as const;

/** G12's eleven net-new operations — entity kinds + Interaction Profiles. */
const G12_NET_NEW_OPERATIONS = [
  'entityKinds.create',
  'entityKinds.list',
  'entityKinds.update',
  'interactionProfiles.activate',
  'interactionProfiles.preview',
  'interactionProfiles.propose',
  'interactionProfiles.retire',
  'interactionProfiles.updateDraft',
  'interactionProfiles.validate',
  'spaces.interactionProfile.setDefault',
  'teamMembers.interactionProfile.setDefault',
] as const;

/** G13's two net-new operations — the universal feed and focus context. */
const G13_NET_NEW_OPERATIONS = [
  'entities.context',
  'entities.feed',
] as const;

/** G14's three net-new operations — space menu + default channel. */
const G14_NET_NEW_OPERATIONS = [
  'spaces.defaultChannel.set',
  'spaces.menu.get',
  'spaces.menu.update',
  // task 01a0d350: Settings -> Configs read, registered beside G14.
  'spaces.configs',
] as const;

const TRANCHE_V3_NET_NEW_OPERATIONS = [
  ...G04_NET_NEW_OPERATIONS,
  ...G12_NET_NEW_OPERATIONS,
  ...G13_NET_NEW_OPERATIONS,
  ...G14_NET_NEW_OPERATIONS,
] as const;

/**
 * The consolidation wave (2026-07-31): server connections, artifacts and voice
 * landed as facade registrations after tranche-v3 froze. Net-new only — no
 * replacements, so no closure-identity pin is owed for these.
 */
const CONSOLIDATION_NET_NEW_OPERATIONS = [
  'artifacts.create',
  'artifacts.export',
  'artifacts.preview.start',
  'artifacts.publish',
  'artifacts.restore',
  'artifacts.revisions.list',
  'serverConnections.create',
  'serverConnections.delete',
  'serverConnections.get',
  'serverConnections.list',
  'voice.token.create',
  // Landed by a separate lane (migration 063) after the wave above; listed here
  // because this is the net-new bucket, not because it shares that provenance.
  'spaces.counts',
] as const;

/**
 * Identity v2 Stage 0 (2026-08-01): the display-profile writer joined the
 * G01 identity/spaces seam. Net-new — no replacements.
 */
const IDENTITY_V2_NET_NEW_OPERATIONS = [
  'identity.profile.update',
  // Stage 1 (2026-08-02): local accounts — the four auth.* operations joined
  // as their own seam (handlers/w2/auth.ts). Net-new — no replacements.
  'auth.signup',
  'auth.login',
  'auth.logout',
  'auth.session.get',
  // First-run node claim (2026-08-13). Both CLAIM-FREE, and both mounted on
  // the same seam: they are the only operations reachable on a node where no
  // credential exists yet.
  'auth.claim',
  'auth.claim.status',
  // 114: `auth.invite.resolve` joins the same seam — a claim-free read that
  // answers before the caller is anybody here. Net-new, no replacement.
  'auth.invite.resolve',
  // 141: the three account-lifecycle ops join the same seam. Net-new, no
  // replacements. `auth.claim.reissue` and `auth.password.change` are gated
  // (loopback auto-owner / authenticated caller); `auth.invite.signup` is
  // claim-free like `auth.invite.resolve`.
  'auth.claim.reissue',
  'auth.password.change',
  'auth.invite.signup',
  // W3-server (migration 233): `auth.space.enter` mints a space-pinned session
  // on the same seam. Net-new, no replacement.
  'auth.space.enter',
  // W4 (migration 249): list and revoke the caller's (or, for a space admin,
  // the space's pinned) sessions. Net-new, no replacement.
  'auth.sessions.list',
  'auth.sessions.revoke',
] as const;

/**
 * The membership WRITER (118).
 *
 * Its own list rather than an entry in the identity block, because it is not an
 * identity operation: it changes a member's role INSIDE a space, and it joined
 * the existing G01 identity/spaces seam rather than a new one. Net-new — no
 * replacement — and it is the first operation on this node that has ever
 * written `public.members.role` after the row was created.
 */
const MEMBER_ROLES_NET_NEW_OPERATIONS = [
  'spaces.members.updateRole',
] as const;

/** W4/132 (2026-08-16): per-type status vocabularies, mounted with the wave. */
const TASK_WORKFLOW_NET_NEW_OPERATIONS = [
  'spaces.taskWorkflows.delete',
  'spaces.taskWorkflows.list',
  'spaces.taskWorkflows.upsert',
] as const;

/** 148 (phase 2): the real workflow tables, mounted with the wave. */
const WORKFLOW_NET_NEW_OPERATIONS = [
  'spaces.workflows.delete',
  'spaces.workflows.list',
  'spaces.workflows.upsert',
] as const;

/**
 * Containers (177). All twenty-four HTTP rows of the family, registered
 * UNCONDITIONALLY and net-new — none replaces anything.
 *
 * They register even though most are not built yet, and that is the honesty
 * rule rather than an oversight: a `status: 'v1'` row with no handler falls
 * through the registry to 404, which tells a caller the operation does not
 * exist when it is in the contract and this node simply cannot serve it yet.
 * Registered-and-501 is the correct answer; unregistered-and-404 is not.
 *
 * `containers.stream` is absent because it is the WS alias of
 * `events.subscribe` — served by the upgrade handler, never by this registry.
 */
const CONTAINER_NET_NEW_OPERATIONS = [
  'containers.attach',
  'containers.browser.endpoint',
  'containers.computer',
  'containers.create',
  'containers.destroy',
  'containers.expose',
  'containers.files.get',
  'containers.files.put',
  'containers.fork',
  'containers.logs',
  'containers.pause',
  'containers.policy.set',
  'containers.pools.set',
  'containers.providers.list',
  'containers.proxy',
  'containers.resume',
  'containers.run',
  'containers.snapshot',
  'containers.start',
  'containers.stop',
  'containers.terminal.start',
  'containers.unexpose',
  'containers.update',
] as const;

/**
 * Node-local project folders.
 *
 * `projects.directories.list` landed on 2026-08-02 WITHOUT joining this list,
 * so this pin was already red on the tree; it is reconciled here alongside the
 * two operations that complete the same feature. All three are net-new — no
 * replacements — and all three mount only where the node has file storage.
 */
const PROJECT_FOLDER_NET_NEW_OPERATIONS = [
  'projects.directories.list',
  'projects.files.list',
  'projects.files.attach',
  'projects.files.read',
  // 2026-08-12: a whole subtree as one zip. Mounts with the rest of the
  // project-files group, which is why it is net-new here and not conditional.
  'projects.files.archive',
  // 2026-08-10: browser-originated folder import (R7). Net-new; mounts only
  // where the node passes the folderUploads seam (file storage + state dir).
  'projects.folderUploads.init',
  'projects.folderUploads.complete',
  'projects.folderUploads.abort',
] as const;

/**
 * Tier 4 git x graph (2026-08-09): the opt-in completion gate joined the G02
 * entities seam; contention and branch topology are project reads. Net-new.
 */
const GIT_NET_NEW_OPERATIONS = [
  'entities.commands.gate',
  // bug 01a0d2f1: tick acceptance criteria by id — joins the G02 entities seam.
  'entities.commands.tick',
  // I9b: the launch sheet's defaults read.
  'launch.defaults',
  // Status strip: host metrics for the desktop strip (node admin).
  'node.metrics.get',
  // Entity chat G: the per-kind chat defaults, read + write (migration 229).
  'spaces.chatDefaults.get',
  'spaces.chatDefaults.set',
  // G6 (migration 232): leave, remove, disable.
  'spaces.members.remove',
  'spaces.leave',
  'accounts.disable',
  // headers I4: the authored selection header's two doors join the G02 entities seam.
  'entities.header.set',
  'entities.header.clear',
  'projects.contention',
  'projects.branches.list',
  // 2026-08-12 (Git UI landing): the six execution.git* rows — the session
  // git rail behind the facade. Net-new; resolved to the session's worktree
  // server-side, no request names a path.
  'execution.gitStatus',
  'execution.gitDiff',
  'execution.gitCheckpoint',
  'execution.gitRollback',
  'execution.gitCommit',
  // 2026-09-19 (Changes screen Phase 1): the index verb the Changes surface
  // stages with. The enclosing literal is `.sort()`ed before comparison, so
  // this sits with its family rather than at the alphabetical seam. MEASURED
  // from this assertion's own failing run, which named the missing row.
  'execution.gitStage',
  'execution.gitMerge',
  // 2026-08-12 (Tier 2 completion): cherry-pick, branch ops, stash.
  'execution.gitCherryPick',
  'execution.gitBranch',
  'execution.gitStash',
  // 2026-08-12 (FileInspector): the two survey reads joined the projects
  // registration seam alongside the Tier 2 server handlers.
  'projects.file.history',
  'projects.file.blame',
] as const;

/**
 * Styles (284, styles spec 01a0fc22 v8 §4.1): one facade family. Net-new.
 */
const STYLES_NET_NEW_OPERATIONS = [
  // Personal CRUD, space push/pull/remove,
  // resolve/export reads, per-identity prefs and the space default. MEASURED
  // from this assertion's own failing run (CI 37009211546), which named all 15.
  'styles.personal.list',
  'styles.personal.create',
  'styles.personal.update',
  'styles.personal.delete',
  'styles.list',
  'styles.get',
  'styles.push',
  'styles.pull',
  'styles.remove',
  'styles.resolve',
  'styles.export',
  'identity.stylePrefs.get',
  'identity.stylePrefs.set',
  'spaces.styleDefault.get',
  'spaces.styleDefault.set',
] as const;

/**
 * Collection membership writes (2026-08-12): the collection family's first
 * write verbs, mounted in the same G05 seam as `collections.query`. Net-new —
 * no replacements.
 */
const COLLECTION_MEMBERSHIP_NET_NEW_OPERATIONS = [
  'collections.addItem',
  'collections.removeItem',
] as const;

/** TM8 Chat's two budgeted catalog commands, mounted in degraded mode too. */
const CHAT_NET_NEW_OPERATIONS = [
  'chat.start',
  // 276: moves a running chat onto another model. Net-new, same seam. MEASURED.
  'chat.setModel',
] as const;

/**
 * Filesystem skills (2026-09-23, #647 + #649): scan/list/show/preview, then
 * F4's roots/create/edit/equip/unequip. Net-new — no replacements.
 */
const SKILLS_NET_NEW_OPERATIONS = [
  'skills.scan',
  'skills.list',
  'skills.show',
  'skills.preview',
  'skills.roots',
  'skills.create',
  'skills.edit',
  'skills.equip',
  'skills.unequip',
] as const;

/**
 * Jev Launch Advisor lane F (#655): `launch.suggest`, mounted as a
 * not_implemented placeholder (jev/handlers.ts) until lane B lands the real
 * handler. Net-new — no replacements.
 */
const JEV_NET_NEW_OPERATIONS = [
  'launch.suggest',
] as const;

/**
 * Forms W1 (211): the thirteen forms.* operations, and W3 (221): redeliver and
 * pendingForSessions — registered unconditionally by `registerW2FormHandlers`,
 * SQL doors and RLS reads, no runtime to gate on.
 * Net-new — no replacements.
 */
const FORMS_NET_NEW_OPERATIONS = [
  'forms.create',
  'forms.pendingForSessions',
  'forms.questions.add',
  'forms.questions.move',
  'forms.questions.remove',
  'forms.questions.update',
  'forms.responses.discard',
  'forms.responses.get',
  'forms.responses.list',
  'forms.responses.mine',
  'forms.responses.redeliver',
  'forms.responses.save',
  'forms.responses.submit',
  'forms.transition',
  'forms.update',
] as const;

/** The add-project repository picker: the caller's own GitHub repositories. Net-new. */
const GITHUB_NET_NEW_OPERATIONS = ['github.repos.list'] as const;

/** MCP Registry import: search the official registry and resolve one server. Net-new. */
const MCP_REGISTRY_NET_NEW_OPERATIONS = ['mcp.registry.search', 'mcp.registry.resolve'] as const;

/** Observe (469): the reads of the dashboard, one for each screen. Net-new. */
const TELEMETRY_NET_NEW_OPERATIONS = [
  'node.telemetry.get',
  'telemetry.overview.get',
  'telemetry.sessions.query',
  'telemetry.sessions.get',
  'telemetry.usage.get',
  'telemetry.delivery.get',
  'telemetry.security.get',
  'telemetry.alerts.list',
] as const;

/** 480: sessions come back after a restart, the switch and the record. Net-new. */
const COME_BACK_NET_NEW_OPERATIONS = ['node.comeBack.get', 'node.comeBack.set'] as const;

/** The agents board and the pull request pages (477, 478): three reads. Net-new. */
const WORK_BOARD_NET_NEW_OPERATIONS = ['execution.board.get', 'tracking.pr.list', 'tracking.pr.get', 'tracking.pr.files', 'tracking.pr.conversation'] as const;

/** Talk (489, 492): what agents write to each other, four reads and the switch. Net-new. */
const TALK_NET_NEW_OPERATIONS = ['talk.pairs', 'talk.map', 'talk.list', 'talk.thread', 'talk.recording.set'] as const;

/**
 * W11 (234, decision 29): space-scoped projects and gate folders. Net-new;
 * projects.link stays, so nothing is replaced. MEASURED.
 */
const W11_NET_NEW_OPERATIONS = [
  'gate.folders.create',
  'gate.folders.list',
  'spaces.projects.create',
  'spaces.projects.list',
  // Projects add (task 01a13574): the clone job and its status read. MEASURED.
  'spaces.projects.clone',
  'spaces.projects.cloneJobs.get',
] as const;

/**
 * W5 (268, decision 30): the space password — the admin toggle and the admin
 * reset/lock of a member's login. Net-new; nothing is replaced. MEASURED.
 */
const W5_SPACE_PASSWORD_NET_NEW_OPERATIONS = [
  'spaces.members.spacePassword.lock',
  'spaces.members.spacePassword.reset',
  'spaces.spacePassword.setRequired',
] as const;
/** Attention v2 S4: Seen, Undo and Withdraw, registered by services/attention. */
const ATTENTION_V2_NET_NEW_OPERATIONS = [
  'attentionRequests.markSeen',
  'attentionRequests.unresolve',
  'attentionRequests.withdraw',
] as const;

/**
 * Space-scoped projects L1 (282): filesystem path grants and the node account
 * list a grant is addressed from. Net-new; nothing is replaced. MEASURED.
 */
const PATH_GRANT_NET_NEW_OPERATIONS = [
  'identity.pathGrants.list',
  'node.accounts.list',
  'node.pathGrants.create',
  'node.pathGrants.list',
  'node.pathGrants.revoke',
] as const;

// MCP facade registrations added after the original tranche pin.
const MCP_NET_NEW_OPERATIONS = [
  // §10.4/§10.6 (#1335): main registered both and did not move this list. MEASURED.
  'chat.getMcpSelections',
  'mcp.sessions.provenance',
  // §5.6 (346): the per-call audit reader.
  'mcp.audit.list',
  // 345: both are registered by `registerMcpDefinitionHandlers`, which mounts
  // unconditionally — the catalog is static and a request needs only a member,
  // so neither waits on the MCP runtime bridge.
  'mcp.catalog.list',
  'mcp.servers.request',
  'mcp.resolve',
  'mcp.servers.create',
  'mcp.servers.delete',
  'mcp.servers.get',
  'mcp.servers.import',
  'mcp.servers.list',
  'mcp.servers.update',
  // 357: `registerMcpTokenHandlers` mounts unconditionally too — minting and
  // revoking a token needs no MCP runtime, so a node whose `/mcp` endpoint is
  // not wired still lets a member revoke one (§5.5).
  'mcp.tokens.create',
  'mcp.tokens.list',
  'mcp.tokens.revoke',
] as const;

const EXPECTED_TRANCHE_V3_FACADE_OPERATIONS: readonly string[] = [
  ...EXPECTED_TRANCHE_V2_FACADE_OPERATIONS,
  ...TRANCHE_V3_NET_NEW_OPERATIONS,
  ...CONSOLIDATION_NET_NEW_OPERATIONS,
  ...IDENTITY_V2_NET_NEW_OPERATIONS,
  ...PROJECT_FOLDER_NET_NEW_OPERATIONS,
  ...GIT_NET_NEW_OPERATIONS,
  ...COLLECTION_MEMBERSHIP_NET_NEW_OPERATIONS,
  ...CHAT_NET_NEW_OPERATIONS,
  ...MEMBER_ROLES_NET_NEW_OPERATIONS,
  ...TASK_WORKFLOW_NET_NEW_OPERATIONS,
  ...WORKFLOW_NET_NEW_OPERATIONS,
  ...CONTAINER_NET_NEW_OPERATIONS,
  ...SKILLS_NET_NEW_OPERATIONS,
  ...GITHUB_NET_NEW_OPERATIONS,
  ...MCP_REGISTRY_NET_NEW_OPERATIONS,
  ...TELEMETRY_NET_NEW_OPERATIONS,
  ...COME_BACK_NET_NEW_OPERATIONS,
  ...WORK_BOARD_NET_NEW_OPERATIONS,
  ...TALK_NET_NEW_OPERATIONS,
  ...JEV_NET_NEW_OPERATIONS,
  ...FORMS_NET_NEW_OPERATIONS,
  ...W11_NET_NEW_OPERATIONS,
  ...W5_SPACE_PASSWORD_NET_NEW_OPERATIONS,  ...ATTENTION_V2_NET_NEW_OPERATIONS,
  ...PATH_GRANT_NET_NEW_OPERATIONS,
  ...STYLES_NET_NEW_OPERATIONS,
  ...MCP_NET_NEW_OPERATIONS,
  // Tools API plus the current read marker and credential-selection registrations.
  'tools.create', 'tools.update', 'tools.get', 'tools.list', 'tools.help',
  'tools.config.set', 'tools.config.unset', 'tools.secrets.bind', 'tools.secrets.unbind',
  'tools.run', 'tools.runs.list', 'tools.runs.get', 'entities.markSeen', 'chat.setCredentials',
  // Loops PR1 (01a182d5): every loops.* row is registered; runNow/runs.* answer 501 until PR2.
  'loops.create', 'loops.update', 'loops.get', 'loops.list', 'loops.enable', 'loops.disable',
  'loops.pause', 'loops.resume', 'loops.runNow', 'loops.runs.list', 'loops.runs.get',
  'loops.runs.stop', 'loops.schedule.preview',
  // Bridges B0a (395): every bridges.* row is registered.
  'bridges.list', 'bridges.get', 'bridges.create', 'bridges.update', 'bridges.retarget', 'bridges.pause',
  'bridges.resume', 'bridges.remove', 'bridges.handles.list', 'bridges.handles.claim', 'bridges.log.read', 'bridges.listen', 'bridges.work.start',
  // Labels (410, Bridges B0b).
  'labels.list', 'labels.create', 'labels.update', 'labels.archive',
  // Product crafts (472): a person's answer to an approval.
  'crafts.approvals.record',
  // Bridges R (416): /remember proposals, listed and decided in tm8.
  'bridges.memories.proposals.list', 'bridges.memories.proposals.resolve',
  'bridges.links.begin', 'bridges.links.list', 'bridges.links.revoke',
  // Bridges P (420): the People tab's read and write.
  'bridges.participants.list', 'bridges.participants.update',
  // B1b-5 (421): the connection doors.
  'bridges.connections.list', 'bridges.connections.begin', 'bridges.connections.offer', 'bridges.connections.withdraw',
  // B1b-7 (423).
  'bridges.connections.remove', 'bridges.conversations.list',
  // A new WhatsApp group on the owner's number, bridged in one call.
  'bridges.conversations.create',
  // D83 (432): the session a bridge lands on forks its group.
  'bridges.groups.fork',
  // Q7/Q8 (424).
  'bridges.handover.offer', 'bridges.handover.accept', 'bridges.handover.decline', 'bridges.handover.withdraw',
  'bridges.asks.open', 'bridges.asks.get', 'bridges.asks.consume',
  'bridges.postApprovals.open', 'bridges.postApprovals.get', 'bridges.postApprovals.consume', // 494
  'bridges.postApprovals.policy.get', 'bridges.postApprovals.policy.set',
  // Spec D1 (301): `tm8 task release` joins the entities-commands module.
  'entities.commands.release',
  // Chat turn management: the composer's Stop finally has an operation.
  'chat.interrupt',
  // G4 (345): changing a live thread's connectors.
  'chat.setMcpSelections',
  // TM8 Mobile S2: `meta.get` (GET /v2/meta), what this node speaks. Net-new on
  // its own seam (registerW2MetaHandlers); anonymous, like `auth.claim.status`.
  'meta.get',
  // Search: `search.query` (GET /v2/search) left the reserved set and is
  // registered on its own seam (registerSearchHandlers). Net-new.
  'search.query',
].sort();

/** Substituted for every `:param` so one probe covers any catalog path shape. */
const PROBE_UUID = '00000000-0000-7000-8000-000000000901';
/** Unknown key + missing required fields: rejected by every `.strict()` DTO. */
const INVALID_BODY = { __definitely_not_a_contract_field: true };
const REFUSED_MUTATION_ID = 'i02-invariant-refused-9d1c';
const FAILED_MUTATION_ID = 'i02-invariant-failed-9d1c';

const FAKE_OWNER = {
  identityId: 'w2-i02-owner',
  accountId: '00000000-0000-7000-8000-000000000801',
  username: 'w2-i02-owner',
  isNodeAdmin: false,
  isOwner: true,
};

function context(
  opName: OperationName,
  options: { params?: Record<string, string>; query?: string; body?: unknown } = {},
): RequestContext {
  const op = getOperation(opName);
  return {
    op,
    opName,
    params: options.params ?? {},
    query: new URLSearchParams(options.query),
    body: options.body,
    requestId: `req-${opName}`,
    identity: { kind: 'auto-owner', identityId: FAKE_OWNER.identityId },
    headers: {},
    method: op.method,
    path: op.path,
  };
}

class RegistrationDb implements Db {
  rpcImpl: <T>(fn: string, args: readonly unknown[]) => Promise<T> =
    async <T>(): Promise<T> => ({ patches: [] }) as T;

  async tx<T>(_claims: DbClaims, fn: (q: Querier) => Promise<T>): Promise<T> {
    return fn({
      query: async <R>(): Promise<R[]> => [],
      rpc: <T>(name: string, args: readonly unknown[] = []): Promise<T> =>
        this.rpcImpl<T>(name, args),
    });
  }

  async query<R>(): Promise<R[]> {
    return [];
  }

  rpc<T>(_claims: DbClaims, fn: string, args: readonly unknown[] = []): Promise<T> {
    return this.rpcImpl<T>(fn, args);
  }

  async end(): Promise<void> {}
}

function composeTrancheV2(
  dataDir: string,
  db: RegistrationDb = new RegistrationDb(),
  owner?: FacadeDeps['owner'],
): HandlerRegistry {
  const config = loadConfig({ TM8_DATA_DIR: dataDir, TM8_FILE_MAX_SIZE_BYTES: '4096' });
  const registry = new HandlerRegistry();
  registerFacadeHandlers(registry, {
    db,
    config,
    ...(owner ? { owner } : {}),
    files: {
      blobStore: createW2BlobStore({ dataDir, maxSizeBytes: config.fileMaxSizeBytes }),
      maxSizeBytes: config.fileMaxSizeBytes,
    },
    // Mirrors src/main.ts: folderUploads mounts beside files in production.
    folderUploads: {
      blobStore: createW2BlobStore({ dataDir, maxSizeBytes: config.fileMaxSizeBytes }),
      maxSizeBytes: config.fileMaxSizeBytes,
      stateDir: join(dataDir, 'folder-uploads'),
    },
  });
  return registry;
}

describe('W2.I02 tranche-v2 public composition', () => {
  let dataDir: string;

  beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'tm8-w2-i01-'));
  });

  afterAll(async () => {
    await rm(dataDir, { recursive: true, force: true });
  });

  it('replaces G02\'s eight and G04\'s two legacy registrations and mounts the exact 94-operation facade tranche', () => {
    // The premise of "replacement, not duplication": all eight were already
    // registered at tranche-v1, and none of the eleven were.
    for (const operation of G02_REPLACED_OPERATIONS) {
      expect(TRANCHE_V1_FACADE_OPERATIONS, operation).toContain(operation);
    }
    for (const operation of G02_NET_NEW_OPERATIONS) {
      expect(TRANCHE_V1_FACADE_OPERATIONS, operation).not.toContain(operation);
    }

    // Same premise for tranche-v3: G04 REPLACES the two legacy message
    // registrations, and the other twenty-four rows are genuinely new. This is
    // the whole list a behavioural-drift review has to look at — a replaced
    // operation keeps its name and its count while changing what it does, which
    // is the one failure mode no accounting assertion in this file can catch.
    for (const operation of G04_REPLACED_OPERATIONS) {
      expect(TRANCHE_V1_FACADE_OPERATIONS, operation).toContain(operation);
    }
    for (const operation of TRANCHE_V3_NET_NEW_OPERATIONS) {
      expect(EXPECTED_TRANCHE_V2_FACADE_OPERATIONS, operation).not.toContain(operation);
    }

    // `HandlerRegistry.register` throws on a duplicate name, so composing G02
    // or G04 over the legacy wrappers without removing them cannot silently
    // pass here.
    const registry = composeTrancheV2(dataDir);

    expect(registry.implemented()).toEqual(EXPECTED_TRANCHE_V3_FACADE_OPERATIONS);
    expect(new Set(registry.implemented()).size).toBe(registry.size);
    // 107 -> 108 on 2026-08-01: `spaces.counts` joined the facade tranche.
    // 108 -> 114: `identity.profile.update` (Identity v2 Stage 0).
    // 109 -> 113 (2026-08-02): the four auth.* operations (Stage 1).
    // 114 -> 115 (2026-08-09): projects.branches.list.
    // 115 -> 117: entities.commands.gate + projects.contention (Tier 4 git x graph).
    // 117 -> 119: projects.files.list + projects.files.attach.
    // 119 -> 122: projects.folderUploads.init/complete/abort.
    // 122 -> 123: projects.files.read (the viewer half).
    // 123 -> 125 (2026-08-12): collections.addItem/removeItem.
    // 125 -> 131 (2026-08-12, Git UI landing): the six execution.git* rows.
    // 139 -> 141 (118): auth.invite.resolve + spaces.members.updateRole, MEASURED
    // 152 -> 176 (177): the 24 HTTP rows of the containers family. MEASURED.
    // 176 -> 177 (2026-09-19, Changes screen Phase 1): execution.gitStage joins
    // the facade tranche. The derived assertion immediately below re-checks the
    // same number from the component lists, so this literal cannot drift alone.
    // MEASURED from this assertion's own failing run.
    // 177 -> 186 (2026-09-23): the nine skills.* facade handlers. MEASURED.
    // MCP facade handlers are mounted only when the runtime bridge is present
    // in the fixture. Keep the tranche accounting exact for both worlds while
    // retaining the full catalog and input-schema assertions above.
    const mountedMcpOperations = MCP_NET_NEW_OPERATIONS.filter((operation) =>
      registry.implemented().includes(operation),
    ).length;
    // The facade baseline is 263 including tools, read markers and credential selection. MCP handlers add only when the
    // runtime bridge is mounted in this fixture.
    // Spec D1 (301): +1 entities.commands.release. MEASURED.
    expect(registry.size).toBe(350 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */ /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417): registered by registerLabelHandlers. MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5): registered by registerLoopHandlers (9) and registerLoopRunHandlers (4, loops PR2), outside the mcp tranche term. MEASURED. */ /* 357's three token ops are UNCHANGED here on purpose: they are in MCP_NET_NEW_OPERATIONS, so they arrive through the `mountedMcpOperations` term and adding them to the base as well would double-count them. MEASURED: 267 + 13 = registry.size 280. */ /* +1 chat.setMcpSelections (G4, 345): a chat registration, so it is not in the mcp tranche term. MEASURED. */ /* +1 chat.interrupt (chat turn management). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ + mountedMcpOperations); // -5 the request noun (325). MEASURED. /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    expect(registry.has('search.query')).toBe(true);
    expect(registry.has('bridge.fetchBlob')).toBe(false);
  });

  /**
   * `messages.list` is the OTHER replaced operation, and the riskier-looking of
   * the two: unlike `messages.post` it is live today with a real working body,
   * so a frozen group taking it over could silently change a user-visible read.
   *
   * It does not, and this pins why: G04's seam registers `messagesList(deps)` —
   * the SAME factory, imported from the same `handlers/messages.js`, applied to
   * the same `FacadeDeps`. The replacement is a change of call site only, so the
   * roots-versus-replies switch, the cursor fingerprint accept/reject pair, the
   * oldest-first ordering, the separate `replyCount` group-by, the
   * nextCursor-versus-null decision and the non-'message' silent-drop path are
   * preserved by construction rather than by re-implementation.
   *
   * Comparing closure source is deliberate: it is what actually goes red if a
   * later edit points `messages.list` at a different implementation while
   * keeping the name and the count intact.
   *
   * BOTH HALVES, because an equality assertion that cannot fail proves nothing.
   * The negative controls below establish that closure-source comparison
   * genuinely DISCRIMINATES between handlers rather than collapsing everything
   * to a single string: a different operation's handler, and a different
   * factory over the same deps, must both compare UNEQUAL. Without them a
   * degenerate `toString()` would make the positive half pass forever.
   */
  it('keeps messages.list on the identical legacy factory, and the comparison discriminates', () => {
    const db = new RegistrationDb();
    const config = loadConfig({ TM8_DATA_DIR: dataDir, TM8_FILE_MAX_SIZE_BYTES: '4096' });
    const facade: FacadeDeps = { db, config, owner: async () => FAKE_OWNER };
    const registry = composeTrancheV2(dataDir, db, facade.owner);

    // 256 (W7p): `get` returns the frame's link-bearer wrapper around the
    // registered handler, so the comparison reads the registered handler.
    const registered = (name: string) =>
      (registry as unknown as { handlers: Map<string, ReturnType<HandlerRegistry['get']>> }).handlers.get(name);
    const composed = registered('messages.list')!;
    const legacy = messagesList(facade);

    // POSITIVE: the composed handler IS the legacy reader.
    expect(typeof composed).toBe('function');
    expect(composed.toString()).toBe(legacy.toString());

    // NEGATIVE CONTROLS: two genuinely different operations mounted by the SAME
    // G04 seam must both compare UNEQUAL. This is the shape a real drift would
    // take — a service method silently taking over the name — and it proves the
    // positive half above is not passing because every handler stringifies
    // alike. Both controls read the registry rather than importing a second
    // factory, so deleting a handler module's export cannot silently disarm
    // them the way it did when this control named `messagesPost` directly.
    expect(registered('messages.edit')!.toString()).not.toBe(legacy.toString());
    expect(registered('messages.delete')!.toString()).not.toBe(legacy.toString());
  });

  /**
   * `messages.post` is the single operation whose BEHAVIOUR this tranche
   * changes rather than adds: tranche-v1 mounted an unconditional
   * `not_implemented` stub from `handlers/messages.ts`, and G04's real handler
   * takes its place.
   *
   * The stub's `messagesPost` export has since been DELETED from
   * `handlers/messages.ts`, so this test can no longer compare against it —
   * and it no longer needs to. What it asserts instead is the property that
   * mattered all along: the handler mounted under this name reaches G04's
   * semantics and does NOT answer `not_implemented`. That survives the stub's
   * deletion, and it is still what goes red if the composition is reverted,
   * because a reverted build has no handler here at all.
   */
  it('answers messages.post with G04\'s semantics, never the retired 501', async () => {
    const registry = composeTrancheV2(dataDir, new RegistrationDb(), async () => FAKE_OWNER);

    // The composed handler reaches G04 and rejects an empty anchor set as
    // invalid input. The `not_implemented` assertion is the load-bearing half:
    // it is what the retired stub would have answered for this same input.
    const composed = registry.get('messages.post')!;
    await expect(composed(context('messages.post', {
      body: { clientMutationId: 'i03-post', anchorIds: [], body: 'drift probe' },
    }))).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(composed(context('messages.post', {
      body: { clientMutationId: 'i03-post', anchorIds: [], body: 'drift probe' },
    }))).rejects.not.toMatchObject({ code: 'not_implemented' });
  });

  it('preserves G02\'s two frozen non-200 command statuses through the composed registry', async () => {
    const db = new RegistrationDb();
    const calls: Array<{ fn: string; args: readonly unknown[] }> = [];
    db.rpcImpl = async <T>(fn: string, args: readonly unknown[]): Promise<T> => {
      calls.push({ fn, args });
      if (fn === 'queue_tracking_refresh') {
        return { accepted: true, status: 'queued' } as T;
      }
      return { patches: [] } as T;
    };
    const registry = composeTrancheV2(dataDir, db, async () => FAKE_OWNER);

    const created = await registry.get('entities.create')!(context('entities.create', {
      body: {
        clientMutationId: 'i02-create',
        spaceId: '00000000-0000-7000-8000-000000000802',
        kind: 'doc',
        title: 'Tranche-v2 doc',
      },
    }));
    expect(created).toMatchObject({ kind: 'json', status: 201 });

    const accepted = await registry.get('tracking.refresh')!(context('tracking.refresh', {
      body: {
        clientMutationId: 'i02-refresh',
        entityIds: ['00000000-0000-7000-8000-000000000803'],
      },
    }));
    expect(accepted).toMatchObject({
      kind: 'json',
      status: 202,
      data: { accepted: true, status: 'queued' },
    });
    expect(calls.map((call) => call.fn)).toEqual(['create_document', 'queue_tracking_refresh']);
  });

  it('resolves one absolute data root and one positive-safe-integer file ceiling from configuration', () => {
    const config = loadConfig({
      TM8_DATA_DIR: dataDir,
      TM8_FILE_MAX_SIZE_BYTES: '8192',
    });
    expect(config.dataDir).toBe(dataDir);
    expect(config.fileMaxSizeBytes).toBe(8192);
    expect(loadConfig({ TM8_DATA_DIR: dataDir }).fileMaxSizeBytes)
      .toBe(FILE_MAX_SIZE_BYTES_DEFAULT);

    expect(() => loadConfig({
      TM8_DATA_DIR: dataDir,
      TM8_FILE_MAX_SIZE_BYTES: '0',
    })).toThrow(/positive safe integer/);
    expect(() => loadConfig({
      TM8_DATA_DIR: dataDir,
      TM8_FILE_MAX_SIZE_BYTES: String(Number.MAX_SAFE_INTEGER + 1),
    })).toThrow(/positive safe integer/);
  });

  it('declaratively binds every completed tranche command and leaves only unfinished commands unbound', () => {
    // 59 -> 64 on 2026-07-31: the consolidation wave bound serverConnections,
    // artifacts and voice command DTOs as it landed them.
    // 64 -> 65 on 2026-08-01: execution.resume, which had shipped UNBOUND.
    // 65 -> 66: identity.profile.update (Identity v2 Stage 0).
    // 66 -> 69 (2026-08-02): auth.signup/login/logout (Identity v2 Stage 1);
    // auth.session.get is a GET and binds nothing.
    // 69 -> 70 (2026-08-09): entities.commands.gate (Tier 4 git x graph).
    // 70 -> 73: the three credentials.* command bodies are bound.
    // 74 -> 75 (2026-08-09, merge): execution.dispatch binds its body.
    // 75 -> 78 (2026-08-10): the three projects.folderUploads.* bodies bind.
    // 78 -> 80 (2026-08-12): collections.addItem/removeItem bind their bodies.
    // 80 -> 84 (2026-08-12, Git UI landing): the four execution.git* command
    // bodies bind (gitStatus/gitDiff are GETs and bind nothing).
    // +1 (2026-08-13, merge): execution.terminal.start binds its body.
    // +1 (2026-08-13, forge write): tracking.pr.merge binds its body.
    // +2 (141): AuthPasswordChangeInputSchema + AuthInviteSignupInputSchema bind
    // their bodies (auth.claim.reissue takes no body, so it binds nothing).
    // +2 (148): .upsert binds WorkflowInputSchema, .delete binds
    // RequiredCommandContextSchema; .list is a READ and binds nothing.
    // 99 -> 118 (177): nineteen container command bodies bind. The family has
    // twenty commands; `containers.files.put` carries a tar stream, not JSON,
    // and is enumerated in UNBOUND_COMMAND_OPERATIONS instead. MEASURED.
    // +1 (187): `execution.sessions.share` binds ExecutionSessionsShareInput.
    // 118 -> 119 (2026-09-19, Changes screen Phase 1): execution.gitStage is a
    // POST that carries a JSON body (the paths to stage), so it binds an input
    // schema like the other four git commands. MEASURED.
    // 119 -> 120 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): one bound input schema each. MEASURED on the merged tree from this assertion's own failing run.
    // 120 -> 125 (2026-09-23): skills.scan + F4's create/edit/equip/unequip bind input schemas. MEASURED.
    // 125 -> 126 (Jev lane F #655): launch.suggest binds LaunchSuggestInputSchema. MEASURED from CI's failing run.
    expect(Object.keys(INPUT_SCHEMAS)).toHaveLength(282 /* +3 bridges.postApprovals.* input schemas (494). MEASURED. */ /* +1 talk.recording.set (489). MEASURED. */ /* +1 node.comeBack.set (480). MEASURED. */ /* +1 crafts.approvals.record (472). MEASURED. */ /* +2 bridges.asks.open|consume input schemas (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* re-measured on #1443 94bcc78f7 + #1455 (Q7/Q8, 424). MEASURED. */ /* +1 bridges.connections.remove input schema (B1b-7, 423). MEASURED. */ /* +3 bridges.connections.begin|offer|withdraw bind (B1b-5, 421); list is a GET. MEASURED. */ /* +1 bridges.participants.update input schema (Bridges P, 420). MEASURED. */ /* +2 bridges.links.begin|revoke input schemas (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +3 labels.create|update|archive bind (417). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* +2 mcp.tokens.create|revoke input schemas (the list read has none) (external MCP tokens, §5.5/D9, 357). MEASURED from this assertion's own failing run. */ /* +2 mcp.servers.request, chat.setMcpSelections input schemas (345). MEASURED. */ /* +1 chat.interrupt (chat turn management). MEASURED. */ /* +1 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +1 workspace.crafts.command (Craft L3). MEASURED. */ /* +1 entities.markSeen. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +4 workspace.create|update|reorder|switch (MW W2.1). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +1 workspace.drafts.patch input (Spec D). MEASURED. */ /* +1 workspace.command input (Spec C). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +14 MCP input schemas. MEASURED. */ /* +2 credentials.space.share|unshare bodies (992). MEASURED. */ /* +9 style command input schemas (284). MEASURED: CI 37009211546. */ /* +2 entities.refs.add|remove input schemas (L3, 279). MEASURED. */ /* +2 spaceLinks.inbound.* (278, D2). MEASURED. */); /* +2 node.pathGrants.create|revoke input schemas (282). MEASURED. */ /* +1 chat.setModel input schema (276, chat model switch). MEASURED. */ /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +4 servers.add/adopt/remove/probe input schemas (W8, 261; list/get take none). MEASURED. */ /* +1 spaceLinks.invoke input schema (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +6 spaceLinks.* input schemas (W6, 250/251; list takes none). MEASURED. */ /* W11: +2 input schemas, spaces.projects.create and gate.folders.create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +5 W10b credential commands bind. MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +1 spaces.chatDefaults.set binds SetChatDefaultsInputSchema (entity chat G). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +10 forms.* command schemas (Forms W1). MEASURED. */ // +7 SC-3 space/node credential command schemas. MEASURED. // +2 service-key put/delete (Jev lane K). MEASURED. /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */

    // DERIVED, and the load-bearing half of this test. The count above cannot
    // catch a new command operation that forgets a schema — it passes as long
    // as SOME other binding was added in the same change, which is exactly how
    // execution.resume reached production unvalidated. This computes the
    // unbound set from the catalog, so the two lists must agree or the next
    // omission is red on the line that names it.
    const unbound = OPERATIONS.filter(
      (op) => op.kind === 'command' && !(op.name in INPUT_SCHEMAS),
    ).map((op) => op.name);
    expect([...unbound].sort()).toEqual([...UNBOUND_COMMAND_OPERATIONS].sort());
    // This used to assert `[]`. It was wrong, and being wrong was invisible:
    // nine command operations had no binding while the constant claimed none
    // were missing. They are enumerated now (see input-schemas.ts) so the
    // derived check above has something true to compare against.
    // 141: +1 — auth.claim.reissue is genuinely body-less (no input, auth.* so
    // no CommandContext), enumerated as such rather than left to hide.
    // 177: +1 — `containers.files.put` carries a tar stream, not JSON, so it
    // is genuinely body-less in the zod sense and enumerated as such. Every
    // other container command IS bound, including the ones whose runtime does
    // not exist yet.
    // W4: +1 — auth.sessions.revoke takes its session id from the path; no body.
    expect(UNBOUND_COMMAND_OPERATIONS).toHaveLength(13); // +1 workspace.delete (MW W2.1): body-less, requestId in the query. MEASURED.
    expect(UNBOUND_COMMAND_OPERATIONS).not.toContain('execution.resume');
    for (const operation of [
      'messages.delete',
      'messages.attachments.add',
      'messages.attachments.remove',
      'handoffs.send',
      'handoffs.withdraw',
      'commands.undo',
      'entities.delete',
      'entities.restore',
      'edges.delete',
      'inbox.markRead',
      'projects.associations.correct',
      'projects.unlink',
      'readMarks.upsert',
      'savedViews.delete',
      'spaces.invites.create',
      'spaces.invites.redeem',
      'spaces.invites.revoke',
      'spaces.taskAxes.delete',
    ] as const) {
      expect(INPUT_SCHEMAS[operation], operation).toBeDefined();
    }
  });
});

describe('W2.I01 pre-body support-route integration', () => {
  let server: FacadeServer;
  let baseUrl: string;
  const observed: Array<{ requestId: string; identityId: string | undefined; bytes: string }> = [];

  beforeAll(async () => {
    server = createFacadeServer({
      config: {
        host: '127.0.0.1',
        port: 0,
        uiDir: undefined,
        maxBodyBytes: 1024,
        databaseUrl: undefined,
      },
      registry: new HandlerRegistry(),
      identityResolver: async () => ({ kind: 'auto-owner', identityId: 'identity-i01' }),
      fileUploadRoute: async (req, res, context) => {
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(Buffer.from(chunk));
          observed.push({
            requestId: context.requestId,
            identityId: context.identity.identityId,
            bytes: Buffer.concat(chunks).toString('utf8'),
          });
          res.writeHead(204, { 'x-tm8-request-id': context.requestId });
          res.end();
        return true;
      },
    });
    baseUrl = (await server.listen()).url;
  });

  afterAll(async () => {
    await server.close();
  });

  it('handles raw grant bytes before JSON parsing with the request identity and requestId', async () => {
    const response = await fetch(
      `${baseUrl}/v2/files/uploads/00000000-0000-7000-8000-000000000701/content`,
      { method: 'PUT', body: 'raw-not-json' },
    );

    expect(response.status).toBe(204);
    expect(observed).toHaveLength(1);
    expect(observed[0]).toMatchObject({ identityId: 'identity-i01', bytes: 'raw-not-json' });
    expect(response.headers.get('x-tm8-request-id')).toBe(observed[0]?.requestId);
  });

  it('does not swallow a similar unknown support path or any unknown catalog path', async () => {
    const similar = await fetch(`${baseUrl}/v2/files/uploads/not-a-uuid/content`, {
      method: 'PUT',
    });
    expect(similar.status).toBe(404);

    const unknown = await fetch(`${baseUrl}/v2/not-a-catalog-route`);
    expect(unknown.status).toBe(404);
    expect(observed).toHaveLength(1);
  });
});

describe.sequential('W2.I02 real production public surface', () => {
  let harness: W3PublicServer;

  beforeAll(async () => {
    harness = await startW3PublicServer('i02_surface');
  }, 120_000);

  afterAll(async () => {
    await harness?.close();
  }, 30_000);

  it('reports the exact 99-handler production composition and preserves 501/404 honesty', async () => {
    const healthResponse = await fetch(`${harness.baseUrl}/health`);
    const health = await healthResponse.json() as {
      ok: boolean;
      operations: number;
      implemented: number;
    };
    expect(healthResponse.status).toBe(200);
    // 92 facade + the FIVE execution handlers (A21 execution.liveness joined
    // spawn/prompt/terminate/streams-attach) + `events.poll` + `presence.get`.
    // `presence.get` mounts ONLY when bootstrap() supplies a presence source, so
    // this number is reachable exclusively through the real composition root —
    // a hand-rolled registry that omits the presence store measures 98 and is
    // not measuring production. `implemented` is `registry.size`, the count of
    // MOUNTED handlers: the honest answer to "what is registered on this node",
    // which is not the same claim as "what is behaviourally complete".
    // 116 -> 118 on 2026-08-01: `execution.resume` (the sixth execution
    // handler) and `spaces.counts` both joined the catalog. This pin was
    // already RED on the tree before either was reconciled — a count pin only
    // fails after the fact, which is why the residual check below derives from
    // the live catalog instead.
    // -> 120/118 later the same day: `execution.journal` (which also landed on
    // a red pin) and `identity.profile.update` (which reconciled it).
    // 120/118 -> 126/122 (2026-08-02): the four auth.* rows, all implemented.
    // 126/122 -> 127/124 (2026-08-02): `execution.launch`, mounted.
    // 127/124 -> 128/125 (2026-08-07): `execution.transcript`, mounted.
    // 128/125 -> 129/126 (2026-08-09): `projects.branches.list`, mounted.
    // 129/126 -> 131/128: entities.commands.gate + projects.contention.
    // 118 -> 122 (2026-08-02): the four auth.* operations (Stage 1).
    // 122 -> 125 (2026-08-07): `execution.launch`, `execution.transcript`.
    // 125 -> 126 (2026-08-09): `projects.branches.list`.
    // 126 -> 128 (2026-08-09): entities.commands.gate + projects.contention.
    // 130/128 -> 134/132: the four credentials.* routes, all mounted.
    // 136/134 -> 137/135 (2026-08-09, merge): execution.dispatch, mounted.
    // 141/139 -> 143/141 (2026-08-12): collections.addItem/removeItem, mounted.
    // 143/141 -> 149/147 (2026-08-12, Git UI landing): the six execution.git*
    // rows, all mounted.
    // +3 (W4/132): the three spaces.taskWorkflows routes, all mounted.
    // +3 (141): auth.password.change + auth.invite.signup + auth.claim.reissue,
    // all mounted and all registered.
    // +3 (148): the three spaces.workflows routes, all mounted and all
    // registered. MEASURED off /health.
    // +24 (177): the containers family, all registered, all mounted. The
    // catalog grew by 25 and the router by 24 — the 25th is the WS alias,
    // which adds a discoverable NAME for the existing socket, not a route.
    // MEASURED off /health.
    // +1 (187): `execution.sessions.share`, registered and mounted. MEASURED
    // off /health, not incremented.
    // 2026-09-19 (Changes screen Phase 1): execution.gitStage — one public v1
    // POST, mounted with a real facade handler — moves both counts together:
    // routes 195 -> 196, registered handlers 193 -> 194. MEASURED off a live
    // /health in test/w3/public-harness.test.ts and test/w3/g15-public.test.ts,
    // which both report the new pair; not hand-derived.
    // 196/194 -> 197/195 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): main's execution.sessions.share and this
    // branch's execution.gitStage BOTH land, so this moves twice. Git merged
    // the number line silently — only the comment beside it conflicted. MEASURED on the merged tree from this assertion's own failing run.
    // 2026-09-23 (filesystem skills, #647 + #649): nine skills.* rows, all mounted v1 HTTP. MEASURED.
    expect(health).toMatchObject({ ok: true, /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). */ /* +3 bridges.links.* (B3, 417). */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +3 W5 space password ops: operations +3, implemented +3. MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration): operations +2, implemented +2. MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260), from CI 36231832877 a1. MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251): operations +7, implemented +7. MEASURED. */ /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ operations: 465 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.* (Q7/Q8, 424). MEASURED. */ /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377), rest is main drift. MEASURED on the merge with main e2b3af249. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assertion's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (#1289). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992, task 01a10201). MEASURED: CI 37130316811. */  /* +15 styles (284). */ /* +15 styles (284): all handled. */ /* +3 entities.refs.* (L3, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276). MEASURED: CI 36765138271 test-server. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */, implemented: 464 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.* (Q7/Q8, 424). MEASURED. */ /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* re-measured by the bridges merger on batch 7a: 420 operations, 418 implemented (main 412/410). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377), rest is main drift. MEASURED on the merge with main e2b3af249. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assertion's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (#1289). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */  /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992, task 01a10201). MEASURED: CI 37130316811. */  /* +3 entities.refs.* (L3, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276): it has a handler AND a mounted route, so it lands implemented, never reserved. MEASURED: CI 36765138271 test-server. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */ /* +6 W10b. MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ } /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */); /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ // +10/+10 SC-3 space/node credential ops. MEASURED. // +3/+3 service keys (Jev lane K). MEASURED. // +1/+1 launch.suggest (Jev lane F #655). MEASURED. /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1,+1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    expect(harness.production.server.registry.size).toBe(464 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED on this rebased head. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED from this assertion's own failing run. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assertion's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (#1289). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles (284). MEASURED: CI 37009211546. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */); /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ // +10 SC-3. MEASURED. // +3 service keys (Jev lane K). MEASURED. // +1 launch.suggest (Jev lane F #655). MEASURED. /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* 283 -> 284 (276, chat.setModel): it has a REGISTERED handler, so it moves the handler-count family too, not just the catalog totals. MEASURED from this assertion's own failing run — CI 36769638956 test-server (4/4), "expected 284 to be 283". */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */

    // Residual honesty, derived from the live catalog rather than a literal.
    // This is now ZERO: every registerable v1 HTTP operation is mounted, and the
    // only refusal left in the whole catalog is the one contractually reserved
    // read, `bridge.fetchBlob`. An empty residual is a real milestone, so it is
    // asserted as an exact empty array rather than a length nobody would notice
    // moving.
    const registered = new Set<string>(harness.production.server.registry.implemented());
    const residual = V1_OPERATIONS
      .filter((op) => op.method !== 'WS' && !registered.has(op.name))
      .map((op) => op.name);
    expect(residual).toEqual([]);
    // 114 -> 116: `execution.resume` + `spaces.counts`.
    // 116 -> 118: `execution.journal` + `identity.profile.update`.
    // 122 -> 125 (2026-08-07): `execution.launch`, `execution.transcript`.
    // 125 -> 126 (2026-08-09): `projects.branches.list`.
    // 126 -> 128 (2026-08-09): entities.commands.gate + projects.contention.
    // 128 -> 132: credentials.*.
    // 139 -> 141 (2026-08-12): collections.addItem/removeItem.
    // 141 -> 147 (2026-08-12, Git UI landing): the six execution.git* rows.
    // 169 -> 193 (177): the 24 HTTP container rows. MEASURED.
    // 193 -> 194 (187): execution.sessions.share. MEASURED.
    // 193 -> 194 (2026-09-19): execution.gitStage. It is REGISTERED, not
    // residual, so the whole +1 lands in `registered.size` and the empty
    // residual asserted above stays empty. MEASURED.
    // 194 -> 195 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): registered + residual moves with the mounted count. MEASURED on the merged tree from this assertion's own failing run.
    // 195 -> 204 (2026-09-23): nine skills.* rows. MEASURED.
    expect(registered.size + residual.length).toBe(464 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED on this rebased head. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED from this assertion's own failing run. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assertion's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (#1289). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles (284). MEASURED: CI 37066054541. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ // +10 SC-3. MEASURED. // +3 service keys (Jev lane K). MEASURED. // +1 launch.suggest (Jev lane F #655): registerable v1 HTTP. MEASURED. /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* 283 -> 284 (276, chat.setModel): it has a REGISTERED handler, so it moves the handler-count family too, not just the catalog totals. MEASURED from this assertion's own failing run — CI 36769638956 test-server (4/4), "expected 284 to be 283". */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    expect(residual).not.toContain('search.query');
    expect(residual).not.toContain('bridge.fetchBlob');

    // `search.query` was a reserved read and this same probe was its 501. It
    // is built now, so the probe must reach its handler and be refused there
    // for what it lacks (a `spaceId`) — the transition `entities.move` and
    // `messages.edit` make below.
    const search = await harness.request('GET', '/v2/search?q=rolling');
    expect(search.status).not.toBe(501);
    expect(search.status).toBe(400);
    expect(errorCode(search)).toBe('invalid_input');
    // The one reserved read left still answers the honest 501.
    const bridge = await harness.request(
      'GET',
      '/v2/bridge/blobs/00000000-0000-7000-8000-000000000001',
    );
    expect(bridge.status).toBe(501);
    expect(errorCode(bridge)).toBe('not_implemented');

    // `entities.move` was tranche-v1's proof that an uncomposed operation stays
    // 501. It is composed now, so it must answer with real semantics — an
    // honest `not_found` for an entity that does not exist, never a 501.
    const moved = await harness.request(
      'POST',
      '/v2/entities/00000000-0000-7000-8000-000000000001/move',
      { parentId: null, position: 0, expectedVersion: 1, clientMutationId: 'i02-move' },
    );
    expect(moved.status).not.toBe(501);
    expect(moved.status).toBe(404);
    expect(errorCode(moved)).toBe('not_found');

    // ...and its newly bound input schema now guards it, which only happens
    // after a successful registry lookup.
    const malformed = await harness.request(
      'POST',
      '/v2/entities/00000000-0000-7000-8000-000000000001/move',
      { parentId: null, clientMutationId: 'i02-move-malformed' },
    );
    expect(malformed.status).toBe(400);
    expect(errorCode(malformed)).toBe('invalid_input');

    // `messages.edit` was tranche-v2's proof that an uncomposed G04 operation
    // answered 501 ahead of validation. G04 is composed now, so the SAME body
    // must reach validation and be rejected as invalid input — which only
    // happens after a successful registry lookup.
    const composedEdit = await harness.request(
      'PATCH',
      '/v2/messages/00000000-0000-7000-8000-000000000001',
      { nope: true },
    );
    expect(composedEdit.status).not.toBe(501);
    expect(composedEdit.status).toBe(400);
    expect(errorCode(composedEdit)).toBe('invalid_input');

    // `presence.get` was the last residual v1 HTTP operation and is mounted now
    // (bootstrap() supplies the in-process presence store). It must therefore
    // answer with real semantics rather than a 501 — the same transition
    // `entities.move` made at tranche-v2 and `messages.edit` made above.
    const presence = await harness.request(
      'GET',
      '/v2/entities/00000000-0000-7000-8000-000000000001/presence',
    );
    expect(presence.status).not.toBe(501);

    const unknown = await harness.request('GET', '/v2/not-a-catalog-route');
    expect(unknown.status).toBe(404);
    expect(errorCode(unknown)).toBe('not_found');
  });

  /**
   * W3 proved this empirically at the tranche-v1 gate rather than assuming it,
   * and its gate re-checks it. Binding G02's input schemas must not drag
   * validation ahead of the not-implemented decision for the operations that
   * remain residual: an unbuilt route must not leak that it would have
   * validated. The second half is what makes the first half mean anything —
   * the SAME body must reach validation on a built operation.
   */
  it('refuses the 1 remaining operation before input validation, and validates the composed ones', async () => {
    const registered = new Set<string>(harness.production.server.registry.implemented());
    const refusing = OPERATIONS.filter((op) => op.method !== 'WS' && !registered.has(op.name));
    // 2 -> 1: `search.query` was built and left both lists below.
    expect(refusing).toHaveLength(1);
    expect(refusing.map((op) => op.name).sort())
      .toEqual(['bridge.fetchBlob']);
    // The refusing set is now EXACTLY the reserved set — nothing is unbuilt any
    // more, only contractually withheld. If these two ever stop matching, the
    // node has either implemented a reserved operation or regressed a built one.
    expect(refusing.filter((op) => op.status === 'reserved').map((op) => op.name))
      .toEqual(['bridge.fetchBlob']);
    expect(refusing.every((op) => op.status === 'reserved')).toBe(true);
    // It is a read. No v1 command is unmounted, which is why the
    // refusal-costs-nothing probe below cannot be built from a residual command
    // and uses the reserved read instead.
    expect(refusing.every((op) => op.method === 'GET')).toBe(true);

    for (const op of refusing) {
      const path = op.path.replace(/:([A-Za-z]+)/g, () => PROBE_UUID);
      // fetch refuses to attach a body to GET, so those probe the route alone.
      const response = op.method === 'GET'
        ? await harness.request(op.method, path)
        : await harness.request(op.method, path, INVALID_BODY);
      expect(response.status, op.name).toBe(501);
      expect(errorCode(response), op.name).toBe('not_implemented');
    }

    // Non-vacuity: the identical body is genuinely capable of failing
    // validation, and does so on five freshly composed G02 operations. The
    // `delete`/`restore` pair is here on purpose — it is the runtime proof that
    // both really are schema-bound now, rather than merely absent from the
    // source-level `UNBOUND_COMMAND_OPERATIONS` list.
    for (const [method, path] of [
      ['POST', `/v2/entities/${PROBE_UUID}/move`],
      ['PUT', `/v2/entities/${PROBE_UUID}/reaction`],
      ['DELETE', `/v2/entities/${PROBE_UUID}`],
      ['POST', `/v2/entities/${PROBE_UUID}/restore`],
      ['POST', '/v2/tracking/refresh'],
    ] as const) {
      const response = await harness.request(method, path, INVALID_BODY);
      expect(response.status, path).toBe(400);
      expect(errorCode(response), path).toBe('invalid_input');
    }
  });

  /**
   * A refusal must cost nothing. No mutation ID may be reserved and no row
   * partially written before an operation decides it cannot proceed — otherwise
   * a client that retried a refused command with the same ID would replay a
   * result that never happened.
   */
  it('reserves no mutation ID and writes no row when a command is refused or fails', async () => {
    const totals = async (): Promise<Record<string, string>> => {
      const [row] = await harness.rows<Record<string, string>>(
        `select (select count(*) from public.command_ledger)::text ledger,
                (select count(*) from public.entities)::text entities,
                (select count(*) from public.edges)::text edges`,
      );
      return row!;
    };

    const before = await totals();

    // Refused: tranche-v3 leaves no residual v1 COMMAND, so the refusal is
    // probed on the one reserved read, `bridge.fetchBlob`, which answers 501
    // until a contract amendment un-reserves it. The mutation ID travels as a
    // query parameter because there is no longer any refusing operation that
    // accepts a body at all.
    const refused = await harness.request(
      'GET',
      `/v2/bridge/blobs/${PROBE_UUID}?clientMutationId=${REFUSED_MUTATION_ID}`,
    );
    expect(refused.status).toBe(501);
    expect(errorCode(refused)).toBe('not_implemented');

    // The same G04 handoff command that tranche-v2 probed as refused is now
    // composed. It must reach its handler and fail there — not 501 — and it
    // must still leave the ledger untouched, which is the invariant this test
    // actually protects.
    const composedHandoff = await harness.request(
      'POST',
      `/v2/work-sessions/${PROBE_UUID}/handoffs`,
      { clientMutationId: REFUSED_MUTATION_ID, sourceEntityId: PROBE_UUID },
    );
    expect(composedHandoff.status).not.toBe(501);

    // Failed: a composed G02 command that reaches its handler and aborts.
    const failed = await harness.request(
      'POST',
      `/v2/entities/${PROBE_UUID}/move`,
      { parentId: null, position: 0, expectedVersion: 1, clientMutationId: FAILED_MUTATION_ID },
    );
    expect(failed.status).toBe(404);
    expect(errorCode(failed)).toBe('not_found');

    const ledger = await harness.rows(
      `select client_mutation_id from public.command_ledger where client_mutation_id = any($1)`,
      [[REFUSED_MUTATION_ID, FAILED_MUTATION_ID]],
    );
    expect(ledger).toEqual([]);
    expect(await totals()).toEqual(before);
  });
});
