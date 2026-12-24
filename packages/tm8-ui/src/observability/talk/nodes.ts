/**
 * WHO IS A NODE AND WHAT IS A LINE of the graph. Up to `NAMES_MAX` agents stand there by name. More of them are a tangle, so
 * they are folded into the groups that tm8 knows, and a press on a group shows its agents by name. Of more groups than that
 * the busiest stand there. No drawing here.
 */
import type { TalkGroup, TalkPair, TalkPartyKey, TalkSide } from '@tm8/contract';
import { count } from '../words';
import { ending, isOf, modelOf, nameOf, type Ending, type Who } from './words';

export const NAMES_MAX = 15;

export interface GraphNode {
  key: string;
  name: string;
  /** Under the name: the model, or how many agents a group has. */
  under: string | null;
  /** The key of the group it stands for. Null: one agent. */
  group: string | null;
}
export interface GraphTie {
  a: string;
  b: string;
  /** The conversation a press on it shows. */
  pair: TalkPair;
  tone: Ending['tone'];
  says: string;
}
export interface GraphOf {
  nodes: GraphNode[];
  ties: GraphTie[];
  folded: boolean;
  /** Agents that are not in it. */
  more: number;
  /** The line a conversation is behind. */
  tieOf(pair: TalkPair): GraphTie | undefined;
}

/** From the best to the worst: a line for several conversations says the worst of them. */
const WORSE: readonly Ending['tone'][] = ['calm', 'good', 'wait', 'lost'];

/** Of every two only their newest conversation: it says how it stands between them. `pairs` begins with the newest. */
export const newestOf = (pairs: readonly TalkPair[]): TalkPair[] => pairs.filter((p, i) => pairs.findIndex((x) => isOf(x, p.a.key, p.b.key)) === i);

export interface GraphInput { pairs: readonly TalkPair[]; groups: readonly TalkGroup[]; who: Who; me: TalkPartyKey | null; now: number }
export function graphOf({ pairs, groups, who, me, now }: GraphInput): GraphOf {
  const newest = newestOf(pairs);
  const agents = new Map<TalkPartyKey, TalkSide>();
  for (const { a, b } of newest) for (const side of [a, b]) if (!agents.has(side.key)) agents.set(side.key, side);
  const groupOf = (key: TalkPartyKey) => who(key)?.group ?? null;
  const folded = agents.size > NAMES_MAX && new Set([...agents.keys()].map((key) => groupOf(key) ?? key)).size > 2;
  const nodeOf = (key: TalkPartyKey): string => (folded ? groupOf(key) ?? key : key);

  // When these are still too many, the busiest stand there.
  const said = new Map<string, number>();
  for (const { a, b, count: n } of pairs) for (const key of new Set([nodeOf(a.key), nodeOf(b.key)])) said.set(key, (said.get(key) ?? 0) + n);
  const busiest = new Set([...said.keys()].sort((x, y) => said.get(y)! - said.get(x)!).slice(0, NAMES_MAX));
  // In the order they were started, so that everybody keeps their place while more is said.
  const shown = [...agents.keys()].filter((key) => busiest.has(nodeOf(key))).sort((x, y) => (who(x)?.startedAt ?? '').localeCompare(who(y)?.startedAt ?? '') || x.localeCompare(y));

  const members = new Map<string, TalkPartyKey[]>();
  for (const key of shown) members.set(nodeOf(key), [...(members.get(nodeOf(key)) ?? []), key]);
  const nodes = [...members].map(([key, keys]): GraphNode => {
    // Somebody who is alone in their group stands there by name.
    const group = folded && keys.length > 1 ? key : null;
    if (group !== null) return { key, name: groups.find((g) => g.key === group)?.name ?? 'A group without a name', under: count(keys.length, 'agent'), group };
    const side = agents.get(keys[0]!)!;
    return { key, name: nameOf(side, me), under: modelOf(side), group: null };
  });

  const ties = new Map<string, GraphTie>();
  const between = (pair: TalkPair): string => [nodeOf(pair.a.key), nodeOf(pair.b.key)].sort().join(' ');
  for (const pair of newest) {
    const [a, b] = [nodeOf(pair.a.key), nodeOf(pair.b.key)];
    if (a === b || !members.has(a) || !members.has(b)) continue;
    const { tone, word, rest } = ending(pair, who, me, now);
    const key = between(pair); const had = ties.get(key);
    if (!had || WORSE.indexOf(tone) > WORSE.indexOf(had.tone)) ties.set(key, { a: had?.a ?? a, b: had?.b ?? b, pair, tone, says: word + rest });
  }
  return { nodes, ties: [...ties.values()], folded, more: agents.size - shown.length, tieOf: (pair) => ties.get(between(pair)) };
}
