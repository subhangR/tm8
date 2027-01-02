/**
 * W5 Duo C — THE SCHEMA-VALID SWEEP OF ALL 98 v1 NON-WS OPERATIONS.
 *
 * The instrument the program specified and never built. For each operation it
 * sends a body that PASSES that operation's `INPUT_SCHEMAS` entry (or no body
 * where it has none) and records whether the response came from the HANDLER or
 * from the ROUTER.
 *
 * ── WHAT MAKES THE HANDLER/ROUTER ATTRIBUTION SOUND ────────────────────────
 * `src/http/server.ts` runs, in this order:
 *   :163-164  handler = registry.get(opName);  if (!handler) throw notImplemented(opName)
 *   :166-167  schema  = INPUT_SCHEMAS[opName]; input = schema ? validate(...) : body
 *   :182      result  = await handler(ctx)
 *
 * Both a router 501 and a handler 501 arrive on the wire as
 * `not_implemented`. They are told apart WITHOUT parsing the message, by
 * reading the live registry in-process: if `registry.has(op)` is true, the
 * `:164` branch provably cannot have fired, so any 501 observed came from
 * `:182`. The message is recorded as corroboration, never as the discriminator
 * — the router's text (`errors.ts:138`) and a handler's text are similar enough
 * that a string comparison is the wrong instrument.
 *
 * ── WHAT THIS SWEEP CAN BE SATISFIED BY, AND WHAT IT CANNOT ────────────────
 * It establishes HANDLER REACH: that the request got past `:166` and executed
 * handler code. It does NOT establish that the operation is correct, that its
 * happy path works, or that it writes anything. A 404 against a nonexistent
 * entity id is a full pass HERE — the handler ran, reasoned about the input, and
 * answered — and is not evidence about anything else.
 *
 * It also does NOT establish "not a stub" for the whole operation. A handler may
 * be implemented for one input and throw `not_implemented` for another
 * (`entities.create` does exactly this for unsupported kinds, at
 * `handlers/entities.ts:516`). So a 501 here means "this input reaches a
 * not_implemented", not "this operation is unbuilt", and a non-501 means "THIS
 * input reached working code", not "every input does".
 *
 * ── FOUR RECORDED NEGATIVES ON THIS INSTRUMENT ────────────────────────────
 * The three properties above are ALL it establishes. It does NOT establish:
 *   · IMPLEMENTED          — 45 of 98 are 404s on a nonexistent uuid, and a
 *                            registered-but-hollow handler returns that same 404
 *   · CORRECTLY AUTHORIZED — every 038-bound RPC sits BELOW `kindFor`
 *                            (`entities-commands-tracking.ts:757`, call site
 *                            `:959`), which throws on the nonexistent uuids this
 *                            sweep sends, so no probe here reaches a door 038
 *                            binds. Closed separately by
 *                            `entities-patch-038-http.test.ts`.
 *   · CORRECTLY PROVENANCED — `messages.post` answers 200 whether or not
 *                            provenance is recorded; the defect is a FIELD
 *                            VALUE. See `composition-seams.test.ts`.
 *   · ⚠ ACTUALLY DOING WORK — recorded from Duo E's wire-confirmed finding E-2:
 *                            `presence.set` control frames are ACCEPTED AND
 *                            SILENTLY DISCARDED on a `main.ts`-booted node
 *                            (`main.ts:213` passes no `authorize`;
 *                            `control.ts:246` reads the unresolved identity; the
 *                            store skips undefined-identity entries). So
 *                            `presence.get` returns a CONTRACT-SHAPED, EMPTY
 *                            snapshot with `updatedAt` pinned at epoch — and
 *                            THIS SWEEP BOOKS IT AS HANDLER-REACHED AND FINE.
 *                            **A GREEN BADGE OVER AN ABSENCE, INVISIBLE TO
 *                            501-DETECTION BY CONSTRUCTION.** The fix is granted
 *                            in another span; nothing is built here. It is
 *                            recorded because it is the cleanest example of what
 *                            "reached" cannot tell you.
 *
 * A 400 `invalid_input` is an INSTRUMENT FAILURE, not a finding: it means the
 * generated body was rejected at `:166` and the handler never ran.
 * `generator-proof.test.ts` gates every body through its own schema in-process
 * precisely so this count is zero, and the sweep asserts it is zero rather than
 * silently classifying 400s as refusals.
 */
import {
  OPERATIONS,
  bindPath,
  type OperationBinding,
  type OperationName,
} from '@tm8/contract';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ZodTypeAny } from 'zod';

import { INPUT_SCHEMAS } from '../../../src/facade/input-schemas.js';
import { HandlerRegistry } from '../../../src/facade/registry.js';
import { ABSENT_ID, bodyFor } from './body-gen.js';
import { startSurfaceServer, type SurfaceServer } from './harness.js';

/**
 * ⚠ BOTH DEFAULTS, SET AT ONE POINT. VITEST SHIPS TWO INDEPENDENT TIMEOUTS AND A
 * GENEROUS `beforeAll` ARGUMENT COVERS NEITHER:
 *   testTimeout   5s  -> a NAMED test failure
 *   hookTimeout  10s  -> an UNNAMED file-level abort
 *
 * This file drives a real HTTP Server against a real scratch database, and its
 * teardown DROPS that database. On a host measured swinging between 2.7x and 6x
 * oversubscribed — ~92% of it this wave measuring itself — neither default is
 * survivable, and BOTH failure modes are load-sensitive: invisible on a quiet
 * machine, firing precisely inside a landing gate where load is highest and
 * where they would be attributed to the migration rather than to the clock.
 *
 * THE NAMED VARIANT IS THE DANGEROUS ONE. An unnamed abort is loud and cannot be
 * mistaken for an assertion. A `Test timed out in 5000ms` arrives WITH A TEST
 * NAME, so a subset-of-expected-names check matches it, finds it absent, and
 * classifies it as a regression from the landing.
 *
 * Spelling follows the in-tree precedent at
 * `packages/cli/test/integration/inbox.test.ts:39`. Explicit per-hook and
 * per-test arguments still override these, so the values already written at
 * individual call sites stand.
 */
vi.setConfig({ testTimeout: 120_000, hookTimeout: 180_000 });


const SCHEMAS = INPUT_SCHEMAS as Record<string, ZodTypeAny | undefined>;

/** The v1, non-WS surface. Derived from the catalog, never hand-listed. */
const SURFACE: readonly OperationBinding[] = OPERATIONS.filter(
  (op) => op.status === 'v1' && op.method !== 'WS',
);

type Verdict =
  /** Past `:166`, handler executed, answered 2xx. */
  | 'HANDLER_OK'
  /** Past `:166`, handler executed, refused on its own grounds (404/403/409/400/500). */
  | 'HANDLER_REFUSED'
  /** Past `:166`, handler executed, threw not_implemented. The finding candidate. */
  | 'HANDLER_501'
  /** `:164` fired — the operation is not mounted at all. */
  | 'ROUTER_501'
  /** Rejected at `:166`. Our body was wrong. Instrument failure, never a finding. */
  | 'SCHEMA_400';

interface Row {
  readonly op: string;
  readonly method: string;
  readonly schemaBound: boolean;
  readonly mounted: boolean;
  /**
   * Whether `INPUT_SCHEMAS[op]` accepts the body we sent, evaluated IN-PROCESS
   * against the very same module object `server.ts:166` reads.
   *
   * This is the discriminator that separates a `:166` rejection from a
   * handler's own `invalid_input`. It is not a heuristic and it is not a string
   * comparison: if this is true, `validate()` provably returned rather than
   * threw, so any 400 observed came from code running at or after `:182`.
   *
   * The first version of this sweep classified EVERY `400 invalid_input` as a
   * `:166` rejection and reported twenty instrument failures that were nothing
   * of the kind — twenty handlers that had run, parsed their own body, and
   * answered. That is this program's own headline defect class (a condition
   * satisfiable by something other than the thing it is checking for) occurring
   * inside the instrument built to look for it, and it is recorded here rather
   * than quietly corrected.
   */
  readonly schemaAccepts: boolean;
  readonly status: number;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly verdict: Verdict;
}

function pathFor(operation: OperationBinding): string {
  const params = Object.fromEntries(
    [...operation.path.matchAll(/:([A-Za-z][A-Za-z0-9]*)/g)].map((m) => [m[1]!, ABSENT_ID]),
  );
  return bindPath(operation.name as OperationName, params);
}

