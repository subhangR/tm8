/** Coordinator smoke test for the integration harness itself. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { assertBuilt, cli, startRealServer, type RealServer } from './harness.js';

let server: RealServer;
beforeAll(async () => { await assertBuilt(); server = await startRealServer('smoke'); }, 120_000);
afterAll(async () => { await server?.stop(); });

it('captured a coherent migration-chain bind', async () => {
  console.log(`[harness] chain bind-start ${server.bindStart.files}/${server.bindStart.digest}`);
  expect(server.bindStart.files).toBeGreaterThan(0);
  // Throws if the chain moved under this suite — see assertBindCoherent.
  await server.assertBindCoherent();
});

it('starts a real Server and reports an un-enveloped /health', async () => {
  const h = await server.health();
  expect(h.ok).toBe(true);
  expect(h.server).toBe('tm8-server');
  // 136 -> 137 (2026-08-09): execution.dispatch. NOTE this counts ROUTES, not
  // catalog rows — the catalog is 138, of which `events.subscribe` is WS and
  // never becomes an HTTP route.
  expect(h.operations).toBe(465 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED: CI 47498998116 test-cli expected 435. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (410, Bridges B0b). MEASURED on the CLI integration run (/health operations 412). */ /* +1 execution.bootState (420). MEASURED. */  /* +12 bridges.* (395). MEASURED. */ /* 381 -> 394: +13 loops.* (loops PR1, 01a182d5). The 371/378 before it were stale: main's own pin (server rolling-public /health) reads 381 since CI stopped running on 2026-10-13. MEASURED by workstream B on PR1 + PR4 (no route of PR4's), and main has changed no catalog row since. */ /* +1 chat.interrupt (#1289). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (321). MEASURED: CI 38077433007 test-cli expected 373 to be 370. */ /* +1 entities.markSeen. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles.* + identity.stylePrefs.get|set + spaces.styleDefault.get|set (284). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 node.pathGrants.list|create|revoke, node.accounts.list, identity.pathGrants.list (282, path grants). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276): POST /v2/chats/:id/model. MEASURED: CI 36766762776 test-cli expected 286 to be 285. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */) /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6) and +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4), stacked on tm8/attention-v2-integration; equals the server /health operations pin in rolling-public. MEASURED. */ /* +6 servers.* (W8, 261). MEASURED: CI 36234100715 a1 expected 259 to be 253. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* 243→246 G6 W1-server: spaces.leave + spaces.members.remove + accounts.disable (3 POST routes). MEASURED off /health: expected 246 to be 243. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b), on the merged tree. MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* 236→238 headers I4: entities.header.set (PUT) + entities.header.clear (DELETE). MEASURED off /health. */ /* 223→236 Forms W1: the thirteen forms.* routes. MEASURED off /health. */ /* 222→223 task 01a0d350: spaces.configs, one GET route. MEASURED off /health. */ /* 221→222 bug 01a0d2f1: entities.commands.tick, one POST route. MEASURED off /health. */ /* 220→221 change feed step 3: events.changes, one GET route. MEASURED off /health. */ /* 210→220 2026-09-23 SC-3: credentials.space.* (8) + node.credentials.* (2). MEASURED off /health. */ /* 207→210 2026-09-23 Jev lane K: credentials.serviceKeys.{status,put,delete}. MEASURED off /health. */ /* 206→207 2026-09-23 Jev lane F: launch.suggest (placeholder mount). MEASURED off /health. */ /* 197→206 2026-09-23: the nine skills.* routes (#647 + #649). MEASURED off /health. */ /* 196→197 2026-09-19 Changes screen Phase 1 INTEGRATED WITH main: execution.gitStage mounts one more HTTP route on top of 187’s. Both land, so this moves twice from 195. MEASURED on the MERGED tree, never hand-derived. */ /* 195→196 187: execution.sessions.share — POST /v2/entities/:id/commands/sharing, a mounted HTTP route */ /* 171→195 177: the 24 container HTTP routes — ROUTES, not catalog rows */ /* 168→171 148: spaces.workflows.* — ROUTES, not catalog rows */; // +3 W4/132 — ROUTES, not catalog rows /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
  expect(h.implemented).toBeGreaterThan(0);
  console.log(`[harness] ${server.baseUrl} operations=${h.operations} registered=${h.implemented}`);
});

it('the built CLI reaches it and honours the frozen exit table', async () => {
  const ok = await cli(['help'], server);
  expect(ok.code).toBe(0);
  const retired = await cli(['progress', 'ent_1', 'hi'], server);
  expect(retired.code).toBe(2);
  // This step ran `search query x` and expected 8 while `search.query` was
  // reserved and its command refused locally. Search is a live read now, and
  // `bridge.fetchBlob`, the row that is still reserved, has no command, so no
  // command reaches a 501 on this node through the reserved door any more.
  // The 501 -> 8 mapping keeps its unit coverage (errors.test.ts,
  // exit-codes.test.ts, client.test.ts).
  const commandless = await cli(['bridge', 'fetch-blob', 'x'], server);
  expect(commandless.code).toBe(2);
});

