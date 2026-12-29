/**
 * NEEDS YOU, IN A BAR: the words and the number, and a press shows what waits. The number is the one of the page and of every
 * other place (`useNeedsYou`). Not known is not nothing: until the list has answered no number stands there, and when it could
 * not be read that is said.
 *
 * Renders nothing without a provider, so a bar can mount it in any case.
 */
import { useCallback, useRef, useState } from 'react';
import type { EntityId } from '@tm8/contract';
import { WORDS } from '../domain/words';
import { useDismissable } from '../panels/useDismissable';
import type { NavView } from '../routes';
import { AttentionList } from './AttentionList';
import { viewOf } from './attention-selectors';
import { useAttentionOptional } from './attention-store';
import { useNeedsYou } from './needs-you-store';
import './needs-you.css';

export interface AttentionTopSegmentProps {
  onOpenEntity(id: EntityId): void;
  /** Where a request is answered, when that is not the page of its item. */
  onOpenView?: (view: NavView) => void;
  nameOf?(id: EntityId): { title: string } | undefined;
  /** The address of the page with the same list. */
  pageHref?: string;
}

/** "6 things wait for you", for whoever hears or points at the number. */
export function waitingWords(count: number, ready: boolean, failed: boolean): string {
  if (failed) return `${WORDS.needsYou}: it could not be loaded`;
  if (!ready) return `${WORDS.needsYou}: loading`;
  return count === 0 ? WORDS.nothingWaits : `${count === 1 ? '1 thing waits' : `${count} things wait`} for you`;
}

export function AttentionTopSegment({ onOpenEntity, onOpenView, nameOf, pageHref }: AttentionTopSegmentProps) {
  const api = useAttentionOptional();
  const { count, ready } = useNeedsYou();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismissable(open, box, close);
  if (!api) return null;
  const words = waitingWords(count, ready, api.status === 'error');
  return (
    <span className="ny-seat" ref={box} data-testid="attention-top-segment">
      <button type="button" className="status-strip__segment ny-seat__btn" data-testid="attention-top" aria-haspopup="dialog" aria-expanded={open} aria-label={words} title={words} onClick={() => setOpen((was) => !was)}>
        <span>{WORDS.needsYou}</span>
        {ready && count > 0 ? <span className="ny-seat__n" data-testid="attention-top-count">{count > 99 ? '99+' : count}</span> : null}
      </button>
      {open ? (
        <div className="ny-pop" role="dialog" aria-label={WORDS.needsYou} data-testid="attention-top-popover">
          <AttentionList
            nameOf={nameOf}
            onOpen={(id, row) => {
              close();
              const view = onOpenView ? viewOf(row) : null;
              if (view) onOpenView?.(view);
              else onOpenEntity(id);
            }}
            foot={pageHref ? <a className="ny-short__all" href={pageHref} onClick={close}>Open Needs you</a> : null}
          />
        </div>
      ) : null}
    </span>
  );
}