describe('W5.C schema-valid stub sweep — all 98 v1 non-WS operations', () => {
  let server: SurfaceServer;
  const rows: Row[] = [];

  beforeAll(async () => {
    server = await startSurfaceServer('sweep');

    const registry = server.production.server.registry;
    const router = server.production.server.router;

    for (const operation of SURFACE) {
      const name = operation.name as OperationName;
      const path = pathFor(operation);

      // In-process preconditions, read from the LIVE composition. `mounted`
      // is what licenses the handler/router attribution below.
      const mounted = registry.has(name);
      const matched = router.match(operation.method, path);
      if (matched?.opName !== name) {
        throw new Error(
          `path binding is not self-consistent for ${name}: ${operation.method} ${path} `
            + `matched ${String(matched?.opName)}. The sweep would be measuring the wrong operation.`,
        );
      }

      const schema = SCHEMAS[name];
      const body = schema ? bodyFor(name, schema) : undefined;
      // Evaluated BEFORE the request, against the same module `:166` reads.
      // An operation with no schema entry has no `:166` gate at all, so the
      // body trivially "passes" it.
      const schemaAccepts = schema ? schema.safeParse(body).success : true;
      const response = await server.request(operation.method, path, body);

      let verdict: Verdict;
      if (response.status === 501 && response.errorCode === 'not_implemented') {
        verdict = mounted ? 'HANDLER_501' : 'ROUTER_501';
      } else if (response.status === 400 && response.errorCode === 'invalid_input' && !schemaAccepts) {
        verdict = 'SCHEMA_400';
      } else if (response.status >= 200 && response.status < 300) {
        verdict = 'HANDLER_OK';
      } else {
        verdict = 'HANDLER_REFUSED';
      }

      rows.push({
        op: name,
        method: operation.method,
        schemaBound: schema !== undefined,
        mounted,
        schemaAccepts,
        status: response.status,
        errorCode: response.errorCode,
        errorMessage: response.errorMessage,
        verdict,
      });
    }

    // The per-operation table, published in full. This is the deliverable;
    // the assertions below are its gates, not its content.
    const tally = rows.reduce<Record<string, number>>((acc, row) => {
      acc[row.verdict] = (acc[row.verdict] ?? 0) + 1;
      return acc;
    }, {});
    console.info(
      `\n[W5.C SWEEP] chain applied: ${server.appliedMigrations.length} migrations `
        + `(${server.appliedMigrations[0]} … ${server.appliedMigrations.at(-1)})\n`
        + `[W5.C SWEEP] ${SURFACE.length} operations · ${JSON.stringify(tally)}\n`
        + rows
          .map((r) =>
            [
              r.verdict.padEnd(18),
              String(r.status).padEnd(4),
              (r.errorCode ?? '-').padEnd(22),
              r.schemaBound ? 'schema' : 'nobody',
              r.op,
              r.verdict === 'HANDLER_501' ? `:: ${r.errorMessage ?? ''}` : '',
            ].join(' '))
          .join('\n'),
    );
  }, 180_000);

  /**
   * ⚠ THE EXPLICIT TIMEOUT IS LOAD-BEARING AND `beforeAll`'s DOES NOT COVER IT.
   *
   * Vitest configures `afterAll` INDEPENDENTLY of `beforeAll`, and its default
   * hook timeout is 10s. The 180s above buys this hook nothing.
   *
   * What this teardown actually does: closes a real HTTP Server, ends the
   * production pool, then `database.destroy()` — which ends the scratch pool,
   * opens a NEW admin connection and issues `drop database` — and finally
   * removes the data directory. On a machine swinging to ~6x oversubscribed
   * that does not reliably fit in 10s.
   *
   * THE FAILURE MODE IS WHY THIS MATTERS MORE THAN IT LOOKS: a teardown timeout
   * produces a FILE-LEVEL abort carrying NO FAILING TEST NAME — so it cannot be
   * matched against an expected-failure set — and it is LOAD-SENSITIVE, so it is
   * invisible on an idle machine and fires precisely inside a landing gate,
   * where it would be attributed to the migration rather than to the clock.
   */
  afterAll(async () => {
    await server?.close();
  }, 120_000);

  /**
   * ISOLATION, ASSERTED RATHER THAN INTENDED.
   *
   * A live node listens on 127.0.0.1:4610 — `TM8_PORT`'s default — attached to
   * a database this duo does not own. `bootstrap()` calls
   * `execution.reconcileGhosts()`, which RETIRES work_sessions still at
   * 'running', so booting against a shared database is not read-only even when
   * every request would be. This harness binds port 0 and reads the assigned
   * port back off the socket, and its database is a per-run scratch. Both facts
   * are asserted here so a config drift becomes a red instead of traffic
   * arriving at somebody else's node.
   */
  it('ISOLATION: drives an ephemeral port and a scratch database, never :4610', () => {
    const url = new URL(server.baseUrl);
    expect(url.hostname).toBe('127.0.0.1');
    expect(url.port, 'the sweep must never address the default node port').not.toBe('4610');
    expect(Number(url.port)).toBeGreaterThan(0);
    expect(server.database.name).toMatch(/^tm8_w1_w5c_/);
  });

  it('sweeps exactly the 136 v1 non-WS operations, derived from the catalog', () => {
    // 98 -> 114 on 2026-07-31: the consolidation wave (serverConnections,
    // artifacts, attention, voice et al) grew the v1 non-WS surface.
    // 118 -> 122 on 2026-08-02: auth.signup/login/logout/session.get (Stage 1).
    // 123 -> 125 on 2026-08-04: projects.files.list and projects.files.attach.
    // 114 -> 118 on 2026-08-01: execution.resume, spaces.counts,
    // execution.journal, identity.profile.update. The first three landed
    // without this pin moving; the fourth reconciled it.
    // 122 -> 123 on 2026-08-02: execution.launch.
    // The 123 literal was ALREADY red at 124 when this lane arrived (the
    // onboarding read landed without moving it); 125 adds execution.transcript,
    // and 126 adds projects.branches.list.
    // Tier 4 adds projects.contention and entities.commands.gate.
    // credentials.* add four mounted operations.
    // 139 -> 141 (2026-08-12): collections.addItem/removeItem.
    // 141 -> 147 (2026-08-12, Git UI landing): the six execution.git* rows.
    // 160 -> 163 (2026-08-16, W4/132): spaces.taskWorkflows list/upsert/delete.
    // 166 -> 169 (148): spaces.workflows list/upsert/delete.
    // 169 -> 193 (177): the 24 container HTTP rows. MEASURED.
    // 193 -> 194 (187): execution.sessions.share, one POST command. MEASURED.
    // 193 -> 194 (2026-09-19, Changes screen Phase 1: execution.gitStage, one public v1 POST, mounted with a real facade handler. MEASURED from this file's own failing run, not derived.)
    // 194 -> 195 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): main's execution.sessions.share and this
    // branch's execution.gitStage BOTH land, so this moves twice. Git merged
    // the number line silently — only the comment beside it conflicted. MEASURED on the merged tree from this assertion's own failing run.
    // 195 -> 204 (2026-09-23): the nine skills.* v1 HTTP rows. MEASURED.
    // +12 Tools 2 operations; includes the existing +1 main drift.
    // 355 -> 368. MEASURED: CI 38057520574, job 114229103548.
    expect(SURFACE).toHaveLength(464 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +12 bridges.* (Bridges B0a, 395). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED on this rebased head. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED from this assertion's own failing run. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assertion's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (#1289). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles.* / identity.stylePrefs.* / spaces.styleDefault.* (284). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 node.pathGrants.list|create|revoke, node.accounts.list, identity.pathGrants.list (282, path grants). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276). MEASURED: CI 36765138271 test-server. */ /* +1 credentials.space.readiness (credentials R1/S7, base-relative to 6b6892907). */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip, #876). MEASURED: CI run 36228308315 "expected [ …(250) ] to have a length of 249". */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* 241→244 G6 W1-server: spaces.leave, spaces.members.remove, accounts.disable. MEASURED: CI run 36198882819 "expected [ …(244) ] to have a length of 241". */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ // +10 SC-3 space/node credential ops. MEASURED. // +3 service keys (Jev lane K); /* +1 events.changes (change feed step 3). MEASURED. */ +1 launch.suggest (Jev lane F, 2026-9-23). MEASURED. /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */ /* RE-MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build) by the Merger: main a991cf6ca's own pin here was stale by +1 execution.bootState (420) and red on main itself; measured on this tree, not incremented. */
    // 194 -> 195 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): sharing + gitStage. MEASURED on the merged tree from this assertion's own failing run.
    expect(rows).toHaveLength(464 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +12 bridges.* (Bridges B0a, 395). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED on this rebased head. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED from this assertion's own failing run. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assertion's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (#1289). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles (284). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282), moves with the SURFACE pin. MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276): same surface as the SURFACE pin above, so the two move together. MEASURED: CI 36765138271 test-server. */ /* +1 credentials.space.readiness (credentials R1/S7, base-relative to 6b6892907). */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip, #876). MEASURED: CI run 36228308315 "expected [ …(250) ] to have a length of 249". */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* 241→244 G6 W1-server. MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ // +10 SC-3. MEASURED. // +3 service keys (Jev lane K); /* +1 events.changes (change feed step 3). MEASURED. */ +1 launch.suggest (Jev lane F). MEASURED. /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */ /* RE-MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build) by the Merger: main a991cf6ca's own pin here was stale by +1 execution.bootState (420) and red on main itself; measured on this tree, not incremented. */
    // 194 -> 195 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): registerable v1 HTTP. MEASURED from this assertion's own failing run (Received 195).
    expect(new Set(rows.map((r) => r.op)).size).toBe(464 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +12 bridges.* (Bridges B0a, 395). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED on this rebased head. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED from this assertion's own failing run. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assertion's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (#1289). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (323). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles (284): all have registered handlers. MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 credentials.space.readiness (credentials R1/S7, base-relative to 6b6892907). */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip, #876). MEASURED: CI run 36228308315 "expected [ …(250) ] to have a length of 249". */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* 241→244 G6 W1-server. MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ // +10 SC-3. MEASURED. // +3 service keys (Jev lane K); /* +1 events.changes (change feed step 3). MEASURED. */ +1 launch.suggest (Jev lane F). MEASURED. /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* 283 -> 284 (276, chat.setModel): it has a REGISTERED handler, so it moves the handler-count family too, not just the catalog totals. MEASURED from this assertion's own failing run — CI 36769638956 test-server (4/4), "expected 284 to be 283". */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */ /* RE-MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build) by the Merger: main a991cf6ca's own pin here was stale by +1 execution.bootState (420) and red on main itself; measured on this tree, not incremented. */
  });

  /**
   * "A MEASUREMENT OF A BUILT ARTIFACT IS NOT A MEASUREMENT OF THE SOURCE."
   *
   * Duo C's developer measured `packages/server/dist` STALE — eight `src` files
   * newer than `dist/facade/index.js` — and told this seat to rebuild before
   * measuring. That instruction is correct for anyone reading `dist`, and it
   * does not apply to this sweep. Rather than assert that, prove it: resolve the
   * two modules this file's conclusions rest on and require they are `.ts` under
   * `src/`, which is only true if vite is transpiling source. If a future config
   * change made vitest resolve `dist` instead, this sweep would silently start
   * measuring a stale binary, and this test is what would go red.
   *
   * `@tm8/contract` DOES resolve to `dist` (its package.json `exports` names
   * it), and that build was confirmed current out-of-band via `tsc -b --dry`
   * reporting the project up to date. That limit is stated rather than hidden:
   * the contract half of this measurement is of a built artifact.
   */
  it('INSTRUMENT: measures src/, not the stale dist/ build', () => {
    // Make a production module in the loaded graph throw, and read where the
    // stack says it lives. `HandlerRegistry.register` refuses a reserved
    // operation (`registry.ts:46`), which is a pure, side-effect-free throw on a
    // FRESH registry — the live one the sweep ran against is never touched.
    // `bridge.fetchBlob` is the one reserved row left; this used `search.query`
    // until that operation was built and became registerable.
    let stack = '';
    try {
      new HandlerRegistry().register('bridge.fetchBlob' as OperationName, () => ({}));
    } catch (error) {
      stack = (error as Error).stack ?? '';
    }

    expect(stack, 'the reserved-op guard did not throw; this control proves nothing').toMatch(/reserved|bridge\.fetchBlob/i);
    expect(
      stack,
      `production module resolved to a built artifact, not source:\n${stack}`,
    ).toContain('/packages/server/src/facade/registry.ts');

    // Scoped to tm8's OWN frames. An unscoped `not.toContain('/dist/')` is
    // satisfied by something other than what it checks for: vitest's runner
    // frames live under `node_modules/.bun/@vitest+runner/dist/`, so the
    // unscoped form went red on the test harness while the thing it was
    // actually asserting about was already correct.
    //
    // DERIVED from this file's own location, never a literal. The scope used to
    // read `/Projects/tm8/packages/`, which is one developer's macOS checkout
    // path: anywhere else it matched zero frames, so `tm8Frames.length` was 0
    // and the assertion below failed for a reason that has nothing to do with
    // src-vs-dist. `node_modules` is excluded explicitly because a checkout
    // could legitimately sit under a path containing the repo name twice.
    const packagesDir = fileURLToPath(new URL('../../../../', import.meta.url));
    const tm8Frames = stack
      .split('\n')
      .filter((line) => line.includes(packagesDir) && !line.includes('/node_modules/'));
    expect(tm8Frames.length).toBeGreaterThan(0);
    expect(tm8Frames.filter((line) => line.includes('/dist/'))).toEqual([]);
  });

  /**
   * FROZEN LITERAL — FULL ROTATION HISTORY, per the instrument rules.
   *
   *   BEFORE  34   chain digest a799b7ef1b20a9b0   (highest 037)
   *   THEN    37   chain digest fff3995e1c2a5dcd   (highest 040)
   *   NOW     39   chain digest 0dff33602fcc6b7c   (highest 042)
   *
   * The history is KEPT rather than overwritten: each row is one landing this
   * detector caught, and a reader who sees only the current pair cannot tell a
   * literal that has been maintained from one that was never exercised.
   *
   * Rotations: 038 (entities.patch resource binding), 039 (delivery principal
   * tightened to session_user) and 040 (019's Teammate exited-target pair
   * shape); then 041 (record_execution_command resource binding) and 042
   * (set_pull_state's clear parameter).
   *
   * EVERY digest above was measured BY THIS SEAT with
   * `cd db/migrations && shasum -a 256 *.sql | shasum -a 256 | cut -c1-16` —
   * the `cd` is load-bearing, because shasum hashes its own output lines and
   * those carry the path as typed — and with the empty-input control
   * `e3b0c44298fc1c14` printed beside each and confirmed DIFFERENT. A digest of
   * nothing looks exactly like a digest. None was adopted from an announcement.
   *
   * THIS TEST WENT RED IN BOTH LANDING GATES — `expected 37 to be 34`, then
   * `expected 39 to be 37` — AND BOTH TIMES THAT WAS THE DETECTOR WORKING, not
   * a regression. It is updated to a NEW EXACT LITERAL each time; never to a
   * range, and never to `migrationFiles().length`, which would be a
   * live-computed value that passes on any chain length and could no longer
   * notice a chain that silently shrank or grew.
   *
   * WHY THE COUNT AND NOT THE DIGEST IS ASSERTED: the fixture applies whatever
   * `migrationFiles()` enumerates, so the count is the property this test can
   * observe. The digests above are the RECORD of which chain each count belonged
   * to — they are not asserted here, and re-deriving one is a `cd` and a
   * `shasum`, never a value copied from a message.
   */
  it('applies the FULL migration chain, enumerated rather than hand-listed', () => {
    // 39 -> 57 on 2026-07-31: migrations 040-060 landed with the wave.
    // 57 -> 63 on 2026-08-01: 061-067 (voice group restore through identity
    // profile). Several landed without this pin moving; 067 reconciled it.
    // 63 -> 65 on 2026-08-01: the pin was ALREADY red at 64 when this lane
    // arrived — 068 (counters watermark) landed from another lane without
    // moving it, the same drift 067 had just reconciled. 069 (channels into
    // Home) is the second of the two.
    // 65 -> 66 on 2026-08-02: 070 (entities_select restricted-projection policy).
    // 66 -> 71 on 2026-08-04: the identity composite (072 agent session
    // credentials, 073 shared teammate authority) merged with main's 071,
    // 072 session io routes and 073 session launch prompts.
    // 71 -> 72 on 2026-08-05: 076 (reply delivery targets).
    // 72 -> 73 on 2026-08-05: 077 (anchor-watcher notification fan-out). This
    // lane authored it as 076 in parallel with the reply-delivery lane; both
    // claimed the same free number, so it renumbered to 077 on landing.
    // 73 -> 74 on 2026-08-07: 080 (channel members, `has_member`). The COUNT
    // moves by one while the highest number moves by three, and that gap is
    // deliberate: `public.applied_migrations` keys on FILENAME, so an unused
    // number costs nothing, while renaming an already-applied file makes it
    // re-apply — which is why the gap was taken rather than the next number.
    // WHAT IS ACTUALLY KNOWN about 078/079, since this block is the ledger the
    // next author will read as fact — and note the DATES, because this is the
    // kind of claim that goes stale in hours:
    //   · measured 2026-08-07, when the gap was taken: nothing on :5442 and
    //     nothing on origin/main was past 077. The reservation was an
    //     inherited claim with no evidence either way.
    //   · re-measured 2026-08-09 at review: no longer true. 078 (worktree
    //     provisioning) is applied in seven databases on :5442, and tm8_stable
    //     is at 083 — a number in no branch visible from here.
    // The DECISION still holds, and holds harder: 080 was free then and is free
    // now, and 078 turned out to be genuinely spoken for. What does NOT hold is
    // writing a falsifiable measurement into a ledger in the present tense.
    // Date what you measured, or the next author inherits your claim as fact —
    // which is exactly what cost the previous lanes a number.
    // This assertion is on the LENGTH and not on the maximum, which is why a
    // gap — reserved or merely skipped — cannot make it lie.
    // 74 -> 75 on 2026-08-09: 085 (rename_work_session). This lane branched
    // from a main that was 100 commits stale, where the pin read 69 and this
    // change moved it to 70. NEITHER literal survives the rebase, and the 75
    // here was OBTAINED BY RUNNING THE MERGED TREE, not by adding one to 74 —
    // delta arithmetic across a rebase is exactly how a pin lands on a number
    // no tree ever produced.
    // On the number 085 rather than 081: measured 2026-08-09, origin/main tops
    // out at 080 and 081-084 are claimed by unmerged branches. Same reasoning
    // as the 078/079 gap above, and the same caveat — that is a dated
    // measurement, not a standing fact.
    // 75 -> 77 on 2026-08-09: 078 (derived_from props_schema) and 079
    // (core-draft promptPolicy repair), the two defects the CI gate had hidden
    // while the check job ran without a database.
    // 77 -> 78 on 2026-08-09: 081 (worktree provisioning + tracking observer).
    // Authored as 078, then renumbered on merge because #71 had landed 078/079.
    // 78 -> 79: 082 (git graph events, provenance and completion gate).
    // 79 -> 80: 083 (per-member credential sessions).
    // 80 -> 81: 086 (manifest credential-shape guard), merged via #87.
    // Measured on the consolidated Files tree 2026-08-10: 90 files through
    // 095 — production-lineage 093 credentials + 094 Loops menu (main #145)
    // plus this wave's 095 file upload slot sweep. Measured by
    // `ls db/migrations/*.sql | wc -l`, never previous-plus-one.
    // 90 -> 92 on 2026-08-10, and it is TWO steps for two unrelated reasons.
    // 096 (Files menu view) landed without touching this pin, so a clean tree
    // already measured 91 against a pinned 90 — this line was failing on main
    // before the channel-threads work went near it. 097 (channel_threads_v1
    // feed scope) is the second. Re-measured with the command above rather
    // than incremented, which is how the 096 miss would have been caught.
    // 92 -> 94 on 2026-08-10, resolved AT THE MERGE. Lane B (098, thread_v1 +
    // task_discussion_v1) and Lane C (099, thread spawn derivation) each
    // measured 93 correctly on their own branch and each said so in a comment
    // agreeing that whoever landed second would re-measure the MERGED tree.
    // This is that re-measurement: `ls db/migrations/*.sql | wc -l` = 94.
    // Keeping either branch's 93 would have been the previous-plus-one error
    // the comment above warns against, arrived at by two correct measurements.
    // Re-measured on the TM8 Chat tree: 99 files through 104 (L2 branch).
    // Re-measured AT THE INTEGRATION MERGE 2026-08-13: L3's agent_runtime
    // migration renumbered 104 -> 105 joins L2's 104 (100), then R9's 106
    // requester_auth_kind replay column lands the same day. `ls
    // db/migrations/*.sql | wc -l` = 101 on integrate/tm8-chat — same
    // two-correct-measurements-still-stale class as the 92 -> 94 note above.
    // 101 -> 102 on 2026-08-13, resolved AT THE REBASE onto the merged #188:
    // 107 (session checkout_branch lane fact) joins the chat stack's
    // 104-106 — it was numbered 107 on its own branch precisely because
    // those three were claimed in flight, so the rebase changes the count
    // and nothing else.
    // 102 -> 103 on 2026-08-13, same lane, same day: 108 (entity_counters
    // docs/memories link counters). Re-measured on THIS tree, not
    // incremented: `ls db/migrations/*.sql | wc -l` = 103.
    // 103 -> 104 on 2026-08-13: 111 (a spawn on a task assigns that task).
    // Numbered 111 and not 109 because 109 (agent_bearer_liveness) and 110
    // (node_claim) are claimed on branches that have not landed — so this
    // count moves by one while the highest FILENAME jumps by three, and the
    // two numbers are not each other. Re-measured on THIS tree, not
    // incremented: `ls db/migrations/*.sql | wc -l` = 104.
    // 104 -> 105 on 2026-08-13: 112 adds the human/agent message counters.
    // It follows landed 111 and avoids the already-claimed 109/110 slots.
    // Re-measured on this rebased tree: `ls db/migrations/*.sql | wc -l` = 105.
    // 105 -> 106 on 2026-08-13, the same day again: 115 (chat turns queue for
    // every human member of the Space). Authored as 111, renumbered as main
    // landed 111 and 112 while it was in review, and 113/114 are claimed on
    // branches that have not landed (node_claim, member roles). Re-measured on
    // THIS tree, not incremented: `ls db/migrations/*.sql | wc -l` = 106.
    // 106 -> 107 on 2026-08-13: 116, the first-run node claim. THIRD renumber
    // for this lane (110 -> 112 -> 113 -> 116) as 111, 112 and then 115 landed
    // ahead of it. The number is not decoration: the assertion below requires
    // APPLIED order to equal SORTED order, so a file sorting below an
    // already-applied one breaks the invariant on a live deployment while a
    // fresh test database, which always applies in sorted order, never notices.
    // Taking the next number ABOVE the highest applied file is the whole rule.
    // MEASURED with `ls db/migrations/*.sql | wc -l` = 107. Note the trap: a
    // bare `git ls-tree db/migrations/ | wc -l` returns 107 for main alone,
    // because the directory holds a non-.sql entry — counting that and adding
    // one gives 108 and a red suite. Count the .sql files.
    // 107 -> 108 on 2026-08-13: 117 adds the unified Messages menu view after
    // 116 landed during this PR's green CI run. Re-measured: 108 SQL files.
    // 108 -> 109 on 2026-08-13: 118, the member roles + invite roles writer.
    // FOURTH renumber across these two lanes (114 -> 117 -> 118 here) as 115,
    // 116 and then 117 landed while they were in review. Same rule every time:
    // take the next number ABOVE the highest already-applied file, because the
    // assertion below requires applied order to equal sorted order and only a
    // live deployment can falsify it.
    // 109 -> 110 on 2026-08-14: 119, the work_sessions.agent_config_dir column
    // and the sixth record_session_manifest argument that fills it. Renumbered
    // from 104 (its author's base) because 104 is already claimed by
    // chat_threads_and_message_parts — same rule as every entry above.
    // MEASURED: `ls db/migrations/*.sql | wc -l` = 110.
    // 110 -> 112 on 2026-08-14: TWO files in one lane — 120 removes the agent
    // wake budget's cap, 121 adds the task-anchor fan-out class to
    // w2_record_session_message_routes. Kept as two because they are two
    // concerns with two blast radii and each has to be revertible on its own,
    // not because the lane needed two numbers. Both take numbers ABOVE 119, the
    // highest applied file on main when this was written — the rule every entry
    // above restates, and the one the sorted-order assertion below is the only
    // thing that can catch on a live deployment.
    // 112 -> 113 on 2026-08-15: 122_menu_single_home.sql — the server twin of
    // menu revision 11 (single-home rail, task 01a0027d). Takes a number above
    // 121, the highest applied file on main when it was written.
    // 113 -> 114: 123 persists chat mode and audits chat tool calls; it was
    // renumbered from 122 after the single-home migration landed on main.
    // 114 -> 115: 124 widens that write-once authority to Explain mode.
    // 115 -> 119 on 2026-08-16: the shell-redesign lane carries FOUR menu
    // revisions, each its own migration because each is a separately
    // revertible revision of the same spine row — 125 the tab shell,
    // 126 the conversation axis, 127 the restored Chats tab, 128 the
    // Collab relabel. They are four and not one collapsed file precisely
    // because a menu revision that ships and is disliked has to come back
    // out on its own.
    // 119 -> 120: 129 records the provenance for current task assignments.
    // 120 -> 121 on 2026-08-16: 130_menu_board_tab.sql — the task kanban as
    // its own tab (menu revision 16). Takes 130 rather than 129 because 129
    // was RESERVED by the concurrent assigned-by provenance lane on the same
    // task family; both lanes' files now coexist in this union tree.
    // 121 -> 122 on 2026-08-16, merging main into the shell-redesign lane:
    // 131_spawn_starts_the_task.sql — a session spawned on a task moves that
    // task to `working`, the durable twin of the derived `workingActors`
    // badge, written in the same `execution_spawn` task loop as 111's
    // assignment. Its own note reasoned its way to 131 by treating 129 and
    // 130 as claimed-but-unlanded on branches; this merge IS those branches
    // landing, so the number it reserved is exactly right and the two
    // histories add rather than contradict.
    //
    // Both sides of that merge carried a pin — 121 here, 116 there — and
    // NEITHER is the answer. A count pin is DERIVED, so only the merged tree
    // can be asked. MEASURED, never arithmetic:
    // `ls db/migrations/*.sql | wc -l` = 122.
    // 122 -> 123 (2026-08-16, W4): 132_task_workflows joins the chain — on
    // top of the 121-vs-116 merge union this comment block already records.
    // Same rule again: both sides carried a pin, neither was the answer, the
    // MERGED tree was asked. `ls db/migrations/*.sql | wc -l` = 123.
    // 123 -> 124 (2026-08-16): 133_chat_turns_select — the claimed-turn wire
    // marker's select policy. MEASURED: `ls db/migrations/*.sql | wc -l` = 124.
    // 124 -> 125 (2026-08-16, unified Home merge): 134_menu_home_tab —
    // revision 17's server twin (task 01a00932). The lane took 134 BECAUSE it
    // measured 133 as claimed on an unmerged branch; this merge is that
    // branch landing, so the reservation was exactly right and the histories
    // add. Both sides carried a pin — 124 here, 124 there — and NEITHER was
    // the answer: a count pin is DERIVED, only the merged tree can be asked.
    // MEASURED, never arithmetic: `ls db/migrations/*.sql | wc -l` = 125.
    // 125 -> 128 (2026-08-16, Craft P1): THREE files in one lane — 135 mints
    // the `graph` kind (registry + detail table + doors), 136 widens
    // chat_mode to `craft`, 137 adds the Craft tab (menu revision 18). Three
    // and not one because each is separately revertible: a disliked tab comes
    // out without unminting the kind. Numbers taken ABOVE 134 after measuring
    // ALL remote refs (their max was 134). MEASURED on this tree, never
    // arithmetic: `ls db/migrations/*.sql | wc -l` = 128.
    // 128 -> 129 (2026-08-16, same lane): 138 repairs 132's missing PUBLIC
    // revoke on the task-workflow definer functions — found because the
    // tm8_delivery_worker surface enumeration was red on every PR.
    // MEASURED: `ls db/migrations/*.sql | wc -l` = 129.
    // 129 -> 130 (2026-08-16): 139 restores
    // `session_message_deliveries.pair_budget_version` on nodes that applied an
    // orphan `083_remove_session_wake_budgets.sql` that never reached main.
    // Nothing in THIS chain drops that column, so on a tree built from these
    // files 139 is a no-op — it exists because plpgsql is late-bound, so 120's
    // reserve body CREATES fine against a drifted table and only raises 42703
    // when called, which reads as "PTY injection is dead" with a green deploy.
    // Numbered 139 after measuring every remote ref (max was 138).
    // 130 -> 131 (2026-08-16): 140 returns the WORK tab — the three-panel
    // workspace as its own railless group, menu revision 18 -> 19. Payload
    // half only: `workspace` has been a registered, implemented view ref
    // since 029, so re-adding a retired tab widens no constraint and inserts
    // no registry row. Numbered 140 after measuring every ref, remote and
    // local (max was 139).
    // MEASURED, never arithmetic: `ls db/migrations/*.sql | wc -l` = 131.
    // 131 -> 132 (2026-08-17, multi-mode boot fix): 142_resolve_node_owner —
    // a claim-free SECURITY DEFINER read of the single is_owner account by
    // FLAG, so a claimed node (whose owner username claim_node renamed off
    // `owner`) resolves its loopback owner instead of missing the read and
    // crashing into F1 at boot. MEASURED on THIS branch, never arithmetic:
    // `ls db/migrations/*.sql | wc -l` = 132. WARNING: PR #319 also adds a
    // migration (141); each PR alone measures 132, but MERGED together the
    // count becomes 133 — whoever lands second must RE-MEASURE this pin on the
    // merged tree, not increment.
    // RE-MEASURE ON THE MERGED TREE, not on this branch: this number is the
    // one thing here that another lane can invalidate without touching this
    // file, and delta arithmetic across a merge is how it goes wrong.
    // 141: +1 migration file (141_account_lifecycle_ops.sql) -> 132.
    // 143: +1 migration file (143_signup_requires_claimed_node.sql, the §7.1
    // unclaimed-node guard) -> 133 on THIS branch. RE-MEASURE on merge: #318
    // adds 142, so the six-way merged tree is 134, not 133.
    // 133 -> 137 (2026-08-17): the re-measure the note above asked for never
    // happened, and the pin sat at 133 while four more files landed. It did not
    // go red to say so, because it could not RUN: main carried duplicate
    // prefixes 133/134/135, so `migrationFiles()` aborted on the duplicate guard
    // before any count was reached, and this assertion was unreachable on main.
    // Un-blocking the chain (the 144/145/146 renames) is what let it be observed
    // again, and the first thing it reported was its own four-file drift. The
    // detector was working; nothing had silently shrunk.
    // MEASURED on the merged tree, never arithmetic, and equal on both sides
    // because a rename does not change a count:
    //   ls db/migrations/*.sql | wc -l                                  -> 137
    //   git ls-tree --name-only origin/main db/migrations/ | grep -c sql -> 137
    // CI's own fixture agrees: "chain applied: 137 migrations
    // (001_core_graph.sql … 146_remove_wake_budget_machinery.sql)".
    // 137 -> 138 (2026-08-18): 147_entity_status_category.sql, the phase-1
    // category column. ONE file, and MEASURED on this tree rather than
    // incremented — the note above is the record of what delta-arithmetic cost
    // the last time:
    //   ls db/migrations/*.sql | wc -l                             -> 138
    //   git ls-tree --name-only HEAD db/migrations/ | grep -c sql  -> 138
    //   (origin/main is still 137; this branch is the +1.)
    // 138 -> 140 (2026-08-18): TWO migrations, from two lanes that landed in
    // the same window.
    //   148_pr_owning_session_space_scope.sql — the D2 cross-Space nudge fix,
    //     already on main. Its own note records that it is 148 and not 147
    //     because #353 took 147 first.
    //   149_workflows.sql — the phase-2 workflow tables. It was AUTHORED as
    //     148 and RENUMBERED to 149 on this rebase, because the lane above
    //     merged first and a duplicate prefix aborts `migrationFiles()`.
    // That note's warning ("if a sibling lane's migration merges before this
    // one, this pin is a GUARANTEED conflict — re-MEASURE on the merged tree,
    // never add one") is exactly what happened, and this is the re-measurement:
    //   ls db/migrations/*.sql | wc -l                             -> 140
    //   git ls-tree --name-only HEAD db/migrations/ | grep -c sql  -> 140
    //   (origin/main is 139; this branch is the +1.)
    // 140 -> 141 (2026-08-18): 150_doors_resolve_categories.sql — phase 3, the
    // three doors. MEASURED on a tree freshly rebased onto main, not derived by
    // adding one to the number above:
    //   ls db/migrations/*.sql | wc -l                             -> 141
    //   git ls-tree --name-only HEAD db/migrations/ | grep -c sql  -> 141
    //   (origin/main is 140; this branch is the +1.)
    // The same warning still applies verbatim: a sibling lane merging first
    // makes this line a guaranteed conflict, and the fix is to re-measure the
    // merged tree, never to add one.
    // 141 -> 142 (2026-08-18): 151_completion_gate_on_the_transition.sql —
    // phase 4, the completion gate moves onto the →done transition and
    // `task_workflows_structural_statuses` is dropped. MEASURED on this branch,
    // not derived:
    //   ls db/migrations/*.sql | wc -l                             -> 142
    //   git ls-tree --name-only HEAD db/migrations/ | grep -c sql  -> 142
    //   (origin/main is 141; this branch is the +1.)
    // 142 -> 143 (2026-08-18): 152_universal_status.sql — phase 5, every kind
    // gets a workflow and every entity a status. MEASURED on this branch after
    // `git fetch` confirmed origin/main was still at 151, not derived:
    //   ls db/migrations/*.sql | wc -l                             -> 143
    //   git ls-tree --name-only HEAD db/migrations/ | grep -c sql  -> 143
    //   (origin/main is 142; this branch is the +1.)
    // 143 -> 144 (2026-08-18): 153_chat_per_turn_mode.sql — per-turn chat mode
    // (messages.requested_chat_mode + chat_turns.mode + trigger copy). MEASURED
    // on this branch after rebasing onto main (which already carried 152), not
    // derived:
    //   ls db/migrations/*.sql | wc -l                             -> 144
    //   git ls-tree --name-only HEAD db/migrations/ | grep -c sql  -> 144
    //   (origin/main is 143; this branch is the +1.)
    // 144 -> 145 (2026-08-18): 154_chat_turn_mode_passthrough.sql — the
    // messages.post path stamps requested_chat_mode via a BEFORE INSERT trigger.
    // MEASURED on this branch (main already carries 153), not derived:
    //   ls db/migrations/*.sql | wc -l                             -> 145
    //   git ls-tree --name-only HEAD db/migrations/ | grep -c sql  -> 145
    //   (origin/main is 144; this branch is the +1.)
    // 145 -> 146 (2026-08-19): 155_session_status_category.sql — the bridge
    // that makes a work_session's envelope category follow its lifecycle, which
    // is what 152 left undone for the one kind whose status has its own detail
    // table. 156 then gave the USER a way to write that category — the tick —
    // and guarded 155's bridge so a marked-done session survives its own
    // process going idle. MEASURED on this branch, freshly branched from main,
    // not derived by adding one to the number that was here:
    //   ls db/migrations/*.sql | wc -l                             -> 147
    //   git ls-tree --name-only HEAD db/migrations/ | grep -c sql  -> 147
    //   (origin/main is 146; this branch is the +1.)
    // 147 -> 148 (2026-08-19): 158_counts_read_visibility_off_the_row.sql —
    // `space_kind_counts` and `unread_counts` stop calling
    // `internal.entity_readable()` once per row for a row they have already
    // joined, which is 12x and 28x respectively on prod-shaped data. Note the
    // gap: 157 is taken by an in-flight branch (`fix/boot-spaces-unread`) that
    // has not landed, so the number here is 158 and the COUNT is 148 — the two
    // stop agreeing from this row on, which is exactly why this assertion
    // counts files instead of reading the highest prefix. MEASURED on this
    // branch, freshly branched from main, not derived by adding one:
    //   ls db/migrations/*.sql | wc -l                             -> 148
    //   git ls-tree --name-only HEAD db/migrations/ | grep -c sql  -> 148
    //   (origin/main is 147; this branch is the +1.)
    // 148 -> 149 (2026-08-19): 159_flatten_rls_predicates.sql — the two nested
    // RLS predicates stop calling `internal.is_space_member`. Numbered 159 and
    // not 157: that gap is STILL held by the same unlanded in-flight branch the
    // row above records, so file number and file count remain one apart and the
    // number here must not be inferred from either. MEASURED on this branch,
    // freshly branched from origin/main at bed6f249, not derived by adding one:
    //   ls db/migrations/*.sql | wc -l                             -> 149
    //   git ls-tree --name-only HEAD db/migrations/ | grep -c sql  -> 149
    //   (origin/main is 148; this branch is the +1.)
    // 149 -> 150 (2026-08-19): NOT a landing. This row is a REPAIR — main was
    // red on this very assertion. #447 (feat/help-tab) added
    // `160_menu_help_view.sql` and did not move this pin, so `origin/main` at
    // 04ddf3df carried 150 files against a pin of 149 and failed its own gate.
    //
    // Every row above is written as "this branch is main + 1", and that phrasing
    // is what broke: it is only true when nothing else lands in between. Two
    // migrations landed in the same window from different branches (159 and
    // 160), each correct against the tree it was written on, and the pin was
    // right for neither MERGED tree. The rule the block above already states —
    // ask the merged tree, never arithmetic — is the whole content of this row.
    //
    // So this one is measured on origin/main ITSELF, with no branch offset,
    // because there is no new migration here to add:
    //   ls db/migrations/*.sql | wc -l                             -> 150
    //   git ls-tree --name-only origin/main db/migrations/ | grep -c sql -> 150
    //   (this branch adds NO migration; 150 is main's own count.)
    // 150 -> 151 (2026-08-19): 161_space_summary_drops_unread_total.sql —
    // `w2_update_space` stops building an `unread_total` key now that no
    // `SpaceSummary` reports one.
    //
    // This lane is the one the 148 row names as holding 157, and it is also the
    // lane that hit the row above from the other side: rebasing onto main is
    // how it found main red on this assertion, independently of the repair.
    //
    // The file has been renumbered TWICE. Written as 157; moved to 159 when 158
    // landed; moved again to 161 because 159 (flatten_rls_predicates) and 160
    // (menu_help_view) both filled while it waited its turn in the merge order.
    // So 157 is now a hole nobody holds — this lane gave it up — and the highest
    // prefix (161) and the count (151) sit ten apart. That divergence is not a
    // defect to tidy; it is the whole reason this assertion counts FILES and
    // never reads the highest prefix. A lane that reserves a number and then
    // waits in a queue should expect to renumber, and renumbering is cheap
    // precisely because nothing here is derived from the number.
    //
    // MEASURED on the REBASED tree, on top of the repair above — not by adding
    // one to 150, and not by taking either side of the merge conflict this row
    // arrived in:
    //   ls db/migrations/*.sql | wc -l                             -> 151
    //   git ls-tree --name-only HEAD db/migrations/ | grep -c sql  -> 151
    //   (origin/main is 150, now that #451 has made its pin agree with itself.)
    // 151 -> 152 (2026-08-20): 162_set_session_done_grants.sql — a REPAIR, not
    // a feature. 156 created `public.set_session_done` SECURITY DEFINER with
    // neither a revoke nor a grant, so Postgres left it EXECUTE-to-PUBLIC and it
    // appeared as a FOURTH function on the delivery role's surface, reddening
    // `w2-execution.pg.test.ts` on every PR branched after it.
    //
    // NUMBERED 162 ON THE SECOND ATTEMPT. This file was 160, then 161, and each
    // time it was "the next number above main's highest" measured against a main
    // that moved before it could land — 160_menu_help_view, then
    // 161_space_summary_drops_unread_total. That is not carelessness twice; it
    // is what a number GUESSED about a tree that does not exist yet does under
    // any concurrency at all, which is why the assertion two lines below this
    // one now exists. 162 also leaves 163 for the fan-out branch that reviewed
    // this one, so whichever lands first does not force the other to move again.
    // MEASURED on this tree, rebased onto origin/main at caf9b2ce:
    //   ls db/migrations/*.sql | wc -l                             -> 152
    //   git ls-tree --name-only HEAD db/migrations/ | grep -c sql  -> 152
    //   (origin/main is 151; this branch is the +1.)
    // 152 -> 153 (2026-08-20): 163_task_anchor_participant_fanout.sql — a
    // message on a task reaches the session that OPENED it and every session
    // that has SPOKEN on it, not only the one a spawn put on it.
    //
    // AUTHORED AS 159, THEN 162, NOW 163. Each of those was correctly "the next
    // number above main's highest" when it was written and wrong by the time it
    // could land: 159_flatten_rls_predicates and 160_menu_help_view took the
    // first pair, 161_space_summary_drops_unread_total the next, and 162 went to
    // the row directly above this one — the repair this branch's own review
    // split out, deliberately given the lower number so the branch landing first
    // never had to move twice.
    //
    // THIS ROW IS THE ONE THE ASSERTION BELOW CANNOT COVER, and it is written
    // down because it was PREDICTED and then observed. Both branches carried the
    // identical `151 -> 152` edit off the same base. Git does not conflict on an
    // identical edit, so merging the second one would have produced 153 files
    // against a pin of 152 — silently, with every prefix still unique. The only
    // defence is the rule this whole comment block keeps restating: land one,
    // rebase the other, and MEASURE the tree that now exists.
    //
    // MEASURED after rebasing onto origin/main at 633eadea (#453 merged), never
    // derived by adding one:
    //   ls db/migrations/*.sql | wc -l                             -> 153
    //   git ls-tree --name-only HEAD db/migrations/ | grep -c sql  -> 153
    //   (origin/main is 152; this branch is the +1.)
    // 153 -> 154 (2026-08-20): 164_menu_help_tab_spine.sql — Help joins the
    // shipped menu, while legacy Board and Files leave its default payload.
    // Measured on this tree; never inferred from the migration prefix.
    //
    // 154 -> 156 (2026-08-21): TWO steps in one edit, and the reason matters
    // more than the number. THIS PIN WAS ALREADY RED ON origin/main — a
    // migration landed there without the bump, so main measured 155 against a
    // pin of 154 before this branch existed. Measured, both before and after,
    // exactly as the block above demands:
    //   origin/main @ 69526832: ls db/migrations/*.sql | wc -l   -> 155  (pin said 154, RED)
    //   this branch:            ls db/migrations/*.sql | wc -l   -> 156
    // The +1 this branch owns is 167_chat_thread_project_binding.sql. The other
    // +1 is a pre-existing red being paid off here rather than left for whoever
    // next has to tell their own failure apart from it — which is the exact
    // cost the comment above is written to prevent.
    //
    // 156 -> 157 (2026-08-21, at merge): origin/main landed
    // 166_link_project_member_attribution.sql while this branch was open, so the
    // merged tree carries both it and this branch's own file. Re-measured on the
    // merged tree, not adjusted by arithmetic:
    //   merge of origin/main into this branch: ls db/migrations/*.sql | wc -l -> 157
    // This branch's file moved 166 -> 167 in the same edit, because main's 166
    // landed first and two files cannot share a prefix.
    //
    // 157 -> 159 (2026-08-22): TWO steps again, and again only one of them is
    // this branch's. 171_session_ended_reason.sql is the +1 this branch owns.
    // The other +1 is main RED ON THIS LINE BEFORE THIS BRANCH EXISTED — the
    // third time, after #447 and after the row above. #504 is the standalone
    // repair for it (157 -> 158, no migration of its own); this branch would be
    // red on main's arrears whether or not #504 lands first, so it carries the
    // measured number rather than a number that is only right after someone
    // else merges. MEASURED, never derived:
    //   origin/main @ d681023f: ls db/migrations/*.sql | wc -l -> 158  (pin said 157, RED)
    //   pr504:                  ls db/migrations/*.sql | wc -l -> 158  (pin says 158, correct)
    //   this branch:            ls db/migrations/*.sql | wc -l -> 159
    //   this branch:            git ls-tree --name-only HEAD db/migrations/ | grep -c sql -> 159
    //
    // RENUMBERED 169 -> 171 BEFORE LANDING, and this is the row the assertion
    // below was written for. #517 (feat/chat-run-controls) independently
    // authored 169_chat_turn_stopped_state.sql and 170_chat_per_turn_model.sql
    // against the same main. Both branches were correct in isolation and each
    // had a unique prefix WITHIN ITSELF, so neither branch's CI could see the
    // other: `pull_request` builds the merge of ONE pr into its base, and the
    // duplicate exists only in a merged tree that no run ever constructs. Git
    // does not conflict on two different filenames, so the second to land would
    // have put a duplicate 169 on main silently. 171 was chosen by checking
    // every open PR for a db/migrations addition, not by adding one to main's
    // highest — 169 and 170 are spoken for and 171 was the first free prefix
    // above them.
    //
    // 159 -> 160 (2026-08-31): NOT this branch's migration — this branch adds
    // NONE. main has carried 160 files against this pin of 159 since #517
    // landed its two, exactly as the row above predicted ("if #517 lands first
    // it adds two files"), and main has been RED on this line ever since. That
    // is the fourth time this pin has gone red on main's arrears rather than on
    // a branch's own change.
    //
    // MEASURED ON THE MERGED TREE, never derived, as this file has demanded
    // every time:
    //   origin/main:                 git ls-tree --name-only origin/main db/migrations/ | grep -c sql -> 160
    //   this branch:                 git ls-tree --name-only HEAD db/migrations/        | grep -c sql -> 160
    //   merge of main into this:     git merge-tree --write-tree origin/main HEAD, then
    //                                git ls-tree --name-only <tree> db/migrations/ | grep -c sql -> 160
    //   duplicate prefixes on main:  0
    // All three agree, so 160 is the count of the tree this branch produces and
    // not a number that only becomes right after somebody else merges.
    //
    // A NOTE FOR WHOEVER IS RED NEXT, because four occurrences is a pattern and
    // not bad luck: this assertion catches a migration that VANISHES, which is
    // worth catching. It cannot distinguish that from a migration somebody else
    // legitimately added, so every branch open across a landing inherits the
    // failure and each one pays to re-derive that it is not theirs. The
    // duplicate-prefix assertion below is the one that catches the dangerous
    // case, and it does so structurally. If this line goes red a fifth time on
    // arrears, the honest repair is to assert the count against the tree rather
    // than against a literal.
    //
    // 160 -> 162 on 2026-09-03. TWO, and only one of them is this branch's:
    // the literal said 160 while main at 388f90c4 already applies 161, so this
    // line was ALREADY RED ON MAIN — the exact "every branch open across a
    // landing inherits the failure" cost the note above predicts, paid here by
    // a branch that did not cause it. The other is `176_chat_entity.sql`.
    //
    // 162 -> 163 in the SAME branch: the spawn door moved into its own file
    // (`178_spawn_parent_may_be_a_chat.sql`) after this literal had already been
    // reasoned about, so the bump was made for one file and the split made it
    // two. The literal is the one line a clean rebase — or a clean refactor —
    // is worth nothing on.
    //
    // 163 -> 164 on the SAME DAY, by #574, and this is the third bump in one
    // afternoon: `177_container_kind.sql`. It CONFLICTED here rather than
    // auto-resolving, which is the good outcome and not the usual one — the
    // #441/#453 family is two branches making the IDENTICAL edit, which git
    // merges silently and one short. This branch carried 162 and main carried
    // 163, so the values differed and git had to ask.
    //
    // 164 -> 165, by `179_chat_tool_audit_provenance.sql` (Wave 2, L2-runtime),
    // and 165 -> 166 by `180_menu_chats_tab.sql` (Wave 2, L2-ui). That is the
    // fifth bump in two days and the third this line has CAUGHT rather than
    // inherited — the whole argument for the exact literal and against every
    // clever alternative.
    //
    // MEASURED on the tree actually being merged, never carried over from the
    // value that was here, and never from either side of the conflict:
    //   git ls-tree -r --name-only HEAD db/migrations | grep -c '\.sql$'  -> 166
    // cross-checked against origin/main after rebasing:
    //   git ls-tree -r --name-only origin/main db/migrations | grep -c   -> 165
    // (main 165, which now includes 177 from #574 and 179 from #578, plus this
    // branch's one file). `git ls-tree` rather than `ls`, so an untracked stray
    // .sql in the working directory cannot inflate the number.
    //
    // RE-MEASURE ON EVERY REBASE. Wave 2 ran four lanes on main at once and
    // three of them added a migration, so this literal is a merge conflict by
    // construction — which is the point. A conflict is the GOOD outcome: the
    // failure it exists to catch is the one that does NOT conflict, two
    // branches making the IDENTICAL edit, which git merges silently and one
    // short (#441/#453, three times in one afternoon).
    //
    // A NEW EXACT LITERAL, not `migrationFiles().length`: the note forbids the
    // live-computed form for a reason that still holds — it would pass on any
    // chain length and could no longer notice a chain that silently shrank,
    // which is the one thing this assertion exists to catch.
    //
    // 166 -> 171 (2026-09-04): THREE files, all from this one branch, and the
    // number was MEASURED on the merged tree rather than added to either side —
    // which is the whole instruction of every row above, and the row directly
    // above is the one that says a Wave-2 style landing makes this line a
    // conflict BY CONSTRUCTION and that the conflict is the good outcome.
    // This is that conflict, and this is the re-measurement:
    //   git ls-tree -r --name-only origin/main db/migrations | grep -c '.sql$' -> 168
    //   git ls-files db/migrations | grep -c '.sql$'                           -> 171
    //   duplicate prefixes                                                     -> 0
    // The branch side of this conflict said 116 and main's said 166; NEITHER is
    // the answer, exactly as this block has now recorded six times.
    //
    // The three files are 181_gemini_hermes_credentials.sql,
    // 182_cursor_credentials.sql and 183_credential_provider_rpc_guards.sql.
    // They were AUTHORED as 123/124/125 against a stale local base and
    // renumbered to 181-183 at this merge, because 123-180 are all taken on
    // main. Renumbering was free, which is the property the block above says
    // it is worth preserving: nothing is derived from a migration's number.
    //
    // 171 -> 172 (2026-09-05): ONE file, 184_menu_chats_tab_leaves.sql, and the
    // number is MEASURED on the merged tree exactly as every row above
    // instructs — not incremented from the branch's own side:
    //   git ls-tree -r --name-only origin/main db/migrations | grep -c '\.sql$' -> 171
    //   git ls-files db/migrations | grep -c '\.sql$'                           -> 172
    //   duplicate prefixes                                                      -> 0
    //   git rev-list --count HEAD..origin/main                                  -> 0
    // That last line is why the two measurements differ by exactly this
    // branch's one file: main had not moved under it. A migration landing on
    // main before this branch does makes this line a conflict BY CONSTRUCTION,
    // which the row above says is the good outcome — RE-MEASURE, do not add.
    //
    // AND THIS PIN IS WHY THE BRANCH WAS RED. The lane grepped this file for
    // '181_'/'182_'/'183_' looking for a chain enumeration and found only the
    // prose above, so it read the file as unaffected. The pin is a bare
    // integer: it names no migration and no version, so it is invisible to
    // every search phrased in terms of the thing being added. Any branch that
    // adds a migration file touches this line, and the only reliable way to
    // find that out before CI does is to know it is here.
    //
    // 172 -> 173 (2026-09-15): ONE file, 185_work_session_usage.sql (the
    // exit-time usage instrument on work_sessions), MEASURED on the merged
    // tree as every row above instructs:
    //   git ls-tree -r --name-only origin/main db/migrations | grep -c '\.sql$' -> 172
    //   ls db/migrations/*.sql | wc -l                                          -> 173
    //   duplicate prefixes                                                      -> 0
    //   git rev-list --count HEAD..origin/main                                  -> 0
    // Main had not moved under this branch, so the two differ by exactly its
    // one file. A migration landing on main first makes this a conflict BY
    // CONSTRUCTION — RE-MEASURE, do not add.
    //
    // 173 -> 174 (2026-09-15): ONE file, 186_menu_codebrain_tab_removed.sql
    // (the CodeBrain tab and its ref leave the menu), MEASURED the same way on
    // the merged tree rather than incremented:
    //   git ls-tree -r --name-only origin/main db/migrations | grep -c '\.sql$' -> 173
    //   ls db/migrations/*.sql | wc -l                                          -> 174
    //   duplicate prefixes                                                      -> 0
    //   git rev-list --count HEAD..origin/main                                  -> 0
    // Main had not moved under this branch either, so the two again differ by
    // exactly its one file. The prose above is right that this pin is a bare
    // integer invisible to any grep phrased as the thing being added — it was
    // found here by running the suite, which is the other way it says to find
    // it. RE-MEASURE, do not add.
    //
    // 174 -> 175 (187): ONE file, 187_work_session_sharing.sql (the two space
    // sharing defaults, work_sessions.drive_mode, the inheriting trigger, and
    // the re-defined grant_stream_attach). MEASURED the same way, not
    // incremented:
    //   git ls-tree -r --name-only origin/main db/migrations | grep -c '\.sql$' -> 174
    //   ls db/migrations/*.sql | wc -l                                          -> 175
    //   duplicate prefixes                                                      -> 0
    //   git rev-list --count HEAD..origin/main                                  -> 0
    // Main has not moved under this branch, so the two differ by exactly its
    // one file.
    //
    // 175 -> 178 (196): THREE files, and none of the three arithmetic is this
    // branch's alone. The pin is a statement about the tree that exists AFTER
    // this branch merges, and this branch is the THIRD of three to touch it in
    // one afternoon, so the number cannot be derived from what is on disk here.
    // Written out, because a bare integer is exactly what nobody can reconstruct
    // later:
    //
    //   base main fa9a9aed                                              176 files, pin 175
    //   #636  repairs the inherited red, adds no migration              176 files, pin 176
    //   #635  adds 195_*.sql                                            177 files, pin 177
    //   THIS  adds 196_kimi_groq_credentials.sql                        178 files, pin 178
    //
    // The 176/175 gap at the base is NOT this branch's to explain away:
    // 194_drawing_kind.sql landed on main in 5e1f9e1e ("Drawing as an entity,
    // with Excalidraw", #627) WITHOUT updating this number, so main has been red
    // on this assertion since it merged. That is precisely the failure every
    // paragraph above predicts — a bare integer no grep phrased as "drawing"
    // could ever reach. It is recorded here rather than quietly absorbed,
    // because a branch that silently fixes an inherited red teaches the next
    // author that the pin drifts harmlessly. #636 owns that repair.
    //
    // THIS BRANCH'S FILE WAS RENUMBERED 195 -> 196, and that is the load-bearing
    // half. #635 also adds a `195_*.sql`. Two files sharing a numeric prefix
    // survive every pre-merge check on both branches — git does not conflict on
    // two ADDED files with different names, `migrations-check.sh:70` sees one
    // tree at a time, and `db/migrate.mjs:146` only refuses the duplicate at
    // DEPLOY time, by which point it is on main. The duplicate-prefix assertion
    // below is the check that would have caught it, and it can only catch it
    // after the merge that creates it. So the collision is resolved BEFORE the
    // merge instead: #635 keeps 195_, this branch takes 196_.
    //
    // MEASURED on this branch's tree, not incremented:
    //   git ls-tree -r --name-only fa9a9aed db/migrations | grep -c '\.sql$' -> 176
    //   ls db/migrations/*.sql | wc -l                                       -> 177
    //   duplicate prefixes                                                   -> 0
    //
    // 177 on disk, 178 pinned: the one file of the difference is #635's 195_,
    // which is not in this worktree and cannot be. THIS ASSERTION IS THEREFORE
    // RED ON THIS BRANCH ALONE AND GREEN ONLY ONCE #635 HAS MERGED — deliberately,
    // and stated here so the next reader does not "fix" it back down to 177 and
    // hand main a silently-short count. If this branch ends up landing BEFORE
    // #635, this number is wrong and the correct edit is 177, not a re-guess.
    // 178 -> 181 (2026-09-23): 197, 198 and 199, the filesystem-skills migrations. MEASURED.
    // 181 -> 183 (2026-09-23, Jev lane F): 200_continue_a_session (#652, which
    // left this pin at 181 — main read 182 here) and 201_jev_runs. MEASURED.
    // 183 -> 184 (2026-09-23): 202_work_session_sharing_provenance. MEASURED:
    //   ls db/migrations/*.sql | wc -l -> 184, duplicate prefixes -> 0.
    // 184 -> 185 (Jev lane K): 203_account_service_keys, on top of #661's 202. MEASURED.
    // 185 -> 186 (M1-B): 204_session_bridge_keeps_the_tick. MEASURED:
    //   ls db/migrations/*.sql | wc -l -> 186, duplicate prefixes -> 0.
    // 186 -> 187 (space credentials SC-1, #678): 206_space_credentials, on top
    //   of #676's 204. MEASURED: ls db/migrations/*.sql | wc -l -> 187,
    //   duplicate prefixes -> 0. 205 is held by open #671 and re-bumps at its merge.
    // 187 -> 188 (change feed step 2, PR #671): 205_workspace_event_subject_ids,
    //   rebased onto main AFTER #678 took 206, so 205 fills the one gap the SC-1
    //   comment above reserved and the chain is contiguous 1..206 again.
    //   MEASURED: ls db/migrations/*.sql | wc -l -> 188, duplicate prefixes -> 0.
    // 188 -> 189 (M5/S1): 207_task_keyed_session_nudges. MEASURED:
    //   ls db/migrations/*.sql | wc -l -> 189, duplicate prefixes -> 0.
    // Measured 256 files after 291_set_work_state_claim.sql (PR #1028).
    // Committed chain includes 295_story_stale_progress.sql: 260 files.
    // +2 Tools 1/2 migrations (318_tools, 319_tool_run_tokens); includes the existing +1 main drift.
    // 278 -> 281. MEASURED: CI 38057520574, job 114229103548.
    expect(server.appliedMigrations.length).toBe(432 /* 518 the Gemini key. Measured 432 files. */ /* 517 the talk of voice rooms. Measured 431 files. */ /* 516 voice rooms. Measured 430 files. */ /* 514 progress of many tasks, 515 running sessions by status. Measured 429 files. */ /* 513 teammate rules. Measured 427 files with unique prefixes. */ /* 497 provenance of the work at hand. Measured 426 files with unique prefixes. */ /* 510 and 511 search. Measured 425 files with unique prefixes. */ /* 499 event and version retention. Measured 423 files with unique prefixes. */ /* 498 a skill scan writes only what changed. Measured 422 files with unique prefixes. */ /* 495 progress by id. Measured 421 files with unique prefixes. */ /* 496 one fix notice per group. Measured 420 files with unique prefixes. */ /* 494 bridge post approvals. Measured 419. */ /* 493 new product reads its own events. Measured 418 files with unique prefixes. */ /* 491 taken is carried out. Measured 414 files with unique prefixes. */ /* 490 agents outlive tm8. Measured 413 files with unique prefixes. */ /* 487 merge request stays. Measured 412 files with unique prefixes. */ /* 486 pull request state changed. Measured 411 files with unique prefixes. */ /* 480, 481 sessions come back. Measured 407 files with unique prefixes. */ /* 474 merge safety. Measured 398 files with unique prefixes. */ /* 466 saved logins. Measured 397 files with unique prefixes. */ /* 465 agent token and tool run limits. Measured 396 files with unique prefixes. */ /* 464 server operator gates. Measured 395 files with unique prefixes. */ /* 461 adds 21 Connect Apps catalog endpoints. Measured 394 files with unique prefixes. */ /* 460 repairs list_mcp_tokens (qualified created_at). Measured 393 files with unique prefixes. */ /* 459 adds DeepSeek credentials. Measured 392 files with unique prefixes. */ /* 455–458 add Grok, Antigravity, private contacts and planner statistics. Measured 391 files with unique prefixes. */ /* Main reminder migration 452 plus browser retry migration 453: measured 387 files and unique prefixes. */ /* Refreshed against main 920977a3e: measured 385 migration files, including vault 450/451; no duplicate prefixes. */ /* Refreshed against main 05faad33a: measured 383 migration files including 448_bridge_ask_reminders. */ /* 381 -> 382: 449_bridge_asks (L4 bridge asks, task 01a2451f-387e). MEASURED. */ /* 380 -> 381: 447_bridge_resume_report (bridge resume report, task 01a2447e-02ec), on main 7dfe1fbfd. MEASURED: ls db/migrations/*.sql | wc -l -> 381, duplicate prefixes -> 0. */ /* 379 -> 380: 445_skill_scan_restores_deleted_reference (W2: a rescanned file restores its soft-deleted skill reference; lands after 446, independent tables). MEASURED: ls db/migrations/*.sql | wc -l -> 380, duplicate prefixes -> 0. */ /* 378 -> 379: 446_agent_credential_headroom_opt_in (W1 Headroom opt-in, task 01a2245d-451e; 445 reserved by #1520). MEASURED: ls db/migrations/*.sql | wc -l -> 379, duplicate prefixes -> 0. */ /* 377 -> 378: 444_bridge_slack_thread_mode (Slack lane F: thread mode, one session per thread). MEASURED: ls db/migrations/*.sql | wc -l -> 378, duplicate prefixes -> 0. */ /* 376 -> 377: 443_bridge_slack_provider (Slack lane A: provider generalisation). MEASURED: ls db/migrations/*.sql | wc -l -> 377, duplicate prefixes -> 0. */ /* 375 -> 376: 442_bridge_session_answerer_and_media (session targets answer, files on every copy, voice-note transcripts). MEASURED: ls db/migrations/*.sql | wc -l -> 376, duplicate prefixes -> 0. */ /* 364 -> 366: 431_bridge_outbound_media (main, #1490) and 432_bridge_group_forks (D83). MEASURED: ls db/migrations/*.sql | wc -l -> 366, duplicate prefixes -> 0. */ /* 363 -> 364: 429_bridge_own_number_is_owner (main; rebase of #1487). MEASURED: ls db/migrations/*.sql | wc -l -> 364, duplicate prefixes -> 0. */ /* 361 -> 363: 427_bridge_progress_reactions (main, unmeasured) + 428_bridge_command_session_teammate (task 01a1937d-d745: /work on a session bridge runs as the session's teammate). MEASURED: ls db/migrations/*.sql | wc -l -> 363, duplicate prefixes -> 0. */ /* 360 -> 361: 426_bridge_groups (/split and /invite, the bridge makes groups; task 01a1933d-b1df follow-up). MEASURED: ls db/migrations/*.sql | wc -l -> 361, duplicate prefixes -> 0. */ /* 359 -> 360: 425_bridge_managed_sessions (bridges manage their sessions, R11 + R1/R3/R8; task 01a1933d-b1df). MEASURED: ls db/migrations/*.sql | wc -l -> 360, duplicate prefixes -> 0. */ /* 358 -> 359: 424_bridge_handover (Q7/Q8, D55/D56; authored as 411). MEASURED: ls db/migrations/*.sql | wc -l -> 359, duplicate prefixes -> 0. */ /* 357 -> 358: 423_bridge_connection_lifecycle (B1b-7, renumbered from 407). MEASURED. */ /* 355 -> 357: 421_bridge_connection_credentials + 422_bridge_runtime_connect_owner (B1b-5, renumbered from 405/406 on the merge of main a068d40f5). MEASURED. */ /* re-measured by the bridges merger on batch 7a over main 2c8cbb4d4: 355 .sql files, 0 duplicate prefixes (413-420). */ /* 332 -> 333: 420_bridge_participants (Bridges P; provisional number). MEASURED. */ /* 335 -> 336: 409_bridge_reply_here_only (Bridges B2-ticks follow-up, task 01a18bb9-eca7; provisional number; stacked on #1434). 334 -> 335: 406_bridge_message_badges (Bridges B2-ticks, task 01a189db-3067; provisional number). MEASURED on #1428 e2674ca31 + this branch: `ls db/migrations/*.sql | wc -l` -> 335, duplicate prefixes -> 0. 333 -> 334: 398_bridge_runtime_inbound_outbox (Bridges B1b-2, task 01a189f3-5ab5; provisional number). MEASURED on main 29a71ce27 + this branch: `ls db/migrations/*.sql | wc -l` -> 334, duplicate prefixes -> 0. 332 -> 333: 396_authored_from_origin_index (Bridges B1b-1 D31, task 01a189f3-57a4: one session/chat authored_from origin per source; numbered by the merger, B0b takes 397). MEASURED on main 357c5c426 + this branch: `ls db/migrations/*.sql | wc -l` -> 333, duplicate prefixes -> 0. 331 -> 332: 395_bridge_schema (Bridges B0a). MEASURED. */ /* 343 -> 344: 418_bridge_link_followups (B3 follow-up, task 01a18c06-804e; above R's 409). */ /* 342 -> 343: 417_bridge_link_codes (B3; authored as 402, renumbered onto main 556b8cc5a; main has 342 .sql files). */ /* 342 -> 343: 416_bridge_memory_proposals (Bridges R; authored as 403, renumbered onto main 556b8cc5a, which has 342 .sql files; B3 takes 417). MEASURED. */ /* 338 -> 339: 415_bridge_summary_log_anchor (Bridges S follow-up, task 01a18bb5-2d6f: S folds onto 399's bridge_log_anchor). MEASURED: ls db/migrations/*.sql = 339 on origin/main b1e89eb03 + this branch. */ /* 341 -> 342: 414_bridge_commands_followup (Bridges B1b-6, #1444; add-only follow-up to 401). MEASURED on main 32db3b4e0 + this branch: `ls db/migrations/*.sql | wc -l` -> 342, duplicate prefixes -> 0. */ /* 338 -> 339: 413_bridge_inbound_completion (Bridges B1b-8, task 01a18bb0-d554; provisional number). MEASURED on main b1e89eb03 + this branch: `ls db/migrations/*.sql | wc -l` -> 339, duplicate prefixes -> 0. 337 -> 338: 400_bridge_chat_summaries (Bridges S, #1438; authored as 418; kept below 403/420, no shared object). MEASURED by the merger on the batch-5 tree. */ /* re-measured by the bridges merger on batch 6b over main 67eb44d7c: 347 .sql files, 0 duplicate prefixes (416 B2-ticks, 418 labels, 414/412 F). */ /* re-measured by the bridges merger on batch 6b: 345 .sql files, 0 duplicate prefixes (407 B2-ticks, 417 labels, 416/418 F). */ /* 333 -> 334: 417_labels (Bridges B0b; authored as 391, renumbered by the merger above B1b-1). MEASURED. */ /* 334 -> 335: 407_bridge_message_badges (Bridges B2-ticks, task 01a189db-3067; provisional number). MEASURED on #1428 e2674ca31 + this branch: `ls db/migrations/*.sql | wc -l` -> 335, duplicate prefixes -> 0. 333 -> 334: 398_bridge_runtime_inbound_outbox (Bridges B1b-2, task 01a189f3-5ab5; provisional number). MEASURED on main 29a71ce27 + this branch: `ls db/migrations/*.sql | wc -l` -> 334, duplicate prefixes -> 0. 332 -> 333: 396_authored_from_origin_index (Bridges B1b-1 D31, task 01a189f3-57a4: one session/chat authored_from origin per source; numbered by the merger, B0b takes 417). MEASURED on main 357c5c426 + this branch: `ls db/migrations/*.sql | wc -l` -> 333, duplicate prefixes -> 0. 331 -> 332: 395_bridge_schema (Bridges B0a). MEASURED. */ /* re-measured by the bridges merger on batch 6a over main e287bd6ed: 341 .sql files, 0 duplicate prefixes (401 B1b-4, 407 L; main has 415 mcp). */ /* re-measured by the bridges merger on batch 6a: 340 .sql files, 0 duplicate prefixes (401 B1b-4, 415 L). */ /* 338 -> 339: 401_bridge_commands (Bridges B1b-4, task 01a189f3-b4ae). MEASURED on main b1e89eb03 + this branch: `ls db/migrations/*.sql | wc -l` -> 339, duplicate prefixes -> 0. */ /* 337 -> 338: 400_bridge_chat_summaries (Bridges S, #1438; authored as 418; kept below 403/420, no shared object). MEASURED by the merger on the batch-5 tree. */ /* 336 -> 337: 399_bridge_access_provenance (Bridges B1b-3, #1429; kept below 403/420, no shared object). MEASURED by the merger on the batch-5 tree. */ /* 335 -> 336: 398_bridge_runtime_inbound_outbox (Bridges B1b-2, #1428; kept below main's 403/420, no shared object). MEASURED by the merger on the batch-5 tree. */ /* 334 -> 335: 420_work_session_boot_phase (lane C, #1404) on top of G; MEASURED on the final integration tree (ls db/migrations/*.sql = 335). 333 -> 334: 403_node_ghost_sessions (lane G, #1389, task 01a182da-1558: ghosts retired in every space through node doors; authored as 378, then 391 and 417, renumbered to 403 by the coordinator). MEASURED on main 29a71ce27 + #1389: `ls db/migrations/*.sql | wc -l` -> 334, duplicate prefixes -> 0. */ /* 332 -> 333: 396_authored_from_origin_index (Bridges B1b-1 D31, task 01a189f3-57a4: one session/chat authored_from origin per source; numbered by the merger, B0b takes 417). MEASURED on main 357c5c426 + this branch: `ls db/migrations/*.sql | wc -l` -> 333, duplicate prefixes -> 0. 331 -> 332: 395_bridge_schema (Bridges B0a). MEASURED. */); // 330 -> 331: 385_loop_run_claim (loops PR2, 01a182d5-de68; authored as 382, renumbered by the coordinator above #1389's 378; kept at 385 below main's 387-390, with which it shares no object). MEASURED on the loops integration tree (PR1 + PR2 on main 68a6e5b51): `ls db/migrations/*.sql | wc -l` -> 331, duplicate prefixes -> 0. // 329 -> 330: 384_loops_first_class (loops PR1; kept at 384 below main's 387-390, with which it shares no object but 390's identical header_kind_allowed). MEASURED on this merged head: `ls db/migrations/*.sql | wc -l` -> 330, duplicate prefixes -> 0. // 328 -> 329: 390_tool_selection_headers (Tools v2 PR-E, task 01a182cd-c865: tools carry authored selection headers, header_kind_allowed lists the ten-kind union incl. tool and loop; authored as 380, renumbered above main's top per the PR-cleanup ordinal rule). MEASURED on this head: `ls db/migrations/*.sql | wc -l` -> 329, duplicate prefixes -> 0. // 327 -> 328: 389_scheduled_tool_runs (Tools v2 PR-C, task 01a182cd-2f12: a loop can run a tool, start_tool_session gains p_triggered_by_loop_id on 388's body; authored as 379, renumbered above main's top per the PR-cleanup ordinal rule). MEASURED on this head: `ls db/migrations/*.sql | wc -l` -> 328, duplicate prefixes -> 0. // 326 -> 327: 388_tool_versions_undebounced (Tools v2 PR-F, task 01a183cd: every tool write stores its own version and runs pin the execution version; authored as 381, renumbered above main's top per the PR-cleanup ordinal rule). MEASURED on this head: `ls db/migrations/*.sql | wc -l` -> 327, duplicate prefixes -> 0. // 325 -> 326: 387_claim_text_vertical_tab (task 01a184cf: E'\v' is the letter v, so three whitespace trims stripped it; number reserved by the coordinator, merged ahead of 378-386). MEASURED on this head: `ls db/migrations/*.sql | wc -l` -> 326, duplicate prefixes -> 0. // 324 -> 325: 377_mcp_refresh_failures_and_revoke_all (#1330, authored as 352, renumbered above main's top 376). MEASURED. // 323 -> 324: 376_chat_recovery_sweep_all_chats (#1298, authored as 338, renumbered above main's top 375). MEASURED: ls db/migrations/*.sql | wc -l on the merged tree. 322 -> 323: 375_loop_executor_scope (#1365, the loop executor reads due loops across spaces; authored as 360, renumbered above main's top 374 per the PR-cleanup ordinal rule). MEASURED on this merged head: `ls db/migrations/*.sql | wc -l` -> 323, duplicate prefixes -> 0. // 321 -> 322: 374_credential_session_ending_sweep (#1281; authored as 334, then 360/368, renumbered above main's top 373 per the PR-cleanup ordinal rule). MEASURED on this merged head: `ls db/migrations/*.sql | wc -l` -> 322, duplicate prefixes -> 0. Previously noted as 368_credential_session_ending_sweep (a login terminal's work session ends instead of reading 'spawning' forever, fix/reap-stale-spawning-sessions, #1281). MEASURED: ls db/migrations/*.sql | wc -l -> 322, duplicate prefixes -> 0. // 320 -> 321: 373_session_home_owner_facts (#1282, owner facts for space-key session homes; authored as 335, renumbered above main's top 372 per the PR-cleanup ordinal rule). MEASURED on this rebased head: `ls db/migrations/*.sql | wc -l` -> 321, duplicate prefixes -> 0. // 319 -> 320: 372_work_session_home_facts (authored as 334, renumbered above main's top 371 per the PR-cleanup ordinal rule; MEASURED on this merged head: `ls db/migrations/*.sql | wc -l` -> 320, duplicate prefixes -> 0) (node-admin facts read for the Codex home reclaim, fix/codex-home-reclaim, #1279). MEASURED: ls db/migrations/*.sql | wc -l -> 320, duplicate prefixes -> 0. // 318 -> 319: 371_linked_mirrors_schedule_their_own_hydration (#522: link_commit/link_pull_request enqueue their own tracking hydration; authored as 173, renumbered above main's top 370 per the PR-cleanup ordinal rule). MEASURED on this merged head: `ls db/migrations/*.sql | wc -l` -> 319, duplicate prefixes -> 0. 317 -> 318: 370_space_credential_readiness_per_used_provider (#955, R1/S7b: readiness per used provider; authored as placeholder 995, renumbered above main 351140798's top 367 per the PR-cleanup ordinal rule, 368/369 held by parked #847/#947). MEASURED on this rebased head: `git ls-tree HEAD db/migrations/` .sql count -> 318, duplicate prefixes -> 0. 316 -> 317: 367_repoint_resume_gate_and_history (#1014, tasks 01a0fb56/01a0fb58/01a0fb59-5ec0: 1-arg resume gate, expire_pending identity guard, tombstone history; authored as placeholder 991, renumbered above main f9e71d234's top 366 per the PR-cleanup ordinal rule). MEASURED on this merged head: `ls db/migrations/*.sql` count -> 317, duplicate prefixes -> 0. 315 -> 316: 366_credential_definers_link_scope (#1006, task 01a0fb54: link-scope refusal in the 4 remaining credential definers; authored as placeholder 990, renumbered above main 47f0bf470's top 365 per the PR-cleanup ordinal rule). MEASURED on this merged head: `ls db/migrations/*.sql` count -> 316, duplicate prefixes -> 0. 314 -> 315: 365_workflow_tables_rls (#1363, DB follow-up 3: RLS on the four workflow tables, task 01a17933-2b0f; authored as 363, renumbered above main bd9372999's top 364 per the PR-cleanup ordinal rule). MEASURED on this rebased head: `git ls-tree HEAD db/migrations/` .sql count -> 315, duplicate prefixes -> 0. 313 -> 314: 364_internal_definer_functions_not_public (#1357: internal SECURITY DEFINER helpers no longer executable by PUBLIC; authored as 360, renumbered above main 437bd9ea1's top 362 per the PR-cleanup ordinal rule, 363 held by #1363). MEASURED on this rebased head: `git ls-tree HEAD db/migrations/` .sql count -> 314, duplicate prefixes -> 0. 312 -> 313: 362_drop_duplicate_indexes (drops 4 indexes that duplicate a UNIQUE constraint's index, PR #1361). MEASURED on this head (main fe2a0b723 + #1361): `ls db/migrations/*.sql | wc -l` -> 313, duplicate prefixes -> 0. 311 -> 312: 359_mcp_test_call_audit (B51: connector test calls audited via=test, task 01a15e18-7a1b; was 353, renumbered above 358 per B65). MEASURED on this rebased head: `ls db/migrations/*.sql | wc -l` -> 312, duplicate prefixes -> 0. 310 -> 311: 357_mcp_tokens (member-owned MCP tokens on /mcp, task 01a15b8a-ace6). MEASURED on this rebased head: `ls db/migrations/*.sql | wc -l` -> 311, duplicate prefixes -> 0. 308 -> 310: MEASURED on this tree, never incremented — `ls db/migrations/*.sql | wc -l` -> 310, duplicate prefixes -> 0. The pin read 308 while origin/main already carried 309 files (354_mcp_chat_selection_rebind landed in #1331 without re-measuring this literal), so TWO files are accounted for here and only one of them is this branch's: 354 (main's, unmeasured) and 358_mcp_session_provenance_reads_the_binding (B61/S23, this branch). Re-measured rather than added to either side, which is the instruction every row below restates. 307 -> 308: 349_mcp_google_catalog_endpoints (Google catalog cards get their identity URLs). MEASURED: ls db/migrations/*.sql | wc -l -> 308, duplicate prefixes -> 0. 306 -> 307: 345_mcp_requests_and_chat_selections (MCP connectors P0, task 01a15b8a). MEASURED on this rebased head: `ls db/migrations/*.sql | wc -l` = 307, duplicate prefixes -> 0. // 303 -> 306: 348_loop_firing_provenance and 351_mcp_inherited_root_stands_alone (task 01a15cf6-127b), AND 347_triggered_by_provenance_guard, which #1326 merged WITHOUT bumping this pin — main's own count is 304 against a pin of 303, so this also repairs that. MEASURED on this rebased head, never merged: ls db/migrations/*.sql | wc -l -> 306, duplicate prefixes -> 0. // 302 -> 303: 346_mcp_call_audit (§5.6 per-call audit, task 01a15b8a). MEASURED: ls db/migrations/*.sql | wc -l. // 301 -> 302: 344_mcp_server_key_lock (readable connector server keys: the key guard takes a per-Space advisory lock and a key can no longer forge a tool prefix, task 01a15b8a). MEASURED on this rebased head: `ls db/migrations/*.sql | wc -l` = 302, duplicate prefixes -> 0. // 300 -> 301: 350_mcp_chain_source_binding_required (B35/B36: a provenance chain may not name a source with no binding row, task 01a15cf6-127b). MEASURED: ls db/migrations/*.sql | wc -l -> 301, duplicate prefixes -> 0. // 299 -> 300: 343_mcp_provenance (§6 provenance chain recorded and re-checked, task 01a15b8a). // 298 -> 299: 342_mcp_oauth_pending (MCP Connectors P0 pending OAuth state, task 01a15b8a-923d). Both sides of this rebase claimed 299 — #1315 counting its own 342 and this branch counting its own 343 — so the number is MEASURED, not merged: `ls db/migrations/*.sql | wc -l` = 300, duplicate prefixes -> 0. // 296 -> 298: 340_mcp_connector_catalog_fields + 341_mcp_credential_scope_and_keys (MCP Connectors P0 data model, task 01a15b8a); `ls db/migrations/*.sql | wc -l` = 298, duplicate prefixes -> 0. MEASURED. // 295 -> 296: 356_chat_turn_team_pinned (#1313); `ls db/migrations/*.sql | wc -l` = 296. MEASURED. // 294 -> 295: 336_mcp_oauth_client_secret_env (334/335 are claimed by open PRs #1279, #1281, #1282) (preregistered OAuth client secret named by server env, Slack MCP).
    // 293 -> 294: 333_space_link_target_name_pinned (agent sessions see a signed-in link's target name, task 01a152f2). MEASURED: ls db/migrations/*.sql | wc -l -> 294, duplicate prefixes -> 0. // 292 -> 293: 332_chat_continuity (chat harness: Codex in chat, portable history; was 315 on the Oct 10 stack). MEASURED: ls db/migrations/*.sql | wc -l -> 293, duplicate prefixes -> 0. // 291 -> 292: 331_entity_counter_authored_links (authored_from counted on session/chat tiles, distinct per peer, task 01a14af9). MEASURED: ls db/migrations/*.sql | wc -l -> 292, duplicate prefixes -> 0. // 290 -> 291: 330_launched_by (launched_by edge replaces spawn parentId, task 01a14a9e). MEASURED: ls db/migrations/*.sql | wc -l -> 291, duplicate prefixes -> 0. // 289 -> 290: 329_entity_counter_pr_artifact_drawing_links (link counts for list tiles, task 01a14a66; written as 328, renumbered after 327/328 chat). MEASURED: ls db/migrations/*.sql | wc -l -> 290, duplicate prefixes -> 0. // 287 -> 289: 327_authored_from_chat (chat 'created here' origin) and 328_chat_turn_team (composer team), task 01a14a4a / 01a14a32. MEASURED: ls db/migrations/*.sql | wc -l -> 289, duplicate prefixes -> 0. // 285 -> 286: 325_drop_op_requests (removes the L5 kind). 286 -> 287: 326_space_admin_projects (Projects add, task 01a13574; renumbered from 324). MEASURED: ls db/migrations/*.sql | wc -l -> 287. // 284 -> 285: 323_tool_run_human_tokens (human tool-run bearer). MEASURED: ls db/migrations/*.sql | wc -l -> 285. // 283 -> 284: 322_design_to_craft (Craft L1, PR #1169). MEASURED: ls db/migrations/*.sql | wc -l -> 284. // 282 -> 283: 321_craft_workspaces (Craft L3, PR #1168; 315-317 stay holes). MEASURED: ls db/migrations/*.sql | wc -l -> 283. // 281 -> 282: 320_entity_seen_policy_initplan (PR #1174, after the Tools 318/319). MEASURED: ls db/migrations/*.sql | wc -l -> 282. // +1 seen entities (313). // 275 -> 277 (MW W1.1 + W2.1, task 01a11710, PR #1103): 311_multiple_workspaces and 312_workspace_management, renumbered from 310/311 at the merge of main's 310_coalesce_updated_activity. MEASURED: ls db/migrations/*.sql -> 277, duplicate prefixes -> 0. 274 -> 275 (task 01a1163b-1792): 310_coalesce_updated_activity. MEASURED: ls db/migrations/*.sql -> 275, duplicate prefixes -> 0. 272 -> 274 (P0b parts B and C, task 01a10c66, PR #1087): 308_canonical_edges_rows and 309_session_teammate_participates_only. MEASURED: ls db/migrations/*.sql -> 274, duplicate prefixes -> 0. 271 -> 272 (P0b canonical edges, task 01a10c66, PR #1071): 303_canonical_edges, on main a67884d4c. MEASURED: ls db/migrations/*.sql -> 272, duplicate prefixes -> 0. 270 -> 271 (P0i, task 01a111b4, #1073): 307_task_story_progress, after main 7c1a83e4a's 306 (P0e). MEASURED: ls db/migrations/*.sql -> 271, duplicate prefixes -> 0. // 269 -> 270 (P0e, task 01a111b1): 306_tracking_worker_scope, after main c076e79f7's 302 (P0a). MEASURED: ls db/migrations/*.sql -> 270, duplicate prefixes -> 0. // 268 -> 269 (Spec D1, P0a): 302_session_outcome_and_claims. // 267 -> 268 (Spec D, task 01a11117): 305_workspaces, on main 30083521d. MEASURED: ls db/migrations/*.sql -> 268. 266 -> 267 (Craft → Designs lane A, task 01a1118f): 304_design_kind. MEASURED on origin/main 0edaefe41 + this lane: ls db/migrations/*.sql -> 267, duplicate prefixes -> 0. // 263 -> 266 (W9c, task 01a1108a): 301_remote_space_links, after #1053 (299) and #1054 (300) merged. MEASURED on the merged base: ls db/migrations/*.sql -> 266, duplicate prefixes -> 0. // 254 -> 255: 290_space_credential_shares (task 01a10201, PR #1024; merged as placeholder 992, renumbered). MEASURED. // 253 -> 254: 289_story_rollup_scope (task 01a0fe62-d94f, #1019). MEASURED on the merged tree: git ls-files db/migrations .sql -> 254, duplicate prefixes -> 0. // 252 -> 253: 288_story_status_door (task 01a0fe59-f01f, #1018). MEASURED: git ls-files db/migrations .sql -> 253, duplicate prefixes -> 0. // 249 -> 252 (main sync): 283_story_kind + 284_style_entities, and 287_entity_content_op_request_arm. MEASURED. // 247 -> 248 (L3, 279_cross_space_refs). MEASURED. // 245 -> 247 (#996, space-scoped projects L1): 282_path_grants, plus main #992's 277_attention_session_runner, which landed without moving this pin. MEASURED: ls db/migrations/*.sql | wc -l -> 247, duplicate prefixes -> 0. // 244 -> 245 (lane L4, W7b cross-space spawn): 281_space_link_spawn (277 path_grants, 279, 280 reserved for sibling lanes), one new file. // 243 -> 244: 278_space_link_inbound, one new file (L2, D2). MEASURED: ls db/migrations/*.sql | wc -l -> 244, duplicate prefixes -> 0. // 242 -> 243: 276_chat_model_switchable, one new file. MEASURED IN THIS TREE: ls db/migrations/*.sql | wc -l -> 243, duplicate prefixes -> 0. // 241 -> 242 (W4 follow-up, task 01a0dc09, PR #951): 275_revoke_listed_auth_session_comment, comment only, after #942's 274 on main aa46bd8b. MEASURED: git ls-files 'db/migrations/*.sql' | wc -l -> 242, duplicate prefixes -> 0. // 240 -> 241 (lane L3, R845-F4/F7, PR #942): 274_worktree_repo_source, after main b790934d4's 273. MEASURED: git ls-files 'db/migrations/*.sql' | wc -l -> 241, duplicate prefixes -> 0. // 239 -> 240 (credentials R1 lane S1, task 01a0e268, PR #938): 273_session_credential_binding (placeholder 99x on the lane; set at the merge position after main 79efe3fb's 272). MEASURED on the merged tree: git ls-files 'db/migrations/*.sql' | wc -l -> 240, duplicate prefixes -> 0. // 238 -> 239 (credentials R1 lane S7, task 01a0e268, #939): 272_space_credential_readiness (placeholder 997 on the lane; set at the merge position after main 1e53e1650's 271). MEASURED on the merged tree: git ls-files 'db/migrations/*.sql' | wc -l -> 239, duplicate prefixes -> 0. // 237 -> 238 (credentials R1 lane S6, task 01a0e268, #937): 271_server_only_space_credentials (placeholder 998 on the lane and on tm8/credentials-r1; renumbered to 271 by the Release Owner when composing R1 for main, after main 2565e40f4's 270). Main + own delta: 237 + 1. MEASURED on the composed tree: git ls-files db/migrations .sql -> 238, duplicate prefixes -> 0. // 236 -> 237 (task 01a0e24d, the 255 usage fix): 270_space_credential_usage_ownerless, after 269_entity_action_facts. MEASURED: git ls-files db/migrations .sql -> 237, duplicate prefixes -> 0. // 235 -> 236 (#935, task 01a0e24d): 269_entity_action_facts, merged as placeholder 999 and renamed to 269 before prod applied it (tm8_prod's applied_migrations ended at 268, no 999 row). MEASURED on the renamed tree: git ls-files db/migrations .sql -> 236, duplicate prefixes -> 0. // 234 -> 235 (W5 #917): 268_space_logins (placeholder 995, then 264, then 267; renumbered to 268 at merge position after #923's 267; 262 stays a hole). Main + own delta: main 2fa4999f's 234 + 1. MEASURED on the merged tree: git ls-files db/migrations .sql count -> 235, duplicate prefixes -> 0. // 233 -> 234: 267_launch_v3_new_task_and_dispatcher_routing (launch v3 C, #923). MEASURED.    // // 230 -> 233: the three Attention v2 migrations (#915): 264_attention_v2_schema (S3), 265_attention_v2_verbs (S4), 266_attention_system_signals (S6), renumbered from 260-262 at the merge of main 0be3b796 (main took 260, 261 and 263; open #923/#866 claim 262/263). Main + own delta: 230 + 3. MEASURED: ls db/migrations/*.sql | wc -l -> 233, duplicate prefixes -> 0. // 229 -> 230: 263_forms_write_in_default_on (task 01a0df2d, #919; 262 claimed by open #866/#915/#923; set at merge position after #885). Main + own delta: 9975bbad's 229 + 1. MEASURED: ls db/migrations/*.sql | wc -l -> 230, duplicate prefixes -> 0. // 228 -> 229 (W8 #885): 261_remote_servers (renumbered from placeholder 991 at merge position after #884's 260). Main + own delta: 5845ff8b's 228 + 1. MEASURED on the merged tree: git ls-files db/migrations .sql count -> 229, duplicate prefixes -> 0. // 227 -> 228 (W7 #884): 260_space_link_invoke (placeholder 990, then 258; renumbered to 260 at merge position after #865's 259 so prod never applies 258 after 259). Main + own delta: fa64696b's 227 + 1. MEASURED on the merged tree: git ls-tree HEAD db/migrations/ .sql count -> 228, duplicate prefixes -> 0. // 226 -> 227 (W11 backfill #865): 259_space_owned_projects_backfill (was 235; set at merge position after main's 257 and #884's claimed 258). Main + own delta: 226 + 1. MEASURED. If #884 lands first this is 228. // 225 -> 226 (W10c #904): 257_credential_attach_gate (renamed from placeholder 997; set at merge position after #898). Main + own delta: #898's 225 + 1. MEASURED on the merged tree: ls db/migrations/*.sql | wc -l -> 226, duplicate prefixes -> 0. // 224 -> 225 (W7p #898): 256_space_link_provenance (renamed from placeholder 992; set at merge position after #869). Main + own delta: #869's 224 + 1. MEASURED on the merged tree: ls db/migrations/*.sql | wc -l -> 225, duplicate prefixes -> 0. // 223 -> 224: 255_credential_ops (W10b #869; set at merge position after #864; renamed from placeholder 998). Main + own delta: main d8343503's 223 + 1 (base 219, ours 220). MEASURED on the merged tree: ls db/migrations/*.sql | wc -l -> 224, duplicate prefixes -> 0. // 221 -> 223 (W6 #864): 250_space_link_kinds + 251_space_link_tokens. Main + own delta: main ad33322c's 221 (#906) + 2 (base 219, ours 221). MEASURED on the merged head: ls db/migrations/*.sql | wc -l -> 223, duplicate prefixes -> 0. // 220 -> 221: 254_attention_writes_emit_full_upsert (Attention v2 S2, task 01a0de49; set at merge position after #902). MEASURED: ls db/migrations/*.sql | wc -l -> 221, duplicate prefixes -> 0. // 219 -> 220: 252_attention_badges (Attention v2 S1-server, task 01a0ddd1; 250/251 left to WIP #864; set at merge position after #903). MEASURED: git ls-tree HEAD db/migrations/ .sql count -> 220, duplicate prefixes -> 0. // 218 -> 219: 253_chat_authored_delivery_source (#901, merged with this pin unbumped; fix-forward). MEASURED: ls db/migrations/*.sql | wc -l -> 219, duplicate prefixes -> 0. // 217 -> 218: 239_credential_entities (W10a #863; pin at merge position after #861). MEASURED: git ls-tree HEAD db/migrations/ .sql count -> 218, duplicate prefixes -> 0. // 216 -> 217: 247_command_ledger_session_space_pin (W3-audit S3, task 01a0db50; #861, ordinal 247 kept and pin taken at merge position after #857). MEASURED: git ls-tree HEAD db/migrations/ .sql count -> 217, duplicate prefixes -> 0. // 215 -> 216: 249_w4_auth_sessions_list_revoke (W4 #857; set at merge position after #860; sorts after 248). MEASURED: git ls-tree HEAD db/migrations/ .sql count -> 216, duplicate prefixes -> 0. // 214 -> 215: 246_mark_notification_read_space_pin (W3-audit S2, task 01a0db30; train 1 after #854). MEASURED: git ls-tree HEAD db/migrations/ .sql count -> 215, duplicate prefixes -> 0. // 213 -> 214: 236_auth_session_issued_here (Relay, task 01a0da1f; train 1, stacked on #870 e6244553). MEASURED: git ls-tree HEAD db/migrations/ .sql count -> 214, duplicate prefixes -> 0. // 212 -> 213: 248_member_tombstone_restore_join_and_enter (forward fix for #848). MEASURED: git ls-tree --name-only HEAD db/migrations/ | grep -c '\.sql$' -> 213, duplicate prefixes -> 0. // 211 -> 212: 234_space_owned_projects (#845 W11-model, rebased onto main d11e0be5; 235 split out to #865). MEASURED: git ls-tree -r --name-only <rebased tree> db/migrations | grep -c .sql -> 212, duplicate prefixes -> 0. // 210 -> 211: 233_space_enter_and_pin (W3-server, on main bd1841bf). MEASURED: git ls-tree --name-only HEAD db/migrations/ | grep -c '\.sql$' -> 211, duplicate prefixes -> 0. // 209 -> 210: 232_member_tombstone (G6, W1-server; renumbered from 231, which Chat Context took first). MEASURED: ls db/migrations/*.sql | wc -l -> 210, duplicate prefixes -> 0. // 208 -> 209: 231_chat_context (Chat Context; renumbered from 230, which I7 took first). MEASURED: ls db/migrations/*.sql | wc -l -> 209, duplicate prefixes -> 0. // 207 -> 208: 230_jev_calls_references_group (I7). MEASURED: ls db/migrations/*.sql | wc -l -> 208, duplicate prefixes -> 0. // 206 -> 207: 229_space_chat_defaults (entity chat G). MEASURED: ls db/migrations/*.sql | wc -l -> 207. // 205 -> 206: 228_project_link_guards (doc 15 B3/B4, W0c). MEASURED: ls db/migrations/*.sql | wc -l -> 206, duplicate prefixes -> 0. // 203 -> 205: 226_auth_session_space + 227_session_space_pin (W0a). MEASURED: ls db/migrations/*.sql | wc -l -> 205, duplicate prefixes -> 0. // 202 -> 203: 225_analyze_never_analyzed_tables (#807). MEASURED: ls db/migrations/*.sql | wc -l -> 203, duplicate prefixes -> 0. // 201 -> 202: 224_profile_draft_context_keys (I5b #761). MEASURED: ls db/migrations/*.sql | wc -l -> 202. // 200 -> 201: 223_entity_headers_lenient. MEASURED: ls db/migrations/*.sql | wc -l -> 201. // 199 -> 200: 222_forms_pending_viewer_in_space. MEASURED. // 197 -> 199: 220_secdef_membership_once_per_statement (#777, landed unpinned) + 221_forms_redeliver_and_pending (Forms W3). MEASURED. // 196 -> 197: 218_rls_membership_once_per_statement (#770). MEASURED. // 195 -> 196: 216_entity_headers (headers I3). MEASURED. // 194 -> 195: 215_forms_delivery_spawn_modes (Forms W2 spawn modes). MEASURED. // 193 -> 194: 214_forms_delivery (Forms W2). MEASURED. // 192 -> 193: 212_orchestration_flow_edges (Craft produces/consumes). MEASURED. // 191 -> 192: 211_forms_ops (Forms W1). MEASURED. // 189 -> 190: 208_event_subject_ids_canonical_set (change feed step 3); 190 -> 191: 209_forms_foundation (Forms W0). MEASURED.

    // EVERY PREFIX IS UNIQUE. The count pin above catches a file that VANISHES;
    // it is structurally incapable of catching the failure that has now happened
    // twice on these two branches in one afternoon, because that failure is two
    // branches making the IDENTICAL edit to this number about a merged tree
    // neither of them can see. Git does not conflict on an identical edit, so
    // the merge is silent and main inherits duplicate prefixes with a count that
    // is quietly one short.
    //
    // `db/migrate.mjs:146` already refuses a duplicate at DEPLOY time, and that
    // is the wrong end: by then it is on main. This says it in the suite that
    // owns the chain's invariants, where it is a named red rather than a
    // `fail()` in another job — and it also covers the scratch-database path,
    // which reaches `migrationFiles()` directly and never runs the runner at all.
    // Unlike the count, it needs no guess about the future and cannot be
    // merged away by agreement between two branches that are both wrong.
    const prefixes = server.appliedMigrations.map((file) => file.slice(0, 3));
    expect(new Set(prefixes).size, `duplicate migration prefix in ${prefixes.length} files`)
      .toBe(prefixes.length);
    expect(server.appliedMigrations).toEqual([...server.appliedMigrations].sort());
    expect(server.appliedMigrations.every((f) => /^\d{3}_[a-z0-9_]+\.sql$/.test(f))).toBe(true);
  });

  /**
   * INSTRUMENT GATE. Until this is green, every other row in the table is
   * uninterpretable: a body the schema rejected produces a 400 at `:166` that
   * looks, from outside, exactly like a handler declining the input.
   */
  it('INSTRUMENT: no generated body was rejected by its own schema', () => {
    const rejected = rows.filter((r) => r.verdict === 'SCHEMA_400');
    expect(
      rejected.map((r) => `${r.op}: ${r.errorMessage ?? ''}`),
      'These are GENERATOR failures, not findings. The sweep cannot speak about these operations.',
    ).toEqual([]);
    expect(rows.every((r) => r.schemaAccepts)).toBe(true);
  });

  /**
   * THE OTHER HALF OF THE DETECTOR — red on known-bad.
   *
   * Everything above rests on `:166` being a LIVE gate: "the schema accepted
   * this body, therefore the 400 came from the handler" is vacuous if
   * `validate()` never rejects anything. A sweep in which every body passes
   * proves the gate is OPEN exactly as well as it proves the bodies are good.
   *
   * So: send a body the schema demonstrably REJECTS to a schema-bound operation
   * and require a 400. Then send the SAME body to an operation with NO schema
   * entry and require it is NOT rejected the same way — which is what shows the
   * 400 is attributable to the TABLE rather than to some blanket body check
   * elsewhere in the frame.
   */
  it('CONTROL: server.ts:166 rejects a schema-invalid body on the very operation it accepted a valid one for', async () => {
    // A WITHIN-OPERATION comparison, deliberately: same operation, same
    // handler, same path, two bodies. Anything that differs between the two
    // responses is attributable to the body alone. (An across-operation
    // comparison would have confounded the gate with the handler, and the
    // first draft of this control also could not send a body to a GET.)
    const op = 'messages.delete' as OperationName;
    const path = bindPath(op, { id: ABSENT_ID });
    const schema = SCHEMAS[op];
    expect(schema, 'control requires messages.delete to stay schema-bound').toBeDefined();

    const poison = { __w5_not_a_field__: 'rejected by every .strict() DTO' };
    const valid = bodyFor(op, schema!);

    // The in-process premise, asserted rather than assumed.
    expect(schema!.safeParse(poison).success).toBe(false);
    expect(schema!.safeParse(valid).success).toBe(true);

    const rejected = await server.request('DELETE', path, poison);
    const accepted = await server.request('DELETE', path, valid);

    // RED ON KNOWN-BAD. `server.ts:224` is the only site in the tree that emits
    // this exact message, and it attaches the zod issues that produced it — so
    // this identifies the `:166` frame itself, not merely "some 400".
    expect(rejected.status).toBe(400);
    expect(rejected.errorCode).toBe('invalid_input');
    expect(rejected.errorMessage).toBe('request body failed contract validation');
    expect(
      (rejected.errorDetails as { issues?: unknown[] } | undefined)?.issues,
      'a :166 rejection carries the zod issues; a handler-authored 400 does not',
    ).toBeInstanceOf(Array);

    // GREEN ON KNOWN-GOOD. The same operation, given a body the same schema
    // accepts, gets PAST `:166` and is answered by the handler.
    expect(accepted.status).not.toBe(400);
    expect(accepted.errorMessage).not.toBe('request body failed contract validation');
  });

  /**
   * The exact-literal discriminator applied to the whole sweep, as an
   * INDEPENDENT check on the in-process `safeParse` attribution.
   *
   * Two instruments, no shared mechanism: `schemaAccepts` reads the zod module
   * in-process; this reads the wire. If either said a body was refused at
   * `:166`, they must agree. They do — which is why the twenty `400`s in the
   * first run are reported as handler-authored rather than as instrument
   * failures. Neither reading alone would have been worth acting on.
   */
  /**
   * CLOSING A DISCRIMINATOR GAP FOUND BY THE NAMED SECOND READER.
   *
   * `readJsonBody` runs at `server.ts:156` — BEFORE the router, the registry and
   * the handler — and can answer on its own:
   *   body.ts:69  invalid_input     'request body is not valid JSON'
   *   body.ts:58  payload_too_large 'request body exceeds the N byte limit'
   * Neither carries the `:224` literal, so both would land in the 400 bucket
   * classified as HANDLER_REFUSED with no handler having run.
   *
   * These were UNREACHABLE in this run — but only because every body is
   * `JSON.stringify`d and therefore well-formed BY CONSTRUCTION. That is a
   * property of the GENERATOR, not of the discriminator, and an instrument
   * whose soundness rests on an unstated property of its inputs hands a silent
   * hole to whoever reuses it with hand-written bodies. So the property is now
   * asserted, and the two pre-handler literals are excluded explicitly.
   */
  it('CROSS-CHECK: no response came from a PRE-HANDLER emission site', () => {
    const preHandlerLiterals = [
      'request body failed contract validation', // server.ts:224  (:166 gate)
      'request body is not valid JSON', // body.ts:69     (:156, pre-router)
      'request body exceeds', // body.ts:58     (:156, pre-router)
    ];
    const preHandler = rows.filter((r) =>
      preHandlerLiterals.some((lit) => r.errorMessage?.startsWith(lit)));
    expect(
      preHandler.map((r) => `${r.op}: ${r.errorMessage}`),
      'these answered before any handler ran; they are not handler evidence',
    ).toEqual([]);

    // The generator property that makes body.ts:69 unreachable, asserted
    // rather than relied upon silently.
    for (const [name, schema] of Object.entries(SCHEMAS)) {
      if (!schema) continue;
      const body = bodyFor(name, schema);
      const roundTripped = JSON.parse(JSON.stringify(body)) as unknown;
      expect(roundTripped, `${name} body does not survive a JSON round-trip`).toEqual(body);
    }
  });

  it('CROSS-CHECK: no response in the sweep carries the :166 rejection literal', () => {
    const gateRejections = rows.filter(
      (r) => r.errorMessage === 'request body failed contract validation',
    );
    expect(gateRejections.map((r) => r.op)).toEqual([]);

    // And the handler-authored 400s, named, so the table's meaning is explicit.
    const handlerAuthored400s = rows
      .filter((r) => r.status === 400)
      .map((r) => r.op)
      .sort();
    expect(handlerAuthored400s).toEqual(HANDLER_AUTHORED_400);
  });

  /**
   * The mounting claim, re-derived at the wire rather than inherited. This is
   * the half the existing no-body probe already established; it is repeated here
   * so the two halves of the sizing come from ONE instrument.
   */
  it('confirms all 98 are MOUNTED — no 501 is attributable to the router', () => {
    const unmounted = rows.filter((r) => !r.mounted).map((r) => r.op);
    const routerRefusals = rows.filter((r) => r.verdict === 'ROUTER_501').map((r) => r.op);
    expect(unmounted, 'operations absent from the live registry').toEqual([]);
    expect(routerRefusals).toEqual([]);
  });

  /**
   * THE DELIVERABLE ASSERTION, and it is an exact-set assertion against a frozen
   * literal rather than an emptiness assertion.
   *
   * An emptiness assertion here would be the wrong instrument twice over: it
   * would go red on operations whose 501 is an HONEST per-input answer (an
   * unsupported entity kind is a 501 about the server's build, not a stub), and
   * it would silently absorb a NEW stub into an existing red. The exact set
   * makes both directions visible: a stub appearing is a red, and a stub being
   * FIXED is also a red, which is what forces the list to be re-derived rather
   * than assumed.
   */
  it('pins the exact set of operations answering 501 FROM THE HANDLER', () => {
    const handlerStubs = rows
      .filter((r) => r.verdict === 'HANDLER_501')
      .map((r) => r.op)
      .sort();
    expect(handlerStubs).toEqual(EXPECTED_HANDLER_501);
  });
});

/**
 * Frozen literal. MEASURED, not assumed: this is empty because a green run of
 * this file found zero operations answering 501 from the handler — not because
 * an empty list was asserted ahead of the measurement.
 *
 * THE DISTINCTION MATTERS AND IS WHY THIS COMMENT EXISTS. An empty expectation
 * written BEFORE the run would be a guess wearing an assertion's clothes, and it
 * would be indistinguishable from this one by inspection.
 *
 * AND AN EMPTY LIST HERE IS NOT SELF-VALIDATING. `conditional-501.test.ts`
 * carries the red-on-known-bad half: it drives two inputs that MUST produce a
 * handler 501 (`execution-handlers.ts:556` and `:559`) through this same harness
 * and classification. Without that file, this empty literal is equally
 * consistent with "no stubs exist" and "this instrument cannot see a stub".
 * DO NOT DELETE THAT FILE WITHOUT REPLACING THE CONTROL.
 *
 * Update ONLY to new exact literals, with before-and-after recorded — never to a
 * range and never to a live-computed value.
 */
const EXPECTED_HANDLER_501: readonly string[] = [
  // SORTED, because the assertion compares against a sorted observation.
  // 177: the container rows this node registers and does not yet
  // implement, plus the ten P0 rows when the gate is off — every one a refusal
  // AUTHORED BY THE HANDLER on configuration grounds, exactly like
  // `voice.token.create` above, and not a stub.
  //
  // Being on this list is what makes them honest rather than invisible: the
  // alternative to registering them is 404, which tells a caller the operation
  // does not exist when it is in the contract and this node simply cannot
  // serve it (DEV-13). This is where that trade is written down, by name.
  // L4 (448): bridges.asks.open|consume answer 501 bridge_asks_disabled unless
  // TM8_BRIDGE_ASKS=1, after their input validates (get answers not_found).
  'bridges.asks.consume',
  'bridges.asks.open',
  // 494: bridges.postApprovals.open|consume|policy.set answer 501 post_approvals_disabled unless
  // TM8_BRIDGE_POST_APPROVALS=1 (the two reads answer not_found, as bridges.asks.get).
  'bridges.postApprovals.consume',
  'bridges.postApprovals.open',
  'bridges.postApprovals.policy.set',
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
  // 2026-07-31: voice.token.create is MOUNTED and REACHED, and on a node with
  // no TM8_LIVEKIT_* configured its handler answers an honest not_implemented
  // naming the env vars to set (services/voice.ts). A refusal authored by the
  // handler on real configuration grounds, not a stub — the same class as the
  // container rows above.
  'voice.token.create',
];

/**
 * The operations that answered `400 invalid_input` from their OWN validation,
 * past `:166`. Every one of these is a HANDLER-REACHED result — the eight
 * `interactionProfiles`/`setDefault` rows and `spaces.menu.update` /
 * `spaces.defaultChannel.set` have no `INPUT_SCHEMAS` entry at all and so have
 * no `:166` gate to fail; the rest passed theirs in-process.
 *
 * Pinned as an exact literal because this list is where a future `:166`
 * regression would first appear as a shift rather than as a failure.
 */
const HANDLER_AUTHORED_400: readonly string[] = [
  // 2026-07-31: artifacts.export refuses its own unimplemented format choice
  // in-handler, and attentionRequests.list validates its query in-handler —
  // both handler-reached 400s, recorded when the wave landed them.
  'artifacts.export',
  'attentionRequests.list',
  // 2026-08-02: auth.logout with a bare {} and no bearer session names nothing
  // to revoke — a handler-reached invalid_input, not a :166 gate rejection.
  'auth.logout',
  // Chat is registered even without a provider runtime; the handler validates
  // the requested model/identity before returning its degraded-mode refusal.
  // 276: chat.setModel validates the target model in-handler (unknown model,
  // and the agent_tool it may not cross), so a schema-valid stub probe reaches
  // the handler and comes back with a handler-authored 400, not a :166 gate
  // rejection. Sorted before chat.start. MEASURED: CI 36765138271 printed it as
  // the one Received element this list lacked.
  'chat.setModel',
  'chat.start',
  // 2026-08-12: collections.addItem validates its body in-handler — the sweep's
  // synthetic path params name no real collection, a handler-reached 400.
  'collections.addItem',
  // 2026-08-07: credentials.delete reads `:provider` off the PATH and checks it
  // against the fixed three-value list BEFORE the value can name a directory.
  // The sweep supplies a synthetic path param, so the refusal is correct and
  // is handler-reached — the body schema (an optional clientMutationId) accepts
  // the sweep's `{}` fine, so this is not a :166 gate rejection.
  // The other three credentials.* operations are absent from this list on
  // purpose: the sweep authenticates as the loopback auto-owner, whose
  // `authKind` is `browser`, so the R2 guard ADMITS it and they answer
  // normally rather than 400.
  'credentials.delete',
  // Jev lane K: the service-key put/delete read `:provider` off the PATH and
  // refuse the sweep's synthetic value against the one-member set — handler-
  // reached, like credentials.delete above.
  'credentials.serviceKeys.delete',
  'credentials.serviceKeys.put',
  // SC-3: policy.set on both space and node read `:provider` off the PATH and
  // refuse the sweep's synthetic value, like the service-key ops above.
  // credentials.space.create is NOT here: it refuses a non-member of the
  // synthetic space (403) before the vendor probe, so it never reaches a 400.
  // W10b: myDefault.clear reads `:provider` off the PATH the same way.
  'credentials.space.myDefault.clear',
  'credentials.space.policy.set',
  'entities.commands.linkCommit',
  'entities.commands.linkPr',
  'entityKinds.create',
  'entityKinds.update',
  // Forms W3: forms.pendingForSessions refuses a missing spaceId/sessionIds
  // in-handler, as forms.responses.mine does below.
  // Launch v3 C: the sweep's minimal dispatch body names neither subjectId nor
  // newTask, which the handler refuses by name (`new_task_conflict`).
  'execution.dispatch',
  'forms.pendingForSessions',
  // Forms W1: forms.responses.mine without ?spaceId= is refused in-handler
  // (the attentionRequests.list precedent), a handler-reached 400.
  'forms.responses.mine',
  // W11: gate.folders.create canonicalizes the sweep's synthetic workingDir
  // in-handler (a path that does not exist), a handler-reached 400.
  'gate.folders.create',
  'interactionProfiles.activate',
  'interactionProfiles.preview',
  'interactionProfiles.propose',
  'interactionProfiles.retire',
  'interactionProfiles.updateDraft',
  'interactionProfiles.validate',
  // MCP callback/proxy request validation is handler-authored after the
  // request schema admits the sweep body.
  // Loops PR1: the generated body is schema-valid but names no runner/valid schedule; the handler refuses. MEASURED.
  'loops.create',
  'mcp.oauth.callback',
  'mcp.proxy.request',
  // Phase 4: registry resolve checks `name` in-handler (a GET has no body to gate).
  'mcp.registry.resolve',
  // SC-3: node policy set reads `:provider` off the PATH (see space above).
  'node.credentials.policy.set',
  // 282: path-grant create realpaths rootPath in-handler; the sweep's synthetic
  // path is not an existing absolute directory, so the handler refuses it.
  'node.pathGrants.create',
  // 2026-08-10 (files consolidation): projects.files.read validates its `path`
  // query in-handler, and folderUploads.init validates its manifest in-handler;
  // the sweep's synthetic bodies reach both refusals.
  // Projects add (task 01a13574): projects.create now canonicalizes its
  // workingDir like gate.folders.create (the closed existence/roots hole), and
  // spaces.projects.clone validates the repository URL in-handler; the sweep's
  // synthetic values reach both refusals.
  'projects.create',
  'projects.files.read',
  'projects.folderUploads.init',
  'savedViews.create',
  'savedViews.update',
  // search.query left the reserved set. It is a GET that reads only its query
  // string, so it has no `INPUT_SCHEMAS` entry and no `:166` gate; the sweep
  // sends no query, and the handler refuses the missing `spaceId`/`q` against
  // the contract's SearchQuerySchema. A handler-reached 400.
  'search.query',
  'spaces.create',
  'spaces.defaultChannel.set',
  'spaces.interactionProfile.setDefault',
  // 114: the sweep supplies a SYNTHETIC `:memberId` path param, and the handler
  // checks it is a uuid before it can reach SQL. Handler-reached, not a :166
  // gate rejection — the body (`{role: …}`) satisfies its schema fine.
  'spaces.members.updateRole',
  'spaces.menu.update',
  'spaces.projects.clone',
  'spaces.taskAxes.create',
  'spaces.taskAxes.update',
  // W4/132: the synthetic `statuses` array satisfies the zod schema but not
  // the DATABASE's structural {open, working, done} constraint — the refusal
  // is the RPC's, reached through the handler. Handler evidence, not a :166
  // gate rejection.
  'spaces.taskWorkflows.upsert',
  'spaces.update',
  // 148: same shape one table over. The sweep's synthetic body satisfies the
  // zod schema but not the DATABASE's exactly-one-initial-state rule, so the
  // refusal is the RPC's, reached THROUGH the handler. Handler evidence, not
  // a :166 gate rejection.
  'spaces.workflows.upsert',
  // 24 December 2026 (492): a conversation is asked for by its two sides, and the handler says so where one is missing.
  'talk.thread',
  'teamMembers.interactionProfile.setDefault',
  // MW W2.1: the delete's requestId travels in the QUERY (API 01a115c4 §5.10),
  // which the sweep does not send; and the update stub carries no name and no
  // colour, which the handler refuses as nothing to change. Handler-reached.
  'workspace.delete',
  'workspace.update',
];
