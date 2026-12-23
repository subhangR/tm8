/**
 * THE ARCHITECTURE MAP: a `graph` of the type `architecture`, the Architecture page of a product craft. One graph and four
 * views of it, System, Network, Security and Infrastructure. They show the same parts, so they cannot disagree.
 *
 * WHAT IS WRITTEN, in the graph's own nodes and edges:
 *
 *   place       {id, spec: {kind: 'place', title, hint?, in?}}      where parts stand. `in` is the place around it
 *   part        {id, spec: {kind: 'part', title, hint?, in, is?, network?, security?, infrastructure?}}
 *   threat      {id, spec: {kind: 'threat', title, answer?, connections?}}
 *   connection  {n, src, dst, note?, network?, security?}           an edge. `n` is its number on the map
 *
 * What belongs to a view stands under the view's name (`network: {listens, open}`). The System view is the title, the hint
 * and the note, as in any graph. `@tm8/prompt` craft-pages.ts tells an agent the same.
 *
 * A PERSON APPROVES WHAT THE MAP SHOWS. An approval keeps a print of the nodes and the edges (472, `craft_page_content`), so
 * the map is read from them and from nothing else: not from `layout`, not from what a `ref` points at, and not from the order
 * of the lists, which the print does not keep. What is written and cannot be drawn is said, never dropped.
 *
 * What nobody wrote is null and reads "Not written". Nothing is guessed, and nothing is refused: a graph is lean by law
 * (orchestration.ts), so what is wrong is a finding.
 */
import { graphEdgeKeys, graphNodeKey, type CoherenceFinding, type CoherenceSeverity } from './orchestration.js';

export const ARCHITECTURE_VIEWS = [
  { id: 'system', name: 'System', asks: 'What are the parts, and what flows between them?' },
  { id: 'network', name: 'Network', asks: 'Which door does each connection use, and what is open to the internet?' },
  { id: 'security', name: 'Security', asks: 'Who may use each connection, and what is protected?' },
  { id: 'infrastructure', name: 'Infrastructure', asks: 'Where does each part run, how does it ship, and how do we go back?' },
] as const;
export type ArchitectureViewId = (typeof ARCHITECTURE_VIEWS)[number]['id'];

/** The words a part or a connection chooses from. Another word is not taken for one of these: it is said. */
export const ARCHITECTURE_WORDS = {
  /** What a part is: one we build, one a person uses, the door from the internet, a store, or someone else's service. */
  is: ['part', 'person', 'door', 'store', 'outside'],
  /** What a part is open to. `inside`: only to what stands inside with it. */
  open: ['internet', 'inside', 'nothing'],
  /** What this craft does to a part. `there`: nothing, it is there already. */
  change: ['new', 'changed', 'there'],
  /** What lets a connection through. `open`: nothing, anyone may use it. `out`: it leaves for someone else's service. */
  guard: ['person', 'token', 'login', 'key', 'open', 'out'],
} as const;
type Word<K extends keyof typeof ARCHITECTURE_WORDS> = (typeof ARCHITECTURE_WORDS)[K][number];

/** The ground around every place. A part stands on it with `in: 'internet'`; a place with this id only names it. */
export const INTERNET = 'internet';

/** A member the map does not know. It is shown beside its part or connection, because an approval keeps it too. */
export interface ArchitectureExtra { name: string; value: string }

export interface ArchitecturePlace {
  id: string;
  name: string;
  hint: string | null;
  /** The place around it, or null when it stands on its own. */
  within: string | null;
  extra: ArchitectureExtra[];
}

export interface ArchitecturePart {
  id: string;
  name: string;
  /** A place's id, `internet`, or null when nobody said where it stands. */
  place: string | null;
  is: Word<'is'>;
  does: string | null;
  network: { listens: string | null; open: Word<'open'> | null };
  security: { letsIn: string | null; holds: string | null };
  infrastructure: { runs: string | null; ships: string | null; back: string | null; change: Word<'change'> | null };
  extra: ArchitectureExtra[];
}

