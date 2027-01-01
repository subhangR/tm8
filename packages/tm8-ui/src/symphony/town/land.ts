/**
 * WHERE EVERYTHING STANDS. The places lie round the camp, always in the same directions. In each the desks stand in half
 * circles before its symbol. A place grows when it has to and the others step back a little, and what has a seat keeps it
 * for as long as it stays there. A team has a round of its own, beside the place where most of its work is. Units are of the
 * land, and both views use them. No React and no drawing here.
 */
import { botOf, type BotLook } from '../../bots/resolve';
import { LONG_MS, NO_EXTRAS, clockOf, freshKind, type Clock, type Extras, type FreshKind } from './extras';
import { hasDesk, roleOf, STOOL } from './roles';
import { PLACE, PLACES, scatter, teamAt, teamOf, type Town, type TownAgent, type TownPlace, type TownSpot } from './model';

export type At = readonly [x: number, z: number];
export interface Disc { x: number; z: number; r: number }
export interface Mate { id: string; name: string; model: string | null; avatar?: string | null | undefined; /** What it was made for: `coordinator`, `worker`. */ mode?: string | null; /** How many things it remembers. */ memories?: number | undefined }
/** What its teammate remembers is in a pack on its back: none, some things, or many. */
export type Pack = 'some' | 'full' | null;
export const packOf = (memories: number | undefined): Pack => (!memories ? null : memories < 20 ? 'some' : 'full');
/** Something in the air: from, to, and how far on its way it is, from 0 to 1. */
export interface Flight { what: 'letter' | FreshKind; from: At; to: At; t: number }
/** A thing on the pile, and for how many seconds it has been there. */
export interface Lying { id: string; what: FreshKind; n: number; age: number }
interface Yard { team: string | null; seats: number; x: number; z: number; r: number }
interface Centre extends Disc { /** Where the round road passes it. */ gate: At }
/** An agent on its way or at its desk. */
export interface Walker { agent: TownAgent; x: number; z: number; dir: number; size: number; moving: boolean; age: number; gone: boolean; place: TownPlace | 'camp'; goal: At | null; path: At[] }

const TAU = Math.PI * 2;
/** The same place always gives the same number, from 0 to 1. */
export function chance(x: number, y: number): number {
  let h = Math.trunc(x) * 374_761_393 + Math.trunc(y) * 668_265_263;
  h = (h ^ (h >> 13)) * 1_274_126_177;
  return ((h ^ (h >> 16)) >>> 0) / 4_294_967_296;
}
/** 0, 1, -1, 2, -2: from the middle outwards. */
const outwards = (i: number): number => (i % 2 ? 1 : -1) * ((i + 1) >> 1);

/* ------------------------------------------------ seats, rounds and beds */

const ROW = { desk: { first: 5.9, step: 3.7, gap: 3.7, span: 4.2 }, tree: { first: 5.2, step: 2.5, gap: 2.5, span: 4.6 } } as const;
export function rowOf(place: TownPlace, row: number): { r: number; seats: number; turn: number } {
  const { first, step, gap, span } = ROW[place === 'done' ? 'tree' : 'desk'], r = first + step * row;
  return { r, seats: Math.floor((span * r) / gap) + 1, turn: gap / r };
}
/** The first seat is right in front, the next ones left and right of it. */
function seatAt(place: TownPlace, seat: number): At {
  let row = 0, of = rowOf(place, 0), i = seat;
  while (i >= of.seats) { i -= of.seats; row += 1; of = rowOf(place, row); }
  const a = (outwards(i) + (of.seats % 2 ? 0 : .5)) * of.turn + (place === 'done' ? (chance(i, row) - .5) * .12 : 0);
  return [Math.sin(a) * of.r, Math.cos(a) * of.r];
}
function rowsFor(place: TownPlace, count: number): number {
  let row = 0, room = rowOf(place, 0).seats;
  while (room < count) { row += 1; room += rowOf(place, row).seats; }
  return row + 1;
}
const radiusOf = (place: TownPlace, rows: number): number => rowOf(place, rows - 1).r + (place === 'done' ? 2.2 : 2.9);
/** Only so many desks without an agent, or trees, are drawn in one place. Its name still counts them all. */
const IDLE_MAX: Readonly<Partial<Record<TownPlace, number>>> = { plan: 28, done: 56 };

