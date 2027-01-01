/** THE TOWN: in which place a task stands, who leads whom and what they are called, and that what has a seat keeps it. */
import { describe, expect, it } from 'vitest';
import type { BoardSession } from '@tm8/contract';
import { ME, NOW, OTHER, ask, back, checking, cutOff, failing, finished, pull, session, withPull } from '../../agents-board/work-board.testkit';
import type { SymphonyTask } from '../symphony-model';
import { BEDS, Land } from './land';
import { isActive, Sea } from './sea';
import { KIND, KINDS, kindOfMate, kindOfTitle } from './kinds';
import { workIn } from './TaskList';
import { PLACE, PLACES, standsIn, townOf, whereOf, type Town } from './model';
import { dropOf, flightAt, lieOn, PLATFORM } from './camp';
import { clockOf, NO_EXTRAS, type Extras, type Letter } from './extras';
import { roleOf } from './roles';
import { signOf } from './signs';
import { farWords, isLate, restOf, restWords } from './status';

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
    ['plan', { status: 'open', group: 'resting' }], ['done', { status: 'done', group: 'done' }], ['review', { status: 'in_review', group: 'look' }], ['review', { group: 'look' }],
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
  it('is the bot of its teammate: the one that was picked or its name says, on the model it runs on, and a plain one without a teammate', () => {
    const who = { id: 'a', title: 'Reviewer' } as never, look = (some: Partial<BoardSession>, looks?: Parameters<typeof townOf>[0]['looks']) => town([task(1)], [on(1, 1, some)], { looks }).agents.get(session(1).id)!.look;
    expect(look({ teammate: who, model: 'claude-opus-5-5' })).toEqual({ job: 'reviewer', company: 'claude', tier: 3 });
    const known = new Map([['a', { name: 'Reviewer', model: 'claude-haiku-5-5', avatar: 'bot:designer' }]]);
    expect(look({ teammate: who, model: 'claude-opus-5-5' }, known)).toEqual({ job: 'designer', company: 'claude', tier: 3 });
    expect(look({ teammate: who, model: null }, known)).toEqual({ job: 'designer', company: 'claude', tier: 1 });
    expect(look({ teammate: null, model: 'claude-opus-5-5' })).toEqual({ job: 'plain', company: 'claude', tier: 3 });
  });
  it('says how far a task is by its points, or else by its sub-tasks, or not at all', () => {
    const { spots } = town([task(1, { points: { done: 2, of: 5 } }), task(2), task(3, { parentId: tid(2) as never, group: 'done', status: 'done' }), task(4, { parentId: tid(2) as never })]);
    expect(spots.get(tid(1))!.far).toMatchObject({ percent: 40, points: { done: 2, of: 5 } });
    expect(spots.get(tid(2))!.far).toEqual({ percent: 50, points: null, kids: { done: 1, of: 2 } });
    expect(spots.get(tid(4))!.far).toBeNull();
  });
});

