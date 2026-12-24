/**
 * THE JOB THAT LOOKS AFTER RUNS. Every ten seconds, for each run that is open: the facts from the database (`read_run`),
 * which processes live from this server, and `decideRun` says what is next. Ordinary code, not an AI. It keeps nothing in
 * memory from one tick to the next.
 *
 * FOR NOW IT WATCHES. What it would do goes into the log of the run with `acted: false`, beside each session that people
 * started by hand (`seen`). Nobody is started, ended, told or asked, whatever TM8_RUNS and the run itself say. A thing has one
 * line, however many ticks see it: the database takes a key once (483), and a tick without news writes nothing.
 *
 * ONE RUN THAT GOES WRONG does not hold up the others. The job fails after the last one, so that Observe counts it.
 */
import { decideRun, withLiveSessions, type RunDecision, type RunFacts, type RunMoment, type RunStart } from '@tm8/contract';

import type { Db, DbClaims } from '../db/types.js';
import type { JobContext, JobOutcome, ScheduledJob } from '../scheduler/types.js';
import type { RunPort } from './port.js';

export const RUN_CONTROLLER_JOB_NAME = 'runs.controller';

export interface RunControllerOptions {
  readonly db: Pick<Db, 'query' | 'rpc'>;
  readonly port: RunPort;
  /** TM8_RUN_SLOTS. */
  readonly slots: number;
}

/** Opens the doors of the controller (483). It names nobody, and no request can carry it. */
const CONTROLLER: DbClaims = { backgroundJob: RUN_CONTROLLER_JOB_NAME, requestId: 'run-controller' };

/** A line for `write_run_log`. */
interface RunLogLine {
  what: 'seen' | 'settle' | 'end' | 'tell' | 'bring_back' | 'hold' | 'start' | 'ask' | 'wait';
  key: string; why: string; acted: boolean;
  runTaskId: string | null; n: number | null; sessionId: string | null;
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

/** What a run would do now, as lines of its log. The keys are those that the doors write when a run acts. */
function linesOf({ run, tries }: RunFacts, decision: RunDecision, starts: readonly RunStart[]): RunLogLine[] {
  const lines: RunLogLine[] = [];
  const line = (what: RunLogLine['what'], key: readonly (string | number)[], why: string, on: Partial<Pick<RunLogLine, 'runTaskId' | 'n' | 'sessionId'>> = {}): void => {
    lines.push({ what, key: [what, ...key].join(':'), why, acted: false, runTaskId: on.runTaskId ?? null, n: on.n ?? null, sessionId: on.sessionId ?? null });
  };
  const nextOf = (runTaskId: string): number => 1 + Math.max(0, ...tries.filter((t) => t.runTaskId === runTaskId).map((t) => t.n));

  for (const { id, runTaskId, n, session } of tries) {
    if (id === null && session) line('seen', [session.id], 'Somebody started an agent on it by hand.', { runTaskId, n, sessionId: session.id });
  }
  for (const s of decision.settle) line('settle', [s.runTaskId, s.n], s.said, s);
  for (const e of decision.end) line('end', [e.runTaskId, e.n, e.ending, ...(e.ending === 'stop' ? [run.stateAt] : [])], e.says, e);
  for (const t of decision.tell) line('tell', [t.runTaskId, t.n, t.about, t.since], t.words, t);
  for (const b of decision.bringBack) {
    const { session } = tries.find((t) => t.runTaskId === b.runTaskId && t.n === b.n)!;
    line('bring_back', [session!.id, session!.endedAt!], b.says, b);
  }
  if (decision.hold) line('hold', [decision.hold.by, decision.hold.since], decision.hold.says);
  for (const s of starts) line('start', [s.runTaskId, s.n], s.why, s);
  for (const a of decision.asks) line('ask', [a.runTaskId ?? run.id, a.about, a.since], a.says, { runTaskId: a.runTaskId });
  for (const w of decision.waiting) line('wait', [w.runTaskId, nextOf(w.runTaskId), w.for], w.says, { runTaskId: w.runTaskId, n: nextOf(w.runTaskId) });
  return lines;
}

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

export async function runControllerTick({ db, port, slots }: RunControllerOptions, ctx: Pick<JobContext, 'signal'>): Promise<JobOutcome> {
  const runs = await db.query<{ run_id: string }>(CONTROLLER, 'select run_id from public.open_runs()');
  if (runs.length === 0) return { skipped: true, reason: 'no run is open' };
  const noRoom = await port.noRoom();
  const failures: string[] = [];
  let written = 0;
  for (const { run_id: run } of runs) {
    if (ctx.signal.aborted) break;
    try {
      const read = await db.rpc<RunFacts>(CONTROLLER, 'read_run', [run, port.nodeId]);
      const facts = withLiveSessions(read, new Set(port.liveSessionIds()));
      const at: RunMoment = { now: new Date(), room: slots, noRoom };
      const decision = decideRun(facts, at);
      const lines = linesOf(facts, decision, startsOf(facts, decision.start, at));
      written += await db.rpc<number>(CONTROLLER, 'write_run_log', [run, JSON.stringify(lines)]);
    } catch (error) {
      failures.push(`run ${run}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failures.length > 0) throw new Error(failures.join('; '));
  return { affected: written, detail: { runs: runs.length } };
}
