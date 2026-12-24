/**
 * THE JOB THAT LOOKS AFTER RUNS. Every ten seconds, for each run that is open: the facts from the database (`read_run`),
 * which processes live from this server, and `decideRun` says what is next. Ordinary code, not an AI. It keeps nothing in
 * memory from one tick to the next.
 *
 * IT ACTS ONLY with TM8_RUNS=act, and on a run that a person started to act. Any other run it watches: what it would do goes
 * into the log of the run with `acted: false`, beside each session that people started by hand (`seen`), and nobody is started,
 * ended, told or asked. A thing has one line, however many ticks see it: the database takes a key once (483), and a tick
 * without news writes nothing.
 *
 * EVERY STEP CAN BE REPEATED. Each has a row of its own, written before it or with it. So when tm8 goes down in the middle, the
 * next tick finds what is half done and ends in the same place, with one agent on each task.
 *
 * A STEP THAT FAILS holds up nothing else: what did not happen is still so in the next tick, and a try whose agent could not be
 * ended keeps its place. Nor does one run hold up the others. The job fails after the last one, so that Observe counts it.
 */
import { CollabError, decideRun, plainExcerpt, withLiveSessions, type RunDecision, type RunEnding, type RunFacts, type RunMoment, type RunOnTry, type RunStart, type RunTryOutcome } from '@tm8/contract';

import type { Db, DbClaims } from '../db/types.js';
import type { JobContext, JobOutcome, ScheduledJob } from '../scheduler/types.js';
import type { RunFor, RunLogLine, RunPort } from './port.js';
import { tryBrief } from './try-brief.js';

export const RUN_CONTROLLER_JOB_NAME = 'runs.controller';

export interface RunControllerOptions {
  readonly db: Pick<Db, 'query' | 'rpc'>;
  readonly port: RunPort;
  /** TM8_RUN_SLOTS. */
  readonly slots: number;
  /** TM8_RUNS. With `watch` every run is only watched, whatever its own row says. */
  readonly mode: 'watch' | 'act';
}
type Tick = Pick<JobContext, 'signal' | 'firedAt'>;

/** Opens the doors of the controller (483). It names nobody, and no request can carry it. */
const CONTROLLER: DbClaims = { backgroundJob: RUN_CONTROLLER_JOB_NAME, requestId: 'run-controller' };

/* --------------------------------------------------------------- the log */

type On = Partial<Pick<RunLogLine, 'runTaskId' | 'n' | 'sessionId'>>;
/** The keys are those that the doors write when a run acts. */
const line = (acted: boolean, what: RunLogLine['what'], key: readonly (string | number)[], why: string, on: On = {}): RunLogLine =>
  ({ what, key: [what, ...key].join(':'), why, acted, runTaskId: on.runTaskId ?? null, n: on.n ?? null, sessionId: on.sessionId ?? null });
const toldLine = (acted: boolean, t: RunDecision['tell'][number]): RunLogLine => line(acted, 'tell', [t.runTaskId, t.n, t.about, t.since], t.words, t);

const holdLines = (acted: boolean, { hold }: RunDecision): RunLogLine[] => (hold ? [line(acted, 'hold', [hold.by, hold.since], hold.says)] : []);
function waitLines(acted: boolean, { tries }: RunFacts, { waiting }: RunDecision): RunLogLine[] {
  const nextOf = (runTaskId: string): number => 1 + Math.max(0, ...tries.filter((t) => t.runTaskId === runTaskId).map((t) => t.n));
  return waiting.map((w) => line(acted, 'wait', [w.runTaskId, nextOf(w.runTaskId), w.for], w.says, { runTaskId: w.runTaskId, n: nextOf(w.runTaskId) }));
}

