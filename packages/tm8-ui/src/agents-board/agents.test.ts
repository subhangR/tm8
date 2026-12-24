/** WHAT THE AGENTS PAGE SAYS, on given facts: who needs the person, who works, and what became of the others. */
import { describe, expect, it } from 'vitest';
import {
  past, askingOf, became, becameAll, cutOffOf, dayAndTime, daysOf, doing, endedOf, findIn, headline, isOver, lanesOf, overAt, pullName, roughly, whoOf, withHelpers,
} from './agents';
import { ME, NOW, OTHER, ask, back, board, checking, cutOff, failing, finished, merged, neverRead, pull, session, withPull } from './work-board.testkit';

const HOUR = 60;
const DAY = 24 * HOUR;
type Session = ReturnType<typeof session>;
const titles = (all: readonly { session: Session }[]) => all.map((x) => x.session.title);

describe('times', () => {
  it('say the largest unit, and never more than has passed', () => {
    expect([35, 60, 119, 47 * HOUR + 59, 2 * DAY, 12 * DAY + 5].map((n) => roughly(n * 60_000))).toEqual(['35 min', '1 h', '1 h', '47 h', '2 days', '12 days']);
    expect([past(NOW - 30_000, NOW), past(NOW - 17 * 60_000, NOW), past(NOW - 26 * 3_600_000, NOW)]).toEqual(['just now', '17 min ago', '26 h ago']);
  });
  it('name today and yesterday, and other days by their date', () => {
    expect(dayAndTime(NOW, NOW)).toMatch(/^today at \d\d:\d\d$/);
    expect(dayAndTime(NOW - DAY * 60_000, NOW)).toMatch(/^yesterday at /);
    expect(dayAndTime(NOW - 4 * DAY * 60_000, NOW)).toMatch(/18.* at /);
  });
});

describe('one agent', () => {
  it('says for how long it works, or since when it is quiet, and no more', () => {
    expect(doing(session(1), NOW)).toBe('Working for 3 h');
    expect(doing(session(1, { status: 'idle', statusSince: back(11) }), NOW)).toBe('Quiet for 11 min');
    // A pause between two lines says nothing.
    expect(doing(session(1, { status: 'idle', statusSince: back(0.5) }), NOW)).toBe('Working for 3 h');
    expect(doing(session(1, { status: 'spawning' }), NOW)).toBe('Starting');
  });

  it('says its last step in its own words, when that was and who helps, where that is recorded, and what it said before where it is not', () => {
    const known = { step: { words: 'Run the tests', at: back(1) }, helpers: 6 };
    expect([doing(session(1), NOW, known), withHelpers(known, NOW)]).toEqual(['Run the tests', '1 min ago, 6 helpers']);
    expect([doing(session(1), NOW, { step: null, helpers: 1 }), withHelpers({ step: null, helpers: 1 }, NOW)]).toEqual(['Working for 3 h', '1 helper']);
    expect([doing(session(1), NOW), withHelpers(undefined, NOW)]).toEqual(['Working for 3 h', '']);
    // Its last step is from before it was brought back.
    expect(doing(session(1, { status: 'spawning' }), NOW, known)).toBe('Starting');
  });

  it('is named with its teammate and its model, and what is not known is not made up', () => {
    expect(whoOf(session(1))).toBe('Helper 1, Opus 5.5');
    expect(whoOf(session(1, { teammate: null, model: 'claude-opus-5-6[1m]' }))).toBe('Opus 5.6');
    expect(whoOf(session(1, { model: null }))).toBe('Helper 1, Model not recorded');
  });

  it('works or is over, and one whose work is done is over while its process is still open', () => {
    expect([session(1), session(1, finished), session(1, cutOff), session(1, { outcome: 'completed', statusSince: back(5) })].map(isOver)).toEqual([false, true, true, true]);
    expect(overAt(session(1, { outcome: 'completed', statusSince: back(5) }))).toBe(NOW - 5 * 60_000);
  });

  it('when it is over, says what became of it and what it left behind', () => {
    const line = (some: Parameters<typeof session>[1]) => became(session(1, some), NOW);
    expect(line(finished)).toBe('Finished');
    expect(line({ ...finished, ...withPull(pull(1)) })).toBe('Finished. Its pull request is ready to merge');
    expect(line({ ...cutOff, ...withPull(pull(1, failing)) })).toBe('Cut off. Its pull request needs a fix');
    expect(line({ ...finished, ...withPull(pull(1, checking)) })).toBe('Finished. Its pull request is being checked');
    // Nothing is left to do about these.
    for (const some of [merged, neverRead]) expect(line({ ...finished, ...withPull(pull(1, some)) })).toBe('Finished');
  });

  it('a pull request that has no name of its own is called by its number once', () => {
    expect(pullName(pull(7))).toBe('widgets #7 Change 7');
    expect(pullName(pull(7, { title: null }))).toBe('widgets #7');
    expect(pullName(pull(7, { title: 'octo/widgets #7' }))).toBe('widgets #7');
  });
});

