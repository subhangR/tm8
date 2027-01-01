/**
 * GROUP 8 against a REAL Server — `events.poll`, `events.subscribe`, `presence.get`.
 *
 * Everything here is MEASURED on this host at run time. Nothing is taken on
 * report, including the coordinator's own status message: a predicted
 * composition recorded as a measured one is the proxy-for-property error this
 * program exists to eliminate, and a message describing the tree is not an
 * observation of it. So `/health` is re-read, every row is re-probed, and no
 * expected count for `implemented` is written down anywhere below.
 *
 * WHY THIS SLOT MATTERS OUT OF PROPORTION TO ITS SIZE. `presence.get` is
 * CONDITIONALLY MOUNTED — a real `PresenceSnapshot` on a node with a presence
 * source, an honest 501 on a node without one — which makes it the clearest
 * place in the CLI where the OBSERVED branch of M-3's precedence
 * (contract → observed → advertised) can be exercised end to end against a real
 * Server. Every assertion below RE-MEASURES which branch this node is on and
 * records it; not one predicts it. A verdict phrased "presence.get answers 501"
 * is unbound and this file writes none: the flip between branches is a
 * measurement changing, never a suite going red.
 *
 * THE SAME DISCIPLINE, APPLIED TO THIS SLOT'S OWN PAST. `events.subscribe` was
 * an upgrade skeleton and this file asserted the disclosure that said so. The
 * contract then grew the client→server control frames and that disclosure became
 * FALSE IN PRESENT TENSE. What replaces it below is not a new prediction — it is
 * a measurement of what the socket does, taken at run time, on this node.
 *
 * TWO VANTAGES, AND THEY PROVE DIFFERENT THINGS.
 *
 *   BUILT BINARY — `cli([...], server)` spawns `packages/cli/dist/index.js` as
 *     a child process, exactly as an agent invokes it. This is the strongest
 *     evidence available, but it can only reach commands the COORDINATOR has
 *     wired into `src/commands/registry.ts`, which this slot may not touch. So
 *     those checks are written to hold both before and after the wiring lands,
 *     and they say which state they observed.
 *   IN PROCESS — the real kernel (`parseInvocation` → `resolveContext` →
 *     module) pointed at the same real Server. Weaker than a child process,
 *     and labelled as such, but it is the only vantage that can read the
 *     availability ledger the command writes, because in the built binary that
 *     ledger lives and dies inside the child.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { bindPath } from '@tm8/contract';
import {
  assertBuilt,
  cli,
  startRealServer,
  type ObservedAvailability,
  type RealServer,
} from './harness.js';
import { parseInvocation, splitCommandPath } from '../../src/args.js';
import { resolveContext } from '../../src/context.js';
import { errorLines, exitCodeFor } from '../../src/errors.js';
import { CliError, EXIT_INTERRUPTED, EXIT_OK, EXIT_USAGE } from '../../src/exit.js';
import { createOutput } from '../../src/output.js';
import { ledger, resolveAvailability } from '../../src/discovery/availability.js';
import type { CommandModule } from '../../src/run.js';

let server: RealServer;

/** Everything this suite measured, printed once so the report can quote it. */
const measured: Record<string, unknown> = {};

const SPACE = '00000000-0000-7000-8000-0000000000a1';

beforeAll(async () => {
  await assertBuilt();
  server = await startRealServer('g8-event');
  measured['bindStart'] = `${server.bindStart.files}/${server.bindStart.digest}`;
}, 120_000);

afterAll(async () => {
  console.log(`[g8] MEASURED ${JSON.stringify(measured, null, 2)}`);
  await server?.stop();
});

// ── the in-process vantage: the real kernel, minus the one seam this slot may
//    not touch (registry.ts is coordinator-owned). ───────────────────────────

interface Ran {
  code: number;
  stdout: string;
  stderr: string;
}

