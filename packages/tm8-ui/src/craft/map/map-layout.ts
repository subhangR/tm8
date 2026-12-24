/**
 * WHERE EVERYTHING STANDS ON THE ARCHITECTURE MAP. The internet is the ground, at the left. A place is a box on it, with its
 * parts in columns and other places inside. Connections run through the gaps between the columns, each with its number.
 *
 * It is worked out from the map alone, which reads the same whatever order it was written in, so everybody sees the picture
 * that was approved. A view changes what is said about a part and never where it stands.
 *
 *  1. COLUMNS (`columnsOf`): inside a place, what calls stands left of what is called. A door stands first, in the wall.
 *  2. ROWS (`rowsOf`): parts that are connected share a row where they can, with as few crossings as can be found. A line that
 *     passes a column has a row there for itself, so it never runs under a part or through a place it has no end in.
 *  3. DRAWING (`drawn`): rows and columns get their size, and each line its turns in the gaps.
 *  4. NUMBERS (`labelled`): each number stands on its line, clear of the rest, with room beside it for one fact of the view.
 *
 * A blueprint is laid out by `../layout`, which has no places inside places. `Drawing.tsx` draws this.
 */
import { INTERNET, type ArchitectureMap, type ArchitecturePart, type ArchitecturePlace } from '@tm8/contract';
import { isotonic, segmentHitsBox, type Box, type Point } from '../layout';

export interface PlacedPart extends Box {
  /** A door: its left side is the wall of its place. */
  inWall: boolean;
}
export interface PlacedPlace {
  id: string;
  name: string;
  /** Only for a place that stands on its own: the others have no room for it. */
  hint: string | null;
  box: Box;
  /** 0 for a place that stands on its own. */
  depth: number;
  /** Not a place: where the parts are shown that nobody placed. */
  lost: boolean;
  /** The gaps in its left wall, from top to bottom. */
  doors: [number, number][];
  /** Where its name starts, and the room for it. */
  label: Point & { width: number };
}
export interface Route {
  /** From the part it leaves to the part it reaches. */
  points: Point[];
  badge: Point;
  /** The middle of the room for one fact of the view, or null where there is none. */
  slot: Point | null;
}
export interface MapLayout {
  width: number;
  height: number;
  /** Where the internet's name starts. Null when nothing stands on it. */
  ground: Point | null;
  /** A place comes after the place around it. */
  places: PlacedPlace[];
  parts: Map<string, PlacedPart>;
  routes: Map<number, Route>;
}

const PART = { width: 148, height: 60 };
/** A row that only lines pass through. */
const THIN = 20;
/** Between two rows, around the drawing, and between a part and the outline of its place. */
const GAP = 14;
const EDGE = 12;
const INSET = 10;
/** Above the first row of a place: its name, or its name and its hint. */
const NAME = 32;
const NAME_HINT = 50;
/** In a gap between two columns: the room for a number, and for each line that turns there. */
const LANE = 40;
const TRACK = 12;
/** Between two lines at one side of a part. */
const PORT = 24;
/** The radius of a number. */
export const BADGE = 11;

/** A part. Without one it keeps a row free: for a line that passes, or in a place with nothing in it. */
interface Cell { id: string; part: ArchitecturePart | null; inside: Region; col: number; cols: number; row: number; rows: number }
interface Region { id: string; place: Pick<ArchitecturePlace, 'name' | 'hint'>; inside: Region | null; items: Item[]; strips: Item[][]; col: number; cols: number; depth: number }
type Item = Cell | Region;
/** `way`: its two ends from left to right, and the cells it passes between them. `fact`: how wide the widest fact beside its number is. */
interface Link { n: number; from: Cell; to: Cell; way: Cell[]; fact: number }

const isRegion = (item: Item): item is Region => 'strips' in item;
const cellsOf = (item: Item): Cell[] => (isRegion(item) ? item.items.flatMap(cellsOf) : [item]);
const regionsOf = (region: Region): Region[] => [region, ...region.items.filter(isRegion).flatMap(regionsOf)];
const top = (item: Item): number => (isRegion(item) ? Math.min(...item.items.map(top)) : item.row);
const end = (item: Item): number => (isRegion(item) ? Math.max(...item.items.map(end)) : item.row + item.rows);
const move = (item: Item, by: number): void => { if (by !== 0) for (const cell of cellsOf(item)) cell.row += by; };
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** The thing directly in `region` that a cell is, or is in. Null when the cell is not in it. */
function itemIn(region: Region, cell: Cell): Item | null {
  let at: Item = cell;
  while (at.inside !== region) {
    if (at.inside === null) return null;
    at = at.inside;
  }
  return at;
}

