/**
 * THE ONE BAR: every Space, and under each its tasks as a tree, and its chats. A press on a row shows it in the panel. The
 * plus takes the title of a new task in place, and then its launch is set up. The arrow beside a Space opens the whole app.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import type { EntityId, SpaceId } from '@tm8/contract';
import { isOver } from '../agents-board/agents';
import { createdIdOf, newEntityInput } from '../authoring';
import { BrandMark } from '../kit/BrandMark';
import type { GateData } from '../views/useGateData';
import type { SymphonyPlace } from '../routes/types';
import { GROUPS, type SymphonyTask, type Group } from './symphony-model';
import type { useBarMemory } from './bar-memory';
import { readOutputs, useKept } from './outputs';
import { Icon, IconButton, Outputs } from './parts';
import { RobotOf } from './Robot';
import { useTasksElsewhere, type SpaceTasks } from './space-tasks';
import type { Place } from './tabs';

/** How many trees of a group stand there before "more". What waits for a person is never cut. */
const SHOWN: Readonly<Record<Group, number>> = { needs: 100, working: 100, look: 6, resting: 5, done: 0 };

export interface BarProps {
  data: GateData;
  here: SpaceTasks;
  memory: ReturnType<typeof useBarMemory>;
  page: SymphonyPlace;
  id: EntityId | undefined;
  /** The phone's header names the page already. */
  phone: boolean;
  /** Shows something in the panel. Of another Space it enters that one first. */
  onGo(spaceId: SpaceId, page: SymphonyPlace, id?: EntityId): void;
  /** In a tab of its own: with ⌘ or Ctrl held, or the middle button. */
  onTab(place: Place, title: string, kind: string): void;
  /** A doc, an artifact or a pull request opens in a dialog, over what is on the screen. */
  onPeek(id: EntityId, kind: string, spaceId: SpaceId): void;
  /** Gives the panel the whole window. */
  onHide(): void;
  /** The whole app, in that Space. */
  onOpenSpace(spaceId: SpaceId): void;
}

export function Bar(props: BarProps) {
  const { data, here, memory, page, id, onGo, onOpenSpace } = props;
  const now = data.spaceId as SpaceId;
  /* Where a new task is being named: under a task, or at the top of a Space. */
  const [naming, setNaming] = useState<{ spaceId: SpaceId; under: EntityId | null } | null>(null);
  const rest = { ...props, naming, onName: setNaming };
  return (
    <nav className="dk-bar" aria-label="Spaces and tasks" data-testid="symphony-bar">
      {props.phone ? null : <div className="dk-bar__head"><button type="button" className="dk-bar__mark" aria-label="TM8 Symphony" onClick={() => onGo(now, 'tasks')}><BrandMark /><span>Symphony</span></button><IconButton art="bar" label="Hide the bar (⌘\\)" onPress={props.onHide} tag="symphony-hide-bar" /></div>}
      <button type="button" className="dk-bar__do" aria-current={page === 'new' && !id ? 'page' : undefined} onClick={() => onGo(now, 'new')} data-testid="symphony-new"><Icon art="plus" />New task</button>
      <button type="button" className="dk-bar__do" aria-current={page === 'teammates' ? 'page' : undefined} onClick={() => onGo(now, 'teammates')} data-testid="symphony-mates"><Icon art="people" />Teammates</button>
      <button type="button" className="dk-bar__do" aria-current={page === 'town' ? 'page' : undefined} onClick={() => onGo(now, 'town')} data-testid="symphony-town-open"><Icon art="town" />Town</button>
      <div className="dk-bar__spaces">
        {data.spaces.map((space) => {
          const current = space.id === now;
          const open = memory.isOpen(space.id) ?? current;
          const tree = here.tree.roots;
          return (
            <section key={space.id} aria-label={space.name} data-testid="symphony-space" data-space={space.id}>
              <div className="dk-space" data-here={current || undefined}>
                <button type="button" className="dk-space__name" aria-expanded={open} onClick={() => memory.set(space.id, !open)}>
                  <span className="dk-turn" data-open={open || undefined}><Icon art="turn" size={12} /></span><span>{space.name}</span>
                  {current && tree.needs.length > 0 ? <span className="dk-count" data-waits="" title="Waits for you">{tree.needs.length}</span> : null}
                </button>
                <IconButton art="plus" label={`New task in ${space.name}`} onPress={() => { memory.set(space.id, true); setNaming({ spaceId: space.id, under: null }); }} tag="symphony-add-top" />
                <IconButton art="open" label={`Open ${space.name} in full`} onPress={() => onOpenSpace(space.id)} tag="symphony-open-space" />
              </div>
              {open && naming?.spaceId === space.id && naming.under === null ? <NameTask {...rest} spaceId={space.id} under={null} depth={0} /> : null}
              {!open ? null : current ? <SpaceTree {...rest} spaceId={space.id} all={here} /> : <Elsewhere {...rest} spaceId={space.id} />}
            </section>
          );
        })}
      </div>
    </nav>
  );
}

