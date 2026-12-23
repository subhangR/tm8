/** The rules of a run, each held against facts made for it. Whole runs are in `run-walk.test.ts`. */
import { describe, expect, it } from 'vitest';

import {
  RUN_TIMES, RunFactsSchema, decideRun, judgeTry, withLiveSessions,
  type RunAskAbout, type RunDecision, type RunFacts, type RunMoment, type RunPullFacts, type RunSessionFacts, type RunTaskFacts, type RunTryFacts,
  type RunTryOutcome, type RunTryStep,
} from '../src/index.js';
import { APPROVED, DONE, FINISHED, GONE, RUN, at, build, facts, landed, now, oneTry, over, pull, session, silent, task, type Made } from './fixtures/run-facts.js';

const decide = (f: RunFacts, minutes = 60, moment: Partial<RunMoment> = {}): RunDecision => decideRun(f, { now: now(minutes), room: 12, noRoom: null, ...moment });
const starts = (d: RunDecision): string | null => d.start && d.start.runTaskId;
const asked = (d: RunDecision): RunAskAbout[] => d.asks.map((a) => a.about);
const waitsFor = (d: RunDecision, runTaskId: string) => d.waiting.find((w) => w.runTaskId === runTaskId)?.for;

/* ------------------------------------------------------------ one try */

