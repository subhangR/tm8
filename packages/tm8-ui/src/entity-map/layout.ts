/**
 * THE MAP'S GEOMETRY — a forest laid out left to right, from `parentId` alone.
 *
 * Pure: rows, what is folded and the width on offer go in; boxes and wires come
 * out. Rows that touch nobody (no parent here, no children) are returned apart,
 * because a column of a hundred unconnected boxes hides the few that are
 * connected. A parent this list does not hold makes its child a root, and a
 * parent loop is cut at the first repeat, so no row can go missing.
 */
import type { EntitySummary } from '@tm8/contract';

export const NODE_H = 56;
const GAP_X = 44;
const GAP_Y = 16;
const PAD = 20;
const NODE_MIN = 156;
const NODE_MAX = 220;

export interface MapNode {
  row: EntitySummary;
  x: number;
  y: number;
  depth: number;
  /** How many build directly on it, folded or not. */
  children: number;
}

export interface MapWire {
  parentId: string;
  childId: string;
  d: string;
}

export interface MapLayout {
  nodes: MapNode[];
  wires: MapWire[];
  loose: EntitySummary[];
  nodeW: number;
  width: number;
  height: number;
}

/** The parent chain of `id`, nearest first, over the rows given. */
export function ancestorsOf(id: string, byId: ReadonlyMap<string, EntitySummary>): EntitySummary[] {
  const out: EntitySummary[] = [];
  const seen = new Set([id]);
  for (let up = byId.get(id)?.parentId ?? null; up !== null && !seen.has(up); ) {
    const row = byId.get(up);
    if (!row) break;
    seen.add(up);
    out.push(row);
    up = row.parentId;
  }
  return out;
}

/** Everything below `id`, `id` included: what it may not be moved under. */
export function subtreeOf(id: string, rows: readonly EntitySummary[]): Set<string> {
  const kids = childrenByParent(rows);
  const out = new Set<string>();
  const stack = [id];
  while (stack.length > 0) {
    const next = stack.pop()!;
    if (out.has(next)) continue;
    out.add(next);
    for (const kid of kids.get(next) ?? []) stack.push(kid.id);
  }
  return out;
}

function childrenByParent(rows: readonly EntitySummary[]): Map<string, EntitySummary[]> {
  const kids = new Map<string, EntitySummary[]>();
  for (const row of rows) {
    if (row.parentId === null) continue;
    const list = kids.get(row.parentId);
    if (list) list.push(row);
    else kids.set(row.parentId, [row]);
  }
  for (const list of kids.values()) list.sort(byPlace);
  return kids;
}

const byPlace = (a: EntitySummary, b: EntitySummary): number =>
  a.position - b.position || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);

export function layoutMap(
  input: readonly EntitySummary[],
  folded: ReadonlySet<string>,
  available: number,
): MapLayout {
  const rows = input.filter((row) => row.deletedAt === null);
  const byId = new Map(rows.map((row) => [row.id as string, row]));
  const kids = childrenByParent(rows);
  const isRoot = (row: EntitySummary) => row.parentId === null || !byId.has(row.parentId);

  const roots = rows.filter(isRoot).sort(byPlace);
  /* A loop has no root. Whatever the roots do not reach is entered at its
     first row, which is where `place` then cuts it. */
  const reached = new Set<string>();
  const reach = (row: EntitySummary) => {
    for (const id of subtreeOf(row.id, rows)) reached.add(id);
  };
  roots.forEach(reach);
  for (const row of [...rows].sort(byPlace)) {
    if (reached.has(row.id)) continue;
    roots.push(row);
    reach(row);
  }

  const loose = roots.filter((row) => !kids.has(row.id));
  const linked = roots.filter((row) => kids.has(row.id));

  const placed = new Map<string, MapNode>();
  let y = PAD;
  let deepest = 0;
  const place = (row: EntitySummary, depth: number): MapNode => {
    const node: MapNode = { row, x: 0, y, depth, children: kids.get(row.id)?.length ?? 0 };
    placed.set(row.id, node);
    deepest = Math.max(deepest, depth);
    const below = folded.has(row.id)
      ? []
      : (kids.get(row.id) ?? []).filter((kid) => !placed.has(kid.id)).map((kid) => place(kid, depth + 1));
    if (below.length === 0) {
      y += NODE_H + GAP_Y;
    } else {
      node.y = (below[0]!.y + below[below.length - 1]!.y) / 2;
    }
    return node;
  };
  linked.forEach((row) => place(row, 0));

  const columns = deepest + 1;
  const fit = (available - PAD * 2 - GAP_X * deepest) / columns;
  const nodeW = Math.round(Math.min(NODE_MAX, Math.max(NODE_MIN, fit)));
  const nodes = [...placed.values()];
  for (const node of nodes) node.x = PAD + node.depth * (nodeW + GAP_X);

  const wires: MapWire[] = [];
  for (const node of nodes) {
    const parent = node.row.parentId === null ? undefined : placed.get(node.row.parentId);
    if (!parent || parent.depth !== node.depth - 1) continue;
    const x0 = parent.x + nodeW;
    const y0 = parent.y + NODE_H / 2;
    const y1 = node.y + NODE_H / 2;
    const bend = (node.x - x0) / 2;
    wires.push({
      parentId: parent.row.id,
      childId: node.row.id,
      d: `M${x0} ${y0}C${x0 + bend} ${y0} ${node.x - bend} ${y1} ${node.x} ${y1}`,
    });
  }

  return {
    nodes,
    wires,
    loose,
    nodeW,
    width: nodes.length === 0 ? 0 : PAD * 2 + columns * nodeW + deepest * GAP_X,
    height: nodes.length === 0 ? 0 : y - GAP_Y + PAD,
  };
}
