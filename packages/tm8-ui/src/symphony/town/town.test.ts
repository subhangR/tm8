/** THE TOWN: in which place a task stands, who leads whom and what they are called, and that what has a seat keeps it. */
import { describe, expect, it } from 'vitest';
import type { BoardSession } from '@tm8/contract';
import { NOW, ask, back, finished, pull, session, withPull } from '../../agents-board/work-board.testkit';
import type { SymphonyTask } from '../symphony-model';
import { BEDS, Land } from './land';
import { isActive, Sea } from './sea';
import { KIND, KINDS, kindOfMate, kindOfTitle } from './kinds';
import { workIn } from './TaskList';
import { PLACE, PLACES, percent, standsIn, townOf, whereOf, type Town } from './model';

const tid = (n: number) => `task-${String(n).padStart(4, '0')}`;
const task = (n: number, some: Partial<SymphonyTask> = {}): SymphonyTask => ({
  id: tid(n) as never, title: `Thing ${n}`, parentId: null, status: 'in_progress', activityAt: back(n), session: null, group: 'working', word: 'Working', made: 0, points: { done: 0, of: 0 }, ...some,
});
const on = (n: number, at: number, some: Partial<BoardSession> = {}) => session(n, { task: { id: tid(at), title: '', status: 'in_progress' } as never, ...some });
const town = (tasks: SymphonyTask[], sessions: BoardSession[] = [], some: Partial<Parameters<typeof townOf>[0]> = {}): Town =>
  townOf({ tasks: new Map(tasks.map((t) => [t.id as string, t])), sessions, now: NOW, ...some });
const placeOf = (one: Partial<SymphonyTask>, sessions: BoardSession[] = []) => town([task(1, one)], sessions).spots.get(tid(1))!.place;

describe('where a task stands', () => {
  it.each([
    ['plan', { status: 'open', group: 'resting' }], ['done', { status: 'done', group: 'done' }], ['done', { status: 'cancelled', group: 'done' }], ['review', { status: 'in_review', group: 'look' }], ['review', { group: 'look' }],
  ] as const)('is %s by its state', (place, some) => expect(placeOf(some)).toBe(place));
  it.each([['Research map libraries', 'find'], ['Redesign the empty pages', 'design'], ['Fix the seat map', 'build'], ['Test the sign in', 'test'], ['Write the guide', 'docs'], ['Plan the release', 'plan']] as const)('is where the work in its title is done: %s', (title, place) => expect(placeOf({ title })).toBe(place));
  it('goes by the job of its teammate when the title says nothing, and is built when nobody says anything', () => {
    expect(placeOf({}, [on(1, 1, { teammate: { id: 'a', title: 'Designer' } as never })])).toBe('design');
    expect(placeOf({}, [on(1, 1, { teammate: { id: 'b', title: 'Mira' } as never })])).toBe('build');
  });
  it('waits in review while its pull request is open, and not while that is a draft or was never read', () => {
    expect(placeOf({ title: 'Fix it' }, [on(1, 1, withPull(pull(1)))])).toBe('review');
    expect(placeOf({ title: 'Fix it' }, [on(1, 1, withPull(pull(1, { state: 'draft' })))])).toBe('build');
    expect(placeOf({ title: 'Fix it' }, [on(1, 1, withPull(pull(1, { fetchedAt: null })))])).toBe('build');
  });
});