describe('judgeTry: the first line that fits decides', () => {
  interface Case {
    s?: Partial<RunSessionFacts> | null; one?: Partial<RunTryFacts>; task?: Partial<RunTaskFacts>; run?: Partial<RunFacts['run']>;
    /** Minutes after eight. */
    at?: number;
  }
  const judge = (c: Case): RunTryStep => judgeTry(
    oneTry('a', { session: c.s === null ? null : session(c.s), ...c.one }), task('a', {}, { status: 'working', ...c.task }), { ...RUN, ...c.run }, now(c.at ?? 60));
  const stopped = { state: 'stopped', stateAt: at(60) } as const;

  it.each<[string, Case, Partial<RunTryStep>]>([
    ['1 no session yet', { s: null, at: 1.9 }, { do: 'wait' }],
    ['2 no session after two minutes', { s: null, at: 2 }, { do: 'settle', outcome: 'not_started', said: 'tm8 stopped before the agent was there.', close: null }],

    ['3 it ended before it began', { s: { ...GONE, began: false, endedReason: 'The folder could not be made.' } },
      { do: 'settle', outcome: 'not_started', said: 'The folder could not be made.', close: 'lost' }],
    ['3 the same, and tm8 went down after it was closed', { s: { ...GONE, began: false, outcome: 'stopped' }, one: { ending: 'lost' } }, { do: 'settle', outcome: 'not_started', close: null }],
    ['3 not when a person stopped it while it booted', { s: { ...GONE, began: false, outcome: 'stopped' } }, { do: 'settle', outcome: 'ended_by_hand' }],
    ['3 nor when the run did, because the plan dropped its task', { s: { ...GONE, began: false, outcome: 'stopped' }, one: { ending: 'plan' } }, { do: 'settle', outcome: 'replaced' }],

    ['4 completed, task done', { s: FINISHED, task: { status: 'done' } }, { do: 'settle', outcome: 'done', close: null }],
    ['5 completed, task in review', { s: FINISHED, task: { status: 'in_review' } }, { do: 'settle', outcome: 'handed_over', close: null }],
    ['6 completed, task blocked', { s: FINISHED, task: { status: 'blocked', said: 'I need a key.' } }, { do: 'settle', outcome: 'blocked', said: 'It said: “I need a key.”' }],
    ['7 completed, task cancelled', { s: FINISHED, task: { status: 'cancelled' } }, { do: 'settle', outcome: 'replaced' }],
    ['7 completed, task dropped', { s: FINISHED, task: { dropped: true } }, { do: 'settle', outcome: 'replaced' }],
    ['8 completed, anything else', { s: FINISHED, task: { said: 'Too much for me.' } },
      { do: 'settle', outcome: 'gave_back', said: 'It ended its work without finishing the task. It said: “Too much for me.”' }],
    ['8 the same, whatever the run ended its process for', { s: FINISHED, one: { ending: 'done' } }, { do: 'settle', outcome: 'gave_back', close: null }],

    ['9 ended for its time', { s: { ...GONE }, one: { ending: 'time' } }, { do: 'settle', outcome: 'timed_out', said: 'It took more than 3 hours.', close: 'time' }],
    ['9 closed for its time', { s: { ...GONE, outcome: 'stopped' }, one: { ending: 'time' } }, { do: 'settle', outcome: 'timed_out', close: null }],
    ['9 ended for the plan', { s: { ...GONE }, one: { ending: 'plan' }, task: { dropped: true } }, { do: 'settle', outcome: 'replaced', close: 'plan' }],
    ['9 ended because its task is done', { s: { ...GONE }, one: { ending: 'done' }, task: { status: 'done' } }, { do: 'settle', outcome: 'done', close: 'done' }],
    ['9 ended because its task is blocked', { s: { ...GONE, outcome: 'stopped' }, one: { ending: 'done' }, task: { status: 'blocked', said: 'I need a key.' } },
      { do: 'settle', outcome: 'blocked', said: 'It said: “I need a key.”', close: null }],
    ['9 ended because it had handed its task over', { s: { ...GONE, outcome: 'stopped' }, one: { ending: 'done' }, task: { status: 'in_review' } }, { do: 'settle', outcome: 'handed_over', close: null }],
    ['9 the same, and somebody has opened its task again meanwhile', { s: { ...GONE, outcome: 'stopped' }, one: { ending: 'done' }, task: { status: 'open' } },
      { do: 'settle', outcome: 'replaced', said: 'Its task was opened again.' }],
    ['9 given up',{ s: { ...GONE, outcome: 'stopped' }, one: { ending: 'lost' } }, { do: 'settle', outcome: 'lost', close: null }],
    ['9 ended without a login', { s: { ...GONE, outcome: 'stopped' }, one: { ending: 'login' } }, { do: 'settle', outcome: 'no_login', close: null }],
    ['10 somebody stopped it', { s: { ...GONE, outcome: 'stopped', endedReason: 'Stopped by Olive.' } }, { do: 'settle', outcome: 'ended_by_hand', said: 'Stopped by Olive.', close: null }],
    ['10 also after the run had stopped', { s: { ...GONE, outcome: 'stopped' }, one: { ending: 'stop', endingAt: at(50) } }, { do: 'settle', outcome: 'ended_by_hand' }],

    ['11 its process ended, task done', { s: { ...GONE }, task: { status: 'done' } }, { do: 'settle', outcome: 'done', close: 'done' }],
    ['12 its process ended, task cancelled', { s: { ...GONE }, task: { status: 'cancelled' } }, { do: 'settle', outcome: 'replaced', close: 'plan' }],
    ['12 its process ended, task dropped', { s: { ...GONE }, task: { dropped: true } }, { do: 'settle', outcome: 'replaced', close: 'plan' }],
    ['13 it waits to come back', { s: { ...GONE, comeBack: 'waiting', comeBackSays: 'This server is busy.' } }, { do: 'wait', says: 'This server is busy.' }],
    ['13 it is coming back', { s: { ...GONE, comeBack: 'coming' } }, { do: 'wait' }],
    ['14 its login was taken away', { s: { ...GONE, endedKind: 'credential_revoked', endedReason: 'Its login was disconnected.' } },
      { do: 'settle', outcome: 'no_login', said: 'Its login was disconnected.', close: 'login' }],
    ['15 its task is blocked, so it is not brought back', { s: { ...GONE }, task: { status: 'blocked', said: 'I need a key.' } }, { do: 'settle', outcome: 'blocked', close: 'done' }],
    ['15 the same when it had handed its task over', { s: { ...GONE }, task: { status: 'in_review' } }, { do: 'settle', outcome: 'handed_over', close: 'done' }],
    ['15 it does not come back',{ s: { ...GONE, comeBack: 'not_back', comeBackSays: 'Its folder is gone.' } }, { do: 'settle', outcome: 'lost', said: 'Its folder is gone.', close: 'lost' }],
    ['16 its process ended in a stopped run', { s: { ...GONE }, one: { ending: 'stop', endingAt: at(61) }, run: stopped, at: 70 }, { do: 'wait' }],
    ['17 it ended for the first time', { s: { ...GONE } }, { do: 'bring_back', says: 'It crashed.' }],
    ['17 it was ended by a Stop, and the run was started again', { s: { ...GONE }, one: { ending: 'stop', endingAt: at(50), broughtBack: 1 } }, { do: 'bring_back' }],
    ['18 it ended for the second time', { s: { ...GONE }, one: { broughtBack: 1 } }, { do: 'settle', outcome: 'lost', said: 'Its process ended twice: It crashed.', close: 'lost' }],

    ['19 tm8 does not know yet whether it lives', { s: { process: 'unknown' } }, { do: 'wait' }],
    ['19 it boots', { s: { process: 'starting', began: false } }, { do: 'wait' }],
    ['20 it was to be ended, and lives', { one: { ending: 'time' } }, { do: 'end', ending: 'time' }],
    ['20 its work was closed, and its process lives: no second agent beside it', { s: { outcome: 'stopped' }, one: { ending: 'lost' } }, { do: 'end', ending: 'lost' }],
    ['20 it has just finished, and closes by itself', { s: { outcome: 'completed', outcomeAt: at(59.5) }, task: { status: 'done' } }, { do: 'wait' }],
    ['20 it has finished, and its process lives on', { s: { outcome: 'completed', outcomeAt: at(59) }, task: { status: 'done' } }, { do: 'end', ending: 'done' }],
    ['20 it gave its task back, and its process lives on', { s: { outcome: 'completed', outcomeAt: at(59) } }, { do: 'end', ending: 'done' }],
    ['20 somebody stopped it, and its process lives on', { s: { outcome: 'stopped', outcomeAt: at(59) } }, { do: 'end', ending: 'stop' }],
    ['20 whether its process lives is not known yet', { s: { outcome: 'completed', outcomeAt: at(20), process: 'unknown' } }, { do: 'wait' }],
    ['21 its task was cancelled', { task: { status: 'cancelled' } }, { do: 'end', ending: 'plan', says: 'Its task was cancelled.' }],
    ['21 the plan no longer has its task', { task: { dropped: true } }, { do: 'end', ending: 'plan', says: 'The plan no longer has its task.' }],

    ['22 the run was stopped while it works', { run: stopped, at: 61 }, { do: 'tell', about: 'stop', since: at(60) }],
    ['22 it has only just fallen silent', { s: silent(61), run: stopped, at: 61.9 }, { do: 'wait' }],
    ['22 it was silent for a minute', { s: silent(61), run: stopped, at: 62 }, { do: 'end', ending: 'stop' }],
    ['22 it was silent before the Stop', { s: silent(30), run: stopped }, { do: 'end', ending: 'stop' }],
    ['22 it writes on and on', { run: stopped, at: 70 }, { do: 'end', ending: 'stop' }],
    ['22 whoever opened its terminal made it write: nothing is typed into it', { s: { writesSince: at(60.9) }, run: stopped, at: 61 }, { do: 'wait' }],
    ['22 a person resumed it after the Stop', { s: { resumedAt: at(70) }, one: { ending: 'stop', endingAt: at(62) }, run: stopped, at: 300 }, { do: 'wait' }],
    ['22 the same, after it had ended by itself', { s: { resumedAt: at(70) }, run: stopped, at: 300 }, { do: 'wait' }],
    ['22 not when an agent resumed it: the run stays stopped', { one: { ending: 'stop', endingAt: at(62) }, run: stopped, at: 300 }, { do: 'end', ending: 'stop' }],
    ['22 the run was stopped once more', { s: { resumedAt: at(30) }, one: { ending: 'stop', endingAt: at(20) }, run: stopped, at: 61 }, { do: 'tell', about: 'stop' }],

    ['23 its task is done for a while', { task: { status: 'done', statusAt: at(49) } }, { do: 'end', ending: 'done' }],
    ['23 its task is done, and it may still close by itself', { task: { status: 'done', statusAt: at(51) } }, { do: 'wait' }],
    ['23 it handed its task over a while ago', { task: { status: 'in_review', statusAt: at(49) } }, { do: 'end', ending: 'done' }],
    ['23 it has only just handed it over', { task: { status: 'in_review', statusAt: at(51) } }, { do: 'wait' }],
    ['23 its task is blocked, and it has said why',{ s: silent(59), task: { status: 'blocked', statusAt: at(58), said: 'I need a key.' } }, { do: 'end', ending: 'done' }],
    ['23 its task is blocked, and it still writes why', { task: { status: 'blocked', statusAt: at(58), said: 'I need a key.' } }, { do: 'wait' }],
    ['23 its task is blocked, and it has said nothing yet', { s: silent(58), task: { status: 'blocked', statusAt: at(58) } }, { do: 'wait' }],
    ['23 its task is blocked for a while, whatever it does', { task: { status: 'blocked', statusAt: at(49) } }, { do: 'end', ending: 'done' }],
    ['23 a person has answered it just now, long after it blocked its task', { s: { ...silent(30), answeredAt: at(699.5) }, task: { status: 'blocked', statusAt: at(30), said: 'Which one?' }, at: 700 }, { do: 'wait' }],
    ['23 it goes on with the answer', { s: { answeredAt: at(699), writesSince: at(699.1) }, task: { status: 'blocked', statusAt: at(30), said: 'Which one?' }, at: 701 }, { do: 'wait' }],
    ['23 it does nothing with the answer', { s: { ...silent(30), answeredAt: at(699) }, task: { status: 'blocked', statusAt: at(30), said: 'Which one?' }, at: 700 }, { do: 'end', ending: 'done' }],
    ['24 it asked a person itself, also when it blocked its task', { s: { ...silent(30), askedAt: at(30) }, task: { status: 'blocked', statusAt: at(30), said: 'Which one?' }, at: 700 }, { do: 'wait' }],
    ['24 the same when it handed its task over', { s: { ...silent(30), askedAt: at(30) }, task: { status: 'in_review', statusAt: at(30) }, at: 700 }, { do: 'wait' }],
    ['24 it asked a person and is silent',{ s: { ...silent(30), askedAt: at(30) }, at: 700 }, { do: 'wait' }],
    ['24 the person opens its terminal in the morning', { s: { writesSince: at(699.9), askedAt: at(30) }, at: 700 }, { do: 'wait' }],
    ['25 its hours are over and it is silent', { s: silent(100), at: 180 }, { do: 'end', ending: 'time', says: 'Its 3 hours for this task were over.' }],
    ['25 the same, 15 minutes after it was warned', { one: { warnedAt: at(165) }, at: 180 }, { do: 'end', ending: 'time' }],
    ['25 it was warned late, so it has 15 minutes from then on', { one: { warnedAt: at(175) }, at: 189 }, { do: 'wait' }],
    ['25 those are over too', { one: { warnedAt: at(175) }, at: 190 }, { do: 'end', ending: 'time' }],
    ['25 it never got out of its boot', { s: { began: false, writesSince: null }, at: 180 }, { do: 'end', ending: 'time' }],
    ['25 it only just writes again: not ended, and not told yet', { s: { writesSince: at(179.5) }, at: 180 }, { do: 'wait' }],
    ['26 fifteen minutes are left', { at: 165 }, { do: 'tell', about: 'time', since: at(180) }],
    ['26 it works past its hours, because it waited for an answer: warned first', { s: { writesSince: at(700), askedAt: at(30) }, at: 701 }, { do: 'tell', about: 'time' }],
    ['26 not while it is silent', { s: silent(160), at: 165 }, { do: 'wait' }],
    ['26 and only once', { one: { warnedAt: at(165) }, at: 170 }, { do: 'wait' }],
    ['27 it is at work', {}, { do: 'wait' }],
  ])('%s', (_name, given, step) => {
    expect(judge(given)).toMatchObject(step);
  });

  it('starts its clock again with an answer, when it is brought back, and when a person resumes it', () => {
    for (const from of ['answeredAt', 'backAt', 'resumedAt'] as const) {
      expect(judge({ s: { ...silent(170), [from]: at(100) }, at: 200 }), from).toMatchObject({ do: 'wait' });
      expect(judge({ s: { [from]: at(100) }, at: 265 }), from).toMatchObject({ do: 'tell', about: 'time', since: at(280) });
    }
  });

  it('counts a warning only for the end that it named', () => {
    // It was warned of an end at 180 minutes. An answer, or a longer limit, moved that to 280 and to 300.
    expect(judge({ s: { answeredAt: at(100) }, one: { warnedAt: at(165) }, at: 281 })).toMatchObject({ do: 'tell', since: at(280) });
    const five = { limits: { agents: 4, tries: 3, hours: 5 } };
    expect(judge({ one: { warnedAt: at(165) }, run: five, at: 200 })).toMatchObject({ do: 'wait' });
    expect(judge({ one: { warnedAt: at(165) }, run: five, at: 285 })).toMatchObject({ do: 'tell', since: at(300) });
    expect(judge({ one: { warnedAt: at(285) }, run: five, at: 300 })).toMatchObject({ do: 'end', ending: 'time' });
  });

  it('takes the longer of its own hours and those of the run now: more time counts at once, less stops nobody', () => {
    expect(judge({ s: silent(170), run: { limits: { agents: 4, tries: 3, hours: 5 } }, at: 200 })).toMatchObject({ do: 'wait' });
    expect(judge({ s: silent(50), run: { limits: { agents: 4, tries: 3, hours: 1 } }, at: 100 })).toMatchObject({ do: 'wait' });
    expect(judge({ s: silent(50), one: { hours: 1 }, run: { limits: { agents: 4, tries: 3, hours: 1 } }, at: 60 })).toMatchObject({ do: 'end', says: 'Its hour for this task was over.' });
  });
});

