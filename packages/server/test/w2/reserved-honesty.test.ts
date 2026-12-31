import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  MOUNTED_OPERATIONS,
  OPERATIONS,
  RESERVED_OPERATIONS,
  V1_OPERATIONS,
  WireErrorBodySchema,
  bindPath,
  type OperationBinding,
  type OperationName,
} from '@tm8/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z, type ZodTypeAny } from 'zod';

import type { Db, DbClaims, Querier } from '../../src/db/types.js';
import { registerEventHandlers } from '../../src/events/handlers.js';
import { createExecutionRuntime } from '../../src/facade/execution-handlers.js';
import { INPUT_SCHEMAS, registerFacadeHandlers } from '../../src/facade/index.js';
import { HandlerRegistry } from '../../src/facade/registry.js';
import { createW2BlobStore } from '../../src/files/w2-blob-store.js';
import type { ServerConfig } from '../../src/http/config.js';
import { createFacadeServer, type FacadeServer } from '../../src/http/server.js';

const ROUTE_PARAM = '00000000-0000-7000-8000-000000000015';

class InventoryDb implements Db {
  async tx<T>(_claims: DbClaims, fn: (q: Querier) => Promise<T>): Promise<T> {
    return fn({
      query: async <R>(): Promise<R[]> => [],
      rpc: async <T>(): Promise<T> => ({}) as T,
    });
  }

  async query<R>(): Promise<R[]> {
    return [];
  }

  async rpc<T>(): Promise<T> {
    return {} as T;
  }

  async end(): Promise<void> {}
}

function pathFor(operation: OperationBinding): string {
  const params = Object.fromEntries(
    [...operation.path.matchAll(/:([A-Za-z][A-Za-z0-9]*)/g)]
      .map((match) => [match[1]!, ROUTE_PARAM]),
  );
  return bindPath(operation.name as OperationName, params);
}

function registerProductionHandlers(
  registry: HandlerRegistry,
  db: Db,
  config: ServerConfig,
  dataDir: string,
): void {
  const blobStore = createW2BlobStore({ dataDir, maxSizeBytes: 4096 });
  registerFacadeHandlers(registry, {
    db,
    config,
    files: { blobStore, maxSizeBytes: 4096 },
  });
  registerEventHandlers(registry, { db, config });
  createExecutionRuntime({ db, config, dataDir }).register(registry);
}

