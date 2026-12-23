/**
 * WHAT A RUN DOES NEXT, and why. In go the facts (`read_run`, 482) and the moment, out comes what to settle, end, tell,
 * bring back, ask and start. No AI, no database and no clock of its own: the same facts give the same answer. So the
 * controller acts on it, a run that only watches writes it down, and the screen shows it.
 *
 * NO LIMIT IS HELD HERE. `claim_run_try` looks again, under a lock, at all that lets an agent start.
 *
 * WHAT ENDS NOW COUNTS FROM THE NEXT TICK ON. A try that is settled here keeps its place and its task until the facts say
 * that it is over, and it is settled only once its process is gone. Only a session that somebody started by hand, in a run
 * that watches, counts as over as soon as its work is: there nobody ends or settles it.
 *
 * NOTHING IS TYPED INTO A TERMINAL THAT MAY BE ASKING. A silent one may show a question for permission, and the text could
 * answer it. That it writes is no proof of work either: whoever opens a terminal makes it draw itself anew. So "it writes"
 * is a minute without a pause.
 *
 * A TEST IS WORTH AS MUCH AS THE COMMIT IT WAS ABOUT. A test and a review judge the head of the pull request, and that
 * commit is written to their try. When another one follows, they judge once more, and until then nobody is asked to merge.
 *
 * NOBODY WAITS IN SILENCE. Whatever stands still is in `waiting` with its reason, and when nothing at all can go on, a
 * person is asked. `run-walk.test.ts` lets made-up runs go wrong in every way and brings each of them to its end.
 */
import { CRAFT_APPROVALS } from '../craft-product.js';
import { plainExcerpt } from '../excerpt.js';
import { filesMeet } from './plan.js';
import type {
  RunAsk, RunAskAbout, RunDecision, RunEnding, RunFacts, RunLimits, RunMoment, RunOnTry, RunPullFacts, RunStart, RunTaskFacts, RunTryFacts, RunTryOutcome, RunTryStep,
} from './types.js';

/** Minutes. All of them are guesses, kept in one place. */
export const RUN_TIMES = {
  noSession: 2, writes: 1, closing: 1, stopGrace: 10, stopQuiet: 1, timeWarning: 15, quiet: 20, doneButOpen: 10,
  /** After the work on a build has ended: tm8 reads GitHub about once a minute. */
  newHead: 5,
  /** After an agent that was not started, and after two in a row on the same task. After three a person is asked. */
  startAgain: [1, 5],
} as const;