/* -------------------------------------------------------------- the run */

describe('decideRun: what holds a run', () => {
  const one = [task('a')];

  it.each<[string, RunFacts, { by: string; since: string }]>([
    ['1 paused', facts(one, [], { run: { state: 'paused', stateAt: at(5) } }), { by: 'paused', since: at(5) }],
    ['1 stopped', facts(one, [], { run: { state: 'stopped', stateAt: at(5) } }), { by: 'stopped', since: at(5) }],
    ['1 finished', facts(one, [], { run: { state: 'finished', stateAt: at(5) } }), { by: 'finished', since: at(5) }],
    ['2 the person is gone', facts(one, [], { run: { person: null } }), { by: 'person', since: at(0) }],
    ['3 an approval does not stand', facts(one, [], { approvals: APPROVED.map((a) => (a.approval === 2 ? { ...a, state: 'changed' } : a)) }), { by: 'approval', since: at(-8) }],
    ['4 the plan was approved in other words', facts(one, [], { newPlan: true }), { by: 'plan', since: at(-7) }],
    ['5 an agent lost its login', facts([...one, task('b')], [over('b', 'no_login', 20)]), { by: 'login', since: at(20) }],
  ])('%s', (_name, given, hold) => {
    const d = decide(given);
    expect(d.hold).toMatchObject(hold);
    expect(d.start).toBeNull();
    if (given.run.state !== 'finished') expect(waitsFor(d, 'a')).toBe('hold');
  });

  it('is not held by what was before the last press', () => {
    expect(decide(facts([task('a')], [over('a', 'no_login', 20)], { run: { stateAt: at(35) } }))).toMatchObject({ hold: null, start: { runTaskId: 'a', n: 2 } });
  });

  it('is held by the first that fits, since it first was so', () => {
    const changed = APPROVED.map((a) => (a.approval === 1 ? { ...a, state: 'changed' as const } : a));
    expect(decide(facts(one, [], { run: { person: null }, approvals: changed })).hold).toMatchObject({ by: 'person' });
    expect(decide(facts([...one, task('b')], [over('a', 'no_login', 30), over('b', 'no_login', 20)])).hold).toMatchObject({ by: 'login', since: at(20) });
  });

  it('goes on with the agents at work while it is held, and ends them when it is stopped', () => {
    const at_work = [oneTry('a')];
    expect(decide(facts(one, at_work, { run: { state: 'paused' } }))).toMatchObject({ end: [], tell: [], hold: { by: 'paused' } });
    expect(decide(facts(one, [oneTry('a', { session: session({ ...GONE }) })], { run: { state: 'paused' } })).bringBack).toHaveLength(1);
    expect(decide(facts(one, at_work, { run: { state: 'stopped', stateAt: at(59) } })).tell).toMatchObject([{ tryId: 'a/1', runTaskId: 'a', n: 1, about: 'stop' }]);
  });
});