export function mapLayout(map: ArchitectureMap): MapLayout {
  const region = (id: string, place: Region['place'], inside: Region | null): Region => {
    const made: Region = { id, place, inside, items: [], strips: [], col: 0, cols: 1, depth: inside ? inside.depth + 1 : -1 };
    inside?.items.push(made);
    return made;
  };
  const cell = (id: string, part: ArchitecturePart | null, inside: Region): Cell => {
    const made: Cell = { id, part, inside, col: 0, cols: 1, row: 0, rows: 1 };
    inside.items.push(made);
    return made;
  };
  const root = region('', map.ground, null);
  const known = new Map<string, Region>([[INTERNET, root]]);
  const regionOf = (id: string): Region => {
    const place = map.places.find((one) => one.id === id)!;
    const found = known.get(id) ?? region(id, place, place.within === null ? root : regionOf(place.within));
    known.set(id, found);
    return found;
  };
  for (const place of map.places) regionOf(place.id);
  const lost = map.parts.some((part) => part.place === null) ? region('', { name: 'Nobody said where', hint: null }, root) : null;
  const cells = new Map(map.parts.map((part) => [part.id, cell(part.id, part, part.place === null ? lost! : regionOf(part.place))]));
  for (const one of regionsOf(root)) if (one.items.length === 0) cell('', null, one);

  const links = map.connections.map((one): Link => ({ n: one.n, from: cells.get(one.from)!, to: cells.get(one.to)!, way: [], fact: Math.min((one.network.port ?? '').length * 7 + 4, 56) }));
  columnsOf(root, links);
  rowsOf(root, links);
  return drawn(root, lost, links);
}

/* ------------------------------------------------------------ 1. columns */

function columnsOf(root: Region, links: readonly Link[]): void {
  const cells = cellsOf(root);
  /* How far a part is from the outside, over connections. It decides which way a loop is opened. */
  const near = new Map<Item, number>();
  const outside = [cells.filter((cell) => cell.inside === root), cells.filter((cell) => cell.part?.is === 'door'), cells.filter((cell) => !links.some((link) => link.to === cell)), cells].find((list) => list.length > 0)!;
  for (let ring = outside, far = 0; ring.length > 0; far += 1) {
    for (const cell of ring) near.set(cell, far);
    ring = [...new Set(ring.flatMap((cell) => links.flatMap((link) => (link.from === cell ? [link.to] : link.to === cell ? [link.from] : []))))].filter((cell) => !near.has(cell));
  }
  const nearest = (item: Item): number => Math.min(...cellsOf(item).map((cell) => near.get(cell) ?? cells.length));

  /** The items in layers: what is called comes after what calls it. */
  const layers = (list: readonly Item[], pairs: readonly (readonly [Item, Item])[]): Item[][] => {
    const items = list.map((item) => ({ item, at: nearest(item) })).sort((a, b) => a.at - b.at || compare(a.item.id, b.item.id)).map(({ item }) => item);
    const count = (a: Item, b: Item) => pairs.filter(([from, to]) => from === a && to === b).length;
    /* Where two call each other, the one that calls more comes first. */
    const calls = new Map(items.map((a, i) => [a, items.filter((b, j) => a !== b && count(a, b) > 0 && (count(a, b) > count(b, a) || (count(a, b) === count(b, a) && i < j)))]));
    const state = new Map<Item, 'open' | 'done'>();
    const openLoops = (a: Item): void => {
      state.set(a, 'open');
      calls.set(a, calls.get(a)!.filter((b) => {
        if (!state.has(b)) openLoops(b);
        return state.get(b) !== 'open';
      }));
      state.set(a, 'done');
    };
    for (const item of items) if (!state.has(item)) openLoops(item);
    const depths = new Map<Item, number>();
    const depth = (item: Item): number => {
      if (!depths.has(item)) depths.set(item, Math.max(-1, ...items.filter((other) => calls.get(other)!.includes(item)).map(depth)) + 1);
      return depths.get(item)!;
    };
    const out: Item[][] = [];
    for (const item of items) (out[depth(item)] ??= []).push(item);
    return out;
  };

  const strip = (region: Region): void => {
    const inner = region.items.filter(isRegion);
    for (const one of inner) strip(one);
    const pairs = links.flatMap(({ from, to }): [Item, Item][] => {
      const [a, b] = [itemIn(region, from), itemIn(region, to)];
      /* A door takes what comes in from outside. What calls it from inside goes out and around, so it says nothing about the order. */
      return a && b && a !== b && !(region !== root && b === to && to.part?.is === 'door') ? [[a, b]] : [];
    });
    if (region !== root) region.strips = layers(region.items, pairs);
    else {
      /* What stands on the internet stands left of every place, and as near to them as it can. */
      const ground = region.items.filter((item) => !isRegion(item));
      const among = (list: readonly Item[]) => pairs.filter(([a, b]) => list.includes(a) && list.includes(b));
      region.strips = [...layers(ground, among(ground).map(([a, b]) => [b, a] as const)).reverse(), ...layers(inner, among(inner))];
    }
  };
  const number = (region: Region, from: number): void => {
    let col = from;
    for (const list of region.strips) {
      for (const item of list) if (isRegion(item)) number(item, col); else item.col = col;
      col += Math.max(...list.map((item) => item.cols));
    }
    region.col = from;
    region.cols = col - from;
  };
  strip(root);
  number(root, 0);
}

