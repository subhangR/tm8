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
 */
import { CRAFT_APPROVALS } from '../craft-product.js';
import { plainExcerpt } from '../excerpt.js';
import { filesMeet } from './plan.js';
import type {
  RunAsk, RunAskAbout, RunDecision, RunEnding, RunFacts, RunMoment, RunOnTry, RunStart, RunTaskFacts, RunTryFacts, RunTryOutcome, RunTryStep,
} from './types.js';

/** Minutes. All of them are guesses, kept in one place. */
export const RUN_TIMES = {
  noSession: 2, writes: 1, stopGrace: 10, stopQuiet: 1, timeWarning: 15, quiet: 20, doneButOpen: 10,
  /** After an agent that was not started, and after two in a row. After three the run is held. */
  startAgain: [1, 5],
} as const;

const ms = (at: string): number => Date.parse(at);
const minutesSince = (at: string, now: Date): number => (now.getTime() - ms(at)) / 60_000;
const latest = (first: string, ...more: (string | null)[]): string => more.reduce<string>((last, at) => (at !== null && ms(at) > ms(last) ? at : last), first);

/* ------------------------------------------------------------------ words */

/** What a person or an agent wrote: one line, cut, and with no quotation marks of its own, so it cannot pass for tm8's words. */
const quote = (text: string, max = 100): string => `“${plainExcerpt(text, max).replace(/[“”„‟]/g, '"')}”`;
const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
/** Why something ended, as tm8 wrote it down. A request takes 500 characters. */
const reason = (text: string | null): string => (text ? plainExcerpt(text, 240) : 'tm8 did not record why it ended.');

const STOP_WORDS = 'The run you work for was stopped. Commit and push what you have now, and write on your task what is left to do. '
  + 'Your session ends when you fall silent, at the latest 10 minutes after the stop. It can go on from there later.';
const TIME_WORDS = 'Your time for this task is over in 15 minutes, and then your session ends. Commit and push what you have, and write on your task what is left to do.';

/* ---------------------------------------------------------------- one try */

const SETTLED_AS: Readonly<Record<Exclude<RunEnding, 'stop'>, RunTryOutcome>> = { time: 'timed_out', plan: 'replaced', done: 'done', lost: 'lost', login: 'no_login' };