describe('who asks', () => {
  const asking = (sessions: Session[], viewer = ME.id) => askingOf(sessions, viewer, NOW);

  it('theirs first, then whoever asked nobody in particular, each with the longest wait on top', () => {
    const sessions = [
      session(1, { ask: ask(1, { person: null, at: back(500) }) }), session(2, { ask: ask(2, { at: back(5) }) }), session(3, { ask: ask(3, { at: back(50) }) }), session(4),
    ];
    expect(titles(asking(sessions))).toEqual(['Work 3', 'Work 2', 'Work 1']);
    expect(asking(sessions).map((a) => a.you)).toEqual([true, true, false]);
  });

  it('what somebody else was asked is not theirs', () => {
    const sessions = [session(1, { ask: ask(1, { person: OTHER }) }), session(2, { ask: ask(2) })];
    expect(titles(asking(sessions))).toEqual(['Work 2']);
    expect(titles(asking(sessions, OTHER.id))).toEqual(['Work 1']);
  });

  it('a request to merge what is ready is that merge, and one that is not ready is a question', () => {
    const request = { ask: ask(1, { toMerge: true }) };
    expect(asking([session(1, { ...request, ...withPull(pull(7)) })])).toEqual([]);
    expect(asking([session(1, { ...request, ...withPull(pull(7, { ciStatus: null })) })])).toHaveLength(1);
  });
});

describe('who was cut off and did not come back', () => {
  const cut = (sessions: Session[]) => cutOffOf(board(sessions), NOW).map((c) => [c.name, c.sessions.length]);
  const named = (n: number, title: string, some: Parameters<typeof session>[1]) => session(n, { title, ...some });

  it('one line for each name, the last to end first, however often it happened', () => {
    expect(cut([
      named(1, 'Daily sweep', { ...cutOff, endedAt: back(4 * DAY) }), named(2, 'Daily sweep', { ...cutOff, endedAt: back(DAY) }), named(3, 'Draw the map', { ...cutOff, endedAt: back(3 * HOUR) }),
    ])).toEqual([['Draw the map', 1], ['Daily sweep', 2]]);
  });

  it('nobody has to act when one of that name works now, or finished later', () => {
    const gone = named(1, 'Daily sweep', { ...cutOff, startedAt: back(3 * DAY), endedAt: back(2 * DAY) });
    expect(cut([gone, named(2, 'Daily sweep', {})])).toEqual([]);
    expect(cut([gone, named(2, 'Daily sweep', { ...finished, startedAt: back(DAY) })])).toEqual([]);
    // One that finished before it was cut off did other work.
    expect(cut([gone, named(2, 'Daily sweep', { ...finished, startedAt: back(5 * DAY), endedAt: back(4 * DAY) })])).toEqual([['Daily sweep', 1]]);
    expect(cut([gone, named(2, 'Daily sweep', { ...finished, outcome: 'stopped', startedAt: back(DAY) })])).toEqual([['Daily sweep', 1]]);
  });

  it('what a restart ended has an hour in which tm8 brings it back by itself', () => {
    const restart = (n: number) => session(1, { ...cutOff, endedKind: 'server_restart', endedAt: back(n) });
    expect(cut([restart(59)])).toEqual([]);
    expect(cut([restart(61)])).toEqual([['Work 1', 1]]);
    expect(cut([session(1, { ...cutOff, endedAt: back(1) })])).toEqual([['Work 1', 1]]);
  });

  it('not what is merged, what somebody stopped, or what ended before these days', () => {
    expect(cut([
      session(1, { ...cutOff, ...withPull(pull(1, merged)) }), session(2, { ...cutOff, outcome: 'stopped' }), session(3, { ...cutOff, endedAt: back(9 * DAY), ...withPull(pull(3)) }), session(4, finished),
    ])).toEqual([]);
  });

  it('two without a name are two', () => {
    expect(cut([session(1, { ...cutOff, title: null }), session(2, { ...cutOff, title: null })])).toEqual([['An agent without a name', 1], ['An agent without a name', 1]]);
  });
});

