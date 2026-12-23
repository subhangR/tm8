/**
 * THE KEY under the drawing: what the shapes and lines of the view mean, each with its word. It lists what is on this map, and
 * stands outside the drawing, so nothing in it can be taken for a part.
 */
import type { ReactNode } from 'react';
import { ARCHITECTURE_WORDS, type ArchitectureViewId } from '@tm8/contract';
import { CheckMark, GUARD_ICON, Icon } from './Bits';
import { WORDS, marksOf, type MapNow } from './map-view';

const Swatch = ({ children, wide = 30 }: { children: ReactNode; wide?: number }) => <svg className="cr-map-sw" width={wide} height={16} viewBox={`0 0 ${wide} 16`} aria-hidden focusable="false">{children}</svg>;
const box = (kind: string) => <Swatch><rect className="cr-map-sw-box" data-kind={kind} x={1.5} y={2.5} width={27} height={11} rx={3} /></Swatch>;
const line = (kind: string) => <Swatch><path className="cr-map-sw-line" data-kind={kind} d="M1 8H23" /><path className="cr-map-sw-head" d="M29 8l-7 -3.5v7z" /></Swatch>;
const SHAPE: Record<(typeof ARCHITECTURE_WORDS.is)[number], ReactNode> = {
  part: box('part'),
  person: <Icon name="user" />,
  door: <Swatch wide={26}><path className="cr-map-sw-box" d="M3 3.5H20Q23 3.5 23 6.5V9.5Q23 12.5 20 12.5H3Z" /><path className="cr-map-sw-wall" d="M3 -1V3.5M3 12.5V17" /></Swatch>,
  store: <Swatch><path className="cr-map-sw-box" data-kind="store" d="M2 5A13 2.5 0 0 1 28 5V11A13 2.5 0 0 1 2 11ZM2 5A13 2.5 0 0 0 28 5" /></Swatch>,
  outside: box('outside'),
};

export function Key({ view, map }: { view: ArchitectureViewId; map: MapNow }) {
  const ports = map.connections.some((one) => one.network.port !== null);
  const items: { mark: ReactNode; text: string }[] =
    view === 'system' ? ARCHITECTURE_WORDS.is.filter((is) => map.parts.some((part) => part.is === is)).map((is) => ({ mark: SHAPE[is], text: WORDS.is[is] }))
      : view === 'network' ? [
        ...(['wall', 'inside', 'outside'] as const).filter((crosses) => map.connections.some((one) => one.crosses === crosses)).map((crosses) => ({ mark: line(crosses), text: WORDS.crosses[crosses] })),
        ...(map.parts.some((part) => part.network.open === 'internet') ? [{ mark: box('open'), text: WORDS.openSays }] : []),
        ...(ports ? [{ mark: <span className="cr-map-sw-port">443</span>, text: 'The port a connection uses' }] : []),
      ] : view === 'security' ? ARCHITECTURE_WORDS.guard.filter((guard) => map.connections.some((one) => one.security.guard === guard)).map((guard) => ({
        mark: <span className="cr-map-sw-guard"><Icon name={GUARD_ICON[guard]} />{guard === 'open' || guard === 'out' ? <Swatch wide={22}><path className="cr-map-sw-line" data-kind={guard} d="M1 8H21" /></Swatch> : null}</span>,
        text: WORDS.guard[guard],
      })) : ARCHITECTURE_WORDS.change.filter((change) => map.parts.some((part) => part.infrastructure.change === change)).map((change) => ({ mark: box(change), text: WORDS.change[change] }));
  return (
    <ul className="cr-map-key" aria-label="Key to the drawing">
      {items.map(({ mark, text }) => <li key={text}>{mark}<span>{text}</span></li>)}
      {marksOf(map).size > 0 ? <li><CheckMark problem /><span>Something is wrong with it</span></li> : null}
    </ul>
  );
}
