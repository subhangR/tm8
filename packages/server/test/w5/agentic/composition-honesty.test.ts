/**
 * W5 · DUO F · TESTER — the REPLACEMENT composition detector.
 *
 * WHY THIS FILE EXISTS, AND WHAT IT IS NOT.
 *
 * `packages/server/test/w2/reserved-honesty.test.ts` is FROZEN historical
 * evidence and IS NOT REPAIRED BY THIS FILE. It prints, at its `:99-102`
 * console.info, `mounted=97 residual=1 presence.get`, while a production node
 * mounts 98 with residual 0. NEITHER READING IS WRONG. They measure two
 * DIFFERENT COMPOSITIONS:
 *
 *   reserved-honesty.test.ts:66  registerEventHandlers(registry, { db, config })
 *   src/main.ts:148              registerEventHandlers(registry, { db, config, presence })
 *
 * and `src/events/handlers.ts:110-125` mounts `presence.get` if and only if a
 * presence source was supplied — deliberately, so that a node with no presence
 * source answers an honest 501 instead of an empty snapshot that cannot be told
 * apart from "nobody is here" (`handlers.ts:110-115`, `:37-40`).
 *
 * So the frozen file is not drifting from the truth; it is a detector wired to
 * a composition the product no longer boots. THE DEFECT IS THAT NOTHING SAYS
 * SO. A reader of that console line has no way to know which of the two worlds
 * it measured.
 *
 * WHAT THIS FILE DOES INSTEAD: it makes the composition an INPUT and pins BOTH
 * worlds by exact set. The known-bad half is a SYNTHETIC composition assembled
 * here, not a defect in any source file, so — per the standing orders §7d — NO
 * SOURCE CHANGE CAN EVER DESTROY THE RED HALF. A fix elsewhere cannot quietly
 * turn this detector into a one-legged one.
 *
 * WHAT THIS FILE CAN BE SATISFIED BY, before what it asserts:
 *   - It CAN be satisfied by a registry that mounts everything for a reason
 *     unrelated to presence. `DELTA` (below) excludes that: it asserts the two
 *     compositions differ by EXACTLY `presence.get` and nothing else, so a
 *     second, unrelated drift cannot hide inside a matching count. §3c — a
 *     count cannot detect a substitution.
 *   - It is evidence about WHICH OPERATIONS ARE MOUNTED. It is NOT evidence
 *     that any mounted handler does anything useful, and NOT evidence that any
 *     of them would succeed against a real database. `StubDb` returns empty for
 *     everything.
 *   - `mounted` here is `HandlerRegistry.implemented()`, i.e. registration.
 *     Registration is not reachability and is not correctness.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { OPERATIONS, type OperationName } from '@tm8/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Db, DbClaims, Querier } from '../../../src/db/types.js';
import { registerEventHandlers } from '../../../src/events/handlers.js';
import { InMemoryPresenceStore } from '../../../src/events/presence.js';
import { WorkspaceBridge } from '../../../src/workspace/bridge.js';
import { createExecutionRuntime } from '../../../src/facade/execution-handlers.js';
import { registerFacadeHandlers } from '../../../src/facade/index.js';
import { HandlerRegistry } from '../../../src/facade/registry.js';
import { createW2BlobStore } from '../../../src/files/w2-blob-store.js';
import type { ServerConfig } from '../../../src/http/config.js';

/**
 * The one row the two compositions differ by. FROZEN LITERAL (§6): if the
 * product ever mounts presence unconditionally, or gates a second operation on
 * a source, this literal goes red rather than a range quietly absorbing it.
 */
