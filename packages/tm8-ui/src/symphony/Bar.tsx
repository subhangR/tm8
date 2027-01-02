/**
 * THE ONE BAR: every Space, in the order the person gives them, and under each one line of icons: its teammates, tasks,
 * sessions, docs and the rest. The one that is pressed fills the list below, as a tree. The plus of a Space makes any of
 * them, the plus of a row makes one inside it. The arrow beside a Space opens the whole app.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { EntityId, EntityKind, SpaceId } from '@tm8/contract';
import { isOver } from '../agents-board/agents';
import { createdIdOf, newEntityInput } from '../authoring';
import { markFreshDoc, noteFreshDocEmpty } from '../doc-edit';
import { getKind } from '../domain';
import { titleNormalizerFor } from '../domain/title-grammar';
import { useRooms, VoicePlace } from '../voice';
import { BrandMark } from '../kit/BrandMark';
import { AsOf } from '../kit/AsOf';
import type { HostedColumnBundle } from '../views/hostedEntityColumn';
import type { SymphonyPlace } from '../routes/types';
import { GROUPS, type SymphonyTask, type Group } from './symphony-model';
import { apart, resting } from './apart';
import { inOrder, moved, useBarLook } from './bar-look';
import type { useBarMemory } from './bar-memory';
import type { Clear, Clearable, How } from './clear';
import { KindLine, KindList, MakeMenu, type Make } from './Kinds';
import { Rooms } from './Rooms';
import { TalkButton } from './TalkButton';
import { readOutputs, useOutputs } from './outputs';
import { Icon, IconButton, Outputs } from './parts';
import { useReorder } from './reorder';
import { RobotOf } from './Robot';
import { useTasksElsewhere, type SpaceTasks } from './space-tasks';
import type { Place } from './tabs';
import { readAhead } from './TaskView';
import { wish } from './wish';

/** How many trees of a group stand there before "more". What waits for a person is never cut. */
const SHOWN: Readonly<Record<Group, number>> = { needs: 100, working: 100, look: 6, resting: 5, done: 0 };

export interface BarProps {
  data: HostedColumnBundle['data'];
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
  /** Done, later and archive, for one or for many. */
  clear: Clear;
}

