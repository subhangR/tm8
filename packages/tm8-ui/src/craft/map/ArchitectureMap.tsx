/**
 * THE ARCHITECTURE MAP: one drawing of a product and four views of it, from the content of one `architecture` graph.
 *
 *   System   Network   Security   Infrastructure
 *   What are the parts, and what flows between them?
 *   [ the drawing ]                                   What tm8 checks on this map
 *   the key                                           what the view adds
 *   Connections, by number                            or, when a part or a connection is
 *   Parts                                             picked, all that is written about it
 *
 * The parts and the numbers never move. A view changes what is said about them. Nothing is fetched for it: what a person
 * approves is what the graph holds, and that is all there is on it.
 *
 * It asks for the room it is given, not for the window. With 1000 px or more the side column stands beside the drawing. With
 * less everything is one column, what is picked docks at the bottom, and a drawing wider than its box scrolls in it.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ARCHITECTURE_VIEWS, type ArchitectureViewId } from '@tm8/contract';
import { useElementWidth } from '../../kit';
import type { Picking } from './Bits';
import { Drawing } from './Drawing';
import { Key } from './Key';
import { Lists } from './Lists';
import { mapLayout } from './map-layout';
import { inReadingOrder, linkIn, linkTitle, litBy, mapNow, nameIn, partIn, pickKey, stillThere, viewName, type Pick } from './map-view';
import { Checks, FactsOf, ViewNotes } from './Side';
import './map.css';

export interface ArchitectureMapProps {
  /** The content of a graph of the type `architecture`. */
  content: unknown;
  /** The view to open on. The map keeps its own from there, until this one changes. */
  view?: ArchitectureViewId | undefined;
  onView?: ((view: ArchitectureViewId) => void) | undefined;
  /** Puts a request in the chat about the craft. Without it there is no such button. */
  onAsk?: ((text: string) => void) | undefined;
  /** Opens the page that holds staging, backup and cost, where the craft has one. */
  onOpenInfrastructure?: (() => void) | undefined;
  /** The id of a node to pick, asked for outside the map: its name was pressed in the chat. `onWanted` says it was taken. */
  wanted?: string | null | undefined;
  onWanted?: (() => void) | undefined;
}

