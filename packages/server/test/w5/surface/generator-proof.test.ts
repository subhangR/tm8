/**
 * W5 Duo C — PROBE THE PROBE.
 *
 * The sweep in `sweep.test.ts` reads a 501 as evidence about a HANDLER. That
 * reading holds only if the body reached the handler, and it reaches the handler
 * only if `INPUT_SCHEMAS` accepted it at `server.ts:166`. So the generator is
 * load-bearing for every conclusion the sweep draws, and it is gated here,
 * in-process, before a single request is sent.
 *
 * BOTH HALVES, per the instrument rules. A generator proof that only asserts
 * "every emitted body parses" is satisfiable by a schema table that accepts
 * everything — including an empty object, which is exactly the state the sweep
 * exists to see past. So the negative control asserts the opposite thing: that
 * an EMPTY body is REJECTED by these same schemas. If both halves are green, the
 * schemas discriminate and the generator clears them. If the negative half goes
 * red for an operation, that operation's schema does not actually gate anything
 * and the no-body probe already reached its handler — which is a finding about
 * the sizing, not about the generator.
 */
import { INPUT_SCHEMAS } from '../../../src/facade/input-schemas.js';
import { describe, expect, it, vi } from 'vitest';
import type { ZodTypeAny } from 'zod';

import { bodyFor } from './body-gen.js';

