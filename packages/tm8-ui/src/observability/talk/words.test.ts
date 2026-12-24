/** THE WORDS OF TALK: who somebody is, and how a conversation ended. Only what tm8 knows, in the names a person knows. */
import { describe, expect, it } from 'vitest';
import type { TalkMessage, TalkParty } from '@tm8/contract';
import { arrival, ending, lineOf, modelOf, nameOf, namesIn, textUnder } from './words';
import { AT, conversation, helper, party, person, session, short } from './talk.testkit';

const LEAD = session('Studio · Lead Planner', { model: 'claude-opus-5-6' });
const PUMP = helper('Builder: pump control');
const READER = helper('Reviewer: pump control');
const MIRA = person('Mira');

describe('a name', () => {
  it('is the one it was given, the title of its work without one, and never an id', () => {
    expect(nameOf(PUMP, null)).toBe('Builder: pump control');
    expect(nameOf({ ...LEAD, name: null, title: 'The garden' }, null)).toBe('The garden');
    expect(nameOf({ ...PUMP, name: null, title: null }, null)).toBe('A helper without a name');
    expect(nameOf(MIRA, MIRA.key)).toBe('You');
    expect(nameOf(MIRA, null)).toBe('Mira');
  });
  it('has what they work on with it when somebody else on the screen is called the same, as two sessions of one teammate', () => {
    const [roof, letters] = [session('Gardener', { title: 'A garden on the roof' }), session('Gardener', { title: 'Letters to the house' })];
    const names = namesIn([LEAD, roof, letters, roof, { ...PUMP, title: null }, READER], null);
    expect([LEAD, roof, letters, PUMP].map(names)).toEqual(['Studio · Lead Planner', 'Gardener: A garden on the roof', 'Gardener: Letters to the house', 'Builder: pump control']);
    expect(namesIn([LEAD, roof], null)(roof)).toBe('Gardener');
    expect(namesIn([MIRA, roof, letters], MIRA.key)(MIRA)).toBe('You');
  });
  it('stands with its model, and says when nobody knows it', () => {
    expect(modelOf(LEAD)).toBe('Opus 5.6');
    expect(modelOf({ model: 'claude-haiku-4-5-20251001' })).toBe('Haiku 4.5');
    expect(modelOf({ model: 'not_known' })).toBe('model not known');
    expect(modelOf(MIRA)).toBeNull();
  });
});