describe('the desk of a task', () => {
  it.each([
    ['Save trips offline', null], ['Build the login page', 'code'], ['Write the migration for payments', 'code'], ['Fix the seat map', 'fix'], ['Crash on old phones', 'fix'], ['Redesign the empty pages', 'design'], ['Test the new design', 'test'],
    ['Add more tests for refunds', 'test'], ['Fix the flaky e2e test', 'test'], ['Review the pricing page', 'review'], ['Verify refunds', 'review'], ['New checkout page', null], ['Compare map libraries', 'find'], ['Write the guide', 'write'], ['Plan the release', 'plan'], ['Release 2.4', 'ship'],
  ] as const)('goes by the first telling word of its title: %s', (title, kind) => expect(kindOfTitle(title)).toBe(kind));
  it('goes by the job of its teammate where the title says nothing', () => {
    expect(['Designer', 'Tester', 'Reviewer', 'Debugger', 'Backend engineer', 'Researcher', 'Coordinator', 'Writer', 'DevOps', 'Mira', null].map(kindOfMate)).toEqual(['design', 'test', 'review', 'fix', 'code', 'find', 'plan', 'write', 'ship', null, null]);
    const kindAt = (one: Partial<SymphonyTask>, sessions: BoardSession[] = []) => town([task(1, one)], sessions).spots.get(tid(1))!.kind;
    expect(kindAt({}, [on(1, 1, { teammate: { id: 'a', title: 'Designer' } as never })])).toBe('design');
    expect(kindAt({ title: 'Fix it' }, [on(1, 1, { teammate: { id: 'a', title: 'Designer' } as never })])).toBe('fix');
    expect(kindAt({})).toBe('other');
  });
  it('stays the same while the task goes from place to place', () => {
    const spots = [{ status: 'open', group: 'resting' }, {}, { status: 'in_review', group: 'look' }].map((some) => town([task(1, { title: 'Build the login page', ...some } as never)]).spots.get(tid(1))!);
    expect(spots.map(({ place, kind }) => [place, kind])).toEqual([['plan', 'code'], ['build', 'code'], ['review', 'code']]);
  });
  it('is a different one for every kind', () => expect(new Set(KINDS.map((kind) => KIND[kind].thing)).size).toBe(KINDS.length));
});

describe('who is in the town', () => {
  it('shows what works, and not what is over', () => {
    const { agents } = town([task(1), task(2)], [on(1, 1), on(2, 2, finished)]);
    expect([...agents.keys()]).toEqual([session(1).id]);
  });
  it('gives a session without a task of this Space a desk of its own', () => {
    const { spots } = town([], [session(1, { title: 'Look into the crash' })]);
    expect(spots.get(session(1).id)).toMatchObject({ title: 'Look into the crash', task: null, place: 'find' });
  });
  it('says what it does now, and what it asks when it asks', () => {
    const steps = new Map([[session(1).id as string, { step: { words: 'Run the tests', at: back(1) }, helpers: 2 }]]);
    const { agents } = town([task(1), task(2, { group: 'needs' })], [on(1, 1), on(2, 2, { ask: ask(1), asks: 1 })], { doing: steps });
    expect(agents.get(session(1).id)).toMatchObject({ now: 'Run the tests', helpers: 2, mood: 'works' });
    expect(agents.get(session(2).id)).toMatchObject({ now: 'Question 1?', mood: 'asks' });
  });
  it('says how far a task is by its points, or else by its sub-tasks, or not at all', () => {
    const { spots } = town([task(1, { points: { done: 2, of: 5 } }), task(2), task(3, { parentId: tid(2) as never, group: 'done', status: 'done' }), task(4, { parentId: tid(2) as never })]);
    expect(percent(spots.get(tid(1))!.far!)).toBe(40);
    expect(spots.get(tid(2))!.far).toEqual({ done: 1, of: 2, what: 'sub-tasks' });
    expect(spots.get(tid(4))!.far).toBeNull();
  });
});