export function Bar(props: BarProps) {
  const { data, here, memory, page, id, onGo, onOpenSpace } = props;
  const now = data.spaceId as SpaceId;
  /* Where something new is being named: inside another one, or at the top of a Space. */
  const [naming, setNaming] = useState<Naming['naming']>(null);
  const [making, setMaking] = useState<SpaceId | null>(null);
  const look = useBarLook(data.nodeKey);
  const voice = useRooms(now) !== null;
  const spaces = useMemo(() => inOrder(data.spaces, look.order), [data.spaces, look.order]);
  const box = useRef<HTMLDivElement>(null);
  const { setOrder } = look;
  const put = useCallback((space: string, to: number) => setOrder(moved(spaces.map((one) => one.id), space, to)), [spaces, setOrder]);
  const { dragged, grab } = useReorder(box, put);
  const others = spaces.filter((one) => one.id !== dragged?.id);
  const before = dragged ? others[dragged.at]?.id ?? 'end' : null;
  const byKey = (event: KeyboardEvent, space: string, n: number, grip: boolean) => {
    const by = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    if (by === 0 || !(grip || event.altKey)) return;
    event.preventDefault();
    if (n + by >= 0 && n + by < spaces.length) put(space, n + by);
  };
  const [picking, setPicking] = useState<Picking | null>(null);
  const ofSession = useMemo(() => new Map([...here.tasks.values()].flatMap((task) => (task.session ? [[task.session.id as string, task.id] as const] : []))), [here.tasks]);
  const closeMenu = useCallback(() => setMaking(null), []);
  const make = (spaceId: SpaceId, { kind, how }: Make) => {
    setMaking(null);
    if (how === 'name') { if (kind !== 'voice_channel') look.setKind(spaceId, kind); return setNaming({ spaceId, under: null, kind }); }
    wish.setState({ now: { spaceId, what: how } });
    onGo(spaceId, how === 'teammate' ? 'teammates' : 'new');
  };
  const rest = { ...props, naming, onName: setNaming, picking, onPick: setPicking };
  return (
    <nav className="dk-bar" aria-label="Spaces and what is in them" data-testid="symphony-bar">
      {props.phone ? null : <div className="dk-bar__head"><button type="button" className="dk-bar__mark" aria-label="TM8 Symphony" onClick={() => onGo(now, 'tasks')}><BrandMark /><span>Symphony</span></button><IconButton art="bar" label="Hide the bar (⌘\\)" onPress={props.onHide} tag="symphony-hide-bar" /></div>}
      <button type="button" className="dk-bar__do" aria-current={page === 'new' && !id ? 'page' : undefined} onClick={() => onGo(now, 'new')} data-testid="symphony-new"><Icon art="plus" />New task</button>
      <button type="button" className="dk-bar__do" aria-current={page === 'teammates' ? 'page' : undefined} onClick={() => onGo(now, 'teammates')} data-testid="symphony-mates"><Icon art="people" />Teammates</button>
      <button type="button" className="dk-bar__do" aria-current={page === 'town' ? 'page' : undefined} onClick={() => onGo(now, 'town')} data-testid="symphony-town-open"><Icon art="town" />Town</button>
      <div className="dk-bar__spaces" ref={box} data-dragging={dragged ? '' : undefined}>
        {spaces.map((space, n) => {
          const current = space.id === now;
          const open = memory.isOpen(space.id) ?? current;
          const tree = here.tree.roots;
          const kind = look.kindOf(space.id);
          const nameIn = naming?.spaceId === space.id ? naming : null;
          return (
            <section key={space.id} aria-label={space.name} data-testid="symphony-space" data-space={space.id} data-dragged={dragged?.id === space.id || undefined} data-before={before === space.id || undefined}>
              <div className="dk-space" data-here={current || undefined} data-head={space.id}>
                <button type="button" className="dk-space__name" aria-expanded={open} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onPointerDown={(event) => grab(event, space.id, false)} onKeyDown={(event) => byKey(event, space.id, n, false)} onClick={() => memory.set(space.id, !open)}>
                  <span className="dk-turn" data-open={open || undefined}><Icon art="turn" size={12} /></span><span>{space.name}</span>
                  {current && here.asOf === null && tree.needs.length > 0 ? <span className="dk-count" data-waits="" title="Waits for you">{tree.needs.length}</span> : null}
                </button>
                {spaces.length > 1 ? <button type="button" className="dk-icon dk-grip" aria-label={`Move ${space.name}: drag it, or press the up and down arrows`} title="Drag to move" onPointerDown={(event) => grab(event, space.id, true)} onKeyDown={(event) => byKey(event, space.id, n, true)} data-testid="symphony-move-space"><Icon art="grip" /></button> : null}
                <IconButton art="plus" label={`New in ${space.name}`} onPress={() => { memory.set(space.id, true); setNaming(null); setMaking(making === space.id ? null : space.id); }} tag="symphony-add-top" />
                <IconButton art="open" label={`Open ${space.name} in full`} onPress={() => onOpenSpace(space.id)} tag="symphony-open-space" />
                {voice ? <TalkButton data={data} spaceId={space.id} spaceName={space.name} /> : null}
              </div>
              {making === space.id ? <MakeMenu spaceName={space.name} voice={current && voice} onPick={(one) => make(space.id, one)} onClose={closeMenu} /> : null}
              {open && current ? <Rooms data={data} spaceId={space.id} onPeek={props.onPeek} /> : null}
              {open ? <KindLine kind={kind} spaceName={space.name} onKind={(one) => { setNaming(null); look.setKind(space.id, one); }} /> : null}
              {open && nameIn && nameIn.under === null ? <NameNew {...rest} spaceId={space.id} under={null} depth={0} kind={nameIn.kind} /> : null}
              {!open ? null : kind !== 'task' ? (
                <KindList key={kind} {...props} spaceId={space.id} kind={kind as EntityKind} taskOf={current ? (one) => ofSession.get(one) ?? null : undefined} naming={nameIn?.under ?? null} onUnder={(under) => setNaming(nameIn?.under === under ? null : { spaceId: space.id, under, kind: kind as Named })}
                  field={(depth) => (nameIn ? <NameNew {...rest} spaceId={space.id} under={nameIn.under} depth={depth} kind={nameIn.kind} /> : null)} />
              ) : current ? <SpaceTree {...rest} spaceId={space.id} all={here} /> : <Elsewhere {...rest} spaceId={space.id} />}
            </section>
          );
        })}
        {before === 'end' ? <div className="dk-drop" /> : null}
      </div>
      {picking ? <PickBar picking={picking} clear={props.clear} onPick={setPicking} /> : null}
      {props.phone ? null : <VoicePlace shown={page === 'items' ? id : undefined} onOpen={(room) => onGo(room.spaceId, 'items', room.id)} />}
    </nav>
  );
}