describe('how a conversation ended', () => {
  const minutes = (n: number) => Date.parse(AT) + n * 60_000;
  const end = (parts: Parameters<typeof short>[], { now = minutes(60), parties = [LEAD, PUMP, READER] }: { now?: number; parties?: TalkParty[] } = {}) =>
    ending(conversation(LEAD, PUMP, parts.map((p) => short(...p))), (key) => parties.find((p) => p.key === key), namesIn([], null), now);

  const says = (parts: Parameters<typeof short>[], some?: Parameters<typeof end>[1]): [string, string] => { const { tone, word, rest } = end(parts, some); return [tone, word + rest]; };

  it('with an answer, and how long that took', () => {
    expect(end([[LEAD, 0, { asks: true }], [PUMP, 6]])).toEqual({ tone: 'good', word: 'Answered', rest: ' after 6 min.' });
    expect(says([[LEAD, 0], [PUMP, 75]])).toEqual(['good', 'Answered after 1 h 15 min.']);
  });
  it('with an answer in two parts, which is one answer', () => {
    expect(says([[LEAD, 0], [PUMP, 6], [PUMP, 9]])).toEqual(['good', 'Answered after 6 min.']);
  });
  it('with words of one of them alone, and an answer can still come while both are there', () => {
    expect(says([[LEAD, 0]])).toEqual(['calm', 'Nothing came back yet.']);
    expect(says([[LEAD, 0], [LEAD, 4]])).toEqual(['calm', 'Nothing came back yet.']);
    expect(says([[LEAD, 0]], { parties: [LEAD, { ...PUMP, state: 'finished' }] })).toEqual(['calm', 'Nothing came back.']);
  });
  it('with a report', () => {
    expect(says([[LEAD, 0, { kind: 'brief' }], [PUMP, 40, { kind: 'report' }]])).toEqual(['good', 'Finished with a report.']);
  });
  it('not at all: somebody waits for an answer, from whom and for how long', () => {
    expect(says([[LEAD, 0], [PUMP, 48, { asks: true }]])).toEqual(['wait', 'Waits for an answer from Studio · Lead Planner, for 12 min now.']);
  });
  it('not at all, also when the one who asked adds something: the question is open until there is a word back', () => {
    expect(says([[PUMP, 0], [LEAD, 20, { asks: true }], [LEAD, 24]])).toEqual(['wait', 'Waits for an answer from Builder: pump control, for 40 min now.']);
    expect(says([[LEAD, 20, { asks: true }], [LEAD, 24], [PUMP, 30]])).toEqual(['good', 'Answered after 6 min.']);
  });
  it('with an open question of somebody who is gone, for whom nobody waits any more', () => {
    const gone = { parties: [LEAD, { ...PUMP, state: 'finished' as const, endedAt: new Date(minutes(10)).toISOString() }] };
    expect(says([[PUMP, 0, { asks: true }]], gone)).toEqual(['calm', 'Ended with a question that nobody answered.']);
    expect(says([[LEAD, 0], [PUMP, 5, { asks: true }]], gone)).toEqual(['calm', 'Ended with a question that nobody answered.']);
  });
  it('with a question to somebody who cannot answer any more', () => {
    expect(says([[LEAD, 0, { asks: true }]], { parties: [LEAD, { ...PUMP, state: 'stopped' }] })).toEqual(['lost', 'No answer will come: Builder: pump control has stopped.']);
    const done = { ...PUMP, state: 'finished' as const, endedAt: new Date(minutes(10)).toISOString() };
    expect(says([[LEAD, 0, { asks: true }]], { parties: [LEAD, done] })).toEqual(['lost', 'No answer will come: Builder: pump control has finished.']);
    // Asked after it had finished, it is woken up and can answer.
    expect(says([[LEAD, 20, { asks: true }]], { parties: [LEAD, done] })).toEqual(['wait', 'Waits for an answer from Builder: pump control, for 40 min now.']);
  });
  it('not at all: the task is being worked on, also after a first word', () => {
    expect(says([[LEAD, 0, { kind: 'brief' }]])).toEqual(['calm', 'At work for 1 h.']);
    expect(says([[LEAD, 0, { kind: 'brief' }], [PUMP, 10]])).toEqual(['calm', 'At work for 1 h.']);
    expect(says([[LEAD, 0, { kind: 'brief' }], [PUMP, 10, { kind: 'report' }], [LEAD, 45]])).toEqual(['calm', 'At work for 15 min.']);
  });
  it('with a task whose helper is gone: before it was finished, or without a report', () => {
    const as = (state: 'stopped' | 'finished') => ({ parties: [LEAD, { ...PUMP, state }] });
    expect(says([[LEAD, 0, { kind: 'brief' }]], as('stopped'))).toEqual(['lost', 'Stopped before it was finished.']);
    expect(says([[LEAD, 0, { kind: 'brief' }], [PUMP, 10]], as('stopped'))).toEqual(['lost', 'Stopped before it was finished.']);
    expect(says([[LEAD, 0, { kind: 'brief' }], [PUMP, 10]], as('finished'))).toEqual(['calm', 'Finished.']);
    expect(says([[LEAD, 0, { kind: 'brief' }], [PUMP, 10, { kind: 'report' }], [LEAD, 12]], as('finished'))).toEqual(['good', 'Finished with a report.']);
  });
  it('with a message that never arrived, or of which nobody can say', () => {
    expect(says([[LEAD, 0], [PUMP, 6, { arrived: 'no' }]])).toEqual(['lost', 'Never arrived: the last message did not reach Studio · Lead Planner.']);
    expect(says([[LEAD, 0, { arrived: 'unknown', asks: true }]])).toEqual(['lost', 'Not known whether the last message reached Builder: pump control.']);
  });
});

describe('one line of a message', () => {
  const of = (some: Partial<TalkMessage>) => lineOf({ summary: null, text: '', ...some });
  it('is the one of its sender, or the first with words in it, without marks', () => {
    expect(of({ summary: 'Pump is ready', text: 'Something else' })).toBe('Pump is ready');
    expect(of({ text: '\n---\n\n## **Ready.** The `pump` runs\nmore' })).toBe('Ready. The pump runs');
    expect(of({ text: '- first of three' })).toBe('first of three');
    expect(of({ text: '   ' })).toBe('No words');
    expect(of({ text: 'x'.repeat(400) })).toHaveLength(300);
  });
});

describe('the text under its line', () => {
  it('does not begin with the same line again', () => {
    expect(textUnder('Ready. The pump runs', '## **Ready.** The `pump` runs\n\nIt took a day.')).toBe('It took a day.');
    expect(textUnder('Ready', 'Ready')).toBe('');
  });
  it('is whole when the line is the sender’s own, only the beginning of a longer one, or a point of a list', () => {
    expect(textUnder('Pump', 'It runs.\nAt last.')).toBe('It runs.\nAt last.');
    expect(textUnder('x'.repeat(300), 'x'.repeat(400))).toBe('x'.repeat(400));
    expect(textUnder('one', '- one\n- two')).toBe('- one\n- two');
    expect(textUnder('No words', '---')).toBe('---');
  });
});

describe('what became of a message', () => {
  it('is said only when it may not have arrived', () => {
    const of = (arrived: TalkMessage['arrived'], whyNot: string | null = null) => arrival({ arrived, whyNot, sentTo: 'Builder 9' });
    expect(of('yes')).toBeNull();
    expect(of('waiting')).toBe('Not read yet.');
    expect(of('no', 'no_such_agent')).toBe('It never arrived: nobody is called “Builder 9”.');
    expect(of('no', 'recipient_session_closed')).toBe('It never arrived.');
    expect(of('unknown')).toBe('tm8 cannot say whether it arrived.');
  });
});
