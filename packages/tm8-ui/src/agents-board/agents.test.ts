/** THE AGENTS WITH THEIR WORDS, out of the board, the server's live processes and their own records: whose question each is, what a row says of it, and in which list it stands. */
import { describe, expect, it } from 'vitest';
import type { BoardSession, EntitySummary } from '@tm8/contract';
import { agentsOf, byWorking, daysOf, endedOf, findIn, nameOf, rowWords, roughly, past, type Agent, type Known } from './agents';
import { ME, NOW, OTHER, ask, back, board, cutOff, failing, finished, pull, record, session, withPull } from './work-board.testkit';

const DAY = 24 * 60;
/** A teammate of the reader, who starts agents for them. */
const MATE = { id: 'a-teammate', ownerMemberId: ME.id };
const task = (status: string) => ({ task: { id: '00000000-0000-4000-9000-000000000099', title: 'Draw the map', status }, tasks: 1 });
const idle = (since = 11) => ({ status: 'idle', statusSince: back(since) }) as const;

interface How extends Partial<Omit<Known, 'recordOf'>> { records?: readonly EntitySummary[]; live?: ReadonlySet<string> | null }
/** The agents as the reader sees them. By default every one that runs has its process here, and its record says that the reader started it. */
function read(sessions: BoardSession[], { records = sessions.map((s) => record(s)), live = new Set(sessions.filter((s) => s.endedAt === null).map((s) => s.id)), ...how }: How = {}): Agent[] {
  const kept = new Map(records.map((r) => [r.id, r]));
  return agentsOf({ board: board(sessions), live, at: NOW }, { recordOf: (s) => kept.get(s.id), viewerId: ME.id, asks: null, memberName: () => null, now: NOW, ...how });
}
const word = (s: BoardSession, how?: How) => { const [a] = read([s], how); return [a!.word.state, a!.word.word]; };

describe('an agent has the word that its three sources give it', () => {
  it('works, rests, is being checked, waits for an answer, or is over', () => {
    expect(word(session(1))).toEqual(['working', 'Working']);
    expect(word(session(1, { status: 'spawning' }))).toEqual(['working', 'Starting']);
    expect(word(session(1, idle()))).toEqual(['idle', 'Idle 11 min']);
    expect(word(session(1, { ...idle(), ask: ask(1), asks: 1 }))).toEqual(['needs-you', 'Has a question']);
    expect(word(session(1, finished))).toEqual(['done', 'Done']);
  });

  it('is only said to work where the server has its process', () => {
    for (const some of [{}, idle()]) {
      expect(word(session(1, some), { live: new Set() })).toEqual(['idle', 'Checking']);
      expect(word(session(1, some), { live: null })).toEqual(['idle', 'Checking']);
    }
    // One that is starting has none yet.
    expect(word(session(1, { status: 'spawning' }), { live: new Set() })).toEqual(['working', 'Starting']);
  });

  it('has finished when its one task waits to be looked at. Of several the board does not say how the others stand, so nothing is claimed', () => {
    expect(word(session(1, { ...idle(), ...task('in_review') }))).toEqual(['needs-you', 'Has finished']);
    expect(word(session(1, { ...idle(), ...task('blocked') }))).toEqual(['needs-you', 'Is blocked']);
    expect(word(session(1, { ...idle(), ...task('working') }))).toEqual(['idle', 'Idle 11 min']);
    expect(word(session(1, { ...idle(), ...task('in_review'), tasks: 2 }))).toEqual(['idle', 'Idle 11 min']);
  });

  it('an answer is known before the board is read again: then it asks nothing any more', () => {
    const asks = session(1, { ...idle(), ask: ask(1), asks: 1 });
    expect(word(asks, { asks: new Set([ask(1).id]) })[1]).toBe('Has a question');
    expect(word(asks, { asks: new Set() })[1]).toBe('Idle 11 min');
    // A question for somebody else is not the reader's, and a request to merge is no question of the agent.
    expect(word(session(1, { ...idle(), ask: ask(1, { person: OTHER }), asks: 1 }))[1]).toBe('Idle 11 min');
    expect(word(session(1, { ...idle(), ask: ask(1, { toMerge: true }), asks: 1 }))[1]).toBe('Idle 11 min');
  });
});