/** A press goes there. With ⌘ or Ctrl held, and with the middle button, it opens in a tab, as a link would. */
const apart = (go: () => void, tab: () => void) => ({
  onClick: (event: MouseEvent) => (event.metaKey || event.ctrlKey ? tab() : go()),
  onAuxClick: (event: MouseEvent) => { if (event.button === 1) tab(); },
  onMouseDown: (event: MouseEvent) => { if (event.button === 1) event.preventDefault(); },
});

interface Naming { naming: { spaceId: SpaceId; under: EntityId | null } | null; onName(where: { spaceId: SpaceId; under: EntityId | null } | null): void }

/** Its title, in the place where it will stand. Enter makes it, and its launch opens. */
function NameTask({ data, spaceId, under, depth, onGo, onName }: Pick<BarProps, 'data' | 'onGo'> & Naming & { spaceId: SpaceId; under: EntityId | null; depth: number }) {
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { field.current?.focus(); field.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  const make = async (event: FormEvent) => {
    event.preventDefault();
    const called = title.trim();
    if (!called || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const made = await data.seam.commands.createEntity(newEntityInput(spaceId, 'task', called, under));
      if (spaceId === data.spaceId) data.reconcileCommand(made);
      const id = createdIdOf(made);
      onName(null);
      if (id) onGo(spaceId, 'launch', id);
    } catch (error) {
      setProblem(String((error as { message?: string } | null)?.message ?? error));
      setBusy(false);
    }
  };
  return (
    <form className="dk-name" style={{ paddingInlineStart: `calc(${Math.min(depth, 8)} * var(--dk-step) + 22px)` }} onSubmit={(event) => void make(event)} data-testid="symphony-name">
      <input ref={field} value={title} readOnly={busy} maxLength={240} enterKeyHint="go" aria-label={under ? 'Title of the sub-task' : 'Title of the task'} placeholder={under ? 'Title of the sub-task' : 'Title of the task'}
        onChange={(event) => setTitle(event.target.value)}
        onBlur={() => { if (!title.trim() && !busy) onName(null); }}
        onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onName(null); } }} />
      {problem ? <p className="dk-told" role="alert">{problem}</p> : null}
    </form>
  );
}

const Elsewhere = (props: BarProps & Naming & { spaceId: SpaceId }) => <SpaceTree {...props} all={useTasksElsewhere(props.data.seam, props.spaceId)} />;

function SpaceTree({ all, ...props }: BarProps & Naming & { spaceId: SpaceId; all: SpaceTasks }) {
  const { tree, tasks, ready, failed, load } = all;
  if (!ready) return <p className="dk-bar__note" role="status">{failed ? <>Could not be read. <button type="button" className="dk-link" onClick={() => void load()}>Try again</button></> : 'Reading the tasks.'}</p>;
  return (
    <>
      {tasks.size === 0 ? <p className="dk-bar__note">No tasks yet.</p> : GROUPS.map((group) => <Trees key={group} group={group} all={all} roots={tree.roots[group]} {...props} />)}
      {SHELVES.map((shelf) => <Shelf key={shelf.id} shelf={shelf} {...props} />)}
    </>
  );
}

type RowsProps = BarProps & Naming & { spaceId: SpaceId; all: SpaceTasks };

const MORE: Readonly<Record<Group, string>> = { needs: 'more', working: 'more', look: 'more to look at', resting: 'more not running', done: 'done' };

