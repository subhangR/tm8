/**
 * THE ATTENTION LIST (Attention v2, chapter 4 "Top bar"): one row per roll-up
 * root, with a `Personal · n` / `Team · n` filter on top (Personal = assigned
 * to you; Team = everything pending in the space, which everyone can see). The same component is
 * the top-bar popover, the bell's, the empty right column, the phone sheet,
 * and the list of the page Needs you, which draws rows of its own (`renderRow`)
 * and holds the filter itself (`view`): the same items in the same order.
 *
 * - The filter defaults to Personal when anything is yours, else Team.
 * - Open goes to where it is answered. From the bell that is `viewOf`: a question
 *   opens on Needs you. A host inside one screen opens what the request came from
 *   (`openTargetOf`): the raising session or chat, or the form / thing a tm8
 *   signal is about.
 * - Actionable is the default; an explicit FYI view keeps informational requests available.
 * - Order comes from the store: level first, then unseen, points, age. Rows
 *   the viewer has seen are dimmed.
 * - Each row: chip, title, type tag, highest priority reason, then
 *   `via session #… · persona · age · assigned to you`.
 * - Row actions: Open, Seen, Resolve. Resolve shows every request it settles,
 *   as it stood when it was pressed, with a one-line optional note, and settles
 *   them once they had a moment to be read. Then the row leaves in place and the
 *   shell's toast offers Undo. The note is there again when it did not land. What
 *   changes or comes in meanwhile stays open (`useRead`). There is no Decline and no Snooze (Q4, Q8),
 *   and no row cap. A row that only asks what one place alone answers has no
 *   Resolve (`answeredThere`): an approval in its craft, an offered bridge.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { EntityId } from '@tm8/contract';
import { useAttention } from './attention-store';
import type { AttentionFilter, AttentionQueueRow, AttentionScope } from './attention-selectors';
import { aboutServer, answeredThere, askerOf, formatAge, isActionable, leftByResolve, openTargetOf, shortHandle } from './attention-selectors';
import { noteTarget } from './attention-subtitles';
import { AttentionChipView } from './AttentionChipView';
import { useRead } from './use-read';
import { getKind } from '../domain';
import './attention-v2.css';

/** Which part of the queue is shown: whose, and whether it asks for something or only informs. */
export interface AttentionView {
  filter: AttentionFilter;
  scope: Exclude<AttentionScope, 'all'>;
  setFilter(filter: AttentionFilter): void;
  setScope(scope: Exclude<AttentionScope, 'all'>): void;
}

function useAttentionView(initial?: AttentionFilter): AttentionView {
  const api = useAttention();
  const [scope, setScope] = useState<AttentionView['scope']>('actionable');
  const [chosen, setFilter] = useState<AttentionFilter | null>(initial ?? null);
  return { filter: chosen ?? (api.counts().mine > 0 ? 'mine' : 'all'), scope, setFilter, setScope };
}

export interface AttentionListProps {
  /** Start on this filter instead of the default (Mine when mine > 0). */
  filter?: AttentionFilter;
  /** `targetId` is `openTargetOf(row.primary)`, which may differ from the root. */
  onOpen(targetId: EntityId, row: AttentionQueueRow): void;
  /** Names the host already holds, consulted before the store's hydration. */
  nameOf?(id: EntityId): { title: string } | undefined;
  /** Heading; defaults to "Needs you". */
  title?: string;
  className?: string;
  /** A host that shows one of the rows beside the list holds what the list shows. */
  view?: AttentionView;
  /** Such a host's rows: `null` leaves one out. */
  renderRow?(row: AttentionQueueRow): ReactNode;
  /** Under the rows. */
  foot?: ReactNode;
}

export { shortHandle };