type Named = Extract<Make, { how: 'name' }>['kind'];
interface Naming { naming: { spaceId: SpaceId; under: EntityId | null; kind: Named } | null; onName(where: Naming['naming']): void; picking: Picking | null; onPick(now: Picking | null): void }

/** Several are chosen to be cleared out together. All of them are of one Space. */
interface Picking { spaceId: SpaceId; picked: ReadonlyMap<string, Clearable>; idle: readonly Clearable[]; how: How }

function PickBar({ picking, clear, onPick }: { picking: Picking; clear: Clear; onPick(now: Picking | null): void }) {
  const { picked, idle, how } = picking;
  const all = [...picked.values()];
  const over = (act: () => unknown) => () => { onPick(null); void act(); };
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); onPick(null); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onPick]);
  return (
    <div className="dk-pickbar" role="group" aria-label="Clear out tasks" data-testid="symphony-pickbar">
      <p><strong>{picked.size === 0 ? 'Choose tasks' : `${picked.size} chosen`}</strong>{idle.some((one) => !picked.has(one.id)) ? <button type="button" className="dk-link" onClick={() => onPick({ ...picking, picked: new Map([...picked, ...idle.map((one) => [one.id, one] as const)]) })}>{`All ${idle.length} not running`}</button> : null}<span className="dk-gap" /><IconButton art="close" label="Stop choosing" onPress={() => onPick(null)} /></p>
      <p><button type="button" className="dk-btn" disabled={all.length === 0} onClick={over(() => clear.done(all, how))}>Done</button><button type="button" className="dk-btn" disabled={all.length === 0} onClick={over(() => clear.later(all))}>Later</button><button type="button" className="dk-btn" disabled={all.length === 0} onClick={over(() => clear.archive(all, how))}>Archive</button></p>
    </div>
  );
}

/** Its title, in the place where it will stand. Enter makes it. The launch of a task opens then, and the others in a tab. */
function NameNew({ data, spaceId, under, depth, kind, onGo, onTab, onName }: Pick<BarProps, 'data' | 'onGo' | 'onTab'> & Pick<Naming, 'onName'> & { spaceId: SpaceId; under: EntityId | null; depth: number; kind: Named }) {
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  /* The name of a room is a short word, as that of a channel is. */
  const spelled = titleNormalizerFor(getKind(kind));
  useEffect(() => { field.current?.focus(); field.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  const make = async (event: FormEvent) => {
    event.preventDefault();
    const called = title.trim();
    if (!called || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const made = await data.seam.commands.createEntity(newEntityInput(spaceId, kind, called, under));
      if (spaceId === data.spaceId) data.reconcileCommand(made);
      const id = createdIdOf(made);
      onName(null);
      /* A room stands in the list at once. To go in is a press of its own. */
      if (!id || kind === 'voice_channel') return;
      if (kind === 'task') return onGo(spaceId, 'launch', id);
      /* It opens in the editor, as New doc does. It has a name, so it is not one that goes when it is left empty. */
      if (kind === 'doc') { markFreshDoc(id); noteFreshDocEmpty(id, false); }
      onTab({ spaceId, page: 'items', id }, called, kind);
    } catch (error) {
      setProblem(String((error as { message?: string } | null)?.message ?? error));
      setBusy(false);
    }
  };
  const what = `Title of the ${under ? 'sub-' : ''}${kind === 'task' ? 'task' : getKind(kind).label.toLowerCase()}`;
  return (
    <form className="dk-name" style={{ paddingInlineStart: `calc(${Math.min(depth, 8)} * var(--dk-step) + 22px)` }} onSubmit={(event) => void make(event)} data-testid="symphony-name">
      <input ref={field} value={title} readOnly={busy} maxLength={240} enterKeyHint="go" aria-label={what} placeholder={what}
        onChange={(event) => setTitle(spelled(event.target.value))}
        onBlur={() => { if (!title.trim() && !busy) onName(null); }}
        onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onName(null); } }} />
      {problem ? <p className="dk-told" role="alert">{problem}</p> : null}
    </form>
  );
}