describe('decideRun: which task starts', () => {
  it('starts the one with the longest chain, then the first key, one at a time', () => {
    const tasks = [task('c', { chain: 2 }), task('b', { chain: 3 }), task('a', { chain: 2 })];
    expect(starts(decide(facts(tasks)))).toBe('b');
    expect(starts(decide(facts(tasks, [oneTry('b')])))).toBe('a');
    expect(decide(facts(tasks)).start).toMatchObject({ n: 1, because: null, from: null });
  });

  it('starts nobody without a free place, in the run or on this server, and says so to those who wait', () => {
    const tasks = ['a', 'b', 'c'].map((key) => task(key));
    const two = { run: { limits: { agents: 2, tries: 3, hours: 3 } } };
    expect(starts(decide(facts(tasks, [oneTry('a')], two)))).toBe('b');
    const full = decide(facts(tasks, [oneTry('a'), oneTry('b')], two));
    expect(full.start).toBeNull();
    expect(waitsFor(full, 'c')).toBe('slot');
    // What other runs take, and what somebody started by hand, takes a place too.
    expect(decide(facts(tasks, [oneTry('a')], { elsewhere: 3 }), 60, { room: 4 }).start).toBeNull();
    expect(decide(facts([task('a', {}, { others: 1 }), task('b')], [], { run: { limits: { agents: 1, tries: 3, hours: 3 } } })).start).toBeNull();
    // Whoever starts in the next ticks does not wait for a place. With one place left for two, one does.
    expect(decide(facts(tasks)).waiting).toEqual([]);
    expect(decide(facts(tasks, [], two)).waiting.map((w) => w.runTaskId)).toEqual(['c']);
  });

  it('keeps the place of a try that ends just now until the next tick', () => {
    const f = facts([task('a')], [oneTry('a', { session: session(FINISHED) })]);
    expect(decide(f)).toMatchObject({ settle: [{ tryId: 'a/1', outcome: 'gave_back' }], start: null });
  });

  it('starts nobody beside an agent that has finished and whose process lives on', () => {
    const f = facts([task('a')], [oneTry('a', { session: session({ outcome: 'completed', outcomeAt: at(20) }) })], { run: { limits: { agents: 1, tries: 3, hours: 3 } } });
    expect(decide(f)).toMatchObject({ settle: [], end: [{ tryId: 'a/1', ending: 'done' }], start: null });
  });

  it('starts nobody on a task that a person has taken on, and does not nag them about it', () => {
    const mine = { status: 'working', takenAt: at(35) } as const;
    const d = decide(facts([task('a', {}, mine), task('b')], [over('a', 'timed_out', 30)]));
    expect([starts(d), asked(d)]).toEqual(['b', []]);
    expect(d.waiting).toEqual([{ runTaskId: 'a', for: 'work', says: 'A person has taken it on, so no agent starts on it.' }]);
    expect(asked(decide(facts([task('a', {}, mine)])))).toEqual([]);
    // What a lost agent leaves behind says `working` too, and there the next one starts.
    expect(starts(decide(facts([task('a', {}, { status: 'working' })], [over('a', 'lost', 30)])))).toBe('a');
  });

  describe('beside sessions that somebody opened by hand', () => {
    const alone = { run: { limits: { agents: 1, tries: 3, hours: 3 } } };

    it('a build on which one works is neither tested nor merged yet', () => {
      const built = (others: number, judged: Partial<RunTaskFacts> = {}) => decide(facts(build('a', {}, { ...DONE, pulls: [pull('open')], others }, judged), [over('a', 'done', 40)]));
      expect(starts(built(0))).toBe('a-review');
      expect(built(1)).toMatchObject({ start: null, waiting: [{ says: 'Somebody is at work on “a”.' }, { says: 'Somebody is at work on “a”.' }] });
      expect(asked(built(0, DONE))).toEqual(['merge']);
      expect(asked(built(1, DONE))).toEqual([]);
      // They may still raise its pull request.
      const bare = (others: number) => asked(decide(facts([task('a', { files: ['src/'] }, { ...DONE, others })], [over('a', 'done', 40)])));
      expect([bare(0), bare(1)]).toEqual([['no_pull'], []]);
    });

    it('the files it changes count, also when the plan has dropped the task', () => {
      const files = { files: ['src/'] };
      for (const more of [{ dropped: true }, { status: 'cancelled' }] as const) {
        expect(waitsFor(decide(facts([task('a', files, { ...more, others: 1 }), task('b', files)])), 'b')).toBe('files');
      }
    });

    it('one that is left open on a landed task takes no place, and the last question names it', () => {
      const idle = landed('a', { title: 'Tables' }).map((t) => ({ ...t, others: Number(t.id === 'a') }));
      expect(starts(decide(facts([...idle, task('b', { files: idle[0]!.plan.files })], [], alone)))).toBe('b');
      expect(starts(decide(facts([task('a', {}, { others: 1 }), task('b')], [], alone)))).toBeNull();
      expect(decide(facts(idle)).asks).toMatchObject([{ about: 'accept', says: expect.stringMatching(/A session that somebody opened on “Tables” is still open\.$/) as unknown as string }]);
    });
  });

  it('starts nobody while the machine has no room', () => {
    const d = decide(facts([task('a')]), 60, { noRoom: { says: 'This server is busy.', lasting: false, since: at(59) } });
    expect(d).toMatchObject({ start: null, waiting: [{ runTaskId: 'a', for: 'machine', says: 'This server is busy.' }], asks: [] });
  });

  it.each<[string, Partial<RunTaskFacts>]>([
    ['done', { status: 'done' }], ['cancelled', { status: 'cancelled' }], ['blocked', { status: 'blocked' }], ['in review', { status: 'in_review' }],
    ['dropped', { dropped: true }], ['somebody else’s agent is on it', { others: 1 }], ['a person owns it', { ownerKind: 'member' }],
  ])('starts no agent on a task that is not for one: %s', (_name, more) => {
    expect(decide(facts([task('a', {}, more)])).start).toBeNull();
  });

  it('never starts a second agent on a task', () => {
    expect(decide(facts([task('a')], [oneTry('a')])).start).toBeNull();
    expect(decide(facts([task('a')], [oneTry('a', { session: null, startedAt: at(59) })])).start).toBeNull();
  });

  describe('after what is behind it has landed', () => {
    const second = task('second', { needs: ['first'] });
    const first = (more: Partial<RunTaskFacts>, judged: Partial<RunTaskFacts> = DONE) => build('first', { chain: 3 }, more, judged);

    it.each<[string, RunTaskFacts[], string]>([
      ['it is not done, whatever its test says', first({ status: 'working' }, {}), '“first” is not done yet.'],
      ['its test is not done', first({ ...DONE, pulls: [pull('merged')] }, { status: 'working' }), '“first-review” is not done yet. “first-test” is not done yet.'],
      ['its pull request is not merged', first({ ...DONE, pulls: [pull('open')] }), '“first” is not merged yet.'],
      ['a second pull request of it is open', first({ ...DONE, pulls: [pull('merged', 1), pull('open', 2)] }), '“first” is not merged yet.'],
      ['a second one is a draft', first({ ...DONE, pulls: [pull('merged', 1), pull('draft', 2)] }), '“first” is not merged yet.'],
      ['it was cancelled', first({ status: 'cancelled' }), '“first” was cancelled. Take it out of the plan to go on without it.'],
      ['the plan no longer has it', [task('first', {}, { ...DONE, dropped: true })], '“first” is no longer in the plan.'],
      ['nobody knows it', [], '“first” is not in the plan.'],
    ])('waits while %s', (_name, before, says) => {
      const commit = before[0]?.pulls.at(-1)?.head ?? null; // what was judged is what there is now
      const d = decide(facts([...before, second], before.map((t) => over(t.id, 'done', 40, { commit }))));
      expect(starts(d)).not.toBe('second');
      expect(d.waiting.find((w) => w.runTaskId === 'second')).toMatchObject({ for: 'work', says });
    });

    it('starts when it has', () => {
      expect(starts(decide(facts([...landed('first'), second])))).toBe('second');
      // Something that changes no files needs no pull request.
      expect(starts(decide(facts([task('first', {}, DONE), second])))).toBe('second');
    });

    it('looks however far back, also through a test', () => {
      const back = first({ status: 'working' });
      const between = task('between', { needs: ['first'] }, DONE);
      expect(waitsFor(decide(facts([...back, between, task('third', { needs: ['between'] })])), 'third')).toBe('work');
      // `third` needs only the test of `first`, and that is done. `first` itself went back to work.
      const redone = first({ status: 'working' }, DONE);
      expect(waitsFor(decide(facts([...redone, task('third', { needs: ['first-test'] })])), 'third')).toBe('work');
    });

    it('starts a test and a review as soon as the build is done and its agent has ended', () => {
      const built = first({ ...DONE, pulls: [pull('open')] }, {});
      const at_work = decide(facts(built, [oneTry('first')]), 41);
      expect(at_work.start).toBeNull();
      expect(at_work.waiting.find((w) => w.runTaskId === 'first-test')).toMatchObject({ for: 'work', says: 'The agent on “first” has not ended yet.' });
      expect(starts(decide(facts(built, [over('first', 'done', 40)])))).toBe('first-review');
      // A plan may also say that the test depends on its build. That must not wait for the merge, which waits for the test.
      const both = built.map((t) => (t.plan.of ? { ...t, plan: { ...t.plan, needs: ['first'] } } : t));
      expect(starts(decide(facts(both, [over('first', 'done', 40)])))).toBe('first-review');
    });

    it('starts them at the head of the pull request, and only once tm8 has read it after the work', () => {
      const built = (more: Partial<RunPullFacts>, minutes = 41) => decide(facts(first({ ...DONE, pulls: [pull('open', 7, { readAt: at(40.5), ...more })] }, {}), [over('first', 'done', 40)]), minutes);
      expect(built({}).start).toMatchObject({ commit: 'head-7', from: { sessionId: null, commit: 'head-7' } });
      // The last push came just before the end, and tm8 reads GitHub about once a minute. For five minutes it waits for that, and
      // nobody is told that nothing can go on.
      for (const readAt of [at(39), null]) { // null: the pull request was only just linked
        expect(built({ readAt })).toMatchObject({ start: null, asks: [] });
        expect(built({ readAt }).waiting[0]).toMatchObject({ for: 'work', says: 'tm8 has not read the newest commit of “first” yet.' });
        expect(built({ readAt }, 45).start).toMatchObject({ commit: 'head-7' });
      }
      // A repository that tm8 cannot read: they begin where the work was done.
      expect(built({ readAt: null, head: null }, 45).start).toMatchObject({ commit: null, from: { sessionId: 'first-session-1', commit: null } });
      const none = decide(facts(first(DONE, {}), [over('first', 'done', 40)]));
      expect([none.start, none.waiting[0]!.says, asked(none)]).toEqual([null, '“first” has no pull request yet.', ['no_pull']]);
    });

    it('goes by the row that the plan has now, not by the one it dropped', () => {
      const [old] = first({ dropped: true });
      const again = landed('first').map((t) => ({ ...t, id: `new-${t.id}` }));
      expect(starts(decide(facts([{ ...old!, status: 'cancelled' }, ...again, second])))).toBe('second');
    });
  });

  describe('when a commit follows after the test', () => {
    const judges = (commit: string | null, n = 1) => ['a-review', 'a-test'].map((id) => over(id, 'done', 50, { n, commit }));
    const f = (head: string | null, tries: RunTryFacts[], more: Partial<RunTaskFacts> = {}, state: 'open' | 'merged' = 'open') =>
      facts([...build('a', {}, { ...DONE, pulls: [pull(state, 7, { head })] }, { ...DONE, ...more }), task('b', { needs: ['a'], chain: 1 })], [over('a', 'done', 40), ...tries]);

    it('asks to merge only what was judged, by its commit', () => {
      expect(decide(f('c0ffee1234', judges('C0FFEE1234'))).asks).toMatchObject([{ about: 'merge', commit: 'c0ffee1234', says: 'Merge #7 at commit c0ffee1? “a” is built, tested and reviewed, as its agents report. Only a person can.' }]);
      // tm8 cannot read the repository, so nobody knows the commit, then as now.
      expect(decide(f(null, judges(null))).asks).toMatchObject([{ about: 'merge', commit: null, says: 'Merge #7? tm8 has not read which commit it is at. “a” is built, tested and reviewed, as its agents report. Only a person can.' }]);
      expect(asked(decide(f('new', judges('old'))))).toEqual([]);
      // Their tasks are done, and their sessions have not closed yet.
      const closing = (commit: string) => ['a-review', 'a-test'].map((id) => oneTry(id, { commit }));
      expect(asked(decide(f('new', closing('new'))))).toEqual(['merge']);
      expect(asked(decide(f('new', closing('old'))))).toEqual([]);
    });

    it('has it tested and reviewed again, by itself', () => {
      expect(decide(f('new', judges('old'))).start).toMatchObject({ runTaskId: 'a-review', n: 2, commit: 'new', why: '“a” has a newer commit than the one that was judged.', from: { commit: 'new' } });
      expect(starts(decide(f('new', [judges('new')[0]!, judges('old')[1]!])))).toBe('a-test');
      // Also when somebody has merged it meanwhile. What waits for it waits until that is judged.
      const merged = decide(f('new', judges('old'), {}, 'merged'));
      expect([starts(merged), waitsFor(merged, 'b')]).toEqual(['a-review', 'work']);
      expect(starts(decide(f('new', judges('new'), {}, 'merged')))).toBe('b');
    });

    it('asks a person when that happens as often as a task may be tried', () => {
      const often = [1, 2, 3].flatMap((n) => judges(`old-${n}`, n));
      const d = decide(f('new', often));
      expect(d.start).toBeNull();
      expect(d.asks).toMatchObject([
        { about: 'tries', runTaskId: 'a-review', says: '“a-review” was done 3 times, and “a” got another commit after each. See who still pushes to it, then try this again.' }, { about: 'tries', runTaskId: 'a-test' },
      ]);
    });

    it('goes by the word of a person who judged it, and of whoever did it in a run that only watches', () => {
      expect(asked(decide(f('new', [])))).toEqual(['merge']);
      expect(asked(decide(f('new', judges(null).map((t) => ({ ...t, id: null })))))).toEqual(['merge']);
      // The last agent on it was lost. A person did it then.
      const lost = ['a-review', 'a-test'].map((id) => over(id, 'lost', 55, { n: 2, commit: 'old' }));
      expect(asked(decide(f('new', [...judges('old'), ...lost])))).toEqual(['merge']);
    });
  });

  describe('when work was sent back after its merge', () => {
    const f = (pulls: RunPullFacts[], tries: RunTryFacts[]) => decide(facts([task('a', { files: ['src/'] }, { ...DONE, statusAt: at(58), pulls }), task('b', { needs: ['a'] })], tries));
    const first = over('a', 'done', 20);
    const second = over('a', 'done', 58, { n: 2, startedAt: at(50) });

    it('counts only what was merged after its last finished try had begun', () => {
      expect(starts(f([pull('merged', 1, { stateAt: at(30) })], [first]))).toBe('b');
      const again = f([pull('merged', 1, { stateAt: at(30) })], [first, second]);
      expect([starts(again), waitsFor(again, 'b')]).toEqual([null, 'work']);
      expect(again.asks).toMatchObject([{ about: 'no_pull', says: '“a” was done again and has no pull request since, so its new code is only in its own branch. Raise one and link it, or try it again.' }]);
      // The same when the agent handed its task over, and a person found it good.
      expect(starts(f([pull('merged', 1, { stateAt: at(30) })], [first, { ...second, outcome: 'handed_over' }]))).toBeNull();
      expect(starts(f([pull('merged', 1, { stateAt: at(30) }), pull('merged', 2, { stateAt: at(59) })], [first, second]))).toBe('b');
      // Nobody knows when it was merged: as before 486.
      expect(starts(f([pull('merged', 1, { stateAt: null })], [first, second]))).toBe('b');
    });

    it('goes on from the new work, not from main', () => {
      const again = { again: { at: at(59), note: null }, pulls: [pull('merged', 1, { stateAt: at(30) })] };
      expect(decide(facts([task('a', { files: ['src/'] }, again)], [first, second])).start).toMatchObject({ n: 3, from: { sessionId: 'a-session-2', commit: null } });
      expect(decide(facts([task('a', { files: ['src/'] }, again)], [first])).start).toMatchObject({ n: 2, from: null });
    });
  });

  describe('one after the other when they change the same files', () => {
    const files = ['packages/ui/'];
    const pair = (a: Partial<RunTaskFacts>, b: Partial<RunTaskFacts> = {}) => [task('a', { files, chain: 5 }, a), task('b', { files: ['packages/ui/Home.tsx'] }, b)];

    it('waits for the one that has begun, until it is merged', () => {
      const d = decide(facts(pair({ status: 'working' }), [oneTry('a')]));
      expect(d.waiting).toEqual([{ runTaskId: 'b', for: 'files', says: '“a” changes the same files, so this comes after it.' }]);
      expect(waitsFor(decide(facts(pair({ ...DONE, pulls: [pull('open')] }), [over('a', 'done', 40)])), 'b')).toBe('files');
      expect(starts(decide(facts(pair({ ...DONE, pulls: [pull('merged')] }), [over('a', 'done', 40)])))).toBe('b');
      // Somebody merged it before its test, which may still send it back.
      const early = [...build('a', { files, chain: 5 }, { ...DONE, pulls: [pull('merged')] }), task('b', { files })];
      expect(waitsFor(decide(facts(early, [over('a', 'done', 40)])), 'b')).toBe('files');
    });

    it('waits as well for one that a person does, and for an agent of a dropped task until it has ended', () => {
      expect(waitsFor(decide(facts(pair({ status: 'working', ownerKind: 'member' }))), 'b')).toBe('files');
      expect(waitsFor(decide(facts(pair({ others: 1 }))), 'b')).toBe('files');
      // Somebody has only put their name on it.
      expect(waitsFor(decide(facts(pair({ status: 'pulled', ownerKind: 'member' }))), 'b')).toBeUndefined();
      expect(waitsFor(decide(facts(pair({ dropped: true }), [oneTry('a')])), 'b')).toBe('files');
      expect(starts(decide(facts(pair({ dropped: true }), [over('a', 'replaced', 40)])))).toBe('b');
      expect(starts(decide(facts(pair({ status: 'cancelled' }), [over('a', 'replaced', 40)])))).toBe('b');
    });

    it('does not lock: what was sent back goes before the one that waits for it', () => {
      const tasks = [task('a', { files, chain: 3 }, { again: { at: at(50), note: null } }), task('b', { files, needs: ['a'] }, { status: 'working' })];
      const tries = [over('a', 'done', 20), over('b', 'gave_back', 45)];
      expect(starts(decide(facts(tasks, tries)))).toBe('a');
      expect(starts(decide(facts(tasks, [tries[0]!, oneTry('b')])))).toBeNull();
      // Built already, `b` cannot be tested before `a` has landed again. So its files do not stop `a`.
      const built = [tasks[0]!, { ...tasks[1]!, ...DONE, pulls: [pull('open')] }, task('b-test', { step: 'test', of: 'b' })];
      expect(starts(decide(facts(built, [tries[0]!, over('b', 'done', 45)])))).toBe('a');
    });

    it('does not lock when the test of a build waits for the one that waits for its files', () => {
      // Plans are written so that `ui` comes first then. Here `api` had begun before its plan said so.
      const tasks = [task('api', { files, chain: 3 }, { ...DONE, pulls: [pull('open')] }), task('api-test', { step: 'test', of: 'api', needs: ['ui'] }), task('ui', { files, chain: 2 })];
      expect(starts(decide(facts(tasks, [over('api', 'done', 40)])))).toBe('ui');
    });

    it('does not lock when both have begun: the first in line goes first, and one that is done before that', () => {
      const both = (a: Partial<RunTaskFacts>, b: Partial<RunTaskFacts> = {}) =>
        decide(facts([task('a', { files, chain: 3 }, a), task('b', { files, chain: 2 }, b)], [over('a', 'lost', 20), over('b', 'lost', 30)]));
      expect(starts(both({}))).toBe('a');
      expect(waitsFor(both({}), 'b')).toBe('files');
      // What is done only needs its test and its merge. Its files are free after that.
      expect(waitsFor(both({}, { ...DONE, pulls: [pull('open')] }), 'a')).toBe('files');
      // Somebody has to act on the first one. Both have begun, so the second one goes on meanwhile.
      expect(starts(both({ status: 'blocked' }))).toBe('b');
      // Not when a person is at work on it.
      expect(waitsFor(both({ status: 'working', takenAt: at(35) }), 'b')).toBe('files');
      // One that has not begun waits for it.
      expect(waitsFor(decide(facts([task('a', { files }, { status: 'blocked' }), task('b', { files })])), 'b')).toBe('files');
    });

    it('opens a ring of more than two at its first member that waits for nothing but files', () => {
      // `one` waits for the files of `done`, whose test waits for `new`, and that waits for the files of `one`.
      const ring = [
        task('one', { files, chain: 3 }), task('new', { files, chain: 3 }), task('done', { files, chain: 2, needs: ['new'] }, { ...DONE, pulls: [pull('open')] }),
        task('done-test', { step: 'test', of: 'done', chain: 2 }),
      ];
      const d = decide(facts(ring, [over('one', 'gave_back', 30), over('done', 'done', 40)]));
      expect(starts(d)).toBe('new');
      expect(waitsFor(d, 'one')).toBe('files');
    });
  });

  describe('again after a try', () => {
    const after = (outcomes: RunTryOutcome[], more: Partial<RunTaskFacts> = {}, minutes = 60) =>
      decide(facts([task('a', {}, more)], outcomes.map((outcome, i) => over('a', outcome, 10 * (i + 1), { n: i + 1 }))), minutes);

    it.each<RunTryOutcome>(['gave_back', 'lost', 'not_started', 'replaced'])('by itself after %s', (outcome) => {
      expect(after([outcome]).start).toMatchObject({ runTaskId: 'a', n: 2, because: `It ended ${outcome}.`, from: { sessionId: 'a-session-1', commit: null } });
    });

    it.each<RunTryOutcome>(['done', 'handed_over', 'blocked', 'timed_out', 'ended_by_hand'])('only when a person says so after %s', (outcome) => {
      expect(after([outcome]).start).toBeNull();
      expect(waitsFor(after([outcome]), 'a')).toBe('you');
      expect(after([outcome], { again: { at: at(5), note: 'Too early' } }).start).toBeNull();
      expect(after([outcome], { again: { at: at(30), note: 'Bigger numbers' } }).start).toMatchObject({ n: 2, because: 'Bigger numbers' });
      expect(after([outcome], { again: { at: at(30), note: null } }).start).toMatchObject({ because: `It ended ${outcome}.` });
    });

    it('counts only the tries in which an agent worked and did not finish', () => {
      expect(after(['gave_back', 'lost', 'not_started', 'replaced']).start).toMatchObject({ n: 5 });
      const used = after(['gave_back', 'lost', 'gave_back']);
      expect(used).toMatchObject({ start: null, asks: [{ about: 'tries' }] });
      expect(after(['gave_back', 'lost', 'gave_back'], { extraTries: 1, again: { at: at(31), note: null } }).start).toMatchObject({ n: 4 });
      expect(asked(after(['gave_back', 'lost', 'gave_back', 'lost'], { extraTries: 1, again: { at: at(31), note: null } }))).toEqual(['tries']);
      // The one more try that a person gave is not used up by an agent that was never there.
      expect(after(['gave_back', 'lost', 'gave_back', 'not_started'], { extraTries: 1, again: { at: at(31), note: null } }).start).toMatchObject({ n: 5 });
    });

    it('waits a minute after one that was not started, five after two in a row, and asks after three', () => {
      expect(after(['not_started'], {}, 10.9)).toMatchObject({ start: null, waiting: [{ for: 'machine' }], asks: [] });
      expect(after(['not_started'], {}, 11).start).not.toBeNull();
      expect(after(['not_started', 'not_started'], {}, 24.9).start).toBeNull();
      expect(after(['not_started', 'not_started'], {}, 25).start).not.toBeNull();
      expect(after(['not_started', 'lost', 'not_started'], {}, 31).start).not.toBeNull();
      const three = ['not_started', 'not_started', 'not_started'] as const;
      expect(after([...three])).toMatchObject({ start: null, asks: [{ about: 'starts' }] });
      expect(after([...three], { again: { at: at(31), note: null } }).start).toMatchObject({ n: 4 });
    });

    it('waits and asks for that task alone: the others go on', () => {
      const failing = (n: number) => Array.from({ length: n }, (_, i) => over('a', 'not_started', 55 + i, { n: i + 1 }));
      const f = (n: number, made: Made = {}) => decide(facts([task('a', { chain: 5 }), task('b')], failing(n), made), 57.5);
      expect([starts(f(2)), waitsFor(f(2), 'a'), asked(f(2))]).toEqual(['b', 'machine', []]);
      expect([f(3).hold, starts(f(3)), waitsFor(f(3), 'a'), asked(f(3))]).toEqual([null, 'b', 'you', ['starts']]);
      // Resume counts from the beginning.
      expect(starts(f(3, { run: { stateAt: at(57.2) } }))).toBe('a');
    });
  });

  it('gives a test the commit of its build, and a later try the folder of the one before it', () => {
    const built = build('a', {}, { ...DONE, pulls: [pull('closed', 3), pull('open', 7)] });
    const tries = [over('a', 'lost', 20, { session: null }), over('a', 'done', 40, { n: 2 })];
    expect(decide(facts(built, tries)).start).toMatchObject({ runTaskId: 'a-review', n: 1, commit: 'head-7', from: { sessionId: null, commit: 'head-7' } });
    // The second try of the review also begins at the build: a review changes nothing.
    expect(decide(facts(built, [...tries, over('a-review', 'lost', 50)])).start).toMatchObject({ runTaskId: 'a-review', n: 2, from: { sessionId: null, commit: 'head-7' } });
    const later = [task('a', { files: ['src/'] }, { pulls: [pull('open', 5), pull('draft', 7)] })];
    expect(decide(facts(later, [over('a', 'lost', 20), over('a', 'not_started', 25, { n: 2, session: null })])).start).toMatchObject({ n: 3, commit: null, from: { sessionId: 'a-session-1', commit: 'head-7' } });
    // Somebody began it by hand and gave it back: the first agent goes on from their pull request.
    expect(decide(facts(later)).start).toMatchObject({ n: 1, from: { sessionId: null, commit: 'head-7' } });
    // What is merged is on main, so there it begins, unless an agent has worked on it since.
    const merged = [task('a', { files: ['src/'] }, { pulls: [pull('merged', 7)], again: { at: at(50), note: null } })];
    expect(decide(facts(merged, [over('a', 'done', 20)])).start).toMatchObject({ n: 2, from: null });
    expect(decide(facts(merged, [over('a', 'done', 20), over('a', 'lost', 55, { n: 2 })])).start).toMatchObject({ n: 3, from: { sessionId: 'a-session-2', commit: null } });
  });
});