describe('whose question it is', () => {
  const broken = session(1, { ...cutOff, endedAt: back(30) });

  it('a broken one is the question of whoever started it, and not of the person whose teammate did', () => {
    expect(word(broken)).toEqual(['needs-you', 'Crashed']);
    expect(word(broken, { records: [record(broken, OTHER)] })).toEqual(['unfinished', 'Crashed']);
    expect(word(broken, { records: [record(broken, MATE)] })).toEqual(['unfinished', 'Crashed']);
  });

  it('what stopped it from outside is the question of the person behind it, also when their teammate started it', () => {
    const quiet = session(1, idle());
    const limit = { stoppedBy: 'provider_limit', limitEndsAt: back(-3 * DAY) };
    const restart = { stoppedBy: 'restart', cameBackAt: back(4) };
    for (const [state, says] of [[limit, 'Account used up'], [restart, 'Cut off by a restart']] as const) {
      expect(word(quiet, { records: [record(quiet, ME, state)] })).toEqual(['needs-you', says]);
      expect(word(quiet, { records: [record(quiet, MATE, state)] })).toEqual(['needs-you', says]);
      expect(word(quiet, { records: [record(quiet, OTHER, state)] })).toEqual(['idle', says]);
    }
  });

  it('when the records could not be read, a broken one still has its word, and is not counted as the reader’s', () => {
    expect(word(broken, { records: [] })).toEqual(['unfinished', 'Crashed']);
    expect(word(session(1, { ...idle(), ...task('in_review') }), { records: [] })).toEqual(['idle', 'Has finished']);
  });

  it('nobody is asked about one whose place was taken, or that tm8 may still bring back by itself', () => {
    const again = (some: Partial<BoardSession>) => read([broken, session(2, { title: 'Work 1', ...some })])[0]!.word.state;
    expect(again({})).toBe('unfinished');
    expect(again({ ...finished, startedAt: back(20) })).toBe('unfinished');
    // One that was over before it began took nothing over.
    expect(again({ ...finished, startedAt: back(400), endedAt: back(300) })).toBe('needs-you');
    const restarted = (ago: number) => word(session(1, { ...cutOff, endedKind: 'server_restart', endedAt: back(ago) }))[0];
    expect([restarted(59), restarted(61)]).toEqual(['unfinished', 'needs-you']);
  });

  it('says who stopped one: the reader, a member, or its teammate; and nobody where the name is not known', () => {
    const stopped = session(1, { status: 'exited', outcome: 'stopped', endedKind: 'stopped_by_operator', endedAt: back(5) });
    const by = (outcomeBy: string) => word(stopped, { records: [record(stopped, ME, { outcomeBy })], memberName: (id) => (id === OTHER.id ? 'Noor' : null) })[1];
    expect([by(ME.id), by(OTHER.id), by(stopped.teammate!.id), by('somebody')]).toEqual(['Stopped by you', 'Stopped by Noor', 'Stopped by Helper 1', 'Stopped']);
  });
});

