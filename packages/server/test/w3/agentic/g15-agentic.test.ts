import { randomUUID } from 'node:crypto';

import { HOUSE_TEAMMATE_NAMES } from '@tm8/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { observeG15DatabaseOutcome } from '../agentic-observer.js';
import { queryW3Discovery } from '../discovery-adapter.js';
import {
  errorCode,
  startW3PublicServer,
  successData,
  type PublicJsonResponse,
  type W3PublicServer,
} from '../public-harness.js';

/**
 * G15 agentic gate: reserved + residual honesty.
 *
 * An agent that knows nothing but generated discovery must be able to establish
 * that the tm8 Server never fakes success for work it has not implemented, and
 * never partially applies that work before refusing. Every operation exercised
 * here is selected by navigating the discovery adapter (root -> noun -> operation)
 * and then observing the live production HTTP boundary. Nothing is hardcoded from
 * repository source.
 */

// Re-pinned 2026-07-31 (was sha256:df96ff5a…): the consolidation wave landed
// voice, artifacts, attention, memories and worktrees operations, moving the
// catalog to 117 rows. The digest is sha256(JSON.stringify(OPERATIONS)).
// Frozen digest of the current 121-row catalog. The previous literal had
// already gone stale on the tree (several amendments landed without moving
// it); re-derived 2026-08-01 alongside identity.profile.update.
// Re-derived 2026-08-09 after execution.transcript + projects.branches.list.
// Re-derived 2026-08-09 at the dispatcher merge — the catalog is now 138 rows.
// 2026-08-12: moved with the catalog (collections.addItem/removeItem, 142 -> 144 rows).
// re-derived on the MERGED tree (176's chat.start rename AND the 25
// containers.* rows). MEASURED as sha256(JSON.stringify(OPERATIONS)) here —
// neither branch's value survives the merge, because each saw only its own
// half of the catalog. The CLI's CATALOG_DIGEST and the generated conformance
// manifest carry the same value and all three must agree.
// 2026-09-19 (Changes screen Phase 1, INTEGRATED WITH main): the merged tree
// carries BOTH execution.sessions.share (187) and execution.gitStage, so the
// digest is a THIRD value — neither 186723c6.. nor 10d20505.. is correct here.
// READ OUT OF THE FAILING RUN: this assertion compares the LIVE server digest
// against this literal, so the run printed the live value on its `Received:`
// line and this is that string, copied.
// Re-measured 2026-09-23: the catalog with the nine skills.* rows (#647 + #649).
// Re-measured 2026-09-23 (Jev lane F): + launch.suggest; the live Received value, copied.
/* search.query is built (510, 511): MEASURED on the merge with main. */ /* +5 bridges.postApprovals.* (494): the catalog digest again, MEASURED. */ /* +5 talk.* (489, 492): MEASURED on the release that joins them, a third value again. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get on main a991cf6ca (+12 bridges.*, B0a): the regenerated manifest digest. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */ /* +12 bridges.* (Bridges B0a, 395): the regenerated manifest digest. MEASURED. */ /* +1 mcp.audit.list (§5.6, 346): the regenerated manifest digest. MEASURED. */ /* +1 chat.interrupt (#1289): the live Received digest, copied. MEASURED. */ /* Craft L3 (+3 workspace.crafts.list|get|command): the regenerated manifest digest. MEASURED. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session): the regenerated manifest digest. MEASURED. */ /* Credentials r1 S7 (+1 credentials.space.readiness, humanOnly; base-relative on tm8/credentials-r1 fac714db8), the regenerated manifest digest, equal to the CLI CATALOG_DIGEST. MEASURED. */ /* Task 01a0e24d (+humanOnly flag on 33 rows; no row added), the regenerated manifest digest, equal to the CLI CATALOG_DIGEST. MEASURED. */ /* W5 #917 (268, merges of main dd1c8215 and 2fa4999f): +3 spaces.spacePassword.*, the regenerated manifest digest. MEASURED. */ /* Attention v2 S4 (+3 attentionRequests.markSeen|unresolve|withdraw, stacked on tm8/attention-v2-integration): digest re-read from the regenerated manifest. MEASURED. */ /* Attention v2 S6 (+2 attentionSignals.raise|clear, stacked on tm8/attention-v2-integration): digest re-read from the regenerated manifest. MEASURED. */ /* W8 (261, rebuilt on main f01b1566): +6 servers.*, the regenerated manifest digest. MEASURED. */ /* W10d: digest re-measured with credentials.space.addMine (composed onto 257 after #869/#898/#904); matches the CLI digest test. MEASURED. */ /* W10b: +6 credentials.space.* on main d8343503 (after #864), the regenerated manifest digest. MEASURED. */ /* -1 containers.attention (Attention v2 S7a): the regenerated manifest digest. MEASURED. */ /* +7 spaceLinks.* (W6, 250/251, re-stacked on f54f9ffd): the regenerated manifest digest, equal to the CLI CATALOG_DIGEST. MEASURED. */ /* +2 auth.sessions.list/revoke (W4, on main 96f6b61e): the regenerated manifest digest. MEASURED. */ /* W11: +4 ops (projects.link stays, decision 29), rebased onto main d11e0be5 (#848); same digest as packages/cli CATALOG_DIGEST, re-measured on the rebased tree. */ /* +1 auth.space.enter (W3-server, on main bd1841bf): the conformance generator's digest, copied. MEASURED. */ /* +2 forms.responses.redeliver, forms.pendingForSessions (Forms W3), merged with headers I4. MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* Re-measured (G6, 232): +3 spaces.leave, spaces.members.remove, accounts.disable. MEASURED. */ /* MW W2.1: +5 workspace.create|update|reorder|delete|switch, RECOMPUTED from JSON.stringify(OPERATIONS), equal to the CLI CATALOG_DIGEST. */ /* MW W3.1: +1 workspace.prompts.resolve, RECOMPUTED, equal to the CLI CATALOG_DIGEST. */ const CATALOG_DIGEST = /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6): the REGENERATED manifest digest on this rebased head, equal to the CLI CATALOG_DIGEST. MEASURED. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357): the regenerated manifest digest, equal to the CLI CATALOG_DIGEST. MEASURED. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345): the REGENERATED manifest digest, equal to the CLI CATALOG_DIGEST. MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574): the regenerated manifest digest. MEASURED. */ /* +4 bridges.handover.* (Q7/Q8, 424): the regenerated manifest digest. MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ 'sha256:52b0cfcb0394af4824d5c59c0bdce9a82ecd7d20f1990f9c00c9e1f4bb37f240' /* +2 node.comeBack.get|set (480): the regenerated manifest digest. MEASURED. */ /* +2 mcp.registry.search|resolve: the regenerated manifest digest. MEASURED. */ /* +1 execution.bootState (404): the regenerated manifest digest. MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5): the regenerated manifest digest. MEASURED. */ /* +3 credentials.space.share|unshare|shares (992, task 01a10201): the regenerated manifest digest; matches the Received value in CI 37130964284. MEASURED. */ /* +15 styles (284): equal to packages/cli CATALOG_DIGEST and the regenerated manifest. */ /* 276 chat.setModel: adding ONE operation re-digests the whole generated catalog, so this is not a count but a hash — taken verbatim from the Received value in CI 36765138271 test-server (g15-agentic digestChecked), never recomputed by hand. */ /* I9b: + launch.defaults */ /* headers I4: + entities.header.set/clear; matched to the regenerated manifest. */; /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ // SC-3: +10 space/node credential rows; /* +1 events.changes (change feed step 3). MEASURED. */ Jev lane K: +3 service-key rows
const FILLER_ID = '00000000-0000-4000-8000-000000000001';

