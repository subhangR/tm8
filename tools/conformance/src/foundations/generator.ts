import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  CoreEntityKindSchema,
  MOUNTED_OPERATIONS,
  OPERATIONS,
  RESERVED_OPERATIONS,
  V1_OPERATIONS,
  isOperationName,
  type OperationBinding,
  type OperationName,
} from '@tm8/contract';
import { CONFORMANCE_CASES, type ConformanceCase } from './conformance-cases.js';
import {
  CORE_KIND_DISPOSITIONS,
  CUSTOM_KIND_DISPOSITION,
  UI_TEMPLATE_SENTINEL,
  assertKindDispositionTotality,
} from './kind-dispositions.js';
import {
  readW1MigrationInventory,
  type W1MigrationObjectInventory,
} from './migration-inventory.js';
import {
  ADDITIVE_SCHEMA_DISPOSITIONS,
  POST_DOSSIER_SCHEMA_DISPOSITIONS,
  FROZEN_SCHEMA_DISPOSITIONS,
  resolveSchema,
  schemaDispositionFor,
} from './schema-dispositions.js';
import {
  readRouterSourceInventory,
  repositoryRoot,
} from './source-inventory.js';
import { readHistoricalW1RegistrySnapshot } from './w1-registry-snapshot.js';

export const ADDITIVE_OPERATION_NAMES = [
  'spaces.menu.get',
  'spaces.menu.update',
  'spaces.defaultChannel.set',
  'projects.associations.correct',
  'handoffs.send',
  'handoffs.list',
  'handoffs.withdraw',
  'messages.attachments.add',
  'messages.attachments.remove',
  'messages.delivery.get',
  'entities.feed',
  'entities.context',
  'interactionProfiles.propose',
  'interactionProfiles.updateDraft',
  'interactionProfiles.validate',
  'interactionProfiles.preview',
  'interactionProfiles.activate',
  'interactionProfiles.retire',
  'teamMembers.interactionProfile.setDefault',
  'spaces.interactionProfile.setDefault',
  'execution.liveness',
] as const satisfies readonly OperationName[];

/** Catalog rows added after the A01-A21 dossier closed. */
export const POST_DOSSIER_OPERATION_NAMES = [
  'execution.dispatch',
  'chat.start',
] as const satisfies readonly OperationName[];

export const FROZEN_SCHEMA_OPERATION_NAMES = [
  'attentionRequests.list',
  'attentionRequests.create',
  'attentionRequests.update',
  'attentionRequests.resolveEntity',
  'messages.post',
  'messages.edit',
  'messages.delete',
  'entities.create',
  'entities.connections',
  'files.uploadComplete',
  'execution.spawn',
  'execution.prompt',
  'entities.commands.linkPr',
  'entities.commands.linkCommit',
  'inbox.list',
  'inbox.markRead',
  'actions.list',
  'events.subscribe',
] as const satisfies readonly OperationName[];

type HttpMethod = Exclude<OperationBinding['method'], 'WS'>;
type HelpExposure = 'public' | 'composite' | 'internal' | 'reserved';

export interface OperationHelpFoundation {
  readonly operation: OperationName;
  readonly noun: string;
  readonly exposure: HelpExposure;
  readonly helpRef: string;
  readonly intentTags: readonly string[];
  readonly inputSchemaRef: string | null;
  readonly resultSchemaRef: string | null;
  readonly invocationSyntax: null;
  readonly actionDiscoverable: boolean;
  readonly reason: string | null;
  readonly publicComposite: OperationName | null;
}

export interface W1ConformanceManifest {
  readonly schemaVersion: 'tm8.conformance.w1.v1';
  readonly catalogDigest: string;
  readonly catalog: {
    readonly total: number;
    readonly v1: number;
    readonly reserved: number;
    readonly http: number;
    readonly ws: number;
    readonly registerableV1Http: number;
    readonly methods: Record<OperationBinding['method'], number>;
    readonly kinds: Record<OperationBinding['kind'], number>;
    readonly uniqueNames: number;
    readonly uniqueBindings: number;
  };
  readonly reservedOperations: readonly OperationName[];
  readonly additiveOperations: readonly (OperationBinding & { semanticStatus: 'unimplemented' | 'registered' })[];
  readonly routes: {
    readonly http: readonly {
      operation: OperationName;
      method: HttpMethod;
      path: string;
      status: 'registered' | 'reserved';
      source: 'server-router';
    }[];
    readonly ws: readonly {
      operation: OperationName;
      method: 'WS';
      path: string;
      status: 'skeleton';
      durabilityClaim: false;
    }[];
  };
  readonly serverRegistries: {
    readonly handlers: {
      readonly total: number;
      readonly facade: number;
      readonly execution: number;
      readonly events: number;
      readonly operations: readonly OperationName[];
    };
    readonly inputSchemas: {
      readonly bound: readonly { operation: OperationName; schema: string }[];
      readonly unboundCommands: readonly OperationName[];
    };
    readonly unimplementedV1Http: number;
  };
  readonly schemas: {
    readonly additive: typeof ADDITIVE_SCHEMA_DISPOSITIONS;
    readonly frozenAmendments: typeof FROZEN_SCHEMA_DISPOSITIONS;
  };
  readonly help: {
    readonly operations: readonly OperationHelpFoundation[];
    readonly rejectedLegacyAliases: readonly ['whoami', 'report', 'progress', 'session prompt'];
    readonly cliGrammarStatus: 'metadata-only-w1';
  };
  readonly kinds: {
    readonly core: typeof CORE_KIND_DISPOSITIONS;
    readonly custom: typeof CUSTOM_KIND_DISPOSITION;
    readonly negativeSentinel: typeof UI_TEMPLATE_SENTINEL;
  };
  readonly migration: {
    readonly status: 'finalized';
    readonly source: 'db/migrations/015_w1_foundations.sql';
    readonly finalized: true;
    readonly sha256: string;
    readonly objects: W1MigrationObjectInventory;
  };
  readonly conformanceCases: Readonly<Record<string, ConformanceCase>>;
}