/** What a run that is watched would do now. */
function watchedLines(facts: RunFacts, decision: RunDecision, starts: readonly RunStart[]): RunLogLine[] {
  const { run, tries } = facts;
  return [
    ...tries.flatMap(({ id, runTaskId, n, session }) => (id === null && session
      ? [line(false, 'seen', [session.id], 'Somebody started an agent on it by hand.', { runTaskId, n, sessionId: session.id })] : [])),
    ...decision.settle.map((s) => line(false, 'settle', [s.runTaskId, s.n], s.said, s)),
    ...decision.end.map((e) => line(false, 'end', [e.runTaskId, e.n, e.ending, ...(e.ending === 'stop' ? [run.stateAt] : [])], e.says, e)),
    ...decision.tell.map((t) => toldLine(false, t)),
    ...decision.bringBack.map((b) => {
      const { session } = tries.find((t) => t.runTaskId === b.runTaskId && t.n === b.n)!;
      return line(false, 'bring_back', [session!.id, session!.endedAt!], b.says, b);
    }),
    ...holdLines(false, decision),
    ...starts.map((s) => line(false, 'start', [s.runTaskId, s.n], s.why, s)),
    ...decision.asks.map((a) => line(false, 'ask', [a.runTaskId ?? run.id, a.about, a.since], a.says, { runTaskId: a.runTaskId })),
    ...waitLines(false, facts, decision),
  ];
}

/**
 * Everybody who would start as things are now. A run that acts starts one agent in each tick, on new facts. Here nobody does,
 * so the next one is found by taking the one before it for started.
 */
function startsOf(facts: RunFacts, first: RunStart | null, at: RunMoment): RunStart[] {
  const starts: RunStart[] = [];
  const tries = [...facts.tries];
  for (let next = first; next !== null; next = decideRun({ ...facts, tries }, at).start) {
    starts.push(next);
    tries.push({
      id: `assumed:${next.runTaskId}`, runTaskId: next.runTaskId, n: next.n, commit: next.commit, hours: facts.run.limits.hours, startedAt: at.now.toISOString(),
      ending: null, endingAt: null, warnedAt: null, broughtBack: 0, outcome: null, said: null, endedAt: null, session: null,
    });
  }
  return starts;
}

/* ----------------------------------------------------------------- acting */

/** What went wrong, as a sentence for the person who reads the run. */
function sentence(error: unknown): string {
  const said = plainExcerpt(error instanceof Error ? error.message : String(error), 300) || 'tm8 gave no reason';
  return `${said.charAt(0).toUpperCase()}${said.slice(1)}${/[.!?…]$/.test(said) ? '' : '.'}`;
}