/* --------------------------------------------------------------- 2. rows */

/** The way of a line from left to right: in every strip between its two ends it gets a cell of its own. */
function wayOf(link: Link): Cell[] {
  const [left, right] = link.from.col < link.to.col ? [link.from, link.to] : [link.to, link.from];
  const way: Cell[] = [left];
  const pass = (region: Region, from: number, to: number): void => {
    for (const strip of region.strips.slice(from, to)) {
      const cell: Cell = { id: `line ${link.n} ${way.length}`, part: null, inside: region, col: strip[0]!.col, cols: Math.max(...strip.map((item) => item.cols)), row: 0, rows: 1 };
      strip.push(cell);
      region.items.push(cell);
      way.push(cell);
    }
  };
  const at = (item: Item) => item.inside!.strips.findIndex((strip) => strip.includes(item));
  let common = left.inside;
  while (!itemIn(common, right)) common = common.inside!;
  /* Out of the places around its left end, on to the right, and into the places around its right end. */
  for (let item: Item = left; item.inside !== common; item = item.inside!) pass(item.inside!, at(item) + 1, Infinity);
  pass(common, at(itemIn(common, left)!) + 1, at(itemIn(common, right)!));
  const into: Item[] = [];
  for (let item: Item = right; item.inside !== common; item = item.inside!) into.unshift(item);
  for (const item of into) pass(item.inside!, 0, at(item));
  return [...way, right];
}

