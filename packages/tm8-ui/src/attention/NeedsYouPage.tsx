/**
 * NEEDS YOU: everything that waits for this person, worked off from top to bottom. One column. The open item unfolds where
 * it stands, with the real way to answer it, and after its answer the next one is open. What waits for others, and what only
 * tells something, is one press away under the list and in no count.
 *
 * The items, their order and their number are `useNeedsYou`, as on the bar and on Home.
 *
 * The open item is in the address, so one that comes in does not take its place. It is marked seen when the person leaves
 * it, not when it opens: the order puts what was seen last, and the line would jump away while they read it.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AttentionRequest, EntityId } from '@tm8/contract';
import { WORDS } from '../domain/words';
import { EmptyState, Notice } from '../kit';
import { rootOf } from './attention-selectors';
import { useAttention } from './attention-store';
import { itemOf } from './needs-you-items';
import { useNeedsYou } from './needs-you-store';
import { NeedsYouList } from './NeedsYouList';
import type { NeedsYouDoors } from './RequestCard';
import './needs-you.css';

export interface NeedsYouPageProps {
  /** The open item, by its id. Null: the first that waits. */
  rootId: EntityId | null;
  /** Puts an item into the address. `replace`: no step for Back. */
  onPick(rootId: EntityId | null, how?: { replace: boolean }): void;
  doors: NeedsYouDoors;
  /** The frame's panel. The page is one column and leaves it empty. */
  panel?: HTMLElement | null;
  /** The band that names the screen, where the shell has one. */
  band?: HTMLElement | null;
}

const things = (n: number) => (n === 1 ? '1 thing waits' : `${n} things wait`);