describe('the status of a task and of its agent', () => {
  const at = (one: Partial<SymphonyTask>, sessions: BoardSession[] = [], some: Partial<Parameters<typeof townOf>[0]> = {}) => { const now = town([task(1, one), task(2)], sessions, some); return { spot: now.spots.get(tid(1))!, agent: now.agents.get(session(1).id) }; };
  const idle = { status: 'idle', statusSince: back(12) } as const;
  it('are two: the desk says how the task is, whoever is at it', () => {
    expect(at({ status: 'open', group: 'resting' }).spot.state).toBe('todo');
    expect(at({ status: 'open', group: 'working' }, [on(1, 1)]).spot.state).toBe('started');
    expect(at({ status: 'in_progress', group: 'resting' }).spot).toMatchObject({ state: 'started', agents: [], broke: null });
    expect(at({ status: 'in_review', group: 'look' }).spot.state).toBe('review');
    expect(at({}, [on(1, 1, idle)])).toMatchObject({ spot: { state: 'started' }, agent: { mood: 'quiet', word: 'Quiet for 12 min' } });
  });
  it('has a lock where the task is blocked or waits for another one, and that is no question', () => {
    const waits = at({ group: 'needs', waitsFor: [{ id: tid(2), title: 'Thing 2' }] }, [on(1, 1)]).spot;
    expect([waits.state, waits.asks, signOf(waits)]).toEqual(['blocked', false, 'lock']);
    expect(at({ status: 'blocked', group: 'needs' }).spot).toMatchObject({ state: 'blocked', asks: false });
  });
  it('leaves out what was called off', () => expect(town([task(1, { status: 'cancelled', group: 'done' })]).spots.size).toBe(0));
  it('asks the person who looks, and says whom it asks where that is somebody else', () => {
    const asks = (person: typeof ME | null) => at({}, [on(1, 1, { ask: ask(1, { person }), asks: 1 })], { me: ME.id });
    expect(asks(ME)).toMatchObject({ spot: { asks: true }, agent: { mood: 'asks', word: 'Waits for you', asksYou: true } });
    expect(asks(null).agent!.asksYou).toBe(true);
    expect(asks(OTHER)).toMatchObject({ spot: { asks: false }, agent: { mood: 'asks', word: `Waits for ${OTHER.title}`, asksYou: false } });
    expect(at({ asks: [{ person: OTHER.id, name: null }] }, [], { me: ME.id }).spot.asks).toBe(false);
    expect(at({ asks: [{ person: ME.id, name: null }] }, [], { me: ME.id }).spot.asks).toBe(true);
  });
  it('tells a quiet one that waits for others or for checks from one that is only quiet', () => {
    const now = town([task(1), task(2, { parentId: tid(1) as never })], [on(1, 1, idle), on(2, 2)]);
    expect(now.agents.get(session(1).id)).toMatchObject({ mood: 'waits', word: 'Waits for its helper' });
    expect(at({}, [on(1, 1, { ...idle, ...withPull(pull(1, checking)) })]).agent).toMatchObject({ mood: 'waits', word: 'Waits for checks' });
  });
  it('shows one that broke off at its desk, until somebody works there again', () => {
    const cut = on(1, 1, cutOff);
    expect(at({ group: 'resting' }, [cut]).spot).toMatchObject({ agents: [], broke: { id: session(1).id, mood: 'broke', word: 'Broke off: it crashed' } });
    expect(at({}, [cut, on(2, 1)]).spot.broke).toBeNull();
    expect(at({ status: 'done', group: 'done' }, [cut]).spot.broke).toBeNull();
    expect(at({ group: 'resting' }, [on(1, 1, finished)]).spot.broke).toBeNull();
    const land = new Land();
    land.settle(town([task(1)], [on(1, 1)]), []);
    expect(land.walkers.size).toBe(1);
    land.settle(town([task(1, { group: 'resting' })], [cut]), []);
    expect(land.walkers.size).toBe(0);
  });
  it('has its pull request beside it as a parcel', () => {
    const parcel = (some: object) => at({}, [on(1, 1, withPull(pull(1, some)))]).spot.pull?.state ?? null;
    expect([parcel({}), parcel(failing), parcel(checking), parcel({ state: 'draft' }), parcel({ state: 'merged' })]).toEqual(['ready', 'fix', 'checks', 'plain', null]);
  });
});