describe('a team', () => {
  const tasks = [task(1, { title: 'Plan the release' }), task(2, { title: 'Fix a' }), task(3, { title: 'Fix b' }), task(4, { title: 'Test c' })];
  const all = [on(1, 1, { startedAt: back(90) }), on(2, 2, { startedAt: back(80) }), on(3, 3, { startedAt: back(70) }), on(4, 4, { startedAt: back(60) })];
  const by = new Map([2, 3, 4].map((n) => [session(n).id as string, session(1).id as string]));
  it('is who one session started, called after it, where most of their work is', () => {
    const now = town(tasks, all, { launchedBy: by }), [team] = now.teams;
    expect(now.teams).toHaveLength(1);
    expect(team).toMatchObject({ head: session(1).id, kids: [2, 3, 4].map((n) => session(n).id), place: 'build' });
    expect([2, 3, 4].map((n) => now.nicks.get(session(n).id))).toEqual([1, 2, 3].map((n) => `${team!.nick} ${n}`));
    expect(whereOf(now, now.spots.get(tid(4))!)).toBe('build');
    expect(standsIn(now, 'test')).toEqual([]);
  });
  it('keeps its name, and the others keep theirs, when one of it ends', () => {
    const was = town(tasks, all, { launchedBy: by }), now = town(tasks, [all[0]!, { ...all[1]!, ...finished }, all[2]!, all[3]!], { launchedBy: by, before: was });
    expect(now.teams[0]!.nick).toBe(was.teams[0]!.nick);
    expect(now.nicks.get(session(4).id)).toBe(was.nicks.get(session(4).id));
  });
  it('is known by the task above, where nothing says who started it', () => {
    const now = town([task(1), task(2, { parentId: tid(1) as never })], [on(1, 1), on(2, 2)]);
    expect(now.agents.get(session(2).id)!.lead).toBe(session(1).id);
  });
  it('never leads itself, also when the records go round', () => {
    const round = new Map([[session(1).id as string, session(2).id as string], [session(2).id as string, session(1).id as string]]);
    expect([...town(tasks, all, { launchedBy: round }).agents.values()].filter((a) => a.lead)).toHaveLength(1);
  });
  it('has a name of its own, however many there are', () => {
    const many = Array.from({ length: 50 }, (_, n) => [session(2 * n + 10), session(2 * n + 11)] as const);
    const now = town([], many.flat(), { launchedBy: new Map(many.map(([head, kid]) => [kid.id as string, head.id as string])) });
    expect(new Set(now.teams.map((team) => team.nick)).size).toBe(50);
  });
});

describe('the land', () => {
  const mates = Array.from({ length: 60 }, (_, n) => ({ id: `m${n}`, name: `Mate ${n}`, model: null }));
  const big = (n: number): Town => {
    const all = Array.from({ length: n }, (_, i) => on(i, i));
    return town(Array.from({ length: n + 40 }, (_, i) => task(i, i < n ? { title: ['Fix', 'Test', 'Design', 'Research', 'Write', 'Plan'][i % 6]! } : { status: 'done', group: 'done' })), all, { launchedBy: new Map(all.map((s, i) => [s.id as string, i % 12 ? (all[i - (i % 12)]!.id as string) : null])) });
  };
  it('has every place in its own direction, and none of them over another, with a hundred at work', () => {
    const land = new Land();
    land.settle(big(100), mates);
    for (const place of PLACES) { const { x, z } = land.centres[place], [ax, az] = PLACE[place].at; expect(Math.atan2(x, z)).toBeCloseTo(Math.atan2(ax, az), 5); }
    const clash = land.discs.flatMap((a, i) => land.discs.slice(i + 1).filter((b) => Math.hypot(a.x - b.x, a.z - b.z) < (a.r + b.r) * .95));
    expect(clash).toEqual([]);
    expect(land.walkers.size).toBe(100);
    expect(land.resting.length).toBeLessThanOrEqual(BEDS);
    for (const walker of land.walkers.values()) expect(land.shore(walker.x, walker.z)).toBeLessThan(0);
    const at = [...land.walkers.values()].map((w) => `${w.x.toFixed(1)} ${w.z.toFixed(1)}`);
    expect(new Set(at).size).toBe(100);
  });
  it('leaves everything where it is when something is added, and walks what moved to its new place', () => {
    const land = new Land(), tasks = [task(1, { title: 'Fix a' }), task(2, { title: 'Fix b' }), task(3, { title: 'Fix c' })], all = [on(1, 1), on(2, 2), on(3, 3)];
    land.settle(town(tasks, all), []);
    const was = land.spotAt(tid(3));
    land.settle(town([...tasks, task(0, { title: 'Fix z' })], [...all, on(4, 0)]), []);
    expect(land.spotAt(tid(3))).toEqual(was);
    land.settle(town([{ ...tasks[0]!, group: 'done', status: 'done' }, ...tasks.slice(1)], [{ ...all[0]!, ...finished }, ...all.slice(1)]), []);
    expect(land.spotAt(tid(3))).toEqual(was);
    land.settle(town([{ ...tasks[2]!, status: 'in_review', group: 'look' }], [all[2]!]), []);
    const walker = land.walkers.get(session(3).id)!, from = [walker.x, walker.z];
    land.step(.1);
    expect([walker.x, walker.z]).not.toEqual(from);
    for (let n = 0; n < 400; n += 1) land.step(.1);
    expect(land.placeAt(walker.x, walker.z)).toBe('review');
    expect(land.walkers.size).toBe(1);
  });
});