const Elsewhere = (props: BarProps & Naming & { spaceId: SpaceId }) => <SpaceTree {...props} all={useTasksElsewhere(props.data.seam, props.spaceId, props.data.nodeKey, props.data.kept)} />;

function SpaceTree({ all, ...props }: BarProps & Naming & { spaceId: SpaceId; all: SpaceTasks }) {
  const { tree, tasks, later, ready, failed, load } = all;
  const { spaceId, picking, onPick } = props;
  const chosen = picking?.spaceId === spaceId;
  const open = GROUPS.some((group) => group !== 'done' && tree.roots[group].length > 0);
  if (!ready) return <p className="dk-bar__note" role="status">{failed ? <>Could not be read. <button type="button" className="dk-link" onClick={() => void load()}>Try again</button></> : 'Reading the tasks.'}</p>;
  return (
    <>
      <AsOf at={all.asOf} failed={failed} onAgain={() => void load()} note="dk-bar__note" />
      {tasks.size === 0 ? <p className="dk-bar__note">No tasks yet.</p> : GROUPS.map((group) => <Trees key={`${group}${chosen && group !== 'done' ? ':all' : ''}`} group={group} all={all} roots={tree.roots[group]} {...props} />)}
      {later.length > 0 ? <Trees group="resting" aside all={all} roots={later} {...props} /> : null}
      {open && !chosen && all.asOf === null ? <button type="button" className="dk-more" onClick={() => onPick({ spaceId, picked: new Map(), idle: tree.roots.resting.map((task) => ({ ...task, group: 'resting' as const })), how: { after: load, busyOn: all.busyOn } })} data-testid="symphony-clear-out">Clear out several</button> : null}
    </>
  );
}

type RowsProps = BarProps & Naming & { spaceId: SpaceId; all: SpaceTasks };

const MORE: Readonly<Record<Group, string>> = { needs: 'more', working: 'more', look: 'more to look at', resting: 'more not running', done: 'done' };