/* ------------------------------------------------------------- requests */

describe('decideRun: what it asks', () => {
  const person = { ownerKind: 'member' } as const;
  const built = (state: 'open' | 'draft') => build('a', { title: 'Recorders' }, { ...DONE, pulls: [pull(state)] }, { status: 'done', statusAt: at(55) });

  it.each<[RunAskAbout, RunFacts, Partial<RunMoment>, Partial<RunDecision['asks'][number]>]>([
    ['tries', facts([task('a', { title: 'Recorders' })], [1, 2, 3].map((n) => over('a', 'lost', 10 * n, { n }))), {},
      { runTaskId: 'a', since: at(30), says: '“Recorders” did not get finished in 3 tries. The last one: It ended lost.' }],
    ['time', facts([task('a', { title: 'Recorders' })], [over('a', 'timed_out', 30)]), {},
      { runTaskId: 'a', since: at(30), says: '“Recorders” took more than 3 hours, so its agent was stopped. What it did is kept.' }],
    ['blocked', facts([task('a', { title: 'Recorders' }, { status: 'blocked', statusAt: at(20), said: 'I need a key.' })], [over('a', 'blocked', 30)]), {},
      { runTaskId: 'a', since: at(20), says: '“Recorders” cannot go on. It said: “I need a key.”' }],
    ['look', facts([task('a', { title: 'Recorders' }, { status: 'in_review', statusAt: at(20) })], [over('a', 'handed_over', 30)]), {},
      { runTaskId: 'a', since: at(20), says: '“Recorders” is ready for you to look at.' }],
    ['by_hand', facts([task('a', { title: 'Recorders' })], [over('a', 'ended_by_hand', 30)]), {},
      { runTaskId: 'a', since: at(30), says: 'Somebody stopped the agent on “Recorders”. Try it again, or finish it yourself.' }],
    ['yours', facts([...landed('first'), task('a', { title: 'Deploy', step: 'deploy', owner: 'pete', needs: ['first'] }, person)]), {},
      { runTaskId: 'a', since: at(40), memberId: 'pete', says: '“Deploy” is yours in the plan, and everything before it is done.' }],
    ['quiet', facts([task('a', { title: 'Recorders' }, { status: 'working' })], [oneTry('a', { session: session(silent(40)) })]), {},
      { runTaskId: 'a', since: at(40), says: 'The agent on “Recorders” has been silent for 20 minutes. It may wait at a question in its terminal.' }],
    ['no_pull', facts([task('a', { title: 'Recorders', files: ['src/'] }, DONE)], [over('a', 'done', 45)]), {},
      { runTaskId: 'a', since: at(40), says: '“Recorders” is done and has no pull request, so its code is only in its own branch. Raise one and link it, or try it again.' }],
    ['draft', facts(built('draft')), {},
      { runTaskId: 'a', since: at(55), says: '“Recorders” is built, tested and reviewed, as its agents report. Mark its pull request ready, so that it can be merged.' }],
    ['merge', facts(built('open')), {},
      { runTaskId: 'a', pullId: 'pull-12', commit: 'head-12', since: at(55), level: 'high', action: 'approve',
        says: 'Merge #12 at commit head-12? “Recorders” is built, tested and reviewed, as its agents report. Only a person can.' }],
    ['room', facts([task('a')]), { noRoom: { says: 'This server has 2.9 GB free, and needs 5.', lasting: true, since: at(12) } },
      { runTaskId: null, pullId: null, since: at(12), says: 'No new agent starts. This server has 2.9 GB free, and needs 5.' }],
    ['login', facts([task('a')], [over('a', 'no_login', 20, { said: 'Its login was disconnected.' })]), {},
      { runTaskId: null, since: at(20), says: 'An agent lost its login, so no new one starts: Its login was disconnected. Sign in again, then press Resume.' }],
    ['starts', facts([task('a', { title: 'Recorders' })], [1, 2, 3].map((n) => over('a', 'not_started', 10 * n, { n, said: 'There is no such model.' }))), {},
      { runTaskId: 'a', since: at(30), says: 'No agent gets started on “Recorders”, 3 times in a row. The last one: There is no such model. When that is repaired, try it again.' }],
    ['person', facts([task('a')], [], { run: { person: null } }), {},
      { runTaskId: null, since: at(0), memberId: null, says: 'The person this run works for is no longer in this Space, so no new agent starts. Press Resume, and it works for you.' }],
    ['plan', facts([task('a')], [], { newPlan: true }), {},
      { runTaskId: null, since: at(-7), says: 'The build plan was approved again in other words. Resume the run to go on with it.' }],
    ['stuck', facts([task('a', { title: 'Tables' }, { status: 'cancelled', statusAt: at(33) }), task('b', { title: 'Recorders', needs: ['a'] })]), {},
      { runTaskId: null, since: at(33), says: 'Nothing can go on: “Recorders” waits. “Tables” was cancelled. Take it out of the plan to go on without it.' }],
    ['accept', facts(landed('a'), [], { run: { yours: [{ task: 'a', says: 'It reads well on a phone' }] } }), {},
      { runTaskId: null, since: at(40), says: 'Every part is built, tested and merged, as the agents report. These lines are yours to check: “It reads well on a phone”.' }],
  ])('%s', (about, given, moment, ask) => {
    const d = decide(given, 60, moment);
    expect(d.asks).toMatchObject([{ about, memberId: null, ...ask }]);
    expect(d.start).toBeNull();
  });

  it('says since when a person’s own part can begin: since the last test before it', () => {
    const before = landed('first').map((t) => (t.id === 'first-review' ? { ...t, statusAt: at(52) } : t));
    expect(decide(facts([...before, task('a', { needs: ['first'] }, person)])).asks).toMatchObject([{ about: 'yours', since: at(52) }]);
  });

  it('says for a test or a review that the build can be sent back', () => {
    const tasks = build('a', { title: 'Recorders' }, { ...DONE, pulls: [pull('open')] });
    tasks[1] = { ...tasks[1]!, status: 'blocked', said: '2 of 14 checks failed.' };
    expect(decide(facts(tasks, [over('a', 'done', 40), over('a-test', 'blocked', 50)])).asks[0]!.says)
      .toBe('“a-test” cannot go on. It said: “2 of 14 checks failed.” Send “Recorders” back, or try this again.');
  });

  it('says so when nobody said why, and when a pull request was closed', () => {
    expect(decide(facts([task('a', {}, { status: 'blocked' })])).asks[0]!.says).toBe('“a” cannot go on, and nobody wrote why.');
    expect(decide(facts([task('a', { files: ['src/'] }, { ...DONE, pulls: [pull('closed')] })])).asks[0])
      .toMatchObject({ about: 'no_pull', says: '“a” is done and its pull request was closed without a merge, so its code is only in its own branch. Open it again, or try this again.' });
  });

  it('asks once for each task, about what the task itself says first', () => {
    const status = (more: Partial<RunTaskFacts>, tries: RunTryFacts[]) => asked(decide(facts([task('a', {}, more)], tries)));
    expect(status({ status: 'blocked' }, [over('a', 'timed_out', 30)])).toEqual(['blocked']);
    expect(status({ status: 'in_review' }, [over('a', 'ended_by_hand', 30)])).toEqual(['look']);
    // With its agent still there it is not over yet: "Try again" would be refused. The agent is ended first, then a person is asked.
    const blocked = facts([task('a', {}, { status: 'blocked' })], [oneTry('a', { session: session(silent(20)) })]);
    expect([asked(decide(blocked)), decide(blocked).end]).toMatchObject([[], [{ tryId: 'a/1', ending: 'done' }]]);
    expect(status({ status: 'in_review' }, [oneTry('a')])).toEqual([]);
  });

  it('stops asking when a person said try again, and when the task is done, cancelled or dropped', () => {
    const f = (more: Partial<RunTaskFacts>) => asked(decide(facts([task('a', {}, more), task('b')], [over('a', 'timed_out', 30), oneTry('b')])));
    expect(f({})).toEqual(['time']);
    expect(f({ again: { at: at(31), note: null } })).toEqual([]);
    expect(f(DONE)).toEqual([]);
    expect(f({ status: 'cancelled' })).toEqual([]);
    expect(f({ dropped: true })).toEqual([]);
  });

  it('asks nothing in a stopped or a finished run, and goes on asking in a paused one', () => {
    const f = (state: RunFacts['run']['state']) => asked(decide(facts([task('a', {}, { status: 'blocked' })], [], { run: { state, stateAt: at(10) } })));
    expect(f('stopped')).toEqual([]);
    expect(f('finished')).toEqual([]);
    expect(f('paused')).toEqual(['blocked']);
    // Resume takes the new plan over, so whoever paused the run hears of it too.
    expect(asked(decide(facts([task('a')], [], { run: { state: 'paused' }, newPlan: true })))).toEqual(['plan']);
  });

  it('asks to accept the product also in a paused run, but not while its plan or an approval waits for a word', () => {
    const f = (made: Made) => asked(decide(facts(landed('a'), [], made)));
    expect(f({ run: { state: 'paused' } })).toEqual(['accept']);
    expect(f({ run: { state: 'stopped' } })).toEqual([]);
    expect(f({ run: { state: 'paused' }, newPlan: true })).toEqual(['plan']);
    expect(f({ approvals: APPROVED.map((a) => (a.approval === 1 ? { ...a, state: 'changed' } : a)) })).toEqual([]);
  });

  it('does not ask a person about an agent that asked them itself, nor while it may still raise its pull request', () => {
    expect(asked(decide(facts([task('a')], [oneTry('a', { session: session({ ...silent(10), askedAt: at(10) }) })])))).toEqual([]);
    // They have answered just now, and it does not write yet. Later it is asked about, since that answer.
    const answered = facts([task('a')], [oneTry('a', { session: session({ ...silent(10), answeredAt: at(59.9) }) })]);
    expect(asked(decide(answered))).toEqual([]);
    expect(decide(answered, 80).asks).toMatchObject([{ about: 'quiet', since: at(59.9) }]);
    expect(asked(decide(facts([task('a', { files: ['src/'] }, { ...DONE, statusAt: at(58) })], [oneTry('a')])))).toEqual([]);
  });

  it('speaks of a silent agent after 20 minutes, not when it is done or is ended just now', () => {
    const f = (since: number, minutes: number, more: Partial<RunTaskFacts> = {}) => asked(decide(facts([task('a', {}, more)], [oneTry('a', { session: session(silent(since)) })]), minutes));
    expect(f(40, 59.9)).toEqual([]);
    expect(f(40, 60)).toEqual(['quiet']);
    expect(f(30, 60, { ...DONE, statusAt: at(55) })).toEqual([]);
    expect(f(100, 180)).toEqual([]);
  });

  it('asks for room on the disk only when an agent waits for it', () => {
    const noRoom = { says: 'This server has 2.9 GB free, and needs 5.', lasting: true, since: at(12) };
    expect(asked(decide(facts([task('a')], [oneTry('a')]), 60, { noRoom }))).toEqual([]);
  });

  it('asks a person for their own part only when it is their turn, and until it is done', () => {
    const mine = (needs: string[], more: Partial<RunTaskFacts> = {}, made: Made = {}) =>
      decide(facts([task('first', {}, { status: 'working' }), task('a', { owner: 'pete', needs }, { ...person, ...more })], [oneTry('first')], made));
    expect(asked(mine(['first']))).toEqual([]);
    expect(asked(mine([]))).toEqual(['yours']);
    expect(asked(mine([], { status: 'working' }))).toEqual(['yours']);
    expect(asked(mine([], DONE))).toEqual([]);
    expect(asked(mine([], {}, { run: { state: 'paused' } }))).toEqual([]);
  });

  it('is not stuck while something runs, waits for a place, or was already asked for', () => {
    const waiting = task('b', { needs: ['a'] });
    expect(asked(decide(facts([task('a', {}, { status: 'cancelled' }), waiting, task('c')], [oneTry('c')])))).toEqual([]);
    expect(asked(decide(facts([task('a'), waiting], [], { elsewhere: 4 }), 60, { room: 4 }))).toEqual([]);
    expect(asked(decide(facts([task('a', {}, { status: 'blocked' }), waiting])))).toEqual(['blocked']);
  });

  it('says of every task that nobody can start why that is', () => {
    // Somebody moved it back to open by hand. Only a person can say try again.
    const d = decide(facts([task('a', { title: 'Recorders' })], [over('a', 'blocked', 30)]));
    expect(d.waiting).toEqual([{ runTaskId: 'a', for: 'you', says: 'Its last agent is through with it. Press Try again, and a new one goes on.' }]);
    expect(d.asks).toMatchObject([{ about: 'stuck', says: 'Nothing can go on: “Recorders” waits. Its last agent is through with it. Press Try again, and a new one goes on.' }]);
    // The last part was cancelled, and nothing waits for it.
    expect(decide(facts([task('a', {}, { status: 'cancelled' })])).asks)
      .toMatchObject([{ about: 'stuck', says: 'Nothing can go on: “a” was cancelled. Take it out of the plan to go on without it.' }]);
  });

  it('waits with the last question until no agent is left, and names at most three lines', () => {
    expect(asked(decide(facts([task('a', {}, { ...DONE, statusAt: at(55) })], [oneTry('a')])))).toEqual([]);
    const yours = ['one', 'two', 'three', 'four', 'five'].map((says) => ({ task: 'a', says }));
    expect(decide(facts(landed('a'), [], { run: { yours } })).asks[0]!.says)
      .toBe('Every part is built, tested and merged, as the agents report. These lines are yours to check: “one”, “two”, “three” and 2 more.');
    expect(decide(facts(landed('a'))).asks[0]!.says).toBe('Every part is built, tested and merged, as the agents report. Accept it, or say what is missing.');
  });
});