const MINUTE = 60_000;
const ms = (at: string): number => Date.parse(at);
const minutesSince = (at: string, now: Date): number => (now.getTime() - ms(at)) / MINUTE;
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
/** Two different ones at most. */
const two = (reasons: readonly string[]): string | null => [...new Set(reasons)].slice(0, 2).join(' ') || null;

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
  const wrote = task.said ? `It said: ${quote(task.said, 200)}` : 'It did not say why.';
  const hours = Math.max(oneTry.hours, run.limits.hours);
  const off = task.dropped ? NOT_IN_PLAN : task.status === 'cancelled' ? 'Its task was cancelled.' : null;
  /** What the run ended it for, for good. After a Stop it comes back. */
  const endedFor = oneTry.ending === 'stop' ? null : oneTry.ending;
  /** `closeFor`: with its work open, somebody could bring the old agent back beside the new one. So that is closed first. */
  const settle = (outcome: RunTryOutcome, said: string, closeFor: RunEnding | null = null): RunTryStep =>
    ({ do: 'settle', outcome, said, close: s.outcome === 'open' ? closeFor : null });
  /** What its task says of its work, or null: that goes on. */
  const settleByTask = (closeFor: RunEnding | null = null): RunTryStep | null => {
    switch (task.status) {
      case 'done': return settle('done', TASK_DONE, closeFor);
      case 'in_review': return settle('handed_over', 'It handed its task over to be looked at.', closeFor);
      case 'blocked': return settle('blocked', wrote, closeFor);
      default: return null;
    }
  };

  // 3. It was closed for `lost`, when tm8 went down before it was settled. Any other ending has its own word, and so has a
  // person who stopped it while it booted.
  if (ended && !s.began && (endedFor === 'lost' || (endedFor === null && s.outcome === 'open'))) return settle('not_started', how, 'lost');
  if (ended && s.outcome === 'completed') { // 4 to 8
    return settleByTask() ?? (off ? settle('replaced', off) : settle('gave_back', `It ended its work without finishing the task. ${wrote}`));
  }
  if (ended && endedFor) { // 9
    switch (endedFor) {
      case 'time': return settle('timed_out', `It took more than ${count(hours, 'hour', 'hours')}.`, endedFor);
      case 'plan': return settle('replaced', off ?? NOT_IN_PLAN, endedFor);
      case 'done': return settleByTask(endedFor) ?? settle('replaced', off ?? 'Its task was opened again.', endedFor);
      case 'lost': return settle('lost', reason(s.comeBackSays ?? s.endedReason), endedFor);
      case 'login': return settle('no_login', how, endedFor);
    }
  }
  if (ended && s.outcome === 'stopped') return settle('ended_by_hand', s.endedReason ? how : 'Somebody stopped it.'); // 10
  if (ended) { // 11 to 18
    if (task.status === 'done') return settle('done', TASK_DONE, 'done');
    if (off) return settle('replaced', off, 'plan');
    if (s.comeBack === 'waiting' || s.comeBack === 'coming') return wait(s.comeBackSays ?? 'Its process ended, and it comes back by itself.');
    if (s.endedKind === 'credential_revoked') return settle('no_login', how, 'login');
    const byTask = settleByTask('done'); // also 15: a person has to act first, so it is not brought back
    if (byTask) return byTask;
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
    case 'done': return end(endedFor, 'Its work is over.');
    case 'lost': return end(endedFor, 'It was given up, and another agent goes on with its task.');
    case 'login': return end(endedFor, 'The login it worked with is gone.');
    case null: break;
  }
  // Also 20. Its work is over, and its process closes by itself, unless something that it started still runs.
  if (s.outcome !== 'open') {
    if (s.outcomeAt !== null && since(s.outcomeAt) < RUN_TIMES.closing) return wait('Its work is over, and it closes.');
    return s.outcome === 'completed' ? end('done', 'Its work is over.') : end('stop', 'Somebody stopped it.');
  }
  if (off) return end('plan', off); // 21
  const writes = s.writesSince !== null && since(s.writesSince) >= RUN_TIMES.writes;
  const silent = s.quietSince !== null && since(s.quietSince) >= RUN_TIMES.stopQuiet;
  if (run.state === 'stopped') { // 22
    if (s.resumedAt !== null && ms(s.resumedAt) >= ms(run.stateAt)) return wait('A person resumed it after the run was stopped.');
    if (silent || since(run.stateAt) >= RUN_TIMES.stopGrace) return end('stop', 'The run was stopped.');
    return writes ? { do: 'tell', about: 'stop', since: run.stateAt, words: STOP_WORDS } : wait('The run was stopped. It ends when it is silent.');
  }
  /** Its clock runs from here: it began, got an answer, came back, or a person resumed it. */
  const from = latest(oneTry.startedAt, s.answeredAt, s.backAt, s.resumedAt);
  /** For how long it could have closed, or moved its task on. */
  const had = since(latest(from, task.statusAt));
  if (task.status === 'done' || (task.status === 'in_review' && s.askedAt === null)) { // 23
    return had > RUN_TIMES.doneButOpen ? end('done', 'Its work is over.') : wait('Its work is over. It may still close by itself.');
  }
  // Also 23. A person has to act first, so it only holds a place. It has said why, or it had its time to.
  if (task.status === 'blocked' && s.askedAt === null) {
    return (task.said !== null && silent && had >= RUN_TIMES.stopQuiet) || had > RUN_TIMES.doneButOpen ? end('done', 'Its task is blocked until a person acts.')
      : wait('Its task is blocked. It may still write why.');
  }
  if (s.askedAt !== null && !writes) return wait('It asked a person. Its time does not run until there is an answer.'); // 24

  const over = ms(from) + hours * 60 * MINUTE;
  const left = (over - now.getTime()) / MINUTE;
  // A warning counts only for the end that it named. An answer or a longer limit moves the end, and then it is warned anew.
  const warned = oneTry.warnedAt !== null && ms(oneTry.warnedAt) >= over - RUN_TIMES.timeWarning * MINUTE ? since(oneTry.warnedAt) : null;
  // 25. At work it is warned first: it may have waited for a person until now, long after its hours were over.
  if (left <= 0 && (warned === null ? s.writesSince === null : warned >= RUN_TIMES.timeWarning)) return end('time', timeIsUp);
  if (left <= RUN_TIMES.timeWarning && warned === null && writes) return { do: 'tell', about: 'time', since: new Date(over).toISOString(), words: TIME_WORDS }; // 26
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