function rowsOf(root: Region, links: readonly Link[]): void {
  for (const link of links) link.way = link.from.col === link.to.col ? [link.from, link.to] : wayOf(link);
  const cells = cellsOf(root);
  const regions = regionsOf(root);
  const strips = regions.flatMap((region) => region.strips);
  const steps = links.flatMap(({ way }) => way.slice(1).map((right, i) => ({ left: way[i]!, right }))).filter(({ left, right }) => left.col !== right.col);
  const joined = new Map(cells.map((cell) => [cell, steps.flatMap(({ left, right }) => (left === cell ? [right] : right === cell ? [left] : []))]));
  const holds = new Map<Item, Set<Cell>>([...cells, ...regions].map((item) => [item, new Set(cellsOf(item))]));
  /** A store with its columns to itself grows to the rows of what it takes, so it pulls at nothing. */
  const alone = new Set(cells.filter((cell) => {
    let item: Item = cell;
    while (item.inside && item.inside.strips.some((strip) => strip.length === 1 && strip[0] === item)) item = item.inside;
    return cell.part?.is === 'store' && item === root;
  }));

  /** Moves the items of every strip towards what they are connected to: on the left (-1), on the right (1), or on both sides (0). */
  const settle = (region: Region, side: number, free: boolean): void => {
    for (const item of region.items) if (isRegion(item)) settle(item, side, free);
    for (const strip of side > 0 ? [...region.strips].reverse() : region.strips) {
      const wants = new Map(strip.map((item) => {
        const own = holds.get(item)!;
        const pulls = [...own].flatMap((cell) => joined.get(cell)!.filter((other) => !own.has(other) && !alone.has(other) && (side === 0 || Math.sign(other.col - cell.col) === side)).map((other) => other.row - cell.row)).sort((a, b) => a - b);
        const pull = pulls.length === 0 ? 0 : (pulls[(pulls.length - 1) >> 1]! + pulls[pulls.length >> 1]!) / 2;
        return [item, { at: top(item) + pull, tall: end(item) - top(item), weight: pulls.length || 0.3 }];
      }));
      if (free) strip.sort((a, b) => wants.get(a)!.at + wants.get(a)!.tall / 2 - (wants.get(b)!.at + wants.get(b)!.tall / 2));
      let packed = 0;
      const offsets = strip.map((item) => (packed += wants.get(item)!.tall) - wants.get(item)!.tall);
      const fitted = isotonic(strip.map((item, i) => wants.get(item)!.at - offsets[i]!), strip.map((item) => wants.get(item)!.weight));
      let next = -Infinity;
      strip.forEach((item, i) => {
        const at = Math.max(Math.round(fitted[i]!) + offsets[i]!, next);
        move(item, at - top(item));
        next = at + wants.get(item)!.tall;
      });
    }
  };
  /** No empty row, and the first one is 0. */
  const tidy = (): void => {
    const used = new Map([...new Set(cells.map((cell) => cell.row))].sort((a, b) => a - b).map((row, i) => [row, i]));
    for (const cell of cells) cell.row = used.get(cell.row)!;
  };
  /** How hard the picture is to follow: lines that cross, lines that turn, and rows. */
  const cost = (): number => {
    const ways = steps.map(({ left, right }) => ({ from: left.col, to: right.col, a: alone.has(left) ? right.row : left.row, b: alone.has(right) ? left.row : right.row }));
    const rowAt = (way: typeof ways[number], col: number) => way.a + ((way.b - way.a) * (col - way.from)) / (way.to - way.from);
    let sum = Math.max(...cells.map((cell) => cell.row)) * 0.5;
    ways.forEach((way, i) => {
      if (way.a !== way.b) sum += 2 + Math.abs(way.a - way.b);
      for (let j = i + 1; j < ways.length; j += 1) {
        const other = ways[j]!;
        const [from, to] = [Math.max(way.from, other.from), Math.min(way.to, other.to)];
        if (from < to && (rowAt(way, from) - rowAt(other, from)) * (rowAt(way, to) - rowAt(other, to)) < 0) sum += 4;
      }
    });
    return sum;
  };

  const now = () => ({ rows: cells.map((cell) => cell.row), orders: strips.map((strip) => [...strip]) });
  settle(root, 0, false);
  tidy();
  let best = now();
  let least = cost();
  const restore = (): void => {
    cells.forEach((cell, i) => { cell.row = best.rows[i]!; });
    strips.forEach((strip, i) => strip.splice(0, strip.length, ...best.orders[i]!));
  };
  const keepIfBetter = (): boolean => {
    tidy();
    const sum = cost();
    if (sum >= least - 1e-9) return false;
    [best, least] = [now(), sum];
    return true;
  };
  for (const side of [-1, 1, -1, 1, 0, -1, 0, 1, 0]) {
    settle(root, side, true);
    keepIfBetter();
  }
  restore();
  /* Then swap two neighbours at a time, as long as that helps. On a map larger than anybody should draw it finds little, and
     stops the tab for seconds. */
  for (let round = 0, better = steps.length <= 80; better && round < 6; round += 1) {
    better = false;
    for (const strip of strips) {
      for (let i = 0; i + 1 < strip.length; i += 1) {
        [strip[i], strip[i + 1]] = [strip[i + 1]!, strip[i]!];
        for (const side of [0, -1, 1, 0]) settle(root, side, false);
        if (keepIfBetter()) better = true;
        else restore();
      }
    }
  }

  /* A store is as tall as the rows of what it takes, where nothing else stands: then its lines do not have to turn. */
  const collides = () => strips.some((strip) => strip.some((item, i) => strip.slice(i + 1).some((other) => top(item) < end(other) && top(other) < end(item))));
  const grow = (cell: Cell, up: number, down: number): boolean => {
    [cell.row, cell.rows] = [cell.row - up, cell.rows + up + down];
    if (!collides()) return true;
    [cell.row, cell.rows] = [cell.row + up, cell.rows - up - down];
    return false;
  };
  for (const cell of cells) {
    if (cell.part?.is !== 'store') continue;
    const rows = joined.get(cell)!.map((other) => other.row);
    while (end(cell) <= Math.max(...rows) && grow(cell, 0, 1));
    while (cell.row > Math.min(...rows) && grow(cell, 1, 0));
  }
}

