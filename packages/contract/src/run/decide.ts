/**
 * WHAT A RUN DOES NEXT, and why. In go the facts (`read_run`, 482) and the moment, out comes what to settle, end, tell,
 * bring back, ask and start. No AI, no database and no clock of its own: the same facts give the same answer. So the
 * controller acts on it, a run that only watches writes it down, and the screen shows it.
 *
 * NO LIMIT IS HELD HERE. `claim_run_try` looks again, under a lock, at all that lets an agent start.
 *
 * WHAT ENDS NOW COUNTS FROM THE NEXT TICK ON. A try that is settled here keeps its place and its task until the facts say
 * that it is over. Only a session that somebody started by hand, in a run that watches, counts as over at once: nobody
 * ever settles it.
 *
 * NOTHING IS TYPED INTO A TERMINAL THAT MAY BE ASKING. A silent one may show a question for permission, and the text could
 * answer it. That it writes is no proof of work either: whoever opens a terminal makes it draw itself anew. So "it writes"
 * is a minute without a pause.
 *
 * NOBODY WAITS IN SILENCE. Whatever stands still is in `waiting` with its reason, and when nothing at all can go on, a
 * person is asked. `run-decide.test.ts` lets made-up runs go wrong in every way and brings each of them to its end.
 */
import { CRAFT_APPROVALS } from '../craft-product.js';
import { plainExcerpt } from '../excerpt.js';
import { filesMeet } from './plan.js';
import type {
  RunAsk, RunAskAbout, RunDecision, RunEnding, RunFacts, RunLimits, RunMoment, RunOnTry, RunStart, RunTaskFacts, RunTryFacts, RunTryOutcome, RunTryStep,
} from './types.js';

/** Minutes. All of them are guesses, kept in one place. */
export const RUN_TIMES = {
  noSession: 2, writes: 1, stopGrace: 10, stopQuiet: 1, timeWarning: 15, quiet: 20, doneButOpen: 10,
  /** After an agent that was not started, and after two in a row. After three the run is held. */
  startAgain: [1, 5],
} as const;

const ms = (at: string): number => Date.parse(at);
const minutesSince = (at: string, now: Date): number => (now.getTime() - ms(at)) / 60_000;
const latest = (first: string, ...more: (string | null)[]): string =>
  more.reduce<string>((last, at) => (at !== null && ms(at) > ms(last) ? at : last), first);

/* ------------------------------------------------------------------ words */

// A request takes 500 characters, so every part of a sentence has its share.

/** What a person or an agent wrote: one line, cut, and with no quotation marks of its own, so it cannot pass for tm8's words. */
const quote = (text: string, max = 100): string => `“${plainExcerpt(text, max).replace(/[“”„‟]/g, '"')}”`;
const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
/** Why something ended, as tm8 wrote it down. */
function reason(text: string | null): string {
  const said = text ? plainExcerpt(text, 300) : '';
  if (said === '') return 'tm8 did not record why it ended.';
  return /[.!?…”]$/.test(said) ? said : `${said}.`;
}

const STOP_WORDS = 'The run you work for was stopped. Commit and push what you have now, and write on your task what is left to do. '
  + 'Your session ends when you fall silent, at the latest 10 minutes after the stop. It can go on from there later.';
const TIME_WORDS = 'Your time for this task is over in 15 minutes, and then your session ends. '
  + 'Commit and push what you have, and write on your task what is left to do.';

/* ---------------------------------------------------------------- one try */

const NOT_IN_PLAN = 'The plan no longer has its task.';
const TASK_DONE = 'Its task is done.';