const PRESENCE_GATED = 'presence.get' as const;
const CREDENTIAL_SEAM = new Set<OperationName>([
  'credentials.status',
  'credentials.delete',
  'credentials.loginSessions.start',
  'credentials.loginSessions.finish',
  // Jev lane K: the service-key ops mount inside the same registration, so
  // they share the seam's condition rather than joining the denominator.
  'credentials.serviceKeys.status',
  'credentials.serviceKeys.put',
  'credentials.serviceKeys.delete',
  // SC-3: the space and node credential ops mount in the same registration.
  'credentials.space.list',
  'credentials.space.create',
  'credentials.space.rekey',
  'credentials.space.setDefault',
  'credentials.space.rename',
  'credentials.space.delete',
  'credentials.space.policy.get',
  'credentials.space.policy.set',
  // W10b: the ownership, visibility, my-default and usage ops, same registration.
  'credentials.space.setVisibility',
  // 992: share a private credential with one member, same registration.
  'credentials.space.share',
  'credentials.space.unshare',
  'credentials.space.shares',
  'credentials.space.spaceDefaultConsent',
  'credentials.space.claim',
  // W10d: add your own token as private, same registration.
  'credentials.space.addMine',
  'credentials.space.myDefault.set',
  'credentials.space.myDefault.clear',
  'credentials.space.usage',
  'credentials.space.readiness',
  'node.credentials.status',
  'node.credentials.policy.set',
  // W6 (250/251): spaceLinks.* mount on the same seam — the node key's root
  // comes from `deps.spaceLinks` or `deps.credentials` (facade/index.ts).
  'spaceLinks.list',
  'spaceLinks.add',
  'spaceLinks.login',
  'spaceLinks.relogin',
  'spaceLinks.logout',
  'spaceLinks.remove',
  'spaceLinks.setSpawn',
  // W7 (260): invoke + audit, same seam.
  'spaceLinks.invoke',
  'spaceLinks.audit',
  // 278 (D2): the target side, same seam.
  'spaceLinks.inbound.list',
  'spaceLinks.inbound.audit',
  'spaceLinks.inbound.revoke',
  'spaceLinks.inbound.restore',
  // W9c (301): the target-side grant, same seam.
  'spaceLinks.inbound.grant',
  // L3 (279): entities.refs.* register inside registerSpaceLinkHandlers, same seam.
  'entities.refs.list',
  'entities.refs.add',
  'entities.refs.remove',
  // W8 (261): servers.* mount in the same registration, on the same node-key
  // root (facade/index.ts), so they share the seam's condition too.
  'servers.list',
  'servers.get',
  'servers.add',
  'servers.adopt',
  'servers.remove',
  'servers.probe',
]);

class StubDb implements Db {
  async tx<T>(_claims: DbClaims, fn: (q: Querier) => Promise<T>): Promise<T> {
    return fn({ query: async <R>(): Promise<R[]> => [], rpc: async <T2>(): Promise<T2> => ({}) as T2 });
  }
  async query<R>(): Promise<R[]> {
    return [];
  }
  async rpc<T>(): Promise<T> {
    return {} as T;
  }
  async end(): Promise<void> {}
}

/**
 * The composition under test, with the presence source as an explicit
 * parameter. This mirrors `src/main.ts:140-150` — facade, events, execution —
 * and the ONLY thing that varies between the two worlds is `withPresence`.
 */
function compose(
  withPresence: boolean,
  db: Db,
  config: ServerConfig,
  dataDir: string,
): ReadonlySet<OperationName> {
  const registry = new HandlerRegistry();
  const blobStore = createW2BlobStore({ dataDir, maxSizeBytes: 4096 });
  registerFacadeHandlers(registry, {
    db, config,
    // The production composition supplies the runtime ports from main.ts.
    // Keep this fixture honest by mounting the same MCP runtime family in both
    // worlds; presence is the only variable this test is intended to measure.
    mcp: {
      dataDir,
      callbackUrl: 'https://ui.example.test/mcp/oauth/callback',
      definition: async (_claims, serverId) => ({
        id: serverId,
        spaceId: '00000000-0000-4000-8000-000000000001',
        version: 1,
        definition: {
          name: 'fixture', transport: 'http', url: 'https://mcp.example.test',
          auth: { type: 'none' }, envKeys: [], headerKeys: [], approved: true,
        },
        allowed: { register: false, approve: false, manage: false, attach: false },
      }),
      authorize: async (_claims, sessionId, serverId) => ({
        sessionId, identityId: '00000000-0000-4000-8000-000000000002',
        spaceId: '00000000-0000-4000-8000-000000000001', serverId,
      }),
    },
    files: { blobStore, maxSizeBytes: 4096 },
    // Mirrors src/main.ts: folderUploads mounts beside files in production.
    folderUploads: { blobStore, maxSizeBytes: 4096, stateDir: join(dataDir, 'folder-uploads') },
  });
  registerEventHandlers(registry, {
    db,
    config,
    ...(withPresence ? { presence: new InMemoryPresenceStore() } : {}),
    // Spec C: the Workspace bridge mounts its three ops in BOTH worlds, as
    // main.ts always supplies one; presence stays the only variable.
    workspace: new WorkspaceBridge(),
  });
  createExecutionRuntime({ db, config, dataDir }).register(registry);
  return new Set(registry.implemented());
}