/* ------------------------------------------------------------ 3. drawing */

/** A line from left to right with its height at every cell of its way. `back`: between two parts in one column, around their left. */
interface Line { link: Link; left: Cell; right: Cell; way: Cell[]; ys: number[]; back: boolean }
/** Where a line turns in a gap: its heights at the gap's left and at its right side. One that comes back has both at the right. */
interface Turn { line: Line; left: number[]; right: number[] }

function drawn(root: Region, lost: Region | null, links: readonly Link[]): MapLayout {
  const cells = cellsOf(root);
  const regions = regionsOf(root).filter((region) => region !== root);
  const lastCol = (item: Item) => item.col + item.cols - 1;
  const most = (list: readonly number[]) => Math.max(0, ...list);
  /** From a place's outline to its first and last row and column, with the places that start or end there with it. */
  const among = (region: Region, same: (one: Region) => boolean) => region.items.filter(isRegion).filter(same);
  const above = (region: Region): number => {
    const own = region.depth === 0 && region.place.hint !== null ? NAME_HINT : NAME;
    return Math.max(own, ...among(region, (one) => top(one) === top(region)).map((one) => above(one) + (one.col === region.col ? own : INSET)));
  };
  const below = (region: Region): number => INSET + most(among(region, (one) => end(one) === end(region)).map(below));
  const leftOf = (region: Region): number => INSET + most(among(region, (one) => one.col === region.col).map(leftOf));
  const rightOf = (region: Region): number => INSET + most(among(region, (one) => lastCol(one) === lastCol(region)).map(rightOf));

  /* Down the page. */
  const onGround = root.items.some((item) => !isRegion(item) && item.part !== null);
  const rows: { y: number; height: number }[] = [];
  let y = EDGE;
  for (let row = 0; row < end(root); row += 1) {
    y += Math.max(row === 0 && onGround ? NAME_HINT : 0, most(regions.filter((region) => top(region) === row).map(above)));
    const height = cells.some((cell) => cell.part && cell.row <= row && end(cell) > row) ? PART.height : THIN;
    rows.push({ y, height });
    y += height + most(regions.filter((region) => end(region) === row + 1).map(below)) + GAP;
  }
  const height = y - GAP + EDGE;
  const spanOf = (item: Item) => ({ from: rows[top(item)]!.y, to: rows[end(item) - 1]!.y + rows[end(item) - 1]!.height });
  const middle = (cell: Cell): number => { const { from, to } = spanOf(cell); return (from + to) / 2; };

  /* Where the lines leave and reach a part: straight on where they can, the others above and below, nearest the row they go to. */
  const lines = links.map((link): Line => ({ link, left: link.way[0]!, right: link.way.at(-1)!, way: link.way, ys: link.way.map(middle), back: link.from.col === link.to.col }));
  const sides = new Map<string, { cell: Cell; lines: Line[] }>();
  const sideOf = (cell: Cell, line: Line): string => `${!line.back && line.left === cell ? 'right' : 'left'} ${cell.id}`;
  for (const line of lines) {
    for (const cell of [line.left, line.right]) {
      const side = sides.get(sideOf(cell, line)) ?? { cell, lines: [] };
      side.lines.push(line);
      sides.set(sideOf(cell, line), side);
    }
  }
  for (const { cell, lines: here } of sides.values()) {
    const { from, to } = spanOf(cell);
    const put = (line: Line, at: number) => { line.ys[line.left === cell ? 0 : line.ys.length - 1] = at; };
    const goes = here.map((line) => {
      const next = line.left === cell ? line.way[1]! : line.way.at(-2)!;
      const span = spanOf(next);
      /* The row of the next thing on its way, or its own where that is as tall as several rows. */
      return { line, level: next.rows > cell.rows ? Math.min(Math.max(middle(cell), span.from + PART.height / 2), span.to - PART.height / 2) : middle(next) };
    }).sort((a, b) => a.level - b.level || a.line.link.n - b.line.link.n);
    const straight = goes.filter(({ line, level }) => !line.back && level > from + 8 && level < to - 8);
    const spread = (list: typeof goes, center: number, room: number) =>
      list.forEach(({ line }, i) => put(line, center + (i - (list.length - 1) / 2) * Math.min(PORT, room / Math.max(list.length - 1, 1))));
    if (straight.length === 0) {
      spread(goes, middle(cell), to - from - PART.height / 5);
      continue;
    }
    /* Several connections between the same two parts run side by side. */
    for (const level of new Set(straight.map((one) => one.level))) spread(straight.filter((one) => one.level === level), level, 2 * PORT);
    const up = goes.filter((one) => !straight.includes(one) && one.level < straight[0]!.level);
    const down = goes.filter((one) => !straight.includes(one) && one.level >= straight[0]!.level);
    const at = straight.map(({ line }) => line.ys[line.left === cell ? 0 : line.ys.length - 1]!);
    const [first, last] = [Math.min(...at), Math.max(...at)];
    up.forEach(({ line }, i) => put(line, first - (up.length - i) * Math.min(PORT, (first - from - 5) / up.length)));
    down.forEach(({ line }, i) => put(line, last + (i + 1) * Math.min(PORT, (to - 5 - last) / down.length)));
  }
  for (const { ys, left, right, back, ...line } of lines) {
    if (back) continue;
    /* An end that nothing else uses moves over, so a line does not turn for a few pixels. */
    const alone = (cell: Cell) => sides.get(sideOf(cell, { ys, left, right, back, ...line }))!.lines.length === 1;
    const last = ys.length - 1;
    if (Math.abs(ys[1]! - ys[0]!) < PORT && alone(left)) ys[0] = ys[1]!;
    else if (Math.abs(ys[last - 1]! - ys[last]!) < PORT && alone(right)) ys[last] = ys[last - 1]!;
    for (let i = 1; i <= last; i += 1) if (Math.abs(ys[i]! - ys[i - 1]!) < 0.5) ys[i] = ys[i - 1]!;
  }

  /* Across the page: a gap is as wide as the lines that turn in it need. Gap 0 is left of the first column. */
  const turns: Turn[][] = Array.from({ length: root.cols + 1 }, () => []);
  for (const line of lines) {
    if (line.back) turns[line.left.col]!.push({ line, left: [], right: [line.ys[0]!, line.ys[1]!] });
    else line.ys.forEach((to, i) => { if (i > 0 && to !== line.ys[i - 1]) turns[line.way[i]!.col]!.push({ line, left: [line.ys[i - 1]!], right: [to] }); });
  }
  for (const list of turns) inTurn(list);
  /** The gap beside the part a line leaves, and the side of it where fewer lines run together: there stands its number. */
  const gapOf = (line: Line): number => (line.link.from === line.left && !line.back ? line.left.col + 1 : line.link.from.col);
  const atLeft = (line: Line): boolean => {
    const crowd = (cell: Cell) => sides.get(sideOf(cell, line))!.lines.length;
    return !line.back && (line.link.from === line.left) === (crowd(line.link.from) <= (line.way.length > 2 ? 1 : crowd(line.link.to)));
  };
  const gaps: { from: number; to: number; tracks: number }[] = [];
  const colX: number[] = [];
  let x = EDGE;
  for (let gap = 0; gap <= root.cols; gap += 1) {
    const here = lines.filter((line) => gapOf(line) === gap);
    const count = turns[gap]!.length;
    const before = gap === 0 ? 16 : here.some(atLeft) ? LANE - 4 : 14;
    const after = gap === 0 || here.every(atLeft) ? 16 : LANE;
    if (gap > 0) x += most(regions.filter((region) => lastCol(region) === gap - 1).map(rightOf));
    const wide = gap === root.cols || (gap === 0 && count === 0) ? 0 : count === 0 ? LANE : before + count * TRACK + after;
    gaps.push({ from: x, to: x + wide, tracks: x + before });
    x += wide;
    if (gap === root.cols) break;
    x += most(regions.filter((region) => region.col === gap).map(leftOf));
    colX.push(x);
    x += PART.width;
  }
  const width = x + EDGE;

  const boxOf = (region: Region): Box => {
    const { from, to } = spanOf(region);
    const left = colX[region.col]! - leftOf(region);
    return { x: left, y: from - above(region), width: colX[lastCol(region)]! + PART.width + rightOf(region) - left, height: to - from + above(region) + below(region) };
  };
  const parts = new Map<string, PlacedPart>();
  for (const cell of cells) {
    if (!cell.part) continue;
    const { from, to } = spanOf(cell);
    const inWall = cell.part.is === 'door' && cell.inside !== root && cell.inside !== lost && cell.col === cell.inside.col;
    const left = inWall ? boxOf(cell.inside).x : colX[cell.col]!;
    parts.set(cell.id, { x: left, y: from, width: colX[cell.col]! + PART.width - left, height: to - from, inWall });
  }
  const places = regions.map((region): PlacedPlace => {
    const box = boxOf(region);
    /* Its name has the room up to the first place inside that starts at the same height. */
    const beside = among(region, (one) => top(one) === top(region) && one.col > region.col).map((one) => boxOf(one).x);
    return {
      id: region.id, name: region.place.name, hint: region.depth === 0 ? region.place.hint : null, box, depth: region.depth, lost: region === lost,
      doors: region.items.flatMap((item): [number, number][] => { const part = isRegion(item) ? undefined : parts.get(item.id); return part?.inWall ? [[part.y, part.y + part.height]] : []; }).sort((a, b) => a[0] - b[0]),
      label: { x: box.x + INSET + 2, y: box.y + 20, width: Math.min(box.x + box.width, ...beside) - box.x - INSET - 6 },
    };
  }).sort((a, b) => a.depth - b.depth || compare(a.id, b.id));

  const labels = lines.map((line): Labelled => {
    const [a, b] = [parts.get(line.left.id)!, parts.get(line.right.id)!];
    const track = (gap: number) => gaps[gap]!.tracks + (turns[gap]!.findIndex((turn) => turn.line === line) + 0.5) * TRACK;
    const points = [{ x: line.back ? a.x : a.x + a.width, y: line.ys[0]! }];
    line.ys.forEach((to, i) => { if (i > 0 && (line.back || to !== line.ys[i - 1])) points.push({ x: track(line.way[i]!.col), y: line.ys[i - 1]! }, { x: track(line.way[i]!.col), y: to }); });
    points.push({ x: b.x, y: line.ys.at(-1)! });
    const gap = gapOf(line);
    return { n: line.link.n, points: line.link.from === line.left ? points : points.reverse(), fact: line.link.fact, gap: gaps[gap]!, plain: turns[gap]!.length === 0, atLeft: atLeft(line) };
  });
  return { width, height, places, parts, ground: onGround ? { x: EDGE, y: EDGE + 22 } : null, routes: labelled(labels, [...parts.values()], places, { x: 0, y: 0, width, height }) };
}