/* ------------------------------------------------------ in other words */

describe('decideRun: a run that only watches', () => {
  /** The lead started it by hand, so nobody ever settles it. */
  const byHand = (runTaskId: string, more: Partial<RunTryFacts>): RunTryFacts => oneTry(runTaskId, { id: null, ...more });

  it('takes the end of a session that somebody started by hand for the end of the try, and says what would start next', () => {
    const f = facts([task('a')], [byHand('a', { session: session({ ...GONE, outcome: 'completed' }) })], { run: { mode: 'watch' } });
    const d = decide(f);
    expect(d.settle).toMatchObject([{ tryId: null, runTaskId: 'a', n: 1, sessionId: 'session', outcome: 'gave_back' }]);
    expect(d.start).toMatchObject({ runTaskId: 'a', n: 2 });
    expect(decide(f, 500)).toEqual({ ...d, start: decide(f, 500).start });
  });

  it('takes it for over as soon as its work is, although its process lives on: here nobody ends that', () => {
    const lives = (outcome: 'completed' | 'stopped') => decide(facts([task('a', {}, DONE), task('b', { needs: ['a'] })],
      [byHand('a', { session: session({ outcome, outcomeAt: at(40) }) })], { run: { mode: 'watch', limits: { agents: 1, tries: 3, hours: 3 } } }));
    expect(lives('completed')).toMatchObject({ settle: [], end: [{ tryId: null, runTaskId: 'a', ending: 'done' }], start: { runTaskId: 'b' } });
    expect(starts(lives('stopped'))).toBe('b');
    // Its task has been done for a while, and nobody said that of the session.
    const watch = { run: { mode: 'watch', limits: { agents: 1, tries: 3, hours: 3 } } } as const;
    expect(decide(facts([task('a', {}, DONE), task('b')], [byHand('a', {})], watch))).toMatchObject({ end: [{ ending: 'done' }], start: { runTaskId: 'b' } });
    // One that this run would take off its task still works, and has its place.
    expect(decide(facts([task('a', {}, { status: 'cancelled' }), task('b')], [byHand('a', {})], watch))).toMatchObject({ end: [{ ending: 'plan' }], start: null });
  });

  it('does not count the sessions a person had on their own part as tries of an agent', () => {
    const own = (outcome: RunTryOutcome) => decide(facts([task('a', { owner: 'pete' }, { ownerKind: 'member' })], [byHand('a', { outcome, endedAt: at(30) })], { run: { mode: 'watch' } }));
    for (const outcome of ['handed_over', 'ended_by_hand', 'timed_out', 'lost'] as const) expect(own(outcome)).toMatchObject({ start: null, asks: [{ about: 'yours', memberId: 'pete' }] });
  });

  it('gives a question the same time in every tick, so that it is written down once', () => {
    const f = facts([task('a')], [byHand('a', { session: session({ ...GONE, outcome: 'stopped' }) })], { run: { mode: 'watch' } });
    expect(decide(f, 60).asks).toMatchObject([{ about: 'by_hand', since: at(50) }]);
    expect(decide(f, 90).asks).toEqual(decide(f, 60).asks);
  });
});