/**
 * Every unconditionally composed v1 HTTP operation. Credential handlers need
 * the separate credential launcher seam, which this two-world presence proof
 * intentionally holds absent in both compositions.
 */
const REGISTERABLE: readonly OperationName[] = OPERATIONS.filter(
  ({ name, method, status }) => method !== 'WS' && status === 'v1' && !CREDENTIAL_SEAM.has(name),
).map(({ name }) => name as OperationName);

describe('W5.F composition honesty — the presence source is the whole delta', () => {
  let dataDir: string;
  let withPresence: ReadonlySet<OperationName>;
  let withoutPresence: ReadonlySet<OperationName>;

  beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'tm8-w5f-comp-'));
    const config: ServerConfig = {
      host: '127.0.0.1',
      port: 0,
      uiDir: undefined,
      maxBodyBytes: 1024 * 1024,
      databaseUrl: undefined,
      dataDir,
      fileMaxSizeBytes: 4096,
    };
    const db = new StubDb();
    withPresence = compose(true, db, config, dataDir);
    withoutPresence = compose(false, db, config, dataDir);
  }, 60_000);

  afterAll(async () => {
    await rm(dataDir, { recursive: true, force: true });
  }, 30_000);

  // DENOMINATOR GENERATIONS, kept with cause (a maintained literal shows its
  // history): 98 (as authored — the 101-row catalog era) -> 99 (Delta 2 / A21:
  // the `execution.liveness` row joined `OPERATIONS`, the 101->102 family;
  // +1 registerable v1 HTTP) -> 107 -> 114 (2026-07-31, the consolidation
  // wave: serverConnections, artifacts, attention, voice et al). Mechanical
  // denominator moves only — the two-world presence semantics this file
  // measures are untouched.
  it('CONTROL — the denominator is the 161 unconditional v1 HTTP rows, by exact count and exact membership (+3 W4/132)', () => {
    // 118 -> 122 (2026-08-02): the four auth.* rows (Identity v2 Stage 1).
    // 122 -> 123 (2026-08-02): execution.launch.
    // The 123 literal was ALREADY red at 124 when this lane arrived; 125 adds
    // execution.transcript; projects.branches.list adds the 126th.
    // 114 -> 118 (2026-08-01): execution.resume, spaces.counts,
    // execution.journal, identity.profile.update.
    // 130 -> 131 (2026-08-09, merge): execution.dispatch.
    // 131 -> 134 (2026-08-10): projects.folderUploads.init/complete/abort.
    // 135 -> 137 (2026-08-12): collections.addItem/removeItem — the collection
    // family's first write verbs, mounted in the G05 seam.
    // 137 -> 143 (2026-08-12, Git UI landing): the six execution.git* rows.
    // 143 -> 145 (2026-08-12): projects.file.history/blame (GET reads).
    // 159 -> 162 (2026-08-16, 141): auth.password.change, auth.invite.signup,
    // auth.claim.reissue — the three account-lifecycle ops (§10).
    // 162 -> 165 (148): the three spaces.workflows rows are unconditional.
    // 165 -> 189 (177): the 24 container HTTP rows are unconditional too —
    // they register whatever the feature gate says, and answer 501 from
    // inside when the runtime is off. That is what puts them in the
    // DENOMINATOR: this suite measures rows a composition could mount, not
    // rows that do real work. MEASURED.
    // 189 -> 190 (187): execution.sessions.share is unconditional — it is
    // mounted by every composition and the sharing decision is made in the
    // database, not by withholding the route. MEASURED.
    // 189 -> 190 (2026-09-19, Changes screen Phase 1: execution.gitStage, one public v1 POST, mounted with a real facade handler. MEASURED from this file's own failing run, not derived.) It is unconditional — nothing gates it — so it
    // lands in the denominator alongside the container rows.
    // 190 -> 191 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): main's execution.sessions.share and this
    // branch's execution.gitStage BOTH land, so this moves twice. Git merged
    // the number line silently — only the comment beside it conflicted. MEASURED on the merged tree from this assertion's own failing run.
    // 191 -> 200 (2026-09-23): the nine skills.* rows are unconditional v1 HTTP. MEASURED.
    // 200 -> 201 (Jev lane F): launch.suggest is unconditional v1 HTTP. MEASURED.
    // 353 -> 357 (410, Bridges B0b): the four labels.* rows are unconditional v1 HTTP. MEASURED.
    /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +3 W5 space password ops (registerW2AuthHandlers, same composition). MEASURED. */ expect(REGISTERABLE).toHaveLength(/* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ 405 /* +1 search.query: reserved -> v1, registered unconditionally (registerSearchHandlers), so it joins the denominator and both worlds. MEASURED from this assertion's own failing run. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* re-measured on #1443 94bcc78f7 + #1455 (Q7/Q8, 424). MEASURED. */ /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */  /* +13 loops.* (loops PR1, 01a182d5), unconditional. MEASURED. */  /* 357 + main's own drift: MEASURED from this assertion's own failing run, never incremented. Three of the six are this branch's (mcp.tokens.create|list|revoke, external MCP tokens §5.5/D9); the other three are #1318's mcp.catalog.list, mcp.servers.request and chat.setMcpSelections, which landed on main without moving these literals. */  /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (chat turn management). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (328). MEASURED. */ /* +3 workspace.crafts.* (Craft L3). MEASURED. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 316). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.* (Spec C bridge, both worlds). MEASURED. */ /* +15 styles (284), all in the unconditional composition. MEASURED: CI run 37009211546. */ /* +5 path grants (282). MEASURED. */ /* +1 chat.setModel (276, chat model switch). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +2 attentionSignals.raise|clear (Attention v2 S6). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* 325 -> 328: +1 mcp.credentials.revokeAll (377) +2 main drift. MEASURED on the merge with main e2b3af249. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    expect(new Set(REGISTERABLE).size, /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ 'no duplicate names in the denominator').toBe(/* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ 405 /* +1 search.query: reserved -> v1, registered unconditionally (registerSearchHandlers), so it joins the denominator and both worlds. MEASURED from this assertion's own failing run. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* re-measured on #1443 94bcc78f7 + #1455 (Q7/Q8, 424). MEASURED. */ /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */  /* +13 loops.* (loops PR1, 01a182d5), unconditional. MEASURED. */  /* 357 + main's own drift: MEASURED from this assertion's own failing run, never incremented. Three of the six are this branch's (mcp.tokens.create|list|revoke, external MCP tokens §5.5/D9); the other three are #1318's mcp.catalog.list, mcp.servers.request and chat.setMcpSelections, which landed on main without moving these literals. */  /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (chat turn management). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (328). MEASURED. */ /* +3 workspace.crafts.* (Craft L3). MEASURED. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 316). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.* (Spec C bridge, both worlds). MEASURED. */ /* +15 styles (284). MEASURED: CI run 37009211546. */ /* +5 path grants (282). MEASURED. */ /* +1 chat.setModel (276, chat model switch). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */) /* +2 attentionSignals.raise|clear (Attention v2 S6). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */; /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    expect(REGISTERABLE).toContain(PRESENCE_GATED);
  }, 15_000);

  it('KNOWN-GOOD world — WITH a presence source, residual is the EMPTY SET', () => {
    const residual = REGISTERABLE.filter((name) => !withPresence.has(name));
    expect(residual, `residual with presence: ${residual.join(',')}`).toEqual([]);
    // 189 -> 190 (2026-09-19, Changes screen Phase 1: execution.gitStage, one public v1 POST, mounted with a real facade handler. MEASURED from this file's own failing run, not derived.)
    // 190 -> 191 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): main's execution.sessions.share and this
    // branch's execution.gitStage BOTH land, so this moves twice. Git merged
    // the number line silently — only the comment beside it conflicted. MEASURED on the merged tree from this assertion's own failing run.
    /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +3 W5 space password ops (registerW2AuthHandlers, same composition). MEASURED. */ expect(withPresence.size).toBe(/* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ 405 /* +1 search.query: reserved -> v1, registered unconditionally (registerSearchHandlers), so it joins the denominator and both worlds. MEASURED from this assertion's own failing run. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* re-measured on #1443 94bcc78f7 + #1455 (Q7/Q8, 424). MEASURED. */ /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */  /* +13 loops.* (loops PR1, 01a182d5), unconditional. MEASURED. */  /* 357 + main's own drift: MEASURED from this assertion's own failing run, never incremented. Three of the six are this branch's (mcp.tokens.create|list|revoke, external MCP tokens §5.5/D9); the other three are #1318's mcp.catalog.list, mcp.servers.request and chat.setMcpSelections, which landed on main without moving these literals. */  /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (chat turn management). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (328). MEASURED. */ /* +3 workspace.crafts.* (Craft L3). MEASURED. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 316). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.* (Spec C bridge, both worlds). MEASURED. */ /* +15 styles (284), all in the unconditional composition. MEASURED: CI run 37009211546. */ /* +5 path grants (282). MEASURED. */ /* +1 chat.setModel (276, chat model switch). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +2 attentionSignals.raise|clear (Attention v2 S6). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ // +1 launch.suggest (Jev lane F, 2026-9-23). MEASURED. /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    expect(withPresence.has(PRESENCE_GATED)).toBe(true);
  }, 15_000);

  it('KNOWN-BAD world — WITHOUT a presence source, residual is EXACTLY [presence.get]', () => {
    const residual = REGISTERABLE.filter((name) => !withoutPresence.has(name));
    // An exact set, never a count. §3c: "EXACTLY ONE RESIDUAL" is satisfiable by
    // a substitution — a different operation going missing while presence.get
    // mounts would keep the count at 1 and this assertion would still catch it.
    expect(residual, `residual without presence: ${residual.join(',')}`).toEqual([PRESENCE_GATED]);
    // 188 -> 189 (2026-09-19, Changes screen Phase 1: execution.gitStage, one public v1 POST, mounted with a real facade handler. MEASURED from this file's own failing run, not derived.)
    // 189 -> 190 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): main's execution.sessions.share and this
    // branch's execution.gitStage BOTH land, so this moves twice. Git merged
    // the number line silently — only the comment beside it conflicted. MEASURED on the merged tree from this assertion's own failing run.
    /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +3 W5 space password ops (registerW2AuthHandlers, same composition). MEASURED. */ expect(withoutPresence.size).toBe(/* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ 404 /* +1 search.query: reserved -> v1, registered unconditionally (registerSearchHandlers), so it joins the denominator and both worlds. MEASURED from this assertion's own failing run. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* re-measured on #1443 94bcc78f7 + #1455 (Q7/Q8, 424). MEASURED. */ /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */  /* +13 loops.* (loops PR1, 01a182d5), unconditional. MEASURED. */  /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* 357 + main's own drift: MEASURED from this assertion's own failing run, never incremented. Three of the six are this branch's (mcp.tokens.create|list|revoke, external MCP tokens §5.5/D9); the other three are #1318's mcp.catalog.list, mcp.servers.request and chat.setMcpSelections, which landed on main without moving these literals. */  /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (chat turn management). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.* (Craft L3). MEASURED. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 316). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.* (Spec C bridge, both worlds). MEASURED. */ /* +15 styles (284), all in the unconditional composition. MEASURED: CI run 37009211546. */ /* +5 path grants (282). MEASURED. */ /* +1 chat.setModel (276, chat model switch). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +2 attentionSignals.raise|clear (Attention v2 S6). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ // +1 launch.suggest (Jev lane F, 2026-9-23). MEASURED. /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    expect(withoutPresence.has(PRESENCE_GATED)).toBe(false);
  }, 15_000);

  it('DELTA — the two worlds differ by exactly one row, in exactly one direction', () => {
    const onlyWith = [...withPresence].filter((n) => !withoutPresence.has(n)).sort();
    const onlyWithout = [...withoutPresence].filter((n) => !withPresence.has(n)).sort();

    // The load-bearing assertion of this file. It is what makes both halves
    // above mean what their names say: the presence source explains the ENTIRE
    // difference, so neither reading can be quietly caused by something else.
    expect(onlyWith, `mounted only WITH presence: ${onlyWith.join(',')}`).toEqual([PRESENCE_GATED]);
    expect(onlyWithout, `mounted only WITHOUT presence: ${onlyWithout.join(',')}`).toEqual([]);
  }, 15_000);

  it('BOTH READINGS ARE CORRECT — 191/0 and 190/1 name the two compositions, not a defect', () => {
    // The sentence the frozen file could not say, wired to something that
    // fails. `test/w2/reserved-honesty.test.ts` composes WITHOUT presence
    // (its `:66`); `src/main.ts:148` composes WITH it. This test asserts that
    // BOTH of those numbers are reachable from the SAME production code, which
    // is what makes "the frozen file drifted" the wrong diagnosis.
    // The denominator moved 189 -> 190 with it, so BOTH readings shift by one
    // and the 0/1 residual split — the actual claim — is unchanged.
    // (2026-09-19, Changes screen Phase 1: execution.gitStage, one public v1 POST, mounted with a real facade handler. MEASURED from this file's own failing run, not derived.)
    // The DENOMINATOR literal moves 190 -> 191 too. It is not an expected
    // value, it is the subtrahend: leaving it at 190 turned the residual into
    // -1 rather than failing on the count. Both readings shift by one and the
    // 0/1 residual split — the actual claim — is unchanged. MEASURED on the merged tree from this assertion's own failing run.
    expect([withPresence.size, /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417). MEASURED. */ /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ 405 /* +1 search.query: reserved -> v1, registered unconditionally (registerSearchHandlers), so it joins the denominator and both worlds. MEASURED from this assertion's own failing run. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5), unconditional. MEASURED. */  /* 357 + main's drift: MEASURED from this assertion's own failing run; three of the six are this branch's token ops (§5.5/D9) and three are #1318's. */  /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.* (Spec C bridge). */ /* +18 MCP runtime operations; +15 styles (284), all in the unconditional composition. MEASURED: CI run 37009211546. */ /* +5 path grants (282). MEASURED. */ - withPresence.size]).toEqual([/* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ 405 /* +1 search.query: reserved -> v1, registered unconditionally (registerSearchHandlers), so it joins the denominator and both worlds. MEASURED from this assertion's own failing run. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* re-measured on #1443 94bcc78f7 + #1455 (Q7/Q8, 424). MEASURED. */ /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5), unconditional. MEASURED. */  /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */, 0]) /* +1 chat.setModel (276, chat model switch). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6). MEASURED. */; /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 entity chat G. MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1,+1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    expect([withoutPresence.size, /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417). MEASURED. */ /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ 405 /* +1 search.query: reserved -> v1, registered unconditionally (registerSearchHandlers), so it joins the denominator and both worlds. MEASURED from this assertion's own failing run. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5), unconditional. MEASURED. */  /* 357 + main's drift: MEASURED from this assertion's own failing run; three of the six are this branch's token ops (§5.5/D9) and three are #1318's. */  /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.* (Spec C bridge). */ /* +18 MCP runtime operations; +15 styles (284). MEASURED: CI run 37009211546. */ /* +5 path grants (282). MEASURED. */ - withoutPresence.size]).toEqual([/* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ 404 /* +1 search.query: reserved -> v1, registered unconditionally (registerSearchHandlers), so it joins the denominator and both worlds. MEASURED from this assertion's own failing run. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* re-measured on #1443 94bcc78f7 + #1455 (Q7/Q8, 424). MEASURED. */ /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5), unconditional. MEASURED. */  /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */, 1]) /* +1 chat.setModel (276, chat model switch). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6). MEASURED. */; /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 entity chat G. MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1,+1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
  }, 15_000);

  it('NO MOUNT ESCAPES THE DENOMINATOR — neither world mounts a WS or reserved row', () => {
    const denominator = new Set(REGISTERABLE);
    for (const [label, mounted] of [
      ['with presence', withPresence],
      ['without presence', withoutPresence],
    ] as const) {
      const stray = [...mounted].filter((n) => !denominator.has(n)).sort();
      expect(stray, `${label} mounted outside the v1 HTTP set: ${stray.join(',')}`).toEqual([]);
      // `search.query` left the reserved set and mounts in both worlds; the
      // one reserved row mounts in neither.
      expect(mounted.has('search.query' as OperationName), label).toBe(true);
      expect(mounted.has('bridge.fetchBlob' as OperationName), label).toBe(false);
      expect(mounted.has('events.subscribe' as OperationName), label).toBe(false);
    }
  }, 15_000);
});
