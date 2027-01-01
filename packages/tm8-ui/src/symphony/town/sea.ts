/**
 * THE SEA WITH AN ISLAND FOR EVERY SPACE where something goes on. An island keeps its place for as long as it is there and has
 * room. Only when one has grown into another do they make way. No React and no drawing here.
 */
import type { BoardSession } from '@tm8/contract';
import { isOver, overAt } from '../../agents-board/agents';
import { instant } from '../../observability/words';
import type { Extras } from './extras';
import { Land, type Disc, type Mate } from './land';
import type { Town } from './model';

/** One Space, and where the middle of its camp lies in the sea. */
export interface Isle { id: string; name: string; land: Land; x: number; z: number }
export interface IsleFacts { id: string; name: string; town: Town; mates: readonly Mate[]; extras?: Extras | undefined }

const DAY = 86_400_000;
/** Something goes on there: a session works or asks, or one went quiet or ended within the last day. */
export const isActive = (sessions: readonly BoardSession[], now: number): boolean =>
  sessions.some((s) => (!isOver(s) && (s.ask !== null || s.status !== 'idle')) || now - (isOver(s) ? overAt(s) : instant(s.statusSince)) < DAY);

/** Water between two islands. */
const WATER = 16, STEP = 6;
type Box = Land['box'];
const boxAt = ({ land: { box }, x, z }: Isle): Box => ({ x0: box.x0 + x, x1: box.x1 + x, z0: box.z0 + z, z1: box.z1 + z });
const clear = (a: Box, b: Box): boolean => a.x1 + WATER <= b.x0 || b.x1 + WATER <= a.x0 || a.z1 + WATER <= b.z0 || b.z1 + WATER <= a.z0;

/** The free place next to the first island. `wide`: so much rather beside it than above or below. */
function room(isle: Isle, set: readonly Isle[], wide: number): void {
  const taken = set.map(boxAt), first = boxAt(set[0]!), mx = (first.x0 + first.x1) / 2, mz = (first.z0 + first.z1) / 2, { box } = isle.land, wx = (box.x0 + box.x1) / 2, wz = (box.z0 + box.z1) / 2;
  const reach = [isle, ...set].reduce((sum, { land: { box: b } }) => sum + Math.max(b.x1 - b.x0, b.z1 - b.z0) + WATER, 0);
  let best = Infinity;
  /* Ring after ring outwards, until nothing further out can be nearer. */
  for (let ring = 0; ring * STEP <= reach && (ring * STEP) / Math.max(1, wide) < best; ring += 1) for (let i = -ring; i <= ring; i += 1) for (let j = -ring; j <= ring; j += Math.abs(i) === ring ? 1 : 2 * ring) {
    const dx = i * STEP, dz = j * STEP, far = Math.hypot(dx / wide, dz);
    if (far >= best) continue;
    const at = { x: mx + dx - wx, z: mz + dz - wz };
    if (!taken.every((one) => clear(one, boxAt({ ...isle, ...at })))) continue;
    best = far;
    Object.assign(isle, at);
  }
}

export class Sea {
  /** The same list all the time. The Space the person is in comes first. */
  readonly isles: Isle[] = [];
  box: Box = { x0: 0, x1: 1, z0: 0, z1: 1 };
  /** Goes up when an island came, went, grew or moved. */
  shape = 0;

  /** How much wider than high the screen is. On a phone the islands lie below each other. */
  constructor(private readonly wide = 1.7) {}

  settle(facts: readonly IsleFacts[]): void {
    const had = new Map(this.isles.map((isle) => [isle.id, isle])), was = this.key();
    const fresh = new Set<Isle>();
    const now = facts.map(({ id, name, town, mates, extras }) => {
      let isle = had.get(id);
      if (!isle) { isle = { id, name, land: new Land(), x: 0, z: 0 }; fresh.add(isle); }
      isle.name = name;
      isle.land.settle(town, mates);
      if (extras) isle.land.dress(extras, Date.now());
      return isle;
    });
    /* Those that were there have their place first. */
    const set: Isle[] = [];
    for (const isle of [...now.filter((one) => !fresh.has(one)), ...now.filter((one) => fresh.has(one))]) {
      if (set.length > 0 && (fresh.has(isle) || !set.every((one) => clear(boxAt(one), boxAt(isle))))) room(isle, set, this.wide);
      set.push(isle);
    }
    this.isles.splice(0, this.isles.length, ...now);
    const all = now.map(boxAt);
    if (all.length > 0) this.box = { x0: Math.min(...all.map((b) => b.x0)), x1: Math.max(...all.map((b) => b.x1)), z0: Math.min(...all.map((b) => b.z0)), z1: Math.max(...all.map((b) => b.z1)) };
    if (this.key() !== was) this.shape += 1;
  }
  private key(): string { return JSON.stringify(this.isles.map(({ id, x, z, land }) => [id, x, z, land.shape])); }

  /** The island something is on, and where that lies in the sea. */
  where(id: string): (Disc & { isle: Isle }) | null {
    for (const isle of this.isles) { const at = isle.land.where(id); if (at) return { x: at.x + isle.x, z: at.z + isle.z, r: at.r, isle }; }
    return null;
  }
  isleAt(x: number, z: number): Isle | null { return this.isles.find((isle) => isle.land.shore(x - isle.x, z - isle.z) < 0) ?? null; }
  boxOf(id: string): Box | null { const isle = this.isles.find((one) => one.id === id); return isle ? boxAt(isle) : null; }
}