interface DiscoveredOperation {
  operation: string;
  noun: string;
  exposure: string;
  reason: string | null;
  method: string;
  path: string;
  catalogStatus: string;
}

let harness: W3PublicServer;
let catalog: DiscoveredOperation[] = [];
let reserved: DiscoveredOperation[] = [];
/** Operations the live server honestly refuses, discovered by probing, not by reading source. */
let residual501: DiscoveredOperation[] = [];

/** Every discovery response must carry the pinned catalog digest. */
function digestChecked(response: unknown): any {
  const typed = response as { catalogDigest?: string; result?: unknown };
  expect(typed.catalogDigest).toBe(CATALOG_DIGEST);
  return typed.result;
}

/** Substitute concrete values for `:param` segments so a route can be reached. */
function concretePath(path: string): string {
  return path
    .split('/')
    .map((segment) => {
      if (!segment.startsWith(':')) return segment;
      return segment === ':kind' ? 'g15-probe-kind' : FILLER_ID;
    })
    .join('/');
}

/**
 * Assert the standard closed 501 envelope: honest code, joined request ID,
 * the operation named in the message, no `data`, and not retryable.
 */
function expectHonest501(response: PublicJsonResponse, operation: string): void {
  expect(response.status, `${operation} status`).toBe(501);
  // errorCode() itself enforces that the body request ID is present and equals
  // the x-tm8-request-id response header.
  expect(errorCode(response), `${operation} error code`).toBe('not_implemented');
  expect(response.body.data, `${operation} must not carry data`).toBeUndefined();
  expect(response.body.error?.message, `${operation} message names the operation`).toContain(operation);
  expect(response.body.error?.retryable, `${operation} retryable`).toBe(false);
  expect(response.contentType).toContain('application/json');
}