function Trees({ group, roots, ...props }: RowsProps & { group: Group; roots: readonly SymphonyTask[] }) {
  const [limit, setLimit] = useState(SHOWN[group]);
  /* The task on the screen is always in the bar, whatever is cut. */
  const shown = roots.filter((task, n) => n < limit || holds(task, props));
  if (roots.length === 0) return null;
  return (
    <>
      {shown.length > 0 ? <ul data-group={group}>{shown.map((task) => <Row key={task.id} task={task} depth={0} {...props} />)}</ul> : null}
      {roots.length > shown.length ? <button type="button" className="dk-more" onClick={() => setLimit(limit + 25)}>{roots.length - shown.length} {MORE[group]}</button> : null}
    </>
  );
}

/** The task that is open stands in this tree. */
function holds(root: SymphonyTask, { id, all }: Pick<RowsProps, 'id' | 'all'>): boolean {
  for (let at = id ? all.tasks.get(id) : undefined, up = 0; at && up < 30; at = at.parentId ? all.tasks.get(at.parentId) : undefined, up += 1) if (at.id === root.id) return true;
  return false;
}

/** Something in it runs or asks, or is on the screen: such a tree is open until the person closes it. */
function lively(task: SymphonyTask, { all, id }: Pick<RowsProps, 'all' | 'id'>, depth = 0): boolean {
  return depth < 30 && (all.tree.kids.get(task.id) ?? []).some((kid) => kid.id === id || kid.group === 'needs' || kid.group === 'working' || lively(kid, { all, id }, depth + 1));
}

function Row({ task, depth, ...props }: RowsProps & { task: SymphonyTask; depth: number }) {
  const { all, memory, page, id, spaceId, naming, onName, onGo, onTab } = props;
  const kids = all.tree.kids.get(task.id) ?? [];
  const current = id === task.id && (page === 'tasks' || page === 'launch');
  const open = memory.isOpen(task.id) ?? (current || lively(task, props));
  const named = naming?.under === task.id;
  const live = task.session && !isOver(task.session) ? task.session : null;
  const opens = kids.length > 0 || task.made > 0 || task.session !== null;
  const { more } = all;
  /* What is remembered as open came without its sub-tasks. */
  useEffect(() => { if (open) void more(task.id).catch(() => undefined); }, [open, more, task.id]);
  return (
    <li data-testid="symphony-row" data-task={task.id}>
      <div className="dk-row" data-current={current || undefined} style={{ paddingInlineStart: `calc(${Math.min(depth, 8)} * var(--dk-step))` }}>
        <button type="button" className="dk-turn" data-open={open || undefined} aria-expanded={open} aria-label={`${open ? 'Close' : 'Open'} what is in ${task.title}`} hidden={!opens} onClick={() => memory.set(task.id, !open)}><Icon art="turn" size={12} /></button>
        <button type="button" className="dk-row__main" aria-current={current ? 'page' : undefined} title={`${task.title}: ${task.word}`} {...apart(() => onGo(spaceId, 'tasks', task.id), () => onTab({ spaceId, page: 'tasks', id: task.id }, task.title, 'task'))}>
          <Mark task={task} /><span className="dk-row__title">{task.title}</span><span className="dk-sr">{task.word}</span>{live ? <RobotOf session={live} size={20} /> : null}
        </button>
        <IconButton art="plus" label={`Add a sub-task to ${task.title}`} onPress={() => onName(named ? null : { spaceId, under: task.id })} tag="symphony-add" />
      </div>
      {named ? <NameTask {...props} under={task.id} depth={depth + 1} /> : null}
      {open && opens ? <MadeOn task={task} depth={depth} {...props} /> : null}
      {open && kids.length > 0 ? <ul>{kids.map((kid) => <Row key={kid.id} task={kid} depth={depth + 1} {...props} />)}</ul> : null}
    </li>
  );
}

/** Each state has a shape of its own, so none is told by its colour alone. */
function Mark({ task }: { task: SymphonyTask }): ReactNode {
  const { group, session } = task;
  const busy = group === 'working' && session !== null && !isOver(session) && session.status !== 'idle';
  return (
    <svg className="dk-mark" data-group={group} data-busy={busy || undefined} aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {group === 'needs' ? <><circle cx="8" cy="8" r="6.6" fill="currentColor" stroke="none" /><path d="M8 4.8v3.8M8 11.1v.01" stroke="var(--dk-bar-bg)" /></>
        : group === 'working' ? <><circle cx="8" cy="8" r="5.6" opacity=".35" /><path d="M8 2.4A5.6 5.6 0 0 1 13.6 8" /></>
        : group === 'look' ? <><circle cx="8" cy="8" r="5.6" /><circle cx="8" cy="8" r="2.2" fill="currentColor" stroke="none" /></>
        : group === 'done' ? <path d="m3.6 8.4 2.9 2.9 5.9-6.4" />
        : <circle cx="8" cy="8" r="5.6" strokeDasharray="2.2 2.6" />}
    </svg>
  );
}