async function drive(
  modules: readonly CommandModule[],
  argv: readonly string[],
  // Sees stdout as it is written, for a caller that must act on a line before
  // the command returns (the live-watch readiness probe).
  tap?: (stdoutSoFar: string) => void,
): Promise<Ran> {
  let stdout = '';
  let stderr = '';
  const streams = {
    stdout: (c: string | Uint8Array) => {
      stdout += typeof c === 'string' ? c : Buffer.from(c).toString('utf8');
      tap?.(stdout);
    },
    stderr: (c: string) => {
      stderr += c;
    },
  };
  let out = createOutput({ format: 'human', streams });
  try {
    const inv = parseInvocation(argv);
    out = createOutput({ format: inv.globals.format, color: inv.globals.color, quiet: inv.globals.quiet, streams });
    const known = new Set(modules.map((m) => m.path.join(' ')));
    const match = splitCommandPath(inv.positionals, (p) => known.has(p.join(' ')));
    if (!match) throw new CliError(`unknown command: ${inv.positionals.join(' ')}`, EXIT_USAGE);
    const mod = modules.find((m) => m.path.join(' ') === match.path.join(' '));
    if (!mod) throw new CliError('no module', EXIT_USAGE);
    const ctx = resolveContext({
      globals: inv.globals,
      // The real Server this suite started — the same origin the built binary
      // is given through `server.env`.
      session: { baseUrl: server.baseUrl },
      config: {},
    });
    const code = await mod.run({
      path: match.path,
      args: match.args,
      options: inv.options,
      passthrough: inv.passthrough,
      ctx,
      out,
    });
    return { code, stdout, stderr };
  } catch (err) {
    out.error(errorLines(err));
    return { code: exitCodeFor(err), stdout, stderr };
  }
}

/**
 * What the CLI's ledger must conclude, given an independent three-state probe.
 *
 * The two vantages agree EXACTLY on `unavailable`, because a 501 is definitive:
 * the router found no handler. They deliberately do NOT agree on `unknown`. The
 * harness probe sends an empty body, so validation rejects it before any
 * handler runs and it cannot tell a live handler from a registered 501 stub.
 * The CLI sends a real request, so it learns that a handler ANSWERED — which is
 * `available` in the ledger's vocabulary, meaning "a handler exists here", and
 * is NOT the stronger claim "behaviourally implemented". Collapsing those two
 * sentences is how a registered stub gets counted as implemented.
 */
function ledgerVerdictFor(probe: ObservedAvailability): 'unavailable' | 'available' {
  return probe === 'unavailable' ? 'unavailable' : 'available';
}

// ── /health, re-measured ───────────────────────────────────────────────────