const generatedDirectory = join(repositoryRoot, 'tools/conformance/generated');
export const generatedManifestPath = join(generatedDirectory, 'w1-conformance-manifest.json');

function countBy<T extends string>(values: readonly T[], expected: readonly T[]): Record<T, number> {
  const counts = Object.fromEntries(expected.map((value) => [value, 0])) as Record<T, number>;
  for (const value of values) {
    if (!(value in counts)) throw new Error(`unknown generated accounting value: ${value}`);
    counts[value] += 1;
  }
  return counts;
}

function assertEqual<T>(actual: T, expected: T, label: string): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label} drift: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function nounForOperation(operation: OperationName): string {
  const family = operation.split('.')[0];
  switch (family) {
    case 'tools': return 'tool';
    case 'loops': return 'loop';
    case 'labels': return 'label';
    case 'crafts': return 'craft';
    case 'identity': return 'identity';
    case 'auth': return 'auth';
    case 'serverConnections': return 'server';
    case 'spaces': return 'space';
    case 'entities': return 'entity';
    case 'attentionRequests': return 'attention';
    // Attention v2 S6 (`cmd: null`, the worktree conflict rail): `attention`, as NOUN_BY_FAMILY says.
    case 'attentionSignals': return 'attention';
    case 'tracking': return 'tracking';
    case 'edges': return 'edge';
    case 'edgeTypes': return 'edge-type';
    case 'messages': return 'message';
    case 'collections': return 'collection';
    case 'graph': return 'graph';
    case 'placements': return 'placement';
    case 'commands': return 'undo';
    case 'search': return 'search';
    case 'projects': return 'project';
    case 'github': return 'project';
    case 'telemetry': return 'telemetry';
    case 'talk': return 'talk';
    case 'files': return 'file';
    case 'bridge': return 'bridge';
    case 'bridges': return 'bridge';
    case 'inbox': return 'inbox';
    case 'readMarks': return 'read-mark';
    case 'savedViews': return 'saved-view';
    case 'actions': return 'action';
    case 'events': return 'event';
    case 'presence': return 'presence';
    case 'workspace': return 'workspace';
    case 'execution': return 'session';
    case 'entityKinds': return 'kind';
    case 'handoffs': return 'handoff';
    case 'interactionProfiles': return 'interaction-profile';
    case 'teamMembers': return 'teammate';
    case 'mcp': return 'mcp';
    case 'skills': return 'skill';
    case 'voice': return 'voice';
    case 'artifacts': return 'artifact';
    case 'forms': return 'form';
    // A noun is required even though all four `credentials.*` rows are
    // deliberately `cmd: null` — the manifest groups by noun regardless of
    // whether the noun has any invocable command today, and that is the right
    // shape: the operations are discoverable rather than hidden.
    case 'credentials': return 'credential';
    // `node.credentials.*` (SC-3) groups with the credential rows it bounds;
    // NOUN_BY_FAMILY in the CLI projection says the same.
    case 'node': return 'credential';
    // `chat`, not `chat-thread`: 176 made a chat an entity kind whose slug
    // is `chat`, and the CLI projection's NOUN_BY_FAMILY moved with it. The
    // two maps must agree or the cross-check in
    // `packages/cli/test/discovery-operations.test.ts` reds.
    case 'chat': return 'chat';
    // `launch.suggest` (Jev, UI-only, `cmd: null`) groups under the session
    // noun it advises; NOUN_BY_FAMILY in the CLI projection says the same.
    case 'launch': return 'session';
    // `accounts.disable` (G6, 232): its own noun, `account` — the CLI spells
    // the command `tm8 node account disable`. NOUN_BY_FAMILY says the same.
    case 'accounts': return 'account';
    // `spaceLinks.*` (W6, 250/251, `cmd: null`): `space-link`, as NOUN_BY_FAMILY says.
    case 'spaceLinks': return 'space-link';
    // `servers.*` (W8, 261): `server`, as NOUN_BY_FAMILY says.
    case 'servers': return 'server';
    // `styles.*` (284, styles spec v8 §5): `style`, as NOUN_BY_FAMILY says.
    // `identity.stylePrefs.*` and `spaces.styleDefault.*` stay with their family.
    case 'styles': return 'style';

    // 177: the CLI noun is `container` (`NOUN_BY_FAMILY.containers`), singular
    // like every other row here.
    case 'containers': return 'container';
    // W11: `gate.folders.*` (the node's folders, gate admins only) group under
    // the project noun whose CLI verbs drive them; NOUN_BY_FAMILY says the same.
    case 'gate': return 'project';
    // `meta.get` (TM8 Mobile S2): the CLI spells it `tm8 node meta`, so the noun
    // is `node`. NOUN_BY_FAMILY says the same.
    case 'meta': return 'node';
    default: throw new Error(`operation ${operation} has no noun/help disposition`);
  }
}