/** Puts the lines that turn in one gap in the order that crosses least, and that keeps two of them off one another. */
function inTurn(list: Turn[]): void {
  const within = (at: number, turn: Turn) => { const all = [...turn.left, ...turn.right]; return at > Math.min(...all) + 0.5 && at < Math.max(...all) - 0.5; };
  /** What it costs that `a` turns left of `b`. */
  const cost = (a: Turn, b: Turn): number =>
    a.right.filter((at) => within(at, b)).length + b.left.filter((at) => within(at, a)).length + a.right.filter((at) => b.left.some((other) => Math.abs(at - other) < 6)).length * 10;
  list.sort((a, b) => (b.left[0] ?? 0) - (a.left[0] ?? 0) || a.line.link.n - b.line.link.n);
  for (let round = 0, better = true; better && round < list.length; round += 1) {
    better = false;
    for (let i = 0; i + 1 < list.length; i += 1) {
      const [a, b] = [list[i]!, list[i + 1]!];
      if (cost(b, a) < cost(a, b)) {
        [list[i], list[i + 1]] = [b, a];
        better = true;
      }
    }
  }
}

/* ------------------------------------------------------------ 4. numbers */

/** `plain`: no line turns in the gap its number stands in. */
interface Labelled { n: number; points: Point[]; fact: number; gap: { from: number; to: number }; plain: boolean; atLeft: boolean }

