import { useId, useMemo, useState } from 'react';
import { Avatar } from '../kit';
import { KindIcon } from '../domain';
import {
  NO_FILTERS,
  ROW_NOT_WIRED_REASON,
  applyFilters,
  buildGroups,
  filtersActive,
  inboxEmptyNote,
  inboxRowOf,
  kindsPresent,
  unreadCount,
  type InboxFilters,
  type InboxRow,
} from './inbox-model';
import type { InboxData } from './useInboxData';

export interface InboxScreenProps {
  data: InboxData;
  /**
   * C1 — open the notification's entity. The oracle's CLICK-THROUGH card
   * specifies the whole behaviour (stacked panel · Discussion tab · message
   * highlighted · marks itself read · Esc pops back); the marks-itself-read
   * half is THIS screen's and always runs, the navigation half belongs to the
   * host. Absent ⇒ rows render disabled-with-reason rather than clickable and
   * silently inert.
   */
  onOpenNotification?: (row: InboxRow) => void;
  /** Injected for determinism; the recency column is a pure projection of it. */
  now?: Date;
}

export function InboxScreen({ data, onOpenNotification, now }: InboxScreenProps) {
  const [filters, setFilters] = useState<InboxFilters>(NO_FILTERS);
  const rowsCaptionId = useId();

  const clock = now ?? new Date();
  const allRows = useMemo(
    () => (data.items ?? []).map((item) => inboxRowOf(item, clock)),
    // `clock` is intentionally excluded: re-projecting every row on each render
    // because the wall clock moved would make the list identity-unstable for no
    // visible gain (recency is minute-grained).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data.items],
  );
  const visible = useMemo(() => applyFilters(allRows, filters), [allRows, filters]);
  const groups = useMemo(() => buildGroups(visible), [visible]);
  const unread = unreadCount(allRows);
  const types = useMemo(() => kindsPresent(allRows), [allRows]);

  const rowsWired = onOpenNotification != null;

  const openRow = (row: InboxRow) => {
    // Read-marking is this screen's own half of the click-through and runs
    // regardless of what the host does with the navigation.
    void data.markRead(row.id);
    onOpenNotification?.(row);
  };

  return (
    <div className="ibx-root" data-testid="inbox-screen">
      <div className="ibx-card" role="region" aria-label="Inbox">
        <header className="ibx-head">
          <div className="ibx-head__line">
            <h1 className="ibx-title">Inbox</h1>
            {unread > 0 && <span className="ibx-count">{unread} unread</span>}
            {unread > 0 && !data.error && (
              <button className="ibx-link" type="button" disabled={data.marking}
                onClick={() => void data.markAllRead()} data-testid="inbox-mark-all">
                {data.marking ? 'Marking…' : 'Mark all as read'}
              </button>
            )}
          </div>
          {(allRows.length > 0 || filtersActive(filters)) && (
            <div className="ibx-filters" role="group" aria-label="Filter notifications">
              <div className="ibx-seg">
                <button type="button" aria-pressed={!filters.unreadOnly}
                  onClick={() => setFilters(f => ({ ...f, unreadOnly: false }))}>All</button>
                <button type="button" data-testid="inbox-filter-unread" aria-pressed={filters.unreadOnly}
                  onClick={() => setFilters(f => ({ ...f, unreadOnly: true }))}>Unread</button>
              </div>
              {types.length > 1 && (
                <details className="ibx-menu-host" onKeyDown={event => {
                  if (event.key === 'Escape') {
                    event.currentTarget.open = false;
                    event.currentTarget.querySelector('summary')?.focus();
                  }
                }} onBlur={event => {
                  if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
                }}>
                  <summary data-testid="inbox-filter-type">{filters.kinds?.length ? `Type (${filters.kinds.length})` : 'Type'}</summary>
                  <div className="ibx-menu" data-testid="inbox-type-menu">
                    {types.map(kind => (
                      <label key={kind}>
                        <input type="checkbox" checked={filters.kinds?.includes(kind) ?? false}
                          onChange={() => setFilters(f => {
                            const current = f.kinds ?? [];
                            const next = current.includes(kind) ? current.filter(k => k !== kind) : [...current, kind];
                            return { ...f, kinds: next.length ? next : null };
                          })} />
                        {kind.replace(/[_-]+/g, ' ')}
                      </label>
                    ))}
                  </div>
                </details>
              )}
              {filtersActive(filters) && <button className="ibx-clear" type="button"
                onClick={() => setFilters(NO_FILTERS)}>Clear filters</button>}
            </div>
          )}
        </header>
        <div className="ibx-list">
          {groups.length === 0 ? (
            <div className="ibx-empty" data-testid="inbox-empty" role={data.error ? 'alert' : 'status'}>
              <svg width="38" height="38" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden>
                <path d="M3 17 8 6h16l5 11v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                <path d="M3 17h8a5 5 0 0 0 10 0h8" />
              </svg>
              {data.items && !data.error && <h2 data-testid="inbox-allread">{filtersActive(filters) ? 'No matching notifications' : 'You’re all caught up'}</h2>}
              <p>{inboxEmptyNote(data.items, data.error, filters)}</p>
            </div>
          ) : (
            groups.map((group) => (
              <div key={group.key} data-testid={`inbox-group-${group.key}`}>
                <div className={group.alarm ? 'ibx-gh ibx-gh--alarm' : 'ibx-gh'}>
                  <h2>{group.label.toLowerCase()} <span>{group.countLabel}</span></h2>
                </div>
                {group.rows.map((row) => (
                  <Row
                    key={row.id}
                    row={row}
                    wired={rowsWired}
                    captionId={rowsCaptionId}
                    onOpen={() => openRow(row)}
                  />
                ))}
              </div>
            ))
          )}
        </div>

        {data.nextCursor && <p className="ibx-note" data-testid="inbox-more">Showing the first {allRows.length} notifications. Filters apply to this page.</p>}
        {data.markError && <p className="ibx-note ibx-note--block" role="alert" data-testid="inbox-mark-error">{data.markError}</p>}
        {!rowsWired && visible.length > 0 && <p className="ibx-note" id={rowsCaptionId} data-testid="inbox-rows-unwired">
          {ROW_NOT_WIRED_REASON.cause}
        </p>}
      </div>
    </div>
  );
}