const triesAllowed = (p: Part, limits: RunLimits): number => limits.tries + p.task.extraTries;
const triesUsed = (p: Part): number => p.tries.filter((t) => USED.has(t.outcome)).length;
const triesDone = (p: Part): number => p.tries.filter((t) => t.outcome === 'done').length;
/** Since its last try. It is good for one more, whatever the limit says. */
const saidAgain = ({ task, last }: Part): boolean => task.again !== null && last !== null && last.endedAt !== null && ms(task.again.at) > ms(last.endedAt);
const mayTry = (p: Part, limits: RunLimits): boolean =>
  p.last === null || saidAgain(p) || (GOES_ON.has(p.last.outcome) && triesUsed(p) < triesAllowed(p, limits));
/** How many agents in a row were not started on it, since somebody pressed Start, Resume or Try again. */
function failedStarts({ task, tries }: Part, pressed: string): number {
  const from = ms(latest(pressed, task.again?.at ?? null));
  let n = 0;
  for (let t = tries.at(-1); t?.outcome === 'not_started' && ms(t.endedAt!) > from; t = tries.at(-1 - n)) n += 1;
  return n;
}

type Pull = RunPullFacts;
const isOpen = (x: Pull): boolean => x.state === 'open' || x.state === 'draft';
const newest = (pulls: readonly Pull[]): Pull | null => [...pulls].sort((a, b) => b.number - a.number)[0] ?? null;
const finished = (t: RunTryFacts): boolean => t.outcome === 'done' || t.outcome === 'handed_over';
/** Its last try in which an agent finished the work. */
const finishedTry = (p: Part): RunTryFacts | null => [...p.tries].reverse().find(finished) ?? null;
/** What was merged with its work in it. When a task was sent back, a merge from before that try has nothing of it. */
function mergedPulls(p: Part): Pull[] {
  const work = finishedTry(p);
  return p.task.pulls.filter((x) => x.state === 'merged' && (x.stateAt === null || work === null || ms(x.stateAt) > ms(work.startedAt)));
}
/** The pull request that its work is in: the newest open one, or else the newest that was merged. */
const pullOf = (p: Part): Pull | null => newest(p.task.pulls.filter(isOpen)) ?? newest(mergedPulls(p));
const sameCommit = (a: string | null, b: string | null): boolean => a?.toLowerCase() === b?.toLowerCase();

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Worked out once for each task. */
function once<T>(work: (p: Part) => T): (p: Part) => T {
  const known = new Map<Part, T>();
  return (p) => {
    if (!known.has(p)) known.set(p, work(p));
    return known.get(p)!;
  };
}

