/**
 * UNDER EACH SPACE, ONE LINE OF ICONS: what it holds, by kind. The one that is pressed fills the list below it, as a tree of
 * that kind. And what the plus of a Space offers to make.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { EntityId, EntityKind, EntitySummary, SpaceId } from '@tm8/contract';
import { getKind, sessionTabOf } from '../domain';
import { KindIcon } from '../domain/KindIcon';
import { AsOf } from '../kit/AsOf';
import type { BarProps } from './Bar';
import { apart, resting } from './apart';
import { useKindTree, type KindTree } from './kind-tree';
import { Icon, IconButton } from './parts';
import { lookAt } from './looks';
import { Robot } from './Robot';
import { pageOfKind } from './tabs';

/** In this order. What does not fit is a swipe away. */
export const KINDS: readonly EntityKind[] = ['team_member', 'task', 'work_session', 'doc', 'drawing', 'artifact', 'chat', 'pull_request', 'file', 'form', 'memory'];
const many = (kind: string): string => (kind === 'team_member' ? 'Teammates' : kind === 'work_session' ? 'Sessions' : getKind(kind).labelPlural ?? kind);

export function KindLine({ kind, spaceName, onKind }: { kind: string; spaceName: string; onKind(kind: string): void }) {
  const line = useRef<HTMLDivElement>(null);
  useEffect(() => { 
    /* The one that is shown stands in the middle, with others to press on both sides. */
    const box = line.current;
    const on = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (box && on) box.scrollLeft = on.offsetLeft - box.offsetLeft - (box.clientWidth - on.offsetWidth) / 2;
  }, [kind]);
  return (
    <div ref={line} className="dk-kinds" role="group" aria-label={`What to show of ${spaceName}`}>
      {KINDS.map((one) => (
        <button key={one} type="button" aria-pressed={kind === one} aria-label={many(one)} title={many(one)} onClick={() => onKind(one)} data-testid="symphony-kind" data-kind={one}>
          <KindIcon kind={one} size={15} />{kind === one ? <span>{many(one)}</span> : null}
        </button>
      ))}
    </div>
  );
}

/* --------------------------------------------------- what can be made */

/** `name`: its title is typed in the bar. The others begin on a page, since an agent makes them or more is asked. */
export const MAKES = [
  { kind: 'task', label: 'Task', how: 'name' }, { kind: 'work_session', label: 'Session', how: 'session' }, { kind: 'doc', label: 'Doc', how: 'name' }, { kind: 'drawing', label: 'Drawing', how: 'name' },
  { kind: 'artifact', label: 'Artifact', how: 'artifact' }, { kind: 'team_member', label: 'Teammate', how: 'teammate' }, { kind: 'chat', label: 'Chat', how: 'chat' },
  { kind: 'voice_channel', label: 'Voice room', how: 'name' },
] as const;
export type Make = (typeof MAKES)[number];
/** Kinds that hold others of their kind, and are made by their title alone. */
export const NESTS: ReadonlySet<string> = new Set(['task', 'doc', 'drawing']);

/** `voice`: the server of this Space has voice rooms. */
export function MakeMenu({ spaceName, voice, onPick, onClose }: { spaceName: string; voice: boolean; onPick(make: Make): void; onClose(): void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector('button')?.focus();
    const away = (event: PointerEvent) => { const at = event.target as Element | null; if (!box.current?.contains(at) && !at?.closest?.('[data-testid="symphony-add-top"]')) onClose(); };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [onClose]);
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); return onClose(); }
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!by) return;
    event.preventDefault();
    event.stopPropagation();
    const all = [...box.current!.querySelectorAll('button')];
    all[(all.indexOf(document.activeElement as HTMLButtonElement) + by + all.length) % all.length]?.focus();
  };
  return (
    <div ref={box} className="dk-make" role="menu" aria-label={`New in ${spaceName}`} onKeyDown={onKey} data-testid="symphony-make">
      {MAKES.filter((one) => voice || one.kind !== 'voice_channel').map((one) => <button key={one.kind} type="button" role="menuitem" onClick={() => onPick(one)} data-kind={one.kind}><KindIcon kind={one.kind} size={15} />{one.label}</button>)}
    </div>
  );
}

/* ------------------------------------------------------ the tree of one kind */

const ROWS = 25;
interface ListProps extends Pick<BarProps, 'data' | 'memory' | 'page' | 'id' | 'onGo' | 'onTab' | 'onPeek'> { spaceId: SpaceId; kind: EntityKind; onUnder(id: EntityId): void; naming: EntityId | null; field(depth: number): React.ReactNode; /** The task a session works on, where that is known. */ taskOf?: ((sessionId: string) => EntityId | null) | undefined }