/** The sizes a team's round comes in: one ring for up to ten, and then ring round ring. */
function roomFor(count: number): number {
  if (count <= 10) return count <= 4 ? 4 : count <= 7 ? 7 : 10;
  let rings = 2;
  while (3 * rings * (rings + 1) < count) rings += 1;
  return 3 * rings * (rings + 1);
}
function ringsOf(seats: number): { seats: number; r: number }[] {
  if (seats <= 10) return [{ seats, r: Math.max(3.4, (seats * 3.6) / TAU) }];
  return Array.from({ length: Math.round(Math.sqrt(seats / 3 + .25) - .5) }, (_, i) => ({ seats: 6 * (i + 1), r: 3.7 + i * 3.6 }));
}
const roundOf = (seats: number): number => ringsOf(seats).at(-1)!.r + 2.3;
const chairs = new Map<number, At[]>();
function chairAt(seats: number, chair: number): At {
  const all = chairs.get(seats) ?? ringsOf(seats).flatMap((ring) => Array.from({ length: ring.seats }, (_, k) => { const a = ((2 * k + 1) * Math.PI) / ring.seats; return a > Math.PI + .001 ? a - TAU : a; })
    .sort((a, b) => Math.abs(a) - Math.abs(b)).map((a): At => [Math.sin(a) * ring.r, Math.cos(a) * ring.r]));
  chairs.set(seats, all);
  return all[chair]!;
}
export const BEDS = 42;
/** So many of each kind lie on the platform. */
export const PILE = 12;
function bedAt(bed: number): At {
  const [r, of, from] = bed < 8 ? [4.4, 8, 0] : bed < 22 ? [7.5, 14, 8] : [10.4, 20, 22], a = ((bed - from) / of) * TAU + .35 + from;
  return [Math.sin(a) * r, Math.cos(a) * r];
}
const campFor = (mates: number): number => (mates <= 8 ? 6.8 : mates <= 22 ? 9.8 : 12.6);

/* ------------------------------------------------------------- the island */

const GAP = 3.2, SHORE = 6.5, ASIDE = .5;
const unit = (place: TownPlace): { x: number; z: number; far: number } => { const [x, z] = PLACE[place].at, far = Math.hypot(x, z); return { x: x / far, z: z / far, far }; };

function inside(ring: readonly At[], x: number, z: number): boolean {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [ax, az] = ring[i]!, [bx, bz] = ring[j]!;
    if ((az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax) odd = !odd;
  }
  return odd;
}

/** Plots touch their place on the side away from the camp, the oldest one closest. */
function pack(yards: Yard[], place: TownPlace, r0: number): void {
  const [ax, az] = PLACE[place].at, face = Math.atan2(ax, az), set: Yard[] = [];
  for (const yard of yards) {
    yard.r = roundOf(yard.seats);
    let best = Infinity;
    for (let i = 0; i < 21; i += 1) {
      const a = outwards(i) * .08, s = Math.sin(face + a), c = Math.cos(face + a);
      for (let d = r0 + yard.r - .6; d + Math.abs(a) * 3 < best; d += .7) {
        if (!set.every((o) => Math.hypot(o.x - s * d, o.z - c * d) >= o.r + yard.r + 1.1)) continue;
        best = d + Math.abs(a) * 3;
        yard.x = s * d;
        yard.z = c * d;
        break;
      }
    }
    set.push(yard);
  }
}

