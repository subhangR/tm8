/** WHO IS A NODE AND WHAT IS A LINE: by name while they are few, by group when they are many, and how it stands between two. */
import { describe, expect, it } from 'vitest';
import { talkParty, type TalkGroup, type TalkParty } from '@tm8/contract';
import { NAMES_MAX, graphOf, type Inside } from './nodes';
import { AT, SESSION, conversation, helper, party, session, short } from './talk.testkit';
import { namesIn, whoIn } from './words';

const NOW = Date.parse(AT) + 60 * 60_000;
const NAMES = namesIn([], null);
const LEAD = session('Studio · Lead Planner', { model: 'claude-opus-5-6', startedAt: '2026-12-24T08:00:00.000Z' });
const group = (key: string, name: string | null): TalkGroup => ({ key, kind: 'helpers', id: null, name, worksFor: null });
const helpers = (n: number, of: (i: number) => string | null): TalkParty[] => Array.from({ length: n }, (_, i) => helper(`Builder ${i}`, { group: of(i), startedAt: `2026-12-24T08:${String(10 + i)}:00.000Z` }));
const talk = (list: readonly TalkParty[]) => list.map((h, i) => conversation(LEAD, h, [short(LEAD, i), short(h, i + 1)]));
const graph = (list: readonly TalkParty[], pairs = talk(list), groups: TalkGroup[] = [], inside: Inside = { session: SESSION }) => graphOf({ pairs, groups, who: whoIn([LEAD, ...list]), names: NAMES, now: NOW, inside });

describe('few agents', () => {
  it('stand there by name and model, in the order they were started', () => {
    const list = helpers(3, () => null);
    const { nodes, ties } = graph(list, talk(list).reverse());
    expect(nodes.map((n) => [n.name, n.under])).toEqual([['Studio · Lead Planner', 'Opus 5.6'], ['Builder 0', 'Opus 5.5'], ['Builder 1', 'Opus 5.5'], ['Builder 2', 'Opus 5.5']]);
    expect(ties).toHaveLength(3);
  });
  it('have one line between two, however many conversations they had, and it says how the newest one stands', () => {
    const [one] = helpers(1, () => null);
    const old = conversation(LEAD, one!, [short(LEAD, 0, { arrived: 'no' })]);
    const newest = conversation(one!, LEAD, [short(one!, 50, { asks: true })]);
    const { ties } = graph([one!], [newest, old]);
    expect(ties).toEqual([expect.objectContaining({ a: one!.key, b: LEAD.key, pair: newest, tone: 'wait', says: 'Waits for an answer from Studio · Lead Planner, for 10 min now.' })]);
  });
});

describe(`more than ${NAMES_MAX} agents`, () => {
  const many = helpers(NAMES_MAX + 3, (i) => `g${i % 3}`);
  const groups = [group('g0', 'Pump'), group('g1', 'Beds'), group('g2', null)];

  it('are folded into their groups, and whoever has none stands alone', () => {
    const { nodes, ties } = graph(many, talk(many), groups);
    expect(nodes.map((n) => [n.key, n.name, n.under])).toEqual([[LEAD.key, 'Studio · Lead Planner', 'Opus 5.6'], ['g0', 'Pump', '6 agents'], ['g1', 'Beds', '6 agents'], ['g2', 'A group without a name', '6 agents']]);
    expect(nodes.map((n) => n.into)).toEqual([null, ...['g0', 'g1', 'g2'].map((key) => ({ session: SESSION, group: key }))]);
    expect(ties.map((t) => [t.a, t.b])).toEqual(expect.arrayContaining([[LEAD.key, 'g0'], [LEAD.key, 'g1'], [LEAD.key, 'g2']]));
  });
  it('by name again when somebody is alone in their group', () => {
    const list = [...many, ...helpers(1, () => 'g9')];
    const { nodes, ties } = graph(list, talk(list), [...groups, group('g9', 'Light')]);
    expect(nodes.find((n) => n.key === 'g9')).toEqual({ key: 'g9', name: 'Builder 0', under: 'Opus 5.5', into: null, tone: null });
    expect(ties.find((t) => t.b === 'g9')).toMatchObject({ a: LEAD.key });
  });
  it('have a line that says the worst of what is behind it, and shows the newest conversation that says so', () => {
    const pairs = talk(many);
    pairs[3] = conversation(LEAD, many[3]!, [short(LEAD, 2, { arrived: 'no' })]);
    pairs[6] = conversation(LEAD, many[6]!, [short(LEAD, 3, { asks: true })]);
    const { ties } = graph(many, pairs, groups);
    expect(ties.find((t) => t.b === 'g0')).toMatchObject({ tone: 'lost', pair: pairs[3] });
    expect(ties.find((t) => t.b === 'g1')).toMatchObject({ tone: 'good' });
  });
  it('know in which squares the two of a conversation stand, or in which one', () => {
    const { squaresOf } = graph(many, talk(many), groups);
    expect(squaresOf(conversation(LEAD, many[1]!, [short(LEAD, 0)]))).toEqual([LEAD.key, 'g1']);
    expect(squaresOf(conversation(many[0]!, many[3]!, [short(many[0]!, 0)]))).toEqual(['g0']);
  });
  it('have no line for what a group says inside itself, and its square says when somebody waits there or got nothing', () => {
    const inside = (some: Parameters<typeof short>[2]) => graph(many, [...talk(many), conversation(many[0]!, many[3]!, [short(many[0]!, 0, some)])], groups);
    expect(inside({}).ties.some((t) => t.a === t.b)).toBe(false);
    const tones = (g: ReturnType<typeof inside>) => g.nodes.map((n) => n.tone);
    expect(tones(inside({}))).toEqual([null, null, null, null]);
    expect(tones(inside({ asks: true }))).toEqual([null, 'wait', null, null]);
    expect(tones(inside({ arrived: 'no' }))).toEqual([null, 'lost', null, null]);
  });
  it('of more groups than names have room for: the busiest groups stand there, and of the others the number of their agents', () => {
    const list = helpers(2 * (NAMES_MAX + 4), (i) => `g${Math.floor(i / 2)}`);
    const pairs = talk(list); pairs[37] = { ...pairs[37]!, count: 40 };
    const { nodes, more, ties } = graph(list, pairs, Array.from({ length: NAMES_MAX + 4 }, (_, i) => group(`g${i}`, `Bed ${i}`)));
    expect(nodes).toHaveLength(NAMES_MAX);
    expect(nodes.map((n) => n.name)).toEqual(expect.arrayContaining(['Studio · Lead Planner', 'Bed 18']));
    expect(more).toBe(10);
    expect(ties.every((t) => nodes.some((n) => n.key === t.a) && nodes.some((n) => n.key === t.b))).toBe(true);
  });
  it('inside their group are not folded into it again: the busiest stand there by name', () => {
    const same = helpers(NAMES_MAX + 5, () => 'g0');
    const pairs = talk(same); pairs[19] = { ...pairs[19]!, count: 40 };
    expect(graph(same, pairs, [group('g0', 'Pump')]).nodes.map((n) => n.name)).toEqual(['Studio · Lead Planner', 'Pump']);
    const { nodes, more } = graph(same, pairs, [group('g0', 'Pump')], { session: SESSION, group: 'g0' });
    expect(nodes).toHaveLength(NAMES_MAX);
    expect(nodes.map((n) => n.key)).toContain(same[19]!.key);
    expect(more).toBe(6);
  });
});

