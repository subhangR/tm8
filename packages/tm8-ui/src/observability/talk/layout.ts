/**
 * WHERE EVERYBODY STANDS IN THE GRAPH. Those who talk to each other are one drawing: the one with the most partners in the
 * middle, the others in two columns round it, so that every name has its own room. Several such drawings stand under each
 * other. The places come from who talks to whom and in which order they are given, and not from how much they say, so nobody
 * moves while more is said. No drawing here, only numbers.
 */
export interface Tie { a: string; b: string }
export interface Spot {
  x: number;
  y: number;
  /** In the middle of the others. */
  hub: boolean;
  /** Its name stands over it, and not under it: so no line runs through its own name. */
  up: boolean;
}

/** The room of a name, half of the square of an agent, from the square to the name, and one line of it. */
export const NAME_W = 100;
export const SQUARE = 8;
export const GAP = 5;
export const LINE_H = 13;
/** Characters on a line, and how many lines a name may take. */
const LINE = 16;
const LINES = 3;
/** Between two agents above each other, and round a drawing. */
const APART = 9;
const PAD = 10;

/** A name on at most three lines, broken at a space. */
export function nameLines(name: string): string[] {
  const words = name.trim().split(/\s+/);
  const out = [''];
  while (words.length > 0) {
    const line = out.at(-1)!;
    const longer = line ? `${line} ${words[0]}` : words[0]!;
    if (longer.length <= LINE) { out[out.length - 1] = longer; words.shift(); }
    else if (line && out.length < LINES) out.push('');
    else break;
  }
  if (words.length > 0) out[out.length - 1] = `${(out.at(-1) || words[0]!).slice(0, LINE - 1).trimEnd()}…`;
  return out;
}

/** The room one of them takes up, with so many lines of words. */
export function boxOf({ x, y, up }: Pick<Spot, 'x' | 'y' | 'up'>, lines: number): { left: number; right: number; top: number; bottom: number } {
  const words = GAP + lines * LINE_H;
  return { left: x - NAME_W / 2, right: x + NAME_W / 2, top: y - SQUARE - (up ? words : 0), bottom: y + SQUARE + (up ? 0 : words) };
}

/** Those who are tied to each other, directly or through others, each set in the order of `keys`. */
function sets(keys: readonly string[], ties: readonly Tie[]): string[][] {
  const root = new Map(keys.map((k) => [k, k]));
  const of = (k: string): string => { let r = k; while (root.get(r) !== r) r = root.get(r)!; return r; };
  for (const { a, b } of ties) if (root.has(a) && root.has(b)) root.set(of(a), of(b));
  const out = new Map<string, string[]>();
  for (const k of keys) out.set(of(k), [...(out.get(of(k)) ?? []), k]);
  return [...out.values()].sort((a, b) => b.length - a.length);
}

/** Round the middle: who writes to each other stands side by side. */
function ringOrder(ring: readonly string[], partners: ReadonlyMap<string, ReadonlySet<string>>): string[] {
  const out: string[] = [];
  const place = (key: string) => {
    if (out.includes(key)) return;
    out.push(key);
    for (const next of ring) if (partners.get(key)!.has(next)) place(next);
  };
  ring.forEach(place);
  return out;
}

/** One column from its middle outwards: names over those in its upper half, and under the others. `y` counts from the middle. */
function column(keys: readonly string[], lines: (key: string) => number): { key: string; y: number; up: boolean }[] {
  const half = Math.floor(keys.length / 2);
  const out: { key: string; y: number; up: boolean }[] = [];
  const odd = keys.length % 2 === 1;
  let down = odd ? 0 : SQUARE * 3; let above = -SQUARE * 3 - (odd ? APART * 2 : 0);
  for (const key of keys.slice(half)) { out.push({ key, y: down, up: false }); down = boxOf({ x: 0, y: down, up: false }, lines(key)).bottom + APART + SQUARE; }
  for (const key of keys.slice(0, half).reverse()) { out.push({ key, y: above, up: true }); above = boxOf({ x: 0, y: above, up: true }, lines(key)).top - APART - SQUARE; }
  return out;
}

/** `lines`: how many lines of words somebody has. */
export function placeAgents(keys: readonly string[], ties: readonly Tie[], width: number, lines: (key: string) => number): { height: number; spots: Map<string, Spot> } {
  const partners = new Map(keys.map((k) => [k, new Set<string>()]));
  for (const { a, b } of ties) { partners.get(a)?.add(b); partners.get(b)?.add(a); }
  const spots = new Map<string, Spot>();
  const mid = width / 2;
  let top = PAD;
  const all = sets(keys, ties);
  for (const set of all.filter((s) => s.length > 1)) {
    if (set.length === 2) {
      // Two who only talk to each other.
      set.forEach((k, i) => spots.set(k, { x: width * (i === 0 ? 0.24 : 0.76), y: top + SQUARE, hub: false, up: false }));
      top = Math.max(...set.map((k) => boxOf({ x: 0, y: top + SQUARE, up: false }, lines(k)).bottom)) + PAD * 2;
      continue;
    }
    const hub = set.reduce((best, k) => (partners.get(k)!.size > partners.get(best)!.size ? k : best));
    const ring = ringOrder(set.filter((k) => k !== hub), partners);
    // Clockwise, as the hours go: down on the right, up on the left.
    const right = ring.slice(0, Math.ceil(ring.length / 2)); const left = ring.slice(right.length).reverse();
    const sides = [{ side: 1, at: column(right, lines) }, { side: -1, at: column(left, lines) }];
    const boxes = [...sides.flatMap(({ at }) => at.map((s) => boxOf({ x: 0, ...s }, lines(s.key)))), boxOf({ x: 0, y: 0, up: false }, lines(hub))];
    const centre = top - Math.min(...boxes.map((b) => b.top));
    const tall = Math.max(...sides.flatMap(({ at }) => at.map((s) => Math.abs(s.y)))) + 40;
    const far = Math.min(mid - NAME_W / 2, 210); const near = NAME_W / 2 + 8;
    for (const { side, at } of sides) for (const { key, y, up } of at) spots.set(key, { x: mid + side * (near + (far - near) * Math.sqrt(1 - (y / tall) ** 2)), y: centre + y, hub: false, up });
    spots.set(hub, { x: mid, y: centre, hub: true, up: false });
    top = centre + Math.max(...boxes.map((b) => b.bottom)) + PAD * 2;
  }
  // Without a line to anybody, as a group that talks only inside itself: as many beside each other as there is room for.
  const alone = all.filter((s) => s.length === 1).flat();
  const across = Math.min(alone.length, Math.floor(width / (NAME_W + PAD)) || 1);
  for (let i = 0; i < alone.length; i += across) {
    const row = alone.slice(i, i + across);
    row.forEach((k, j) => spots.set(k, { x: (width * (j + 0.5)) / across, y: top + SQUARE, hub: false, up: false }));
    top = Math.max(...row.map((k) => boxOf({ x: 0, y: top + SQUARE, up: false }, lines(k)).bottom)) + PAD * 2;
  }
  return { height: spots.size === 0 ? 0 : Math.ceil(top - PAD), spots };
}