export interface ArchitectureConnection {
  n: number;
  from: string;
  to: string;
  flows: string | null;
  network: { how: string | null; port: string | null };
  security: { who: string | null; guard: Word<'guard'> | null };
  /**
   * `wall`: it goes into or out of a place that stands on its own. A call from inside to that place's door does both: a door
   * is what the outside sees. Null when an end has no place.
   */
  crosses: 'wall' | 'inside' | 'outside' | null;
  extra: ArchitectureExtra[];
  /** Its key among the graph's edges (`graphEdgeKeys`). */
  key: string;
}

export interface ArchitectureThreat {
  id: string;
  name: string;
  answer: string | null;
  /** The connections it is about, by number. */
  connections: number[];
  extra: ArchitectureExtra[];
}

/** One thing that is wrong, in a sentence, and what to light up for it. */
export interface ArchitectureProblem { says: string; parts: string[]; connections: number[] }

export interface ArchitectureMap {
  ground: { name: string; hint: string | null; extra: ArchitectureExtra[] };
  places: ArchitecturePlace[];
  parts: ArchitecturePart[];
  /** By number. */
  connections: ArchitectureConnection[];
  threats: ArchitectureThreat[];
  /** Whether anybody wrote something for a view. */
  written: Record<ArchitectureViewId, boolean>;
  /** What was found while reading, by the check it belongs to. `edges`: keys of edges that are not on the map. */
  troubles: (ArchitectureProblem & { check: 'drawn' | 'placed' | 'answered' | 'number'; edges: string[] })[];
}

/* --------------------------------------------------------------- reading */

type Row = Record<string, unknown>;
const rowOf = (value: unknown): Row => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : {});
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const textOf = (value: unknown): string | null => {
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value.trim() : '';
  return text === '' ? null : text;
};
const nothing = (value: unknown): boolean => value === null || value === undefined || value === '';
/** By code units, so every reader puts them in the same order. */
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const quoted = (name: string): string => `“${name}”`;
const join = (words: readonly string[], last = 'and'): string =>
  (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} ${last} ${words[words.length - 1]}`);

/** Takes what the map knows out of a row. What is left is what it does not know. */
class Taker {
  private readonly left: Map<string, unknown>;
  private readonly inner: Taker[] = [];
  constructor(row: Row, private readonly path = '') {
    this.left = new Map(Object.entries(row).filter(([, value]) => !nothing(value)));
  }
  text(name: string): string | null {
    const text = textOf(this.left.get(name));
    if (text !== null) this.left.delete(name);
    return text;
  }
  /** One of `words`. Another text is told to `odd`. */
  word<W extends string>(name: string, words: readonly W[], odd: (says: string) => void): W | null {
    const text = this.text(name);
    if (text === null || (words as readonly string[]).includes(text)) return text as W | null;
    odd(`has \`${this.path}${name}: ${text}\`. The words for it are ${join(words, 'or')}.`);
    return null;
  }
  list(name: string): string[] {
    const value = this.left.get(name);
    this.left.delete(name);
    return (Array.isArray(value) ? value : [value]).filter((one) => !nothing(one)).map((one) => textOf(one) ?? JSON.stringify(one));
  }
  /** The members under a name, when it holds members. */
  under(name: string): Taker {
    const value = this.left.get(name);
    const taker = new Taker(rowOf(value), `${this.path}${name}.`);
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) this.left.delete(name);
    this.inner.push(taker);
    return taker;
  }
  rest(): ArchitectureExtra[] {
    const own = [...this.left].map(([name, value]) => ({ name: this.path + name, value: textOf(value) ?? JSON.stringify(value) }));
    return [...own, ...this.inner.flatMap((taker) => taker.rest())].sort((a, b) => compare(a.name, b.name));
  }
}

/** The place that stands on its own around a part, `internet`, or null when nobody said where the part stands. */
function outermost(places: ReadonlyMap<string, ArchitecturePlace>, part: ArchitecturePart): string | null {
  let at = part.place;
  for (let around = at === null ? undefined : places.get(at); around && around.within !== null; around = places.get(around.within)) at = around.within;
  return at;
}

