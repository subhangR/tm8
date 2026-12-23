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

export interface ObserveNavProps extends PagesListProps {
  /** One row instead of the list: beside the graph. */
  folded?: boolean;
}

export const ObserveNav = memo(function ObserveNav({ folded = false, onOpen, ...list }: ObserveNavProps) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const over = folded && open;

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
          <Suspense fallback={null}><PagesList {...list} onOpen={(place: ObservePlace) => { setOpen(false); onOpen(place); }} /></Suspense>
        </div>
      ) : null}
    </div>
  );
});