/** `aside`: what was put off. It stands folded, at the end. */
function Trees({ group, roots, aside = false, ...props }: RowsProps & { group: Group; roots: readonly SymphonyTask[]; aside?: boolean }) {
  const [limit, setLimit] = useState(aside ? 0 : props.picking?.spaceId === props.spaceId && group !== 'done' ? Infinity : SHOWN[group]);
  /* The task on the screen is always in the bar, whatever is cut. */
  const shown = roots.filter((task, n) => n < limit || holds(task, props));
  if (roots.length === 0) return null;
  return (
    <>
      {shown.length > 0 ? <ul data-group={group}>{shown.map((task) => <Row key={task.id} task={task} depth={0} stands={group} aside={aside} {...props} />)}</ul> : null}
      {roots.length > shown.length ? <button type="button" className="dk-more" onClick={() => setLimit(limit + 25)}>{roots.length - shown.length} {aside ? 'for later' : MORE[group]}</button> : null}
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

/** `stands`: where its tree stands in the list, for one at the top. */
function Row({ task, depth, stands, aside = false, ...props }: RowsProps & { task: SymphonyTask; depth: number; stands?: Group; aside?: boolean }) {
  const { all, memory, page, id, spaceId, naming, onName, onGo, onTab, clear, picking, onPick } = props;
  const one: Clearable = { id: task.id, title: task.title, session: task.session, group: stands ?? task.group };
  const how: How = { after: all.load, busyOn: all.busyOn };
  const finished = task.group === 'done';
  const choosing = picking?.spaceId === spaceId && !finished ? picking : null;
  const picked = choosing?.picked.has(task.id) ?? false;
  const turn = () => { if (!choosing) return; const next = new Map(choosing.picked); if (picked) next.delete(task.id); else next.set(task.id, one); onPick({ ...choosing, picked: next }); };
  const kids = all.tree.kids.get(task.id) ?? [];
  const current = id === task.id && (page === 'tasks' || page === 'launch');
  const open = memory.isOpen(task.id) ?? (current || lively(task, props));
  const named = naming?.under === task.id;
  const live = !task.was && task.session && !isOver(task.session) ? task.session : null;
  /* Nothing is settled on what may have changed since. */
  const wait = clear.busy || task.was === true;
  const opens = kids.length > 0 || task.made > 0 || task.session !== null;
  const { more } = all;
  /* What is remembered as open came without its sub-tasks. */
  useEffect(() => { if (open) void more(task.id).catch(() => undefined); }, [open, more, task.id]);
  return (
    <li data-testid="symphony-row" data-task={task.id}>
      <div className="dk-row" data-current={current || undefined} style={{ paddingInlineStart: `calc(${Math.min(depth, 8)} * var(--dk-step))` }}>
        <button type="button" className="dk-turn" data-open={open || undefined} aria-expanded={open} aria-label={`${open ? 'Close' : 'Open'} what is in ${task.title}`} hidden={!opens} onClick={() => memory.set(task.id, !open)}><Icon art="turn" size={12} /></button>
        {choosing ? <button type="button" className="dk-check" role="checkbox" aria-checked={picked} aria-label={`Choose ${task.title}`} onClick={turn}>{picked ? <Icon art="done" size={12} /> : null}</button>
          : <button type="button" className="dk-check dk-check--mark" disabled={wait} aria-label={finished ? `Open ${task.title} again` : `Mark ${task.title} done`} title={finished ? 'Open again' : 'Mark done'} onClick={() => void (finished ? clear.back(one, how) : clear.done([one], how))} data-testid="symphony-row-done"><Mark task={task} /><Icon art={finished ? 'undo' : 'done'} size={13} /></button>}
        <button type="button" className="dk-row__main" aria-current={current ? 'page' : undefined} title={`${task.title}: ${task.word}`} {...resting(() => readAhead(props.data, spaceId, task))} {...apart(choosing ? turn : () => onGo(spaceId, 'tasks', task.id), choosing ? turn : () => onTab({ spaceId, page: 'tasks', id: task.id }, task.title, 'task'))}>
          <span className="dk-row__title">{task.title}</span><span className="dk-sr">{task.word}</span>{live ? <RobotOf session={live} size={20} /> : null}
        </button>
        {choosing ? null : <>
          {aside ? <IconButton art="undo" label={`Bring ${task.title} back to the list`} onPress={() => void clear.back(one)} tag="symphony-row-back" /> : depth === 0 && !finished ? <IconButton art="time" label={`Put ${task.title} off for later`} off={wait} onPress={() => clear.later([one])} tag="symphony-row-later" /> : null}
          <IconButton art="archive" label={`Archive ${task.title}`} off={wait} onPress={() => void clear.archive([one], how)} tag="symphony-row-archive" />
        </>}
        <IconButton art="plus" label={`Add a sub-task to ${task.title}`} onPress={() => onName(named ? null : { spaceId, under: task.id, kind: 'task' })} tag="symphony-add" />
      </div>
      {named ? <NameNew {...props} under={task.id} depth={depth + 1} kind="task" /> : null}
      {open && opens ? <MadeOn task={task} depth={depth} {...props} /> : null}
      {open && kids.length > 0 ? <ul>{kids.map((kid) => <Row key={kid.id} task={kid} depth={depth + 1} {...props} />)}</ul> : null}
    </li>
  );
}

/** Each state has a shape of its own, so none is told by its colour alone. */
function Mark({ task }: { task: SymphonyTask }): ReactNode {
  const { group, session } = task;
  const busy = !task.was && group === 'working' && session !== null && !isOver(session) && session.status !== 'idle';
  return (
    <svg className="dk-mark" data-group={group} data-was={task.was} data-busy={busy || undefined} aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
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
  const all = useOutputs(seam, read, [task.id, sessionId].filter(Boolean).join(' '), spaceId, data.kept);
  if (!all || all.length === 0) return null;
  return <div style={{ marginInlineStart: `calc(${Math.min(depth, 8)} * var(--dk-step) + 24px)` }}><Outputs small all={all} data={data} current={id} onOpen={(e, inTab) => (inTab ? onTab({ spaceId, page: 'items', id: e.id }, e.title, e.kind) : onPeek(e.id, e.kind, spaceId))} /></div>;
}