/** Reads the content of a graph as a map. Total: it never throws, and reads an odd row as far as it can. */
export function readArchitecture(content: unknown): ArchitectureMap {
  const row = rowOf(content);
  const troubles: ArchitectureMap['troubles'] = [];
  const trouble = (check: ArchitectureMap['troubles'][number]['check'], says: string, about: Partial<Omit<ArchitectureMap['troubles'][number], 'check' | 'says'>> = {}): void => {
    troubles.push({ check, says, parts: [], connections: [], edges: [], ...about });
  };

  let ground: ArchitectureMap['ground'] = { name: 'Internet', hint: 'Anyone can reach this side', extra: [] };
  const places: ArchitecturePlace[] = [];
  const parts: ArchitecturePart[] = [];
  const threats: (ArchitectureThreat & { names: string[] })[] = [];
  const seen = new Set<string>();
  const nodes = listOf(row['nodes']).map((raw, index) => ({ id: graphNodeKey(rowOf(raw), index), node: rowOf(raw) })).sort((a, b) => compare(a.id, b.id));
  for (const { id, node } of nodes) {
    const spec = new Taker(rowOf(node['spec']));
    const kind = spec.text('kind');
    const name = spec.text('title') ?? id;
    if (seen.has(id)) {
      trouble('drawn', `${quoted(name)} has the id ${id}, which another node has already.`);
      continue;
    }
    seen.add(id);
    const { spec: _spec, id: _id, key: _key, ref: _ref, entityId: _entityId, ...beside } = node;
    const extra = () => [...new Taker(beside).rest(), ...spec.rest()];
    if (kind === 'place') {
      const hint = spec.text('hint');
      if (id === INTERNET) ground = { name, hint, extra: extra() };
      else places.push({ id, name, hint, within: spec.text('in'), extra: extra() });
    } else if (kind === 'part') {
      const odd = (says: string) => trouble('drawn', `${quoted(name)} ${says}`, { parts: [id] });
      const [network, security, infrastructure] = [spec.under('network'), spec.under('security'), spec.under('infrastructure')];
      parts.push({
        id, name, place: spec.text('in'), is: spec.word('is', ARCHITECTURE_WORDS.is, odd) ?? 'part', does: spec.text('hint'),
        network: { listens: network.text('listens'), open: network.word('open', ARCHITECTURE_WORDS.open, odd) },
        security: { letsIn: security.text('letsIn'), holds: security.text('holds') },
        infrastructure: { runs: infrastructure.text('runs'), ships: infrastructure.text('ships'), back: infrastructure.text('back'), change: infrastructure.word('change', ARCHITECTURE_WORDS.change, odd) },
        extra: extra(),
      });
    } else if (kind === 'threat') {
      threats.push({ id, name, answer: spec.text('answer'), names: spec.list('connections'), connections: [], extra: extra() });
    } else {
      trouble('drawn', kind === null ? `${quoted(name)} does not say what it is: place, part or threat.` : `${quoted(name)} is written as ${quoted(kind)}: the map draws places, parts and threats.`);
    }
  }
  if (textOf(row['source']) !== null) trouble('drawn', 'A Mermaid source is written here too. The map does not draw it.');

  /* Where places stand. A loop is opened at its first place. */
  const placeOf = new Map(places.map((place) => [place.id, place]));
  for (const place of places) {
    if (place.within === null) continue;
    const around = placeOf.get(place.within);
    let up = around;
    for (let steps = 0; up && up !== place && steps < places.length; steps += 1) up = up.within === null ? undefined : placeOf.get(up.within);
    if (around && up !== place) continue;
    trouble('placed', around ? `${quoted(place.name)} stands in ${quoted(around.name)}, which stands in it.` : `${quoted(place.name)} stands in ${place.within}, which is not a place on the map.`);
    place.within = null;
  }
  for (const part of parts) {
    if (part.place === INTERNET || (part.place !== null && placeOf.has(part.place))) continue;
    trouble('placed', part.place === null ? `${quoted(part.name)} does not say where it stands: write \`in\`.` : `${quoted(part.name)} stands in ${part.place}, which is not a place on the map.`, { parts: [part.id] });
    part.place = null;
  }

  const partOf = new Map(parts.map((part) => [part.id, part]));

  const rawEdges = listOf(row['edges']);
  const keys = graphEdgeKeys(rawEdges);
  const edges = rawEdges.map((raw, index) => {
    const edge = new Taker(rowOf(raw));
    const n = edge.text('n');
    return { key: keys[index]!, edge, from: edge.text('src'), to: edge.text('dst'), n: n !== null && /^[1-9]\d{0,5}$/.test(n) ? Number(n) : null, whole: JSON.stringify(raw) ?? '' };
  }).sort((a, b) => (a.n ?? Infinity) - (b.n ?? Infinity) || compare(a.from ?? '', b.from ?? '') || compare(a.to ?? '', b.to ?? '') || compare(a.whole, b.whole));

  const end = (id: string) => ({
    name: partOf.has(id) ? quoted(partOf.get(id)!.name) : placeOf.has(id) ? quoted(placeOf.get(id)!.name) : id,
    wrong: partOf.has(id) ? null : placeOf.has(id) || id === INTERNET ? 'is a place: name a part in it' : 'is not on the map',
  });
  const taken = new Set<number>();
  const drawn: (typeof edges[number] & { from: string; to: string; twice: boolean })[] = [];
  for (const one of edges) {
    const twice = one.n !== null && taken.has(one.n);
    if (one.n !== null) taken.add(one.n);
    const [from, to] = [one.from === null ? null : end(one.from), one.to === null ? null : end(one.to)];
    const wrong = !from && !to ? 'joins nothing: write `src` and `dst`'
      : !to ? `starts at ${from!.name} and does not say where it goes`
        : !from ? `goes to ${to.name} and does not say where it starts`
          : from.wrong && to.wrong ? `goes from ${from.name} to ${to.name}, and neither is a part on the map`
            : to.wrong ? `goes from ${from.name} to ${to.name}, which ${to.wrong}`
              : from.wrong ? `goes from ${from.name} to ${to.name}, and ${from.name} ${from.wrong}`
                : one.from === one.to ? `goes from ${from.name} to itself` : null;
    if (wrong) trouble('drawn', `${one.n === null ? 'A connection' : `Connection ${one.n}`} ${wrong}.`, { edges: [one.key] });
    else drawn.push({ ...one, from: one.from!, to: one.to!, twice });
  }
  let last = Math.max(0, ...taken);
  const connections = [...drawn.filter((one) => one.n !== null && !one.twice), ...drawn.filter((one) => one.n === null || one.twice)
    .sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to) || compare(a.whole, b.whole))].map(({ edge, key, from, to, n: own, twice }): ArchitectureConnection => {
    const [a, b] = [partOf.get(from)!, partOf.get(to)!];
    const n = own !== null && !twice ? own : (last += 1);
    if (n !== own) trouble('number', `${quoted(a.name)} to ${quoted(b.name)} has ${twice ? `the number ${own}, which another connection has` : 'no number (`n`)'}: the map numbers it ${n}.`, { connections: [n] });
    const odd = (says: string) => trouble('drawn', `Connection ${n} ${says}`, { connections: [n] });
    const [network, security] = [edge.under('network'), edge.under('security')];
    const [near, far] = [outermost(placeOf, a), outermost(placeOf, b)];
    return {
      n, from, to, flows: edge.text('note'),
      network: { how: network.text('how'), port: network.text('port') },
      security: { who: security.text('who'), guard: security.word('guard', ARCHITECTURE_WORDS.guard, odd) },
      crosses: near === null || far === null ? null : near === INTERNET && far === INTERNET ? 'outside' : near !== far || (b.is === 'door' && b.place === far) ? 'wall' : 'inside',
      extra: edge.rest(), key,
    };
  }).sort((a, b) => a.n - b.n);

  const numbers = new Set(connections.map((one) => String(one.n)));
  for (const threat of threats) {
    threat.connections = [...new Set(threat.names.filter((name) => numbers.has(name)).map(Number))].sort((a, b) => a - b);
    if (threat.names.length === 0) trouble('answered', `${quoted(threat.name)} names no connection.`);
    for (const name of new Set(threat.names)) {
      if (!numbers.has(name)) trouble('answered', `${quoted(threat.name)} names connection ${name}, which is not on the map.`, { connections: threat.connections });
    }
  }

  const any = (...values: (string | null)[]): boolean => values.some((value) => value !== null);
  return {
    ground, places, parts, connections, troubles,
    threats: threats.map(({ names: _names, ...threat }) => threat),
    written: {
      system: parts.length + places.length > 0,
      network: parts.some(({ network }) => any(network.listens, network.open)) || connections.some(({ network }) => any(network.how, network.port)),
      security: threats.length > 0 || parts.some(({ security }) => any(security.letsIn, security.holds)) || connections.some(({ security }) => any(security.who, security.guard)),
      infrastructure: parts.some(({ infrastructure: it }) => any(it.runs, it.ships, it.back, it.change)),
    },
  };
}