export function NeedsYouPage({ rootId, onPick, doors, band = null }: NeedsYouPageProps) {
  const api = useAttention();
  const { items, count, ready, agents, refresh } = useNeedsYou();
  const byId = useMemo(() => new Map((agents ?? []).map((agent) => [agent.id, agent])), [agents]);
  const everything = api.queue('all', 'all');
  const mine = new Set(items.map((item) => item.id));
  const rest = everything.filter((row) => !mine.has(row.rootId)).map((row) => itemOf(row, byId));
  const others = rest.filter((item) => item.word === 'Asks');
  const telling = rest.filter((item) => item.word !== 'Asks');

  /* What is being written stays when its question is settled elsewhere, and so does the line it was written on. */
  const waits = (id: string) => everything.some((row) => row.requests.some((request) => request.id === id));
  const unsent: AttentionRequest[] = [...api.drafts.values()].filter(({ read, sent }) => !sent && rootOf(read) === rootId && !waits(read.id)).map(({ read }) => read);

  const known = rootId !== null && (mine.has(rootId) || rest.some((item) => item.id === rootId) || unsent.length > 0);
  const [closed, setClosed] = useState(false);
  const first = items[0]?.id ?? null;
  const open = known ? rootId : rootId === null && !closed ? first : null;
  useEffect(() => { if (rootId === null && !closed && first) onPick(first, { replace: true }); }, [rootId, closed, first, onPick]);

  const { markSeen } = api;
  const seenOn = open !== null && everything.some((row) => row.rootId === open) ? open : null;
  useEffect(() => (seenOn ? () => void markSeen(seenOn) : undefined), [seenOn, markSeen]);

  const list = useRef<HTMLDivElement>(null);
  /* The button that was pressed is gone with its item: the keyboard goes on with what is open now. */
  const [answers, setAnswers] = useState(0);
  useEffect(() => {
    if (answers === 0) return;
    const open = (what: string) => list.current?.querySelector<HTMLElement>(`.ny-item[data-open] ${what}`);
    (open('.ny-item__body [tabindex="-1"]') ?? open('.kit-row__in') ?? list.current)?.focus({ preventScroll: true });
  }, [answers]);
  const address = useRef(rootId);
  address.current = rootId;
  const page = useRef<HTMLDivElement>(null);
  /* A page that is opened starts at its top. */
  useLayoutEffect(() => { if (page.current) page.current.scrollTop = 0; }, []);
  /* The next one opens where the last one stood, so mostly nothing moves. Whatever opened it, an answer, a press or its
     address: what is asked is in sight, and as far as there is room what it takes to answer it. */
  useLayoutEffect(() => {
    const item = open === null ? null : list.current?.querySelector('.ny-item[data-open]');
    for (const part of [item, item?.querySelector('.kit-row')]) part?.scrollIntoView?.({ block: 'nearest' });
  }, [open, answers]);

  const pick = (id: EntityId | null) => { setClosed(id === null); onPick(id); };
  const answered = (item: EntityId, last: boolean) => {
    /* Whoever went on to something else while it was sent stays there. */
    if (address.current !== item) return;
    setAnswers((n) => n + 1);
    if (!last) return;
    /* The one that stood under it, and after the last one the first that is left. */
    const at = items.findIndex((one) => one.id === item);
    const next = items[at + 1] ?? items.find((one) => one.id !== item);
    onPick(next?.id ?? null, { replace: true });
  };
  const listed = { open, onOpen: pick, doors, onAnswered: answered };
  const orphan = open !== null && !mine.has(open) && !rest.some((item) => item.id === open) ? unsent[0] : undefined;

  return (
    <div className="ny-page" ref={page} data-testid="needs-you">
      {band ? createPortal(<span className="ny-band">{WORDS.needsYou}</span>, band) : null}
      <div className="ny-page__in" ref={list} tabIndex={-1}>
        {api.status === 'error' ? (
          <Notice title="What waits for you could not be loaded" actions={[{ label: WORDS.tryAgain, run: refresh }]}>Something may be waiting all the same.</Notice>
        ) : !ready ? <EmptyState>Loading what waits for you</EmptyState> : (
          <>
            <h1 className="ny-title" data-empty={count === 0 || undefined}>{count === 0 ? WORDS.nothingWaits : `${things(count)} for you`}</h1>
            {rootId !== null && !known ? (
              <div className="ny-gone"><Notice tone="note" title="This no longer waits" dismiss={{ label: 'Close', run: () => onPick(null, { replace: true }) }}>It was answered, or it settled by itself.</Notice></div>
            ) : null}
            {orphan ? <NeedsYouList label="What you were writing" items={[itemOf({ rootId: rootId!, title: api.nameOf(rootId!)?.title ?? null, kind: api.nameOf(rootId!)?.kind ?? null, chip: null as never, requests: [], latest: orphan, primary: orphan, seen: true, mine: true, rolledUp: 0 }, byId)]} unsent={unsent} {...listed} /> : null}
            <NeedsYouList label={WORDS.needsYou} items={items} unsent={unsent} {...listed} />
            <Rest title={(n) => `${n} ${n === 1 ? 'waits' : 'wait'} for others, or for anyone here`} items={others} listed={listed} />
            <Rest title={(n) => `${n} only ${n === 1 ? 'tells' : 'tell'} you something`} items={telling} listed={listed} />
          </>
        )}
      </div>
    </div>
  );
}

/** What is not this person's to answer, one press away. Open by itself when the address leads to one of them. */
function Rest({ title, items, listed }: { title(n: number): string; items: Parameters<typeof NeedsYouList>[0]['items']; listed: Pick<Parameters<typeof NeedsYouList>[0], 'open' | 'onOpen' | 'doors' | 'onAnswered'> }) {
  const [shown, setShown] = useState(false);
  if (items.length === 0) return null;
  const open = shown || items.some((item) => item.id === listed.open);
  const name = title(items.length);
  return (
    <div className="ny-rest">
      <button type="button" className="ny-rest__name" aria-expanded={open} onClick={() => setShown(!open)}>{name}</button>
      {open ? <NeedsYouList label={name} items={items} {...listed} /> : null}
    </div>
  );
}