describe('W2.G15 catalog and production-handler accounting', () => {
  let dataDir: string;
  let server: FacadeServer;
  let baseUrl: string;
  let registry: HandlerRegistry;
  let residual: readonly OperationBinding[];

  beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'tm8-w2-g15-'));
    const config: ServerConfig = {
      host: '127.0.0.1',
      port: 0,
      uiDir: undefined,
      maxBodyBytes: 1024 * 1024,
      databaseUrl: undefined,
      dataDir,
      fileMaxSizeBytes: 4096,
    };
    const db = new InventoryDb();
    registry = new HandlerRegistry();
    registerProductionHandlers(registry, db, config, dataDir);

    const mounted = new Set(registry.implemented());
    residual = OPERATIONS.filter(
      (operation) => operation.method !== 'WS'
        && operation.status === 'v1'
        && !mounted.has(operation.name as OperationName),
    );
    console.info(
      `[W2.G15 residual] mounted=${mounted.size} residual=${residual.length} `
        + residual.map(({ name }) => name).join(','),
    );

    server = createFacadeServer({
      config,
      registry,
      identityResolver: async () => ({ kind: 'auto-owner', identityId: ROUTE_PARAM }),
    });
    baseUrl = (await server.listen()).url;
  });

  afterAll(async () => {
    await server.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  it('keeps the exact 440 = 439 v1 + 1 reserved, 438 mounted HTTP + 1 mounted WS boundary', () => {
    // A21 (execution.liveness), then voice.token.create, are the +1s on every axis they touch.
    // The six artifacts rows (create/publish/revisions.list/preview.start/export/restore) are
    // the latest +6 on OPERATIONS and V1: +4 POST commands, +2 GET reads.
    // 120 -> 121 (2026-08-01): identity.profile.update (Identity v2 Stage 0),
    // one POST command.
    // 121 -> 126 (2026-08-02): auth.signup/login/logout/session.get (Identity v2 Stage 1).
    // 126 -> 127 (2026-08-02): execution.launch, one GET read.
    // 127 -> 128 (2026-08-07): execution.transcript, one GET read.
    // 128 -> 129 (2026-08-09): projects.branches.list, one GET read.
    // 129 -> 131 (2026-08-09): projects.contention + entities.commands.gate.
    // 137 -> 138 (2026-08-09, merge): execution.dispatch.
    // 144 -> 150 (2026-08-12, Git UI landing): the six execution.git* rows —
    // gitStatus/gitDiff (GET reads), gitCheckpoint/gitRollback/gitCommit/
    // gitMerge (POST commands).
    // 157 -> 158 (2026-08-13, forge write): tracking.pr.merge, one POST command.
    // 197 -> 198 (187, session sharing): execution.sessions.share, one
    // POST command — registered and mounted, so every count below moves
    // by exactly one and the residual set is unchanged.
    // 197 -> 198 (2026-09-19, Changes screen Phase 1): execution.gitStage, the
    // TENTH execution.git* row (measured: status/diff/checkpoint/rollback/commit/
    // stage/merge/cherryPick/branch/stash) and the index verb the Changes
    // surface needs.
    // One public v1 POST command, so V1 moves with it: 195 -> 196. MEASURED
    // from this file's own failing run, not derived.
    // 198 -> 199 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): main's execution.sessions.share and this
    // branch's execution.gitStage BOTH land, so this moves twice. Git merged
    // the number line silently — only the comment beside it conflicted. MEASURED on the merged tree from this assertion's own failing run.
    expect(OPERATIONS).toHaveLength(467 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */ /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */  /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* 357 + main's own drift: MEASURED from this assertion's own failing run, never incremented. Three of the six are this branch's (mcp.tokens.create|list|revoke, external MCP tokens §5.5/D9); the other three are #1318's mcp.catalog.list, mcp.servers.request and chat.setMcpSelections, which landed on main without moving these literals. */  /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (chat turn management). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (323). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles (284). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276, chat model switch). MEASURED. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ // SC-3: +10 credentials.space.* / node.credentials.* rows. MEASURED.  +3 credentials.serviceKeys.* (Jev lane K). MEASURED. // +25 (177) containers, MEASURED; /* +1 events.changes (change feed step 3). MEASURED. */ +1 launch.suggest (Jev lane F) /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    // 196 -> 197 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): sharing + gitStage are both v1. MEASURED on the merged tree from this assertion's own failing run.
    expect(V1_OPERATIONS).toHaveLength(466 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */ /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */  /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* 357 + main's own drift: MEASURED from this assertion's own failing run, never incremented. Three of the six are this branch's (mcp.tokens.create|list|revoke, external MCP tokens §5.5/D9); the other three are #1318's mcp.catalog.list, mcp.servers.request and chat.setMcpSelections, which landed on main without moving these literals. */  /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (chat turn management). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (323). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles (284). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276, chat model switch). MEASURED. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ // SC-3: +10 credentials.space.* / node.credentials.* rows. MEASURED.  +3 credentials.serviceKeys.* (Jev lane K). MEASURED. // +1 launch.suggest (Jev lane F, 2026-9-23). MEASURED. /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    // `search.query` left this list when it was built; one reserved row is left.
    expect(RESERVED_OPERATIONS.map(({ name }) => name)).toEqual([
      'bridge.fetchBlob',
    ]);
    // TWO WS ROWS now, one mounted socket: `containers.stream` re-declares
    // `events.subscribe`'s binding under the container family's own name.
    // 195 -> 196: execution.gitStage is HTTP, so it lands in this half. MEASURED.
    // 196 -> 197 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): mounted HTTP gains sharing + gitStage. MEASURED from this assertion's own failing run (Received 197).
    expect(OPERATIONS.filter(({ method }) => method !== 'WS')).toHaveLength(465 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */ /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */  /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* 357 + main's own drift: MEASURED from this assertion's own failing run, never incremented. Three of the six are this branch's (mcp.tokens.create|list|revoke, external MCP tokens §5.5/D9); the other three are #1318's mcp.catalog.list, mcp.servers.request and chat.setMcpSelections, which landed on main without moving these literals. */  /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (chat turn management). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (323). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles (284). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276, chat model switch). MEASURED. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ // SC-3: +10 credentials.space.* / node.credentials.* rows. MEASURED.  +3 credentials.serviceKeys.* (Jev lane K). MEASURED. // +1 launch.suggest (Jev lane F, 2026-9-23). MEASURED. /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    expect(OPERATIONS.filter(({ method }) => method === 'WS')).toEqual([
      expect.objectContaining({ name: 'events.subscribe', path: '/v2/ws', status: 'v1' }),
      // The alias, and it must declare itself as one: `aliasOf` is what keeps
      // it out of MOUNTED_OPERATIONS and out of the uniqueness assertions. A
      // second WS row WITHOUT it would be a genuine duplicate binding.
      expect.objectContaining({
        name: 'containers.stream', path: '/v2/ws', status: 'v1', aliasOf: 'events.subscribe',
      }),
    ]);
    // 123 -> 124 (2026-08-02): execution.launch again. It is the same +1 as the
    // 126 -> 127 above, and this pin was the one line of the four that did not get
    // bumped with it. The three assertions above FORCE this number: 125 v1 rows
    // minus the single v1 WS row (events.subscribe, asserted immediately above)
    // is 124 — a 123 here contradicts them rather than measuring anything.
    // execution.transcript moved it to 125; projects.branches.list moves it to 126.
    // 141: +3 v1 non-WS (auth.password.change, auth.invite.signup,
    // auth.claim.reissue) — 163 -> 166.
    // 193 -> 194 (2026-09-19, Changes screen Phase 1): execution.gitStage is
    // v1 and HTTP, so it joins this half too. Forced by the assertions above
    // exactly as the comment describes: 196 v1 rows minus the two v1 WS rows
    // is 194. MEASURED — read off this assertion's own failing run, which
    // printed `Received 194` against a stale `Expected 193`.
    expect(OPERATIONS.filter(
      ({ method, status }) => method !== 'WS' && status === 'v1',
    )).toHaveLength(464 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */ /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */  /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* 357 + main's own drift: MEASURED from this assertion's own failing run, never incremented. Three of the six are this branch's (mcp.tokens.create|list|revoke, external MCP tokens §5.5/D9); the other three are #1318's mcp.catalog.list, mcp.servers.request and chat.setMcpSelections, which landed on main without moving these literals. */  /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (chat turn management). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (323). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles (284). MEASURED: CI run 37009211546 */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276, chat model switch). MEASURED. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ // +10 SC-3 space/node credential ops; +3 service keys (Jev lane K); +1 launch.suggest (Jev lane F); 169 -> 193 (177): the container handlers; +1 (187); +1 (execution.gitStage); /* +1 events.changes (change feed step 3). MEASURED. */ +9 skills (2026-9-23) /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
  });

  it('mechanically partitions every mounted handler and every residual v1 HTTP operation', () => {
    const mounted = registry.implemented();
    const mountedSet = new Set(mounted);
    const registerable = OPERATIONS.filter(
      ({ method, status }) => method !== 'WS' && status === 'v1',
    );
    const invalidMounted = mounted.filter((name) => {
      const operation = OPERATIONS.find((candidate) => candidate.name === name);
      return operation?.method === 'WS' || operation?.status !== 'v1';
    });
    const overlap = residual.filter(({ name }) => mountedSet.has(name as OperationName));
    const combined = [...mounted, ...residual.map(({ name }) => name)].sort();

    expect(
      invalidMounted,
      `mounted handlers outside registerable v1 HTTP: ${invalidMounted.join(',')}`,
    ).toEqual([]);
    expect(overlap, `mounted/residual overlap: ${overlap.map(({ name }) => name).join(',')}`)
      .toEqual([]);
    expect(
      combined,
      `residual v1 HTTP (${residual.length}): ${residual.map(({ name }) => name).join(',')}`,
    ).toEqual(registerable.map(({ name }) => name).sort());
    // `search.query` is v1 and mounted; the one reserved row never is.
    expect(mountedSet.has('search.query')).toBe(true);
    expect(mountedSet.has('bridge.fetchBlob')).toBe(false);
  });

  it('returns a standard honest 501 for every mechanically derived residual binding', async () => {
    const failures: string[] = [];

    for (const operation of residual) {
      const response = await fetch(`${baseUrl}${pathFor(operation)}`, {
        method: operation.method,
      });
      const parsed = WireErrorBodySchema.safeParse(await response.json());
      if (
        response.status !== 501
        || !parsed.success
        || parsed.data.error.code !== 'not_implemented'
        || !parsed.data.error.message.includes(operation.name)
        || parsed.data.error.requestId !== response.headers.get('x-tm8-request-id')
      ) {
        failures.push(`${operation.name}:${response.status}`);
      }
    }

    expect(
      failures,
      `residual v1 HTTP (${residual.length}): ${residual.map(({ name }) => name).join(',')}`,
    ).toEqual([]);
  });
});