/** How the tasks stand to each other. */
function standing(parts: readonly Part[], now: Date) {
  const live = parts.filter((p) => !p.task.dropped);
  /** A key can have a row that was dropped and one that the plan has now. */
  const byKey = new Map([...parts.filter((p) => p.task.dropped), ...live].map((p) => [p.task.plan.key, p]));
  const buildOf = (p: Part): Part | undefined => (p.task.plan.of === null ? undefined : byKey.get(p.task.plan.of));
  const judgesOf = once((p) => live.filter((q) => q.task.plan.of === p.task.plan.key));

  /** A test or a review that an agent did, and its build has another commit since. What a person judged, or did by hand, has none. */
  const outdated = (p: Part): boolean => {
    const { task, last } = p;
    const build = buildOf(p);
    const head = build ? pullOf(build)?.head ?? null : null;
    if (task.status !== 'done' || last === null || last.id === null || head === null) return false;
    return (last.outcome === null || finished(last)) && !sameCommit(last.commit, head); // null: its session has still to close
  };
  const notDone = (p: Part): string | null => {
    const { task, name } = p;
    if (task.dropped) return `${name} is no longer in the plan.`;
    if (task.status === 'cancelled') return `${name} was cancelled. Take it out of the plan to go on without it.`;
    if (task.status !== 'done') return `${name} is not done yet.`;
    return outdated(p) ? `${name} is about an earlier commit.` : null;
  };
  /** LANDED: done, with its tests and reviews, and what it changed is merged. This is what is missing. */
  const notLanded = (p: Part): string[] => {
    const own = notDone(p);
    if (own) return [own];
    const judges = judgesOf(p).map(notDone).filter((r) => r !== null);
    if (judges.length > 0) return judges;
    return p.task.plan.files.length === 0 || (mergedPulls(p).length > 0 && !p.task.pulls.some(isOpen)) ? [] : [`${p.name} is not merged yet.`];
  };
  const landed = once((p) => notLanded(p).length === 0);

  /**
   * The keys of all that comes before it, the nearest first. What it needs has to land, and so the tests and reviews of that
   * come before it too, with what they wait for. The build that a test or a review judges only has to be done.
   */
  const before = once((p): ReadonlySet<string> => {
    const { key: own, of } = p.task.plan;
    const keys = new Set([own]);
    for (const key of keys) { // it also visits what is added on the way
      const q = byKey.get(key);
      if (q === undefined) continue;
      if (q.task.plan.of !== null) keys.add(q.task.plan.of);
      for (const need of q.task.plan.needs) keys.add(need);
      if (key !== own && key !== of) for (const judge of judgesOf(q)) keys.add(judge.task.plan.key);
    }
    keys.delete(own);
    return keys;
  });
  /** tm8 has not read its pull request since the work on it ended, so the last commit may be missing. That passes by itself. */
  const unread = (p: Part): boolean => {
    const pull = pullOf(p);
    const worked = finishedTry(p)?.endedAt ?? p.task.statusAt;
    return pull !== null && (pull.readAt === null || ms(pull.readAt) < ms(worked)) && minutesSince(worked, now) < RUN_TIMES.newHead;
  };
  /** Why the build of a test or a review is not ready to be judged: that begins at its last commit. */
  const notFinal = (build: Part): string[] => {
    const own = notDone(build);
    if (own) return [own];
    if (build.open) return [`The agent on ${build.name} has not ended yet.`];
    if (build.task.others > 0) return [`Somebody is at work on ${build.name}.`];
    if (build.task.plan.files.length > 0 && pullOf(build) === null) return [`${build.name} has no pull request yet.`];
    return unread(build) ? [`tm8 has not read the newest commit of ${build.name} yet.`] : [];
  };
  /** What it still waits for, or null. */
  const inTheWay = (p: Part): string | null => two([...before(p)].flatMap((key) => {
    const q = byKey.get(key);
    if (q === undefined) return [`${quote(key)} is not in the plan.`];
    if (key === p.task.plan.of) return notFinal(q);
    const build = buildOf(q);
    return build && notDone(build) ? [] : notLanded(q); // before its build is done, a test has nothing to say
  }));

  const atWork = (p: Part): boolean => p.open !== null || p.task.others > 0 || p.task.takenAt !== null;
  const begun = (p: Part): boolean => p.last !== null || !['open', 'pulled'].includes(p.task.status);
  /** Those who have its files: they change the same ones, have begun and have not landed. Of dropped and cancelled ones only who still works. */
  const holders = once((p) => parts.filter((q) => q !== p && filesMeet(p.task.plan.files, q.task.plan.files)
    && (q.open !== null || (!landed(q) && (q.task.others > 0 || (!q.task.dropped && q.task.status !== 'cancelled' && begun(q)))))));
  /** All that has to happen elsewhere before it has landed: what comes before it and before its tests and reviews, and whoever has its files. */
  const waitsFor = once((p): ReadonlySet<Part> => {
    const found = new Set<Part>();
    const open = [p];
    for (const q of open) { // it also visits what is added on the way
      const keys = [q, ...judgesOf(q)].flatMap((x) => [...before(x)]);
      const next = [...keys.map((key) => byKey.get(key)), ...(q.task.status === 'done' ? [] : holders(q))];
      for (const x of next) {
        if (x === undefined || found.has(x) || landed(x)) continue;
        found.add(x);
        open.push(x);
      }
    }
    return found;
  });
  /**
   * The task that has its files and goes before it. `earlier`: those before it in line that wait for nothing but files. When
   * tasks wait for each other in a ring, the first of those opens it, or they would stand still for good.
   */
  const filesTakenBy = (p: Part, earlier: readonly Part[]): Part | undefined => holders(p).find((q) =>
    atWork(q) || !waitsFor(q).has(p) || earlier.some((x) => waitsFor(q).has(x) && waitsFor(x).has(p)));

  return { live, byKey, buildOf, judgesOf, outdated, notDone, notLanded, landed, before, unread, inTheWay, filesTakenBy };
}