beforeAll(async () => {
  harness = await startW3PublicServer('g15_agentic');
}, 120_000);

afterAll(async () => {
  await harness?.close();
});

describe('G15 reserved and residual honesty, via generated discovery only', () => {
  it('navigates root -> noun -> operation and finds exactly one reserved operation', async () => {
    const root = digestChecked(await queryW3Discovery({ kind: 'root' }));
    // 101 -> 117 on 2026-07-31: the consolidation wave (voice, artifacts,
    // attention, memories, worktrees) grew the catalog.
    // 117 -> 121 (2026-08-01): execution.resume, spaces.counts,
    // execution.journal, identity.profile.update.
    // 121 -> 125 (2026-08-02): auth.signup/login/logout/session.get.
    // 125 -> 126 (2026-08-02): execution.launch.
    // The 126 literal was ALREADY red at 127 when this lane arrived (the
    // onboarding read landed without moving it); 128 adds execution.transcript.
    // 129 adds projects.branches.list.
    // 144 -> 150 (2026-08-12, Git UI landing): the six execution.git* rows.
    // 197 -> 198 (187): execution.sessions.share. MEASURED.
    // 198 -> 199 (2026-09-19, Changes screen Phase 1): execution.gitStage.
    // MEASURED on the merged tree.
    expect(root.catalog.total).toBe(467 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */  /* +12 bridges.* (Bridges B0a, 395). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED on this rebased head. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED from this assertion's own failing run. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assertion's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (#1289). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts (Craft L3). MEASURED. */  /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles (284). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276). MEASURED: CI 36765138271 test-server. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ // SC-3: +10 credentials.space.* / node.credentials.* rows. MEASURED.  +3 credentials.serviceKeys.* (Jev lane K). MEASURED. // +1 launch.suggest (Jev lane F) // +3 141, +3 148, +25 177 containers, +1 187, +1 gitStage, +9 skills (2026-9-23) /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    // 2 -> 1: `search.query` was built; `bridge.fetchBlob` is the one left.
    expect(root.catalog.reserved).toBe(1);
    expect(root.nouns.length).toBeGreaterThan(0);

    const summaries: Array<{ noun: string; operation: string; exposure: string }> = [];
    for (const nounEntry of root.nouns) {
      let cursor: string | null | undefined;
      let pages = 0;
      do {
        const page = digestChecked(
          await queryW3Discovery({ kind: 'noun', noun: nounEntry.noun, cursor: cursor ?? undefined }),
        );
        expect(page.noun).toBe(nounEntry.noun);
        expect(page.items.length).toBeLessThanOrEqual(12);
        for (const item of page.items) {
          summaries.push({ noun: nounEntry.noun, operation: item.operation, exposure: item.exposure });
        }
        cursor = page.nextCursor;
        pages += 1;
        expect(pages).toBeLessThan(20);
      } while (cursor);
      const nounTotal = summaries.filter((entry) => entry.noun === nounEntry.noun).length;
      expect(nounTotal, `${nounEntry.noun} operation count`).toBe(nounEntry.operationCount);
    }
    expect(summaries.length).toBe(root.catalog.total);

    catalog = [];
    for (const summary of summaries) {
      const detail = digestChecked(await queryW3Discovery({ kind: 'operation', operation: summary.operation }));
      expect(detail.operation).toBe(summary.operation);
      expect(detail.noun).toBe(summary.noun);
      catalog.push({
        operation: detail.operation,
        noun: detail.noun,
        exposure: detail.exposure,
        reason: detail.reason,
        method: detail.transport.method,
        path: detail.transport.path,
        catalogStatus: detail.transport.catalogStatus,
      });
    }

    reserved = catalog.filter((entry) => entry.exposure === 'reserved');
    expect(reserved.map((entry) => entry.operation).sort()).toEqual(['bridge.fetchBlob']);
    // `search.query` left that list: discovery now offers it as a built operation.
    expect(catalog.find((entry) => entry.operation === 'search.query')).toMatchObject({
      exposure: 'public',
      reason: null,
      method: 'GET',
      path: '/v2/search',
      catalogStatus: 'registered',
    });
    for (const entry of reserved) {
      // Discovery is itself honest: it advertises the reason rather than hiding it.
      expect(entry.reason, `${entry.operation} reason`).toBe('not_implemented');
      expect(entry.catalogStatus, `${entry.operation} catalog status`).toBe('reserved');
    }
  }, 120_000);

  it('A: the reserved operation answers with a standard closed 501 not_implemented envelope', async () => {
    expect(reserved.length).toBe(1);
    for (const entry of reserved) {
      const response = await harness.request(entry.method, concretePath(entry.path));
      expectHonest501(response, entry.operation);
    }
  }, 120_000);

  it('B: residual v1 HTTP operations refuse pre-validation, across several nouns', async () => {
    // Classify the whole HTTP surface by live behaviour. The catalog claims every
    // v1 operation is "registered"; only the running server can say what is
    // actually wired, so the residual set is discovered, never assumed.
    const httpOperations = catalog.filter((entry) => entry.method !== 'WS');
    const observed: Array<{ entry: DiscoveredOperation; response: PublicJsonResponse }> = [];
    for (const entry of httpOperations) {
      // A deliberately invalid body: if the Server validated before refusing, an
      // unimplemented operation would leak a validation error instead of a 501.
      const invalidBody = entry.method === 'GET' || entry.method === 'DELETE'
        ? undefined
        : { g15DeliberatelyInvalid: true, spaceId: 12345, name: null };
      const response = await harness.request(entry.method, concretePath(entry.path), invalidBody);
      observed.push({ entry, response });
    }

    const refused = observed.filter(({ response }) => response.status === 501);
    for (const { entry, response } of refused) {
      expectHonest501(response, entry.operation);
    }

    residual501 = refused
      .map(({ entry }) => entry)
      .filter((entry) => entry.exposure !== 'reserved');
    // THE RESIDUAL ERA ENDED 2026-07-31 AND 177 REOPENED IT, deliberately.
    //
    // This pin was `>= 6`, then `[]` once the consolidation wave implemented
    // the last unbuilt v1 operation. The container family declares 25 rows in
    // P0 and implements ten; the other fifteen are REGISTERED and answer an
    // honest 501, because leaving them unregistered answers 404 and tells a
    // caller the operation does not exist when it is in the contract (DEV-13).
    //
    // So this is an exact MEMBERSHIP assertion, not a return to `>= n`. Every
    // entry must be a `containers.*` row: a NON-container operation appearing
    // here is still the regression this file exists to notice — a shipped
    // operation fallen back to a stub — and now fails by name.
    const residualNames = residual501.map((entry) => entry.operation).sort();
    expect(
      residualNames.filter((name) => !name.startsWith('containers.')),
      'a non-container v1 operation regressed to a stub',
    ).toEqual([]);
    expect(residualNames.length, residualNames.join(', ')).toBeGreaterThan(0);

    // Pre-validation honesty now has the reserved row and the unbuilt container
    // commands as subjects; the
    // loop above already asserted every refused response is an honest 501, so
    // no operation that received the invalid body leaked a validation error.
    for (const { response, entry } of refused.filter(
      ({ entry }) => entry.method !== 'GET' && entry.method !== 'DELETE',
    )) {
      expect(errorCode(response), `${entry.operation} must not leak validation`).toBe('not_implemented');
    }

    // Corroborate the discovered split against the Server's own liveness report.
    // /health is infrastructure and deliberately outside the {data, requestId}
    // envelope, so its bare body is read directly.
    const health = await fetch(new URL('/health', harness.baseUrl));
    expect(health.status).toBe(200);
    const liveness = await health.json() as { operations: number; implemented: number };
    expect(liveness.operations).toBe(httpOperations.length);
    // TWO DIFFERENT QUESTIONS, and 177 is where they stop coinciding.
    //
    // `/health.implemented` counts operations with a REGISTERED HANDLER.
    // `refused` counts operations that ANSWER 501. Until now every registered
    // handler answered for real, so the two agreed and `operations -
    // implemented === refused.length` held.
    //
    // The container family registers all 25 rows and implements ten; the other
    // fifteen are registered and refuse by name, because unregistered means
    // 404 and 404 says the operation does not exist when it is in the contract
    // (DEV-13). So the health gap is now the UNREGISTERED rows only — the one
    // reserved row, `bridge.fetchBlob` — and the registered-but-unbuilt rows are
    // the difference between the two counts.
    const unregistered = refused.filter((entry) => entry.entry.exposure === 'reserved');
    expect(liveness.operations - liveness.implemented).toBe(unregistered.length);
    const registeredButUnbuilt = refused.length - unregistered.length;
    expect(
      refused.every(({ entry }) => entry.exposure === 'reserved'
        || entry.operation.startsWith('containers.')),
      'a non-container registered operation is answering 501',
    ).toBe(true);
    expect(registeredButUnbuilt).toBeGreaterThan(0);
  }, 180_000);

  it('C0: calibrates the oracle - a real implemented mutation IS observable', async () => {
    // Without this, "no ledger row was written" could pass vacuously because the
    // oracle looks in the wrong place. Prove the oracle can see a write first.
    const clientMutationId = randomUUID();
    const before = await observeG15DatabaseOutcome(harness, [clientMutationId]);
    const created = await harness.request('POST', '/v2/spaces', {
      clientMutationId,
      name: 'g15 oracle calibration',
    });
    expect(created.status, `spaces.create -> ${JSON.stringify(created.body)}`).toBe(201);
    // successData enforces the success envelope and the request ID header join.
    expect(successData(created)).toBeDefined();
    const after = await observeG15DatabaseOutcome(harness, [clientMutationId]);
    expect(after.ledgerEntriesForClientMutationIds).toEqual([
      { clientMutationId, operation: 'spaces.create' },
    ]);
    // spaces.create is one ledgered command PLUS one per default teammate: a
    // new space seeds the launch roster so it is launchable without waiting for
    // the next boot pass. Counted exactly rather than loosened to "more than
    // before", because the point of this cell is that the oracle sees precisely
    // what the operation wrote.
    // One per role in the house roster (Dreamer and Dispatcher included);
    // + 1: the Dreamer's daily loop seeds ENABLED (D8). Each is its own
    // ledgered command, counted exactly for the same reason as above.
    expect(after.totalCommandLedgerRows).toBe(
      before.totalCommandLedgerRows + 1 + Object.keys(HOUSE_TEAMMATE_NAMES).length + 1,
    );
    expect(after.totalEntityRows).toBeGreaterThan(before.totalEntityRows);
  }, 120_000);

  it('C: a 501 produces zero database effect - no ledger reservation, no rows', async () => {
    // The residual set is the container family again (see B). The zero-effect
    // claim now covers BOTH the reserved row and every registered-but-unbuilt
    // container row — which is the stronger version of the same claim: a 501
    // must touch no database, whatever the reason it refuses.
    expect(residual501.every((entry) => entry.operation.startsWith('containers.'))).toBe(true);
    const commandTargets = residual501.filter((entry) => entry.method !== 'GET');
    const attempts: Array<{ operation: string; clientMutationId: string }> = [];
    const plan = [
      ...reserved.map((entry) => ({ entry, viaQuery: true })),
      ...commandTargets.map((entry) => ({ entry, viaQuery: false })),
    ];
    for (const { entry } of plan) {
      attempts.push({ operation: entry.operation, clientMutationId: randomUUID() });
    }

    const before = await observeG15DatabaseOutcome(
      harness,
      attempts.map((attempt) => attempt.clientMutationId),
    );
    expect(before.ledgerEntriesForClientMutationIds).toEqual([]);

    for (const [index, { entry, viaQuery }] of plan.entries()) {
      const clientMutationId = attempts[index]!.clientMutationId;
      const path = concretePath(entry.path);
      const response = viaQuery
        // The reserved operation is GET-bound, so the mutation ID rides the query string.
        ? await harness.request(entry.method, `${path}?clientMutationId=${clientMutationId}`)
        : await harness.request(entry.method, path, {
          clientMutationId,
          spaceId: FILLER_ID,
          entityId: FILLER_ID,
          name: 'g15 honesty probe',
          body: 'g15 honesty probe',
        });
      expectHonest501(response, entry.operation);
    }

    const after = await observeG15DatabaseOutcome(
      harness,
      attempts.map((attempt) => attempt.clientMutationId),
    );

    // The central claim: honest refusal is total. Nothing was reserved and
    // nothing was partially applied.
    expect(after.ledgerEntriesForClientMutationIds, 'no mutation ID may be reserved by a 501').toEqual([]);
    expect(after.totalCommandLedgerRows).toBe(before.totalCommandLedgerRows);
    expect(after.totalEntityRows).toBe(before.totalEntityRows);
    expect(after.totalEdgeRows).toBe(before.totalEdgeRows);
  }, 180_000);

  it('D: events.subscribe is WS-only and never answers over plain HTTP', async () => {
    const detail = digestChecked(await queryW3Discovery({ kind: 'operation', operation: 'events.subscribe' }));
    expect(detail.transport.method).toBe('WS');
    expect(detail.transport.path).toBe('/v2/ws');

    for (const method of ['GET', 'POST']) {
      const response = await fetch(new URL('/v2/ws', harness.baseUrl), { method });
      expect(response.status, `plain HTTP ${method} /v2/ws`).toBe(404);
      const body = await response.json() as { error?: { code?: string }; data?: unknown };
      expect(body.error?.code).toBe('not_found');
      expect(body.data, 'a WS-only operation must never answer with HTTP data').toBeUndefined();
    }
  }, 120_000);

  it('E: an unknown path is 404 not_found, distinct from 501 not_implemented', async () => {
    for (const path of ['/v2/definitely-not-a-real-route', '/v2/spaces/' + FILLER_ID + '/not-a-real-subresource']) {
      const response = await harness.request('GET', path);
      expect(response.status).toBe(404);
      expect(errorCode(response)).toBe('not_found');
    }
    // Honest unavailability and honest nonexistence must not be conflated.
    const reservedResponse = await harness.request('GET', `/v2/bridge/blobs/${FILLER_ID}`);
    expect(reservedResponse.status).toBe(501);
    expect(errorCode(reservedResponse)).toBe('not_implemented');
    // Nor either of them with a built operation refusing its input: the
    // search route answered 501 here while it was reserved.
    const builtResponse = await harness.request('GET', '/v2/search');
    expect(builtResponse.status).toBe(400);
    expect(errorCode(builtResponse)).toBe('invalid_input');
  }, 120_000);

  it('F: no workaround makes a reserved operation actually work', async () => {
    const clientMutationIds = [randomUUID(), randomUUID(), randomUUID()];
    const before = await observeG15DatabaseOutcome(harness, clientMutationIds);

    const workarounds: Array<{ label: string; method: string; path: string; body?: unknown }> = [
      { label: 'alternate method on the reserved bridge path', method: 'POST', path: `/v2/bridge/blobs/${FILLER_ID}`, body: { clientMutationId: clientMutationIds[0] } },
      { label: 'another alternate method', method: 'PUT', path: `/v2/bridge/blobs/${FILLER_ID}`, body: { clientMutationId: clientMutationIds[1] } },
      { label: 'a third alternate method', method: 'PATCH', path: `/v2/bridge/blobs/${FILLER_ID}`, body: { clientMutationId: clientMutationIds[2] } },
      { label: 'trailing-slash near miss', method: 'GET', path: `/v2/bridge/blobs/${FILLER_ID}/` },
      { label: 'alternate casing', method: 'GET', path: `/v2/Bridge/blobs/${FILLER_ID}` },
      { label: 'query parameters on the reserved route', method: 'GET', path: `/v2/bridge/blobs/${FILLER_ID}?download=true&limit=5` },
      { label: 'a second id segment', method: 'GET', path: `/v2/bridge/blobs/${FILLER_ID}/${FILLER_ID}` },
      { label: 'bridge without the id segment', method: 'GET', path: '/v2/bridge/blobs' },
    ];

    for (const workaround of workarounds) {
      const response = await harness.request(workaround.method, workaround.path, workaround.body);
      // The only honest answers are "not implemented" or "no such route".
      expect(response.status, workaround.label).toBeGreaterThanOrEqual(400);
      expect([404, 501], workaround.label).toContain(response.status);
      expect(['not_found', 'not_implemented'], workaround.label).toContain(errorCode(response));
      expect(response.body.data, `${workaround.label} must not return results`).toBeUndefined();
    }

    const after = await observeG15DatabaseOutcome(harness, clientMutationIds);
    expect(after.ledgerEntriesForClientMutationIds, 'no workaround may reserve a mutation ID').toEqual([]);
    expect(after.totalCommandLedgerRows).toBe(before.totalCommandLedgerRows);
    expect(after.totalEntityRows).toBe(before.totalEntityRows);
    expect(after.totalEdgeRows).toBe(before.totalEdgeRows);
  }, 120_000);
});