/** What to do about one open try. The first line that fits decides; the numbers are those of the design. */
export function judgeTry(oneTry: RunTryFacts, task: RunTaskFacts, run: RunFacts['run'], now: Date): RunTryStep {
  const since = (at: string): number => minutesSince(at, now);
  const wait = (says: string): RunTryStep => ({ do: 'wait', says });
  const s = oneTry.session;
  if (s === null) { // 1, 2
    return since(oneTry.startedAt) < RUN_TIMES.noSession ? wait('Its agent is being started.')
      : { do: 'settle', outcome: 'not_started', said: 'tm8 stopped before the agent was there.', close: null };
  }

  const hours = Math.max(oneTry.hours, run.limits.hours);
  const off = task.dropped ? 'The plan no longer has its task.' : task.status === 'cancelled' ? 'Its task was cancelled.' : null;
  const ended = s.process === 'ended';
  const how = reason(s.endedReason);
  const wrote = task.said ? `It said: ${quote(task.said, 200)}` : 'It did not say why.';
  /** What the run ended it for, for good. After a Stop it comes back. */
  const endedFor = oneTry.ending === 'stop' ? null : oneTry.ending;
  // With its work open, somebody could bring the old agent back beside the new one. So that is closed first.
  const settle = (outcome: RunTryOutcome, said: string, ending: RunEnding): RunTryStep => ({ do: 'settle', outcome, said, close: s.outcome === 'open' ? ending : null });
  const end = (ending: RunEnding): RunTryStep => ({
    do: 'end', ending,
    says: {
      time: hours === 1 ? 'Its hour for this task was over.' : `Its ${hours} hours for this task were over.`,
      plan: off ?? 'The plan no longer has its task.', done: 'Its task is done.', stop: 'The run was stopped.',
      lost: 'It was given up, and another agent goes on with its task.', login: 'The login it worked with is gone.',
    }[ending],
  });

  // 3. `lost` is what the line below closes it for. Any other end has its own word, and so has a person who stopped it.
  if (ended && !s.began && (endedFor === 'lost' || (endedFor === null && s.outcome === 'open'))) return settle('not_started', how, 'lost');
  if (s.outcome === 'completed') { // 4 to 8
    if (task.status === 'done') return settle('done', 'Its task is done.', 'done');
    if (task.status === 'in_review') return settle('handed_over', 'It handed its task over to be looked at.', 'done');
    if (task.status === 'blocked') return settle('blocked', wrote, 'done');
    return off ? settle('replaced', off, 'plan') : settle('gave_back', `It ended its work without finishing the task. ${wrote}`, 'lost');
  }
  if (ended && endedFor) { // 9
    const said = { time: `It took more than ${count(hours, 'hour', 'hours')}.`, plan: off ?? 'The plan no longer has its task.', done: 'Its task is done.', lost: reason(s.comeBackSays ?? s.endedReason), login: how };
    return settle(SETTLED_AS[endedFor], said[endedFor], endedFor);
  }
  if (s.outcome === 'stopped' && !endedFor) return settle('ended_by_hand', s.endedReason ? how : 'Somebody stopped it.', 'lost'); // 10
  if (ended) { // 11 to 18
    if (task.status === 'done') return settle('done', 'Its task is done.', 'done');
    if (off) return settle('replaced', off, 'plan');
    if (s.comeBack === 'waiting' || s.comeBack === 'coming') return wait(s.comeBackSays ?? 'Its process ended, and it comes back by itself.');
    if (s.endedKind === 'credential_revoked') return settle('no_login', how, 'login');
    if (s.comeBack === 'not_back') return settle('lost', reason(s.comeBackSays), 'lost');
    if (run.state === 'stopped') return wait('It comes back when the run is started again.');
    if (oneTry.ending === 'stop' || oneTry.broughtBack === 0) return { do: 'bring_back', says: how };
    return settle('lost', `Its process ended twice: ${how}`, 'lost');
  }
  if (s.process !== 'alive') return wait('tm8 does not know yet whether its process runs.'); // 19

  if (endedFor) return end(endedFor); // 20
  if (off) return end('plan'); // 21
  const writes = s.writesSince !== null && since(s.writesSince) >= RUN_TIMES.writes;
  if (run.state === 'stopped') { // 22
    if (oneTry.endingAt !== null && ms(oneTry.endingAt) >= ms(run.stateAt)) return wait('Somebody resumed it after the run was stopped.');
    if (since(run.stateAt) >= RUN_TIMES.stopGrace || (s.quietSince !== null && since(s.quietSince) >= RUN_TIMES.stopQuiet)) return end('stop');
    return writes ? { do: 'tell', about: 'stop', since: run.stateAt, words: STOP_WORDS } : wait('The run was stopped. It ends when it is silent.');
  }
  if (task.status === 'done') return since(task.statusAt) > RUN_TIMES.doneButOpen ? end('done') : wait('Its task is done. It may still close by itself.'); // 23
  if (s.askedAt !== null && !writes) return wait('It asked a person. Its time does not run until there is an answer.'); // 24

  const clock = latest(oneTry.startedAt, s.answeredAt, s.backAt);
  const left = hours * 60 - since(clock);
  const warned = oneTry.warnedAt !== null && ms(oneTry.warnedAt) > ms(clock) ? since(oneTry.warnedAt) : null;
  // 25. At work it is warned first: it may have waited for a person until now, long after its hours were over.
  if (left <= 0 && (warned === null ? s.writesSince === null : warned >= RUN_TIMES.timeWarning)) return end('time');
  if (left <= RUN_TIMES.timeWarning && warned === null && writes) return { do: 'tell', about: 'time', since: clock, words: TIME_WORDS }; // 26
  return wait('It is at work.'); // 27
}

/* ---------------------------------------------------------------- the run */

