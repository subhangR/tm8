/**
 * NEEDS YOU ON A PHONE THAT HAS NO BAR AT THIS MOMENT: a button in the head with the number, and the sheet it opens, with the
 * same list as everywhere (`AttentionList`).
 *
 * Without anything of one's own the button counts what waits for others, quietly. With nothing open at all it is not there:
 * the head of a phone is narrow. When the last answer is old, it stays and says so.
 */
import type { EntityId } from '@tm8/contract';
import { WORDS } from '../domain/words';
import { MobileSheet } from '../mobile/MobileSheet';
import type { NavView } from '../routes';
import { AttentionList } from './AttentionList';
import { viewOf } from './attention-selectors';
import { useAttentionOptional } from './attention-store';
import { waitingWords } from './AttentionTopSegment';
import { useNeedsYou } from './needs-you-store';
import './needs-you.css';

/**
 * The header button. The SHEET is rendered by the shell, inside its
 * `MobileSurfaceProvider` — the header sits outside it, and `MobileSheet`
 * portals through that context, so a sheet mounted here would have no host.
 */
export function AttentionHeaderButton(props: { expanded: boolean; onOpen(): void }) {
  const api = useAttentionOptional();
  const { count, ready } = useNeedsYou();
  if (!api) return null;
  const others = api.counts().all;
  const old = Boolean(api.refreshError);
  if (count === 0 && others === 0 && !old) return null;
  return (
    <button type="button" className="ny-seat__btn ny-seat__btn--phone" data-testid="attention-phone-button" data-own={count > 0 || undefined} aria-haspopup="dialog" aria-expanded={props.expanded}
      aria-label={old ? `${WORDS.needsYou}: this is old, the server did not answer` : count > 0 ? waitingWords(count, ready, false) : `${others === 1 ? '1 thing waits' : `${others} things wait`} for others, or for anyone here`} onClick={props.onOpen}>
      {count > 0 ? count : others > 0 ? others : '?'}
    </button>
  );
}

export function AttentionSheet(props: {
  onDismiss(): void;
  onOpenEntity(id: EntityId, kind: string | null): void;
  /** Where a request is answered, when that is not the page of its item. */
  onOpenView?: (view: NavView) => void;
  /** The page with the same list. The shell opens it: the sheet's own step in history goes with the push. */
  onOpenPage?: () => void;
}) {
  const api = useAttentionOptional();
  if (!api) return null;
  return (
    <MobileSheet title={WORDS.needsYou} onDismiss={props.onDismiss} testId="attention-phone-sheet">
      <AttentionList
        title={null}
        onOpen={(id, row) => {
          const view = props.onOpenView ? viewOf(row) : null;
          if (view) props.onOpenView?.(view);
          else props.onOpenEntity(id, id === row.rootId ? row.kind : null);
        }}
        foot={props.onOpenPage ? <button type="button" className="ny-short__all" onClick={props.onOpenPage}>Open Needs you</button> : null}
      />
    </MobileSheet>
  );
}