export class Land {
  town: Town | null = null;
  centres = Object.fromEntries(PLACES.map((place) => [place, { x: 0, z: 0, r: 1, gate: [0, 0] }])) as unknown as Record<TownPlace, Centre>;
  rows = Object.fromEntries(PLACES.map((place) => [place, 1])) as Record<TownPlace, number>;
  camp = 0;
  discs: Disc[] = [];
  /** The round road past every place, as a smooth closed line. */
  road: At[] = [];
  trees: { x: number; z: number; kind: number; size: number }[] = [];
  box = { x0: 0, x1: 1, z0: 0, z1: 1 };
  /** Goes up when the ground itself has changed. */
  shape = 0;
  walkers = new Map<string, Walker>();
  resting: { mate: Mate; look: BotLook; x: number; z: number; dir: number }[] = [];
  free = 0;
  extras: Extras = NO_EXTRAS;
  /** What lies on the platform, the oldest of each kind first. Not more than `PILE` of each are drawn. */
  pile: Lying[] = [];
  flights: Flight[] = [];
  clock: Clock | null = null;
  /** The post office, where the Space has a dispatcher. It is open while one works. */
  post: 'open' | 'shut' | null = null;
  /** By advisor: where its stool stands, and the round it is on. */
  stools = new Map<string, { at: At; round: string | null }>();
  /** By teammate. */
  packs = new Map<string, Pack>();

  private seats = new Map<string, { place: TownPlace; seat: number }>();
  private yards = Object.fromEntries(PLACES.map((place) => [place, [] as Yard[]])) as Record<TownPlace, Yard[]>;
  private chairs = new Map<string, { team: string; chair: number }>();
  private key = '';
  private mid = 0;
  private ring: At[] = [];

  /** The town has changed. What was there keeps its seat. */
  settle(town: Town, mates: readonly Mate[]): void {
    const first = this.town === null;
    this.town = town;
    this.seatTeams(town);
    this.seatTasks(town);
    this.reshape(mates.length);
    const sorts = [...town.agents.values()].some((agent) => town.spots.get(agent.spot)?.seat === 'post');
    this.post = sorts ? 'open' : mates.some((mate) => roleOf(mate.name, mate.mode) === 'dispatcher') ? 'shut' : null;
    this.seatAdvisors(town, mates);
    this.packs = new Map(mates.map((mate) => [mate.id, packOf(mate.memories)]));
    this.staff(town, mates, first);
  }

  /** Which things are new, which letters wait and what the clock says. What came since the last time comes flying. */
  dress(extras: Extras, now: number): void {
    const before = this.extras, had = new Map(this.pile.map((one) => [one.id, one])), first = before === NO_EXTRAS;
    this.extras = extras;
    this.clock = clockOf(extras.loops, now);
    /* The last of each kind, the newest on top. */
    const count: Record<FreshKind, number> = { papers: 0, picture: 0, box: 0 }, shown = extras.fresh.filter((e) => (count[freshKind(e.kind)!] += 1) <= PILE).reverse();
    const n: Record<FreshKind, number> = { papers: 0, picture: 0, box: 0 };
    this.pile = shown.map((e): Lying => { const what = freshKind(e.kind)!; n[what] += 1; return { id: e.id, what, n: n[what] - 1, age: had.get(e.id)?.age ?? (first || before.fresh.length === 0 ? 9 : 0) }; });
    if (first) return;
    /* What was opened flies to where it belongs. */
    for (const one of had.values()) if (!extras.fresh.some((e) => e.id === one.id)) { const to = this.centres[one.what === 'box' ? 'review' : 'docs']; this.fly({ what: one.what, from: this.platform(), to: [to.x, to.z], t: 0 }); }
    for (const [head, letters] of extras.mail) {
      const known = new Set(before.mail.get(head)?.map((one) => one.id)), to = this.mailboxAt(head);
      for (const letter of letters) { const from = letter.from ? this.walkers.get(letter.from) : undefined; if (!known.has(letter.id) && from && to) this.fly({ what: 'letter', from: [from.x, from.z], to, t: 0 }); }
    }
    const last = new Map(before.said.map((one) => [`${one.a} ${one.b}`, one.at]));
    for (const { a, b, at } of before.said.length > 0 ? extras.said : []) {
      const from = this.walkers.get(a), to = this.walkers.get(b);
      if ((last.get(`${a} ${b}`) ?? '') < at && from && to) this.fly({ what: 'letter', from: [from.x, from.z], to: [to.x, to.z], t: 0 });
    }
  }
  packFor(agent: TownAgent): Pack { return this.packs.get(agent.session.teammate?.id ?? '') ?? null; }
  private fly(one: Flight): void { if (this.flights.length < 24) this.flights.push(one); }
  /** In front of the camp, between two ways. */
  platform(): At { return [(this.camp + 4) * .8, (this.camp + 4) * .6]; }
  clockAt(): At { return [-(this.camp + 2.4) * .8, (this.camp + 2.4) * .6]; }
  /** Beside the camp, between the ways to Planning and to Research. */
  postAt(): At { return [-(this.camp + 3.5) * .89, -(this.camp + 3.5) * .45]; }
  /** In front of the coordinator. No desk of a round stands right in front. */
  mailboxAt(head: string): At | null { const round = this.roundAt(head); return round && [round.x, round.z + 2.2]; }
  /** How many letters wait for it, and whether one of them has waited for long. */
  mailOf(head: string, now: number): { letters: number; long: boolean } { const all = this.extras.mail.get(head) ?? []; return { letters: all.length, long: all.some((one) => now - one.at > LONG_MS) }; }

