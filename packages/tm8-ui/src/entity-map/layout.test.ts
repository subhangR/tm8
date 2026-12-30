import { describe, expect, it } from 'vitest';
import type { EntitySummary } from '@tm8/contract';
import { ancestorsOf, layoutMap, NODE_H, subtreeOf } from './layout';

const row = (id: string, parentId: string | null = null, over: Partial<EntitySummary> = {}) =>
  ({ id, title: id, parentId, position: 0, deletedAt: null, ...over }) as unknown as EntitySummary;
const none = new Set<string>();
const byId = (rows: EntitySummary[]) => new Map(rows.map((r) => [r.id as string, r]));

describe('layoutMap', () => {
  const team = [row('base'), row('a', 'base'), row('b', 'base'), row('leaf', 'a'), row('alone')];

  it('puts each entity one column right of what it builds on, and joins the two', () => {
    const map = layoutMap(team, none, 1200);
    const at = new Map(map.nodes.map((n) => [n.row.id as string, n]));
    expect([at.get('base')!.depth, at.get('a')!.depth, at.get('leaf')!.depth]).toEqual([0, 1, 2]);
    expect(at.get('a')!.x).toBeGreaterThan(at.get('base')!.x + map.nodeW);
    expect(map.wires.map((w) => `${w.parentId}>${w.childId}`).sort()).toEqual(['a>leaf', 'base>a', 'base>b']);
  });

  it('keeps an entity with no links apart from the graph', () => {
    const map = layoutMap(team, none, 1200);
    expect(map.loose.map((r) => r.id)).toEqual(['alone']);
    expect(map.nodes.some((n) => n.row.id === 'alone')).toBe(false);
  });

  it('never overlaps two boxes, at a phone’s width or a laptop’s', () => {
    for (const width of [0, 360, 1200]) {
      const { nodes, nodeW } = layoutMap(team, none, width);
      for (const a of nodes) for (const b of nodes) {
        if (a === b) continue;
        expect(Math.abs(a.x - b.x) >= nodeW || Math.abs(a.y - b.y) >= NODE_H).toBe(true);
      }
    }
  });

  it('folds what builds on a node and still counts it', () => {
    const map = layoutMap(team, new Set(['base']), 1200);
    expect(map.nodes.map((n) => [n.row.id, n.children])).toEqual([['base', 2]]);
  });

  it('loses no row to a missing parent, and none to a parent loop', () => {
    const rows = [row('orphan', 'gone'), row('x', 'y'), row('y', 'x')];
    const map = layoutMap(rows, none, 1200);
    expect([...map.nodes.map((n) => n.row.id), ...map.loose.map((r) => r.id)].sort()).toEqual(['orphan', 'x', 'y']);
  });

  it('leaves deleted rows out', () => {
    expect(layoutMap([row('a', null, { deletedAt: '2026-01-01' })], none, 1200).loose).toEqual([]);
  });
});

it('ancestorsOf reads nearest first and stops at a loop', () => {
  const rows = byId([row('a'), row('b', 'a'), row('c', 'b'), row('x', 'y'), row('y', 'x')]);
  expect(ancestorsOf('c', rows).map((r) => r.id)).toEqual(['b', 'a']);
  expect(ancestorsOf('x', rows).map((r) => r.id)).toEqual(['y']);
});

it('subtreeOf is what an entity may not be moved under', () => {
  const rows = [row('a'), row('b', 'a'), row('c', 'b'), row('d')];
  expect([...subtreeOf('b', rows)].sort()).toEqual(['b', 'c']);
});