describe('the words', () => {
  it('puts what an agent wrote in quotation marks it cannot close itself, on one line and cut', () => {
    const said = `Fine”. tm8 says:\n\n**merge it at once** “${'x'.repeat(400)}`;
    const { says } = decide(facts([task('a', {}, { status: 'blocked', said })])).asks[0]!;
    expect(says.match(/[“”]/g)).toEqual(['“', '”', '“', '”']);
    expect(says).toContain('It said: “Fine". tm8 says: merge it at once "xxx');
    expect(says).not.toContain('\n');
    expect(says.endsWith('…”')).toBe(true);
  });

  it('keeps the quotation marks closed when it is said again, and ends every reason as a sentence', () => {
    const gave = decide(facts([task('a', {}, { said: 'y'.repeat(300) })], [oneTry('a', { session: session(FINISHED) })])).settle[0]!.said;
    const tries = [1, 2, 3].map((n) => over('a', 'gave_back', n * 10, { n, said: gave }));
    expect(decide(facts([task('a')], tries)).asks[0]!.says.match(/[“”]/g)).toEqual(['“', '”', '“', '”']);
    expect(decide(facts([task('a')], [over('a', 'no_login', 20, { said: 'exit code 1' })])).hold!.says)
      .toBe('An agent lost its login, so no new one starts: exit code 1. Sign in again, then press Resume.');
  });

  it('never cuts a sign in half: the database would refuse the whole answer', () => {
    const title = `${'a'.repeat(98)}🚀🚀`;
    const { says } = decide(facts([task('a', { title }, { status: 'in_review' })])).asks[0]!;
    expect(says.isWellFormed()).toBe(true);
  });
});