/* ------------------------------------------------------------- questions */

const ACTION: Readonly<Record<RunAskAbout, RunAsk['action']>> = {
  tries: 'decide', time: 'decide', by_hand: 'decide', plan: 'decide', stuck: 'decide', look: 'review', merge: 'approve', accept: 'approve',
  blocked: 'unblock', yours: 'unblock', quiet: 'unblock', no_pull: 'unblock', draft: 'unblock', starts: 'unblock',
  room: 'unblock', login: 'unblock', person: 'unblock',
};
/** Loud is what the whole run waits for, and a merge, as in 474. */
const LOUD: ReadonlySet<RunAskAbout> = new Set<RunAskAbout>(['merge', 'room', 'login', 'person', 'plan', 'stuck']);
const askFor = (about: RunAskAbout, since: string, says: string, on: Partial<Pick<RunAsk, 'runTaskId' | 'pullId' | 'commit' | 'memberId'>> = {}): RunAsk =>
  ({ about, runTaskId: null, pullId: null, commit: null, says, level: LOUD.has(about) ? 'high' : 'normal', action: ACTION[about], since, memberId: null, ...on });

/** What a person has to do about one task, or null. One question for each: what the task itself says comes first. */
function askOn(p: Part, build: Part | undefined, run: RunFacts['run'], now: Date): RunAsk | null {
  const { task, name, last, open } = p;
  const ask = (about: RunAskAbout, since: string, says: string): RunAsk => askFor(about, since, says, { runTaskId: task.id });
  if (task.status === 'cancelled') return null;
  if (open) {
    // On a blocked task it is ended first: only then can a person say "try again".
    const s = open.facts.session;
    if (open.step.do !== 'wait' || task.status === 'done' || s?.process !== 'alive' || s.askedAt !== null || s.quietSince === null) return null;
    const quiet = latest(s.quietSince, s.answeredAt);
    if (minutesSince(quiet, now) < RUN_TIMES.quiet) return null;
    return ask('quiet', quiet, `The agent on ${name} has been silent for ${RUN_TIMES.quiet} minutes. It may wait at a question in its terminal.`);
  }
  if (task.status === 'blocked') {
    const why = task.said ? `. It said: ${quote(task.said, 200)}` : ', and nobody wrote why.';
    return ask('blocked', task.statusAt, `${name} cannot go on${why}${build ? ` Send ${build.name} back, or try this again.` : ''}`);
  }
  if (task.status === 'in_review') return ask('look', task.statusAt, `${name} is ready for you to look at.`);
  if (task.status === 'done') {
    if (task.plan.files.length === 0 || task.others > 0 || pullOf(p) !== null) return null;
    if (task.pulls.some((x) => x.state === 'merged')) {
      return ask('no_pull', task.statusAt, `${name} was done again and has no pull request since, so its new code is only in its own branch. Raise one and link it, or try it again.`);
    }
    return ask('no_pull', task.statusAt, task.pulls.length === 0
      ? `${name} is done and has no pull request, so its code is only in its own branch. Raise one and link it, or try it again.`
      : `${name} is done and its pull request was closed without a merge, so its code is only in its own branch. Open it again, or try this again.`);
  }
  // From here on it is about the last agent. A person's own part has none, and one that a person took on is theirs now.
  if (task.ownerKind === 'member' || task.takenAt !== null || last === null || last.endedAt === null) return null;
  const failed = failedStarts(p, run.stateAt);
  if (failed > RUN_TIMES.startAgain.length) {
    return ask('starts', last.endedAt, `No agent gets started on ${name}, ${failed} times in a row. The last one: ${reason(last.said)} When that is repaired, try it again.`);
  }
  if (mayTry(p, run.limits)) return null;
  switch (last.outcome) {
    case 'timed_out': return ask('time', last.endedAt, `${name} took more than ${count(last.hours, 'hour', 'hours')}, so its agent was stopped. What it did is kept.`);
    case 'ended_by_hand': return ask('by_hand', last.endedAt, `Somebody stopped the agent on ${name}. Try it again, or finish it yourself.`);
    default: return GOES_ON.has(last.outcome)
      ? ask('tries', last.endedAt, `${name} did not get finished in ${count(triesUsed(p), 'try', 'tries')}. The last one: ${reason(last.said)}`) : null;
  }
}