describe('the node, measured rather than reported', () => {
  it('answers /health outside the envelope, with 155 mounted HTTP routes', async () => {
    const health = await server.health();
    measured['health'] = health;
    expect(health.ok).toBe(true);
    // 121 catalog rows = 120 HTTP + the single WS row, which is served by the
    // upgrade path and is not a mounted HTTP route.
    // Already red at 141 before the collections membership rows landed; 143 is
    // MEASURED off /health on the merged tree (routes, not catalog rows).
    // 155 -> 156 (2026-08-13, MEASURED off /health on main): one route joined
    // between the 2026-08-12 155-pin and the git-track re-measure.
        // 156 -> 157 (2026-08-13, forge write): the tracking.pr.merge route.
    expect(health.operations).toBe(465 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */  /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED: CI 47498998116 test-cli expected 435. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (410, Bridges B0b). MEASURED on the CLI integration run (/health operations 412). */ /* +1 execution.bootState (420). MEASURED. */  /* +12 bridges.* (395). MEASURED. */ /* 381 -> 394: +13 loops.* (loops PR1, 01a182d5). The 371/378 before it were stale: main's own pin (server rolling-public /health) reads 381 since CI stopped running on 2026-10-13. MEASURED by workstream B on PR1 + PR4 (no route of PR4's), and main has changed no catalog row since. */ /* +1 chat.interrupt (#1289). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (321). MEASURED: CI 38077433007 test-cli expected 373 to be 370. */ /* +1 entities.markSeen. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles.* + identity.stylePrefs.get|set + spaces.styleDefault.get|set (284). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 node.pathGrants.list|create|revoke, node.accounts.list, identity.pathGrants.list (282, path grants). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276): POST /v2/chats/:id/model. MEASURED: CI 36766762776 test-cli expected 286 to be 285. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */) /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6) and +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4), stacked on tm8/attention-v2-integration; equals the server /health operations pin in rolling-public. MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED: CI 36234100715 a1 expected 259 to be 253. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* 243→246 G6 W1-server: spaces.leave + spaces.members.remove + accounts.disable (3 POST routes). MEASURED off /health: expected 246 to be 243. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b), on the merged tree. MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* 236→238 headers I4: entities.header.set (PUT) + entities.header.clear (DELETE). MEASURED off /health. */ /* 223→236 Forms W1: the thirteen forms.* routes. MEASURED off /health. */ /* 222→223 task 01a0d350: spaces.configs, one GET route. MEASURED off /health. */ /* 221→222 bug 01a0d2f1: entities.commands.tick, one POST route. MEASURED off /health. */ /* 220→221 change feed step 3: events.changes, one GET route. MEASURED off /health. */ /* 210→220 2026-09-23 SC-3: credentials.space.* (8) + node.credentials.* (2). MEASURED off /health. */ /* 207→210 2026-09-23 Jev lane K: credentials.serviceKeys.{status,put,delete}. MEASURED off /health. */ /* 206→207 2026-09-23 Jev lane F: launch.suggest (placeholder mount). MEASURED off /health. */ /* 197→206 2026-09-23: the nine skills.* routes (#647 + #649). MEASURED off /health. */ /* 196→197 2026-09-19 Changes screen Phase 1 INTEGRATED WITH main: execution.gitStage mounts one more HTTP route on top of 187’s. Both land, so this moves twice from 195. MEASURED on the MERGED tree, never hand-derived. */ /* 195→196 187: execution.sessions.share — POST /v2/entities/:id/commands/sharing, a mounted HTTP route */ /* 171→195 177: the 24 container HTTP routes — ROUTES, not catalog rows */ /* 168→171 148: spaces.workflows.* — ROUTES, not catalog rows */ /* 162→165 2026-08-16 W4/132: spaces.taskWorkflows.* */ /* 157→158 2026-08-13: #188 chat route */; /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    // `implemented` is `registry.size` — REGISTERED handlers, not behaviourally
    // implemented ones. No expected number is asserted here on purpose: it moves
    // as composition tranches land, and pinning it would turn another wave's
    // legitimate progress into this slot's red.
    expect(typeof health.implemented).toBe('number');
    expect(health.implemented).toBeGreaterThan(0);
    expect(health.implemented).toBeLessThanOrEqual(health.operations);
  });
});

// ── events.subscribe: the WS row ───────────────────────────────────────────