/* -------------------------------------------------------------- checking */

/**
 * What tm8 can tell from the map alone. It judges what is written, not what runs: a door that is open and that nobody wrote
 * down is not found here. What a part does not say is not known. It is never taken for closed, so a check that asks for it
 * does not pass.
 */
export interface ArchitectureCheck {
  id: 'drawn' | 'placed' | 'said' | 'joined' | 'doors' | 'stores' | 'entry' | 'guarded' | 'answered' | 'runs';
  view: ArchitectureViewId;
  /** What is true when it passes. */
  text: string;
  /** Its view is written. Before that it says nothing. What is written and not drawn is told of every map. */
  ready: boolean;
  /** Empty: it passed. */
  problems: ArchitectureProblem[];
  /** What it is about when it is about something, to light up. */
  parts: string[];
  connections: number[];
}

export function architectureChecks(map: ArchitectureMap): ArchitectureCheck[] {
  const { parts, connections, threats } = map;
  const byId = new Map(parts.map((part) => [part.id, part]));
  const found = (check: string): ArchitectureProblem[] => map.troubles.filter((one) => one.check === check).map(({ says, parts: about, connections: on }) => ({ says, parts: about, connections: on }));
  const problem = (says: string, about: Partial<ArchitectureProblem> = {}): ArchitectureProblem => ({ says, parts: [], connections: [], ...about });
  /** One sentence for all the parts that lack something. */
  const lacking = (list: readonly ArchitecturePart[], one: string, many: string): ArchitectureProblem[] =>
    (list.length === 0 ? [] : [problem(`${join(list.map((part) => quoted(part.name)))} ${list.length === 1 ? one : many}.`, { parts: list.map((part) => part.id) })]);
  const silent = (list: readonly ArchitectureConnection[], what: string): ArchitectureProblem[] =>
    (list.length === 0 ? [] : [problem(`${list.length === 1 ? 'Connection' : 'Connections'} ${join(list.map((one) => String(one.n)))} ${list.length === 1 ? 'does' : 'do'} not say ${what}.`, { connections: list.map((one) => one.n) })]);

  /** What is written and has no place on the drawing. An approval covers it too, so it is said where everybody reads it. */
  const beside = (name: string, extra: readonly ArchitectureExtra[], about: Partial<ArchitectureProblem> = {}): ArchitectureProblem[] => {
    const also = join(extra.map((one) => `${one.name}: ${one.value}`));
    return extra.length === 0 ? [] : [problem(`${name} also says ${also}${/[.!?]$/.test(also) ? '' : '.'}`, about)];
  };

  /* What someone else runs opens nothing of ours. */
  const ours = parts.filter((part) => part.is !== 'outside');
  const open = ours.filter((part) => part.network.open === 'internet');
  const doors = open.filter((part) => part.is === 'door');
  const wrong = open.filter((part) => part.is !== 'door');
  const untold = ours.filter((part) => part.network.open === null);
  const stores = ours.filter((part) => part.is === 'store');
  /* What comes from outside: from the internet, or from another place that stands on its own, because between two of those lies
     the internet. A caller that does not say where it stands may stand there too. */
  const places = new Map(map.places.map((place) => [place.id, place]));
  const fromOutside = connections.flatMap((one) => {
    const [from, to] = [byId.get(one.from)!, byId.get(one.to)!];
    const [near, far] = [outermost(places, from), outermost(places, to)];
    if (far === INTERNET || (near !== null && (near === far || (far === null && near !== INTERNET)))) return [];
    return [{
      n: one.n, from, to, where: near === null ? quoted(from.name) : near === INTERNET ? 'the internet' : quoted(places.get(near)!.name),
      unknown: near === null ? `, and nobody said where ${quoted(from.name)} stands` : '',
    }];
  });
  const running = ours.filter((part) => part.infrastructure.runs === null);
  const stuck = ours.filter((part) => part.infrastructure.back === null && part.infrastructure.change !== 'there');

  const check = (id: ArchitectureCheck['id'], view: ArchitectureViewId, text: string, problems: ArchitectureProblem[], about: { parts?: string[]; connections?: number[] } = {}): ArchitectureCheck =>
    ({ id, view, text, ready: id === 'drawn' || map.written[view], problems, parts: about.parts ?? [], connections: about.connections ?? [] });
  const ids = (list: readonly { id: string }[]) => list.map((one) => one.id);
  const all = connections.map((one) => one.n);

  return [
    check('drawn', 'system', 'Everything that is written here is on the map', [
      ...found('drawn'), ...found('number'),
      ...[map.ground, ...map.places].flatMap((place) => beside(quoted(place.name), place.extra)),
      ...parts.flatMap((part) => beside(quoted(part.name), part.extra, { parts: [part.id] })),
      ...connections.flatMap((one) => beside(`Connection ${one.n}`, one.extra, { connections: [one.n] })),
      ...threats.flatMap((threat) => beside(quoted(threat.name), threat.extra, { connections: threat.connections })),
    ]),
    check('placed', 'system', 'Every part says where it stands', found('placed'), { parts: ids(parts) }),
    check('said', 'system', 'Every part says what it does, and every connection what flows', [
      ...lacking(parts.filter((part) => part.does === null), 'does not say what it does', 'do not say what they do'),
      ...silent(connections.filter((one) => one.flows === null), 'what flows'),
    ], { parts: ids(parts), connections: all }),
    check('doors', 'network',
      wrong.length + untold.length > 0 ? 'Only a door is open to the internet'
        : doors.length === 0 ? 'Nothing of ours is open to the internet' : `Only ${join(doors.map((part) => quoted(part.name)))} ${doors.length === 1 ? 'is' : 'are'} open to the internet`, [
        ...lacking(wrong, 'is open to the internet and is not a door', 'are open to the internet and are not doors'),
        ...lacking(untold, 'does not say what it is open to', 'do not say what they are open to'),
      ], { parts: ids(open) }),
    ...(stores.length === 0 ? [] : [check('stores', 'network', 'No store can be reached from the internet', [
      ...lacking(stores.filter((part) => part.network.open === 'internet'), 'is open to the internet', 'are open to the internet'),
      ...lacking(stores.filter((part) => part.network.open !== 'internet' && part.place === INTERNET), 'stands on the internet', 'stand on the internet'),
      ...lacking(stores.filter((part) => part.network.open !== 'internet' && part.place === null), 'does not say where it stands', 'do not say where they stand'),
      ...lacking(stores.filter((part) => part.network.open === null && part.place !== INTERNET), 'does not say what it is open to', 'do not say what they are open to'),
      ...fromOutside.filter(({ to }) => to.is === 'store').map(({ n, from, to, unknown }) => problem(`Connection ${n} goes from ${quoted(from.name)} straight to ${quoted(to.name)}${unknown}.`, { parts: [to.id], connections: [n] })),
    ], { parts: ids(stores) })]),
    check('entry', 'network', 'What comes from the internet comes in through a door', fromOutside.flatMap(({ n, to, where, unknown }) => {
      /* A store and a part that is open and no door are said above. */
      if (to.is === 'outside' || to.is === 'store' || wrong.includes(to) || (to.is === 'door' && to.network.open === 'internet')) return [];
      return [problem(`Connection ${n} comes from ${where} to ${quoted(to.name)}, which ${to.is === 'door' ? 'does not say that it is open to the internet' : 'is not a door'}${unknown}.`, { parts: [to.id], connections: [n] })];
    }), { connections: fromOutside.map(({ n }) => n) }),
    check('joined', 'network', 'Every connection says how it connects', silent(connections.filter((one) => one.network.how === null && one.network.port === null), 'how it connects'), { connections: all }),
    check('guarded', 'security', 'Every connection says who may use it', silent(connections.filter((one) => one.security.who === null), 'who may use it'), { connections: all }),
    ...(threats.length === 0 ? [] : [check('answered', 'security', 'Every threat has an answer, and the connections it is about', [
      ...found('answered'),
      ...threats.filter((threat) => threat.answer === null).map((threat) => problem(`${quoted(threat.name)} has no answer.`, { connections: threat.connections })),
    ], { connections: [...new Set(threats.flatMap((threat) => threat.connections))] })]),
    check('runs', 'infrastructure', 'Every part of ours has a place to run and a way back', [
      ...lacking(running, 'does not say where it runs', 'do not say where they run'),
      ...lacking(stuck, 'does not say how to go back', 'do not say how to go back'),
    ], { parts: ids(ours) }),
  ];
}