/** To merge a build that is done, and whose tests and reviews have judged the commit it is at. */
function askToMerge(p: Part, judges: readonly Part[]): RunAsk | null {
  const { task, name } = p;
  const pull = pullOf(p);
  if (pull === null || !isOpen(pull)) return null;
  const since = latest(task.statusAt, ...judges.map((j) => j.task.statusAt));
  const report = `${name} is built, tested and reviewed, as its agents report.`;
  if (pull.state === 'draft') return askFor('draft', since, `${report} Mark its pull request ready, so that it can be merged.`, { runTaskId: task.id });
  const at = pull.head === null ? '? tm8 has not read which commit it is at.' : ` at commit ${pull.head.toLowerCase().slice(0, 7)}?`;
  return askFor('merge', since, `Merge #${pull.number}${at} ${report} Only a person can.`, { runTaskId: task.id, pullId: pull.id, commit: pull.head });
}

/* --------------------------------------------------------------- the run */

const NEW_PLAN = 'The build plan was approved again in other words. Resume the run to go on with it.';
const newPlanSince = ({ approvals, run }: RunFacts): string => approvals.find((a) => a.approval === 3)?.answeredAt ?? run.stateAt;

/** Why no new agent starts, whatever the tasks say. The first that fits. `ended`: the tries since the last press on Start or Resume. */
function holdOf(facts: RunFacts, ended: readonly RunTryFacts[]): RunDecision['hold'] {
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
  if (login === undefined) return null;
  return { by: 'login', since: login.endedAt!, says: `An agent lost its login, so no new one starts: ${reason(login.said)} Sign in again, then press Resume.` };
}

/** Where the work on a task lies: with its last agent, and in its open pull request. What was merged is on main: null. */
function workOf(p: Part): RunStart['from'] {
  const pull = newest(p.task.pulls.filter(isOpen));
  if (pull === null && p.last !== null && p.last === finishedTry(p) && mergedPulls(p).length > 0) return null;
  const sessionId = [...p.tries].reverse().find((t) => t.session !== null)?.session?.id ?? null;
  const commit = pull?.head ?? null;
  return sessionId === null && commit === null ? null : { sessionId, commit };
}