/** What to do about one open try. The first line that fits decides. The numbers are those of `run-decide.test.ts`. */
export function judgeTry(oneTry: RunTryFacts, task: RunTaskFacts, run: RunFacts['run'], now: Date): RunTryStep {
  const since = (at: string): number => minutesSince(at, now);
  const wait = (says: string): RunTryStep => ({ do: 'wait', says });
  const s = oneTry.session;
  if (s === null) { // 1, 2
    return since(oneTry.startedAt) < RUN_TIMES.noSession ? wait('Its agent is being started.')
      : { do: 'settle', outcome: 'not_started', said: 'tm8 stopped before the agent was there.', close: null };
  }

  const ended = s.process === 'ended';
  const how = reason(s.endedReason);
  const hours = Math.max(oneTry.hours, run.limits.hours);
  const off = task.dropped ? NOT_IN_PLAN : task.status === 'cancelled' ? 'Its task was cancelled.' : null;
  /** What the run ended it for, for good. After a Stop it comes back. */
  const endedFor = oneTry.ending === 'stop' ? null : oneTry.ending;
  /** `closeFor`: with its work open, somebody could bring the old agent back beside the new one. So that is closed first. */
  const settle = (outcome: RunTryOutcome, said: string, closeFor: RunEnding | null = null): RunTryStep =>
    ({ do: 'settle', outcome, said, close: s.outcome === 'open' ? closeFor : null });

  // 3. It was closed for `lost`, when tm8 went down before it was settled. Any other ending has its own word, and so has a
  // person who stopped it while it booted.
  if (ended && !s.began && (endedFor === 'lost' || (endedFor === null && s.outcome === 'open'))) return settle('not_started', how, 'lost');
  if (s.outcome === 'completed') { // 4 to 8
    const wrote = task.said ? `It said: ${quote(task.said, 200)}` : 'It did not say why.';
    if (task.status === 'done') return settle('done', TASK_DONE);
    if (task.status === 'in_review') return settle('handed_over', 'It handed its task over to be looked at.');
    if (task.status === 'blocked') return settle('blocked', wrote);
    return off ? settle('replaced', off) : settle('gave_back', `It ended its work without finishing the task. ${wrote}`);
  }
  if (ended && endedFor) { // 9
    switch (endedFor) {
      case 'time': return settle('timed_out', `It took more than ${count(hours, 'hour', 'hours')}.`, endedFor);
      case 'plan': return settle('replaced', off ?? NOT_IN_PLAN, endedFor);
      case 'done': return settle('done', TASK_DONE, endedFor);
      case 'lost': return settle('lost', reason(s.comeBackSays ?? s.endedReason), endedFor);
      case 'login': return settle('no_login', how, endedFor);
    }
  }
  if (s.outcome === 'stopped' && !endedFor) return settle('ended_by_hand', s.endedReason ? how : 'Somebody stopped it.'); // 10
  if (ended) { // 11 to 18
    if (task.status === 'done') return settle('done', TASK_DONE, 'done');
    if (off) return settle('replaced', off, 'plan');
    if (s.comeBack === 'waiting' || s.comeBack === 'coming') return wait(s.comeBackSays ?? 'Its process ended, and it comes back by itself.');
    if (s.endedKind === 'credential_revoked') return settle('no_login', how, 'login');
    if (s.comeBack === 'not_back') return settle('lost', reason(s.comeBackSays), 'lost');
    if (run.state === 'stopped') return wait('It comes back when the run is started again.');
    if (oneTry.ending === 'stop' || oneTry.broughtBack === 0) return { do: 'bring_back', says: how };
    return settle('lost', `Its process ended twice: ${how}`, 'lost');
  }
  if (s.process !== 'alive') return wait('tm8 does not know yet whether its process runs.'); // 19

  const end = (ending: RunEnding, says: string): RunTryStep => ({ do: 'end', ending, says });
  const timeIsUp = hours === 1 ? 'Its hour for this task was over.' : `Its ${hours} hours for this task were over.`;
  switch (endedFor) { // 20. It was to be ended, and lives.
    case 'time': return end(endedFor, timeIsUp);
    case 'plan': return end(endedFor, off ?? NOT_IN_PLAN);
    case 'done': return end(endedFor, TASK_DONE);
    case 'lost': return end(endedFor, 'It was given up, and another agent goes on with its task.');
    case 'login': return end(endedFor, 'The login it worked with is gone.');
    case null: break;
  }
  if (off) return end('plan', off); // 21
  const writes = s.writesSince !== null && since(s.writesSince) >= RUN_TIMES.writes;
  if (run.state === 'stopped') { // 22
    if (oneTry.endingAt !== null && ms(oneTry.endingAt) >= ms(run.stateAt)) return wait('Somebody resumed it after the run was stopped.');
    const quiet = s.quietSince !== null && since(s.quietSince) >= RUN_TIMES.stopQuiet;
    if (quiet || since(run.stateAt) >= RUN_TIMES.stopGrace) return end('stop', 'The run was stopped.');
    return writes ? { do: 'tell', about: 'stop', since: run.stateAt, words: STOP_WORDS } : wait('The run was stopped. It ends when it is silent.');
  }
  if (task.status === 'done') { // 23
    return since(task.statusAt) > RUN_TIMES.doneButOpen ? end('done', TASK_DONE) : wait('Its task is done. It may still close by itself.');
  }
  if (s.askedAt !== null && !writes) return wait('It asked a person. Its time does not run until there is an answer.'); // 24

  const clock = latest(oneTry.startedAt, s.answeredAt, s.backAt);
  const left = hours * 60 - since(clock);
  const warned = oneTry.warnedAt !== null && ms(oneTry.warnedAt) > ms(clock) ? since(oneTry.warnedAt) : null;
  // 25. At work it is warned first: it may have waited for a person until now, long after its hours were over.
  if (left <= 0 && (warned === null ? s.writesSince === null : warned >= RUN_TIMES.timeWarning)) return end('time', timeIsUp);
  if (left <= RUN_TIMES.timeWarning && warned === null && writes) return { do: 'tell', about: 'time', since: clock, words: TIME_WORDS }; // 26
  return wait('It is at work.'); // 27
}