function labelled(lines: readonly Labelled[], parts: readonly Box[], places: readonly PlacedPlace[], page: Box): Map<number, Route> {
  const around = (at: Point, width: number, height: number): Box => ({ x: at.x - width / 2, y: at.y - height / 2, width, height });
  const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const segments = lines.flatMap(({ n, points }) => points.slice(1).map((to, i) => ({ n, from: points[i]!, to })));
  /* A wall is a line too, and a place has a name. */
  const walls = places.flatMap(({ box, label }): Box[] => [
    { x: box.x - 1, y: box.y, width: 2, height: box.height }, { x: box.x + box.width - 1, y: box.y, width: 2, height: box.height },
    { x: box.x, y: box.y - 1, width: box.width, height: 2 }, { x: box.x, y: box.y + box.height - 1, width: box.width, height: 2 },
    { x: label.x, y: label.y - 12, width: Math.min(label.width, 150), height: 14 },
  ]);
  /* The head of a line stands on the side of the part it reaches. */
  const heads = lines.map(({ points }): Box => { const [before, tip] = [points.at(-2)!, points.at(-1)!]; return { x: before.x < tip.x ? tip.x - 8 : tip.x, y: tip.y - 4, width: 8, height: 8 }; });
  const placed: Box[] = [];
  /** How badly a label would stand here: 0 is clear. `own`: the line it belongs to, which a number stands on. */
  const trouble = (box: Box, own?: number): number => (overlap(box, page) < box.width * box.height - 0.5 ? 1000 : 0)
    + [...parts, ...heads, ...placed].reduce((sum, other) => sum + overlap(box, other), 0) * 4 + walls.reduce((sum, wall) => sum + overlap(box, wall), 0)
    + segments.filter((one) => one.n !== own && segmentHitsBox(one.from, one.to, box)).length * 60;

  const badges = lines.map(({ n, points, gap, plain, atLeft }): Point => {
    const lanes = plain ? [(gap.from + gap.to) / 2] : [gap.from + LANE / 2 - 2, gap.to - LANE / 2 - 2];
    const wish = lanes[plain || atLeft ? 0 : 1]!;
    const spots = points.slice(1).flatMap((to, i): { at: Point; far: number }[] => {
      const from = points[i]!;
      if (from.y !== to.y) return Math.abs(from.y - to.y) < 3 * BADGE ? [] : [0.5, 0.3, 0.7].map((share) => ({ at: { x: from.x, y: from.y + (to.y - from.y) * share }, far: 12 + Math.abs(share - 0.5) * 10 }));
      const [low, high] = [Math.min(from.x, to.x) + BADGE + 3, Math.max(from.x, to.x) - BADGE - 3];
      return [...lanes, wish + 14, wish - 14, (low + high) / 2, low + 8, high - 8].filter((x) => x >= low && x <= high).map((x) => ({ at: { x, y: from.y }, far: Math.abs(x - wish) / 4 }));
    });
    const middle = { x: (points[0]!.x + points[1]!.x) / 2, y: (points[0]!.y + points[1]!.y) / 2 };
    const best = spots.map(({ at, far }) => ({ at, sum: trouble(around(at, 2 * BADGE + 4, 2 * BADGE + 4), n) + far })).sort((a, b) => a.sum - b.sum)[0]?.at ?? middle;
    placed.push(around(best, 2 * BADGE, 2 * BADGE));
    return best;
  });
  return new Map(lines.map(({ n, points, fact }, i) => {
    const badge = badges[i]!;
    const wide = Math.max(fact, 16);
    const beside = BADGE + 4 + wide / 2;
    const spots = [[0, -20], [0, 20], [-beside, 0], [beside, 0], [4 - beside, -12], [beside - 4, -12], [4 - beside, 12], [beside - 4, 12]].map(([right, down]) => ({ x: badge.x + right!, y: badge.y + down! }));
    const slot = spots.find((spot) => trouble(around(spot, wide, 13)) === 0) ?? null;
    if (slot) placed.push(around(slot, wide, 13));
    return [n, { points, badge, slot }];
  }));
}