it('search query, once the reserved exit 8, reaches the Server and prints the contract DTO', async () => {
  // Raw HTTP for the Space only: creating one is setup, not this test's subject.
  const created = await fetch(new URL('/v2/spaces', server.baseUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: `smoke search ${randomUUID().slice(0, 8)}`, clientMutationId: randomUUID() }),
  });
  const body = (await created.json()) as { data?: { space?: { id?: string }; id?: string } };
  const spaceId = body.data?.space?.id ?? body.data?.id ?? '';
  expect(spaceId).toMatch(/^[0-9a-f-]{36}$/);

  // A Space with nothing in it: no match is a result, and exits 0.
  const searched = await cli(['search', 'query', 'x', '--space', spaceId, '--format', 'json'], server);
  expect(searched.code, searched.stderr).toBe(0);
  const dto = JSON.parse(searched.stdout) as { schemaVersion?: string; items?: unknown[]; nextCursor?: unknown };
  expect(dto.schemaVersion).toBe('tm8.search.v1');
  expect(dto.items).toEqual([]);
  expect(dto.nextCursor).toBeNull();
}, 60_000);

it('observes availability THREE-STATE and never over-claims', async () => {
  // A GET with no body reaches the handler, so this is a real observation.
  expect(await server.observe('identity.get')).toBe('available');
  // Reserved forever — 501 at the router, definitive.
  expect(await server.observe('bridge.fetchBlob')).toBe('unavailable');
  // Uncomposed — 501 at the router, definitive. This assertion previously named
  // `entityKinds.create`, and it went RED the moment tranche-v3 composed G12:
  // the row moved 'unavailable' -> 'unknown'. That red was CORRECT — the probe
  // detecting that the world changed — and it is a second, independent witness
  // to a composition otherwise measured only by /health's count.
  //
  // ⚠⚠ THE ENDANGERMENT PREDICTED IN THE COMMENT ABOVE HAS NOW HAPPENED. RECORDED
  // RATHER THAN TIDIED AWAY, because the whole point of that warning was that a
  // silent deletion here would make a real coverage loss invisible.
  //
  // This line previously asserted `presence.get` -> 'unavailable'. It was the LAST
  // live end-to-end witness in the entire CLI to the OBSERVED -> 'unavailable'
  // derivation branch. G10 has now composed `presence.get`, so it answers
  // 'available' and the assertion went red — not because anything broke, but
  // because its subject was FIXED.
  //
  // WHAT IS PERMANENTLY LOST: no v1 operation can exercise the observed branch of
  // the DERIVATION any more. The only row still answering 501 is the
  // permanently reserved one (two when this was written; `search.query` has since
  // shipped), and `resolveAvailability` short-circuits on the CONTRACT source
  // before observation is ever consulted for it. Nothing will ever go red about
  // this again.
  //
  // THE CLAIM IS THEREFORE SPLIT, because neither half can carry it alone:
  //   1. WIRING, still provable end-to-end and asserted below: a real 501 from a
  //      real Server does reach `observe()` and is classified 'unavailable'. The
  //      reserved row proves the transport->classification link survives.
  //   2. PRECEDENCE (observed -> 'unavailable' on a v1 row): unit coverage ONLY,
  //      in discovery-availability.test.ts, which drives the ledger directly.
  // The archived witness — captured before G10 landed, and now unreproducible by
  // anyone — is preserved verbatim in W4-CLI-IMPLEMENTATION-EVIDENCE.md §11.4.
  //
  // `presence.get` composing is asserted POSITIVELY so this transition is a fact
  // in the suite rather than a deletion in a diff.
  expect(await server.observe('presence.get')).toBe('available');
  // Two REGISTERED command handlers. An empty body fails input validation BEFORE
  // the handler runs, so the only honest answer for both is 'unknown' — never
  // 'available'. A boolean version of this probe reported a registered operation
  // as implemented, which is the defect the three-state API exists to prevent.
  //
  // HISTORICAL NOTE, kept because the comment would otherwise become a lie:
  // until tranche-v3, `messages.post` was an unconditional 501 STUB while
  // `spaces.create` was live, and this pair demonstrated that a stub and a live
  // handler are INDISTINGUISHABLE from an invalid body. `messages.post` is now the
  // real G04 handler, so that specific demonstration is no longer reproducible
  // here — there is no stub left to contrast against. The indistinguishability
  // claim now rests on unit coverage, not on this line.
  expect(await server.observe('messages.post')).toBe('unknown');
  expect(await server.observe('spaces.create')).toBe('unknown');
});