/**
 * ⚠ BOTH DEFAULTS, SET AT ONE POINT. VITEST SHIPS TWO INDEPENDENT TIMEOUTS AND A
 * GENEROUS `beforeAll` ARGUMENT COVERS NEITHER:
 *   testTimeout   5s  -> a NAMED test failure
 *   hookTimeout  10s  -> an UNNAMED file-level abort
 *
 * This file spawns no server, but it REGENERATES ALL 54 SCHEMA BODIES inside
 * single assertions, which is CPU-bound. On a host measured swinging between 2.7x and 6x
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
const ENTRIES = Object.entries(SCHEMAS).filter(
  (entry): entry is [string, ZodTypeAny] => entry[1] !== undefined,
);

describe('W5.C generator proof', () => {
  it('POSITIVE: every generated body is accepted by the schema it was generated from', () => {
    const failures: string[] = [];

    for (const [opName, schema] of ENTRIES) {
      const body = bodyFor(opName, schema);
      const parsed = schema.safeParse(body);
      if (!parsed.success) {
        failures.push(
          `${opName}: ${JSON.stringify(body)} -> ${parsed.error.issues
            .map((issue) => `${issue.path.join('.') || '<root>'}:${issue.code}:${issue.message}`)
            .join(' | ')}`,
        );
      }
    }

    expect(
      failures,
      `generator emitted ${failures.length}/${ENTRIES.length} bodies the schema REJECTS. `
        + 'Every one of these would arrive in the sweep as a 400 at server.ts:166 and read '
        + `as a handler refusal:\n${failures.join('\n')}`,
    ).toEqual([]);
  });

  /**
   * NEGATIVE CONTROL. Without this, the positive half above is satisfied by a
   * table of `z.any()`.
   *
   * A schema that accepts `{}` is not a defect — it means the existing no-body
   * probe ALREADY reached that handler, so the operation belongs in the
   * "already handler-reached" bucket rather than the "needs a generated body"
   * bucket. The assertion is therefore an exact-set assertion against a recorded
   * literal, not an emptiness assertion: it pins WHICH operations are permissive
   * so a future schema loosening shows up as a red rather than as a quietly
   * larger free half.
   */
  it('NEGATIVE: every bound schema rejects the value a NO-BODY request actually produces', () => {
    // `readJsonBody` returns `{ value: undefined }` for a zero-length body
    // (`src/http/body.ts:64`) — NOT `{}`. `undefined` is what the existing
    // no-body probe puts in front of `validate()` at `server.ts:167`, so
    // `undefined` is the value this control must use. Asserting against `{}`
    // instead would measure a request nobody sends.
    const reachedAnyway = ENTRIES
      .filter(([, schema]) => schema.safeParse(undefined).success)
      .map(([opName]) => opName)
      .sort();

    expect(
      reachedAnyway,
      'A bound schema accepting `undefined` would already be handler-reached by the no-body '
        + 'probe, and this duo would not need to generate a body for it.',
    ).toEqual([]);
  });

  /**
   * A SEPARATE, WEAKER FACT, recorded as an exact set rather than folded into
   * the control above.
   *
   * Six bound schemas accept `{}` even though none accepts `undefined`. That
   * does NOT make them handler-reached by the existing probe — the probe sends
   * no body at all — but it does mean the cheapest possible body reaches their
   * handlers, and it is the shape a future schema loosening would take. Pinned
   * as a frozen literal so growth is a red, never a quietly larger free half.
   */
  it('pins the exact set of bound schemas that accept a bare {}', () => {
    const permissive = ENTRIES
      .filter(([, schema]) => schema.safeParse({}).success)
      .map(([opName]) => opName)
      .sort();

    expect(permissive).toEqual([
      // 2026-08-02: auth.logout's only field is an optional sessionId — a bare
      // {} means "revoke the session presented in the Authorization header".
      'auth.logout',
      // Bridges B0a (395): bridges.handles.claim's two fields, spaceId and title,
      // are both optional, so a bare {} is a valid claim. Added by the merger.
      'bridges.handles.claim',
      // Bridges B3 (417): bridges.links.revoke's linkId rides the path and its
      // optional clientMutationId is the only body field, so {} is the normal body.
      'bridges.links.revoke',
      // chat turn management: Stop carries nothing; the chat rides the path.
      'chat.interrupt',
      // 2026-08-07: both credential command bodies carry ONLY an optional
      // clientMutationId. The subject of each rides the PATH — the provider for
      // `delete`, the work session id for `finish` — and neither DTO declares a
      // field naming whose credential to act on, because the account is derived
      // inside the RPC from the bound identity. A bare {} is the normal body.
      // `credentials.loginSessions.start` is deliberately NOT here: it requires
      // spaceId and provider, so {} is correctly refused.
      'credentials.delete',
      'credentials.loginSessions.finish',
      // Jev lane K: service-key delete carries only clientMutationId; the
      // provider rides the path. (put requires apiKey, so {} is refused.)
      'credentials.serviceKeys.delete',
      // SC-3: space-credential delete and setDefault carry only
      // clientMutationId; the credential id rides the path.
      // W10b: claim and both my-default commands carry only clientMutationId
      // too; the credential id (or space and provider) rides the path.
      'credentials.space.claim',
      'credentials.space.delete',
      'credentials.space.myDefault.clear',
      'credentials.space.myDefault.set',
      'credentials.space.setDefault',
      // 992: unshare carries only clientMutationId; credential and grantee ride the path.
      'credentials.space.unshare',
      // headers I4 / lenient headers (223): the entity rides the path and every
      // field is optional. A bare {} set is a server no-op with warning
      // `header_empty`; a bare {} clear is an unguarded clear.
      'entities.header.clear',
      'entities.header.set',
      // L3 (279): entities.refs.remove carries only clientMutationId; the
      // entity and the ref id ride the path.
      'entities.refs.remove',
      'entityKinds.update',
      // 301 (Spec D1): session complete — a bare {} takes the session's latest
      // message on its anchor as the receipt and leaves the process open.
      'execution.complete',
      // 2026-08-12 (Git UI landing): the two git verbs whose bodies are
      // all-optional — a bare {} checkpoint takes the default label; a bare {}
      // merge pulls the session base forward.
      'execution.gitCheckpoint',
      'execution.gitMerge',
      'execution.terminate',
      'files.uploadAbort',
      // 282: path-grant revoke carries only clientMutationId; the grant id rides the path.
      'node.pathGrants.revoke',
      'projects.update',
      // 2026-09-23: skills.scan — every field optional; a bare {} scans the
      // Space's authorized roots.
      'skills.scan',
      'spaces.update',
      'tracking.refresh',
      // 2026-07-31: voice.token.create's whole input is the optional command
      // context — the target rides the path, so a bare {} is a valid body.
      'voice.token.create',
    ]);
  });

  /**
   * MUTATION OF THE PROOF ITSELF. A deliberately wrong body must be REJECTED by
   * the same code path that green-lit the real one. Without this, both tests
   * above pass against a `safeParse` that was accidentally inverted or stubbed.
   */
  it('MUTATION: a deliberately invalid body is rejected by the same safeParse path', () => {
    const survivors: string[] = [];

    for (const [opName, schema] of ENTRIES) {
      // `.strict()` DTOs reject unknown keys; every INPUT_SCHEMAS entry the
      // contract names is strict, so this key must fail all of them.
      const poisoned = { ...(bodyFor(opName, schema) as Record<string, unknown>), __w5_not_a_field__: 1 };
      if (schema.safeParse(poisoned).success) survivors.push(opName);
    }

    expect(
      survivors,
      `${survivors.length} schemas accepted an unknown key, so they are not .strict() and `
        + 'this mutation cannot prove those rows discriminate: ' + survivors.join(','),
    ).toEqual([]);
  });

  it('pins the bound-schema count as an exact literal', () => {
    // 54 -> 64 on 2026-07-31: the consolidation wave bound ten more DTOs.
    // 64 -> 65 on 2026-08-01: execution.journal bound its query schema.
    // 65 -> 66 on 2026-08-01: identity.profile.update bound its input DTO.
    // 66 -> 69 on 2026-08-02: auth.signup/login/logout bound their input DTOs.
    // 69 -> 70: entities.commands.gate; 70 -> 73: credentials.* command bodies.
    // 73 -> 74: projects.files.attach.
    // 74 -> 75 (2026-08-09, merge): execution.dispatch.
    // 80 -> 84 (2026-08-12, Git UI landing): the four execution.git* command
    // bodies bind.
    // 84 -> 87 (2026-08-12): the three Tier 2 command bodies bind.
    // +1 (2026-08-13, merge): execution.terminal.start binds its body.
    // +1 (2026-08-13, forge write): tracking.pr.merge binds its body.
    // +2 (141): AuthPasswordChangeInputSchema + AuthInviteSignupInputSchema.
    // +2 (148): WorkflowInputSchema binds spaces.workflows.upsert and
    // RequiredCommandContextSchema binds .delete; .list is a READ and binds
    // nothing, so three new ops move this by two.
    // +19 (177): the container family has twenty commands and nineteen bind.
    // `containers.files.put` carries a TAR STREAM, not JSON, so a strict object
    // schema would refuse every legitimate upload — it is enumerated in
    // UNBOUND_COMMAND_OPERATIONS instead. The family's five reads bind nothing,
    // as reads do. MEASURED.
    // +1 (187): ExecutionSessionsShareInputSchema binds
    // execution.sessions.share. It is a COMMAND with a JSON body, so it binds
    // like every other command and is NOT in UNBOUND_COMMAND_OPERATIONS —
    // the refinement that rejects an empty body is a constraint inside the
    // schema, not a reason to have none. MEASURED.
    // +1 (2026-09-19, Changes screen Phase 1): `execution.gitStage` binds its
    // command body. A path-scoped stage takes a real input DTO — the worktree
    // and the pathspecs — so it binds the way every other execution.git*
    // command does, and lands in ENTRIES rather than in
    // UNBOUND_COMMAND_OPERATIONS. MEASURED from this assertion's own failing
    // run (`expected ... length of 118 but got 119`), never hand-derived.
    // 119 -> 120 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): main's execution.sessions.share and this
    // branch's execution.gitStage BOTH land, so this moves twice. Git merged
    // the number line silently — only the comment beside it conflicted. MEASURED on the merged tree from this assertion's own failing run.
    // 120 -> 125 (2026-09-23): skills.scan + F4's create/edit/equip/unequip. MEASURED.
    // +7 Tools 2 mutation input schemas; includes the existing +1 main drift.
    // 226 -> 234. MEASURED: CI 38057520574, job 114229103548.
    expect(ENTRIES).toHaveLength(282 /* +3 bridges.postApprovals.* input schemas (494). MEASURED. */ /* +1 talk.recording.set (492). MEASURED. */ /* +1 node.comeBack.set (480). MEASURED. */ /* +1 crafts.approvals.record (472). MEASURED. */ /* +2 bridges.asks.open|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* re-measured on #1443 94bcc78f7 + #1455 (Q7/Q8, 424). MEASURED. */ /* +1 bridges.connections.remove input schema (B1b-7, 423). MEASURED. */ /* +3 bridges.connections.begin|offer|withdraw bind (B1b-5, 421); list is a GET. MEASURED. */ /* +1 bridges.participants.update input schema (Bridges P, 420). MEASURED. */ /* +2 bridges.links.begin|revoke input schemas (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +3 labels.create|update|archive (417). MEASURED. */ /* +8 bridges.* command input schemas (Bridges B0a, 395). MEASURED on the batch-3 integration branch by the merger. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* +1 chat.interrupt (chat turn management). MEASURED. */ /* +1 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +1 workspace.crafts.command input schema (Craft L3). MEASURED. */ /* +1 entities.markSeen. */ /* +5 workspace.create|update|reorder|switch|prompts.resolve input schemas (MW W2.1, 312, PR #1103; workspace.delete takes none). MEASURED: CI 37649207544. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +1 workspace.drafts.patch input (Spec D). MEASURED. */ /* +1 workspace.command input (Spec C). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +2 credentials.space.share|unshare (992). MEASURED. */ /* +9 style command input schemas (284). MEASURED: CI 37009211546. */ /* +2 entities.refs.add|remove input schemas (L3, 279). MEASURED. */ /* +2 spaceLinks.inbound.* (278, D2). MEASURED. */); /* +2 node.pathGrants.create|revoke input schemas (282, path grants). MEASURED. */ /* +1 chat.setModel input schema (276, chat model switch). MEASURED. */ /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +4 servers.add/adopt/remove/probe (W8, 261). MEASURED. */ /* +1 spaceLinks.invoke input schema (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +6 spaceLinks.* input schemas (W6, 250/251; list takes none). MEASURED. */ /* W11: +2 input schemas, spaces.projects.create and gate.folders.create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +5 W10b credential commands bind. MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +1 spaces.chatDefaults.set (entity chat G). MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +10 forms.* command schemas (Forms W1). MEASURED. */ // +7 SC-3 space/node credential command schemas. MEASURED. // +2 service-key put/delete (Jev lane K); +1 launch.suggest (Jev lane F, 2026-9-23). MEASURED. /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */
  });
});
