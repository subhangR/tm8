/**
 * WHERE THINGS STAND ON THE MAP. An agent writes any graph it likes, so most of this holds for a few hundred made-up maps:
 * nothing covers anything else, a part is in its place, a line goes around what it does not join, and the picture is the
 * same for everybody.
 */
import { describe, expect, it } from 'vitest';
import { INTERNET, readArchitecture, type ArchitectureMap } from '@tm8/contract';
import { segmentHitsBox, type Box, type Point } from '../layout';
import { DASHBOARD, SHOP, TOOL } from './architecture.fixture';
import { mapLayout, type MapLayout } from './map-layout';

type Json = Record<string, unknown>;

/** The same numbers for the same seed. */
function dice(seed: number) {
  let state = seed;
  return (sides: number) => {
    state = (Math.imul(state ^ (state >>> 15), 2246822519) + 3266489917) >>> 0;
    return (state >>> 8) % sides;
  };
}
/** Any graph: places in places, parts anywhere, connections between any two of them. */
function anyMap(seed: number): { nodes: Json[]; edges: Json[] } {
  const roll = dice(seed + 1);
  const places = Array.from({ length: roll(5) }, (_, i) => ({ id: `z${i}`, spec: { kind: 'place', title: `Place ${i}`, ...(roll(2) ? { hint: 'A hint' } : {}), ...(i > 0 && roll(2) ? { in: `z${roll(i)}` } : {}) } }));
  const homes = [INTERNET, INTERNET, ...places.map((place) => place.id), ...(roll(6) === 0 ? ['nowhere'] : [])];
  const parts = Array.from({ length: 1 + roll(14) }, (_, i) => ({ id: `p${i}`, spec: { kind: 'part', title: `Part ${i}`, in: homes[roll(homes.length)], is: ['part', 'part', 'part', 'person', 'door', 'store', 'outside'][roll(7)] } }));
  const edges = Array.from({ length: roll(parts.length * 2) }, (_, i) => ({ n: i + 1, src: `p${roll(parts.length)}`, dst: `p${roll(parts.length)}`, network: { port: '8080' } }));
  return { nodes: [...places, ...parts], edges };
}

const right = (box: Box) => box.x + box.width;
const bottom = (box: Box) => box.y + box.height;
const apart = (a: Box, b: Box) => right(a) <= b.x || right(b) <= a.x || bottom(a) <= b.y || bottom(b) <= a.y;
const holds = (outer: Box, inner: Box) => outer.x <= inner.x && outer.y <= inner.y && right(outer) >= right(inner) && bottom(outer) >= bottom(inner);
const steps = (points: readonly Point[]) => points.slice(1).map((to, i) => [points[i]!, to] as const);

function check(map: ArchitectureMap, drawn: MapLayout): void {
  const parts = map.parts.map((part) => ({ part, box: drawn.parts.get(part.id)! }));
  const page = { x: 0, y: 0, width: drawn.width, height: drawn.height };
  const boxOf = new Map(drawn.places.map((place) => [place.id, place.box]));
  const around = (id: string | null): string[] => { const place = map.places.find((one) => one.id === id); return place ? [place.id, ...around(place.within)] : []; };

  for (const [i, { part, box }] of parts.entries()) {
    expect(holds(page, box), `${part.id} is on the page`).toBe(true);
    for (const other of parts.slice(i + 1)) expect(apart(box, other.box), `${part.id} and ${other.part.id} are apart`).toBe(true);
    const mine = around(part.place);
    for (const place of map.places) {
      if (mine.includes(place.id)) expect(holds(boxOf.get(place.id)!, box), `${part.id} is in ${place.id}`).toBe(true);
      else expect(apart(boxOf.get(place.id)!, box), `${part.id} is not in ${place.id}`).toBe(true);
    }
  }
  for (const place of map.places) {
    for (const other of map.places) {
      if (place === other) continue;
      const [a, b] = [boxOf.get(place.id)!, boxOf.get(other.id)!];
      if (around(other.id).includes(place.id)) expect(holds(a, b), `${other.id} is in ${place.id}`).toBe(true);
      else if (!around(place.id).includes(other.id)) expect(apart(a, b), `${place.id} and ${other.id} are apart`).toBe(true);
    }
  }

  expect([...drawn.routes.keys()]).toEqual(map.connections.map((one) => one.n));
  for (const one of map.connections) {
    const { points, badge } = drawn.routes.get(one.n)!;
    const [from, to] = [drawn.parts.get(one.from)!, drawn.parts.get(one.to)!];
    const touches = (point: Point, box: Box) => (Math.abs(point.x - box.x) < 0.01 || Math.abs(point.x - right(box)) < 0.01) && point.y > box.y && point.y < bottom(box);
    expect(touches(points[0]!, from), `${one.n} starts at ${one.from}`).toBe(true);
    expect(touches(points.at(-1)!, to), `${one.n} ends at ${one.to}`).toBe(true);
    for (const [a, b] of steps(points)) {
      expect(Math.abs(a.x - b.x) < 0.01 || Math.abs(a.y - b.y) < 0.01, `${one.n} runs straight`).toBe(true);
      expect(holds(page, { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) }), `${one.n} stays on the page`).toBe(true);
      for (const { part, box } of parts) expect(segmentHitsBox(a, b, box), `${one.n} goes around ${part.id}`).toBe(false);
    }
    /* Its number is on it. */
    expect(steps(points).some(([a, b]) => badge.x >= Math.min(a.x, b.x) - 0.01 && badge.x <= Math.max(a.x, b.x) + 0.01 && badge.y >= Math.min(a.y, b.y) - 0.01 && badge.y <= Math.max(a.y, b.y) + 0.01), `the number ${one.n} is on its line`).toBe(true);
  }
}

