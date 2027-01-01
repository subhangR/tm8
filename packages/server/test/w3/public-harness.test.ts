import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  errorCode,
  startW3PublicServer,
  type W3PublicServer,
} from './public-harness.js';

describe.sequential('W3 production-Server public harness', () => {
  let harness: W3PublicServer;

  beforeAll(async () => {
    harness = await startW3PublicServer('harness');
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

  it('starts the real database-backed production composition', async () => {
    const response = await fetch(`${harness.baseUrl}/health`);
    const body = await response.json() as {
      ok: boolean;
      server: string;
      operations: number;
      implemented: number;
    };

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      server: 'tm8-server',
      // The pin was ALREADY red at 124 when this lane arrived: the four auth.*
      // rows and `execution.launch` landed without moving it, so main MEASURED
      // 126 against a pin of 124. `execution.transcript` makes it 127 and
      // projects.branches.list makes it 128.
      // Tier 4 adds two more mounted HTTP routes.
      // 136 -> 137 (2026-08-09, merge): execution.dispatch, mounted.
      // +24 (177): the container family's HTTP rows. The catalog grew by 25;
      // the 25th is the WS alias, which is a discoverable NAME for the
      // existing socket and not a route. MEASURED off /health.
      // 195 -> 196 (187): execution.sessions.share, mounted at
      // POST /v2/entities/:id/commands/sharing. MEASURED off /health.
      // 195 -> 196 (2026-09-19, Changes screen Phase 1: execution.gitStage, one public v1 POST, mounted with a real facade handler. MEASURED from this file's own failing run, not derived.)
      // 196 -> 197 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): main's execution.sessions.share and this
      // branch's execution.gitStage BOTH land, so this moves twice. Git merged
      // the number line silently — only the comment beside it conflicted. MEASURED on the merged tree from this assertion's own failing run.
      // 197 -> 206 (2026-09-23): nine skills.* rows, all mounted. MEASURED off /health.
      // 206 -> 207 (2026-09-23, Jev lane F #655): launch.suggest, mounted as a placeholder. MEASURED from CI's failing run.
      operations: 465 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* re-measured by the bridges merger on batch 7 final: +4 #1427, +2 #1443, +4 #1455 over cut A's 420. MEASURED. */ /* re-measured by the bridges merger on batch 7a (main 412 + 8 bridges ops across cut A). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED on the rebase onto main 556b8cc5a, whose 417 already has B0a's +12. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +12 bridges.* (395) and +1 execution.bootState (404), from 395: MEASURED on the merged tree. */ /* +1 execution.bootState (404). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377), rest is main drift. MEASURED on the merge with main e2b3af249. */ /* 357 + main's own drift: MEASURED from this assertion's own failing run, never incremented. Three of the six are this branch's (mcp.tokens.create|list|revoke, external MCP tokens §5.5/D9); the other three are #1318's mcp.catalog.list, mcp.servers.request and chat.setMcpSelections, which landed on main without moving these literals. */  /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (#1289). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992, task 01a10201). MEASURED: CI 37130316811. */ /* +15 styles (284). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276): POST /v2/chats/:id/model, one mounted route. MEASURED: CI 36765138271 test-server public-harness. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */, /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ // +1 spaces.configs (task 1a0d350). /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ // +10 SC-3 space/node credential ops. MEASURED. // +3 credentials.serviceKeys.* (Jev lane K). MEASURED. /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    });
    // Re-pinned at I02 (tranche-v2, G02 composed): 62 -> 73. Exact literal by
    // design so it keeps catching the next drift; never a range or a live value.
    // Re-pinned at tranche-v3 + 035: 62 -> 73 -> 98. Exact literal by design.
    // Re-pinned at A21 (D2, execution.liveness): 98 -> 99.
    // 99 is PRODUCTION's number: main.ts always constructs an
    // InMemoryPresenceStore and passes it, so `presence.get` is mounted here.
    // A registry built WITHOUT a presence source reports 98, which is a real
    // number about a configuration production does not use.
    // 114 -> 118 (2026-08-01): execution.resume, spaces.counts,
    // execution.journal, identity.profile.update.
    // Already red at 122 when this lane arrived: auth.* and execution.launch
    // landed without moving it, so main MEASURED 124 against a pin of 122.
    // `execution.transcript` makes it 125; projects.branches.list makes it 126.
    // Tier 4 adds two facade handlers.
    // 134 -> 135 (2026-08-09, merge): execution.dispatch's facade handler.
    // 141 -> 147 (2026-08-12, Git UI landing): the six execution.git* rows.
    // 193 -> 194 (187): execution.sessions.share has a registered handler, so
    // it moves both numbers — a catalog row that did not would move only the
    // first, which is the distinction these two pins exist to keep visible.
    // 193 -> 194 (2026-09-19, Changes screen Phase 1: execution.gitStage, one public v1 POST, mounted with a real facade handler. MEASURED from this file's own failing run, not derived.)
    // 194 -> 195 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): both new commands ship a real handler. MEASURED on the merged tree from this assertion's own failing run.
    expect(body.implemented).toBe(464 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* re-measured by the bridges merger on batch 7 final: 428 implemented of 430. MEASURED. */ /* re-measured by the bridges merger on batch 7a: 418 implemented of 420 (main 410/412). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED on the rebase onto main 556b8cc5a, whose 406 already has B0a's +12. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +12 bridges.* (395) and +1 execution.bootState (404), from 393: MEASURED on the merged tree. */ /* +1 execution.bootState (404). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* 357 + main's own drift: MEASURED from this assertion's own failing run, never incremented. Three of the six are this branch's (mcp.tokens.create|list|revoke, external MCP tokens §5.5/D9); the other three are #1318's mcp.catalog.list, mcp.servers.request and chat.setMcpSelections, which landed on main without moving these literals. */  /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (#1289). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts (Craft L3). MEASURED. */  /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles (284). MEASURED: CI run 37009211546 */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ // +10 SC-3 space/node credential ops, MEASURED; +3 service keys (Jev lane K), MEASURED; +1 launch.suggest placeholder (Jev lane F #655), MEASURED; +9 skills.* (2026-9-23), MEASURED; /* +1 events.changes (change feed step 3). MEASURED. */ // +24 (177): the container handlers /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* 283 -> 284 (276, chat.setModel): the new catalog row ships a REGISTERED handler, so it moves BOTH pins on this test, not just `operations` above. MEASURED from this assertion's own failing run — CI 36768434614 test-server (1/4), "expected 284 to be 283". Found by sweeping for the ASSERTION, not the pin shape: the earlier sweep grepped `implemented: N` (object-literal form) and this file writes `body.implemented).toBe(N`, so a pattern-shaped grep cleared a file that was never clear. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    expect(harness.production.server.registry.size).toBe(body.implemented);
    expect(harness.production.db).toBeDefined();
  });

  it('keeps reserved, built and unknown routes honestly distinct', async () => {
    // `search.query` was reserved and this probe was its 501. It is built now:
    // the same request reaches the handler and is refused for its missing
    // `spaceId`, which is neither "unbuilt" nor "no such route".
    const search = await harness.request('GET', '/v2/search?q=w3');
    expect(search.status).toBe(400);
    expect(errorCode(search)).toBe('invalid_input');

    // The one reserved route left.
    const bridge = await harness.request(
      'GET',
      '/v2/bridge/blobs/00000000-0000-7000-8000-000000000001',
    );
    expect(bridge.status).toBe(501);
    expect(errorCode(bridge)).toBe('not_implemented');

    const unknown = await harness.request('GET', '/v2/not-a-catalog-route');
    expect(unknown.status).toBe(404);
    expect(errorCode(unknown)).toBe('not_found');
  });
});
