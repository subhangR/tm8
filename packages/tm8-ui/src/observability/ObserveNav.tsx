/**
 * THE PAGES OF OBSERVE, beside each of them on a desktop.
 *
 * Beside the graph they are one row (`folded`). The graph's own controls need that column, and people use them all day:
 * on a laptop the whole list would push half of them out of sight. The row names the page and opens the list over them.
 * Until somebody opens it nothing is loaded for it and nothing is asked.
 */
import { Suspense, lazy, memo, useEffect, useId, useRef, useState } from 'react';
import { VectorIcon } from '../kit/VectorIcon';
import { GRAPH, type ObservePlace } from './page-list';
import type { PagesListProps } from './PagesList';
import './observe-nav.css';

const PagesList = lazy(async () => ({ default: (await import('./PagesList')).PagesList }));
const DOWN = ['M4 6l4 4 4-4'];

/** A row of the Space's own menu that stands with the graph there, and here under it. */
export interface MenuRow { key: string; label: string; depth: 0 | 1; open(): void }

export interface ObserveNavProps extends Omit<PagesListProps, 'more' | 'onSelect'> {
  more?: readonly MenuRow[];
  onOpen(place: ObservePlace): void;
  /** One row instead of the list: beside the graph. */
  folded?: boolean;
}

export const ObserveNav = memo(function ObserveNav({ folded = false, more = [], onOpen, ...list }: ObserveNavProps) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const over = folded && open;
  const select = (key: string) => {
    setOpen(false);
    const own = more.find((r) => r.key === key);
    if (own) own.open(); else onOpen(key as ObservePlace);
  };

  useEffect(() => {
    if (!over) return;
    const away = (e: PointerEvent) => { if (e.target instanceof Node && !box.current?.contains(e.target)) setOpen(false); };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      row.current?.focus();
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', escape); };
  }, [over]);

  // The list keeps its place among the children, so a row that was pressed in it still has the focus on the next page.
  return (
    <div ref={box} className="ob-nav" data-folded={folded || undefined}>
      {folded ? (
        <button
          ref={row} type="button" className="ob-nav__row" aria-expanded={open} aria-controls={open ? listId : undefined}
          aria-label={`${GRAPH.title}, open the pages of Observe`} onClick={() => setOpen(!open)}
        >
          {GRAPH.title}<VectorIcon paths={DOWN} size={14} />
        </button>
      ) : null}
      {!folded || open ? (
        <div id={listId} className="ob-nav__list">
          <Suspense fallback={null}><PagesList {...list} more={more} onSelect={select} /></Suspense>
        </div>
      ) : null}
    </div>
  );
});