describe('W2.G15 reserved routes through the real frame', () => {
  let server: FacadeServer;
  let baseUrl: string;
  let registry: HandlerRegistry;

  beforeAll(async () => {
    registry = new HandlerRegistry();
    server = createFacadeServer({
      config: {
        host: '127.0.0.1',
        port: 0,
        uiDir: undefined,
        maxBodyBytes: 1024 * 1024,
        databaseUrl: undefined,
      },
      registry,
      identityResolver: async () => ({ kind: 'auto-owner', identityId: ROUTE_PARAM }),
    });
    baseUrl = (await server.listen()).url;
  });

  afterAll(async () => {
    await server.close();
  });

  it('keeps the reserved binding catalog-known, non-registerable, and a validation-proof 501', async () => {
    const schemas = INPUT_SCHEMAS as unknown as Record<string, ZodTypeAny | undefined>;
    expect(RESERVED_OPERATIONS.map(({ name }) => name)).toEqual(['bridge.fetchBlob']);

    for (const operation of RESERVED_OPERATIONS) {
      expect(server.router.match(operation.method, pathFor(operation))?.opName).toBe(operation.name);
      expect(registry.has(operation.name as OperationName)).toBe(false);
      expect(() => registry.register(operation.name as OperationName, () => ({}))).toThrow(/reserved/);

      const previous = schemas[operation.name];
      schemas[operation.name] = z.never();
      try {
        const response = await fetch(
          `${baseUrl}${pathFor(operation)}?q=must-not-validate-before-handler-lookup`,
          { method: operation.method },
        );
        expect(response.status, `${operation.name} must never return 200 or 404`).toBe(501);
        const parsed = WireErrorBodySchema.safeParse(await response.json());
        expect(parsed.success, `${operation.name} must use the standard wire error`).toBe(true);
        if (parsed.success) {
          expect(parsed.data.error.code).toBe('not_implemented');
          expect(parsed.data.error.message).toContain(operation.name);
          expect(parsed.data.error.requestId).toBe(response.headers.get('x-tm8-request-id'));
          expect(parsed.data.error.retryable).toBe(false);
        }
      } finally {
        if (previous === undefined) delete schemas[operation.name];
        else schemas[operation.name] = previous;
      }
    }
  });

  it('returns a standard 404 not_found for an unknown HTTP path', async () => {
    const response = await fetch(`${baseUrl}/v2/w2-g15-unknown`);
    expect(response.status).toBe(404);
    const parsed = WireErrorBodySchema.safeParse(await response.json());
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.error.code).toBe('not_found');
      expect(parsed.data.error.requestId).toBe(response.headers.get('x-tm8-request-id'));
      expect(parsed.data.error.retryable).toBe(false);
    }
  });

  it('keeps ONE mounted socket, and both WS rows outside HTTP handlers/routes', () => {
    // TWO WS ROWS, ONE SOCKET. `containers.stream` re-declares
    // `events.subscribe`'s `WS /v2/ws` so the container family's socket is
    // discoverable under its own name; it carries `aliasOf`, is excluded from
    // MOUNTED_OPERATIONS, and mounts nothing. The claim worth pinning is not
    // "there is one WS row" — it is that nothing MOUNTS a second socket.
    const ws = OPERATIONS.filter(({ method }) => method === 'WS');
    expect(ws.map(({ name }) => name)).toEqual(['events.subscribe', 'containers.stream']);
    expect(MOUNTED_OPERATIONS.filter(({ method }) => method === 'WS').map(({ name }) => name))
      .toEqual(['events.subscribe']);
    expect(registry.has('events.subscribe')).toBe(false);
    expect(registry.has('containers.stream')).toBe(false);
    expect(server.router.mounted().every(({ op }) => op.method !== 'WS')).toBe(true);
    expect(server.router.match('GET', '/v2/ws')).toBeUndefined();
    // The router is built from MOUNTED_OPERATIONS, so an alias never produces
    // a second route sharing one method+path.
    expect(server.router.mounted().map(({ op }) => op.name).sort()).toEqual(
      MOUNTED_OPERATIONS.filter(({ method }) => method !== 'WS').map(({ name }) => name).sort(),
    );
  });
});