describe('a whole Space', () => {
  const id = (n: number) => `01a00000-0000-7000-8000-${String(n).padStart(12, '0')}`;
  /** A session with helpers, in a group of the Space. */
  const team = (n: number, name: string, group: string, size: number): TalkParty[] => {
    const lead = party({ key: talkParty.session(id(n)), kind: 'session', name, group, state: 'at_work' });
    return [lead, ...Array.from({ length: size }, (_, i) => party({ key: talkParty.helper(id(n), `a${i}`), kind: 'helper', name: `${name}, helper ${i}`, group, state: 'at_work' }))];
  };
  const inner = ([lead, ...rest]: TalkParty[]) => rest.map((h, i) => conversation(lead!, h, [short(lead!, i)]));
  const spaceGroup = (key: string, kind: TalkGroup['kind'], name: string): TalkGroup => ({ key, kind, id: null, name, worksFor: null });

  it('leads from a group of one session into that session, where its helpers stand in groups of their own', () => {
    const [garden, desk, shed] = [team(1, 'Garden', `session.${id(1)}`, 46), team(2, 'Desk', `session.${id(2)}`, 0), team(3, 'Shed', `session.${id(3)}`, 0)];
    const all = [...garden, ...desk, ...shed]; const pairs = [...inner(garden), conversation(garden[0]!, desk[0]!, [short(garden[0]!, 1)]), conversation(desk[0]!, shed[0]!, [short(desk[0]!, 1)])];
    const groups = [1, 2, 3].map((n) => spaceGroup(`session.${id(n)}`, 'session', `Work ${n}`));
    const { nodes } = graphOf({ pairs, groups, who: whoIn(all), names: NAMES, now: NOW, inside: {} });
    expect(nodes.map((n) => [n.name, n.under, n.into])).toEqual(expect.arrayContaining([['Work 1', '47 agents', { session: id(1) }], ['Desk', 'Opus 5.5', null], ['Shed', 'Opus 5.5', null]]));
  });
  it('leads from a task on which several sessions work to these sessions, and never to itself', () => {
    const [pump, tank] = [team(1, 'Pump', 'task.1', 12), team(2, 'Tank', 'task.1', 12)]; const other = team(3, 'Desk', 'task.2', 0);
    const all = [...pump, ...tank, ...other]; const pairs = [...inner(pump), ...inner(tank), conversation(pump[0]!, tank[0]!, [short(pump[0]!, 1)]), conversation(pump[0]!, other[0]!, [short(pump[0]!, 1)])];
    const groups = [spaceGroup('task.1', 'task', 'Water'), spaceGroup('task.2', 'task', 'Letters')];
    const of = (inside: { group?: string }) => graphOf({ pairs, groups, who: whoIn(all), names: NAMES, now: NOW, inside }).nodes.map((n) => [n.name, n.under, n.into]);
    expect(of({})).toEqual(expect.arrayContaining([['Water', '26 agents', { group: 'task.1' }], ['Desk', 'Opus 5.5', null]]));
    expect(of({ group: 'task.1' })).toEqual(expect.arrayContaining([['Pump', '13 agents', { session: id(1) }], ['Tank', '13 agents', { session: id(2) }], ['Desk', 'Opus 5.5', null]]));
  });
});
