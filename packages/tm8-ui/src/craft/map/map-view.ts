/**
 * WHAT THE MAP SAYS IN A VIEW. The map itself is the contract's (`readArchitecture`, `architectureChecks`). Here it only gets
 * its words, once, so the drawing, its key, the lists and the facts say the same, and what a pick lights up.
 *
 * What nobody wrote reads "Not written". It is never left out and never guessed.
 */
import {
  ARCHITECTURE_VIEWS, INTERNET, architectureChecks, readArchitecture,
  type ArchitectureCheck, type ArchitectureConnection, type ArchitectureMap, type ArchitecturePart, type ArchitecturePlace, type ArchitectureThreat, type ArchitectureViewId,
} from '@tm8/contract';
import type { Box } from '../layout';
import type { MapLayout } from './map-layout';

export const NOT_WRITTEN = 'Not written';

export const WORDS = {
  is: { part: 'A part of this product', person: 'A person uses it', door: 'The door from the internet', store: 'A store', outside: 'Someone else’s service' },
  /** After "Open to". */
  open: { internet: 'The internet', inside: 'Inside only', nothing: 'Nothing' },
  change: { new: 'New', changed: 'Changed', there: 'Already there' },
  guard: { person: 'A signed-in person', token: 'A token', login: 'A database login', key: 'A key', open: 'Open, no sign-in', out: 'Leaves for someone else’s service' },
  crosses: { wall: 'Goes through a wall', inside: 'Stays inside', outside: 'Stays on the internet' },
  /** The one thing the network view writes on a part the internet can reach. */
  openSays: 'Open to the internet',
} as const;
export type Guard = NonNullable<ArchitectureConnection['security']['guard']>;

export const viewName = (id: ArchitectureViewId): string => ARCHITECTURE_VIEWS.find((view) => view.id === id)!.name;

/** The map with what tm8 checked on it: read once for each content. */
export interface MapNow extends ArchitectureMap { checks: ArchitectureCheck[] }
export function mapNow(content: unknown): MapNow {
  const map = readArchitecture(content);
  return { ...map, checks: architectureChecks(map).filter((check) => check.ready) };
}

/** The parts in the order the drawing is read, from left to right and from top to bottom, and each place before what is in it. */
export function inReadingOrder(map: MapNow, layout: MapLayout): MapNow {
  const boxes = new Map<string, Box>(layout.places.map((place) => [place.id, place.box]));
  const by = (boxOf: ReadonlyMap<string, Box>) => (a: { id: string }, b: { id: string }) => boxOf.get(a.id)!.x - boxOf.get(b.id)!.x || boxOf.get(a.id)!.y - boxOf.get(b.id)!.y;
  const placesIn = (around: string | null): ArchitecturePlace[] => map.places.filter((place) => place.within === around).sort(by(boxes)).flatMap((place) => [place, ...placesIn(place.id)]);
  return { ...map, parts: [...map.parts].sort(by(layout.parts)), places: placesIn(null) };
}

/* ---------------------------------------------------------------- lookups */

export const partIn = (map: MapNow, id: string): ArchitecturePart | undefined => map.parts.find((part) => part.id === id);
export const nameIn = (map: MapNow, id: string): string => partIn(map, id)?.name ?? id;
export const linkIn = (map: MapNow, n: number): ArchitectureConnection | undefined => map.connections.find((one) => one.n === n);
export const linksAt = (map: MapNow, part: string): ArchitectureConnection[] => map.connections.filter((one) => one.from === part || one.to === part);
export const linkTitle = (map: MapNow, one: ArchitectureConnection): string => `${nameIn(map, one.from)} to ${nameIn(map, one.to)}`;
export const threatsOf = (map: MapNow, n: number): ArchitectureThreat[] => map.threats.filter((threat) => threat.connections.includes(n));
/** Where a part stands, outermost place last: "The server, in The server machine". */
export function whereOf(map: MapNow, place: string | null): string {
  if (place === null) return 'Nobody said where';
  if (place === INTERNET) return map.ground.name;
  const at = map.places.find((one) => one.id === place)!;
  return at.within === null ? at.name : `${at.name}, in ${whereOf(map, at.within)}`;
}

