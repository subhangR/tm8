// @vitest-environment jsdom
/** What a stopped answer means for the conversation, as functions over its turns. */
import { beforeEach, describe, expect, it } from 'vitest';
import type { EntityId } from '@tm8/contract';
import { accountStop, answersByMessage, didSomething, endedBadly, isProviderSentence, leftUnanswered, readStopHandling, unansweredMessages, writeStopHandling } from './stops';
import type { ChatTurn, ChatTurnPart } from './types';

const turn = (id: string, role: ChatTurn['role'], parts: ChatTurnPart[] = [], more: Partial<ChatTurn> = {}): ChatTurn => ({
  messageId: id as EntityId, role, author: null, createdAt: '2026-12-28T10:00:00.000Z', body: id, parts, ...more,
});
const asked = (id: string, more?: Partial<ChatTurn>) => turn(id, 'user', [], more);
const text = (words: string, seq = 0): ChatTurnPart => ({ seq, kind: 'text', text: words });
const done = (reason: 'success' | 'error' | 'interrupted', seq = 9): ChatTurnPart => ({ seq, kind: 'done', reason });
const failure: ChatTurnPart = { seq: 8, kind: 'error', message: 'Claude reported a turn error' };
const SAID = "You've hit your weekly limit · resets Dec 31, 1pm (UTC)";
const good = (id: string) => turn(id, 'assistant', [text('Here it is.'), done('success')]);
const usedUp = (id: string, more: Partial<ChatTurn> = {}) =>
  turn(id, 'assistant', [text(SAID), failure, done('error')], { stoppedBy: 'provider_limit', stoppedSaid: SAID, ...more });

describe('how an answer ended', () => {
  it('is read off its last `done`, and off the error alone where an older server wrote no reason', () => {
    expect(endedBadly(good('a'))).toBe(false);
    expect(endedBadly(turn('a', 'assistant', [failure, done('error')]))).toBe(true);
    expect(endedBadly(turn('a', 'assistant', [failure, { seq: 9, kind: 'done' }]))).toBe(true);
    expect(endedBadly(turn('a', 'assistant', [text('x'), done('interrupted')]))).toBe(false);
    // A second attempt into the same message that went well.
    expect(endedBadly(turn('a', 'assistant', [failure, done('error', 9), text('Here.', 10), done('success', 11)]))).toBe(false);
    expect(endedBadly(turn('a', 'assistant', [], { turnInFlight: true }))).toBe(false);
  });

  it('the provider’s own sentence is not something the agent did', () => {
    const stopped = usedUp('a');
    expect(isProviderSentence(stopped, { kind: 'text', text: ` ${SAID} ` })).toBe(true);
    expect(didSomething(stopped)).toBe(false);
    expect(leftUnanswered(stopped)).toBe(true);
    const later = usedUp('a', { parts: [text('I started on lane 2.'), { seq: 2, kind: 'text', text: SAID, itemId: 'limit/0' }, failure, done('error')] });
    expect(didSomething(later)).toBe(true);
    expect(leftUnanswered(later)).toBe(false);
    // Without the server's word for it, the browser does not guess from a sentence.
    expect(didSomething(turn('a', 'assistant', [text(SAID), failure, done('error')]))).toBe(true);
  });
});

describe('which answer belongs to which message', () => {
  const pairs = (...turns: ChatTurn[]) => [...answersByMessage(turns)].map(([message, answer]) => `${message}>${answer.messageId}`).sort();
  it('one after the other, and two asked at once', () => {
    expect(pairs(asked('m1'), good('a1'), asked('m2'), good('a2'))).toEqual(['m1>a1', 'm2>a2']);
    expect(pairs(asked('m1'), asked('m2'), good('a1'), good('a2'))).toEqual(['m1>a1', 'm2>a2']);
  });
  it('a message without a turn of its own, an answer whose question is not loaded, and one still waiting', () => {
    expect(pairs(asked('report', { sourceEntityId: 'agent' as EntityId }), asked('m1'), good('a1'))).toEqual(['m1>a1']);
    expect(pairs(asked('m1'), good('older'), good('a1'))).toEqual(['m1>a1']);
    expect(pairs(asked('m1'), good('a1'), asked('m2'))).toEqual(['m1>a1']);
  });
  it('marks what nobody answered, and offers only the last thing said for the box', () => {
    const turns = [asked('m1'), usedUp('a1'), asked('m2'), usedUp('a2')];
    expect(unansweredMessages(turns)).toEqual({ all: new Set(['m1', 'm2']), latest: 'm2' });
    expect(unansweredMessages([...turns, asked('m3'), good('a3')])).toEqual({ all: new Set(['m1', 'm2']), latest: null });
  });
});

describe('what stands above the box', () => {
  const now = Date.parse('2026-12-28T10:00:00.000Z');
  const until = '2026-12-31T13:00:00.000Z';
  it('the newest answer stopped on the account, for as long as that holds', () => {
    expect(accountStop([asked('m'), usedUp('a', { limitEndsAt: until })], now)).toEqual({ messageId: 'a', by: 'provider_limit', said: SAID, endsAt: until });
    expect(accountStop([asked('m'), usedUp('a', { limitEndsAt: until })], Date.parse(until))).toBeNull();
    // No end was given: it stays until something else ends it.
    expect(accountStop([asked('m'), usedUp('a')], now + 1e12)?.endsAt).toBeNull();
    expect(accountStop([asked('m'), usedUp('a'), asked('n'), good('b')], now)).toBeNull();
    // One that runs again says nothing yet about the account.
    expect(accountStop([asked('m'), usedUp('a'), asked('n'), turn('b', 'assistant', [], { turnInFlight: true })], now)?.messageId).toBe('a');
  });
  it('a restart holds nothing back: it is told in the conversation alone', () => {
    expect(accountStop([asked('m'), turn('a', 'assistant', [failure, done('error')], { stoppedBy: 'restart' })], now)).toBeNull();
    expect(unansweredMessages([asked('m'), turn('a', 'assistant', [failure, done('error')], { stoppedBy: 'restart' })]).latest).toBe('m');
  });
});

describe('what a person did about it', () => {
  beforeEach(() => localStorage.clear());
  it('is kept in this browser, a bounded number of them, and survives garbage', () => {
    writeStopHandling({ a: 'done', b: 'waiting' });
    expect(readStopHandling()).toEqual({ a: 'done', b: 'waiting' });
    writeStopHandling(Object.fromEntries(Array.from({ length: 80 }, (_, n) => [`k${String(n)}`, 'done' as const])));
    expect(Object.keys(readStopHandling())).toHaveLength(60);
    localStorage.setItem('tm8.chat.stops', '{nope');
    expect(readStopHandling()).toEqual({});
  });
});