/* ------------------------------------------------------------- the tasks */

/** A task of the run and what became of it. */
interface Part {
  readonly task: RunTaskFacts;
  /** Its title, in quotation marks. */
  readonly name: string;
  /** The first one first. */
  readonly tries: readonly RunTryFacts[];
  readonly last: RunTryFacts | null;
  /** The try that an agent is on. */
  readonly open: { readonly facts: RunTryFacts; readonly step: RunTryStep } | null;
}

/** Tries in which an agent worked and did not finish. Only these are counted. */
const USED: ReadonlySet<RunTryOutcome | null> = new Set<RunTryOutcome>(['gave_back', 'lost']);
/** After these another agent starts by itself. After any other a person says "try again". */
const GOES_ON: ReadonlySet<RunTryOutcome | null> = new Set<RunTryOutcome>(['gave_back', 'lost', 'not_started', 'no_login', 'replaced']);

const triesUsed = (p: Part): number => p.tries.filter((t) => USED.has(t.outcome)).length;
const triesLeft = (p: Part, limits: RunLimits): boolean => triesUsed(p) < limits.tries + p.task.extraTries;
/** Since its last try. It is good for one more, whatever the limit says. */
const saidAgain = ({ task, last }: Part): boolean => task.again !== null && last !== null && last.endedAt !== null && ms(task.again.at) > ms(last.endedAt);
const mayTry = (p: Part, limits: RunLimits): boolean => p.last === null || saidAgain(p) || (GOES_ON.has(p.last.outcome) && triesLeft(p, limits));

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const isOpenPull = (p: RunTaskFacts['pulls'][number]): boolean => p.state === 'open' || p.state === 'draft';
const two = (reasons: (string | null)[]): string | null => reasons.filter((r) => r !== null).slice(0, 2).join(' ') || null;