/** The room that puts the side column beside the drawing. */
const WIDE = 1000;
/** What a view holds, for the person who finds nothing in it and for the chat that is asked to write it. */
const HOLDS: Record<ArchitectureViewId, string> = {
  system: 'the places and the parts, what each part does, and what flows between them',
  network: 'what each part listens on and is open to, and how each connection connects, with its port',
  security: 'who each part lets in and what it holds, who may use each connection, and the threats with their answers',
  infrastructure: 'where each part runs, how it ships, how to go back, and whether it is new',
};
const calm = () => (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' as const : 'smooth' as const);

export function ArchitectureMap({ content, view: opened = 'system', onView, onAsk, onOpenInfrastructure, wanted, onWanted }: ArchitectureMapProps) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const figure = useRef<HTMLElement>(null);
  const wide = useElementWidth(root) >= WIDE;
  const [map, layout] = useMemo(() => {
    const read = mapNow(content);
    const placed = mapLayout(read);
    return [inReadingOrder(read, placed), placed] as const;
  }, [content]);

  const [view, setView] = useState(opened);
  useEffect(() => setView(opened), [opened]);
  const show = useCallback((next: ArchitectureViewId) => {
    setView(next);
    onView?.(next);
  }, [onView]);

  /* What was picked can be gone in a new version of the map, and a threat is listed in one view only: left behind, either would
     dim the drawing with no reason in sight. */
  const [chosen, setChosen] = useState<Pick | null>(null);
  const [point, setPoint] = useState<Pick | null>(null);
  const here = (pick: Pick | null): Pick | null => (pick && stillThere(pick, map) && !(pick.kind === 'threat' && view !== 'security') ? pick : null);
  const picked = here(chosen);
  const pointed = here(point);
  const lit = useMemo(() => litBy(pointed ?? picked, map), [pointed, picked, map]);
  const pick = useCallback((next: Pick | null) => {
    setChosen(next);
    setPoint(null);
    /* A check is best seen in the view it belongs to: that is where its evidence is drawn. */
    const check = next?.kind === 'check' ? map.checks.find((one) => one.id === next.id) : undefined;
    if (check) show(check.view);
  }, [map, show]);
  useEffect(() => {
    if (!wanted) return;
    if (partIn(map, wanted)) pick({ kind: 'part', id: wanted });
    else if (map.threats.some((threat) => threat.id === wanted)) {
      pick({ kind: 'threat', id: wanted });
      show('security');
    }
    onWanted?.();
  }, [wanted, map, pick, show, onWanted]);

  /* Where the drawing scrolls in its box, what was picked comes into sight there. */
  const key = picked ? pickKey(picked) : null;
  useEffect(() => {
    const box = figure.current;
    if (!key || !box || box.scrollWidth <= box.clientWidth + 1) return;
    const thing = [...box.querySelectorAll<SVGGElement>('[data-key]')].find((one) => one.dataset['key'] === key);
    const at = thing?.querySelector('.cr-map-box, .cr-map-badge')?.getBoundingClientRect();
    if (at) box.scrollBy({ left: at.left + at.width / 2 - box.getBoundingClientRect().left - box.clientWidth / 2, behavior: calm() });
  }, [key]);

  /** Closes the facts and gives the keyboard back to the thing they were about, on the drawing. */
  const closeFacts = () => {
    const inFacts = document.activeElement?.closest('.cr-map-facts') !== null;
    pick(null);
    if (inFacts) requestAnimationFrame(() => [...(root.current?.querySelectorAll<SVGGElement>('[data-key]') ?? [])].find((one) => one.dataset['key'] === key)?.focus());
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || !picked) return;
    event.preventDefault();
    event.stopPropagation();
    closeFacts();
  };

  const picking: Picking = { picked, onPick: pick, onPoint: setPoint };
  const facts = picked && (picked.kind === 'part' || picked.kind === 'link')
    ? <FactsOf key={key} pick={picked} view={view} map={map} onView={show} onClose={closeFacts} {...picking} /> : null;
  /* Said once to a screen reader when the pick changes. */
  const follows = `is picked. What is written about it follows the ${wide ? 'drawing' : 'lists'}.`;
  const said = !picked ? '' : picked.kind === 'part' ? `${nameIn(map, picked.id)} ${follows}`
    : picked.kind === 'link' ? `Connection ${picked.n}, ${linkTitle(map, linkIn(map, picked.n)!)}, ${follows}` : '';
  const undrawn = map.checks.find((one) => one.id === 'drawn')!.problems;

  const drawing = (
    <>
      <figure className="cr-map-figure" ref={figure}>
        <Drawing view={view} map={map} layout={layout} lit={lit} picked={picked} onPick={pick} labelId={`${id}-asks`} howId={`${id}-how`} />
      </figure>
      <Key view={view} map={map} />
    </>
  );
  const lists = <Lists view={view} map={map} {...picking} />;
  const checks = <Checks map={map} view={view} {...picking} />;
  const notes = <ViewNotes map={map} view={view} onOpenInfrastructure={onOpenInfrastructure} {...picking} />;

  return (
    <div className="cr-map" ref={root} data-wide={wide || undefined} data-testid="architecture-map" onKeyDown={onKeyDown}>
      <div className="cr-map-tabs" role="tablist" aria-label="Views of the map">
        {ARCHITECTURE_VIEWS.map((one, i) => (
          <button
            key={one.id} type="button" role="tab" id={`${id}-${one.id}`} aria-selected={view === one.id} aria-controls={`${id}-panel`} tabIndex={view === one.id ? 0 : -1} className="cr-map-tab"
            onClick={() => show(one.id)}
            onKeyDown={(event) => {
              const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
              if (!step) return;
              event.preventDefault();
              const next = ARCHITECTURE_VIEWS[(i + step + ARCHITECTURE_VIEWS.length) % ARCHITECTURE_VIEWS.length]!;
              show(next.id);
              document.getElementById(`${id}-${next.id}`)?.focus();
            }}
          >
            {one.name}{map.written[one.id] ? null : <span className="cr-map-count">not written</span>}
          </button>
        ))}
      </div>
      <div className="cr-map-panel" id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${view}`}>
        <p className="cr-map-asks" id={`${id}-asks`}>{ARCHITECTURE_VIEWS.find((one) => one.id === view)!.asks}</p>
        {!map.written[view] ? (
          <div className="cr-map-empty" data-testid="map-empty">
            <p>{map.written.system ? `Nobody has written the ${viewName(view)} view yet.` : 'Nothing is on this map yet.'} It says {HOLDS[view]}.</p>
            {onAsk ? <button type="button" className="dsn-btn" onClick={() => onAsk(`Write the ${viewName(view)} view of this craft’s architecture map: ${HOLDS[view]}. `)}>Ask the chat for it</button> : null}
            {!map.written.system && undrawn.length > 0 ? <ul className="cr-map-why">{undrawn.map((one, i) => <li key={i}>{one.says}</li>)}</ul> : null}
          </div>
        ) : (
          <>
            <p className="cr-map-sr" id={`${id}-how`}>
              {map.parts.length} parts and {map.connections.length} numbered connections. In the drawing the arrow keys move from a part along a connection to the next part, and Enter picks it. The same things are listed under the drawing.
            </p>
            <p className="cr-map-sr" role="status">{said}</p>
            {/* The checks come before the lists, which are a stop for the keyboard for each part and each connection. */}
            {wide ? (
              <div className="cr-map-body">
                <div className="cr-map-main">{drawing}</div>
                <aside className="cr-map-side" aria-label={facts ? 'What is picked' : 'Checks and notes'}>{facts ?? <>{checks}{notes}</>}</aside>
                <div className="cr-map-main">{lists}</div>
              </div>
              /* The threats are what the Security view is about: they come before the lists. */
            ) : <div className="cr-map-main">{drawing}{checks}{view === 'security' ? <>{notes}{lists}</> : <>{lists}{notes}</>}</div>}
          </>
        )}
      </div>
      {!wide && facts && map.written[view] ? <aside className="cr-map-dock" aria-label="What is picked">{facts}</aside> : null}
    </div>
  );
}
