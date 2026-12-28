/**
 * WHAT WAITS AROUND AN AGENT, beside its terminal: a number in the strip, and a press shows each request with its answer, so
 * nobody has to leave the terminal for it. It has what is asked on the agent and what the agent asked somewhere else, each
 * under the thing it is asked about. The first view of an agent has all of that on the page, and no number beside it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { WORDS } from '../domain/words';
import { Button, ListHeading } from '../kit';
import { useAnchoredPopover } from '../kit/anchoredPopover';
import { useOverlayHost } from '../kit/useOverlayHost';
import { useShownSurface } from '../panels/bodies/sessionSurfaceShown';
import { useDismissable } from '../panels/useDismissable';
import { doorsOf } from './AttentionBlock';
import { useAttentionOptional } from './attention-store';
import { RequestCards, unsentOn } from './RequestCards';
import './attention-surfaces.css';
import './needs-you.css';

export function EntityAttentionControl({ entityId, onOpenEntity }: { entityId: string; onOpenEntity?: ((id: string) => void) | undefined }) {
  const api = useAttentionOptional();
  const rows = (api?.queue('all', 'all') ?? []).filter((row) => row.rootId === entityId || row.requests.some((r) => r.entityId === entityId || r.sourceWorkSessionId === entityId));
  const said = useShownSurface(entityId) === 'progress';
  const count = said ? 0 : rows.reduce((sum, row) => sum + row.requests.length, 0);
  const [open, setOpen] = useState(false);
  /* What was put away is kept beside the store, so nobody else says that it is gone. */
  const [, setAnswers] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const { marker, host } = useOverlayHost();
  const doors = useMemo(() => doorsOf(onOpenEntity), [onOpenEntity]);
  const close = useCallback(() => { setOpen(false); trigger.current?.focus(); }, []);
  useDismissable(open, [trigger, pop], close);
  const style = useAnchoredPopover(open, () => trigger.current?.getBoundingClientRect(), pop, { side: 'left', align: 'start', gap: 14 });
  useEffect(() => { if (open) pop.current?.focus(); }, [open]);
  useEffect(() => { if (count === 0) setOpen(false); }, [count]);
  const words = count === 1 ? '1 question waits here' : `${count} questions wait here`;
  return (
    <>
      <span ref={marker} hidden />
      {count > 0 ? (
        <button ref={trigger} type="button" className="att-entity-trigger" aria-label={words} title={words} aria-haspopup="dialog" aria-expanded={open} data-testid="entity-attention-control" onClick={() => setOpen((was) => !was)}>{count}</button>
      ) : null}
      {open && count > 0 && host ? createPortal(
        <div ref={pop} role="dialog" aria-label={words} tabIndex={-1} className="att-entity-pop" style={style} data-testid="entity-attention-popover">
          <div className="att-entity-head"><ListHeading count={count}>{WORDS.needsYou}</ListHeading><Button look="quiet" onClick={close}>Close</Button></div>
          {rows.map((row) => (
            <div key={row.rootId} className="att-entity-root" data-attention-root={row.rootId}>
              {row.rootId === entityId || !row.title ? null : <h3>{row.title}</h3>}
              <RequestCards requests={row.requests} unsent={unsentOn(api, row.rootId, row.requests)} noun="agent" doors={doors} onPageOf={entityId} onAnswered={() => setAnswers((n) => n + 1)} />
            </div>
          ))}
        </div>, host,
      ) : null}
    </>
  );
}