  private seatTeams(town: Town): void {
    for (const place of PLACES) {
      const yards = this.yards[place];
      for (const yard of yards) if (!town.teams.some((team) => team.head === yard.team && team.place === place)) yard.team = null;
      while (yards.length > 0 && yards.at(-1)!.team === null) yards.pop();
    }
    const kept = new Map<string, { team: string; chair: number }>();
    for (const team of town.teams) {
      const taken = new Set<number>();
      for (const kid of team.kids) { const had = this.chairs.get(kid); if (had?.team === team.head) { taken.add(had.chair); kept.set(kid, had); } }
      for (const kid of team.kids) {
        if (kept.has(kid)) continue;
        let chair = 0;
        while (taken.has(chair)) chair += 1;
        taken.add(chair);
        kept.set(kid, { team: team.head, chair });
      }
      const seats = roomFor(Math.max(0, ...taken) + 1), yards = this.yards[team.place];
      let yard = yards.find((one) => one.team === team.head) ?? yards.find((one) => one.team === null);
      if (!yard) { yard = { team: null, seats, x: 0, z: 0, r: 0 }; yards.push(yard); }
      yard.team = team.head;
      yard.seats = Math.max(yard.seats, seats);
    }
    this.chairs = kept;
  }

  /** At the edge of the round of the one it sits beside, behind a desk, or at its own place by the fire. */
  private seatAdvisors(town: Town, mates: readonly Mate[]): void {
    this.stools = new Map();
    const beside = new Map<string, number>();
    for (const agent of [...town.agents.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      if (town.spots.get(agent.spot)?.seat !== 'stool') continue;
      const host = town.agents.get(agent.beside ?? ''), team = host && teamOf(town, host.id), round = team && this.roundAt(team.head), key = team?.head ?? host?.spot ?? '', n = beside.get(key) ?? 0, desk = host && this.spotAt(host.spot);
      beside.set(key, n + 1);
      if (team && round) {
        /* Between two desks, and never where its name or its mailbox is. */
        const of = ringsOf(PLACES.flatMap((place) => this.yards[place]).find((one) => one.team === team.head)!.seats).at(-1)!.seats, a = outwards(n + 1) * (TAU / of);
        this.stools.set(agent.id, { at: [round.x + Math.sin(a) * (round.r - 1), round.z + Math.cos(a) * (round.r - 1)], round: team.head });
      } else this.stools.set(agent.id, { at: desk ? [desk[0] - 1.95 - n * 1.2, desk[1] - 1.1] : this.bed(agent.session.teammate?.id ?? '', mates), round: null });
    }
  }
  private bed(id: string, mates: readonly Mate[]): At { return bedAt(Math.max(0, mates.findIndex((mate) => mate.id === id)) % BEDS); }

  private seatTasks(town: Town): void {
    const next = new Map<string, { place: TownPlace; seat: number }>(), idle = new Map<TownPlace, number>();
    const loose = [...town.spots.values()].filter((spot) => hasDesk(spot.seat) && !teamAt(town, spot)).sort((a, b) => PLACES.indexOf(a.place) - PLACES.indexOf(b.place) || Number(b.agents.length > 0) - Number(a.agents.length > 0) || (a.place === 'done' ? -1 : 1) * (a.id < b.id ? -1 : 1));
    const taken = Object.fromEntries(PLACES.map((place) => [place, new Set<number>()])) as Record<TownPlace, Set<number>>;
    const has = (spot: TownSpot): boolean => {
      if (spot.agents.length > 0 || spot.asks || spot.broke) return true;
      const count = (idle.get(spot.place) ?? 0) + 1;
      idle.set(spot.place, count);
      return count <= (IDLE_MAX[spot.place] ?? 20);
    };
    const waiting: TownSpot[] = [];
    const kept = (spot: TownSpot): boolean => this.seats.get(spot.id)?.place === spot.place;
    for (const spot of [...loose.filter(kept), ...loose.filter((one) => !kept(one))]) {
      if (!has(spot)) continue;
      const had = this.seats.get(spot.id);
      if (had?.place === spot.place) { next.set(spot.id, had); taken[spot.place].add(had.seat); } else waiting.push(spot);
    }
    for (const spot of waiting) {
      let seat = 0;
      while (taken[spot.place].has(seat)) seat += 1;
      taken[spot.place].add(seat);
      next.set(spot.id, { place: spot.place, seat });
    }
    this.seats = next;
  }

  /** The places step back as far as their sizes ask, and no further, always in the same directions. */
  private reshape(mates: number): void {
    const most = Object.fromEntries(PLACES.map((place) => [place, 0])) as Record<TownPlace, number>;
    for (const { place, seat } of this.seats.values()) most[place] = Math.max(most[place], seat + 1);
    for (const place of PLACES) this.rows[place] = Math.max(this.rows[place], rowsFor(place, most[place]));
    this.camp = Math.max(this.camp, campFor(mates));
    const key = JSON.stringify([this.rows, this.camp, PLACES.map((place) => this.yards[place].map((yard) => yard.seats))]);
    if (key === this.key) return;
    this.key = key;
    this.shape += 1;
    const sides = PLACES.map((place) => {
      const r = radiusOf(place, this.rows[place]);
      pack(this.yards[place], place, r);
      return { ...unit(place), r, off: 0, parts: [{ x: 0, z: 0, r }, ...this.yards[place].map(({ x, z, r: size }) => ({ x, z, r: size }))] };
    });
    const fits = (side: (typeof sides)[number], off: number): boolean => side.parts.every((part, n) => {
      const x = side.x * off + part.x, z = side.z * off + part.z;
      return Math.hypot(x, z) >= part.r + this.camp + GAP * (n ? 2.8 : 1.9)
        && sides.every((other) => other === side || other.parts.every((o) => Math.hypot(other.x * other.off + o.x - x, other.z * other.off + o.z - z) >= part.r + o.r + GAP));
    });
    for (let scale = 8; scale < 400; scale += 1) {
      for (const side of sides) side.off = side.far * scale;
      if (sides.every((side) => fits(side, side.off))) break;
    }
    for (let n = 0, moved = true; moved && n < 200; n += 1) {
      moved = false;
      for (const side of sides) if (fits(side, side.off - .5)) { side.off -= .5; moved = true; }
    }
    sides.forEach((side, i) => {
      const near = side.off - side.r - GAP * .75;
      this.centres[PLACES[i]!] = { x: side.x * side.off, z: side.z * side.off, r: side.r, gate: [side.x * near, side.z * near] };
    });
    this.discs = sides.flatMap((side) => side.parts.map((part) => ({ x: side.x * side.off + part.x, z: side.z * side.off + part.z, r: part.r })));
    this.box = {
      x0: Math.min(...this.discs.map((d) => d.x - d.r)) - SHORE, x1: Math.max(...this.discs.map((d) => d.x + d.r)) + SHORE,
      z0: Math.min(...this.discs.map((d) => d.z - d.r)) - SHORE, z1: Math.max(...this.discs.map((d) => d.z + d.r)) + SHORE,
    };
    const gates = PLACES.map((place) => this.centres[place].gate);
    this.mid = gates.reduce((sum, gate) => sum + Math.hypot(...gate), 0) / gates.length + 5;
    this.road = gates.flatMap((b, i) => {
      const a = gates[(i + 7) % 8]!, c = gates[(i + 1) % 8]!, d = gates[(i + 2) % 8]!;
      return Array.from({ length: 8 }, (_, s): At => {
        const t = s / 8, on = (k: 0 | 1) => .5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3);
        return [on(0), on(1)];
      });
    });
    this.ring = this.road.filter((_, i) => i % 2 === 0);
    this.trees = this.plant();
  }