/** How the tasks stand to each other. `parts` come in the order in which they start, and so what waits comes after what it waits for. */
function standing(parts: readonly Part[]) {
  const live = parts.filter((p) => !p.task.dropped);
  /** A key can have a row that was dropped and one that the plan has now. */
  const byKey = new Map([...parts.filter((p) => p.task.dropped), ...live].map((p) => [p.task.plan.key, p]));
  const judgesOf = (p: Part): Part[] => live.filter((q) => q.task.plan.of === p.task.plan.key);

  const notDone = ({ task, name }: Part): string | null => {
    if (task.dropped) return `${name} is no longer in the plan.`;
    if (task.status === 'cancelled') return `${name} was cancelled. Take it out of the plan to go on without it.`;
    return task.status === 'done' ? null : `${name} is not done yet.`;
  };
  const notMerged = ({ task, name }: Part): string | null =>
    (task.plan.files.length === 0 || (task.pulls.some((x) => x.state === 'merged') && !task.pulls.some(isOpenPull)) ? null : `${name} is not merged yet.`);
  /** LANDED: done, with its tests and reviews, and what it changed is merged. This is what is missing, or null. */
  const notLanded = (p: Part): string | null => notDone(p) ?? two(judgesOf(p).map(notDone)) ?? notMerged(p);

  /** The keys of all that comes before it, the nearest first. */
  const before = (p: Part): string[] => {
    const keys = new Set([p.task.plan.key]);
    for (const key of keys) { // it also visits what is added on the way
      const plan = byKey.get(key)?.task.plan;
      if (plan?.of) keys.add(plan.of);
      for (const need of plan?.needs ?? []) keys.add(need);
    }
    return [...keys].slice(1);
  };
  /** What it waits for, or null. A test or a review begins at the commit of its build, so that one only has to be final. */
  const inTheWay = (p: Part): string | null => two(before(p).map((key) => {
    const q = byKey.get(key);
    if (q === undefined) return `${quote(key)} is not in the plan.`;
    if (key !== p.task.plan.of) return notLanded(q);
    return notDone(q) ?? (q.open ? `The agent on ${q.name} has not ended yet.` : null);
  }));

  const begun = (p: Part): boolean => p.last !== null || !['open', 'pulled'].includes(p.task.status);
  /** The task that changes the same files and goes before it. */
  const filesTakenBy = (p: Part): Part | undefined => parts.find((q, at) => {
    if (q === p || !filesMeet(p.task.plan.files, q.task.plan.files)) return false;
    if (q.open) return true;
    if (q.task.dropped || q.task.status === 'cancelled') return false;
    if (q.task.others > 0) return true;
    if (!begun(q) || notLanded(q) === null) return false;
    // One that itself waits for this one lets it go first. And of two that have begun, one that is done, or the first in
    // line: otherwise each would wait for the other for good.
    return !before(q).includes(p.task.plan.key) && (!begun(p) || q.task.status === 'done' || at < parts.indexOf(p));
  });

  return { live, byKey, judgesOf, notLanded, before, inTheWay, filesTakenBy };
}

/* ------------------------------------------------------------- questions */

const ACTION: Readonly<Record<RunAskAbout, RunAsk['action']>> = {
  tries: 'decide', time: 'decide', by_hand: 'decide', plan: 'decide', stuck: 'decide', look: 'review', merge: 'approve', accept: 'approve',
  blocked: 'unblock', yours: 'unblock', quiet: 'unblock', no_pull: 'unblock', draft: 'unblock',
  room: 'unblock', login: 'unblock', starts: 'unblock', person: 'unblock',
};
/** Loud is what the whole run waits for, and a merge, as in 474. */
const LOUD: ReadonlySet<RunAskAbout> = new Set<RunAskAbout>(['merge', 'room', 'login', 'starts', 'person', 'plan', 'stuck']);
const askFor = (about: RunAskAbout, since: string, says: string, on: Partial<Pick<RunAsk, 'runTaskId' | 'pullId' | 'memberId'>> = {}): RunAsk =>
  ({ about, runTaskId: null, pullId: null, says, level: LOUD.has(about) ? 'high' : 'normal', action: ACTION[about], since, memberId: null, ...on });

/** What a person has to do about one task, or null. One question for each: what the task itself says comes first. */
function askOn(p: Part, build: Part | undefined, limits: RunLimits, now: Date): RunAsk | null {
  const { task, name, last, open } = p;
  const ask = (about: RunAskAbout, since: string, says: string): RunAsk => askFor(about, since, says, { runTaskId: task.id });
  if (task.status === 'cancelled') return null;
  if (task.status === 'blocked') {
    const why = task.said ? `. It said: ${quote(task.said, 200)}` : ', and nobody wrote why.';
    return ask('blocked', task.statusAt, `${name} cannot go on${why}${build ? ` Send ${build.name} back, or try this again.` : ''}`);
  }
  if (open) {
    const s = open.facts.session;
    if (open.step.do !== 'wait' || task.status === 'done' || s?.process !== 'alive' || s.askedAt !== null || s.quietSince === null) return null;
    if (minutesSince(s.quietSince, now) < RUN_TIMES.quiet) return null;
    return ask('quiet', s.quietSince, `The agent on ${name} has been silent for ${RUN_TIMES.quiet} minutes. It may wait at a question in its terminal.`);
  }
  if (task.status === 'in_review') return ask('look', task.statusAt, `${name} is ready for you to look at.`);
  if (task.status === 'done') {
    if (task.plan.files.length === 0 || task.pulls.some((x) => x.state !== 'closed')) return null;
    return ask('no_pull', task.statusAt, task.pulls.length === 0
      ? `${name} is done and has no pull request, so its code is only in its own branch. Raise one and link it, or try it again.`
      : `${name} is done and its pull request was closed without a merge, so its code is only in its own branch. Open it again, or try this again.`);
  }
  // From here on it is about the last agent. A person's own part has none.
  if (task.ownerKind === 'member' || last === null || last.endedAt === null || mayTry(p, limits)) return null;
  switch (last.outcome) {
    case 'timed_out': return ask('time', last.endedAt, `${name} took more than ${count(last.hours, 'hour', 'hours')}, so its agent was stopped. What it did is kept.`);
    case 'ended_by_hand': return ask('by_hand', last.endedAt, `Somebody stopped the agent on ${name}. Try it again, or finish it yourself.`);
    default: return GOES_ON.has(last.outcome)
      ? ask('tries', last.endedAt, `${name} did not get finished in ${count(triesUsed(p), 'try', 'tries')}. The last one: ${reason(last.said)}`) : null;
  }
}