/** `again`: it was done, and another commit followed. */
function startOf(p: Part, build: Part | undefined, again: boolean): RunStart {
  const { task, last } = p;
  const commit = build ? pullOf(build)?.head ?? null : null;
  const from = commit !== null ? { sessionId: null, commit } : workOf(build ?? p);
  const start = { runTaskId: task.id, n: (last?.n ?? 0) + 1, commit, from };
  if (last && saidAgain(p)) return { ...start, why: 'A person said: try again.', because: task.again?.note ?? last.said };
  if (build && again) return { ...start, why: `${build.name} has a newer commit than the one that was judged.`, because: null };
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
        if (one.id === null) {
          const s = one.session;
          const isOver = step.do === 'end' && (step.ending === 'done' || s?.outcome !== 'open');
          const last = isOver && s ? judgeTry({ ...one, session: { ...s, process: 'ended' } }, task, run, now) : step;
          if (last.do === 'settle') return { ...one, outcome: last.outcome, said: last.said, endedAt: s?.endedAt ?? s?.outcomeAt ?? latest(one.startedAt, task.statusAt) };
        }
        open = { facts: one, step };
        return one;
      });
      return { task, name: quote(task.plan.title), tries, last: tries.at(-1) ?? null, open };
    });
  const { live, byKey, buildOf, judgesOf, outdated, notDone, notLanded, landed, before, unread, inTheWay, filesTakenBy } = standing(parts, now);

  const ended = parts.flatMap((p) => p.tries).filter((t) => t.endedAt !== null && ms(t.endedAt) > ms(run.stateAt))
    .sort((a, b) => ms(a.endedAt!) - ms(b.endedAt!) || compare(a.runTaskId, b.runTaskId) || a.n - b.n);
  const hold = decision.hold = holdOf(facts, ended);

  type Wait = Omit<RunDecision['waiting'][number], 'runTaskId'>;
  const wait = ({ task }: Part, why: Wait): void => { decision.waiting.push({ runTaskId: task.id, ...why }); };
  /** Why it is not its turn, whatever holds the run. `again`: it was done, and another commit followed. */
  const notItsTurn = (p: Part, again: boolean): Wait | null => {
    const { others, ownerKind, takenAt } = p.task;
    const work = inTheWay(p) ?? (others > 0 ? 'Somebody is at work on it.' : null);
    if (work !== null) return { for: 'work', says: work };
    if (ownerKind === 'team_member') {
      if (takenAt !== null) return { for: 'work', says: 'A person has taken it on, so no agent starts on it.' };
      if (!again && !mayTry(p, run.limits)) return { for: 'you', says: 'Its last agent is through with it. Press Try again, and a new one goes on.' };
    }
    const other = filesTakenBy(p, inLine);
    inLine.push(p);
    return other ? { for: 'files', says: `${other.name} changes the same files, so this comes after it.` } : null;
  };
  /** Those, up to now, that wait for nothing but files. */
  const inLine: Part[] = [];

  const asks: RunAsk[] = [];
  const ready: { readonly p: Part; readonly again: boolean }[] = [];
  let soon = false; // one of them starts after a pause
  for (const p of live) {
    const { task } = p;
    const build = buildOf(p);
    const again = outdated(p) && p.open === null;
    let ask = askOn(p, build, run, now);
    if (again && build && triesDone(p) >= triesAllowed(p, run.limits) && !saidAgain(p)) {
      ask = askFor('tries', p.last!.endedAt!, `${p.name} was done ${count(triesDone(p), 'time', 'times')}, and ${build.name} got another commit after each. `
        + 'See who still pushes to it, then try this again.', { runTaskId: task.id });
    }
    if (ask) asks.push(ask);
    if (task.plan.files.length > 0 && task.others === 0 && p.open === null && notDone(p) === null && judgesOf(p).every((j) => notDone(j) === null)) {
      const merge = askToMerge(p, judgesOf(p));
      if (merge) asks.push(merge);
    }
    if (p.open || task.status === 'cancelled' || (task.status === 'done' && !again)) continue;

    const why: Wait | null = ask ? { for: 'you', says: ask.says } : notItsTurn(p, again);
    const failed = failedStarts(p, run.stateAt);
    const pause = failed === 0 ? 0 : RUN_TIMES.startAgain[failed === 1 ? 0 : 1];
    if (why) wait(p, why);
    else if (task.ownerKind === 'member') {
      if (hold) { wait(p, { for: 'hold', says: hold.says }); continue; }
      const since = latest(run.stateAt, ...[...before(p)].map((key) => byKey.get(key)!.task.statusAt));
      const says = `${p.name} is yours in the plan, and everything before it is done.`;
      asks.push(askFor('yours', since, says, { runTaskId: task.id, memberId: task.plan.owner }));
      wait(p, { for: 'you', says });
    } else if (!hold && failed > 0 && minutesSince(p.last!.endedAt!, now) < pause) {
      soon = true;
      wait(p, { for: 'machine', says: `The last agent did not get started. The next one starts ${count(pause, 'minute', 'minutes')} after it.` });
    } else ready.push({ p, again });
  }

  // The first of them starts. Those who still find a place then start in the next ticks, one in each, and wait for nothing.
  // A session that somebody left open on a part that has landed takes no place.
  const busy = parts.reduce((n, p) => n + (p.open ? 1 : 0) + (p.task.dropped || landed(p) ? 0 : p.task.others), 0);
  const room = at.room - facts.elsewhere;
  const places = Math.min(run.limits.agents, room) - busy;
  const nobody: Wait | null = hold ? { for: 'hold', says: hold.says } : noRoom ? { for: 'machine', says: noRoom.says } : null;
  const taken = run.limits.agents <= room ? `Every place of this run is taken (${run.limits.agents}).` : `Every place on this server is taken (${at.room}).`;
  ready.forEach(({ p, again }, i) => {
    if (nobody) wait(p, nobody);
    else if (i >= places) wait(p, { for: 'slot', says: taken });
    else if (i === 0) decision.start = startOf(p, buildOf(p), again);
  });

  // What the run as a whole waits for.
  if (hold?.by === 'person' || hold?.by === 'plan' || hold?.by === 'login') asks.push(askFor(hold.by, hold.since, hold.says));
  if (hold?.by === 'paused' && facts.newPlan) asks.push(askFor('plan', newPlanSince(facts), NEW_PLAN));
  if (!hold && ready.length > 0 && noRoom?.lasting) asks.push(askFor('room', noRoom.since, `No new agent starts. ${reason(noRoom.says)}`));
  if (ready.length === 0 && !soon && busy === 0 && live.length > 0) {
    const since = latest(run.stateAt, ...live.map((p) => p.task.statusAt), ...ended.map((t) => t.endedAt));
    const open = live.find((p) => !landed(p));
    if (open === undefined) {
      const only = hold === null || (hold.by === 'paused' && !facts.newPlan); // nothing else waits for a word
      if (only) asks.push(askFor('accept', since, `Every part is built, tested and merged, as the agents report. ${linesOf(run.yours)}${leftOpen(live)}`));
    } else if (!hold && asks.length === 0 && !live.some((p) => p.task.takenAt !== null || unread(p))) { // one of these two goes on
      const [first] = decision.waiting;
      const who = live.find((p) => p.task.id === first?.runTaskId);
      asks.push(askFor('stuck', since, `Nothing can go on: ${first && who ? `${who.name} waits. ${first.says}` : two(notLanded(open))}`));
    }
  }
  if (run.state !== 'stopped' && run.state !== 'finished') decision.asks = asks;
  return decision;
}

/** The lines that a person took on, three at most by name. */
function linesOf(yours: RunFacts['run']['yours']): string {
  if (yours.length === 0) return 'Accept it, or say what is missing.';
  const more = yours.length > 3 ? ` and ${yours.length - 3} more` : '';
  return `These lines are yours to check: ${yours.slice(0, 3).map((y) => quote(y.says, 70)).join(', ')}${more}.`;
}

/** Sessions that somebody opened by hand and left open. */
function leftOpen(parts: readonly Part[]): string {
  const [first, ...more] = parts.filter((p) => p.task.others > 0);
  if (first === undefined) return '';
  const name = quote(first.task.plan.title, 60);
  return more.length === 0 ? ` A session that somebody opened on ${name} is still open.` : ` Sessions that somebody opened on ${name} and ${count(more.length, 'more task', 'more tasks')} are still open.`;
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
