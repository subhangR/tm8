/** SPACES ARE MOVED BY DRAGGING THEM: with the mouse by the name, with a finger by the grip, so that a swipe still scrolls. */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';

const FAR = 5;
const EDGE = 28;

/** `at` counts among the others, without the one that is dragged. */
export interface Dragged { id: string; at: number }

/** `heads` are the rows that are dragged, each with `data-head` naming its Space. */
export function useReorder(box: RefObject<HTMLElement | null>, onMove: (id: string, to: number) => void) {
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const grab = useCallback((event: ReactPointerEvent, id: string, grip: boolean) => {
    if (event.button !== 0 || (event.pointerType === 'touch' && !grip)) return;
    const from = event.clientY;
    let now: Dragged | null = null;
    const move = (e: PointerEvent) => {
      if (!now && Math.abs(e.clientY - from) < FAR) return;
      const list = box.current;
      if (!list) return;
      const room = list.getBoundingClientRect();
      if (e.clientY < room.top + EDGE) list.scrollTop -= 10; else if (e.clientY > room.bottom - EDGE) list.scrollTop += 10;
      const others = [...list.querySelectorAll<HTMLElement>('[data-head]')].filter((head) => head.dataset['head'] !== id);
      now = { id, at: others.filter((head) => { const r = head.getBoundingClientRect(); return r.top + r.height / 2 < e.clientY; }).length };
      setDragged(now);
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', drop);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('keydown', onKey, true);
      stop.current = null;
      setDragged(null);
    };
    const drop = () => {
      const to = now;
      end();
      if (!to) return;
      // The press that ends a drag does not open or close what it began on.
      const eat = (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); };
      window.addEventListener('click', eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', eat, true), 0);
      onMove(to.id, to.at);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(); } };
    stop.current?.();
    stop.current = end;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', drop);
    window.addEventListener('pointercancel', end);
    window.addEventListener('keydown', onKey, true);
  }, [box, onMove]);
  return { dragged, grab };
}
