/** WHAT NEEDS A PERSON, in one list with one count: every kind of it, what shares one item, and in which order they stand. */
import { describe, expect, it } from 'vitest';
import type { BoardSession, EntityId } from '@tm8/contract';
import { agentsOf, type Agent } from '../agents-board/agents';
import { ME, NOW, OTHER, ask, back, board, cutOff, finished, record, session } from '../agents-board/work-board.testkit';
import { req } from './fake-attention-seam.test-support';
import { buildQueue, groupByRoot } from './attention-selectors';
import { needsYouItems } from './needs-you-items';

const DAY = 24 * 60;
const MATE = { id: 'a-teammate', ownerMemberId: ME.id };
const idle = (since = 30) => ({ status: 'idle', statusSince: back(since) }) as const;
const inReview = { task: { id: '00000000-0000-4000-9000-000000000099', title: 'Draw the map', status: 'in_review' }, tasks: 1 };
const limitedUntil = (ends: string | null, by = ME as Parameters<typeof record>[1]) => (s: BoardSession) => record(s, by, { stoppedBy: 'provider_limit', limitEndsAt: ends });
const restarted = (s: BoardSession) => record(s, MATE, { stoppedBy: 'restart', cameBackAt: back(4) });

function agents(...some: (BoardSession | [BoardSession, (s: BoardSession) => ReturnType<typeof record>])[]): Agent[] {
  const pairs = some.map((one) => (Array.isArray(one) ? [one[0], one[1](one[0])] as const : [one, record(one)] as const));
  const kept = new Map(pairs.map(([s, r]) => [s.id, r]));
  const sessions = pairs.map(([s]) => s);
  return agentsOf({ board: board(sessions), live: new Set(sessions.map((s) => s.id)), at: NOW }, { recordOf: (s) => kept.get(s.id), viewerId: ME.id, asks: null, memberName: () => null, now: NOW });
}
const queue = (...rows: ReturnType<typeof req>[]) => buildQueue(groupByRoot(rows), { filter: 'mine', viewerId: ME.id, names: new Map() });
const asked = (over: Parameters<typeof req>[0]) => req({ assigneeId: ME.id as EntityId, createdAt: back(40), ...over });
const items = (rows: ReturnType<typeof queue>, all: Agent[] | null) => needsYouItems(rows, all, NOW);
const lines = (all: ReturnType<typeof items>) => all.map(({ kind, about, word, says, press }) => [kind, about, word, says, press]);

