/**
 * Talk: what the page may count on. Every shape once, with a small Space in it that is made up, and the two rules that
 * turn a fact into something to look at.
 */
import { describe, expect, it } from 'vitest';
import {
  TALK_LIST_LIMIT_MAX,
  TALK_MODEL_NOT_KNOWN,
  TALK_NO_SIGN_MINUTES,
  TalkListQuerySchema,
  TalkListSchema,
  TalkMapQuerySchema,
  TalkMapSchema,
  TalkMessageSchema,
  TalkOpenSchema,
  TalkPairsQuerySchema,
  TalkPairsSchema,
  TalkPartyKeySchema,
  TalkRecordingInputSchema,
  TalkThreadQuerySchema,
  TalkThreadSchema,
  noSignMinutes,
  parseTalkParty,
  talkParty,
  type TalkMessage,
  type TalkParty,
  type TalkSide,
} from '../src/index.js';

const id = (n: number): string => `01a00000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const AT = '2026-12-22T10:00:00.000Z';
const later = (minutes: number): string => new Date(Date.parse(AT) + minutes * 60_000).toISOString();
const SPACE = id(1); const MIRA = id(2); const SESSION = id(3); const OTHER = id(4); const TASK = id(5);
const lead = talkParty.session(SESSION); const builder = talkParty.helper(SESSION, 'a0123456789abcdef');

/** What a person reads for each side: who it is, and which model. */
const OF_MIRA: TalkSide = { key: talkParty.person(MIRA), kind: 'person', name: 'Mira', title: null, model: null };
const LEAD: TalkSide = { key: lead, kind: 'session', name: 'Coordinator', title: 'Build the map', model: 'claude-opus-5-6' };
const BUILDER: TalkSide = { key: builder, kind: 'helper', name: 'Builder: the database', title: 'Build the map', model: 'claude-opus-5-5' };
const STRANGER: TalkSide = { key: talkParty.session(OTHER), kind: 'session', name: 'Reviewer', title: 'Read the map', model: TALK_MODEL_NOT_KNOWN };

const party = (side: TalkSide, over: Partial<TalkParty> = {}): TalkParty => ({
  ...side, models: side.model === null ? [] : [side.model], open: true, placeKind: null, teammate: null, worksFor: null, group: null, number: null, startedBy: null, task: null,
  effort: null, startedAt: null, state: null, endedAt: null, lastSignAt: null, inStep: false, step: null, record: null, inside: null, ...over,
});
const PARTIES: TalkParty[] = [
  party(OF_MIRA),
  party(LEAD, {
    models: ['claude-opus-5-6', 'claude-fable-5-2'], teammate: { id: id(6), title: 'Coordinator' }, worksFor: talkParty.person(MIRA), startedAt: AT, state: 'at_work',
    lastSignAt: later(50), inStep: true, step: { words: 'Read the plan', at: later(50) }, record: 'live',
  }),
  party(BUILDER, {
    worksFor: talkParty.person(MIRA), group: 'builder', number: 1, startedBy: lead, task: 'Build the table that holds the map.', effort: 'max', startedAt: AT, state: 'at_work', lastSignAt: later(20), inStep: true,
    step: { words: 'Run the tests', at: later(20) },
  }),
];
const message = (over: Partial<TalkMessage> = {}): TalkMessage => ({
  id: 'b.7', at: AT, from: BUILDER, to: LEAD, kind: 'message', purpose: 'question', asks: true, summary: 'Which name?', text: 'Which name should the table have?', chars: 32,
  cut: false, hidden: 0, arrived: 'yes', whyNot: null, sentTo: null, place: null, pulls: [], files: 0,
  before: { id: 'b.6', from: lead, at: AT, kind: 'brief', words: 'Build the table that holds the map.' }, ...over,
});

describe('who wrote or got a message', () => {
  it('has one word for each, which can stand in an address and be taken apart again', () => {
    expect(lead).toBe(`session.${SESSION}`);
    expect(builder).toBe(`helper.${SESSION}.a0123456789abcdef`);
    for (const key of [lead, builder, talkParty.person(MIRA), talkParty.chat(OTHER), talkParty.teammate(OTHER), talkParty.place(TASK)]) {
      expect(TalkPartyKeySchema.parse(key)).toBe(key);
      expect(encodeURIComponent(key)).toBe(key);
    }
    expect(parseTalkParty(lead)).toEqual({ kind: 'session', id: SESSION, helper: null });
    expect(parseTalkParty(builder)).toEqual({ kind: 'helper', id: SESSION, helper: 'a0123456789abcdef' });
  });

  it.each(['', 'session', `session.${SESSION}.x`, `helper.${SESSION}`, `helper.${SESSION}.`, `helper.${SESSION}.a b`, `robot.${SESSION}`, 'person.mira', `session.${SESSION} or 1=1`])(
    'refuses %j', (key) => {
      expect(TalkPartyKeySchema.safeParse(key).success).toBe(false);
      expect(parseTalkParty(key)).toBeNull();
    });
});

describe('the answers', () => {
  const recording = { on: true, notBefore: null, changedAt: null, changedBy: null, mayChange: true };

  it('gives every conversation in a line: who, on which model, the last words, and what came before them', () => {
    const pairs = {
      spaceId: SPACE, readAt: later(60), from: AT, to: later(60), me: talkParty.person(MIRA), recording,
      items: [{
        a: LEAD, b: BUILDER, fromA: 1, fromB: 2, last: { id: 'b.7', at: later(9), from: builder, kind: 'message', purpose: 'question', asks: true, words: 'Which name?', arrived: 'yes' },
        before: { id: 'b.6', from: lead, at: AT, kind: 'brief', words: 'Build the table that holds the map.' },
      }, {
        // The task itself: what made the agent give it was a person.
        a: LEAD, b: { ...BUILDER, key: talkParty.helper(SESSION, 'b2'), model: TALK_MODEL_NOT_KNOWN }, fromA: 1, fromB: 0,
        last: { id: 'b.6', at: AT, from: lead, kind: 'brief', purpose: 'task', asks: false, words: 'Read what the builder made.', arrived: 'yes' },
        before: { id: null, from: talkParty.person(MIRA), at: AT, kind: 'message', words: null },
      }],
      parties: PARTIES, groups: [{ key: `session.${SESSION}`, kind: 'session', id: SESSION, name: 'Build the map', worksFor: talkParty.person(MIRA) }],
      agents: 3, messages: 4, total: 2, next: null, lastAt: later(9),
    };
    expect(TalkPairsSchema.parse(pairs)).toEqual(pairs);
    expect(TalkPairsSchema.parse({ ...pairs, items: [], agents: 0, messages: 0, total: 0, lastAt: null }).lastAt).toBeNull();
    expect(TalkPairsQuerySchema.parse({ session: SESSION, group: 'builders', withGroup: 'readers', limit: '100' })).toEqual({ session: SESSION, group: 'builders', withGroup: 'readers', limit: 100 });
    expect(TalkPairsQuerySchema.safeParse({ withGroup: 'readers' }).success).toBe(false);
  });

  it('gives the map of a Space, with the talk inside a session folded into it', () => {
    const inside = { helpers: 4, atWork: 1, messages: 38, lastAt: later(50), steps: [[0, 30], [10, 8]] as [number, number][] };
    const map = {
      spaceId: SPACE, readAt: later(60), from: AT, to: later(60), session: null, me: talkParty.person(MIRA), recording, messages: 40, stepSeconds: 300,
      parties: [PARTIES[0]!, { ...PARTIES[1]!, group: `task.${TASK}`, inside }, party(STRANGER, { open: false, group: `session.${OTHER}`, inside })],
      groups: [{ key: `task.${TASK}`, kind: 'task', id: TASK, name: 'The map', worksFor: talkParty.person(MIRA) }, { key: `session.${OTHER}`, kind: 'session', id: OTHER, name: null, worksFor: null }],
      lines: [{ a: LEAD, b: STRANGER, fromA: 2, fromB: 0, firstAt: AT, lastAt: later(5), about: ['The branch is ready'], steps: [[0, 1], [1, 1]] }],
      restarts: [later(30)],
    };
    expect(TalkMapSchema.parse(map)).toEqual(map);
  });

  it('says of both sides of a message who it is and which model, the one of that moment, and names what is not known', () => {
    const then = message({ to: { ...LEAD, model: 'claude-fable-5-2' } });
    expect(TalkMessageSchema.parse(then)).toMatchObject({
      from: { name: 'Builder: the database', title: 'Build the map', model: 'claude-opus-5-5' }, to: { name: 'Coordinator', title: 'Build the map', model: 'claude-fable-5-2' },
    });
    expect(TalkMessageSchema.parse(message({ to: STRANGER })).to?.model).toBe('not_known');
    const { model: _model, ...unsaid } = LEAD;
    expect(TalkMessageSchema.safeParse({ ...message(), to: unsaid }).success).toBe(false);
    expect(TalkMessageSchema.safeParse({ ...message(), to: { ...LEAD, model: '' } }).success).toBe(false);
  });

  it('gives every message with who wrote it, and what tm8 cannot say as such', () => {
    const lost = message({ id: 'b.8', to: null, sentTo: 'Builder 9', arrived: 'no', whyNot: 'no_such_agent', purpose: null, asks: false });
    const list = { spaceId: SPACE, readAt: AT, from: AT, to: AT, items: [message(), lost], parties: PARTIES, restarts: [], next: null, total: 2 };
    expect(TalkListSchema.parse(list)).toEqual(list);
    expect(TalkMessageSchema.safeParse(message({ arrived: 'maybe' as never })).success).toBe(false);
  });

  it('gives one conversation, and what may need a person', () => {
    const thread = { spaceId: SPACE, readAt: AT, a: LEAD, b: BUILDER, items: [message()], parties: PARTIES, restarts: [], older: null, newer: null, total: 1, firstAt: AT, lastAt: AT };
    expect(TalkThreadSchema.parse(thread)).toEqual(thread);
    const open = {
      spaceId: SPACE, readAt: AT, from: AT, to: AT, parties: PARTIES, notArrived: [], noAnswer: [message()], inCircles: [{ a: LEAD, b: BUILDER, messages: 12, from: AT, to: later(25) }],
      inYourName: [{ sentence: 'The owner decided on the short name.', messages: [message()], yours: [{ at: AT, text: 'Take the short name.' }] }],
      noSign: [{ party: BUILDER, since: AT }], questions: 3, slowest: { question: message(), answeredAt: later(12) }, busiest: { a: LEAD, b: BUILDER, messages: 5, from: AT, to: later(9) },
    };
    expect(TalkOpenSchema.parse(open)).toEqual(open);
  });
});

describe('the questions', () => {
  it('reads an address as it stands there, and refuses what it does not know', () => {
    expect(TalkMapQuerySchema.parse({ session: SESSION })).toEqual({ session: SESSION });
    expect(TalkListQuerySchema.parse({ who: builder, only: 'not_arrived', words: ' table ', limit: '40' })).toEqual({ who: builder, only: 'not_arrived', words: 'table', limit: 40 });
    expect(TalkListQuerySchema.parse({ model: TALK_MODEL_NOT_KNOWN })).toEqual({ model: 'not_known' });
    expect(TalkListQuerySchema.safeParse({ limit: String(TALK_LIST_LIMIT_MAX + 1) }).success).toBe(false);
    expect(TalkListQuerySchema.safeParse({ words: ' ' }).success).toBe(false);
    expect(TalkListQuerySchema.safeParse({ colour: 'blue' }).success).toBe(false);
  });

  it('can ask for what went between two groups, and not for the second one alone', () => {
    expect(TalkListQuerySchema.parse({ session: SESSION, group: 'builders', withGroup: 'readers' })).toEqual({ session: SESSION, group: 'builders', withGroup: 'readers' });
    expect(TalkListQuerySchema.safeParse({ session: SESSION, withGroup: 'readers' }).success).toBe(false);
    expect(TalkListQuerySchema.safeParse({ session: SESSION, group: 'readers', withGroup: 'readers' }).success).toBe(false);
  });

  it('opens a conversation at its end, at a message, or goes on from a key, and never two of these', () => {
    expect(TalkThreadQuerySchema.parse({ a: lead, b: builder })).toEqual({ a: lead, b: builder });
    expect(TalkThreadQuerySchema.parse({ a: lead, b: builder, at: 'b.7' })).toEqual({ a: lead, b: builder, at: 'b.7' });
    expect(TalkThreadQuerySchema.safeParse({ a: lead, b: builder, at: 'b.7', before: 'x' }).success).toBe(false);
    expect(TalkThreadQuerySchema.safeParse({ a: lead, b: lead }).success).toBe(false);
  });

  it('switches the recording with one word', () => {
    expect(TalkRecordingInputSchema.parse({ on: false })).toEqual({ on: false });
    expect(TalkRecordingInputSchema.safeParse({}).success).toBe(false);
  });
});

describe('no sign', () => {
  const quiet = PARTIES[2]!;
  const at = (minutes: number): number => Date.parse(quiet.lastSignAt!) + minutes * 60_000;

  it('says how long, once a helper in the middle of a step has been silent for 20 minutes', () => {
    expect(TALK_NO_SIGN_MINUTES).toBe(20);
    expect(noSignMinutes(quiet, at(19))).toBeNull();
    expect(noSignMinutes(quiet, at(20))).toBe(20);
    expect(noSignMinutes(quiet, at(77.9))).toBe(77);
  });

  it.each([
    ['has ended its turn and waits to be written to', { inStep: false }],
    ['has finished', { state: 'finished' }],
    ['was stopped by a restart', { state: 'stopped' }],
    ['never gave one', { lastSignAt: null }],
  ] as const)('is not said of one that %s', (_why, over) => {
    expect(noSignMinutes({ ...quiet, ...over }, at(600))).toBeNull();
  });
});