/** To merge a build that is done, tested and reviewed. `judges`: its tests and reviews. */
function askToMerge({ task, name }: Part, judges: readonly Part[]): RunAsk[] {
  if (task.plan.files.length === 0 || [task, ...judges.map((j) => j.task)].some((t) => t.status !== 'done')) return [];
  const since = latest(task.statusAt, ...judges.map((j) => j.task.statusAt));
  const asks = task.pulls.filter((x) => x.state === 'open').sort((a, b) => a.number - b.number).map((x) =>
    askFor('merge', since, `Merge #${x.number}? ${name} is built, tested and reviewed. Only a person can.`, { runTaskId: task.id, pullId: x.id }));
  if (!task.pulls.some((x) => x.state === 'draft')) return asks;
  return [...asks, askFor('draft', since, `${name} is built, tested and reviewed. Mark its pull request ready, so that it can be merged.`, { runTaskId: task.id })];
}

/* --------------------------------------------------------------- the run */

const NEW_PLAN = 'The build plan was approved again in other words. Resume the run to go on with it.';
const newPlanSince = ({ approvals, run }: RunFacts): string => approvals.find((a) => a.approval === 3)?.answeredAt ?? run.stateAt;

/** Why no new agent starts, whatever the tasks say. The first that fits. `ended` and `failed`: since the last press on Start or Resume. */
function holdOf(facts: RunFacts, ended: readonly RunTryFacts[], failed: number): RunDecision['hold'] {
  const { run, approvals } = facts;
  if (run.state !== 'running') return { by: run.state, since: run.stateAt, says: `The run is ${run.state}.` };
  if (run.person === null) {
    const says = 'The person this run works for is no longer in this Space, so no new agent starts. Press Resume, and it works for you.';
    return { by: 'person', since: run.stateAt, says };
  }
  for (const { n, title } of CRAFT_APPROVALS) {
    const answer = approvals.find((a) => a.approval === n);
    if (answer?.state === 'approved') continue;
    return { by: 'approval', since: answer?.answeredAt ?? run.stateAt, says: `“${title}” does not stand any more. The run goes on when it is approved again.` };
  }
  if (facts.newPlan) return { by: 'plan', since: newPlanSince(facts), says: NEW_PLAN };
  const login = ended.find((t) => t.outcome === 'no_login');
  if (login) {
    return { by: 'login', since: login.endedAt!, says: `An agent lost its login, so no new one starts: ${reason(login.said)} Sign in again, then press Resume.` };
  }
  const last = ended.at(-1);
  if (last === undefined || failed < 3) return null;
  return { by: 'starts', since: last.endedAt!, says: `Three agents in a row did not get started. The last one: ${reason(last.said)} Press Resume to try again.` };
}

/** Where the work on a task lies: with its last agent, and in its open pull request. What was merged is on main: null. */
function workOf({ task, tries, last }: Part): RunStart['from'] {
  const [pull] = task.pulls.filter(isOpenPull).sort((a, b) => b.number - a.number);
  if (!pull && last?.outcome === 'done' && task.pulls.some((x) => x.state === 'merged')) return null;
  const sessionId = [...tries].reverse().find((t) => t.session !== null)?.session?.id ?? null;
  const commit = pull?.head ?? null;
  return sessionId === null && commit === null ? null : { sessionId, commit };
}