describe('events.subscribe — the catalog\'s only WS row, now a real subscription', () => {
  it('is unreachable over HTTP by construction, and that is a TRANSPORT fact', async () => {
    const probe = await server.observe('events.subscribe');
    measured['events.subscribe.probe'] = probe;
    // `unknown` here does not mean "we have not looked". It means an HTTP probe
    // structurally cannot answer the question for a socket row. It must never be
    // read as `available`, and no amount of HTTP probing will ever promote it.
    expect(probe).toBe('unknown');
  });

  it('opens the socket and subscribes over the wire, against the REAL node', async () => {
    // THIS TEST EXISTS BECAUSE THE CONTRACT MOVED. Until the client→server
    // control frames landed, `event watch` had nothing legal to send and this
    // slot's deliverable was the disclosure saying so. That disclosure is now
    // false and gone; what replaces it is this measurement.
    ledger.clear();
    const mk = await cli(['space', 'create', 'G8 watch', '--format', 'json'], server);
    expect(mk.code, mk.stderr).toBe(0);
    const created = JSON.parse(mk.stdout) as { id?: string; space?: { id?: string } };
    const spaceId = created.space?.id ?? created.id;
    expect(spaceId, `no space id in ${mk.stdout}`).toBeTruthy();

    const { EVENT_COMMANDS } = await import('../../src/commands/event.js');
    const r = await drive(EVENT_COMMANDS, [
      'event', 'watch', '--space', spaceId!, '--timeout', '3', '--format', 'jsonl',
    ]);
    measured['events.subscribe.watchExit'] = r.code;
    measured['events.subscribe.watchStderr'] = r.stderr.trim().slice(0, 400);

    // TWO LEGITIMATE OUTCOMES, and the point is that they are now
    // DISTINGUISHABLE — which is exactly what the old skeleton disclosure
    // existed to warn was impossible.
    //   0 — the socket opened, the subscribe was not refused, and `--timeout`
    //       ended the watch.
    //   4 — the node REFUSED the subscribe and said so with a `control.refused`
    //       ack. That is the authorizer working, not this command failing.
    // Before the ack, a refusal was silence indistinguishable from a quiet
    // Space, and BOTH would have looked like the 0 branch forever.
    expect([0, 4], `unexpected exit ${r.code}: ${r.stderr}`).toContain(r.code);
    measured['events.subscribe.branch'] =
      r.code === 0 ? 'subscribed; --timeout ended the watch' : 'REFUSED via a control.refused ack';

    // Availability stays honestly `unknown`. A socket outcome is not an HTTP
    // observation, and M-3's ledger is fed only by what the HTTP path saw.
    expect(resolveAvailability('events.subscribe', 'v1').availability).toBe('unknown');
  }, 120_000);

  it('a durable event created AFTER the subscribe arrives on the socket', async () => {
    // The strongest available evidence that this is a subscription rather than a
    // handshake: an event that did not exist when the socket opened is rendered
    // by the CLI's own stdout path.
    const mk = await cli(['space', 'create', 'G8 watch live', '--format', 'json'], server);
    expect(mk.code, mk.stderr).toBe(0);
    const created = JSON.parse(mk.stdout) as { id?: string; space?: { id?: string } };
    const spaceId = created.space?.id ?? created.id;
    expect(spaceId, `no space id in ${mk.stdout}`).toBeTruthy();

    const createTask = async (title: string): Promise<string> => {
      const res = await fetch(new URL(bindPath('entities.create', { spaceId: spaceId! }), server.baseUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ spaceId, kind: 'task', title, clientMutationId: randomUUID() }),
      });
      const text = await res.text();
      expect(res.status, `create ${title}: ${text}`).toBe(201);
      const id = (JSON.parse(text) as { data?: { entity?: { id?: string } } }).data?.entity?.id;
      expect(id, `no entity id in ${text}`).toBeTruthy();
      return id!;
    };

    // The ids of `entity.upsert` events, in stream order, from COMPLETE jsonl
    // lines only. Parsed, never substring-matched: an id can appear inside
    // another event's payload.
    const upsertIds = (stdoutSoFar: string): string[] =>
      stdoutSoFar
        .split('\n')
        .slice(0, -1)
        .filter((l) => l.trim() !== '')
        .flatMap((l) => {
          let e: { type?: unknown; entity?: { id?: unknown } };
          try {
            e = JSON.parse(l) as typeof e;
          } catch {
            return []; // not an event line; the full-stdout parse below will say so
          }
          return e.type === 'entity.upsert' && typeof e.entity?.id === 'string' ? [e.entity.id] : [];
        });

    const { EVENT_COMMANDS } = await import('../../src/commands/event.js');
    const WATCH_SECONDS = 25;
    const PROBE_BUDGET_MS = 12_000;
    let seen: string[] = [];
    let settled = false;
    let targetId: string | undefined;
    // EARLY EXIT on the watch's own Ctrl-C path once the target is seen, so
    // `--timeout` bounds only the failure path. The watch's SIGINT listener is
    // invoked DIRECTLY — never `process.emit`, which would also run the test
    // runner's own listeners.
    const foreignSigint = new Set(process.listeners('SIGINT'));
    let interrupted = false;
    const stopIfTargetSeen = (): void => {
      if (interrupted || settled || targetId === undefined || !seen.includes(targetId)) return;
      const mine = process.listeners('SIGINT').filter((l) => !foreignSigint.has(l));
      if (mine.length !== 1) return; // not unambiguous: let --timeout end it
      interrupted = true;
      (mine[0] as () => void)();
    };
    const watchEndsBy = Date.now() + WATCH_SECONDS * 1_000;
    const watching = drive(
      EVENT_COMMANDS,
      ['event', 'watch', '--space', spaceId!, '--timeout', String(WATCH_SECONDS), '--format', 'jsonl'],
      (so) => {
        seen = upsertIds(so);
        stopIfTargetSeen();
      },
    ).finally(() => {
      settled = true;
    });

    // READINESS, not a fixed sleep. The node sends no success ack for a
    // subscribe (WorkspaceControlAck is `control.refused` only), and it seeds
    // the live cursor at the high-water mark AFTER an awaited read, so an event
    // created before that seed is correctly never pushed. A delivered PROBE is
    // the only client-visible proof that the cursor is seeded: the pump refuses
    // to deliver for an unseeded (connection, Space). Sequential on purpose —
    // one create in flight at a time, from the same client as the target.
    // Racing `watching`: a refused subscribe settles the watch, and the loop
    // stops instead of spinning out its budget.
    const probes: string[] = [];
    const readyBy = Date.now() + PROBE_BUDGET_MS;
    const probeSeen = (): boolean => probes.some((id) => seen.includes(id));
    while (!settled && Date.now() < readyBy && !probeSeen()) {
      probes.push(await createTask(`live watch probe ${probes.length}`));
      if (probeSeen()) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    const live = probeSeen();

    // Created strictly after a delivered probe, so a miss from here on is a
    // DELIVERY defect, not an ordering artefact of this test.
    let targetBudgetMs = 0;
    if (live && !settled) {
      targetBudgetMs = watchEndsBy - Date.now();
      targetId = await createTask('live watch target');
      stopIfTargetSeen(); // it may have arrived before the create returned
    }

    const r = await watching;
    measured['events.subscribe.liveExit'] = r.code;
    measured['events.subscribe.liveStdout'] = r.stdout.trim().slice(0, 400);
    measured['events.subscribe.liveStderr'] = r.stderr.trim().slice(0, 400);

    if (r.code === 4) {
      // REFUSED. Not a defect and not this command's failure — record the branch
      // and stop, rather than asserting a delivery the node declined to make.
      measured['events.subscribe.liveBranch'] = 'REFUSED — the authorizer declined the subscribe';
      expect(r.stdout).toBe('');
      return;
    }

    const diag =
      `exit=${r.code} earlyExit=${interrupted} probes=${probes.length} target=${targetId}\n` +
      `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`;
    // The watch ended the way this test ended it: on its own SIGINT path once
    // the target was seen, or on `--timeout` otherwise. Any other code is a
    // verdict the watch reached on its own, and the stream above is suspect.
    expect(r.code, diag).toBe(interrupted ? EXIT_INTERRUPTED : EXIT_OK);
    expect(live, `subscription never went live: no probe delivered within ${PROBE_BUDGET_MS}ms\n${diag}`).toBe(true);

    const lines = r.stdout.trim().split('\n').filter((l) => l !== '');
    const events = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    measured['events.subscribe.liveEventCount'] = events.length;
    measured['events.subscribe.liveTypes'] = [...new Set(events.map((e) => String(e['type'])))];

    // THE TARGET, BY ID — not `some(type startsWith 'entity.')`, which a probe
    // (or retained history from a cursor seeded at 0) satisfies on its own. And
    // AFTER every delivered probe in stream order, since it was created after
    // the last one.
    const ids = upsertIds(`${r.stdout.trim()}\n`);
    const targetAt = targetId === undefined ? -1 : ids.indexOf(targetId);
    const lastProbeAt = Math.max(...probes.map((id) => ids.lastIndexOf(id)));
    expect(
      targetAt,
      `target created after a delivered probe was NOT delivered within the watch's remaining ${targetBudgetMs}ms\n${diag}`,
    ).toBeGreaterThanOrEqual(0);
    expect(targetAt, `target delivered before a probe created earlier\n${diag}`).toBeGreaterThan(lastProbeAt);

    // THE DISCRIMINATION, measured against the real socket: not one line on
    // stdout is a control frame. An ack rendered as an event is the naive-client
    // failure this whole change had to avoid.
    expect(events.filter((e) => String(e['type']).startsWith('control.'))).toEqual([]);
    // GUARD AGAINST A VACUOUS SWEEP: the filter above would also be empty if the
    // stream had produced nothing at all to filter.
    expect(events.length).toBeGreaterThan(0);
  }, 120_000);
});