describe('what needs this person', () => {
  it('stands in the order in which it is worked off: what is asked, what stopped several, what is finished, what broke', () => {
    const all = agents(
      session(1, { ...cutOff, endedAt: back(50), title: 'The import' }), session(2, { ...idle(120), ...inReview, title: 'The texts' }), [session(3, idle()), restarted],
      [session(4, idle(800)), limitedUntil(back(-3 * DAY))], session(5, { ...cutOff, endedKind: 'out_of_memory', endedAt: back(20), title: 'The photos' }), session(6), session(7, finished),
    );
    const got = items(queue(asked({ entityId: 'task-1', reason: 'Which colour?' })), all);
    expect(got.map(({ kind, about }) => [kind, about])).toEqual([['question', null], ['account', 'Work 4'], ['go-on', 'Work 3'], ['finished', 'The texts'], ['broken', 'The photos'], ['broken', 'The import']]);
    expect(got.map(({ press }) => press)).toEqual(['Answer', 'What helps', 'Tell it to go on', 'Look at it', 'Start again', 'Start again']);
  });

  it('a question has the words it was asked in, and an agent that asks stands here once', () => {
    const all = agents(session(1, { ...idle(), ask: ask(1, { words: 'Which colour?' }), asks: 1, ...inReview, title: 'The sale' }));
    const got = items(queue(asked({ entityId: session(1).id, reason: 'Which colour?', sourceWorkSessionId: session(1).id as EntityId })), all);
    expect(lines(got)).toEqual([['question', 'The sale', 'Asks', 'Which colour?', 'Answer']]);
    expect(got[0]!.agents.map((a) => a.name)).toEqual(['The sale']);
  });

  it('what tm8 itself asks is looked at, and not answered with words', () => {
    const [merge] = items(queue(asked({ entityId: 'pr', origin: 'system', signal: 'merge', reason: 'Merge it?' })), []);
    expect(merge!.press).toBe('Look at it');
  });

  describe('one event is one item, however many agents it stopped', () => {
    it('a used-up account: three agents on it are one thing to answer', () => {
      const ends = back(-3 * DAY);
      const got = items([], agents(...[1, 2, 3].map((n): [BoardSession, ReturnType<typeof limitedUntil>] => [session(n, idle(800 + n)), limitedUntil(ends, n === 3 ? MATE : ME)])));
      expect(got).toHaveLength(1);
      expect([got[0]!.about, got[0]!.word, got[0]!.agents.length]).toEqual(['3 agents', 'Account used up', 3]);
      expect(got[0]!.says).toMatch(/^The Claude account is used up until .*\d\d:\d\d\.$/);
      expect(got[0]!.at).toBe(back(803));
    });

    it('two limits are two things, and so are two accounts', () => {
      const [first, second] = [back(-3 * DAY), back(-2 * 60)];
      expect(items([], agents([session(1, idle()), limitedUntil(first)], [session(2, idle()), limitedUntil(second)]))).toHaveLength(2);
      const gpt = session(2, { ...idle(), model: 'gpt-6.3-astra' });
      const got = items([], agents([session(1, idle()), limitedUntil(first)], [gpt, limitedUntil(first)]));
      expect(got.map(({ says }) => says.split(' account')[0]).sort()).toEqual(['The Claude', 'The OpenAI']);
    });

    it('says so when the provider did not say when it ends', () => {
      const got = items([], agents([session(1, idle()), limitedUntil(null)], [session(2, idle()), limitedUntil(null)]));
      expect(got.map(({ says }) => says)).toEqual(['The Claude account is used up, and the provider did not say until when.']);
    });

    it('when the limit has ended they wait to be told to go on: one thing for all on that account, since the first could', () => {
      const got = items([], agents([session(1, idle(800)), limitedUntil(back(1))], [session(2, idle(700)), limitedUntil(back(30), MATE)], [session(3, { ...idle(700), model: 'gpt-6.3-astra' }), limitedUntil(back(30))]));
      expect(got.map(({ kind, about, word, rest, press, at }) => [kind, about, word, rest, press, at])).toEqual([
        ['go-on', '2 agents', 'Account works again', 'They wait to be told to go on.', 'Tell them to go on', back(30)],
        ['go-on', 'Work 3', 'Account works again', 'It waits to be told to go on.', 'Tell it to go on', back(30)],
      ]);
    });

    it('and that is asked for seven days, and never of other people', () => {
      expect(items([], agents([session(1, idle()), limitedUntil(back(7 * DAY + 1))], [session(2, idle()), limitedUntil(back(1), OTHER)]))).toEqual([]);
    });

    it('refused again after that, it is a new thing with its new end', () => {
      const [first] = items([], agents([session(1, idle()), limitedUntil(back(-60))]));
      const [again] = items([], agents([session(1, idle()), limitedUntil(back(-3 * DAY))]));
      expect(again!.says).not.toBe(first!.says);
      expect([again!.word, again!.press]).toEqual(['Account used up', 'What helps']);
    });

    it('nothing is said of an account where the login failed, or where nobody said why it stopped', () => {
      const [login] = items([], agents([session(1, idle()), (s) => record(s, ME, { stoppedBy: 'login_failed' })]));
      expect([login!.kind, login!.word, login!.press]).toEqual(['broken', 'Login does not work', 'Connect a login']);
      const [crash] = items([], agents(session(2, cutOff)));
      expect([login!, crash!].map(({ says }) => says).join()).not.toMatch(/used up/);
    });

    it('a restart: all that it cut off are told to go on at once', () => {
      const [got, ...none] = items([], agents([session(1, idle()), restarted], [session(2, idle()), restarted], [session(3, idle()), restarted], [session(4, idle()), restarted]));
      expect(none).toEqual([]);
      expect([got!.about, got!.word, got!.press]).toEqual(['4 agents', 'Cut off by a restart', 'Tell them to go on']);
      expect(got!.says).toMatch(/^They came back at \d\d:\d\d and wait to be told to go on\.$/);
    });

    it('those that a restart ended for good, and those of one login', () => {
      const ended = (n: number, endedKind: string) => session(n, { ...cutOff, endedKind, endedAt: back(100 + n) });
      const got = items([], agents(ended(1, 'server_restart'), ended(2, 'server_restart'), ended(3, 'credential_revoked'), ended(4, 'credential_revoked')));
      expect(lines(got)).toEqual([
        ['broken', '2 agents', 'Ended by a restart', 'tm8 was restarted while they worked.', 'Start again'],
        ['broken', '2 agents', 'Login disconnected', 'The Claude login they worked with was disconnected.', 'Connect a login'],
      ]);
    });

    it('a loop that failed every morning is one thing, the last one first', () => {
      const [got] = items([], agents(...[1, 2, 3].map((n) => session(n, { ...cutOff, title: 'Price watch', endedAt: back(n * DAY) }))));
      expect([got!.about, got!.rest, got!.agents.length, got!.id]).toEqual(['Price watch', '3 times', 3, session(1).id]);
    });

    it('two that have finished are two pieces of work, whatever they are called', () => {
      expect(items([], agents(session(1, { ...idle(), ...inReview, title: 'Texts' }), session(2, { ...idle(), ...inReview, title: 'Texts' })))).toHaveLength(2);
    });
  });

  it('holds nothing of other people, and nothing that broke more than seven days ago or was dismissed', () => {
    expect(items([], agents(
      [session(1, { ...cutOff }), (s) => record(s, OTHER)], session(2, { ...cutOff, endedAt: back(7 * DAY + 1) }), session(3, { ...cutOff, outcome: 'stopped' }), [session(4, idle()), limitedUntil(back(-DAY), OTHER)], session(5),
    ))).toEqual([]);
  });

  it('is what is asked, where the agents could not be read', () => {
    expect(items(queue(asked({ entityId: 'task-1', reason: 'Which colour?' })), null)).toHaveLength(1);
  });

  it('the word is not said a second time on the line: "Crashed: out of memory" needs no sentence', () => {
    const [got] = items([], agents(session(1, { ...cutOff, endedKind: 'out_of_memory' })));
    expect([got!.word, got!.rest, got!.says]).toEqual(['Crashed: out of memory', null, 'This server ran out of memory while it worked.']);
  });
});