function startOf(p: Part, build: Part | undefined): RunStart {
  const { task, last } = p;
  const start = { runTaskId: task.id, n: (last?.n ?? 0) + 1, from: build ? workOf(build) : last ? workOf(p) : null };
  if (last && saidAgain(p)) return { ...start, why: 'A person said: try again.', because: task.again?.note ?? last.said };
  if (last) return { ...start, why: `It needs another try. ${reason(last.said)}`, because: last.said };
  if (build) return { ...start, why: `${build.name} is done, so its ${task.plan.step === 'test' ? 'test' : 'review'} can start.`, because: null };
  const chain = task.plan.chain - 1;
  return { ...start, why: `Nothing is missing before it.${chain > 0 ? ` The longest chain that waits for it: ${count(chain, 'task', 'tasks')}.` : ''}`, because: null };
}

export function decideRun(facts: RunFacts, at: RunMoment): RunDecision {
  const { run } = facts;
  const { now, noRoom } = at;
  const decision: RunDecision = { hold: null, settle: [], end: [], tell: [], bringBack: [], asks: [], start: null, waiting: [] };

  // In one order, whatever order the facts are in: the longest chain first, then the first key.
  const parts = [...facts.tasks]
    .sort((a, b) => b.plan.chain - a.plan.chain || compare(a.plan.key, b.plan.key) || compare(a.id, b.id))
    .map((task): Part => {
      let open: Part['open'] = null;
      const tries = facts.tries.filter((t) => t.runTaskId === task.id).sort((a, b) => a.n - b.n).map((one) => {
        if (one.outcome !== null) return one;
        const step = judgeTry(one, task, run, now);
        note(decision, { tryId: one.id, runTaskId: task.id, n: one.n, sessionId: one.session?.id ?? null }, step);
        if (one.id === null && step.do === 'settle') {
          return { ...one, outcome: step.outcome, said: step.said, endedAt: one.session?.endedAt ?? latest(one.startedAt, task.statusAt) };
        }
        open = { facts: one, step };
        return one;
      });
      return { task, name: quote(task.plan.title), tries, last: tries.at(-1) ?? null, open };
    });
  const { live, byKey, judgesOf, notLanded, before, inTheWay, filesTakenBy } = standing(parts);
  const buildOf = (p: Part): Part | undefined => (p.task.plan.of === null ? undefined : byKey.get(p.task.plan.of));

  const ended = parts.flatMap((p) => p.tries).filter((t) => t.endedAt !== null && ms(t.endedAt) > ms(run.stateAt))
    .sort((a, b) => ms(a.endedAt!) - ms(b.endedAt!) || compare(a.runTaskId, b.runTaskId) || a.n - b.n);
  let failed = 0; // how many in a row were not started, up to now
  while (ended.at(-1 - failed)?.outcome === 'not_started') failed += 1;
  const hold = decision.hold = holdOf(facts, ended, failed);

  type Wait = Omit<RunDecision['waiting'][number], 'runTaskId'>;
  const wait = ({ task }: Part, why: Wait): void => { decision.waiting.push({ runTaskId: task.id, ...why }); };
  /** Why it is not its turn, whatever holds the run. */
  const notItsTurn = (p: Part): Wait | null => {
    const work = inTheWay(p) ?? (p.task.others > 0 ? 'Somebody is at work on it.' : null);
    if (work !== null) return { for: 'work', says: work };
    if (p.task.ownerKind === 'team_member' && !mayTry(p, run.limits)) {
      return { for: 'you', says: 'Its last agent is through with it. Press Try again, and a new one goes on.' };
    }
    const other = filesTakenBy(p);
    return other ? { for: 'files', says: `${other.name} changes the same files, so this comes after it.` } : null;
  };

  const asks: RunAsk[] = [];
  const ready: Part[] = [];
  for (const p of live) {
    const ask = askOn(p, buildOf(p), run.limits, now);
    if (ask) asks.push(ask);
    asks.push(...askToMerge(p, judgesOf(p)));
    if (p.open || p.task.status === 'done' || p.task.status === 'cancelled') continue;
    const why: Wait | null = ask ? { for: 'you', says: ask.says } : notItsTurn(p);
    if (why) wait(p, why);
    else if (p.task.ownerKind === 'team_member') ready.push(p);
    else if (hold) wait(p, { for: 'hold', says: hold.says });
    else {
      const since = latest(run.stateAt, ...before(p).map((key) => byKey.get(key)!.task.statusAt));
      const says = `${p.name} is yours in the plan, and everything before it is done.`;
      asks.push(askFor('yours', since, says, { runTaskId: p.task.id, memberId: p.task.plan.owner }));
      wait(p, { for: 'you', says });
    }
  }

  // The first of them starts. Those who still find a place then start in the next ticks, one in each, and wait for nothing.
  const busy = parts.reduce((n, p) => n + (p.open ? 1 : 0) + p.task.others, 0);
  const room = at.room - facts.elsewhere;
  const places = Math.min(run.limits.agents, room) - busy;
  const pause = failed === 0 ? 0 : RUN_TIMES.startAgain[failed === 1 ? 0 : 1];
  let nobody: Wait | null = null; // why no agent starts at all
  if (hold) nobody = { for: 'hold', says: hold.says };
  else if (noRoom) nobody = { for: 'machine', says: noRoom.says };
  else if (failed > 0 && minutesSince(ended.at(-1)!.endedAt!, now) < pause) {
    nobody = { for: 'machine', says: `The last agent did not get started. The next one starts ${count(pause, 'minute', 'minutes')} after it.` };
  }
  const taken = run.limits.agents <= room ? `Every place of this run is taken (${run.limits.agents}).` : `Every place on this server is taken (${at.room}).`;
  ready.forEach((p, i) => {
    if (nobody) wait(p, nobody);
    else if (i >= places) wait(p, { for: 'slot', says: taken });
    else if (i === 0) decision.start = startOf(p, buildOf(p));
  });

  // What the run as a whole waits for.
  if (hold?.by === 'person' || hold?.by === 'plan' || hold?.by === 'login' || hold?.by === 'starts') asks.push(askFor(hold.by, hold.since, hold.says));
  if (hold?.by === 'paused' && facts.newPlan) asks.push(askFor('plan', newPlanSince(facts), NEW_PLAN));
  if (!hold && ready.length > 0 && noRoom?.lasting) asks.push(askFor('room', noRoom.since, `No new agent starts. ${reason(noRoom.says)}`));
  if (ready.length === 0 && busy === 0 && live.length > 0) {
    const since = latest(run.stateAt, ...live.map((p) => p.task.statusAt), ...ended.map((t) => t.endedAt));
    const open = live.find((p) => notLanded(p) !== null);
    if (open === undefined) {
      const only = hold === null || (hold.by === 'paused' && !facts.newPlan); // nothing else waits for a word
      if (only) asks.push(askFor('accept', since, `Every part is built, tested and merged. ${linesOf(run.yours)}`));
    } else if (!hold && asks.length === 0) {
      const [first] = decision.waiting;
      const who = live.find((p) => p.task.id === first?.runTaskId);
      asks.push(askFor('stuck', since, `Nothing can go on: ${first && who ? `${who.name} waits. ${first.says}` : notLanded(open)}`));
    }
  }
  if (run.state !== 'stopped' && run.state !== 'finished') decision.asks = asks;
  return decision;
}

/** The lines that a person took on, three at most by name. */
function linesOf(yours: RunFacts['run']['yours']): string {
  if (yours.length === 0) return 'Accept it, or say what is missing.';
  const more = yours.length > 3 ? ` and ${yours.length - 3} more` : '';
  return `These lines are yours to check: ${yours.slice(0, 3).map((y) => quote(y.says)).join(', ')}${more}.`;
}

function note(to: RunDecision, on: RunOnTry, step: RunTryStep): void {
  switch (step.do) {
    case 'settle': to.settle.push({ ...on, outcome: step.outcome, said: step.said, close: step.close }); break;
    case 'end': to.end.push({ ...on, ending: step.ending, says: step.says }); break;
    case 'tell': to.tell.push({ ...on, about: step.about, since: step.since, words: step.words }); break;
    case 'bring_back': to.bringBack.push({ ...on, says: step.says }); break;
    case 'wait': break;
  }
}