  /** How far a point is from the water's edge. Below zero is land. */
  shore(x: number, z: number): number {
    const soft = 7;
    let d = Math.hypot(x, z) - this.mid;
    for (const disc of this.discs) {
      const to = Math.hypot(x - disc.x, z - disc.z) - disc.r - SHORE + 1.6, h = Math.max(soft - Math.abs(d - to), 0) / soft;
      d = Math.min(d, to) - (h * h * soft) / 4;
    }
    for (let i = 0; i < this.ring.length; i += 2) d = Math.min(d, Math.hypot(x - this.ring[i]![0], z - this.ring[i]![1]) - 11.5);
    if (d > -4 && inside(this.ring, x, z)) d = -4;
    return d + .7 * Math.sin(x * .21 + 1) + .7 * Math.sin(z * .25 + 2) + .4 * Math.sin((x + z) * .43);
  }

  private plant(): Land['trees'] {
    const out: Land['trees'] = [], { x0, x1, z0, z1 } = this.box;
    for (let i = Math.floor(x0 / 3); i < x1 / 3; i += 1) for (let j = Math.floor(z0 / 3); j < z1 / 3; j += 1) {
      const h = chance(i + 40, j + 70), x = (i + chance(i, j + 9)) * 3, z = (j + chance(i + 5, j)) * 3;
      if (h > .3 || Math.hypot(x, z) < this.mid + 1 || this.shore(x, z) > -2.6) continue;
      if (this.discs.some((d) => Math.hypot(x - d.x, z - d.z) <= d.r + (z > d.z ? 3 : 1.4)) || inside(this.ring, x, z) || this.road.some((p) => Math.hypot(x - p[0], z - p[1]) <= 3.2)) continue;
      const k = (h * 97) % 1;
      out.push({ x, z, kind: Math.trunc(k * 3), size: k });
    }
    return out;
  }