function intentTags(operation: OperationName): string[] {
  const words = operation
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[.\s]+/)
    .map((word) => word.toLowerCase());
  return [...new Set(words)];
}

function helpExposure(operation: OperationBinding): HelpExposure {
  switch (operation.status) {
    case 'reserved': return 'reserved';
    case 'v1':
      if (operation.name === 'execution.prompt') return 'internal';
      if (operation.name === 'messages.post') return 'composite';
      return 'public';
    default: throw new Error(`operation ${operation.name} has unknown status ${String(operation.status)}`);
  }
}

function helpForOperation(
  operation: OperationBinding,
  actualInputSchemas: ReadonlyMap<OperationName, string>,
): OperationHelpFoundation {
  const name = operation.name as OperationName;
  const exposure = helpExposure(operation);
  const schemaDisposition = schemaDispositionFor(name);
  // `search.query` pointed at `actions.list` here while it was reserved. It is
  // v1 and public now, so it redirects nowhere.
  const publicComposite = name === 'execution.prompt' ? 'messages.post' : null;
  return {
    operation: name,
    noun: nounForOperation(name),
    exposure,
    helpRef: `tm8://help/operation/${name}`,
    intentTags: intentTags(name),
    inputSchemaRef: schemaDisposition?.requestSchema
      ?? actualInputSchemas.get(name)
      ?? null,
    resultSchemaRef: schemaDisposition?.resultSchema ?? null,
    invocationSyntax: null,
    actionDiscoverable: exposure === 'public' || exposure === 'composite',
    reason: name === 'execution.prompt'
      ? 'use_message_send'
      : exposure === 'reserved'
        ? 'not_implemented'
        : null,
    publicComposite,
  };
}

function verifySchemaReachability(): void {
  assertEqual(Object.keys(ADDITIVE_SCHEMA_DISPOSITIONS), [...ADDITIVE_OPERATION_NAMES], 'A01-A21 schema order');
  assertEqual(
    Object.keys(POST_DOSSIER_SCHEMA_DISPOSITIONS),
    [...POST_DOSSIER_OPERATION_NAMES],
    'post-dossier schema order',
  );
  assertEqual(Object.keys(FROZEN_SCHEMA_DISPOSITIONS), [...FROZEN_SCHEMA_OPERATION_NAMES], 'frozen-row schema order');
  for (const disposition of [
    ...Object.values(ADDITIVE_SCHEMA_DISPOSITIONS),
    ...Object.values(FROZEN_SCHEMA_DISPOSITIONS),
  ]) {
    if (disposition.requestSchema !== null) resolveSchema(disposition.requestSchema);
    resolveSchema(disposition.resultSchema);
  }
}

