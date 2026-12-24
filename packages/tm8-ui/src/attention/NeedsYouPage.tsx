/**
 * NEEDS YOU: everything that waits for a person, one item at a time, with the
 * real way to answer it. The items, their order and their count are the bell's:
 * the list is `AttentionList` over the same store. On a desktop it stands in the
 * frame's panel beside the item. Where there is no panel (a phone, a panel that
 * is folded away) it stands under it.
 *
 * The open item is in the address, so one that comes in does not take its place.
 * It is marked seen when the person leaves it, not when it opens: the order puts
 * what was seen last, and the row would jump away while they read it. After the
 * last answer that the list wants of it, the first that still waits is here.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { AttentionRequest, EntityId } from '@tm8/contract';
import { getKind, KindIcon } from '../domain';
import { AttentionChipView } from './AttentionChipView';
import { AttentionList, type AttentionView } from './AttentionList';
import { askerOf, inList, namedIn, rootOf, screenOf, shortHandle, toAnswer, type AttentionQueueRow } from './attention-selectors';
import { useAttention } from './attention-store';
import { Door, RequestCard, type NeedsYouDoors } from './RequestCard';
import './needs-you.css';

export interface NeedsYouPageProps {
  /** The open item, by the entity it counts on. Null: the first that waits. */
  rootId: EntityId | null;
  /** Puts an item into the address. `replace`: no step for Back. */
  onPick(rootId: EntityId | null, how?: { replace: boolean }): void;
  doors: NeedsYouDoors;
  /** The frame's panel, and the band that names the screen, where the shell has them. */
  panel?: HTMLElement | null;
  band?: HTMLElement | null;
}

const things = (n: number) => (n === 1 ? '1 thing waits' : `${n} things wait`);

type List = Pick<AttentionView, 'filter' | 'scope'>;
/** The bell's lists, the person's own first: an item that opens by its address is in the first of them that has it. */
const LISTS: readonly List[] = [{ filter: 'mine', scope: 'actionable' }, { filter: 'mine', scope: 'fyi' }, { filter: 'all', scope: 'actionable' }, { filter: 'all', scope: 'fyi' }];

