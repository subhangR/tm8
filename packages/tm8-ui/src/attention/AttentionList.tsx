/**
 * WHAT WAITS, AS A LIST OF DOORS: in the bell, in its sheet on a phone, and in an empty column beside a list. These are the
 * items of the page Needs you in the same order (`useNeedsYou`), and a press leads to where each is answered. Nothing is
 * answered here: an answer needs the whole question, and that stands on the page.
 *
 * Under them stands what waits for others or for anyone here, because this is the one place where somebody sees it who has
 * nothing to do themselves. What only tells something is on the page.
 */
import type { ReactNode } from 'react';
import type { EntityId } from '@tm8/contract';
import { past } from '../agents-board/agents';
import { AGENT_TYPE, WORDS } from '../domain/words';
import { Button, EmptyState, ListHeading, Notice, StateMark } from '../kit';
import { useNow } from '../kit/time';
import { instant } from '../observability/words';
import { NO_NAME, openTargetOf, type AttentionFilter, type WaitingRow } from './attention-selectors';
import { useAttention } from './attention-store';
import { itemOf, type NeedsYouItem } from './needs-you-items';
import { useNeedsYou } from './needs-you-store';
import './needs-you.css';

export interface AttentionListProps {
  /** `targetId` is where it is asked, which may be another item than the one it stands on. `viewOf(row)` says which screen answers it. */
  onOpen(targetId: EntityId, row: WaitingRow): void;
  /** Names the host already holds, before the store has read them. */
  nameOf?(id: EntityId): { title: string } | undefined;
  /** Heading; defaults to "Needs you". Null: the host has one. */
  title?: string | null;
  className?: string;
  /** Under the rows. */
  foot?: ReactNode;
  /** There is one list for everybody now. Hosts that still ask for a part of it get all of it. */
  filter?: AttentionFilter;
}

export function AttentionList({ onOpen, nameOf, title = WORDS.needsYou, className, foot }: AttentionListProps) {
  const api = useAttention();
  const { items, ready, refresh } = useNeedsYou();
  const now = useNow();
  const own = new Set(items.map(({ id }) => id));
  const others = ready ? api.queue('all').filter((row) => !own.has(row.rootId)).map((row) => itemOf(row, new Map())) : [];
  const open = (item: NeedsYouItem) => {
    if (item.row) void api.markSeen(item.id);
    onOpen(item.row ? openTargetOf(item.row.primary) : item.id, item.row ?? { rootId: item.id, kind: AGENT_TYPE, primary: null });
  };
  const list = (label: string, all: readonly NeedsYouItem[]) => (
    <ul className="kit-rows ny-doors" aria-label={label}>
      {all.map((item) => (
        <li key={item.id} data-testid="attention-list-row" data-root={item.id}>
          <div className="kit-row" data-two>
            <button type="button" className="kit-row__in kit-row__in--open" data-testid="attention-open" onClick={() => open(item)}>
              <span className="kit-row__text">
                <span className="kit-row__title">{nameOf?.(item.id)?.title ?? item.about ?? NO_NAME}</span>
                <span className="kit-row__detail"><StateMark tone={item.tone}>{item.word}</StateMark> {item.rest}</span>
              </span>
              <span className="kit-row__aside">{past(instant(item.at), now)}</span>
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
  return (
    <div className={['ny-short', className].filter(Boolean).join(' ')} data-testid="attention-list">
      {title === null ? null : <ListHeading count={ready && items.length > 0 ? items.length : null}>{title}</ListHeading>}
      {api.status === 'error' ? (
        <Notice title="What waits for you could not be loaded" actions={[{ label: WORDS.tryAgain, run: refresh }]} testId="attention-list-error">Something may be waiting all the same.</Notice>
      ) : !ready ? <EmptyState>Loading what waits for you</EmptyState> : (
        <>
          {api.refreshError ? (
            <p className="ny-short__old" role="status" data-testid="attention-list-stale">
              This is what waited when tm8 last looked. The server did not answer since. <Button look="quiet" onClick={refresh}>{WORDS.tryAgain}</Button>
            </p>
          ) : null}
          {items.length > 0 ? list(WORDS.needsYou, items) : <EmptyState testId="attention-list-empty">{WORDS.nothingWaits}</EmptyState>}
          {others.length > 0 ? <><h3 className="ny-short__others">For others, or for anyone here</h3>{list('For others, or for anyone here', others)}</> : null}
        </>
      )}
      {foot}
    </div>
  );
}