// ── events.poll: composed, NOT independently gated ─────────────────────────

describe('events.poll — composed, NOT independently gated', () => {
  it('is exercised against the real Server, and the two vantages agree', async () => {
    ledger.clear();
    const probe = await server.observe('events.poll');
    measured['events.poll.probe'] = probe;

    const { EVENT_COMMANDS } = await import('../../src/commands/event.js');
    const r = await drive(EVENT_COMMANDS, ['event', 'list', '--space', SPACE, '--format', 'json']);
    measured['events.poll.cliExit'] = r.code;
    measured['events.poll.cliStdout'] = r.stdout.slice(0, 200);
    measured['events.poll.cliStderr'] = r.stderr.slice(0, 200);

    expect(resolveAvailability('events.poll', 'v1').availability).toBe(ledgerVerdictFor(probe));
  });

  it('is reachable through the BUILT BINARY as an agent would invoke it', async () => {
    const r = await cli(['event', 'list', '--space', SPACE, '--format', 'json'], server);
    measured['events.poll.builtExit'] = r.code;
    measured['events.poll.builtStderr'] = r.stderr.slice(0, 300);

    // The grammar knows this command whether or not the coordinator has wired the
    // module in, so "unknown command" (exit 2) is wrong in BOTH states.
    expect(r.stderr).not.toMatch(/unknown command/);
    expect(r.code).not.toBe(EXIT_USAGE);

    if (/not implemented in this CLI build/.test(r.stderr)) {
      // NOT YET WIRED. `src/commands/registry.ts` is coordinator-owned: this slot
      // exports EVENT_COMMANDS and does not add the import. The kernel's honest
      // answer for a documented-but-unregistered path is exit 8 with a pointer at
      // its help — which is exactly what a caller should see today.
      measured['events.poll.builtState'] = 'grammar-known, module not yet wired';
      expect(r.code).toBe(8);
      expect(r.stdout).toBe('');
    } else {
      // WIRED. The built binary ran this slot's module against the real Server.
      measured['events.poll.builtState'] = 'wired and executed';
      expect(r.code).toBe(0);
      const page = JSON.parse(r.stdout) as { items?: unknown; nextCursor?: unknown };
      expect(Array.isArray(page.items)).toBe(true);
      // The cursor a follow-up poll needs is never omitted.
      expect(page.nextCursor).toBeDefined();
    }
  });
});

