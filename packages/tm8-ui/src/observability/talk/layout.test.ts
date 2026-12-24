/** THE GRAPH: whatever the amounts, no name stands on another, all of it fits, and places stay while more is said. */
import { describe, expect, it } from 'vitest';
import { boxOf, nameLines, placeAgents, type Tie } from './layout';

const tie = (a: string, b: string): Tie => ({ a, b });
/** One lead with this many helpers, and some helpers that write to each other. */
const star = (helpers: number, direct: [number, number][] = []) => ({
  keys: ['lead', ...Array.from({ length: helpers }, (_, i) => `h${i}`)],
  ties: [...Array.from({ length: helpers }, (_, i) => tie('lead', `h${i}`)), ...direct.map(([i, j]) => tie(`h${i}`, `h${j}`))],
});
/** Names of one, two and three lines, and the model under each. */
const mixed = (key: string): number => (key === 'lead' ? 3 : 2 + (Number(key.slice(1)) % 3));
type Placed = ReturnType<typeof placeAgents>;
const boxes = ({ spots }: Placed, lines = mixed) => [...spots].map(([key, spot]) => ({ key, ...boxOf(spot, lines(key)) }));
const touch = (a: ReturnType<typeof boxes>[number], b: ReturnType<typeof boxes>[number]) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

describe.each([358, 460, 640])('at %i pixels', (width) => {
  it.each([
    ...[1, 2, 3, 4, 5, 8, 11, 14].map((n) => [n, 0] as const),
    // Without a line to anybody: by themselves, and after a drawing.
    ...[1, 2, 4, 14, 15].map((n) => [0, n] as const), [3, 1], [5, 9], [11, 3], [1, 13],
  ])('a lead and %i helpers, and %i without a line, fit, and no name touches another', (n, alone) => {
    for (const lines of [mixed, () => 4]) {
      const { keys, ties } = star(n, n > 3 ? [[1, 2]] : []);
      if (n === 0) keys.pop();
      keys.push(...Array.from({ length: alone }, (_, i) => `h${100 + i}`));
      const placed = placeAgents(keys, ties, width, lines);
      const all = boxes(placed, lines);
      expect(all).toHaveLength(keys.length);
      for (const box of all) {
        expect(box.left, box.key).toBeGreaterThanOrEqual(0);
        expect(box.right, box.key).toBeLessThanOrEqual(width);
        expect(box.top, box.key).toBeGreaterThanOrEqual(0);
        expect(box.bottom, box.key).toBeLessThanOrEqual(placed.height);
      }
      for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) expect(touch(a, b), `${a.key} and ${b.key}`).toBe(false);
    }
  });
});

describe('who stands where', () => {
  it('puts the one with the most partners in the middle, and those who talk to nobody else of them in a drawing of their own', () => {
    const { spots } = placeAgents(['h7', 'h8', 'lead', 'h0', 'h1', 'h2'], [tie('h7', 'h8'), tie('lead', 'h0'), tie('lead', 'h1'), tie('lead', 'h2')], 358, mixed);
    expect([...spots].filter(([, s]) => s.hub).map(([key]) => key)).toEqual(['lead']);
    const bottom = Math.max(...['lead', 'h0', 'h1', 'h2'].map((k) => boxOf(spots.get(k)!, mixed(k)).bottom));
    expect(spots.get('h7')!.y).toBe(spots.get('h8')!.y);
    expect(boxOf(spots.get('h7')!, 4).top).toBeGreaterThan(bottom);
  });
  it('puts those without a line beside each other in the order they were started, so that fifteen are not three screens of a phone', () => {
    const keys = Array.from({ length: 15 }, (_, i) => `h${i}`);
    // Five rows of three: with a name of one line, and with the longest, each with the line under it. In one column it would be three times that.
    expect([2, 4].map((n) => placeAgents(keys, [], 358, () => n).height)).toEqual([335, 465]);
    const { spots } = placeAgents(keys, [], 358, mixed);
    expect([...spots].sort(([, p], [, q]) => p.y - q.y || p.x - q.x).map(([key]) => key)).toEqual(keys);
  });
  it('puts two helpers who write to each other side by side', () => {
    const { keys, ties } = star(8, [[1, 6]]);
    const { spots } = placeAgents(keys, ties, 358, mixed);
    const [a, b] = [spots.get('h1')!, spots.get('h6')!];
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(110);
  });
  it('writes over an agent above the lead and under one below it, so that no line runs through its own name', () => {
    const { keys, ties } = star(11);
    const { spots } = placeAgents(keys, ties, 358, mixed);
    const hub = spots.get('lead')!;
    for (const [key, s] of spots) if (key !== 'lead') expect(s.up, key).toBe(s.y < hub.y);
  });
  it('is empty for nobody, and shows one alone', () => {
    expect(placeAgents([], [], 358, mixed)).toEqual({ height: 0, spots: new Map() });
    expect(placeAgents(['h1'], [], 358, mixed).spots.get('h1')).toMatchObject({ x: 179, hub: false });
  });
});

describe('a name on the graph', () => {
  it('has three lines, broken at a space, and ends in … when it is longer', () => {
    expect(nameLines('Bookkeeper')).toEqual(['Bookkeeper']);
    expect(nameLines('Builder: pump control')).toEqual(['Builder: pump', 'control']);
    expect(nameLines('Reviewer: everything that happens at night')).toEqual(['Reviewer:', 'everything that', 'happens at night']);
    expect(nameLines('Reviewer: everything that happens at night, twice')).toEqual(['Reviewer:', 'everything that', 'happens at…']);
    expect(nameLines('Unbreakablenamewithoutaspace')).toEqual(['Unbreakablename…']);
    for (const name of ['Garden plan as wished: what waits and how far each bed is', 'A', 'Two words', 'x '.repeat(80)]) for (const line of nameLines(name)) expect(line.length).toBeLessThanOrEqual(16);
  });
});