export function NeedsYouPage({ rootId, onPick, doors, panel = null, band = null }: NeedsYouPageProps) {
  const api = useAttention();
  const everything = api.queue('all', 'all');
  const picked = rootId ? everything.find((row) => row.rootId === rootId) : undefined;
  /* What is being written stays when its question is settled elsewhere. */
  const waits = (id: string) => everything.some((row) => row.requests.some((request) => request.id === id));
  const unsent = [...api.drafts.values()].filter(({ read, sent }) => !sent && rootOf(read) === rootId && !waits(read.id)).map(({ read }) => read);
  const inside = (request: AttentionRequest, list: List) => inList(request, list.filter, list.scope, api.viewerId);

  /* Until the person chooses, the list is the one that the item was in when it opened: what is settled on it does not move them to another. */
  const [chosen, choose] = useState<Partial<List>>({});
  const [found, find] = useState<{ item: EntityId; list: List } | null>(null);
  if (picked && api.viewerId && found?.item !== picked.rootId) {
    find({ item: picked.rootId, list: LISTS.find((list) => picked.requests.some((request) => inside(request, list))) ?? LISTS[0]! });
  }
  const view: AttentionView = {
    ...(found && found.item === rootId ? found.list : LISTS[0]!),
    ...chosen,
    setFilter: (filter) => choose((was) => ({ ...was, filter })),
    setScope: (scope) => choose((was) => ({ ...was, scope })),
  };
  const rows = api.queue(view.filter, view.scope);
  const row = rootId ? picked : rows[0];
  const open = row?.rootId ?? (unsent.length > 0 ? rootId : null);

  const first = rootId || !api.viewerId ? null : open;
  useEffect(() => {
    if (first) onPick(first, { replace: true });
  }, [first, onPick]);

  const { markSeen, readNames } = api;
  useEffect(() => (open ? () => void markSeen(open) : undefined), [open, markSeen]);

  const named = row ? [...new Set(row.requests.flatMap((request) => [request.entityId, request.sourceWorkSessionId ?? request.entityId, ...namedIn(request)]))].join(' ') : '';
  useEffect(() => {
    if (named) readNames(named.split(' '));
  }, [named, readNames]);

  const page = useRef<HTMLDivElement>(null);
  const place = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (page.current) page.current.scrollTop = 0;
  }, [open]);
  /* The button that was pressed is gone with its card: the keyboard goes on with what waits now. */
  const [answers, setAnswers] = useState(0);
  useEffect(() => {
    if (answers > 0) place.current?.querySelector<HTMLElement>('[tabindex="-1"]')?.focus();
  }, [answers]);
  const address = useRef(rootId);
  address.current = rootId;
  const answered = (item: EntityId, last: boolean) => {
    /* Whoever went on to something else while it was sent stays there. */
    if (address.current !== item) return;
    setAnswers((n) => n + 1);
    if (last) onPick(null, { replace: true });
  };

  const { mine, all } = api.counts();
  const others = rows.filter((item) => item.rootId !== open).length;
  const team = view.filter === 'mine' && view.scope === 'actionable' ? all : 0;
  /* What waits can be here before it is known who is looking. Not known is not nothing. */
  const status = api.status === 'ready' && !api.viewerId ? 'loading' : api.status;

  let body: ReactNode;
  if (status === 'loading') body = <p className="ny-calm" role="status">Loading what waits for you…</p>;
  else if (status === 'error') {
    body = <Calm title="This could not be loaded" action={{ text: 'Try again', run: api.refresh }}>tm8 does not know whether something waits for you.</Calm>;
  } else if (open) {
    const requests = toAnswer({ requests: [...(row?.requests ?? []), ...unsent] }, api.viewerId);
    const name = row ?? api.nameOf(open);
    const kind = name?.kind ?? undefined;
    const noun = kind ? getKind(kind).label : null;
    const screen = row && !kind ? screenOf(row.primary) : null;
    body = (
      <>
        <div className="ny-item">
          {kind ? <KindIcon kind={kind} size={16} /> : null}
          <h2><Door onOpen={() => (screen ? doors.openView(screen) : doors.openEntity(open, kind))}>{name?.title ?? shortHandle(open)}</Door></h2>
          {noun ? <span>{noun}</span> : null}
        </div>
        {requests.map((request, n) => (
          <RequestCard key={request.id} request={request} noun={noun?.toLowerCase() ?? 'work item'} doors={doors}
            above={requests.slice(0, n).map((one) => one.id).join()} gone={unsent.includes(request)}
            onAnswered={() => answered(open, !requests.some((other) => other !== request && (unsent.includes(other) || inside(other, view))))} />
        ))}
      </>
    );
  } else if (rootId) {
    body = (
      <Calm title="This no longer waits" {...(rows.length > 0 ? { action: { text: 'Show what waits', run: () => onPick(null, { replace: true }) } } : {})}>
        It was answered, or it settled by itself.
      </Calm>
    );
  } else {
    body = (
      <Calm
        {...(view.scope === 'fyi' ? { title: 'Nothing to read here' } : view.filter === 'all' ? { title: 'Nothing waits for anyone here' } : {})}
        {...(team > 0 ? { action: { text: 'Show the team’s', run: () => view.setFilter('all') } } : {})}
      >
        tm8 asks here when an agent has a question, or when a merge or an approval needs a person.
        {team > 0 ? ` ${things(team)} for others, or for anyone here.` : null}
      </Calm>
    );
  }

  const list = (
    <AttentionList
      view={view}
      title={panel ? 'Needs you' : !row ? 'What waits here' : others > 0 ? 'Also waiting' : 'Nothing else waits here'}
      className="ny-list"
      onOpen={(_target, item) => onPick(item.rootId)}
      renderRow={(item) => (panel || item.rootId !== open ? <WaitingRow key={item.rootId} row={item} current={item.rootId === open} onPick={() => onPick(item.rootId)} /> : null)}
    />
  );

  return (
    <div className="ny-page" ref={page} data-testid="needs-you">
      {band ? createPortal(<span className="ny-band">Needs you</span>, band) : null}
      {panel ? createPortal(list, panel) : null}
      <div className="ny-page__in">
        <h1 className="ny-title">{status !== 'ready' ? 'Needs you' : mine === 0 ? 'Nothing is waiting for you' : `${things(mine)} for you`}</h1>
        {status !== 'ready' || !row ? null : !row.mine ? <p className="ny-sub">This one waits for others, or for anyone here.</p>
          : mine > 1 ? <p className="ny-sub">The most urgent comes first. When you have answered it, the next one is here.</p> : null}
        <div ref={place}>{body}</div>
        {panel ? null : list}
      </div>
    </div>
  );
}

function Calm({ title, action, children }: { title?: string; action?: { text: string; run(): void }; children: ReactNode }) {
  return (
    <div className="ny-calm" tabIndex={-1} data-testid="needs-you-calm">
      {title ? <h2>{title}</h2> : null}
      <p>{children}</p>
      {action ? <button type="button" className="ny-btn" onClick={action.run}>{action.text}</button> : null}
    </div>
  );
}

/** An item in the list. It opens here, beside or above the list, and not where it is about. */
function WaitingRow({ row, current, onPick }: { row: AttentionQueueRow; current: boolean; onPick(): void }) {
  return (
    <li className={row.seen ? 'att-list__row att-list__row--seen' : 'att-list__row'} data-testid="needs-you-row" data-root={row.rootId}>
      <button type="button" className="ny-row" aria-current={current || undefined} onClick={onPick}>
        <span className="att-list__name">{row.title ?? shortHandle(row.rootId)}</span>
        <span className="att-list__reason">{row.primary.reason}</span>
        <span className="ny-row__facts">
          {/* The question stands above it, so its label does not say it a second time. */}
          <AttentionChipView chip={{ ...row.chip, latestReason: '' }} />
          <span className="att-list__facts">{askerOf(row.primary)}</span>
        </span>
      </button>
    </li>
  );
}