// ── the paging standard: exactly-once over a KNOWN FULL SET ────────────────

describe('events.poll paging — exactly-once, not merely duplicate-free', () => {
  it('pages a known full set at --limit 1 and the union EQUALS the set', async () => {
    // WHY THE UNION AND NOT JUST "NO DUPLICATES". The cursor-truncation class
    // has two halves and only one is loud. A cursor rounded DOWN re-admits the
    // boundary row: duplicates, loops, obvious. A cursor rounded UP SKIPS rows:
    // no error, no loop, and a "terminates and does not overlap" assertion
    // passes cleanly over the wreckage. Requiring the union to EQUAL a known
    // complete set is the only half that can catch the silent one.
    const mk = await cli(['space', 'create', 'G8 events paging', '--format', 'json'], server);
    expect(mk.code, mk.stderr).toBe(0);
    const created = JSON.parse(mk.stdout) as { id?: string; space?: { id?: string } };
    const spaceId = created.space?.id ?? created.id;
    expect(spaceId, `could not read a space id from ${mk.stdout}`).toBeTruthy();

    // THE KNOWN SET IS WHAT THIS TEST SEEDS, not the whole space feed. A new
    // space is born with its own bootstrap events (menu, channels, members), and
    // that count only grows: 63 on the CI run that timed this test out at 120s,
    // because each `--limit 1` page is a fresh `tm8` process (~1.9s on the
    // runner). Starting the walk at the feed's position BEFORE seeding keeps
    // every walked row a page boundary, which is the whole point of --limit 1,
    // while the cost stays proportional to what the test itself wrote.
    const before = await cli(
      ['event', 'list', '--space', spaceId!, '--limit', '500', '--format', 'json'], server);
    expect(before.code, before.stderr).toBe(0);
    const start = (JSON.parse(before.stdout) as { nextCursor: string | null }).nextCursor ?? '0';

    // Seeded over raw HTTP rather than through `tm8 entity create`, DELIBERATELY:
    // that command belongs to another slot and is not wired into the built CLI
    // right now (it answers the kernel's honest exit 8, "in the tm8 grammar but
    // not implemented in this CLI build"). The mechanism under test here is
    // events.poll's paging, not entity creation, so this suite must not be
    // hostage to a sibling's registry wiring.
    for (const title of ['alpha', 'beta', 'gamma']) {
      const res = await fetch(new URL(bindPath('entities.create', { spaceId: spaceId! }), server.baseUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ spaceId, kind: 'task', title, clientMutationId: randomUUID() }),
      });
      expect(res.status, `seed ${title}: ${await res.clone().text()}`).toBe(201);
    }

    const whole = await cli(
      ['event', 'list', '--space', spaceId!, '--limit', '500', '--format', 'json'], server);
    expect(whole.code, whole.stderr).toBe(0);
    const full = JSON.parse(whole.stdout) as { items: Array<{ seq: number }>; nextCursor: string };
    const fullSeqs = full.items.map((e) => e.seq).filter((seq) => seq > Number(start));
    measured['events.poll.knownSetSize'] = fullSeqs.length;
    // GUARD AGAINST A VACUOUS SWEEP: a loop over zero rows would satisfy every
    // assertion below and prove nothing at all. Three seeded tasks are at
    // least three events after `start`.
    expect(fullSeqs.length).toBeGreaterThanOrEqual(3);

    const walked: number[] = [];
    let cursor = start;
    for (let guard = 0; guard < 200; guard++) {
      const r = await cli(
        ['event', 'list', '--space', spaceId!, '--after', cursor, '--limit', '1', '--format', 'json'],
        server);
      expect(r.code, r.stderr).toBe(0);
      const page = JSON.parse(r.stdout) as { items: Array<{ seq: number }>; nextCursor: string };
      if (page.items.length === 0) break;
      walked.push(...page.items.map((e) => e.seq));
      // The feed echoes the caller's position when caught up rather than going
      // null, so a non-advancing cursor is the terminator, not an error.
      if (page.nextCursor === cursor) break;
      cursor = page.nextCursor;
    }
    measured['events.poll.walkedSize'] = walked.length;

    // EXACTLY ONCE: same members, same order, nothing repeated, nothing skipped.
    expect(walked).toEqual(fullSeqs);
    expect(new Set(walked).size).toBe(walked.length);
  }, 120_000);
});