describe('the tasks beside the map', () => {
  it('are those a session works or worked on, what waits for the person first and what is done last', () => {
    const was = session(8, finished);
    const all = workIn(town([
      task(1, { group: 'done', status: 'done', session: was }), task(2, { status: 'open', group: 'resting' }), task(3), task(4, { group: 'look', status: 'in_review', session: was }), task(5, { group: 'needs', status: 'blocked' }),
    ], [on(3, 3)]));
    expect(all.map(({ spot }) => spot.id)).toEqual([tid(5), tid(3), tid(4), tid(1)]);
    expect(all[1]!.agent?.id).toBe(session(3).id);
  });
});

describe('a sea of Spaces', () => {
  const isle = (id: string, tasks: number, agents = 0) => ({ id, name: id, mates: [], town: town(Array.from({ length: tasks }, (_, n) => task(n + 1, { status: 'open', group: 'resting' })), Array.from({ length: agents }, (_, n) => on(n + 1, n + 1))) });
  const apart = (sea: Sea): boolean => sea.isles.every((a) => sea.isles.every((b) => {
    if (a === b) return true;
    const p = sea.boxOf(a.id)!, q = sea.boxOf(b.id)!;
    return p.x1 < q.x0 || q.x1 < p.x0 || p.z1 < q.z0 || q.z1 < p.z0;
  }));
  it('shows a Space where somebody works or asks, or did within a day, and no other', () => {
    const long = back(60 * 30);
    expect(isActive([session(1)], NOW)).toBe(true);
    expect(isActive([session(1, { status: 'idle', statusSince: back(60) })], NOW)).toBe(true);
    expect(isActive([session(1, { status: 'idle', statusSince: long })], NOW)).toBe(false);
    expect(isActive([session(1, { status: 'idle', statusSince: long, ask: ask(1), asks: 1 })], NOW)).toBe(true);
    expect(isActive([session(1, { ...finished, endedAt: back(60) })], NOW)).toBe(true);
    expect(isActive([session(1, { ...finished, endedAt: long, statusSince: long })], NOW)).toBe(false);
    expect(isActive([], NOW)).toBe(false);
  });
  it('gives each an island with water round it, also when there are many, and quickly', () => {
    const sea = new Sea(), from = performance.now();
    sea.settle(Array.from({ length: 24 }, (_, n) => isle(`s${n}`, (n * 7) % 30)));
    expect(sea.isles).toHaveLength(24);
    expect(apart(sea)).toBe(true);
    expect(performance.now() - from).toBeLessThan(4_000);
  });
  it('keeps an island where it is when others come and go, and makes room when one grows', () => {
    const sea = new Sea(), at = (id: string) => { const one = sea.isles.find((i) => i.id === id)!; return [one.x, one.z]; };
    sea.settle([isle('a', 3), isle('b', 3), isle('c', 3)]);
    const was = at('c'), first = at('a');
    sea.settle([isle('a', 3), isle('c', 3), isle('d', 3)]);
    expect(at('c')).toEqual(was);
    sea.settle([isle('a', 28, 24), isle('c', 28, 20), isle('d', 3)]);
    expect(at('a')).toEqual(first);
    expect(apart(sea)).toBe(true);
  });
  it('finds what was picked on the island it is on', () => {
    const sea = new Sea();
    sea.settle([isle('a', 2), { ...isle('b', 0), town: town([task(9, { status: 'open', group: 'resting' })]) }]);
    const found = sea.where(tid(9))!;
    expect(found.isle.id).toBe('b');
    expect(sea.isleAt(found.x, found.z)?.id).toBe('b');
  });
});
