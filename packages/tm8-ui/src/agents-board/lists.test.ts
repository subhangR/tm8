/** THE LISTS OF THE AGENTS: an agent stands in one of them, and Home and the page of the agents read the same ones. */
import { describe, expect, it } from 'vitest';
import type { BoardSession, EntitySummary } from '@tm8/contract';
import { needsYouItems } from '../attention/needs-you-items';
import { agentsOf } from './agents';
import { listsOf } from './lists';
import { ME, NOW, OTHER, back, board, cutOff, finished, record, session } from './work-board.testkit';

const DAY = 24 * 60;
const MATE = { id: 'a-teammate', ownerMemberId: ME.id };
type Of = [BoardSession, (s: BoardSession) => EntitySummary];
const of = (who: Parameters<typeof record>[1], state?: object) => (s: BoardSession) => record(s, who, state);

/** The lists as the reader sees them. `ended`: how many the board says have ended, where that is more than it has rows for. */
function lists(some: (BoardSession | Of)[], ended?: number) {
  const pairs = some.map((one): Of => (Array.isArray(one) ? one : [one, of(ME)]));
  const kept = new Map(pairs.map(([s, how]) => [s.id, how(s)]));
  const sessions = pairs.map(([s]) => s);
  const read = board(sessions, ended === undefined ? {} : { ended });
  const agents = agentsOf({ board: read, live: new Set(sessions.map((s) => s.id)), at: NOW }, { recordOf: (s) => kept.get(s.id), viewerId: ME.id, asks: null, memberName: () => null, now: NOW });
  return listsOf(agents, needsYouItems([], agents, NOW), read);
}
const names = (agents: readonly { name: string }[]) => agents.map(({ name }) => name);

describe('the lists', () => {
  const some = (): (BoardSession | Of)[] => [
    session(1), session(2, { ...cutOff, title: 'Mine' }), [session(3, { ...cutOff, endedKind: 'out_of_memory', endedAt: back(9), title: 'Of Noor' }), of(OTHER)], [session(4, { ...cutOff, endedAt: back(90), title: 'Of a teammate' }), of(MATE)],
    session(5, finished), session(6, { status: 'idle', statusSince: back(5) }),
  ];

  it('hold each agent once: what broke and is the reader’s to answer needs them, and is in no other list and no other number', () => {
    const got = lists(some());
    expect([got.needs.map(({ about }) => about), names(got.working), names(got.ended), names(got.broken)]).toEqual([['Mine'], ['Work 1', 'Work 6'], ['Of Noor', 'Of a teammate', 'Work 5'], ['Of Noor', 'Of a teammate']]);
    expect(got.endedCount).toBe(3);
    // Whoever asks for what broke, and nothing else, gets all of it.
    expect([names(got.faults), got.faultsCount]).toEqual([['Of Noor', 'Mine', 'Of a teammate'], 3]);
  });

  it('what broke is every end that is a fault, also one with its work still open', () => {
    const ends = ['crashed', 'out_of_memory', 'lost', 'credential_revoked', 'server_restart'].map((endedKind, i): Of => [session(i + 1, { ...cutOff, endedKind, endedAt: back(120 + i) }), of(OTHER)]);
    const open: Of = [session(9, { status: 'exited', endedKind: 'exited_clean', endedAt: back(200), task: { id: session(90).id, title: 'A task', status: 'working' }, tasks: 1 }), of(OTHER)];
    const limited: Of = [session(10, { ...cutOff, endedAt: back(210) }), of(OTHER, { stoppedBy: 'provider_limit', limitEndsAt: back(-DAY) })];
    expect(lists([...ends, open, limited]).broken.map(({ word }) => word.word)).toEqual(['Crashed', 'Crashed: out of memory', 'Lost', 'Login disconnected', 'Ended by a restart', 'Ended, work still open', 'Account used up']);
  });

  it('and none that a person stopped, none that is done, and none whose work another agent took over', () => {
    const got = lists([
      session(1, finished), session(2, { ...cutOff, outcome: 'stopped' }), [session(3, { ...cutOff, title: 'Taken over' }), of(OTHER)], session(4, { title: 'Taken over' }),
    ]);
    expect([names(got.ended).sort(), got.broken]).toEqual([['Taken over', 'Work 1', 'Work 2'], []]);
  });

  it('when more have ended than the board has rows for, that number stands, and how many of them broke is not known', () => {
    const got = lists(some(), 340);
    expect([got.endedCount, got.faultsCount, names(got.broken)]).toEqual([339, null, ['Of Noor', 'Of a teammate']]);
  });
});