export function AttentionList({ filter: initial, onOpen, nameOf, title = 'Needs you', className, view: held, renderRow, foot }: AttentionListProps) {
  const api = useAttention();
  const own = useAttentionView(initial);
  const { filter, scope, setFilter, setScope } = held ?? own;
  const actionableCounts = api.counts();
  const fyiCounts = api.counts('fyi');
  const counts = scope === 'actionable' ? actionableCounts : fyiCounts;
  const rows = api.queue(filter, scope);
  const now = Date.now();

  return (
    <div className={['att-list', className].filter(Boolean).join(' ')} data-testid="attention-list">
      <header className="att-list__head">
        <b className="att-list__title">{title}</b>
        <div className="att-list__filter" role="group" aria-label="Show">
          {(['mine', 'all'] as const).map((key) => (
            <button
              key={key}
              type="button"
              className={filter === key ? 'att-list__f att-list__f--on' : 'att-list__f'}
              aria-pressed={filter === key}
              data-testid={`attention-filter-${key}`}
              onClick={() => setFilter(key)}
            >
              {key === 'mine' ? `Personal · ${counts.mine}` : `Team · ${counts.all}`}
            </button>
          ))}
        </div>
      </header>
      <div className="att-list__triage">
        <div className="att-list__scope" role="group" aria-label="Request type">
          {(['actionable', 'fyi'] as const).map((key) => (
            <button
              key={key}
              type="button"
              className={scope === key ? 'att-list__f att-list__f--on' : 'att-list__f'}
              aria-pressed={scope === key}
              data-testid={`attention-scope-${key}`}
              onClick={() => setScope(key)}
            >
              {key === 'actionable' ? `Action needed · ${actionableCounts[filter]}` : `FYI · ${fyiCounts[filter]}`}
            </button>
          ))}
        </div>
        <p className="att-list__order" data-testid="attention-priority-explanation">
          {scope === 'actionable'
            ? 'Urgent, high, then normal. Within each priority: unseen, points, then oldest.'
            : 'FYI is informational and does not count as action needed.'}
          {' Counts are work items.'}
        </p>
      </div>
      {api.refreshError ? (
        <p className="att-list__empty" role="status" data-testid="attention-list-stale">
          Attention could not be refreshed. Showing the last loaded work items.{' '}
          <button type="button" className="att-list__act" onClick={api.refresh}>Retry</button>
        </p>
      ) : null}
      {api.status === 'error' ? (
        <p className="att-list__empty" data-testid="attention-list-error">
          Attention could not be loaded. It will retry on the next change.
        </p>
      ) : api.status === 'loading' ? (
        <p className="att-list__empty">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="att-list__empty" data-testid="attention-list-empty">
          {filter === 'mine' && (counts.all > 0 || fyiCounts.all > 0) ? 'Nothing assigned to you in this view. Try Team.'
            : scope === 'fyi' ? 'No FYI requests in this view.'
              : fyiCounts[filter] > 0 ? 'No action needed. Informational requests are available in FYI.' : 'Nothing needs anyone.'}
        </p>
      ) : (
        <ul className="att-list__rows">
          {rows.map((row) => (renderRow ? renderRow(row) : (
            <AttentionListRow
              key={row.rootId}
              row={row}
              now={now}
              title={nameOf?.(row.rootId)?.title ?? row.title}
              onOpen={() => {
                void api.markSeen(row.rootId);
                onOpen(openTargetOf(row.primary), row);
              }}
              onSeen={() => void api.markSeen(row.rootId)}
              onResolve={(note, read) => void api.resolve(row.rootId, note, read)}
            />
          )))}
        </ul>
      )}
      {foot}
    </div>
  );
}

