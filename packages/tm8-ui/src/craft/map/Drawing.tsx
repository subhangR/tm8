/**
 * THE DRAWING of the architecture map: one SVG. The ground is the internet, a heavy outline is the wall of a place, and a door
 * stands in a gap of it. Where things stand is `map-layout.ts`; it is the same in every view. A view changes what a part says,
 * how a line is drawn and what stands beside its number.
 *
 * Picking something dims the rest. The arrow keys walk from a part along a line to the next part. Everything on the drawing is
 * also in the lists under it, whole.
 */
import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import type { ArchitectureViewId } from '@tm8/contract';
import { roundedPath, type Point } from '../layout';
import { GUARD_ICON, Icon } from './Bits';
import { BADGE, type MapLayout, type PlacedPart, type PlacedPlace, type Route } from './map-layout';
import { WORDS, linkLine, linkTitle, marksOf, partLine, whereOf, type Lit, type MapNow, type Pick } from './map-view';
import { linesOf } from './wrap';

type Direction = 'left' | 'right' | 'up' | 'down';
const HEAD: Record<Direction, string> = { right: 'l-7 -3.5v7z', left: 'l7 -3.5v7z', down: 'l-3.5 -7h7z', up: 'l-3.5 7h7z' };
const BACK: Record<Direction, Direction> = { left: 'right', right: 'left', up: 'down', down: 'up' };
const KEYS: Partial<Record<string, Direction>> = { ArrowRight: 'right', ArrowLeft: 'left', ArrowDown: 'down', ArrowUp: 'up' };
const directionOf = (from: Point, to: Point): Direction => (from.y === to.y ? (to.x > from.x ? 'right' : 'left') : to.y > from.y ? 'down' : 'up');
/** Which way a line runs where its number stands. */
function alongOf({ points, badge }: Route): Direction {
  const i = points.findIndex((to, at) => { const from = points[at - 1]; return from && badge.x >= Math.min(from.x, to.x) && badge.x <= Math.max(from.x, to.x) && badge.y >= Math.min(from.y, to.y) && badge.y <= Math.max(from.y, to.y); });
  return directionOf(points[i - 1] ?? points[0]!, points[i] ?? points[1]!);
}
/** A line, stopping where its head starts. */
function lineOf(points: readonly Point[]): string {
  const [before, tip] = [points.at(-2)!, points.at(-1)!];
  return roundedPath([...points.slice(0, -1), { x: tip.x + (before.x === tip.x ? 0 : before.x < tip.x ? -6 : 6), y: tip.y + (before.y === tip.y ? 0 : before.y < tip.y ? -6 : 6) }]);
}
/** The outline of a place, open where a door stands in its left wall. */
function wallOf({ box: { x, y, width, height }, doors }: PlacedPlace, r = 8): string {
  const [right, bottom] = [x + width, y + height];
  const gaps = [...doors].reverse().map(([from, to]) => `V${to}M${x} ${from}`).join('');
  return `M${x + r} ${y}H${right - r}Q${right} ${y} ${right} ${y + r}V${bottom - r}Q${right} ${bottom} ${right - r} ${bottom}H${x + r}Q${x} ${bottom} ${x} ${bottom - r}${gaps}V${y + r}Q${x} ${y} ${x + r} ${y}`;
}
/** A box, a tank, or a door that is square where it stands in the wall. */
function shapeOf({ x, y, width, height, inWall }: PlacedPart, store: boolean): string {
  const [right, bottom, r] = [x + width, y + height, 6];
  if (store) return `M${x} ${y + 7}A${width / 2} 7 0 0 1 ${right} ${y + 7}V${bottom - 7}A${width / 2} 7 0 0 1 ${x} ${bottom - 7}Z`;
  return inWall ? `M${x} ${y}H${right - r}Q${right} ${y} ${right} ${y + r}V${bottom - r}Q${right} ${bottom} ${right - r} ${bottom}H${x}Z`
    : `M${x + r} ${y}H${right - r}Q${right} ${y} ${right} ${y + r}V${bottom - r}Q${right} ${bottom} ${right - r} ${bottom}H${x + r}Q${x} ${bottom} ${x} ${bottom - r}V${y + r}Q${x} ${y} ${x + r} ${y}Z`;
}