export async function buildW1ConformanceManifest(): Promise<W1ConformanceManifest> {
  const [router, migration] = await Promise.all([
    readRouterSourceInventory(),
    readW1MigrationInventory(),
  ]);
  const { handlers, inputSchemas } = readHistoricalW1RegistrySnapshot();

  const names = OPERATIONS.map(({ name }) => name);
  const bindings = MOUNTED_OPERATIONS.map(({ method, path }) => `${method} ${path}`);
  const methods = countBy(
    OPERATIONS.map(({ method }) => method),
    ['GET', 'POST', 'PATCH', 'DELETE', 'PUT', 'WS'],
  );
  const kinds = countBy(
    OPERATIONS.map(({ kind }) => kind),
    ['read', 'command', 'stream'],
  );
  // W1 amendments A01-A21 are no longer the catalog tail once feature ops
  // (artifacts, …) append after them, so extract them by name in catalog order
  // rather than by trailing slice.
  const additiveNames = new Set<string>(ADDITIVE_OPERATION_NAMES);
  const additive = OPERATIONS.filter(({ name }) => additiveNames.has(name));

  // A21 (execution.liveness) is the +1 on the catalog, GET, read, router and
  // execution-handler axes — the first IMPLEMENTED additive operation.
  // 127 -> 128 (2026-08-07): `execution.transcript`, one GET read.
  // 128 -> 129 (2026-08-09): `projects.branches.list`, one GET read.
  // 129 -> 131: projects.contention (GET/read) + entities.commands.gate (POST/command).
  // 131 -> 135: credentials.* (1 GET/read, 1 DELETE/command, 2 POST/command).
  // 135 -> 137: projects.files.list (GET/read) + projects.files.attach (POST/command).
  // 137 -> 138 (2026-08-09): `execution.dispatch`, one POST command.
  // 138 -> 142 (2026-08-10, files consolidation): projects.files.read (GET/read)
  // + projects.folderUploads.init/complete/abort (3 POST commands).
  // 142 -> 144 (2026-08-12): collections.addItem (POST command) +
  // collections.removeItem (DELETE command) — collection membership writes.
  // 144 -> 150 (2026-08-12, Git UI landing): execution.gitStatus + gitDiff
  // (GET reads) and gitCheckpoint/gitRollback/gitCommit/gitMerge (POST
  // commands) — the session git rail behind the facade.
  // 150 -> 152 (2026-08-12, Git UI landing): projects.file.history + projects.file.blame (GET reads) — FileInspector's two survey reads.
  // 152 -> 155 (2026-08-12, Git UI landing): execution.gitCherryPick/gitBranch/gitStash (POST commands) — Tier 2 completion on the session rail.
  // 155 -> 156 (2026-08-13, merge): execution.terminal.start joins from main (#161).
  // 157 -> 158 (2026-08-13, forge write): tracking.pr.merge (POST command) —
  // the one guarded write door to the forge.
  // 158 -> 163: unledgered upstream bumps (measured on origin/main 9b938647).
  // 163 -> 166 (2026-08-16, W4/132): spaces.taskWorkflows.list (GET read) +
  // .upsert (POST command) + .delete (DELETE command).
  // 166 -> 169 (141): auth.password.change (POST command) + auth.invite.signup
  // (POST command) + auth.claim.reissue (POST command) — the three
  // account-lifecycle ops of FIRST-RUN-CLAIM-DESIGN.md §10.
  // 169 -> 172 (148, phase 2): spaces.workflows.list (GET read) + .upsert
  // (POST command) + .delete (DELETE command). MEASURED off the catalog, not
  // incremented.
  // 172 -> 197 (2026-09-03, TM8-CONTAINERS-DESIGN §4.1): the 25 `containers.*`
  // rows. MEASURED, never carried.
  // 197 -> 198 (187, session sharing): execution.sessions.share — one POST
  // command on the work-session entity. MEASURED.
  // 197 -> 198 (2026-09-19, Changes surface phase 1): execution.gitStage, one
  // POST command — stage|unstage on a session worktree's index. MEASURED.
  // 198 -> 199 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): main's execution.sessions.share and this branch's
  // execution.gitStage BOTH land. Each branch wrote 198 for its own row, so the
  // merge kept 198 silently and only the comments conflicted. MEASURED on the
  // merged tree from this generator's own drift report.
  // 208 -> 209 (2026-09-23, Jev lane F): launch.suggest, one POST command. MEASURED.
  // 209 -> 212 (2026-09-23, Jev lane K): credentials.serviceKeys.{status,put,delete}. MEASURED.
  // 212 -> 222 (2026-09-23, SC-3): credentials.space.{list,create,rekey,setDefault,rename,delete,policy.get,policy.set}
  // and node.credentials.{status,policy.set}. MEASURED.
  // 222 -> 223 (change feed step 3): events.changes, one GET read. MEASURED.
  // 223 -> 224 (bug 01a0d2f1): entities.commands.tick, one POST command. MEASURED.
  // 224 -> 225 (task 01a0d350): spaces.configs, one GET read. MEASURED.
  // 225 -> 238 (Forms W1): the thirteen forms.* rows (§6's twelve + responses.discard). MEASURED.
  // 238 -> 240 (headers I4): entities.header.set (PUT) and entities.header.clear (DELETE). MEASURED.
  // 238 -> 240 (Forms W3): forms.responses.redeliver and forms.pendingForSessions. MEASURED.
  // 240 -> 242: headers I4 and Forms W3 each added two, on the merged tree. MEASURED.
  // +6 credentials.space.* (W10b). MEASURED.
  // 253 -> 254 (status strip): node.metrics.get, one GET read. MEASURED.
  // 256 -> 255 (Attention v2 S7a): containers.attention deleted. MEASURED.
  assertEqual(names.length, 467 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list (repo picker). MEASURED. */ /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.begin|list|revoke (Bridges B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +1 execution.bootState (GET read, 420). MEASURED. */  /* +12 bridges.* (Bridges B0a, 395). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (§9.3, 377). MEASURED on the merge with main e2b3af249. */ /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED from the catalog on this rebased head. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (chat turn management). */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* -5 request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 chat.setCredentials. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles.*, identity.stylePrefs.*, spaces.styleDefault.* (284, styles spec v8). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.list|audit|revoke|restore (278, D2). MEASURED. */ /* +1 chat.setModel (276, chat model switch). MEASURED. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */, 'catalog total'); /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ // +1 credentials.space.addMine (W10d). MEASURED. // +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. // +2 spaces.chatDefaults.get/set (entity chat G). // +1 launch.defaults (I9b). MEASURED. // +2 auth.sessions.list/revoke (W4). MEASURED. /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
  // 157 -> 159 (114): spaces.members.updateRole (PATCH command) and
  // auth.invite.resolve (POST read — the code rides in the body, never a URL).
  // 161 -> 164 (W4/132): the three taskWorkflows rows are v1.
  // 164 -> 167 (141): the three account-lifecycle ops are v1.
  // 167 -> 170 (148): the three workflows rows are v1.
  // 170 -> 195 (177): all 25 container rows are v1. MEASURED.
  // 195 -> 196 (187): execution.sessions.share ships as v1.
  // 195 -> 196: execution.gitStage is v1. MEASURED.
  // 196 -> 197 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): both new rows ship v1. MEASURED.
  // 206 -> 207 (Jev lane F): launch.suggest ships v1. MEASURED.
  // 207 -> 210 (Jev lane K): the three service-key rows ship v1. MEASURED.
  // 210 -> 220 (SC-3): the ten space/node credential rows ship v1. MEASURED.
  // 220 -> 221 (change feed step 3): events.changes ships v1. MEASURED.
  // 221 -> 222 (bug 01a0d2f1): entities.commands.tick ships v1. MEASURED.
  // 222 -> 223 (task 01a0d350): spaces.configs ships v1. MEASURED.
  // 223 -> 236 (Forms W1): all thirteen forms.* rows ship v1. MEASURED.
  // 236 -> 238 (headers I4): entities.header.set (PUT) and entities.header.clear (DELETE). MEASURED.
  // 236 -> 238 (Forms W3): both new forms.* rows ship v1. MEASURED.
  // 238 -> 240: headers I4 and Forms W3 each added two v1 rows, on the merged tree. MEASURED.
  // +6 credentials.space.* (W10b). MEASURED.
  // 251 -> 252 (status strip): node.metrics.get ships v1. MEASURED.
  // 254 -> 253 (Attention v2 S7a): containers.attention deleted. MEASURED.
  assertEqual(V1_OPERATIONS.length, 466 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list (repo picker). MEASURED. */ /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +1 execution.bootState (GET read, 420). MEASURED. */  /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (§9.3, 377). MEASURED on the merge with main e2b3af249. */ /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED from the catalog on this rebased head. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 chat.setCredentials. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff. MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles.* / identity.stylePrefs.* / spaces.styleDefault.* (284). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.list|audit|revoke|restore (278, D2). MEASURED. */ /* +1 chat.setModel (276, chat model switch). MEASURED. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */, 'v1 total'); /* +3 W5 space password ops. MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ // +1 credentials.space.addMine (W10d). MEASURED. // +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. // +2 spaces.chatDefaults.get/set (entity chat G). // +1 launch.defaults (I9b). MEASURED. // +2 auth.sessions.list/revoke (W4). MEASURED. /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
  // `search.query` left this list when it was built; one reserved row is left.
  assertEqual(RESERVED_OPERATIONS.map(({ name }) => name), ['bridge.fetchBlob'], 'reserved operations');
  assertEqual(additive.map(({ name }) => name), [...ADDITIVE_OPERATION_NAMES], 'A01-A21 order');
  assertEqual(new Set(names).size, names.length, 'unique operation names');
  // Over the MOUNTED rows, not every row. An alias re-declares an existing
  // binding on purpose (`containers.stream` is `events.subscribe`'s socket);
  // the invariant that matters is that nothing MOUNTS one binding twice.
  assertEqual(new Set(bindings).size, bindings.length, 'unique mounted method/path bindings');
  // The teeth: an alias must name a real operation and share its binding
  // exactly, so a copy-paste duplicate cannot opt out of the check above.
  for (const alias of OPERATIONS.filter((op) => 'aliasOf' in op)) {
    const target = OPERATIONS.find(
      (op) => op.name === (alias as { aliasOf: string }).aliasOf,
    );
    assertEqual(Boolean(target), true, `alias ${alias.name} names a real operation`);
    assertEqual(
      `${alias.method} ${alias.path}`,
      `${target?.method} ${target?.path}`,
      `alias ${alias.name} shares its target's binding`,
    );
  }
  // W4/132: GET 59->60, POST 75->76, DELETE 10->11; read 63->64, command 99->101.
  // 141: POST 76->79 — the three account-lifecycle ops are all POST commands.
  // 148: GET 60->61, POST 79->80, DELETE 11->12.
  // 177: GET 61->65, POST 80->98, PATCH 11->12, PUT 7->8, WS 1->2. MEASURED.
  // WS is 2 ROWS and still 1 MOUNT — see `router.ws` below.
  // 187: POST 98->99.
  // POST 98 -> 99 (2026-09-19): execution.gitStage. MEASURED.
  // POST 99 -> 100 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): sharing AND gitStage are both POST
  // commands, so this moves twice from 98. MEASURED.
  // POST 104 -> 105 (Jev lane F): launch.suggest. MEASURED.
  // GET 69 -> 70, DELETE 12 -> 13, PUT 8 -> 9 (Jev lane K): the service-key status/delete/put. MEASURED.
  // GET 70 -> 73, POST 105 -> 107, PATCH 13 -> 14, DELETE 13 -> 14, PUT 9 -> 12 (SC-3): the ten space/node
  // credential rows. MEASURED.
  // GET 73 -> 74 (change feed step 3): events.changes. MEASURED.
  // POST 107 -> 108 (bug 01a0d2f1): entities.commands.tick. MEASURED.
  // GET 74 -> 75 (task 01a0d350): spaces.configs. MEASURED.
  // GET 75 -> 78, POST 108 -> 113, PATCH 14 -> 16, DELETE 14 -> 16, PUT 12 -> 13 (Forms W1). MEASURED.
  // PUT 13 -> 14, DELETE 16 -> 17 (headers I4): entities.header.set (PUT) and entities.header.clear (DELETE). MEASURED.
  assertEqual(methods, { GET: 169 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +2 bridges.postApprovals.get|policy.get (494). MEASURED. */ /* +4 talk.pairs|map|list|thread (492). MEASURED. */ /* +1 node.comeBack.get (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* GET +2 mcp.registry.search|resolve. MEASURED. */ /* GET +1 github.repos.list. MEASURED. */ /* GET +1, POST +2 bridges.asks.* (L4, 448). MEASURED. */ /* GET +1, POST +1 bridges.conversations.list|connections.remove (B1b-7, 423). MEASURED. */ /* GET +1, POST +3 bridges.connections.* (B1b-5, 421). MEASURED. */ /* GET +1, PATCH +1 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +1 bridges.links.list (B3, 417). MEASURED. */ /* +2 bridges.links.begin|revoke (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* GET +1, POST +2, PATCH +1 labels.* (417). MEASURED. */ /* +1 execution.bootState (GET read, 420). MEASURED. */  /* GET +4, POST +8, PATCH +1 loops.* (loops PR1). MEASURED. */ /* +2 GET chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED on this rebased head. */ /* +1 GET mcp.tokens.list, +2 POST mcp.tokens.create|revoke (external MCP tokens, §5.5/D9, 357). MEASURED from this assert's own failing run. */ /* +1 GET mcp.catalog.list, +2 POST mcp.servers.request|chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assert's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* GET +2, POST +1 workspace.crafts.* (Craft L3). MEASURED. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +1 workspace.get (Spec D). MEASURED. */ /* +2 workspace.instances.list|inspect (Spec C bridge). MEASURED. */ /* +1 credentials.space.shares (992) */ /* GET +6, POST +5, PATCH +1, DELETE +1, PUT +2 styles (284). MEASURED. */ /* +1 entities.refs.list (L3, 279). MEASURED. */ /* +3 node.pathGrants.list, node.accounts.list, identity.pathGrants.list (282). MEASURED. */ /* +2 spaceLinks.inbound.list|audit (278). MEASURED. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */, /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* GET +2, POST +4 servers.* (W8, 261). MEASURED. */ /* GET +1, POST +5, PATCH +1 spaceLinks.* (W6). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ POST: 224 /* +3 bridges.postApprovals.open|consume|policy.set (494). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 POST bridges.handover.* (Q7/Q8, 424). MEASURED from OPERATIONS. */ /* +1 mcp.credentials.revokeAll (§9.3, 377). MEASURED on the merge with main e2b3af249. */ /* +1 chat.interrupt. */ /* +1 clone (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +1 chat.setCredentials. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +3 workspace.create|reorder|switch (MW W2.1). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +1 workspace.drafts.patch (Spec D). */ /* +1 workspace.command (Spec C). */ /* +1 spaceLinks.inbound.grant (W9c) */ /* +1 credentials.space.share (992) */ /* +1 entities.refs.add (L3, 279). MEASURED. */ /* +2 node.pathGrants.create|revoke (282). MEASURED. */ /* +2 spaceLinks.inbound.revoke|restore (278). MEASURED. */ /* +1 chat.setModel (276, chat model switch). MEASURED. */, /* +2 spaces.members.spacePassword.reset|lock (W5). MEASURED. */ PATCH: 25 /* +1 workspace.update (MW W2.1). MEASURED. */, DELETE: 23 /* +1 workspace.delete (MW W2.1). MEASURED. */ /* +1 credentials.space.unshare (992) */ /* +1 entities.refs.remove (L3, 279). MEASURED. */, PUT: 24 /* +1 talk.recording.set (489). MEASURED. */ /* +1 node.comeBack.set (480). MEASURED. */,/* +1 spaces.spacePassword.setRequired (W5). MEASURED. */ WS: 2 }, 'method accounting'); // W10d: POST +1 credentials.space.addMine. MEASURED. // W11: GET +2, POST +2 (projects.link stays, decision 29). // W10b: GET +1 usage, POST +2 claim/myDefault.set, DELETE +1 myDefault.clear, PUT +2 setVisibility/spaceDefaultConsent. MEASURED. // POST +3 G6 leave/remove/disable. // GET +1, PUT +1 spaces.chatDefaults.get/set. // GET +1 auth.sessions.list, POST +1 auth.sessions.revoke (W4). MEASURED. /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
  // GET 78 -> 79, POST 113 -> 114 (Forms W3): pendingForSessions, responses.redeliver. MEASURED.
  // 141: command 101->104 — the three account-lifecycle ops are all commands.
  // 148: read 64->65, command 104->106.
  // 177: read 65->69, command 106->126, stream 1->2. MEASURED.
  // 187: command 126->127.
  // command 127 -> 128 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): both new rows are commands. MEASURED.
  // command 133 -> 134 (Jev lane F): launch.suggest. MEASURED.
  // read 73 -> 74, command 134 -> 136 (Jev lane K): service-key status is a read, put/delete commands. MEASURED.
  // read 74 -> 77, command 136 -> 143 (SC-3): list, policy.get and node status read; seven commands. MEASURED.
  // read 77 -> 78 (change feed step 3): events.changes. MEASURED.
  // command 143 -> 144 (bug 01a0d2f1): entities.commands.tick. MEASURED.
  // read 78 -> 79 (task 01a0d350): spaces.configs. MEASURED.
  // read 79 -> 82, command 144 -> 154 (Forms W1): three reads, ten commands. MEASURED.
  // command 154 -> 156 (headers I4): entities.header.set (PUT) and entities.header.clear (DELETE). MEASURED.
  assertEqual(kinds, { read: 176 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +2 bridges.postApprovals.get|policy.get (494). MEASURED. */ /* +4 talk.pairs|map|list|thread (492). MEASURED. */ /* +1 node.comeBack.get (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 read mcp.registry.search|resolve. MEASURED. */ /* +1 read github.repos.list. MEASURED. */ /* +1 read, +2 command bridges.asks.* (L4, 448). MEASURED. */ /* +1 read, +1 command bridges.conversations.list|connections.remove (B1b-7, 423). MEASURED. */ /* +1 read, +3 command bridges.connections.* (B1b-5, 421). MEASURED. */ /* +1 read, +1 command bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +1 bridges.links.list (B3, 417). MEASURED. */ /* +2 bridges.links.begin|revoke (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* read +1, command +3 labels.* (417). MEASURED. */ /* +1 execution.bootState (GET read, 420). MEASURED. */  /* read +5, command +8 loops.* (loops PR1). MEASURED. */ /* +2 read chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED on this rebased head. */ /* +1 read mcp.tokens.list, +2 command mcp.tokens.create|revoke (external MCP tokens, §5.5/D9, 357). MEASURED. */ /* +1 read mcp.catalog.list, +2 command mcp.servers.request|chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assert's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* read +2, command +1 workspace.crafts.* (Craft L3). MEASURED. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +1 workspace.get (Spec D). MEASURED. */ /* +2 workspace.instances.list|inspect (Spec C bridge). MEASURED. */ /* +1 credentials.space.shares (992) */ /* read +7, command +8 styles (284). MEASURED. */ /* +1 entities.refs.list (L3, 279). MEASURED. */ /* +3 path-grant reads (282). MEASURED. */ /* +2 spaceLinks.inbound.list|audit (278). MEASURED. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */, /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* read +2, command +4 servers.* (W8, 261). MEASURED. */ /* read +1, command +6 spaceLinks.* (W6). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ command: 289 /* +3 bridges.postApprovals.open|consume|policy.set (494). MEASURED. */ /* +1 talk.recording.set (489). MEASURED. */ /* +1 node.comeBack.set (480). MEASURED. */ /*+1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 command bridges.handover.* (Q7/Q8, 424). MEASURED from OPERATIONS. */ /* +1 mcp.credentials.revokeAll (§9.3, 377). MEASURED on the merge with main e2b3af249. */ /* +1 chat.interrupt. */ /* +1 clone (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +1 chat.setCredentials. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +1 workspace.drafts.patch (Spec D). */ /* +1 workspace.command (Spec C). */ /* +1 spaceLinks.inbound.grant (W9c) */ /* +2 credentials.space.share|unshare (992) */ /* +2 entities.refs.add|remove (L3, 279). MEASURED. */ /* +2 path-grant commands (282). MEASURED. */ /* +2 spaceLinks.inbound.revoke|restore (278). MEASURED. */ /* +1 chat.setModel (276, chat model switch). MEASURED. */, /* +3 W5 space password ops. MEASURED. */ stream: 2 }, 'kind accounting'); // W10d: +1 command (addMine). MEASURED. // W11: read +2, command +2 (projects.link stays, decision 29). // W10b: +1 read (usage), +5 commands. MEASURED. // command +3 G6 leave/remove/disable. // read +1, command +1 spaces.chatDefaults.get/set. // read +1 auth.sessions.list, command +1 auth.sessions.revoke (W4). MEASURED. /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
  // read 82 -> 83, command 154 -> 155 (Forms W3): pendingForSessions is a read, redeliver a command. MEASURED.
  // W4/132: 162 -> 165, the three taskWorkflows routes.
  // 141: 165 -> 168, the three account-lifecycle routes.
  // 148: 168 -> 171, the three workflows routes.
  // 171 -> 195 (177): 24 of the 25 container rows are HTTP; the 25th is the
  // WS alias, which mounts nothing. MEASURED.
  // 195 -> 196 (187): the sharing command mounts one POST route.
  // 195 -> 196 (2026-09-19): execution.gitStage mounts one POST route.
  // 196 -> 197 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): each new command mounts one POST route. MEASURED.
  // 206 -> 207 (Jev lane F): launch.suggest mounts one POST route (an honest 501 until its handler lands). MEASURED.
  // 207 -> 210 (Jev lane K): the three service-key routes. MEASURED.
  // 210 -> 220 (SC-3): the ten space/node credential routes. MEASURED.
  // 220 -> 221 (change feed step 3): events.changes mounts one GET route. MEASURED.
  // 221 -> 222 (bug 01a0d2f1): entities.commands.tick is mounted. MEASURED.
  // 222 -> 223 (task 01a0d350): spaces.configs is mounted. MEASURED.
  // 223 -> 236 (Forms W1): thirteen forms.* routes. MEASURED.
  // 236 -> 238 (headers I4): entities.header.set (PUT) and entities.header.clear (DELETE). MEASURED.
  // 236 -> 238 (Forms W3): the two new forms.* routes. MEASURED.
  // 238 -> 240: headers I4 + Forms W3 routes, on the merged tree. MEASURED.
  assertEqual(router.http.length, 465 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list (repo picker). MEASURED. */ /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +1 execution.bootState (GET read, 420). MEASURED. */  /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (§9.3, 377). MEASURED on the merge with main e2b3af249. */ /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED on this rebased head. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assert's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 chat.setCredentials. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff. MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles.* / identity.stylePrefs.* / spaces.styleDefault.* (284). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.list|audit|revoke|restore (278, D2). MEASURED. */ /* +1 chat.setModel (276, chat model switch). MEASURED. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */, 'server router HTTP total'); /* +3 W5 space password ops. MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +7 spaceLinks.* (W6). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ // +1 credentials.space.addMine (W10d). MEASURED. // +6 credentials.space.* (W10b). MEASURED. // +3 G6 leave/remove/disable. MEASURED. // +2 spaces.chatDefaults.get/set (entity chat G). // +1 launch.defaults (I9b). MEASURED. // +2 auth.sessions.list/revoke (W4). MEASURED. /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
  // STILL 1, and that is the whole point of `aliasOf`: `containers.stream`
  // adds a discoverable NAME for the existing socket, not a second socket.
  assertEqual(router.ws.length, 1, 'server router WS total');
  // These four are SNAPSHOT self-checks (the frozen W1 registry boundary) and
  // never move with an amendment; A21's live handler shows up only in the
  // current-mounted-boundary inventory (W2.C01), not here.
  assertEqual(handlers.facade, 23, 'facade handler total');
  assertEqual(handlers.execution, 4, 'execution handler total');
  assertEqual(handlers.events, 1, 'event handler total');
  assertEqual(handlers.total, 28, 'semantic handler total');
  assertEqual(inputSchemas.bound.length, 36, 'actual input-schema binding total');
  assertEqual(inputSchemas.unboundCommands.length, 13, 'actual unbound-command total');
  assertKindDispositionTotality(CoreEntityKindSchema.options);
  assertEqual(
    Object.values(CORE_KIND_DISPOSITIONS)
      .filter(({ migration: disposition }) => disposition.strategy.startsWith('w1-'))
      .map(({ kind }) => kind),
    migration.objects.entityKindSeeds,
    'W1 kind migration dispositions',
  );
  verifySchemaReachability();

  const implemented = new Set<OperationName>(handlers.operations);
  const actualInputSchemas = new Map(inputSchemas.bound.map(({ operation, schema }) => [operation, schema]));
  const registerableV1Http = OPERATIONS.filter(({ method, status }) => method !== 'WS' && status === 'v1');

  return {
    schemaVersion: 'tm8.conformance.w1.v1',
    catalogDigest: `sha256:${createHash('sha256').update(JSON.stringify(OPERATIONS)).digest('hex')}`,
    catalog: {
      total: OPERATIONS.length,
      v1: V1_OPERATIONS.length,
      reserved: RESERVED_OPERATIONS.length,
      http: router.http.length,
      ws: router.ws.length,
      registerableV1Http: registerableV1Http.length,
      methods,
      kinds,
      uniqueNames: new Set(names).size,
      uniqueBindings: new Set(bindings).size,
    },
    reservedOperations: RESERVED_OPERATIONS.map(({ name }) => name as OperationName),
    additiveOperations: additive.map((operation) => ({
      ...operation,
      semanticStatus: implemented.has(operation.name as OperationName) ? 'registered' : 'unimplemented',
    })),
    routes: {
      http: router.http.map((operation) => ({
        operation: operation.name as OperationName,
        method: operation.method as HttpMethod,
        path: operation.path,
        status: operation.status === 'reserved' ? 'reserved' : 'registered',
        source: 'server-router',
      })),
      // EVERY WS ROW, INCLUDING THE ALIASES — not `router.ws`, which is the
      // MOUNT list and is deliberately one shorter.
      //
      // `routes` is what a DISCOVERING CLIENT reads to learn an operation's
      // transport, and `containers.stream` has a transport: the same
      // `WS /v2/ws` socket, dispatched on the grant. Omitting it would leave a
      // `status: 'v1'` catalog row that discovery can name but cannot tell you
      // how to reach — and the evaluator's adapter asserts routes and help are
      // one-to-one with the catalog, correctly.
      //
      // The mount count stays on `catalog.ws` above, from `router.ws`. Listing
      // and mounting are different questions and the manifest answers both.
      ws: OPERATIONS.filter((operation) => operation.method === 'WS').map((operation) => ({
        operation: operation.name as OperationName,
        method: 'WS',
        path: operation.path,
        status: 'skeleton',
        durabilityClaim: false,
      })),
    },
    serverRegistries: {
      handlers,
      inputSchemas,
      unimplementedV1Http: registerableV1Http.filter(({ name }) => !implemented.has(name as OperationName)).length,
    },
    schemas: {
      additive: ADDITIVE_SCHEMA_DISPOSITIONS,
      frozenAmendments: FROZEN_SCHEMA_DISPOSITIONS,
    },
    help: {
      operations: OPERATIONS.map((operation) => helpForOperation(operation, actualInputSchemas)),
      rejectedLegacyAliases: ['whoami', 'report', 'progress', 'session prompt'],
      cliGrammarStatus: 'metadata-only-w1',
    },
    kinds: {
      core: CORE_KIND_DISPOSITIONS,
      custom: CUSTOM_KIND_DISPOSITION,
      negativeSentinel: UI_TEMPLATE_SENTINEL,
    },
    migration: {
      status: 'finalized',
      source: migration.source,
      finalized: true,
      sha256: migration.sha256,
      objects: migration.objects,
    },
    conformanceCases: CONFORMANCE_CASES,
  };
}

export function renderW1ConformanceManifest(manifest: W1ConformanceManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

export function exactOperationHelp(
  manifest: W1ConformanceManifest,
  operation: string,
): OperationHelpFoundation {
  if (!isOperationName(operation)) throw new Error(`unknown catalog operation: ${operation}`);
  const help = manifest.help.operations.find((entry) => entry.operation === operation);
  if (!help) throw new Error(`missing exact-operation help: ${operation}`);
  return help;
}

export async function writeW1ConformanceManifest(): Promise<void> {
  await mkdir(generatedDirectory, { recursive: true });
  await writeFile(
    generatedManifestPath,
    renderW1ConformanceManifest(await buildW1ConformanceManifest()),
    'utf8',
  );
}

export async function checkW1ConformanceManifest(): Promise<void> {
  const expected = renderW1ConformanceManifest(await buildW1ConformanceManifest());
  const actual = await readFile(generatedManifestPath, 'utf8');
  if (actual !== expected) {
    throw new Error(
      `generated conformance evidence is stale: run bun run generate (${generatedManifestPath})`,
    );
  }
}