  /* ---------------------------------------------------------- who stands where */

  /** A team's round. */
  roundAt(head: string): Disc | null {
    for (const place of PLACES) {
      const yard = this.yards[place].find((one) => one.team === head);
      if (yard) { const c = this.centres[place]; return { x: c.x + yard.x, z: c.z + yard.z, r: yard.r }; }
    }
    return null;
  }
  /** Where an agent of a team stands on its round. */
  memberAt(agentId: string): At | null {
    const team = this.town && teamOf(this.town, agentId), round = team && this.roundAt(team.head);
    if (!team || !round) return null;
    if (team.head === agentId) return [round.x, round.z];
    const chair = this.chairs.get(agentId), yard = PLACES.flatMap((place) => this.yards[place]).find((one) => one.team === team.head)!;
    if (!chair) return null;
    const [x, z] = chairAt(yard.seats, chair.chair);
    return [round.x + x, round.z + z];
  }
  /** The desk or the tree of a task. Null: it is counted, and not drawn. */
  spotAt(id: string): At | null {
    const had = this.seats.get(id);
    if (had) { const c = this.centres[had.place], [x, z] = seatAt(had.place, had.seat); return [c.x + x, c.z + z]; }
    const agent = this.town?.spots.get(id)?.agents[0], seat = this.town?.spots.get(id)?.seat;
    if (agent && seat === 'post') return this.postOf(agent);
    if (agent && seat === 'stool') return this.stools.get(agent)?.at ?? null;
    return agent ? this.memberAt(agent) : null;
  }
  /** Between the rack and the counter, one beside the other. */
  private postOf(agentId: string): At {
    const [x, z] = this.postAt(), all = [...this.town!.agents.values()].filter((agent) => this.town!.spots.get(agent.spot)?.seat === 'post').map((agent) => agent.id).sort();
    return [x + outwards(all.indexOf(agentId) % 3) * 1.5, z + .1];
  }
  placeAt(x: number, z: number): TownPlace | null {
    return PLACES.find((place) => { const c = this.centres[place]; return Math.hypot(x - c.x, z - c.z) < c.r + .6; }) ?? null;
  }
  teamAt(x: number, z: number): string | null {
    return this.town?.teams.find(({ head }) => { const round = this.roundAt(head); return round && Math.hypot(x - round.x, z - round.z) < round.r; })?.head ?? null;
  }

