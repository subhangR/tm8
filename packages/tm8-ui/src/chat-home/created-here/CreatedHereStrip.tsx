/**
 * MADE HERE: what this chat made, above its box. One line; one press opens the list.
 *
 * The line says it in words, "1 agent, 9 containers, 3 bridges and 32 more", with
 * how many of them work or need a person. It used to be a frame of up to 27 icon
 * buttons that ran off the screen.
 *
 * What it shows is a SERVER fact, not a guess from the conversation: the entries
 * made in this chat (`filters.createdIn`, migration 327), what the agents it started
 * made, and what somebody kept with the chat (one `attached_to` edge, entry → chat).
 * On a server older than 327 the reader falls back to the agents the chat started,
 * and what the conversation shows as made is added here, so the list is never
 * emptier than what a reader saw happen (`use-made-here.ts`).
 *
 * The list stands between the conversation and the box, capped in height, so the box
 * never moves. It is grouped by type, the agents first. A row opens its entry beside
 * the chat; "More" on an agent shows its last words, takes a message for it and
 * stops it. Open or closed, and the type looked at, are kept per chat.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactElement } from 'react';
import type { EntityId, EntitySummary } from '@tm8/contract';
import { KindIcon, getKind } from '../../domain';
import { AGENT_TYPE, typeWords } from '../../domain/words';
import { age, Button, StateMark } from '../../kit';
import { useMobileSurface } from '../../mobile';
import { useAgentWord } from '../agent-word';
import { ComposerIcon } from '../composer/ComposerIcons';
import { ComposerSelect } from '../ComposerSelect';
import { EntryPicker } from '../EntryPicker';
import { Details } from '../ChatNotice';
import { MADE_WORDS } from '../words';
import type { ChatTurn } from '../types';
import {
  kindsOf,
  madeStatusOf,
  madeWords,
  passesFilter,
  readMemory,
  sessionByline,
  summaryOf,
  writeMemory,
  type LivenessOf,
  type MadeFilter,
  type MadeMemory,
  type MadeStatus,
} from './created-here-model';
import type { ChatTag, CreatedHereReader } from './reader';
import { EXPAND_ALL_CAP, useMadeHere } from './use-made-here';
import './created-here.css';

/** Children read ahead for the drawn rows, so an arrow is drawn only where something is under it. */
const PREFETCH_CAP = 60;
/** Search, type and state appear past this many entries. */
const TOOLS_AT = 4;
/** Of a type nobody chose, this many; the rest is one press away. */
const GROUP_HEAD = 5;
/** Every type, in the choice of one. No type is stored under this name. */
const ALL = 'all';
const STATES: readonly { id: MadeFilter; label: string }[] = [
  { id: 'all', label: MADE_WORDS.anyState },
  { id: 'running', label: MADE_WORDS.underWay },
  { id: 'done', label: MADE_WORDS.finished },
];

export interface CreatedHereStripProps {
  chatId: EntityId;
  spaceId: string;
  reader?: CreatedHereReader | undefined;
  /** The chat's turns: what they made is added on servers that record nothing. */
  turns?: readonly ChatTurn[] | undefined;
  livenessOf?: LivenessOf | undefined;
  /** Rows open here (the panel beside the chat). Absent ⇒ rows are text. */
  onOpenEntity?: ((id: EntityId) => void) | undefined;
  modelLabel?: ((model: string) => string) | undefined;
  /** Opens the list on "keep something with this chat" from outside: every change of this number is one press. */
  request?: number;
  storage?: Storage | null | undefined;
  now?: (() => number) | undefined;
}

function defaultStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function CreatedHereStrip({
  chatId, spaceId, reader, turns, livenessOf, onOpenEntity, modelLabel = (model) => model, request = 0, storage, now = Date.now,
}: CreatedHereStripProps) {
  const { oneSurface: phone } = useMobileSurface();
  const store = storage === undefined ? defaultStorage() : storage;
  const [memory, setMemory] = useState<MadeMemory>(() => readMemory(chatId, store));
  const remember = useCallback((next: MadeMemory) => {
    setMemory(next);
    writeMemory(chatId, next, store);
  }, [chatId, store]);
  const made = useMadeHere({ reader, spaceId, chatId, turns });
  const { roots, childrenOf, loadChildren, asked } = made;
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<MadeFilter>('all');
  /** The agent whose last words, message and stop are open. */
  const [more, setMore] = useState<string | null>(null);
  const [keeping, setKeeping] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const seen = useRef(request);
  useEffect(() => {
    if (seen.current === request) return;
    seen.current = request;
    setKeeping(true);
    setMemory((current) => ({ ...current, expanded: true }));
  }, [request]);

  const wordOf = useAgentWord();
  const statusOf = useCallback((summary: EntitySummary): MadeStatus => madeStatusOf(summary, livenessOf, wordOf), [livenessOf, wordOf]);
  /* Of the agents only: "working" and "needs you" are what an agent does. */
  const live = useMemo(() => summaryOf(roots.filter((root) => root.kind === AGENT_TYPE).map(statusOf)), [roots, statusOf]);
  const kinds = useMemo(() => kindsOf(roots), [roots]);
  /** The type somebody chose to look at; null is all of them. */
  const kind = memory.kind && kinds.some((entry) => entry.kind === memory.kind) ? memory.kind : null;

  const needle = search.trim().toLowerCase();
  const matches = useCallback((summary: EntitySummary): boolean => {
    if (!needle || summary.title.toLowerCase().includes(needle)) return true;
    const kids = childrenOf(summary.id);
    return Array.isArray(kids) && (kids as readonly EntitySummary[]).some(matches);
  }, [needle, childrenOf]);
  const searching = needle !== '' || filter !== 'all';
  const groups = useMemo(() => kinds.filter((entry) => kind === null || entry.kind === kind).flatMap((entry) => {
    const found = roots.filter((root) => root.kind === entry.kind && passesFilter(statusOf(root), filter) && matches(root));
    return found.length ? [{ kind: entry.kind, found, shown: kind !== null || searching ? found : found.slice(0, GROUP_HEAD) }] : [];
  }), [kinds, kind, roots, statusOf, filter, matches, searching]);

  useEffect(() => {
    if (!memory.expanded || !reader) return;
    const drawn: string[] = [];
    const walk = (items: readonly EntitySummary[]) => {
      for (const item of items) {
        drawn.push(item.id);
        const kids = childrenOf(item.id);
        if (open.has(item.id) && Array.isArray(kids)) walk(kids as readonly EntitySummary[]);
      }
    };
    for (const group of groups) walk(group.shown);
    for (const id of drawn.filter((entry) => !asked(entry)).slice(0, PREFETCH_CAP)) void loadChildren(id);
  }, [memory.expanded, reader, groups, open, asked, childrenOf, loadChildren]);

  const toggleNode = useCallback(async (id: string, all: boolean) => {
    if (!all) {
      setOpen((current) => {
        const next = new Set(current);
        if (!next.delete(id)) next.add(id);
        return next;
      });
      void loadChildren(id);
      return;
    }
    /* With Alt: everything under it, level by level, bounded. */
    const opened = new Set<string>([id]);
    let frontier = [id];
    while (frontier.length > 0 && opened.size < EXPAND_ALL_CAP) {
      const levels = await Promise.all(frontier.map((node) => loadChildren(node)));
      frontier = levels.flat().map((child) => child.id).filter((child) => !opened.has(child));
      for (const child of frontier) opened.add(child);
    }
    setOpen((current) => new Set([...current, ...opened]));
  }, [loadChildren]);

  const canKeep = Boolean(reader?.tag && reader.search);
  const keep = async (entry: EntitySummary) => {
    try {
      await made.keep(entry);
      setKeeping(false);
      setRefused(null);
      remember({ kind: null, expanded: true });
    } catch (error) {
      setRefused(error instanceof Error ? error.message : String(error));
    }
  };

  if (!reader || (roots.length === 0 && !keeping)) return null;
  const { expanded } = memory;
  const nowMs = now();

  const renderRows = (items: readonly EntitySummary[], depth: number): ReactElement[] => items.map((item) => {
    const status = statusOf(item);
    const kids = childrenOf(item.id);
    const list = Array.isArray(kids) ? (kids as readonly EntitySummary[]) : null;
    const hasKids = list ? list.length > 0 : kids === undefined || kids === 'loading';
    const isOpen = open.has(item.id) && hasKids;
    const type = typeWords(getKind(item.kind)).one;
    const title = item.title || type;
    const maker = depth === 0 ? made.madeBy(item.id) : undefined;
    const tag = depth === 0 && reader.untag ? made.tagOf(item.id) : undefined;
    const detail = sessionByline(item, modelLabel) ?? (tag ? MADE_WORDS.kept : maker ? MADE_WORDS.from(maker) : null);
    const isAgent = item.kind === AGENT_TYPE;
    const onRowKey = (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.target !== event.currentTarget) return;
      if (event.key === 'ArrowRight' && hasKids && !isOpen) void toggleNode(item.id, event.altKey);
      else if (event.key === 'ArrowLeft' && isOpen) void toggleNode(item.id, false);
      else if (event.key === 'Enter' && onOpenEntity) onOpenEntity(item.id);
      else return;
      event.preventDefault();
    };
    return (
      <li key={item.id} role="treeitem" aria-level={depth + 1} aria-expanded={hasKids ? isOpen : undefined} data-testid="created-here-row" data-id={item.id}>
        <div
          className="tch-made__row"
          data-closed={status.closed || undefined}
          style={{ paddingInlineStart: `calc(var(--tch-made-start) + ${String(depth)} * var(--tch-made-indent))` }}
          tabIndex={0}
          onKeyDown={onRowKey}
        >
          {hasKids ? (
            <button
              type="button"
              className="tch-iconbtn"
              aria-label={isOpen ? MADE_WORDS.fold(title) : MADE_WORDS.unfold(title)}
              title={MADE_WORDS.unfoldAll}
              onClick={(event: MouseEvent<HTMLButtonElement>) => void toggleNode(item.id, event.altKey)}
            >
              <ComposerIcon name={isOpen ? 'chevronDown' : 'chevronRight'} size={14} />
            </button>
          ) : <span className="tch-made__notwisty" aria-hidden="true" />}
          <button type="button" className="tch-made__title" disabled={!onOpenEntity} title={title} onClick={() => onOpenEntity?.(item.id)}>
            {depth > 0 ? <KindIcon kind={item.kind} size={14} className="tch-made__kind" /> : null}
            <span>{title}</span>
          </button>
          <span className="tch-made__facts">
            {list && list.length > 0 && !isOpen ? <span className="tch-made__under">{MADE_WORDS.under(list.length)}</span> : null}
            {detail ? <span className="tch-made__by" data-testid={tag ? 'created-here-tagged' : undefined}>{detail}</span> : null}
            {status.word ? <StateMark tone={status.tone}>{status.word}</StateMark> : null}
            <time className="tch-made__age" dateTime={item.createdAt}>{age(nowMs - Date.parse(item.createdAt))}</time>
          </span>
          <span className="tch-made__act">
            {isAgent && (reader.peek || reader.message || reader.stop) ? (
              <Button look="quiet" aria-expanded={more === item.id} aria-label={MADE_WORDS.moreFor(title)} onClick={() => setMore(more === item.id ? null : item.id)}>
                {MADE_WORDS.more}
              </Button>
            ) : null}
            {tag ? (
              <Button look="quiet" data-testid="created-here-untag" aria-label={MADE_WORDS.letGoOf(title)} title={MADE_WORDS.letGoMeans} onClick={() => void made.release(tag)}>
                {MADE_WORDS.letGo}
              </Button>
            ) : null}
          </span>
        </div>
        {isAgent && more === item.id ? <AgentMore agent={item} title={title} reader={reader} ended={status.closed} /> : null}
        {isOpen && list ? <ul role="group" className="tch-made__tree">{renderRows(list.filter(matches), depth + 1)}</ul> : null}
      </li>
    );
  });

  const total = roots.length;
  return (
    <section className="tch-made" data-expanded={expanded || undefined} data-testid="created-here" aria-label={MADE_WORDS.title}>
      <button
        type="button"
        className="tch-made__line"
        data-testid="created-here-toggle"
        aria-expanded={expanded}
        onClick={() => { remember({ kind: memory.kind, expanded: !expanded }); setKeeping(false); }}
      >
        <span className="tch-made__words">
          {total === 0 ? MADE_WORDS.nothing : phone ? MADE_WORDS.count(total) : <><b>{MADE_WORDS.title}</b> {madeWords(kinds)}</>}
        </span>
        <span className="tch-made__live" data-testid="created-here-summary">
          {live.waiting > 0 ? <StateMark tone="wait">{MADE_WORDS.waiting(live.waiting)}</StateMark> : null}
          {live.running > 0 ? <StateMark tone="run">{MADE_WORDS.working(live.running)}</StateMark> : null}
        </span>
        <ComposerIcon name={expanded ? 'chevronDown' : 'chevronUp'} size={14} />
      </button>
      {expanded ? (
        <div className="tch-made__body" data-testid="created-here-body">
          {total >= TOOLS_AT ? (
            <div className="tch-made__tools">
              <input
                type="search"
                className="tch-find__field"
                value={search}
                placeholder={MADE_WORDS.find}
                aria-label={MADE_WORDS.find}
                onChange={(event) => setSearch(event.target.value)}
              />
              <ComposerSelect
                label={MADE_WORDS.type}
                testId="created-here-type"
                emptyNote={MADE_WORDS.nothing}
                value={kind ?? ALL}
                options={[{ id: ALL, label: MADE_WORDS.allTypes }, ...kinds.map((entry) => ({ id: entry.kind, label: `${typeWords(getKind(entry.kind)).many} (${String(entry.count)})` }))]}
                onChange={(id) => remember({ expanded: true, kind: id === ALL ? null : id })}
              />
              <ComposerSelect
                label={MADE_WORDS.state}
                testId="created-here-state"
                emptyNote={MADE_WORDS.nothing}
                value={filter}
                options={STATES}
                onChange={(id) => setFilter(id as MadeFilter)}
              />
            </div>
          ) : null}
          {groups.map((group) => {
            const words = typeWords(getKind(group.kind));
            return (
              <section key={group.kind} className="tch-made__group" data-testid="created-here-kind" data-kind={group.kind} aria-label={words.many}>
                <h3 className="tch-made__heading">
                  <KindIcon kind={group.kind} size={14} />
                  {words.many}{' '}
                  <span>{group.found.length}</span>
                </h3>
                <ul className="tch-made__tree" role="tree" aria-label={words.many}>{renderRows(group.shown, 0)}</ul>
                {group.shown.length < group.found.length ? (
                  <button type="button" className="tch-textbtn tch-made__all" onClick={() => remember({ expanded: true, kind: group.kind })}>
                    {MADE_WORDS.showAll(group.found.length)}
                  </button>
                ) : null}
              </section>
            );
          })}
          {total > 0 && groups.length === 0 ? <p className="tch-menu__note" role="status">{MADE_WORDS.nothingMatches}</p> : null}
          {canKeep ? (keeping ? (
            <div className="tch-made__keep">
              <EntryPicker
                testId="created-here-attach"
                search={async (text) => (await reader.search!({ spaceId, text })).filter((entry) => entry.id !== chatId)}
                taken={(entry) => roots.some((root) => root.id === entry.id)}
                focus={!phone}
                onPick={(entry) => void keep(entry)}
                onCancel={() => setKeeping(false)}
              />
              {refused ? <div className="tch-menu__note" role="alert">{MADE_WORDS.notKept}<Details>{refused}</Details></div> : null}
            </div>
          ) : (
            <button type="button" className="tch-choice" data-testid="created-here-keep" onClick={() => { setKeeping(true); setRefused(null); }}>
              <ComposerIcon name="plus" className="tch-choice__icon" />
              <span className="tch-choice__text"><span className="tch-choice__name">{MADE_WORDS.keep}</span></span>
            </button>
          )) : null}
        </div>
      ) : null}
    </section>
  );
}