export function KindList(props: ListProps) {
  const { data, spaceId, kind } = props;
  const all = useKindTree(data.seam, spaceId, kind, spaceId === data.spaceId, data.kept);
  const [limit, setLimit] = useState(ROWS);
  const [busy, setBusy] = useState(false);
  const [told, tell] = useState(false);
  if (!all.ready) return <p className="dk-bar__note" role="status">{all.failed ? <>Could not be read. <button type="button" className="dk-link" onClick={() => void all.load()}>Try again</button></> : 'Reading.'}</p>;
  const asOf = <AsOf at={all.asOf} failed={all.failed} onAgain={() => void all.load()} note="dk-bar__note" />;
  if (all.roots.length === 0) return asOf && all.asOf !== null ? asOf : <p className="dk-bar__note">None yet.</p>;
  const roots = kind === 'team_member' ? [...all.roots].sort((a, b) => a.title.localeCompare(b.title)) : all.roots;
  const left = roots.length - limit;
  const more = async () => {
    setLimit(limit + ROWS);
    if (left > ROWS || !all.older) return;
    setBusy(true);
    tell(false);
    try { await all.readOlder(); } catch { tell(true); } finally { setBusy(false); }
  };
  return (
    <>
      {asOf}
      <ul data-testid="symphony-kind-list" data-kind={kind}>{roots.slice(0, limit).map((row) => <KindRow key={row.id} row={row} depth={0} all={all} {...props} />)}</ul>
      {left > 0 || all.older ? <button type="button" className="dk-more" disabled={busy} onClick={() => void more()}>{busy ? 'Reading.' : left > 0 && !all.older ? `${left} more` : 'Show more'}</button> : null}
      {told ? <p className="dk-told dk-bar__note" role="alert">The older ones could not be read.</p> : null}
    </>
  );
}

const SAID: Readonly<Record<string, string>> = { running: 'Running', interrupted: 'Interrupted', completed: 'Completed', stopped: 'Stopped' };

function KindRow({ row, depth, all, ...props }: ListProps & { row: EntitySummary; depth: number; all: KindTree }) {
  const { memory, id, spaceId, kind, naming, onUnder, field, taskOf, onGo, onTab, onPeek } = props;
  const count = all.countOf(row);
  const key = `in:${row.id}`;
  const open = count > 0 && memory.isOpen(key) === true;
  const task = kind === 'work_session' ? taskOf?.(row.id) ?? null : null;
  const current = id === row.id || (task !== null && id === task);
  const [failed, setFailed] = useState(false);
  const { openUp } = all;
  useEffect(() => { if (open) { setFailed(false); openUp(row.id).catch(() => setFailed(true)); } }, [open, openUp, row.id]);
  const said = kind === 'work_session' ? sessionTabOf(row.state) : null;
  /* One that ran last time may be over by now. */
  const state = all.asOf !== null && said === 'running' ? null : said;
  const title = row.title || `Untitled ${getKind(kind).label.toLowerCase()}`;
  const page = pageOfKind(kind);
  /* A session and a chat need the whole panel. The rest opens over what is on the screen, as it does from a task. */
  /* A session is shown on its task, so what belongs to it is there too. */
  const go = () => (task ? (lookAt(task, 'session'), onGo(spaceId, 'tasks', task)) : kind === 'work_session' || kind === 'chat' ? onGo(spaceId, page, row.id) : onPeek(row.id, kind, spaceId));
  const inset = `calc(${Math.min(depth, 8)} * var(--dk-step))`;
  return (
    <li data-testid="symphony-kind-row" data-id={row.id}>
      <div className="dk-row" data-current={current || undefined} style={{ paddingInlineStart: inset }}>
        <button type="button" className="dk-turn" data-open={open || undefined} aria-expanded={open} aria-label={`${open ? 'Close' : 'Open'} what is in ${title}`} hidden={count === 0} onClick={() => memory.set(key, !open)}><Icon art="turn" size={12} /></button>
        <button type="button" className="dk-row__main" aria-current={current ? 'page' : undefined} title={state ? `${title}: ${SAID[state]}` : title} {...resting(() => { if (spaceId === props.data.spaceId) props.data.pull?.(row.id); })} {...apart(go, () => (task ? (lookAt(task, 'session'), onTab({ spaceId, page: 'tasks', id: task }, title, 'task')) : onTab({ spaceId, page, id: row.id }, title, kind)))}>
          {row.state.kind === 'team_member' ? <Robot id={row.id} name={title} size={20} model={row.state.model} /> : <KindIcon kind={kind} size={14} />}
          <span className="dk-row__title">{title}</span>
          {state ? <span className="dk-live" data-state={state}><span className="dk-sr">{SAID[state]}</span></span> : null}
          {count > 0 && !open ? <span className="dk-count">{count}</span> : null}
        </button>
        {NESTS.has(kind) && row.capabilities?.canAddChild !== false ? <IconButton art="plus" label={`Add a ${getKind(kind).label.toLowerCase()} in ${title}`} onPress={() => onUnder(row.id)} tag="symphony-kind-add" /> : null}
      </div>
      {naming === row.id ? field(depth + 1) : null}
      {failed ? <p className="dk-told dk-bar__note" role="alert">What is in it could not be read.</p> : null}
      {open ? <ul>{all.kidsOf(row.id).map((kid) => <KindRow key={kid.id} row={kid} depth={depth + 1} all={all} {...props} />)}</ul> : null}
    </li>
  );
}