/** Tries in which an agent worked and did not finish. Only these are counted. */
const USED: ReadonlySet<RunTryOutcome | null> = new Set<RunTryOutcome>(['gave_back', 'lost']);
/** After these another agent starts by itself. After any other a person says "try again". */
const GOES_ON: ReadonlySet<RunTryOutcome | null> = new Set<RunTryOutcome>(['gave_back', 'lost', 'not_started', 'no_login', 'replaced']);

const ACTION: Readonly<Record<RunAskAbout, RunAsk['action']>> = {
  tries: 'decide', time: 'decide', by_hand: 'decide', plan: 'decide', stuck: 'decide', look: 'review', merge: 'approve', accept: 'approve',
  blocked: 'unblock', yours: 'unblock', quiet: 'unblock', no_pull: 'unblock', draft: 'unblock', room: 'unblock', login: 'unblock', starts: 'unblock', person: 'unblock',
};
/** Loud is what the whole run waits for, and a merge, as in 474. */
const LOUD: ReadonlySet<RunAskAbout> = new Set<RunAskAbout>(['merge', 'room', 'login', 'starts', 'person', 'plan', 'stuck']);
const askFor = (about: RunAskAbout, since: string, says: string, on: Partial<Pick<RunAsk, 'runTaskId' | 'pullId' | 'memberId'>> = {}): RunAsk =>
  ({ about, runTaskId: null, pullId: null, says, level: LOUD.has(about) ? 'high' : 'normal', action: ACTION[about], since, memberId: null, ...on });

/** A task of the run and what became of it. */
interface Part {
  readonly task: RunTaskFacts;
  readonly name: string;
  readonly tries: readonly RunTryFacts[];
  readonly last: RunTryFacts | null;
  /** The try that an agent is on. */
  readonly open: { readonly facts: RunTryFacts; readonly step: RunTryStep } | null;
}
type Wait = Omit<RunDecision['waiting'][number], 'runTaskId'>;