describe('what has ended', () => {
  it('by the day it ended, the last one first, and without those that are only here for their pull request', () => {
    const data = board([session(1), session(2, { ...finished, endedAt: back(DAY) }), session(3, { ...finished, endedAt: back(10) }), session(4, cutOff), session(5, { ...finished, endedAt: back(20 * DAY), ...withPull(pull(5)) })]);
    expect(endedOf(data).map((s) => s.title)).toEqual(['Work 3', 'Work 4', 'Work 2']);
    expect(daysOf(endedOf(data)).map((d) => d.sessions.map((s) => s.title))).toEqual([['Work 3', 'Work 4'], ['Work 2']]);
  });

  it('says of a day what became of most, in one line', () => {
    const of = (n: number, some: Parameters<typeof session>[1]) => Array.from({ length: n }, () => session(1, some));
    expect(becameAll(of(6, cutOff))).toBe('6 cut off');
    expect(becameAll([...of(2, { ...finished, outcome: 'stopped' }), ...of(6, cutOff)])).toBe('8: 6 cut off, 2 stopped');
    expect(becameAll([...of(3, finished), ...of(2, cutOff), ...of(1, { ...finished, outcome: 'stopped' }), ...of(1, { ...finished, outcome: 'open' })])).toBe('7: 3 finished, 2 cut off, 2 others');
    expect(becameAll([...of(3, finished), ...of(2, cutOff), ...of(1, { ...finished, outcome: 'stopped' })])).toBe('6: 3 finished, 2 cut off, 1 other');
  });

  it('is found by its name, its task, its teammate and its project, each word anywhere', () => {
    const sessions = [
      session(1, { title: 'Draw the map' }), session(2, { task: { id: ask(1).id, title: 'The map of the shop', status: 'open' } }), session(3, { teammate: { id: ask(1).id, title: 'Mapmaker' } }),
      session(4, { project: { id: ask(1).id, title: 'Shop' } }),
    ];
    const found = (words: string) => findIn(sessions, words).map((s) => s.title);
    expect(found('MAP')).toEqual(['Draw the map', 'Work 2', 'Work 3']);
    expect(found('shop map')).toEqual(['Work 2']);
    expect(found('shop')).toEqual(['Work 2', 'Work 4']);
    expect(found('  ')).toEqual([]);
  });
});

describe('the first sentence', () => {
  const says = (some: Partial<Parameters<typeof headline>[0]>) => headline({ asking: [], needs: false, working: 2, ended: 3, first: false, ...some }).join(' ');
  const asked = (you: number, anybody = 0) => askingOf([...Array.from({ length: you }, (_, i) => session(i, { ask: ask(i) })), ...Array.from({ length: anybody }, (_, i) => session(50 + i, { ask: ask(50 + i, { person: null }) }))], ME.id, NOW);

  it.each([
    [{ asking: asked(1), needs: true }, '1 agent asks you something. 2 are working. 3 ended since you last looked.'],
    [{ asking: asked(12), needs: true, working: 1, ended: 1 }, '12 agents ask you something. 1 is working. 1 ended since you last looked.'],
    [{ asking: asked(2, 3), needs: true, working: 0, ended: 0 }, '5 agents ask something, 2 of them you. None is working. None ended since you last looked.'],
    [{ asking: asked(0, 1), needs: true }, '1 agent asks something. 2 are working. 3 ended since you last looked.'],
    // Something needs the person, and no agent asks for it.
    [{ needs: true }, 'No agent asks you anything. 2 are working. 3 ended since you last looked.'],
    [{}, 'Nothing needs you. 2 agents are working. 3 ended since you last looked.'],
    [{ working: 1, ended: 0 }, 'Nothing needs you. 1 agent is working. None ended since you last looked.'],
    [{ working: 0, ended: 0, first: true }, 'Nothing needs you. No agent is working. None ended in the last day.'],
  ])('%#: %s', (some, words) => { expect(says(some)).toBe(words); });
});

describe('the board', () => {
  const lanes = (sessions: Session[], viewer = ME.id) => lanesOf(sessions, viewer, NOW);

  it('has every agent once, in the column its facts put it, and those nobody has to act on apart', () => {
    const { person, running, review, ready, ended } = lanes([
      session(1), session(2, { ask: ask(2) }), session(3, { ...finished, ...withPull(pull(3, checking)) }), session(4, { ...finished, ...withPull(pull(4)) }), session(5, finished),
    ]);
    expect([person, running, review, ready, ended].map(titles)).toEqual([['Work 2'], ['Work 1'], ['Work 3'], ['Work 4'], ['Work 5']]);
  });

  it('names who is waited for, and says "you" only to that person', () => {
    const word = (viewer: string, person: typeof ME | null = ME) => lanes([session(1, { ask: ask(1, { person }) })], viewer).person[0]!.standing.word;
    expect([word(ME.id), word(OTHER.id), word(ME.id, null)]).toEqual(['Waits for you', 'Waits for Mira', 'Waits for a person']);
  });

  it('under a person: who asks them, who asks somebody else, and then what happened last', () => {
    const sessions = [
      session(1, cutOff), session(2, { ...finished, ...withPull(pull(2, failing)) }), session(3, { ask: ask(3, { person: OTHER, at: back(500) }) }), session(4, { ask: ask(4, { at: back(5) }) }),
      session(5, { ask: ask(5, { at: back(50) }) }), session(6, { ...cutOff, endedAt: back(3) }),
    ];
    expect(titles(lanes(sessions).person)).toEqual(['Work 5', 'Work 4', 'Work 3', 'Work 6', 'Work 1', 'Work 2']);
  });

  it('beside the word stands for how long that has been so', () => {
    const time = (some: Parameters<typeof session>[1]) => Object.values(lanes([session(1, some)])).flat()[0]!.time;
    expect(time({ ask: ask(1) })).toBe('40 min');
    expect(time({})).toBe('3 h');
    expect(time(cutOff)).toBe('30 min ago');
  });
});