/** One agent, without leaving the chat: what it said last, a message to it, and stopping it. */
function AgentMore({ agent, title, reader, ended }: { agent: EntitySummary; title: string; reader: CreatedHereReader; ended: boolean }) {
  const [lines, setLines] = useState<readonly { source: string; text: string }[] | 'reading' | 'failed'>('reading');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState<'no' | 'yes' | 'failed' | 'sent'>('no');
  const [stopping, setStopping] = useState<'no' | 'yes' | 'failed'>('no');
  const { peek, message, stop } = reader;
  useEffect(() => {
    if (!peek) return undefined;
    let alive = true;
    peek(agent.id).then((rows) => { if (alive) setLines(rows); }, () => { if (alive) setLines('failed'); });
    return () => { alive = false; };
  }, [peek, agent.id]);
  const send = async () => {
    const text = draft.trim();
    if (!message || !text || sending === 'yes') return;
    setSending('yes');
    try {
      await message(agent.id, text);
      setDraft('');
      setSending('sent');
    } catch {
      setSending('failed');
    }
  };
  const halt = async () => {
    setStopping('yes');
    try { await stop?.(agent.id); } catch { setStopping('failed'); }
  };
  return (
    <div className="tch-made__more" data-testid="created-here-peek">
      {peek ? (
        lines === 'reading' ? <p className="tch-made__quiet" role="status">{MADE_WORDS.reading}</p>
        : lines === 'failed' ? <p className="tch-made__quiet" role="alert">{MADE_WORDS.unread}</p>
        : lines.length === 0 ? <p className="tch-made__quiet">{MADE_WORDS.saidNothing}</p>
        : <div className="tch-made__said">{lines.map((line, index) => <p key={index} data-source={line.source}>{line.text}</p>)}</div>
      ) : null}
      {ended ? null : (
        <div className="tch-made__acts">
          {message ? (
            <form onSubmit={(event) => { event.preventDefault(); void send(); }}>
              <input
                className="tch-find__field"
                value={draft}
                placeholder={MADE_WORDS.messageTo(title)}
                aria-label={MADE_WORDS.messageTo(title)}
                readOnly={sending === 'yes'}
                onChange={(event) => { setDraft(event.target.value); setSending('no'); }}
              />
              <Button type="submit" {...(draft.trim() ? {} : { refused: MADE_WORDS.writeFirst })}>{MADE_WORDS.send}</Button>
            </form>
          ) : null}
          {stop ? <Button onClick={() => void halt()} {...(stopping === 'yes' ? { refused: MADE_WORDS.stopping } : {})}>{MADE_WORDS.stop}</Button> : null}
        </div>
      )}
      {sending === 'sent' ? <p className="tch-made__quiet" role="status">{MADE_WORDS.sent}</p>
        : sending === 'failed' ? <p className="tch-made__quiet" role="alert">{MADE_WORDS.notSent}</p> : null}
      {stopping === 'failed' ? <p className="tch-made__quiet" role="alert">{MADE_WORDS.notStopped}</p> : null}
    </div>
  );
}

export type { ChatTag };