/** What was made on a task, with a look inside. */
function MadeOn({ task, depth, data, spaceId, id, onTab, onPeek }: RowsProps & { task: SymphonyTask; depth: number }) {
  const { seam } = data;
  const sessionId = (task.session?.id ?? null) as EntityId | null;
  const read = useCallback(() => readOutputs(seam, spaceId, task.id, sessionId), [seam, spaceId, task.id, sessionId]);
  const all = useKept(seam, read, [task.id, sessionId].filter(Boolean).join(' '));
  if (!all || all.length === 0) return null;
  return <div style={{ marginInlineStart: `calc(${Math.min(depth, 8)} * var(--dk-step) + 24px)` }}><Outputs small all={all} data={data} current={id} onOpen={(e, inTab) => (inTab ? onTab({ spaceId, page: 'items', id: e.id }, e.title, e.kind) : onPeek(e.id, e.kind, spaceId))} /></div>;
}

/** Below its tasks, what a Space holds beside them: the last ones, read when the shelf is opened. */
const SHELVES = [
  { id: 'chats', label: 'Chats', kind: 'chat', boxes: false }, { id: 'artifacts', label: 'Artifacts', kind: 'artifact', boxes: true },
  { id: 'docs', label: 'Docs', kind: 'doc', boxes: true }, { id: 'pulls', label: 'Pull requests', kind: 'pull_request', boxes: true },
] as const;
type ShelfOf = (typeof SHELVES)[number];

function Shelf({ shelf, ...props }: Omit<RowsProps, 'all'> & { shelf: ShelfOf }) {
  const { spaceId, page, memory } = props;
  const key = `${shelf.id}:${spaceId}`;
  const open = memory.isOpen(key) ?? (shelf.id === 'chats' && page === 'chats');
  return (
    <div className="dk-shelf" data-testid="symphony-shelf" data-shelf={shelf.id}>
      <button type="button" className="dk-space__name dk-shelf__head" aria-expanded={open} onClick={() => memory.set(key, !open)}><span className="dk-turn" data-open={open || undefined}><Icon art="turn" size={12} /></span><span>{shelf.label}</span></button>
      {open ? <OnShelf shelf={shelf} {...props} /> : null}
    </div>
  );
}

const ROWS = 5;
function OnShelf({ shelf, data, spaceId, id, onGo, onTab, onPeek }: Omit<RowsProps, 'all'> & { shelf: ShelfOf }) {
  const { seam } = data;
  const [limit, setLimit] = useState(ROWS);
  const read = useCallback(() => seam.query({ spaceId, kinds: [shelf.kind], sort: 'activityAt_desc', limit: 50 }).then((r) => r.page.items), [seam, spaceId, shelf.kind]);
  const all = useKept(seam, read, '');
  if (!all) return <p className="dk-bar__note" role="status">Reading.</p>;
  if (all.length === 0) return <p className="dk-bar__note">None yet.</p>;
  if (shelf.boxes) return <div className="dk-shelf__boxes"><Outputs small all={all} data={data} current={id} onOpen={(e, inTab) => (inTab ? onTab({ spaceId, page: 'items', id: e.id }, e.title, e.kind) : onPeek(e.id, e.kind, spaceId))} /></div>;
  return (
    <ul>
      {all.slice(0, limit).map((chat) => (
        <li key={chat.id}>
          <div className="dk-row" data-current={id === chat.id || undefined}>
            <span className="dk-turn" aria-hidden="true" />
            <button type="button" className="dk-row__main" aria-current={id === chat.id ? 'page' : undefined} title={chat.title} {...apart(() => onGo(spaceId, 'chats', chat.id), () => onTab({ spaceId, page: 'chats', id: chat.id }, chat.title, 'chat'))}><Icon art="chat" size={14} /><span className="dk-row__title">{chat.title}</span></button>
          </div>
        </li>
      ))}
      {all.length > limit ? <li><button type="button" className="dk-more" onClick={() => setLimit(limit + 25)}>{all.length - limit} more</button></li> : null}
    </ul>
  );
}
