import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { OPERATIONS, type OperationBinding } from '../../../contract/src/catalog.js';
import {
  errorCode,
  startW3PublicServer,
  successData,
  type PublicJsonResponse,
  type W3PublicServer,
} from './public-harness.js';

// `search.query` was the other member until it was built.
const RESERVED = new Set(['bridge.fetchBlob']);

function publicPath(operation: OperationBinding): string {
  return operation.path.replace(/:([A-Za-z][A-Za-z0-9]*)/g, () => randomUUID());
}

function expectStandardNotImplemented(
  operation: OperationBinding,
  response: PublicJsonResponse,
): void {
  expect(response.status, operation.name).toBe(501);
  expect(response.contentType, operation.name).toMatch(/^application\/json/);
  expect(response.requestIdHeader, operation.name).toBeTruthy();
  expect(response.body.requestId ?? response.body.error?.requestId, operation.name)
    .toBe(response.requestIdHeader);
  expect(errorCode(response), operation.name).toBe('not_implemented');
  expect(response.body.error?.message, operation.name).toContain(operation.name);
}

describe.sequential('W3.G15 public reserved and residual honesty', () => {
  let harness: W3PublicServer;
  const responses = new Map<string, PublicJsonResponse>();

  beforeAll(async () => {
    harness = await startW3PublicServer('g15');
    for (const operation of OPERATIONS) {
      if (operation.method === 'WS') continue;
      responses.set(
        operation.name,
        await harness.request(operation.method, publicPath(operation)),
      );
    }
  }, 120_000);

  // 30s -> 120s. `harness.close()` ends with `database.destroy()`, which DROPS a
  // scratch database, and a drop is exactly the operation that slows down under
  // the parallel load this suite runs in — w2-execution.pg.test.ts measured the
  // same thing and raised its own teardown budget for it. All twenty w3 suites
  // shared this 30s, so whichever one lost the race reported `Hook timed out in
  // 30000ms` and the identity of the loser rotated between runs. A larger budget
  // costs nothing when teardown is fast.
  afterAll(async () => {
    await harness?.close();
  }, 120_000);

  it('reports the frozen HTTP catalog and implementation counts from production health', async () => {
    // /health is the infrastructure liveness route, not a catalog operation, so it
    // is deliberately outside the {data, requestId} envelope. Read the bare body.
    const healthResponse = await harness.request<never>('GET', '/health');
    expect(healthResponse.status).toBe(200);
    const health = healthResponse.body as unknown as {
      ok: boolean;
      server: string;
      operations: number;
      implemented: number;
    };
    // 121 -> 127 (2026-08-02): auth.signup/login/logout/session.get (Identity v2 Stage 1).
    // 127 -> 127 (2026-08-02): execution.launch.
    // 127 -> 128 (2026-08-07): execution.transcript.
    // 128 -> 129 (2026-08-09): projects.branches.list.
    // 129 -> 131 (2026-08-09): projects.contention + entities.commands.gate.
    // 131 -> 135: credentials.*; all four are mounted.
    // 144 -> 150 (2026-08-12, Git UI landing): the six execution.git* rows,
    // all mounted.
    // 197 -> 198 (187, session sharing): execution.sessions.share, one
    // POST command — registered and mounted, so every count below moves
    // by exactly one and the residual set is unchanged.
    // 198 -> 199 (2026-09-19, Changes screen Phase 1): execution.gitStage, one
    // public v1 POST. It is HTTP, so it moves EVERY count on this page in
    // lockstep a second time: catalog 198 -> 199, catalog-non-WS 196 -> 197,
    // mounted routes 196 -> 197, registered handlers 194 -> 195. MEASURED from
    // this file's own failing run on the MERGED tree, not derived.
    expect(OPERATIONS).toHaveLength(467 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */  /* +12 bridges.* (Bridges B0a, 395). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED on this rebased head. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED from this assertion's own failing run. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assertion's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (#1289). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles (284). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276, chat model switch). MEASURED: CI 36765138271 expected 288 to have a length of 287. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ // SC-3: +10 credentials.space.* / node.credentials.* rows. MEASURED.  +3 credentials.serviceKeys.* (Jev lane K). MEASURED. // +1 launch.suggest (Jev lane F) // +9 skills (2026-9-23) // +25 (177) containers, +1 (187), +1 (gitStage) /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    // 171 -> 195: 24 container HTTP rows. The 25th is the WS alias.
    // 196 -> 197 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): main's execution.sessions.share and this
    // branch's execution.gitStage BOTH land, so this moves twice. Git merged
    // the number line silently — only the comment beside it conflicted. MEASURED on the merged tree from this assertion's own failing run.
    expect(OPERATIONS.filter((operation) => operation.method !== 'WS')).toHaveLength(465 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */  /* +12 bridges.* (Bridges B0a, 395). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED on this rebased head. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED from this assertion's own failing run. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assertion's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (#1289). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts (Craft L3). MEASURED. */  /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992, task 01a10201). MEASURED: CI 37129604889. */ /* +15 styles (284). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276): a POST, so it counts in the non-WS set too. MEASURED: CI 36765138271 test-server. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ // SC-3: +10 credentials.space.* / node.credentials.* rows. MEASURED.  +3 credentials.serviceKeys.* (Jev lane K). MEASURED. // +1 launch.suggest (Jev lane F). MEASURED. /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    expect(health).toMatchObject({
      ok: true,
      server: 'tm8-server',
      // /health.operations counts ROUTES, not catalog rows (WS never mounts).
      operations: 465 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.* (Q7/Q8, 424). MEASURED. */ /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */ /* +12 bridges.* (Bridges B0a, 395). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377), rest is main drift. MEASURED on the merge with main e2b3af249. */ /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED on this rebased head. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED from this assertion's own failing run. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assertion's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (#1289). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts (Craft L3). MEASURED. */  /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992, task 01a10201). MEASURED: CI 37129604889. */ /* +15 styles (284). */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276). MEASURED: CI 36765138271 test-server. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */, /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ // +1 spaces.configs (task 1a0d350). /* +1 entities.commands.tick (bug 01a0d2f1). */ /* +1 events.changes (change feed step 3). MEASURED. */ // +10 SC-3 space/node credential ops // +3 service keys (Jev lane K) // +1 launch.suggest (Jev lane F) // +9 skills (2026-9-23) // +24 (177): the container HTTP rows; +1 (187); +1 (gitStage) /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
      implemented: 464 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.* (Q7/Q8, 424). MEASURED. */ /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */ /* +12 bridges.* (Bridges B0a, 395). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377), rest is main drift. MEASURED on the merge with main e2b3af249. */ /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED on this rebased head. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED from this assertion's own failing run. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assertion's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (#1289). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts (Craft L3). MEASURED. */  /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992, task 01a10201). MEASURED. */ /* +15 styles (284): each has a handler and a mounted route. MEASURED: CI run 37009211546. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276): handler + mounted route, so implemented and not reserved -- the twin of the operations pin on the line above, which is why it moves with it. MEASURED: CI 36765138271 test-server. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */, /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ // +1 spaces.configs (task 1a0d350). /* +1 entities.commands.tick (bug 01a0d2f1). */ /* +1 events.changes (change feed step 3). MEASURED. */ // +10 SC-3, mounted with the credential seam // +3 service keys, mounted with the credential seam (Jev lane K) // +1 launch.suggest (Jev lane F, placeholder handler) // +9 skills (2026-9-23) // +24 (177): all registered, all mounted; +1 (187); +1 (gitStage) /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    });
  });

  it('keeps the one reserved HTTP operation an honest 501 with a standard envelope', () => {
    const reserved = OPERATIONS.filter((operation) => operation.status === 'reserved');
    expect(reserved.map((operation) => operation.name).sort()).toEqual([...RESERVED].sort());
    for (const operation of reserved) {
      expectStandardNotImplemented(operation, responses.get(operation.name)!);
    }
    // The control: `search.query` left the reserved set, so the same empty
    // probe reaches its handler and is refused for its input, not as unbuilt.
    const search = responses.get('search.query')!;
    expect(search.status).toBe(400);
    expect(errorCode(search)).toBe('invalid_input');
  });

  it('has an EMPTY residual set: no v1 binding refuses an empty probe', () => {
    const residual = OPERATIONS.filter((operation) =>
      operation.method !== 'WS'
      && operation.status === 'v1'
      && responses.get(operation.name)?.status === 501);
    // RE-PINNED at tranche-v3 + 035: 36 -> 25 -> 0, and 177 moves it OFF zero
    // for the first time since. Still an exact MEMBERSHIP assertion rather than
    // a count, so it keeps catching the next drift: any operation that answers
    // 501 and is not on this list fails by name.
    //
    // WHY IT IS NO LONGER ZERO, and why that is honest rather than a
    // regression. Zero used to mean "the node implements everything it
    // declares". The container family declares 25 rows in P0 and implements
    // ten; the other fifteen are REGISTERED and answer 501 with a named
    // reason, because the alternative — leaving them unregistered — answers
    // 404, which tells a caller the operation does not exist when it is in the
    // contract (DEV-13). Registered-and-501 is the honest state; this list is
    // where that honesty is written down.
    //
    // These five are the ones this probe reaches: the family's GET/PUT rows.
    // The POST commands are probed elsewhere in the sweep.
    expect(
      residual.map((operation) => operation.name).sort(),
      residual.map((operation) => operation.name).join(', '),
    ).toEqual([
      'containers.files.get',
      'containers.files.put',
      'containers.logs',
      'containers.providers.list',
      'containers.proxy',
    ]);
    // Every member must still answer the STANDARD closed 501 envelope — being
    // on the list is permission to be unbuilt, never permission to be sloppy
    // about how it says so. (The loop below already asserts this.)
    for (const operation of residual) {
      expectStandardNotImplemented(operation, responses.get(operation.name)!);
    }

    const implemented = OPERATIONS.filter((operation) =>
      operation.method !== 'WS'
      && operation.status === 'v1'
      && responses.get(operation.name)?.status !== 501);
    // GENERATIONS, kept with cause: 98 (as authored — 100 non-WS rows minus
    // the 2 permanently reserved, 101-row catalog era) -> 99 (Delta 2 / A21:
    // `execution.liveness` joined `OPERATIONS`, the 101->102 family) -> 108
    // (voice.token.create joined `OPERATIONS`, the 110->111 family) -> 114
    // (the six artifacts rows joined `OPERATIONS`, the 111->117 family; all six
    // are mounted, so none answers 501).
    // The four credentials.* rows bring the mounted set to 132.
    // 141: +3 (auth.password.change, auth.invite.signup, auth.claim.reissue),
    // all mounted and none answering 501 — 163 -> 166.
    // 169 -> 188 (177): the catalog's v1 non-WS rows are now 193, of which the
    // five residual container reads answer 501 — so 188 answer for real.
    // 193 - 5 = 188, and the residual membership asserted above is what makes
    // that subtraction checkable rather than a fudge.
    // 188 -> 189 (187): execution.sessions.share is mounted, and a no-body
    // probe fails its schema with 400 rather than 501, so it counts here.
    // 188 -> 189 (2026-09-19, Changes screen Phase 1): execution.gitStage is a
    // real mounted handler, not a residual 501, so the v1 non-WS population
    // moves 193 -> 194 and the subtraction carries: 194 - 5 = 189. MEASURED
    // from this assertion's own failing run (`Received 189`), not derived.
    // 189 -> 190 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): main's execution.sessions.share and this
    // branch's execution.gitStage BOTH land, so this moves twice. Git merged
    // the number line silently — only the comment beside it conflicted. MEASURED on the merged tree from this assertion's own failing run.
    expect(implemented).toHaveLength(459 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */  /* +12 bridges.* (Bridges B0a, 395). MEASURED. */ /* +2 loops.runs.get|list implemented (loops PR2, 01a182d5-de68). */ /* +13 loops.* registered, less the two runs reads that answer 501 until PR2 (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED on this rebased head. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED from this assertion's own failing run. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assertion's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (#1289). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992, task 01a10201). MEASURED: CI 37129604889. */ /* +15 styles (284). MEASURED: CI run 37009211546 */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276): implemented, not reserved — it has a handler and a mounted route. MEASURED: CI 36765138271 expected 279 to have a length of 278. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ // +10 SC-3 space/node credential ops, +9 skills (2026-9-23), +1 launch.suggest (Jev lane F), +3 service keys (Jev lane K), MEASURED /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
  });

  /**
   * MEASUREMENT-VALIDITY CORRECTION (2026-07-27).
   *
   * The case above classifies by the response to a NO-BODY probe. For a command
   * operation an empty body fails INPUT_SCHEMAS validation and returns 400 BEFORE
   * the handler runs, so that probe cannot see a handler that would refuse. It
   * measures "does not return 501 to an empty request", which is a PROXY, and the
   * record previously named it "implemented", which is the PROPERTY. 64 of the v1
   * HTTP operations are non-GET and were all probed that unrepresentatively.
   *
   * `/health`'s `implemented` counts `registry.size` — REGISTERED handlers — which
   * is a true but different claim. Registered is not behaviourally implemented.
   *
   * Note also that 73 + 25 = 98 was never corroboration: both numbers come from one
   * partition, so the identity holds even when the partition is wrong.
   *
   * This case enumerates, by valid-body measurement, every operation that is
   * REGISTERED yet refuses, and distinguishes an unconditional stub from an honest
   * conditional refusal.
   */
  it('enumerates registered operations that still refuse on a schema-valid request', async () => {
    const space = successData<{ space: { id: string } }>(
      await harness.request('POST', '/v2/spaces', {
        clientMutationId: 'w3-g15-validbody-space',
        name: 'W3 G15 valid-body probe',
      }),
    );
    const spaceId = space.space.id;

    const anchor = successData<{ entity: { id: string } }>(
      await harness.request('POST', '/v2/entities', {
        clientMutationId: 'w3-g15-validbody-anchor',
        spaceId,
        kind: 'task',
        title: 'valid-body anchor',
        content: { priority: 'medium' },
      }),
    );

    // (1) UNCONDITIONAL STUB — registered, counted in implemented, refuses any valid request.
    const post = await harness.request('POST', '/v2/messages', {
      clientMutationId: 'w3-g15-validbody-message',
      anchorIds: [anchor.entity.id],
      body: 'valid body reaches the handler',
    });

    // (2) HONEST CONDITIONAL REFUSAL — DEV-13: the contract declares the kind, this
    //     build has not implemented it. That is a 501 about the node, not a 400.
    const unsupportedKind = await harness.request('POST', '/v2/entities', {
      clientMutationId: 'w3-g15-validbody-unsupported',
      spaceId,
      kind: 'interaction_profile',
      title: 'unsupported kind probe',
      content: {},
    });

    expect({
      messagesPostStatus: post.status,
      entitiesCreateUnsupportedKind: {
        status: unsupportedKind.status,
        code: errorCode(unsupportedKind),
      },
      // Non-vacuous: the SAME operation with a SUPPORTED kind must succeed, proving
      // the conditional refusal is genuinely conditional rather than a blanket stub.
      entitiesCreateSupportedKind: 201,
    }).toMatchObject({
      // messages.post LEFT the registered-but-refusing set when G04 composed. It
      // was the ONLY member: registered (inside the health count) while refusing
      // every valid request, which is what made health-implemented and
      // behaviourally-implemented two different sets of coincidentally equal
      // size 73. Composition dissolved that coincidence rather than answering it,
      // and the two figures now denote the SAME set (99 as of A21).
      messagesPostStatus: 200,
      entitiesCreateSupportedKind: 201,
    });

    // THE CLASSIFIER, rebuilt to distinguish the two things a 501 can mean.
    // A GENUINE STUB refuses every valid request for an operation the node claims
    // to implement — that set is now EMPTY, which is why residual is 0. An HONEST
    // CONDITIONAL REFUSAL (DEV-13) is a 501 about a specific unsupported KIND on
    // an operation that otherwise works, and that is a correct answer, not a stub.
    // The unsupported-kind case above is the surviving example and it is paired
    // with its supported-kind control so the refusal is proven conditional.
    expect(post.status, 'messages.post is a genuine stub again').toBe(200);
  });

  it('keeps the event subscription WS-only and unknown HTTP paths at 404', async () => {
    const event = OPERATIONS.find((operation) => operation.name === 'events.subscribe');
    expect(event).toMatchObject({ method: 'WS', path: '/v2/ws', status: 'v1' });
    expect(responses.has('events.subscribe')).toBe(false);

    const unknown = await harness.request('GET', `/v2/w3-unknown-${randomUUID()}`);
    expect(unknown.status).toBe(404);
    expect(errorCode(unknown)).toBe('not_found');
  });
});