/** Problems first, then what passed. */
export const byUrgency = (checks: readonly ArchitectureCheck[]): ArchitectureCheck[] => [...checks.filter((one) => one.problems.length > 0), ...checks.filter((one) => one.problems.length === 0)];
export function tally(checks: readonly ArchitectureCheck[]): string {
  const problems = checks.filter((one) => one.problems.length > 0).length;
  return [problems ? `${problems} ${problems === 1 ? 'problem' : 'problems'}` : '', `${checks.length - problems} passed`].filter(Boolean).join(', ');
}
/** The parts a check found something wrong with. */
export const marksOf = (map: MapNow): Set<string> => new Set(map.checks.flatMap((check) => check.problems.flatMap((problem) => problem.parts)));

/* -------------------------------------------------------------- selection */

export type Pick = { kind: 'part'; id: string } | { kind: 'link'; n: number } | { kind: 'check'; id: string } | { kind: 'threat'; id: string };
export const pickKey = (pick: Pick): string => `${pick.kind}:${pick.kind === 'link' ? pick.n : pick.id}`;
export const samePick = (a: Pick | null, b: Pick | null): boolean => a !== null && b !== null && pickKey(a) === pickKey(b);
/** The map can lose what was picked: an agent saved a new version of it. */
export const stillThere = (pick: Pick, map: MapNow): boolean =>
  (pick.kind === 'part' ? !!partIn(map, pick.id) : pick.kind === 'link' ? !!linkIn(map, pick.n) : (pick.kind === 'check' ? map.checks : map.threats).some((one) => one.id === pick.id));

/** What stays bright when something is picked. Everything else dims. Null: nothing is picked, everything is bright. */
export interface Lit { parts: ReadonlySet<string>; links: ReadonlySet<number> }
export function litBy(pick: Pick | null, map: MapNow): Lit | null {
  if (!pick) return null;
  const lit = (parts: readonly string[], links: readonly number[], ends: boolean): Lit | null =>
    (parts.length + links.length === 0 ? null : { parts: new Set([...parts, ...(ends ? links.flatMap((n) => { const one = linkIn(map, n); return one ? [one.from, one.to] : []; }) : [])]), links: new Set(links) });
  if (pick.kind === 'part') return lit([pick.id], linksAt(map, pick.id).map((one) => one.n), true);
  if (pick.kind === 'link') return lit([], [pick.n], true);
  if (pick.kind === 'threat') return lit([], map.threats.find((one) => one.id === pick.id)?.connections ?? [], true);
  const check = map.checks.find((one) => one.id === pick.id);
  if (!check) return null;
  /* A problem lights up what is wrong. What passed lights up what it is about. */
  const [parts, links] = check.problems.length > 0
    ? [check.problems.flatMap((one) => one.parts), check.problems.flatMap((one) => one.connections)] : [check.parts, check.connections];
  return lit(parts, links, parts.length === 0);
}

/* ------------------------------------------------- one thing in one view */

/** What a part carries on the drawing in a view: one fact, and sometimes a word set heavier in front of it. */
export function partLine(part: ArchitecturePart, view: ArchitectureViewId): { lead?: string; text: string; missing?: true } {
  const { network, security, infrastructure } = part;
  if (view === 'infrastructure' && infrastructure.change !== null) return { lead: `${WORDS.change[infrastructure.change]}.`, text: infrastructure.ships ?? infrastructure.runs ?? '' };
  /* "Holds: Nothing". Without the first word the line would not say what it is about, and what the author wrote stays as it is. */
  const text = view === 'system' ? part.does : view === 'network' ? network.listens : view === 'security' ? security.holds && `Holds: ${security.holds}` : infrastructure.ships ?? infrastructure.runs;
  return text === null ? { text: NOT_WRITTEN, missing: true } : { text };
}
/** What the list of connections says in a view. A connection has nothing of its own in the infrastructure view, so that says what flows. */
export function linkLine(one: ArchitectureConnection, view: ArchitectureViewId): string | null {
  const { how, port } = one.network;
  if (view === 'network') return how !== null && port !== null ? `${how}, port ${port}` : how ?? (port && `Port ${port}`);
  return view === 'security' ? one.security.who : one.flows;
}