describe('a row', () => {
  const words = (s: BoardSession, how?: How, doing?: Parameters<typeof rowWords>[2]) => { const { word: w, rest } = rowWords(read([s], how)[0]!, NOW, doing); return [w, rest]; };

  it('says the step that an agent takes and how many help, and that it works where no step is recorded', () => {
    expect(words(session(1), undefined, { step: { words: 'Run the tests', at: back(1) }, helpers: 2 })).toEqual(['Run the tests', '2 helpers']);
    expect(words(session(1))).toEqual(['Working', null]);
  });

  it('says of a quiet one for whom it waits, or that it was started again, and no more than that', () => {
    const quiet = session(1, idle());
    expect(words(quiet)).toEqual(['Idle', null]);
    expect(words(session(1, { ...idle(), ask: ask(1, { person: OTHER }), asks: 1 }))).toEqual(['Idle', 'Waits for Noor']);
    expect(words(session(1, { ...idle(), ask: ask(1, { person: null }), asks: 1 }))).toEqual(['Idle', 'Waits for anybody here']);
    expect(words(quiet, { records: [record(quiet, ME, { bootPhaseAt: back(12) })] })[1]).toMatch(/^Started again at \d\d:\d\d$/);
    expect(words(quiet, { records: [record(quiet, ME, { stoppedBy: 'provider_limit', limitEndsAt: back(1) })] })).toEqual(['Account works again', 'It waits to be told to go on.']);
  });

  it('says what one that is over left behind', () => {
    expect(words(session(1, { ...finished, ...withPull(pull(1, failing)) }))).toEqual(['Done', 'Its pull request needs a fix']);
    expect(words(session(1, finished))).toEqual(['Done', null]);
    expect(words(session(1, { ...cutOff, endedKind: 'out_of_memory' }))).toEqual(['Crashed: out of memory', null]);
  });

  it('has a name, and an id is none', () => {
    expect(nameOf({ title: '4f8c2a9e-77b1-4e3d-9c2f-a1b0d3e5f6a7' })).toBe('An agent without a name');
    expect(nameOf({ title: 'Fix 4f8c2a9e-77b1-4e3d-9c2f-a1b0d3e5f6a7' })).toBe('Fix');
    expect(nameOf({ title: null })).toBe('An agent without a name');
  });
});

describe('the lists', () => {
  it('what works comes first, the last to start on top, and then what rests', () => {
    const all = read([session(1, { startedAt: back(300) }), session(2, idle(40)), session(3, { startedAt: back(20) }), session(4, idle(5))]);
    expect([...all].sort(byWorking).map((a) => a.name)).toEqual(['Work 3', 'Work 1', 'Work 4', 'Work 2']);
  });

  it('what has ended stands by the day it ended on, the last one first, and what ended before the board’s first day is not here', () => {
    const sessions = [session(1, { ...finished, endedAt: back(DAY + 5) }), session(2, { ...finished, endedAt: back(5) }), session(3, { ...finished, endedAt: back(DAY + 1) }), session(4, { ...finished, endedAt: back(8 * DAY), ...withPull(pull(4)) }), session(5)];
    const ended = endedOf(read(sessions), board(sessions));
    expect(ended.map((a) => a.name)).toEqual(['Work 2', 'Work 3', 'Work 1']);
    expect(daysOf(ended).map((day) => day.agents.length)).toEqual([1, 2]);
  });

  it('are searched by the job, the task, the teammate and the project, each word anywhere', () => {
    const all = read([session(1, { title: 'Draw the map', project: { id: session(9).id, title: 'Atlas' } }), session(2, { ...task('working'), teammate: { id: session(8).id, title: 'Iris' } }), session(3)]);
    const found = (words: string) => findIn(all, words).map((a) => a.name);
    expect([found('map'), found('MAP draw'), found('atlas'), found('iris'), found('map iris'), found('  ')]).toEqual([['Draw the map', 'Work 2'], ['Draw the map', 'Work 2'], ['Draw the map'], ['Work 2'], ['Work 2'], []]);
  });

  it('a time is as rough as it is long', () => {
    expect([20_000, 35 * 60_000, 6 * 3_600_000, 47 * 3_600_000, 3 * 86_400_000].map(roughly)).toEqual(['just now', '35 min', '6 h', '47 h', '3 days']);
    expect([past(NOW - 20_000, NOW), past(NOW - 35 * 60_000, NOW)]).toEqual(['just now', '35 min ago']);
  });
});
