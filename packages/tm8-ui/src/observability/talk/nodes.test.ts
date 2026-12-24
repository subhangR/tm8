/** WHO IS A NODE AND WHAT IS A LINE: by name while they are few, by group when they are many, and how it stands between two. */
import { describe, expect, it } from 'vitest';
import type { TalkGroup, TalkParty } from '@tm8/contract';
import { NAMES_MAX, graphOf } from './nodes';
import { AT, conversation, helper, session, short } from './talk.testkit';
import { whoIn } from './words';

const NOW = Date.parse(AT) + 60 * 60_000;
const LEAD = session('Studio · Lead Planner', { model: 'claude-opus-5-6', startedAt: '2026-12-24T08:00:00.000Z' });
const group = (key: string, name: string | null): TalkGroup => ({ key, kind: 'helpers', id: null, name, worksFor: null });
const helpers = (n: number, of: (i: number) => string | null): TalkParty[] => Array.from({ length: n }, (_, i) => helper(`Builder ${i}`, { group: of(i), startedAt: `2026-12-24T08:${String(10 + i)}:00.000Z` }));
const talk = (list: readonly TalkParty[]) => list.map((h, i) => conversation(LEAD, h, [short(LEAD, i), short(h, i + 1)]));
const graph = (list: readonly TalkParty[], pairs = talk(list), groups: TalkGroup[] = []) => graphOf({ pairs, groups, who: whoIn([LEAD, ...list]), me: null, now: NOW });

describe('few agents', () => {
  it('stand there by name and model, in the order they were started', () => {
    const list = helpers(3, () => null);
    const { nodes, ties, folded } = graph(list, talk(list).reverse());
    expect(folded).toBe(false);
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
    const { nodes, ties, folded } = graph(many, talk(many), groups);
    expect(folded).toBe(true);
    expect(nodes.map((n) => [n.key, n.name, n.under])).toEqual([[LEAD.key, 'Studio · Lead Planner', 'Opus 5.6'], ['g0', 'Pump', '6 agents'], ['g1', 'Beds', '6 agents'], ['g2', 'A group without a name', '6 agents']]);
    expect(nodes.map((n) => n.group)).toEqual([null, 'g0', 'g1', 'g2']);
    expect(ties.map((t) => [t.a, t.b])).toEqual(expect.arrayContaining([[LEAD.key, 'g0'], [LEAD.key, 'g1'], [LEAD.key, 'g2']]));
  });
  it('have a line that says the worst of what is behind it, and shows the newest conversation that says so', () => {
    const pairs = talk(many);
    pairs[3] = conversation(LEAD, many[3]!, [short(LEAD, 2, { arrived: 'no' })]);
    pairs[6] = conversation(LEAD, many[6]!, [short(LEAD, 3, { asks: true })]);
    const { ties } = graph(many, pairs, groups);
    expect(ties.find((t) => t.b === 'g0')).toMatchObject({ tone: 'lost', pair: pairs[3] });
    expect(ties.find((t) => t.b === 'g1')).toMatchObject({ tone: 'good' });
  });
  it('have one line for every conversation behind it, not only for the one that a press shows', () => {
    const pairs = talk(many);
    pairs[3] = conversation(LEAD, many[3]!, [short(LEAD, 2, { arrived: 'no' })]);
    const { ties, tieOf } = graph(many, pairs, groups);
    expect(tieOf(pairs[0]!)).toBe(ties.find((t) => t.b === 'g0'));
    expect(tieOf(pairs[0]!)!.pair).toBe(pairs[3]);
  });
  it('leave out what a group says inside itself: a press on the group shows that', () => {
    const inside = conversation(many[0]!, many[3]!, [short(many[0]!, 0)]);
    expect(graph(many, [...talk(many), inside], groups).ties.some((t) => t.a === t.b)).toBe(false);
  });
  it('of one group only are not folded into one node: the busiest stand there by name', () => {
    const same = helpers(NAMES_MAX + 5, () => 'g0');
    const pairs = talk(same); pairs[19] = { ...pairs[19]!, count: 40 };
    const { nodes, folded, more } = graph(same, pairs, [group('g0', 'Pump')]);
    expect(folded).toBe(false);
    expect(nodes).toHaveLength(NAMES_MAX);
    expect(nodes.map((n) => n.key)).toContain(same[19]!.key);
    expect(more).toBe(6);
  });
});