/** Does what was decided. Answers with what failed. */
async function act({ db, port, slots }: RunControllerOptions, tick: Tick, who: RunFor, facts: RunFacts, decision: RunDecision): Promise<unknown[]> {
  const { run } = facts;
  const failures: unknown[] = [];
  const job = <T = unknown>(door: string, ...args: unknown[]): Promise<T> => db.rpc<T>(CONTROLLER, door, args);
  const each = async <T>(steps: readonly T[], work: (step: T) => Promise<unknown>): Promise<void> => {
    for (const step of steps) {
      if (tick.signal.aborted) return;
      try { await work(step); } catch (error) { failures.push(error); }
    }
  };

  /** Why the run ends it, before it does: whoever finds the session ended reads there that it was the run. */
  async function mark({ tryId }: RunOnTry, ending: RunEnding, says: string): Promise<void> {
    const { ending: was, endingAt } = facts.tries.find((t) => t.id === tryId)!;
    if (was === ending && (ending !== 'stop' || Date.parse(endingAt!) >= Date.parse(run.stateAt))) return;
    await job('mark_run_try_ending', tryId, ending, says);
  }
  /** `close`: its work is still open, and then somebody could bring the old agent back beside the new one. */
  async function settle(on: RunOnTry, outcome: RunTryOutcome, said: string, close: RunEnding | null): Promise<void> {
    if (close !== null) {
      if (!await port.isGone(who, on.sessionId!)) return; // somebody has just brought it back, and it is their word
      await mark(on, close, said);
      await port.close(who, on.sessionId!, said);
    }
    await job('settle_run_try', on.tryId, outcome, said);
  }
  async function begin(next: RunStart): Promise<void> {
    const { taskId, plan } = facts.tasks.find((t) => t.id === next.runTaskId)!;
    const base = await port.beginAt(who, next.from, facts);
    const { claimed, tryId } = await job<{ claimed: boolean; tryId: string }>('claim_run_try', next.runTaskId, port.nodeId, slots, next.why, next.commit);
    if (!claimed) return; // something has changed since the facts were read, and the next tick reads it
    let sessionId: string;
    try {
      sessionId = await port.start(who, { tryId, taskId, plan, projectId: run.projectId, baseRef: base.commit ?? run.baseRef, brief: tryBrief(facts, next, base) });
    } catch (error) {
      await job('settle_run_try', tryId, 'not_started', sentence(error));
      return;
    }
    try {
      await job('record_run_try', tryId, sessionId);
    } catch (error) {
      // An agent that no try knows never stays. Anything else than this refusal is mended by the next tick (`recover_run_tries`).
      if (error instanceof CollabError && error.details?.reason === 'not_its_session') await port.end(who, sessionId, 'lost', 'The run could not take it for its own agent.');
      throw error;
    }
  }

  await each(decision.settle, (s) => settle(s, s.outcome, s.said, s.close));
  await each(decision.end, async (e) => {
    await mark(e, e.ending, e.says);
    await port.end(who, e.sessionId!, e.ending, e.says);
  });
  await each(decision.tell, (t) => port.tell(who, t.sessionId!, toldLine(true, t)));
  await each(decision.bringBack, async (b) => {
    if (!await job<boolean>('list_run_comeback', b.tryId, port.nodeId, b.says)) await settle(b, 'lost', b.says, 'lost');
  });
  await each([decision.asks], (asks) => job('sync_run_asks', run.id, JSON.stringify(asks)));
  await each(decision.start ? [decision.start] : [], begin);
  // What no door writes down by itself: why the run is held, and who waits for what.
  await each([[...holdLines(true, decision), ...waitLines(true, facts, decision)]], (lines) => job('write_run_log', run.id, JSON.stringify(lines)));
  return failures;
}

/* --------------------------------------------------------------- the job */

export function createRunControllerJob(options: RunControllerOptions): ScheduledJob {
  return {
    name: RUN_CONTROLLER_JOB_NAME,
    intervalMs: 10_000,
    runOnStart: true,
    quiet: true,
    timeoutMs: 120_000,
    run: (ctx) => runControllerTick(options, ctx),
  };
}

export async function runControllerTick(options: RunControllerOptions, tick: Tick): Promise<JobOutcome> {
  const { db, port, slots, mode } = options;
  const runs = await db.query<{ run_id: string; space_id: string; identity_id: string | null }>(CONTROLLER, 'select run_id, space_id, identity_id from public.open_runs()');
  if (runs.length === 0) return { skipped: true, reason: 'no run is open' };
  const failures: string[] = [];
  let written = 0;
  for (const { run_id: runId, space_id: spaceId, identity_id: identityId } of runs) {
    if (tick.signal.aborted) break;
    const failed = (error: unknown): void => { failures.push(`run ${runId}: ${error instanceof Error ? error.message : String(error)}`); };
    try {
      // An agent that was started before tm8 went down, and that nobody noted.
      if (mode === 'act') await db.rpc(CONTROLLER, 'recover_run_tries', [runId]);
      const read = await db.rpc<RunFacts>(CONTROLLER, 'read_run', [runId, port.nodeId]);
      const facts = withLiveSessions(read, new Set(port.liveSessionIds()));
      const at: RunMoment = { now: tick.firedAt, room: slots, noRoom: await port.noRoom() };
      const decision = decideRun(facts, at);
      if (mode === 'act' && facts.run.mode === 'act') {
        if (identityId === null) throw new Error('nobody whom it could work for is left in its Space');
        (await act(options, tick, { runId, spaceId, identityId }, facts, decision)).forEach(failed);
      } else {
        written += await db.rpc<number>(CONTROLLER, 'write_run_log', [runId, JSON.stringify(watchedLines(facts, decision, startsOf(facts, decision.start, at)))]);
      }
    } catch (error) {
      failed(error);
    }
  }
  if (failures.length > 0) throw new Error(failures.join('; '));
  return { affected: written, detail: { runs: runs.length } };
}