// ── presence.get: the last observed-501 witness in the CLI ─────────────────

/**
 * A real Space + a real entity in it, returning the entity id.
 *
 * Seeded over raw HTTP so this suite is not hostage to another slot's registry
 * wiring — see the paging test above for the same reasoning. The DTO shape is
 * READ, not assumed: an earlier guess at `data.id` was wrong and produced a
 * `no entity undefined` refusal that looked like a server defect and was
 * entirely the fixture's fault.
 */
async function seedEntity(spaceName: string): Promise<string> {
  const mk = await cli(['space', 'create', spaceName, '--format', 'json'], server);
  expect(mk.code, mk.stderr).toBe(0);
  const created = JSON.parse(mk.stdout) as { id?: string; space?: { id?: string } };
  const spaceId = created.space?.id ?? created.id;
  expect(spaceId, `no space id in ${mk.stdout}`).toBeTruthy();

  const res = await fetch(new URL(bindPath('entities.create', { spaceId: spaceId! }), server.baseUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ spaceId, kind: 'task', title: 'presence target', clientMutationId: randomUUID() }),
  });
  expect(res.status).toBe(201);
  const createdBody = (await res.json()) as { data?: Record<string, unknown> };
  measured['entities.create.dtoKeys'] = Object.keys(createdBody.data ?? {});
  const d = createdBody.data ?? {};
  const entityId = (typeof d['id'] === 'string' ? d['id'] : undefined)
    ?? (typeof (d['entity'] as { id?: string })?.id === 'string'
      ? (d['entity'] as { id: string }).id
      : undefined);
  expect(entityId, `no entity id in ${JSON.stringify(createdBody).slice(0, 300)}`).toBeTruthy();
  return entityId!;
}