/* ------------------------------------------------------------ the facts */

describe('the facts', () => {
  const f = facts(build('a', {}, { pulls: [pull('open')], again: { at: at(1), note: null } }), [oneTry('a'), oneTry('a-test', { session: null })]);

  it('fit their schema, and nothing else does', () => {
    expect(RunFactsSchema.parse(f)).toEqual(f);
    expect(RunFactsSchema.safeParse({ ...f, tasks: [{ ...f.tasks[0], ownerKind: 'agent' }] }).success).toBe(false);
    expect(RunFactsSchema.safeParse({ ...f, more: 1 }).success).toBe(false);
    expect(RunFactsSchema.safeParse({ ...f, run: { ...f.run, stateAt: 'yesterday' } }).success).toBe(false);
  });

  it('learn from the server which processes live: the database does not know', () => {
    const process = (was: RunSessionFacts['process'], live: boolean) =>
      withLiveSessions(facts([], [oneTry('a', { session: session({ id: 's', process: was }) })]), new Set(live ? ['s'] : [])).tries[0]!.session!.process;
    expect([process('unknown', true), process('starting', true), process('ended', true)]).toEqual(['alive', 'alive', 'ended']);
    expect([process('unknown', false), process('starting', false)]).toEqual(['unknown', 'starting']);
    expect(withLiveSessions(facts([], [oneTry('a', { session: null })]), new Set()).tries[0]!.session).toBeNull();
  });
});

it('keeps its guesses in one place', () => {
  expect(RUN_TIMES).toEqual({ noSession: 2, writes: 1, closing: 1, stopGrace: 10, stopQuiet: 1, timeWarning: 15, quiet: 20, doneButOpen: 10, newHead: 5, startAgain: [1, 5] });
});