describe('mapLayout', () => {
  it('draws any map: nothing covers anything, and no line runs under a part', () => {
    for (let seed = 0; seed < 300; seed += 1) {
      const map = readArchitecture(anyMap(seed));
      try {
        check(map, mapLayout(map));
      } catch (error) {
        throw new Error(`map ${seed}: ${(error as Error).message}`);
      }
    }
  });

  it('is the same picture whatever order the lists are in, and whenever it is drawn', () => {
    for (let seed = 0; seed < 40; seed += 1) {
      const { nodes, edges } = anyMap(seed);
      const [one, two] = [mapLayout(readArchitecture({ nodes, edges })), mapLayout(readArchitecture({ nodes: [...nodes].reverse(), edges: [...edges].reverse() }))];
      expect(two).toEqual(one);
    }
  });

  it('draws the approved design as it was approved: the internet at the left, the door in the wall, every line straight', () => {
    const map = readArchitecture(DASHBOARD);
    const drawn = mapLayout(map);
    check(map, drawn);
    const x = (id: string) => drawn.parts.get(id)!.x;
    const y = (id: string) => drawn.parts.get(id)!.y;
    /* Four columns: the internet, the machine, the server, the database. */
    expect(x('p-screens')).toBe(x('p-whatsapp'));
    expect(x('p-screens')).toBeLessThan(x('p-nginx'));
    expect(x('p-agents')).toBe(x('p-outside'));
    expect(x('p-agents')).toBeLessThan(x('p-api'));
    expect(new Set(['p-api', 'p-recorders', 'p-totals', 'p-alerts'].map(x)).size).toBe(1);
    expect(x('p-api')).toBeLessThan(x('p-tables'));
    /* Each request stays on its row. */
    expect(new Set(['p-screens', 'p-nginx', 'p-api'].map(y)).size).toBe(1);
    expect(y('p-agents')).toBe(y('p-recorders'));
    expect(y('p-alerts')).toBe(y('p-whatsapp'));
    /* The store is as tall as what it takes, so nothing has to bend for it. */
    expect(drawn.parts.get('p-tables')!.height).toBeGreaterThan(300);
    const bends = map.connections.filter((one) => drawn.routes.get(one.n)!.points.length > 2).map((one) => one.n);
    /* The outside check calls the public address: out through the wall and in at the door. */
    expect(bends).toEqual([9]);
    const [machine] = drawn.places.filter((place) => place.id === 'z-machine');
    const door = drawn.parts.get('p-nginx')!;
    expect(door.x).toBe(machine!.box.x);
    expect(machine!.doors).toEqual([[door.y, door.y + door.height]]);
    expect(drawn.routes.get(9)!.points.at(-1)!.x).toBe(door.x);
    /* It is about as large as the picture that was approved (800 by 500). */
    expect(drawn.width).toBeLessThan(860);
    expect(drawn.height).toBeLessThan(540);
  });

  it('gives every number of a real map its own room, and most of them room for a fact', () => {
    for (const content of [DASHBOARD, SHOP, TOOL]) {
      const map = readArchitecture(content);
      const drawn = mapLayout(map);
      check(map, drawn);
      const badges = [...drawn.routes.values()].map(({ badge }) => ({ x: badge.x - 11, y: badge.y - 11, width: 22, height: 22 }));
      badges.forEach((badge, i) => {
        for (const other of badges.slice(i + 1)) expect(apart(badge, other)).toBe(true);
        for (const box of drawn.parts.values()) expect(apart(badge, box)).toBe(true);
      });
      expect([...drawn.routes.values()].filter((route) => route.slot).length).toBeGreaterThan(map.connections.length * 0.6);
    }
  });

  it('shows a part nobody placed beside the map, not on the internet', () => {
    const map = readArchitecture({ nodes: [{ id: 'a', spec: { kind: 'part', title: 'A' } }, { id: 'b', spec: { kind: 'part', title: 'B', in: INTERNET } }], edges: [{ n: 1, src: 'b', dst: 'a' }] });
    const drawn = mapLayout(map);
    const lost = drawn.places.find((place) => place.lost)!;
    expect(lost.name).toBe('Nobody said where');
    expect(holds(lost.box, drawn.parts.get('a')!)).toBe(true);
    expect(apart(lost.box, drawn.parts.get('b')!)).toBe(true);
  });

  it('draws a place with nothing in it, and a map with nothing on it', () => {
    const drawn = mapLayout(readArchitecture({ nodes: [{ id: 'z', spec: { kind: 'place', title: 'Later' } }], edges: [] }));
    expect(drawn.places).toHaveLength(1);
    expect(drawn.places[0]!.box.width).toBeGreaterThan(100);
    expect(mapLayout(readArchitecture({})).parts.size).toBe(0);
  });

  it('is quick on a map larger than anybody should draw', () => {
    const parts = Array.from({ length: 48 }, (_, i) => ({ id: `p${i}`, spec: { kind: 'part', title: `Part ${i}`, in: i < 6 ? INTERNET : `z${i % 6}` } }));
    const places = Array.from({ length: 6 }, (_, i) => ({ id: `z${i}`, spec: { kind: 'place', title: `Place ${i}`, ...(i > 2 ? { in: 'z0' } : {}) } }));
    const roll = dice(5);
    const map = readArchitecture({ nodes: [...places, ...parts], edges: Array.from({ length: 80 }, (_, i) => ({ n: i + 1, src: `p${roll(48)}`, dst: `p${roll(48)}` })) });
    const from = performance.now();
    check(map, mapLayout(map));
    expect(performance.now() - from).toBeLessThan(4000);
  });

  it('does not stop the tab on two hundred parts: a door, services behind it, and their stores', () => {
    const roll = dice(3);
    const nodes: Json[] = [{ id: 'p-web', spec: { kind: 'part', title: 'Web', in: INTERNET } }, { id: 'p-door', spec: { kind: 'part', title: 'Door', in: 'z0', is: 'door' } }];
    const edges: Json[] = [{ n: 1, src: 'p-web', dst: 'p-door' }];
    const join = (src: string, dst: string) => { if (src !== dst) edges.push({ n: edges.length + 1, src, dst }); };
    for (let z = 0; z < 4; z += 1) nodes.push({ id: `z${z}`, spec: { kind: 'place', title: `Cluster ${z}` } }, { id: `d${z}`, spec: { kind: 'place', title: 'Data', in: `z${z}` } });
    for (let i = 0; nodes.length < 208; i += 1) {
      nodes.push({ id: `s${i}`, spec: { kind: 'part', title: `Service ${i}`, in: `z${i % 4}` } });
      join(i % 3 === 2 ? `s${roll(i)}` : 'p-door', `s${i}`);
      if (i % 2 === 0) { nodes.push({ id: `t${i}`, spec: { kind: 'part', title: `Store ${i}`, in: `d${i % 4}`, is: 'store' } }); join(`s${i}`, `t${i}`); }
      if (roll(10) < 3) join(`s${i}`, `s${roll(i + 1)}`);
    }
    const map = readArchitecture({ nodes, edges });
    expect([map.parts.length >= 200, map.connections.length > 220]).toEqual([true, true]);
    /* The time it works, not the time that passes: a busy machine must not fail this. It takes 0.6 s, and took 5.4 s. */
    const from = process.cpuUsage();
    const drawn = mapLayout(map);
    const { user, system } = process.cpuUsage(from);
    expect((user + system) / 1000).toBeLessThan(3000);
    check(map, drawn);
  });
});
