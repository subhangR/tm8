/**
 * WHO IS A SQUARE AND WHAT IS A LINE of the graph. Up to `NAMES_MAX` agents stand there by name. More of them are a tangle, so
 * they are folded, and a press on a fold leads to those it stands for: from the Space into a task or a session, and there into a
 * group of its helpers. Of more than that the busiest stand there. No drawing here.
 */
import { parseTalkParty, talkParty, type TalkGroup, type TalkPair, type TalkPartyKey, type TalkSide } from '@tm8/contract';
import { count } from '../words';
import { ending, isOf, modelOf, type Ending, type Names, type Who } from './words';

export const NAMES_MAX = 15;

/** How far in somebody is already: in a group of the Space, in a session, or in a group of its helpers. */
export interface Inside { session?: string | undefined; group?: string | undefined }

export interface GraphNode {
  key: string;
  name: string;
  /** Under the name: the model, or how many agents it stands for. */
  under: string | null;
  /** Where a press leads. Null: it is one agent. */
  into: Inside | null;
  /** The worst of what is said among those it stands for, because no line shows that. */
  tone: 'wait' | 'lost' | null;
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
  /** Agents that are not in it. */
  more: number;
  /** The squares that the two of a conversation stand in. One, when they stand in the same. */
  squaresOf(pair: TalkPair): readonly string[];
}

/** From the best to the worst. */
const WORSE: readonly Ending['tone'][] = ['calm', 'good', 'wait', 'lost'];
const isWorse = (tone: Ending['tone'], than: Ending['tone'] | undefined): boolean => than === undefined || WORSE.indexOf(tone) > WORSE.indexOf(than);

/** Of every two only their newest conversation: it says how it stands between them. `pairs` begins with the newest. */
export function newestOf(pairs: readonly TalkPair[]): TalkPair[] {
  const seen = new Set<string>();
  return pairs.filter(({ a, b }) => { const key = [a.key, b.key].sort().join(' '); return !seen.has(key) && seen.add(key); });
}
export const agentsOf = (pairs: readonly TalkPair[]): Map<TalkPartyKey, TalkSide> => {
  const all = new Map<TalkPartyKey, TalkSide>();
  for (const { a, b } of pairs) for (const side of [a, b]) if (!all.has(side.key)) all.set(side.key, side);
  return all;
};
/** The session an agent is or was started in. Null: it is none of these. */
export function sessionOf(key: TalkPartyKey): string | null {
  const party = parseTalkParty(key);
  return party && (party.kind === 'session' || party.kind === 'helper') ? party.id : null;
}

export interface GraphInput { pairs: readonly TalkPair[]; groups: readonly TalkGroup[]; who: Who; names: Names; now: number; inside: Inside }
export function graphOf({ pairs, groups, who, names, now, inside }: GraphInput): GraphOf {
  const newest = newestOf(pairs);
  const agents = agentsOf(newest);
  /*
   * WHO STANDS FOR WHOM: an agent for its group. Whoever is in that group already sees the sessions of it, and in a group of
   * helpers everybody stands for themselves. So every press leads further in, and none to the same squares again.
   */
  const foldOf = (key: TalkPartyKey): string => {
    const group = who(key)?.group ?? null; const session = sessionOf(key);
    if (group !== null && group !== inside.group) return group;
    return group === null || inside.session || !session ? key : talkParty.session(session);
  };
  const folded = agents.size > NAMES_MAX && new Set([...agents.keys()].map(foldOf)).size > 1;
  const squareOf = (key: TalkPartyKey): string => (folded ? foldOf(key) : key);

  // When these are still too many, the busiest stand there.
  const said = new Map<string, number>();
  for (const { a, b, count: n } of pairs) for (const key of new Set([squareOf(a.key), squareOf(b.key)])) said.set(key, (said.get(key) ?? 0) + n);
  const busiest = new Set([...said.keys()].sort((x, y) => said.get(y)! - said.get(x)!).slice(0, NAMES_MAX));
  // In the order they were started, so that everybody keeps their place while more is said.
  const shown = [...agents.keys()].filter((key) => busiest.has(squareOf(key))).sort((x, y) => (who(x)?.startedAt ?? '').localeCompare(who(y)?.startedAt ?? '') || x.localeCompare(y));

  const squaresOf = ({ a, b }: TalkPair): readonly string[] => [...new Set([squareOf(a.key), squareOf(b.key)])];
  const ties = new Map<string, GraphTie>(); const within = new Map<string, Ending['tone']>();
  for (const pair of newest) {
    const { tone, word, rest } = ending(pair, who, names, now);
    const [a, b] = squaresOf(pair);
    if (b === undefined) { if (isWorse(tone, within.get(a!))) within.set(a!, tone); continue; }
    if (!busiest.has(a!) || !busiest.has(b)) continue;
    const key = [a, b].sort().join(' '); const had = ties.get(key);
    // A line for several conversations says the worst of them.
    if (isWorse(tone, had?.tone)) ties.set(key, { a: had?.a ?? a!, b: had?.b ?? b, pair, tone, says: word + rest });
  }

  const members = new Map<string, TalkPartyKey[]>();
  for (const key of shown) members.set(squareOf(key), [...(members.get(squareOf(key)) ?? []), key]);
  const nodes = [...members].map(([key, keys]): GraphNode => {
    // Somebody who is alone in their group stands there by name.
    if (keys.length === 1) { const side = agents.get(keys[0]!)!; return { key, name: names(side), under: modelOf(side), into: null, tone: null }; }
    const [session, another] = new Set(keys.map(sessionOf)); const tone = within.get(key); const lead = who(key);
    return {
      key, name: groups.find((g) => g.key === key)?.name ?? (lead ? names(lead) : 'A group without a name'), under: count(keys.length, 'agent'),
      into: inside.session ? { session: inside.session, group: key } : session && another === undefined ? { session } : { group: key },
      tone: tone === 'wait' || tone === 'lost' ? tone : null,
    };
  });
  return { nodes, ties: [...ties.values()], more: agents.size - shown.length, squaresOf };
}