describe('presence.get — the observed-501 → `unavailable` path, end to end', () => {
  it('is probed independently, and the CLI derives the same verdict', async () => {
    ledger.clear();
    const probe = await server.observe('presence.get');
    measured['presence.get.probe'] = probe;

    // A REAL entity, not the synthetic `ENTITY` constant this used to pass.
    //
    // When presence.get was the last v1 residual, the id did not matter: the 501
    // fired ahead of any entity lookup, so a made-up uuid still produced an
    // OBSERVED verdict. Once G10 composed the operation the same call became a
    // 404 `not_found` — and a 404 records nothing in the availability ledger,
    // because it is a fact about the entity, not about whether the node mounts
    // the route. So `resolveAvailability` answered `unknown`, the probe answered
    // `available`, and the mismatch was the fixture's id rather than a
    // disagreement between the probe and the CLI. Seeding a real target restores
    // what the assertion is for, and it works in BOTH worlds — a residual node
    // still answers 501 for an entity that exists.
    const presenceTarget = await seedEntity('G8 presence derive');
    const { PRESENCE_COMMANDS } = await import('../../src/commands/presence.js');
    const r = await drive(PRESENCE_COMMANDS, ['presence', 'get', presenceTarget]);
    measured['presence.get.cliExit'] = r.code;
    measured['presence.get.cliStderr'] = r.stderr.trim().slice(0, 300);

    const derived = resolveAvailability('presence.get', 'v1');
    measured['presence.get.derived'] = derived;
    expect(derived.availability).toBe(ledgerVerdictFor(probe));

    if (probe === 'unavailable') {
      // TODAY'S BRANCH — and the reason this slot exists. A real Server refused
      // with an honest 501; the CLI reported it verbatim, exited 8, and the
      // derivation reached `unavailable` through the OBSERVED source, not the
      // contract source and not a guess.
      expect(r.code).toBe(8);
      expect(r.stdout).toBe('');
      expect(r.stderr).toContain('operation presence.get is not implemented on this node');
      expect(derived).toEqual({
        availability: 'unavailable',
        availabilityReason: 'not_implemented_on_node',
        availabilitySource: 'observed',
      });
    } else {
      // G10 HAS COMPOSED IT. Re-measured, not predicted: the row flipped, the
      // derivation followed it, and this slot's honest-501 rendering is simply no
      // longer the branch that fires. That is a measurement changing, not a break.
      measured['presence.get.state'] = 'composed by G10 — the 501 branch no longer fires';
      expect(derived.availabilitySource).toBe('observed');
    }
  });

  it('answers for a REAL entity through the built binary', async () => {
    const entityId = await seedEntity('G8 presence');

    const r = await cli(["presence", "get", entityId, "--format", "json"], server);
    measured['presence.get.realEntityExit'] = r.code;
    measured['presence.get.realEntityStdout'] = r.stdout.trim().slice(0, 200);
    measured['presence.get.realEntityStderr'] = r.stderr.trim().slice(0, 200);

    // The grammar knows this command in every state, so "unknown command" and a
    // usage error are both wrong regardless of composition state.
    expect(r.stderr).not.toMatch(/unknown command/);
    expect(r.code).not.toBe(EXIT_USAGE);

    if (r.code === 8 && /not implemented on this node/.test(r.stderr)) {
      // THE ARCHIVED BRANCH. `presence.get` was the last v1 residual, and this
      // was the only place in the whole CLI where the OBSERVED source of M-3's
      // precedence could be demonstrated end to end against a real Server.
      measured['presence.get.builtState'] = 'RESIDUAL — honest 501 through the built binary';
      expect(r.stdout).toBe('');
    } else {
      // G10 HAS COMPOSED IT. Re-measured, not predicted. The invariant that
      // survives the flip is not a particular exit code — it is that a
      // COMPOSED row may never answer `not_implemented` again.
      measured['presence.get.builtState'] = 'COMPOSED — no longer a 501';
      expect(r.stderr).not.toMatch(/not_implemented/);
      expect(r.code).toBe(0);
      const snapshot = JSON.parse(r.stdout) as {
        viewers?: unknown; typingActorIds?: unknown; updatedAt?: unknown;
      };
      // The contract's PresenceSnapshot: viewers, typingActorIds, updatedAt.
      expect(Array.isArray(snapshot.viewers)).toBe(true);
      expect(Array.isArray(snapshot.typingActorIds)).toBe(true);
    }
  }, 120_000);
});

// ── bind coherence: no count is reported from a straddled run ──────────────

describe('bind coherence', () => {
  it('the migration chain did not move under this suite', async () => {
    // If this THROWS, another wave landed migrations mid-run. That is EXPECTED
    // during a landing and is not a defect: the correct response is to DISCARD
    // this run's numbers and re-run, never to report a count bound to two trees.
    await server.assertBindCoherent();
    measured['bindEnd'] = 'coherent';
  });
});