describe('how far a task is, and how long the rest takes', () => {
  it("goes by tm8's own count where the server has it, and says nothing where nothing can be counted", () => {
    const far = (some: Partial<SymphonyTask>) => town([task(1, some)]).spots.get(tid(1))!.far;
    expect(far({ points: { done: 1, of: 2 }, share: { percent: 31, kids: 4, kidsDone: 1 } })).toEqual({ percent: 31, points: { done: 1, of: 2 }, kids: { done: 1, of: 4 } });
    expect(farWords(far({ points: { done: 1, of: 2 }, share: { percent: 31, kids: 4, kidsDone: 1 } })!)).toBe('1 of 2 points, 1 of 4 sub-tasks');
    expect(far({ share: { percent: null, kids: 0, kidsDone: 0 } })).toBeNull();
  });
  const MIN = 60_000, from = NOW - 60 * MIN;
  it('takes its pace from when its points were ticked', () => {
    const six = Array.from({ length: 6 }, (_, n) => from + (n + 1) * 10 * MIN);
    expect(restOf(six, { startedAt: from, open: 2, now: NOW })).toBe(20 * MIN);
    expect(restOf(six, { startedAt: from, open: 2, now: NOW + 5 * MIN })).toBe(15 * MIN);
  });
  it('gives no guess with fewer than two ticks, with all at once, or when it already takes longer', () => {
    expect(restOf([from + MIN], { startedAt: from, open: 2, now: NOW })).toBeNull();
    expect(restOf([NOW, NOW, NOW], { startedAt: from, open: 2, now: NOW })).toBeNull();
    expect(restOf([from + MIN, from + 3 * MIN], { startedAt: from, open: 1, now: NOW })).toBeNull();
    expect(restOf([from - 9 * MIN, from - 5 * MIN], { startedAt: from, open: 1, now: NOW })).toBeNull();
  });
  it('is never said exactly', () => expect([4.2, 23, 58, 95, 240].map((n) => restWords(n * MIN))).toEqual(['about 5 min left', 'about 25 min left', 'about 1 h left', 'about 1½ h left', 'about 4 h left']));
  it('is late after its day, or when the rest takes longer than that', () => {
    expect(isLate('2020-01-01', null, NOW)).toBe(true);
    expect(isLate(new Date(NOW + 30 * MIN).toISOString(), 20 * MIN, NOW)).toBe(false);
    expect(isLate(new Date(NOW + 30 * MIN).toISOString(), 40 * MIN, NOW)).toBe(true);
    expect(isLate(null, 40 * MIN, NOW)).toBe(false);
  });
});

describe('what stands by the camp', () => {
  const thing = (n: number, kind = 'doc') => ({ id: `new-${n}`, kind, title: `New ${n}`, createdAt: back(n) }) as never;
  const loop = (some: object = {}) => ({ id: 'loop', kind: 'loop', state: { kind: 'loop', enabled: true, pausedUntil: null, lastError: null, ...some } }) as never;
  const land = () => { const one = new Land(); one.settle(town([task(1), task(2, { parentId: tid(1) as never })], [on(1, 1), on(2, 2)]), []); return one; };
  const extras = (some: Partial<Extras>): Extras => ({ ...NO_EXTRAS, ...some });
  it('is a pile of what is new, at most twelve of each kind, the newest on top', () => {
    const one = land();
    one.dress(extras({ fresh: [...Array.from({ length: 20 }, (_, n) => thing(n)), thing(90, 'artifact'), thing(91, 'pull_request')] }), NOW);
    expect(one.pile.filter((it) => it.what === 'papers')).toHaveLength(12);
    expect(one.pile.filter((it) => it.what === 'papers').at(-1)!.id).toBe('new-0');
    for (const it of one.pile) { const { x, z } = lieOn(it); expect(Math.abs(x)).toBeLessThan(PLATFORM.w / 2); expect(Math.abs(z)).toBeLessThan(PLATFORM.d / 2); }
  });
  it('drops what comes, and what is opened flies to where it belongs', () => {
    const one = land();
    one.dress(extras({ fresh: [thing(1), thing(2, 'pull_request')] }), NOW);
    expect(one.pile.every((it) => dropOf(it.age) === 0)).toBe(true);
    one.dress(extras({ fresh: [thing(0), thing(1)] }), NOW);
    expect(dropOf(one.pile.find((it) => it.id === 'new-0')!.age)).toBeGreaterThan(1);
    expect(one.flights).toMatchObject([{ what: 'box', to: [one.centres.review.x, one.centres.review.z] }]);
    for (let n = 0; n < 40; n += 1) one.step(.1);
    expect(one.flights).toEqual([]);
    expect(flightAt({ what: 'box', from: [0, 0], to: [4, 2], t: 1 })).toMatchObject({ x: 4, z: 2 });
  });
  it('is a mailbox for a coordinator, with the letters it has not taken and a flag after ten minutes', () => {
    const one = land(), head = session(1).id as string, letter = (n: number, minutes: number): Letter => ({ id: `l${n}`, at: NOW - minutes * 60_000, from: session(2).id, name: 'Mira', words: 'Done', purpose: null });
    expect(one.mailboxAt(head)).not.toBeNull();
    one.dress(extras({ mail: new Map([[head, [letter(1, 3)]]]) }), NOW);
    expect(one.mailOf(head, NOW)).toEqual({ letters: 1, long: false });
    expect(one.flights).toEqual([]);
    one.dress(extras({ mail: new Map([[head, [letter(2, 0), letter(1, 11)]]]) }), NOW);
    expect(one.mailOf(head, NOW)).toEqual({ letters: 2, long: true });
    expect(one.flights).toMatchObject([{ what: 'letter', to: one.mailboxAt(head) }]);
  });
  it('is a clock where work starts by itself, and it says when a run failed', () => {
    expect([clockOf([], NOW), clockOf([loop()], NOW), clockOf([loop({ enabled: false })], NOW), clockOf([loop(), loop({ lastError: 'timed out' })], NOW), clockOf([loop({ enabled: false, lastError: 'timed out' }), loop()], NOW)]).toEqual([null, 'on', 'off', 'failed', 'on']);
  });
  it('counts what is not started under a coordinator', () => {
    const now = town([task(1), task(2, { parentId: tid(1) as never }), task(3, { parentId: tid(1) as never, status: 'open', group: 'resting' })], [on(1, 1), on(2, 2)]);
    expect(now.teams[0]!.todo).toBe(1);
  });
});