export type ArchitectureFindingCode = `map_${ArchitectureCheck['id'] | 'number' | 'view' | 'extra'}`;

/** How a view is written, for the agent that has not written it. */
const HOW: Record<Exclude<ArchitectureViewId, 'system'>, string> = {
  network: '`network: {listens, open}` on a part and `network: {how, port}` on a connection',
  security: '`security: {letsIn, holds}` on a part, `security: {who, guard}` on a connection, and a node of the kind `threat` for each threat',
  infrastructure: '`infrastructure: {runs, ships, back, change}` on a part',
};
const RANK: Record<CoherenceSeverity, number> = { error: 0, warning: 1, info: 2 };

/**
 * What an agent reads back after each patch (`content.findings`): what the checks found, which numbers the map had to give,
 * which views nobody has written, and which members it does not know.
 */
export function architectureFindings(content: unknown): CoherenceFinding<ArchitectureFindingCode>[] {
  const map = readArchitecture(content);
  if (!map.written.system && map.troubles.length === 0) return [];
  const keyOf = new Map(map.connections.map((one) => [one.n, one.key]));
  const found: CoherenceFinding<ArchitectureFindingCode>[] = [];
  const add = (code: ArchitectureFindingCode, severity: CoherenceSeverity, { says, parts, connections }: ArchitectureProblem, edges: string[] = []): void => {
    found.push({ code, severity, message: says, nodes: parts, edges: [...edges, ...connections.map((n) => keyOf.get(n)!)] });
  };
  for (const check of architectureChecks(map)) {
    if (check.id === 'drawn') for (const one of map.troubles.filter((trouble) => trouble.check === 'drawn')) add('map_drawn', 'error', one, one.edges);
    else if (check.ready) for (const one of check.problems) add(`map_${check.id}`, 'warning', one);
  }
  for (const one of map.troubles) if (one.check === 'number') add('map_number', 'warning', one);
  for (const view of ARCHITECTURE_VIEWS) {
    if (view.id !== 'system' && !map.written[view.id]) add('map_view', 'info', { says: `The ${view.name} view is not written. It is ${HOW[view.id]}.`, parts: [], connections: [] });
  }
  const beside = (name: string, extra: readonly ArchitectureExtra[]) => `${name} also has ${join(extra.map((one) => `\`${one.name}\``))}. The map shows what it does not know beside the drawing, not on it.`;
  for (const node of [{ id: INTERNET, ...map.ground }, ...map.places, ...map.parts, ...map.threats]) if (node.extra.length > 0) add('map_extra', 'info', { says: beside(quoted(node.name), node.extra), parts: [node.id], connections: [] });
  for (const one of map.connections) if (one.extra.length > 0) add('map_extra', 'info', { says: beside(`Connection ${one.n}`, one.extra), parts: [], connections: [one.n] });
  return found.map((finding, i) => ({ finding, i })).sort((a, b) => RANK[a.finding.severity] - RANK[b.finding.severity] || a.i - b.i).map(({ finding }) => finding);
}