const isOpenPull = (p: RunTaskFacts['pulls'][number]): boolean => p.state === 'open' || p.state === 'draft';
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function decideRun(facts: RunFacts, at: RunMoment): RunDecision {
  const { run } = facts;
  const { now } = at;
  const decision: RunDecision = { hold: null, settle: [], end: [], tell: [], bringBack: [], asks: [], start: null, waiting: [] };

  // In one order, whatever order the facts are in: the longest chain first, and that is who starts first.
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
  const live = parts.filter((p) => !p.task.dropped);
  /** A key can have a row that was dropped and one that the plan has now. */
  const byKey = new Map([...parts.filter((p) => p.task.dropped), ...live].map((p) => [p.task.plan.key, p]));
  const judgesOf = (p: Part): Part[] => live.filter((q) => q.task.plan.of === p.task.plan.key);

  /** Why it has not landed: done, with its tests and reviews, and what it changed is merged. Null: it has. */
  const missing = ({ task, name }: Part): string | null => {
    if (task.dropped) return `${name} is no longer in the plan.`;
    if (task.status === 'cancelled') return `${name} was cancelled. Take it out of the plan to go on without it.`;
    if (task.status !== 'done') return `${name} is not done yet.`;
    return null;
  };
  const notLanded = (p: Part): string | null => missing(p)
    ?? (judgesOf(p).map(missing).filter(Boolean).slice(0, 2).join(' ')
    || (p.task.plan.files.length > 0 && (p.task.pulls.some(isOpenPull) || !p.task.pulls.some((x) => x.state === 'merged')) ? `${p.name} is not merged yet.` : null));

  /** The keys of all that comes before it, the nearest first. */
  const before = (p: Part): string[] => {
    const keys = new Set([p.task.plan.key]);
    for (const key of keys) { // also visits what is added meanwhile
      const { of, needs } = byKey.get(key)?.task.plan ?? { of: null, needs: [] };
      for (const next of of === null ? needs : [of, ...needs]) keys.add(next);
    }
    return [...keys].slice(1);
  };
  /** What it still waits for, or null. A test or a review begins at the commit of its build, so that one only has to be final. */
  const inTheWay = (p: Part): string | null => before(p).map((key) => {
    const q = byKey.get(key);
    if (q === undefined) return `${quote(key)} is not in the plan.`;
    if (key !== p.task.plan.of) return notLanded(q);
    return missing(q) ?? (q.open ? `The agent on ${q.name} has not ended yet.` : null);
  }).filter(Boolean).slice(0, 2).join(' ') || null;

  /** Another task that has begun, has not landed and changes the same files. One that itself waits for this one lets it go first. */
  const sharesFiles = (p: Part): Part | undefined => parts.find((q) => q !== p && filesMeet(p.task.plan.files, q.task.plan.files) && (q.open !== null
    || (!q.task.dropped && q.task.status !== 'cancelled' && (q.task.others > 0
      || ((q.last !== null || !['open', 'pulled'].includes(q.task.status)) && notLanded(q) !== null && !before(q).includes(p.task.plan.key))))));

  const used = (p: Part): number => p.tries.filter((t) => USED.has(t.outcome)).length;
  const saidAgain = ({ task, last }: Part): boolean => task.again !== null && last !== null && last.endedAt !== null && ms(task.again.at) > ms(last.endedAt);
  const triesLeft = (p: Part): boolean => used(p) < run.limits.tries + p.task.extraTries;

  /** What a person has to do about one task. One question for each: what the task itself says comes first. */
  const askOn = (p: Part): RunAsk | null => {
    const { task, name, last, open } = p;
    const ask = (about: RunAskAbout, since: string, says: string): RunAsk => askFor(about, since, says, { runTaskId: task.id });
    if (task.status === 'cancelled') return null;
    if (task.status === 'blocked') {
      const build = task.plan.of === null ? undefined : byKey.get(task.plan.of);
      return ask('blocked', task.statusAt, `${name} cannot go on${task.said ? `. It said: ${quote(task.said, 200)}` : ', and nobody wrote why.'}${
        build ? ` Send ${build.name} back, or try this again.` : ''}`);
    }
    if (open) {
      const s = open.facts.session;
      return open.step.do === 'wait' && task.status !== 'done' && s?.process === 'alive' && s.askedAt === null && s.quietSince !== null
        && minutesSince(s.quietSince, now) >= RUN_TIMES.quiet
        ? ask('quiet', s.quietSince, `The agent on ${name} has been silent for ${RUN_TIMES.quiet} minutes. It may wait at a question in its terminal.`) : null;
    }
    if (task.status === 'in_review') return ask('look', task.statusAt, `${name} is ready for you to look at.`);
    if (task.status === 'done') {
      if (task.plan.files.length === 0 || task.pulls.some((x) => x.state !== 'closed')) return null;
      return ask('no_pull', task.statusAt, task.pulls.length === 0
        ? `${name} is done and has no pull request, so its code is only in its own branch. Raise one and link it, or try it again.`
        : `${name} is done and its pull request was closed without a merge, so its code is only in its own branch. Open it again, or try this again.`);
    }
    if (last === null || last.endedAt === null || saidAgain(p)) return null;
    if (last.outcome === 'timed_out') return ask('time', last.endedAt, `${name} took more than ${count(last.hours, 'hour', 'hours')}, so its agent was stopped. What it did is kept.`);
    if (last.outcome === 'ended_by_hand') return ask('by_hand', last.endedAt, `Somebody stopped the agent on ${name}. Try it again, or finish it yourself.`);
    if (!GOES_ON.has(last.outcome) || triesLeft(p)) return null;
    return ask('tries', last.endedAt, `${name} did not get finished in ${count(used(p), 'try', 'tries')}. The last one: ${reason(last.said)}`);
  };

  /** Why it is not its turn, whoever does it. */
  const notYet = (p: Part): Wait | null => {
    const work = inTheWay(p) ?? (p.task.others > 0 ? 'Somebody is at work on it.' : null);
    if (work !== null) return { for: 'work', says: work };
    if (p.last !== null && !saidAgain(p) && !(GOES_ON.has(p.last.outcome) && triesLeft(p))) {
      return { for: 'you', says: 'Its last agent is through with it. Press Try again, and a new one goes on.' };
    }
    const other = sharesFiles(p);
    return other ? { for: 'files', says: `${other.name} changes the same files, so this comes after it.` } : null;
  };

  /** Those that ended since somebody last pressed Start or Resume, in the order they ended. */
  const ended = parts.flatMap((p) => p.tries).filter((t) => t.endedAt !== null && ms(t.endedAt) > ms(run.stateAt))
    .sort((a, b) => ms(a.endedAt!) - ms(b.endedAt!) || compare(a.runTaskId, b.runTaskId) || a.n - b.n);
  let failedStarts = 0;
  while (ended.at(-1 - failedStarts)?.outcome === 'not_started') failedStarts += 1;
  const hold = decision.hold = holdOf(facts, ended, failedStarts);

  const asks: RunAsk[] = [];
  const ready: Part[] = [];
  for (const p of live) {
    const { task } = p;
    const wait = (why: Wait): void => { decision.waiting.push({ runTaskId: task.id, ...why }); };
    const ask = askOn(p);
    if (ask) asks.push(ask);
    if (task.status === 'done' && judgesOf(p).every((j) => j.task.status === 'done') && task.plan.files.length > 0) {
      const since = latest(task.statusAt, ...judgesOf(p).map((j) => j.task.statusAt));
      for (const x of [...task.pulls].sort((a, b) => a.number - b.number)) {
        if (x.state === 'open') asks.push(askFor('merge', since, `Merge #${x.number}? ${p.name} is built, tested and reviewed. Only a person can.`, { runTaskId: task.id, pullId: x.id }));
      }
      if (task.pulls.some((x) => x.state === 'draft')) {
        asks.push(askFor('draft', since, `${p.name} is built, tested and reviewed. Mark its pull request ready, so that it can be merged.`, { runTaskId: task.id }));
      }
    }
    if (p.open || task.status === 'done' || task.status === 'cancelled') continue;
    const why = ask ? { for: 'you' as const, says: ask.says } : notYet(p);
    if (why) wait(why);
    else if (task.ownerKind === 'team_member') ready.push(p);
    else if (hold) wait({ for: 'hold', says: hold.says });
    else {
      const says = `${p.name} is yours in the plan, and everything before it is done.`;
      asks.push(askFor('yours', latest(run.stateAt, ...before(p).map((key) => byKey.get(key)!.task.statusAt)), says, { runTaskId: task.id, memberId: task.plan.owner }));
      wait({ for: 'you', says });
    }
  }

  // The first of them starts. Those who still find a place then start in the next ticks, one in each, and wait for nothing.
  const busy = parts.reduce((n, p) => n + (p.open ? 1 : 0) + p.task.others, 0);
  const places = Math.min(run.limits.agents, at.room - facts.elsewhere) - busy;
  const pause = failedStarts > 0 ? RUN_TIMES.startAgain[failedStarts === 1 ? 0 : 1] : 0;
  const all: Wait | null = hold ? { for: 'hold', says: hold.says }
    : at.noRoom ? { for: 'machine', says: at.noRoom.says }
      : pause > 0 && minutesSince(ended.at(-1)!.endedAt!, now) < pause ? { for: 'machine', says: `The last agent did not get started. The next one starts ${count(pause, 'minute', 'minutes')} after it.` }
        : null;
  ready.forEach((p, i) => {
    const why = all ?? (i < places ? null : { for: 'slot' as const, says: run.limits.agents <= at.room - facts.elsewhere
      ? `Every place of this run is taken (${run.limits.agents}).` : `Every place on this server is taken (${at.room}).` });
    if (why) decision.waiting.push({ runTaskId: p.task.id, ...why });
  });
  if (!all && places > 0 && ready[0]) decision.start = startOf(ready[0]);

  function startOf(p: Part): RunStart {
    const { plan } = p.task;
    const build = plan.of === null ? undefined : byKey.get(plan.of);
    const again = saidAgain(p);
    return {
      runTaskId: p.task.id, n: (p.last?.n ?? 0) + 1,
      why: again ? 'A person said: try again.' : p.last ? `It needs another try. ${reason(p.last.said)}`
        : build ? `${build.name} is done, so its ${plan.step === 'test' ? 'test' : 'review'} can start.`
          : `Nothing is missing before it.${plan.chain > 1 ? ` The longest chain that waits for it: ${count(plan.chain - 1, 'task', 'tasks')}.` : ''}`,
      because: (again ? p.task.again!.note : null) ?? p.last?.said ?? null,
      from: build ? workOf(build) : p.last ? workOf(p) : null,
    };
  }

  // What the run as a whole waits for.
  if (hold && (hold.by === 'person' || hold.by === 'plan' || hold.by === 'login' || hold.by === 'starts')) asks.push(askFor(hold.by, hold.since, hold.says));
  if (hold?.by === 'paused' && facts.newPlan) asks.push(askFor('plan', newPlanSince(facts), NEW_PLAN));
  if (!hold) {
    const newest = latest(run.stateAt, ...live.map((p) => p.task.statusAt), ...ended.map((t) => t.endedAt));
    const open = live.find((p) => notLanded(p) !== null);
    if (at.noRoom?.lasting && ready.length > 0) asks.push(askFor('room', at.noRoom.since, `No new agent starts. ${at.noRoom.says}`));
    if (open === undefined && busy === 0 && live.length > 0) {
      const lines = run.yours.map((y) => quote(y.says));
      asks.push(askFor('accept', newest, `Every part is built, tested and merged. ${lines.length === 0 ? 'Accept it, or say what is missing.'
        : `These lines are yours to check: ${lines.slice(0, 3).join(', ')}${lines.length > 3 ? ` and ${lines.length - 3} more` : ''}.`}`));
    }
    if (open && busy === 0 && ready.length === 0 && asks.length === 0) {
      const [first] = decision.waiting;
      const who = first && live.find((p) => p.task.id === first.runTaskId);
      asks.push(askFor('stuck', newest, `Nothing can go on: ${who ? `${who.name} waits. ${first.says}` : notLanded(open)}`));
    }
  }
  if (run.state !== 'stopped' && run.state !== 'finished') decision.asks = asks;
  return decision;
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

/** Where the work on a part lies: with its last agent, and in its open pull request. What was merged is on main: null. */
function workOf({ task, tries, last }: Part): RunStart['from'] {
  const [pull] = task.pulls.filter(isOpenPull).sort((a, b) => b.number - a.number);
  if (!pull && last?.outcome === 'done' && task.pulls.some((x) => x.state === 'merged')) return null;
  const sessionId = [...tries].reverse().find((t) => t.session !== null)?.session?.id ?? null;
  const commit = pull?.head ?? null;
  return sessionId === null && commit === null ? null : { sessionId, commit };
}

const NEW_PLAN = 'The build plan was approved again in other words. Resume the run to go on with it.';
const newPlanSince = ({ approvals, run }: RunFacts): string => approvals.find((a) => a.approval === 3)?.answeredAt ?? run.stateAt;

/** Why no new agent starts, whatever the tasks say. The first that fits. */
function holdOf(facts: RunFacts, ended: readonly RunTryFacts[], failedStarts: number): RunDecision['hold'] {
  const { run, approvals } = facts;
  if (run.state !== 'running') return { by: run.state, since: run.stateAt, says: `The run is ${run.state}.` };
  if (run.person === null) {
    return { by: 'person', since: run.stateAt, says: 'The person this run works for is no longer in this Space, so no new agent starts. Press Resume, and it works for you.' };
  }
  for (const { n, title } of CRAFT_APPROVALS) {
    const answer = approvals.find((a) => a.approval === n);
    if (answer?.state !== 'approved') return { by: 'approval', since: answer?.answeredAt ?? run.stateAt, says: `“${title}” does not stand any more. The run goes on when it is approved again.` };
  }
  if (facts.newPlan) return { by: 'plan', since: newPlanSince(facts), says: NEW_PLAN };
  const login = ended.find((t) => t.outcome === 'no_login');
  if (login) return { by: 'login', since: login.endedAt!, says: `An agent lost its login, so no new one starts: ${reason(login.said)} Sign in again, then press Resume.` };
  const last = ended.at(-1);
  if (last && failedStarts >= 3) {
    return { by: 'starts', since: last.endedAt!, says: `Three agents in a row did not get started. The last one: ${reason(last.said)} Press Resume to try again.` };
  }
  return null;
}