  /** Behind the desk and a little to the left, so the thing on the desk hides nobody's face. */
  private standOf(agent: TownAgent): { at: At; place: TownPlace | 'camp' } | null {
    const town = this.town!, team = teamOf(town, agent.id), on = team && this.memberAt(agent.id);
    if (team && on) return { at: team.head === agent.id ? on : [on[0] - ASIDE, on[1] - .95], place: team.place };
    const spot = town.spots.get(agent.spot), at = spot && this.spotAt(spot.id);
    if (!spot || !at) return null;
    if (!hasDesk(spot.seat)) { const host = town.agents.get(agent.beside ?? ''); return { at, place: spot.seat === 'post' || !host ? 'camp' : this.stools.get(agent.id)?.round ? teamOf(town, host.id)!.place : town.spots.get(host.spot)!.place }; }
    const n = spot.agents.indexOf(agent.id);
    return { at: [at[0] - ASIDE + outwards(n % 3) * 1.7, at[1] - .95 - Math.trunc(n / 3) * 1.5], place: spot.place };
  }
  sizeOf(agentId: string): number {
    const team = this.town && teamOf(this.town, agentId);
    return !team ? (this.stools.get(agentId)?.round ? .9 : 1) : team.head === agentId ? 1.3 : .84;
  }

  private staff(town: Town, mates: readonly Mate[], first: boolean): void {
    const busy = new Set<string>();
    for (const agent of town.agents.values()) if (agent.session.teammate) busy.add(agent.session.teammate.id);
    const bed = (id: string): At => this.bed(id, mates);
    for (const agent of town.agents.values()) {
      const stand = this.standOf(agent);
      if (!stand) continue;
      let walker = this.walkers.get(agent.id);
      if (!walker) {
        /* A new helper steps out of the one that started it, and who was sent out leaves from the post office. Everybody else comes from the camp. */
        const from = first ? null : this.walkers.get(agent.lead ?? agent.by ?? '');
        const [x, z] = first ? stand.at : from ? [from.x, from.z] : bed(agent.session.teammate?.id ?? '');
        walker = { agent, x, z, dir: 0, size: first ? this.sizeOf(agent.id) : from && agent.lead ? .15 : 1, moving: false, age: (scatter(agent.id) % 70) / 10, gone: false, place: first ? stand.place : from?.place ?? 'camp', goal: first ? stand.at : null, path: [] };
        this.walkers.set(agent.id, walker);
      }
      walker.agent = agent;
      walker.gone = false;
      this.send(walker, stand.at, stand.place);
    }
    /* One that broke off does not walk home. It lies at its desk (`TownSpot.broke`). */
    for (const spot of town.spots.values()) if (spot.broke) this.walkers.delete(spot.broke.id);
    for (const walker of this.walkers.values()) {
      if (town.agents.has(walker.agent.id) || walker.gone) continue;
      walker.gone = true;
      const lead = this.walkers.get(walker.agent.lead ?? '');
      if (lead && !lead.gone) this.send(walker, [lead.x, lead.z], lead.place); else this.send(walker, bed(walker.agent.session.teammate?.id ?? ''), 'camp');
    }
    const resting = mates.filter((mate) => !busy.has(mate.id));
    this.free = resting.length;
    this.resting = resting.flatMap((mate) => { const n = mates.indexOf(mate); if (n >= BEDS) return []; const [x, z] = bedAt(n); return [{ mate, look: botOf(mate), x, z, dir: Math.atan2(-x, -z) * .35 }]; });
  }

  /** Along the round road, when the way leads to another place. */
  private send(walker: Walker, to: At, place: TownPlace | 'camp'): void {
    if (walker.goal && walker.goal[0] === to[0] && walker.goal[1] === to[1]) return;
    const path: At[] = [];
    if (walker.place !== place) {
      if (walker.place !== 'camp') {
        path.push(this.centres[walker.place].gate);
        if (place !== 'camp') {
          const from = PLACES.indexOf(walker.place), until = PLACES.indexOf(place), step = (until - from + 8) % 8 <= 4 ? 1 : -1;
          for (let i = from * 8; i !== until * 8; i = (i + step + 64) % 64) path.push(this.road[i]!);
        }
      }
      if (place !== 'camp') path.push(this.centres[place].gate);
    }
    walker.path = [...path, to];
    walker.goal = to;
    walker.place = place;
  }