function Row({
  row,
  wired,
  captionId,
  onOpen,
}: {
  row: InboxRow;
  wired: boolean;
  captionId: string;
  onOpen: () => void;
}) {
  const cls = [
    'ibx-row',
    row.unread ? 'ibx-row--unread' : 'ibx-row--read',
    row.group === 'delivery-failures' ? 'ibx-row--alarm' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const body = (
    <>
      {/* Unread marker. A read row keeps the SPACE (never reflows) but not the
          dot — "read rows fade, they never vanish". */}
      <span className={row.unread ? 'ibx-dot' : 'ibx-dot ibx-dot--off'} aria-hidden />
      {row.actor ? (
        <Avatar
          actorId={row.actor.id}
          provenance={row.actor.isAgent ? 'agent' : 'human'}
          label={row.actor.label}
          size={20}
          src={row.actor.avatar ?? null}
        />
      ) : (
        <span className="ibx-glyph" aria-hidden>
          ◬
        </span>
      )}
      <span className="ibx-row__body">
        <span className="ibx-row__head">
          <span className="ibx-row__title">{row.headline}</span>
          <span className="ibx-row__meta">
            {row.target ? (
              <>
                <KindIcon kind={row.target.kind} size={13} /> {row.target.title} ·{' '}
              </>
            ) : null}
            {row.recency}
          </span>
        </span>
        {row.preview ? <span className="ibx-row__preview">{row.preview}</span> : null}
      </span>
    </>
  );

  return (
    <div className={cls} data-testid="inbox-row" data-unread={row.unread}>
      {wired ? (
        <button type="button" className="ibx-row__hit" onClick={onOpen}>
          {body}
        </button>
      ) : (
        /* Not hidden, not silently inert: aria-disabled + focusable, with the
           reason living once in the footer and referenced by every row rather
           than repeated forty times. */
        <span
          className="ibx-row__hit ibx-row__hit--off"
          role="button"
          aria-disabled="true"
          aria-describedby={captionId}
          tabIndex={0}
          data-testid="disabled-with-reason"
        >
          {body}
        </span>
      )}
    </div>
  );
}