describe('who stands at no ordinary desk', () => {
  const ROLE = (n: number, name: string, some: object = {}) => session(n, { task: null, title: name, teammate: { id: `mate-${name}`, title: name }, ...some });
  const mates = ['Dispatcher', 'Helper', 'Dreamer', 'Worker'].map((name) => ({ id: `mate-${name}`, name, model: null, mode: name === 'Dispatcher' ? 'dispatcher' : 'worker' }));
  it('is known by its name, and a dispatcher by what tm8 calls it', () => {
    expect(['Dispatcher', 'TM8 Helper', 'Tax advisor', 'Dreamer', 'Coordinator', 'Worker', null].map((name) => roleOf(name))).toEqual(['dispatcher', 'advisor', 'advisor', 'dreamer', null, null, null]);
    expect(roleOf('Front desk', 'dispatcher')).toBe('dispatcher');
  });
  it('a dispatcher is at the post office, and who it sent out is on its own and no team of it', () => {
    const post = ROLE(1, 'Dispatcher'), now = town([task(1), task(2)], [post, on(2, 1), on(3, 2)], { launchedBy: new Map([[session(2).id, post.id], [session(3).id, post.id]]) });
    expect(now.teams).toEqual([]);
    expect(now.spots.get(post.id)!.seat).toBe('post');
    expect([...now.agents.values()].map((one) => one.by)).toEqual([null, post.id, post.id]);
    expect(PLACES.flatMap((place) => standsIn(now, place)).map((spot) => spot.id)).not.toContain(post.id);
    const land = new Land();
    land.settle(now, mates);
    expect(land.post).toBe('open');
    const at = land.walkers.get(post.id)!, [x, z] = land.postAt();
    expect(Math.hypot(at.x - x, at.z - z)).toBeLessThan(.2);
    expect(land.sentBy(post.id)).toHaveLength(2);
    expect(land.sentBy(session(2).id)).toEqual([]);
  });
  it('is on no round, also when a coordinator started it', () => {
    const post = ROLE(3, 'Dispatcher'), now = town([task(1), task(2)], [on(1, 1), on(2, 2), post], { launchedBy: new Map([[session(2).id, session(1).id], [post.id, session(1).id]]) });
    expect(now.teams[0]!.kids).toEqual([session(2).id]);
  });
  it('the post office is shut while no dispatcher works, and not there where the Space has none', () => {
    const land = new Land(), none = new Land();
    land.settle(town([task(1)]), mates);
    none.settle(town([task(1)]), mates.slice(1));
    expect([land.post, none.post]).toEqual(['shut', null]);
  });
  it('the post office is clear of the camp, of the ways and of every place', () => {
    for (const many of [1, 20, 60]) {
      const land = new Land(), all = Array.from({ length: many }, (_, n) => n + 1);
      land.settle(town(all.map((n) => task(n)), all.map((n) => on(n, n))), Array.from({ length: many }, (_, n) => ({ ...mates[0]!, id: `m${n}` })));
      const [x, z] = land.postAt();
      expect(Math.hypot(x, z)).toBeGreaterThan(land.camp + 2);
      expect(Math.abs(z)).toBeGreaterThan(3.5);
      for (const disc of land.discs) expect(Math.hypot(x - disc.x, z - disc.z)).toBeGreaterThan(disc.r + 2);
    }
  });
  it('an advisor sits beside the one that started it, on the edge of its round, and counts as no hand of it', () => {
    const helper = ROLE(4, 'Helper'), by = new Map([[session(2).id, session(1).id], [session(3).id, session(1).id], [helper.id, session(1).id]]);
    const now = town([task(1), task(2), task(3)], [on(1, 1), on(2, 2), on(3, 3), helper], { launchedBy: by });
    expect(now.teams[0]!.kids).toHaveLength(2);
    expect(now.agents.get(helper.id)).toMatchObject({ role: 'advisor', lead: null, beside: session(1).id });
    const land = new Land();
    land.settle(now, mates);
    const stool = land.stools.get(helper.id)!, round = land.roundAt(session(1).id)!;
    expect(stool.round).toBe(session(1).id);
    expect(Math.hypot(stool.at[0] - round.x, stool.at[1] - round.z)).toBeCloseTo(round.r - 1);
    for (const { x, z } of land.desks()) expect(Math.hypot(stool.at[0] - x, stool.at[1] - z)).toBeGreaterThan(1.8);
    expect(land.seatOf(land.walkers.get(helper.id)!)).toBeGreaterThan(0);
  });
  it('or beside whom it talked with last, and by the fire while it talked with nobody', () => {
    const helper = ROLE(4, 'Helper'), talk = (b: string, at: string) => ({ a: helper.id, b, at }) as never;
    const beside = (said?: never[]) => town([task(1), task(2)], [on(1, 1), on(2, 2), helper], { said }).agents.get(helper.id)!.beside;
    expect(beside([talk(session(1).id, back(9)), talk(session(2).id, back(3))])).toBe(session(2).id);
    expect(beside()).toBeNull();
    const land = new Land();
    land.settle(town([task(1)], [helper]), mates);
    expect(Math.hypot(...land.stools.get(helper.id)!.at)).toBeLessThan(land.camp);
  });
  it('with work of its own it has a desk like everybody', () => {
    expect(town([], [ROLE(4, 'Helper', { title: 'Fix the sign in' })]).spots.get(session(4).id)!.seat).toBe('desk');
    expect(town([task(1)], [session(1, { task: { id: tid(1), title: 'Thing 1', status: 'in_progress' } as never, teammate: { id: 'h', title: 'Helper' } })]).spots.get(tid(1))!.seat).toBe('desk');
  });
  it('the dreamer is at a desk in the Library, with a task or without, until its work is to be looked at', () => {
    const mate = { id: 'mate-Dreamer', title: 'Dreamer' }, at = (status: string, group: string) => town([task(1, { title: 'Tidy up', status, group } as never)], [on(1, 1, { teammate: mate })]).spots.get(tid(1))!;
    expect(at('in_progress', 'working')).toMatchObject({ seat: 'memories', place: 'docs' });
    expect(at('in_review', 'look').place).toBe('review');
    const alone = ROLE(1, 'Dreamer'), now = town([], [alone]);
    expect(standsIn(now, 'docs').map((spot) => spot.id)).toEqual([alone.id]);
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
    const many = Array.from({ length: 50 }, (_, n) => [session(2 * n + 10, { teammate: null }), session(2 * n + 11, { teammate: null })] as const);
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
    expect(land.resting[0]!.look).toEqual({ job: 'worker', company: 'other', tier: 2 });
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