/** The nearest thing that lies in a direction, preferring what is straight ahead. */
function nextFrom(from: string, direction: Direction, spots: ReadonlyMap<string, Point>): string | null {
  const a = spots.get(from)!;
  let best: { key: string; cost: number } | null = null;
  for (const [key, b] of spots) {
    if (key === from) continue;
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const along = { right: dx, left: -dx, down: dy, up: -dy }[direction];
    const across = Math.abs(direction === 'right' || direction === 'left' ? dy : dx);
    if (along < 8 || across > along * 1.6 + 24) continue;
    const cost = along + across * 2.4;
    if (!best || cost < best.cost) best = { key, cost };
  }
  return best?.key ?? null;
}

export function Drawing({ view, map, layout, lit, picked, onPick, labelId, howId }: {
  view: ArchitectureViewId;
  map: MapNow;
  layout: MapLayout;
  /** What stays bright. Null: everything. */
  lit: Lit | null;
  picked: Pick | null;
  onPick(pick: Pick | null): void;
  /** The id of the sentence that names the drawing, and of the one that says how to move in it. */
  labelId: string;
  howId: string;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const dots = `cr-map-dots${useId().replace(/[^a-z0-9]/gi, '')}`;
  /* The typeface and the two sizes the words are set in, read from the tokens, so the line breaks are measured with them. */
  const [type, setType] = useState({ family: 'system-ui, sans-serif', name: 13, fact: 12 });
  useLayoutEffect(() => {
    if (!svg.current) return;
    const css = getComputedStyle(svg.current);
    const size = (token: string, or: number) => parseFloat(css.getPropertyValue(token)) || or;
    setType({ family: css.fontFamily || 'system-ui, sans-serif', name: size('--pn-fs-sm', 13), fact: size('--pn-fs-label', 12) });
  }, []);
  const nameFont = `600 ${type.name}px ${type.family}`;
  const factFont = `400 ${type.fact}px ${type.family}`;

  const spots = useMemo(() => new Map<string, Point>([
    ...map.parts.map((part): [string, Point] => { const box = layout.parts.get(part.id)!; return [`part:${part.id}`, { x: box.x + box.width / 2, y: box.y + box.height / 2 }]; }),
    ...map.connections.map((one): [string, Point] => [`link:${one.n}`, layout.routes.get(one.n)!.badge]),
  ]), [map, layout]);
  const marks = useMemo(() => marksOf(map), [map]);
  const [at, setAt] = useState('');
  /* One stop for the Tab key. What it was on can be gone in a new version of the map. */
  const stop = spots.has(at) ? at : spots.keys().next().value;

  const isPicked = (key: string) => picked !== null && key === `${picked.kind}:${picked.kind === 'link' ? picked.n : picked.id}`;
  const toggle = (key: string) => onPick(isPicked(key) ? null : key.startsWith('part:') ? { kind: 'part', id: key.slice(5) } : { kind: 'link', n: Number(key.slice(5)) });
  const keyOf = (event: { target: EventTarget }) => (event.target as Element).closest<SVGGElement>('[data-key]')?.dataset['key'];
  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    const key = keyOf(event);
    if (!key) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggle(key);
      return;
    }
    const direction = KEYS[event.key];
    const all = [...spots.keys()];
    let to: string | null | undefined = event.key === 'Home' ? all[0] : event.key === 'End' ? all.at(-1) : null;
    if (direction) {
      /* From a number, the key that follows the line goes to the part it reaches, the other way to the part it leaves. */
      const one = key.startsWith('link:') ? map.connections.find((link) => `link:${link.n}` === key) : undefined;
      const along = one ? alongOf(layout.routes.get(one.n)!) : null;
      to = one && direction === along ? `part:${one.to}` : one && direction === BACK[along!] ? `part:${one.from}` : nextFrom(key, direction, spots);
    }
    if (!to && !direction) return;
    event.preventDefault();
    if (to) [...svg.current!.querySelectorAll<SVGGElement>('[data-key]')].find((one) => one.dataset['key'] === to)?.focus();
  };
  const onClick = (event: MouseEvent<SVGSVGElement>) => {
    const key = keyOf(event);
    if (key) toggle(key);
    else if (picked) onPick(null);
  };
  const thing = (key: string, label: string, bright: boolean | undefined) => ({
    'data-key': key, role: 'button', 'aria-label': label, 'aria-pressed': isPicked(key), tabIndex: stop === key ? 0 : -1, onFocus: () => setAt(key),
    'data-dim': bright === false || undefined, 'data-on': isPicked(key) || undefined,
  });
  const placeName = (name: string, hint: string | null, { x, y, width }: Point & { width: number }, room = false) => (
    <text className={room ? 'cr-map-zone cr-map-zone--room' : 'cr-map-zone'} x={x} y={y}>
      {linesOf(name, width, nameFont, 1)[0]}
      {hint ? <tspan className="cr-map-zone-note" x={x} dy={16}>{linesOf(hint, width, factFont, 1)[0]}</tspan> : null}
    </text>
  );

  return (
    <svg
      ref={svg} className="cr-map-svg" viewBox={`0 0 ${layout.width} ${layout.height}`} style={{ '--m-wide': `${layout.width}px` } as CSSProperties}
      data-view={view} data-picked={lit ? '' : undefined} data-testid="map-drawing" role="group" aria-labelledby={labelId} aria-describedby={howId} onClick={onClick} onKeyDown={onKeyDown}
    >
      {/* The internet: open ground, drawn as a field of fine dots, and clear under its name. */}
      <defs><pattern id={dots} width={12} height={12} patternUnits="userSpaceOnUse"><circle className="cr-map-dot" cx={6} cy={6} r={0.7} /></pattern></defs>
      <rect className="cr-map-ground" width={layout.width} height={layout.height} />
      <rect width={layout.width} height={layout.height} fill={`url(#${dots})`} />
      <g aria-hidden>
        {layout.ground ? (
          <>
            <rect className="cr-map-ground" x={layout.ground.x - 4} y={layout.ground.y - 14} width={160} height={36} />
            {placeName(map.ground.name, map.ground.hint, { ...layout.ground, width: 160 })}
          </>
        ) : null}
        {layout.places.map((place) => (
          <g key={place.lost ? 'lost' : place.id} data-lost={place.lost || undefined}>
            <rect className={place.depth === 0 ? 'cr-map-machine' : 'cr-map-room'} x={place.box.x} y={place.box.y} width={place.box.width} height={place.box.height} rx={place.depth === 0 ? 8 : 6} />
            {place.depth === 0 || place.doors.length > 0 ? <path className={place.depth === 0 ? 'cr-map-wall' : 'cr-map-wall cr-map-wall--room'} d={wallOf(place)} /> : null}
            {placeName(place.name, place.hint, place.label, place.depth > 0)}
          </g>
        ))}
      </g>

      {map.parts.map((part) => {
        const box = layout.parts.get(part.id)!;
        const store = part.is === 'store';
        const tall = box.height > 100;
        const says = partLine(part, view);
        const open = view === 'network' && part.network.open === 'internet' ? WORDS.openSays : null;
        const x = box.x + (box.inWall ? 22 : 10);
        const room = box.x + box.width - 6 - x;
        const name = linesOf(part.name, room, nameFont, store && !tall ? 1 : 2);
        const full = [says.lead, says.text].filter(Boolean).join(' ');
        const fact = linesOf(full, room - (says.lead ? 3 : 0), factFont, (tall ? 5 : store ? 2 : 3) - name.length - (open ? 1 : 0));
        const y = box.y + (store ? (tall ? 34 : 27) : 21);
        /* A tank has a ring between two lines that reach it, below its words. */
        const lands = store && tall ? map.connections.flatMap((one) => (one.from === part.id ? [layout.routes.get(one.n)!.points[0]!.y] : one.to === part.id ? [layout.routes.get(one.n)!.points.at(-1)!.y] : [])).sort((a, b) => a - b) : [];
        const rings = lands.slice(1).map((to, i) => (to + lands[i]!) / 2).filter((ring, i) => ring > y + 78 && ring < box.y + box.height - 20 && lands[i + 1]! - lands[i]! > 30);
        const label = `${part.name}. ${whereOf(map, part.place)}. ${[full, open].filter(Boolean).join('. ')}${marks.has(part.id) ? '. Problem' : ''}`;
        return (
          <g key={part.id} className="cr-map-part" data-is={part.is} data-open={part.network.open ?? undefined} data-change={part.infrastructure.change ?? undefined} data-problem={marks.has(part.id) || undefined}
            {...thing(`part:${part.id}`, label, lit?.parts.has(part.id))}>
            <title>{label}</title>
            <rect className="cr-map-ring" x={box.x - 4} y={box.y - 4} width={box.width + 8} height={box.height + 8} rx={10} />
            <path className="cr-map-box" d={shapeOf(box, store)} />
            {store ? [box.y + 7, ...rings].map((ring, i) => <path key={ring} className={i === 0 ? 'cr-map-box cr-map-rim' : 'cr-map-ribs'} d={`M${box.x} ${ring}A${box.width / 2} 7 0 0 0 ${box.x + box.width} ${ring}`} />) : null}
            <text className="cr-map-name" x={x} y={y}>{name.map((line, i) => <tspan key={i} x={x} dy={i ? 17 : 0}>{line}</tspan>)}</text>
            <text className="cr-map-fact" data-missing={says.missing} x={x} y={y + (name.length - 1) * 17 + 16}>
              {fact.map((line, i) => (
                <tspan key={i} x={x} dy={i ? 15 : 0}>
                  {i === 0 && says.lead && line.startsWith(says.lead) ? <><tspan className="cr-map-lead">{says.lead}</tspan>{line.slice(says.lead.length)}</> : line}
                </tspan>
              ))}
              {open ? <tspan className="cr-map-lead" x={x} dy={fact.length ? 15 : 0}>{open}</tspan> : null}
            </text>
            {view === 'system' && part.is === 'person' ? <g className="cr-map-role" transform={`translate(${box.x + box.width - 21} ${box.y + 8})`} aria-hidden><Icon name="user" /></g> : null}
            {marks.has(part.id) ? <path className="cr-map-mark" d={`M${box.x + 1} ${box.y - 6}l7.5 13h-15z`} /> : null}
          </g>
        );
      })}

      {map.connections.map((one) => {
        const route = layout.routes.get(one.n)!;
        const { points, badge, slot } = route;
        const tip = points.at(-1)!;
        const label = `Connection ${one.n}, ${linkTitle(map, one)}. ${linkLine(one, view) ?? 'Not written'}`;
        const guard = view === 'security' ? one.security.guard : null;
        return (
          <g key={one.n} className="cr-map-link" data-crosses={one.crosses ?? undefined} data-guard={one.security.guard ?? undefined} {...thing(`link:${one.n}`, label, lit?.links.has(one.n))}>
            <title>{label}</title>
            <path className="cr-map-reach" d={roundedPath(points)} />
            <rect className="cr-map-touch" x={badge.x - 20} y={badge.y - 20} width={40} height={40} />
            <path className="cr-map-line" d={lineOf(points)} />
            <path className="cr-map-head" d={`M${tip.x} ${tip.y}${HEAD[directionOf(points.at(-2)!, tip)]}`} />
            <circle className="cr-map-ring" cx={badge.x} cy={badge.y} r={BADGE + 4} />
            <circle className="cr-map-badge" cx={badge.x} cy={badge.y} r={BADGE} />
            <text className="cr-map-n" x={badge.x} y={badge.y + 4.3} textAnchor="middle">{one.n}</text>
            {slot && view === 'network' && one.network.port !== null ? <text className="cr-map-slot" x={slot.x} y={slot.y + 4} textAnchor="middle">{linesOf(one.network.port, 60, factFont, 1)[0]}</text> : null}
            {slot && guard ? <g className="cr-map-slot-mark" transform={`translate(${slot.x - 7} ${slot.y - 7})`} aria-hidden><Icon name={GUARD_ICON[guard]} /></g> : null}
          </g>
        );
      })}
    </svg>
  );
}