  /** Time passes: everybody takes a step. */
  step(seconds: number): void {
    for (const one of this.pile) one.age += seconds;
    for (const one of this.flights) one.t += seconds / 1.7;
    this.flights = this.flights.filter((one) => one.t < 1);
    for (const [id, walker] of this.walkers) {
      walker.age += seconds;
      const size = walker.gone && walker.agent.lead && walker.path.length <= 1 ? .2 : this.sizeOf(id);
      walker.size += (size - walker.size) * Math.min(1, seconds * 3);
      let left = seconds * (walker.path.length > 5 ? 13 : 7);
      walker.moving = false;
      while (walker.path.length > 0 && left > 0) {
        const [x, z] = walker.path[0]!, far = Math.hypot(x - walker.x, z - walker.z);
        if (far > .01) { walker.dir = Math.atan2(x - walker.x, z - walker.z); walker.moving = true; }
        if (far <= left) { walker.x = x; walker.z = z; walker.path.shift(); left -= far; } else { walker.x += ((x - walker.x) / far) * left; walker.z += ((z - walker.z) / far) * left; left = 0; }
      }
      if (walker.moving) continue;
      walker.dir = 0;
      if (walker.gone) this.walkers.delete(id);
    }
  }
  /** Everybody is where they go. For those who want no movement. */
  arrive(): void { this.flights = []; for (const one of this.pile) one.age = 9; for (const walker of this.walkers.values()) { const last = walker.path.at(-1); if (last) { [walker.x, walker.z] = last; walker.path = []; } walker.size = this.sizeOf(walker.agent.id); } this.step(0); }

  /** Where something is that was picked: an agent, a team's round, or a desk. */
  where(id: string): Disc | null {
    const walker = this.walkers.get(id);
    if (walker && !walker.gone) return { x: walker.x, z: walker.z, r: .9 };
    const at = this.spotAt(id);
    return at ? { x: at[0], z: at[1], r: this.seats.get(id)?.place === 'done' ? 1.1 : 1.75 } : null;
  }
  /** Where one lies that broke off, beside its desk. */
  static fallen = (x: number, z: number): At => [x - .55, z - 1.15];
  /** Where the parcel of a desk stands. */
  static parcel = (x: number, z: number): At => [x + 1.95, z + .3];
  /** How high one sits: on a stool, once it is there. */
  seatOf(walker: Walker): number { return !walker.moving && !walker.gone && this.stools.has(walker.agent.id) ? STOOL : 0; }
  /** Those a dispatcher sent out, where they are now. */
  sentBy(id: string | null): At[] {
    const from = id && (this.town?.agents.get(id) ?? this.town?.agents.get(this.town.spots.get(id)?.agents[0] ?? ''));
    return from && from.role === 'dispatcher' ? [...this.walkers.values()].filter((one) => one.agent.by === from.id && !one.gone).map((one): At => [one.x, one.z]) : [];
  }
  /** Who has no desk: at the post office or on a stool. */
  *others(): Generator<{ x: number; z: number; spot: TownSpot }> {
    for (const spot of this.town?.spots.values() ?? []) if (!hasDesk(spot.seat)) { const at = this.spotAt(spot.id); if (at) yield { x: at[0], z: at[1], spot }; }
  }
  /** What is drawn at every seat. */
  *desks(): Generator<{ x: number; z: number; spot: TownSpot; team: boolean }> {
    const town = this.town;
    if (!town) return;
    for (const id of this.seats.keys()) { const spot = town.spots.get(id), at = spot && this.spotAt(id); if (spot && at) yield { x: at[0], z: at[1], spot, team: false }; }
    for (const team of town.teams) for (const kid of team.kids) { const at = this.memberAt(kid), spot = town.spots.get(town.agents.get(kid)!.spot); if (at && spot) yield { x: at[0], z: at[1], spot, team: true }; }
  }
}