function AttentionListRow(props: {
  row: AttentionQueueRow;
  title: string | null;
  now: number;
  onOpen(): void;
  onSeen(): void;
  onResolve(note: string, read: AttentionQueueRow['requests']): void;
}) {
  const { row, title, now } = props;
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState('');
  /* What it settles is shown in full once Resolve was pressed, and needs its moment to be read. */
  const { begin, read, send, end, late } = useRead(row.requests, { place: noting ? 'open' : '' });
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (noting) input.current?.focus();
  }, [noting]);
  const { drafts } = useAttention();
  const start = () => {
    begin();
    /* What was written before is there again: it did not land, or it was taken back. Only when it was written for all of
       them: an answer to one question is no answer to the next. */
    const [first, ...rest] = row.requests.map((request) => drafts.get(request.id));
    const kept = first && !first.sent && rest.every((draft) => draft && !draft.sent && draft.note === first.note) ? first.note : '';
    setNote((was) => was || kept);
    setNoting(true);
  };
  const stop = () => {
    end();
    setNoting(false);
  };

  const primary = row.primary;
  const source = primary.origin !== 'system' && primary.sourceWorkSessionId
    ? `via session ${shortHandle(primary.sourceWorkSessionId)}`
    : primary.entityId !== row.rootId ? `via ${shortHandle(primary.entityId)}` : null;
  const actionable = row.requests.filter(isActionable).length;
  const fyi = row.requests.length - actionable;
  const answers = noting ? read().filter((request) => !answeredThere(request)) : [];
  const stays = leftByResolve(row.requests);
  /* Resolve asks for a note here, and nobody would read one on this. It is put away on the page Needs you. */
  const server = row.requests.every(aboutServer);
  const facts = [
    source,
    askerOf(primary),
    formatAge(primary.createdAt, now),
    row.mine ? 'includes an assignment to you' : null,
  ].filter(Boolean).join(' · ');

  return (
    <li
      className={row.seen ? 'att-list__row att-list__row--seen' : 'att-list__row'}
      data-testid="attention-list-row"
      data-root={row.rootId}
      data-seen={row.seen || undefined}
    >
      <AttentionChipView chip={row.chip} now={now} />
      <div className="att-list__body">
        <div className="att-list__line">
          {/* The title opens too: a click on the row's name doing nothing read
              as "the attention item does not open" (task 01a112b9). */}
          <button
            type="button"
            className={title ? 'att-list__name' : 'att-list__name att-list__name--raw'}
            title={title ?? row.rootId}
            data-testid="attention-open-title"
            onClick={props.onOpen}
          >
            {title ?? row.rootId}
          </button>
          <span className="att-list__type">{primary.actionType ?? 'decide'}</span>
        </div>
        <div className="att-list__priority" data-testid="attention-row-priority">
          {row.chip.level === 'fyi' ? 'FYI' : `${row.chip.level[0]!.toUpperCase()}${row.chip.level.slice(1)} priority`}
          {` · ${actionable} actionable · ${fyi} FYI`}
        </div>
        {noting ? null : <div className="att-list__reason" title={primary.reason}>{primary.reason}</div>}
        <div className="att-list__facts">{facts}</div>
        {noting ? (
          <>
            <p className="att-list__order" data-testid="attention-resolve-scope">
              Resolves {stays ? null : 'all '}{answers.length} pending {answers.length === 1 ? 'request' : 'requests'} on this work item, including FYI and other assignees.
              {stays ? ` ${stays}` : null}
            </p>
            <ul className="att-list__read" data-testid="attention-resolve-read">
              {answers.map((request) => <li key={request.id}>{request.reason}</li>)}
            </ul>
            {late > 0 ? (
              <p className="att-list__order" role="status" data-testid="attention-resolve-late">
                {late} changed or came in since, and {late === 1 ? 'stays' : 'stay'} open.
              </p>
            ) : null}
            <form
              className="att-list__note"
              onSubmit={(event) => {
                event.preventDefault();
                const answered = send();
                if (answered.length === 0) return;
                stop();
                setNote('');
                props.onResolve(note, answered);
              }}
            >
              <input
                ref={input}
                className="att-list__input"
                value={note}
                placeholder={`Optional note, ${noteTarget(answers, row.kind ? getKind(row.kind).label.toLowerCase() : 'work item')}`}
                aria-label="Resolution note (optional)"
                data-testid="attention-resolve-note"
                onChange={(event) => {
                  begin();
                  setNote(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.stopPropagation();
                    stop();
                  }
                }}
              />
              <button type="submit" className="att-list__act att-list__act--go" data-testid="attention-resolve-confirm">
                Resolve
              </button>
            </form>
          </>
        ) : null}
      </div>
      {noting ? null : (
        <div className="att-list__acts">
          <button type="button" className="att-list__act" data-testid="attention-open" onClick={props.onOpen}>Open</button>
          {row.seen || server ? null : (
            <button type="button" className="att-list__act" data-testid="attention-seen" onClick={props.onSeen}>Seen</button>
          )}
          {server || row.requests.every(answeredThere) ? null : (
            <button type="button" className="att-list__act" data-testid="attention-resolve" onClick={start}>
              Resolve
            </button>
          )}
        </div>
      )}
    </li>
  );
}
