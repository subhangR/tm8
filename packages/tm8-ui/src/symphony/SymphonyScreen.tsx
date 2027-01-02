/**
 * TM8 SYMPHONY: an interface of its own over the whole app, for what a person does many times a day. ONE bar on the left
 * holds every Space with its tasks and chats (`Bar`). ONE panel holds the rest of the window and shows what is chosen
 * there: a task as its timeline, a chat, the teammates, the Space as a town, or the field that starts something new, side by side in tabs. What was made
 * on a task opens in a dialog over it, and in a tab when the person wants it there. The app itself is as it
 * was, and is one press away for every Space.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import type { AttentionRequest, BoardSession, EntityId, SpaceId } from '@tm8/contract';
import { isOver } from '../agents-board/agents';
import { useWork, type WorkReads } from '../agents-board/reads';
import { useAttentionOptional, type NeedsYouDoors } from '../attention';
import { PanelResizer, usePanelWidth } from '../kit/PanelResizer';
import { useMobileSurface } from '../mobile';
import type { NavView } from '../routes';
import type { SymphonyPlace } from '../routes/types';
import { navStore } from '../stores/navStore';
import { HostedEntityColumn, type HostedColumnBundle } from '../views/hostedEntityColumn';
import { Bar } from './Bar';
import { useBarMemory } from './bar-memory';
import { sessionsInOrder, type SymphonyTask } from './symphony-model';
import { LaunchDialog } from './LaunchDialog';
import { Aside } from './Aside';
import { useClear, type Clear } from './clear';
import { EntityDialog } from './EntityDialog';
import { Icon, IconButton, type Opened } from './parts';
import { useSpaceTasks } from './space-tasks';
import { RobotOf } from './Robot';
import { Sheet } from './Sheet';
import { StartBox } from './StartBox';
import { add, close, follow, named, pageOfKind, tabsOf, type Place } from './tabs';
import { TabStrip } from './TabStrip';
import { TaskView } from './TaskView';
import { Teammates } from './Teammates';
import { Town } from './town/Town';
import { RoomPage, useCall } from '../voice';
import './symphony.css';

export interface SymphonyScreenProps {
  page: SymphonyPlace;
  /** The task that is open, the chat, or the task that a new one goes under. */
  id?: EntityId | undefined;
  host: HostedColumnBundle;
  reads: WorkReads;
  doors: NeedsYouDoors;
  /** `replace`: a step to the next one, which Back does not go through one by one. */
  onGo(page: SymphonyPlace, id?: EntityId, how?: { replace: boolean }): void;
  /** Into another Space, or out to the whole app in one. */
  onEnter(spaceId: SpaceId, view: NavView): void;
  onBringBack(sessionId: string): Promise<unknown>;
}

const NONE: readonly BoardSession[] = [];
/** The town shows who is at work. Of last time nobody can say that, so it waits. */
const NO_TASKS: ReadonlyMap<EntityId, SymphonyTask> = new Map();
const BAR = { width: 300, min: 220, max: 520 };

export function SymphonyScreen({ page, id, host, reads, doors, onGo, onEnter, onBringBack }: SymphonyScreenProps) {
  const { data } = host;
  const spaceId = data.spaceId as SpaceId;
  const { oneSurface } = useMobileSurface();
  const board = useWork(reads.board, null, reads.onMoved);
  const sessions = board.data?.sessions ?? NONE;
  const { kept } = data;
  const attention = useAttentionOptional();
  const requests = useMemo(() => {
    const all = new Map<string, AttentionRequest>();
    for (const row of attention?.queue('all', 'all') ?? []) for (const r of row.requests) all.set(r.id, r);
    return [...all.values()];
  }, [attention]);
  const here = useSpaceTasks(data.seam, spaceId, board.data || board.failure ? sessions : null, !attention || attention.status !== 'loading' ? requests : null, data.nodeKey, { here: true, also: page === 'chats' || page === 'items' ? undefined : id, kept });
  const { tasks, tree, load } = here;
  const order = useMemo(() => sessionsInOrder(tree), [tree]);
  const memory = useBarMemory(data.nodeKey);
  const bar = usePanelWidth('symphony.bar', BAR.width, BAR.min);
  /* The bar can go, so a terminal has the whole window. ⌘\ turns it, as it does in the app. On a phone it is the page. */
  const hidden = !oneSurface && memory.isOpen('bar') === false;
  const { set: remember } = memory;
  const turnBar = useCallback(() => remember('bar', hidden), [remember, hidden]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '\\' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      event.preventDefault();
      event.stopPropagation();
      turnBar();
    };
    // Before a terminal, which would type it.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [turnBar]);
  const [mate, setMate] = useState<string | null>(null);
  /* A doc, an artifact, a pull request, a teammate: over what is on the screen, which stays as it is. */
  const [peek, setPeek] = useState<(Opened & { spaceId: SpaceId }) | null>(null);
  const call = useCall();
  const store = tabsOf(data.nodeKey);
  const tabs = useStore(store);
  const shown = id && page !== 'chats' && page !== 'items' ? tasks.get(id) ?? null : null;

  /* A Space that was just entered is read a moment later than its address says so. */
  const [looked, setLooked] = useState(false);
  useEffect(() => { setLooked(false); const timer = setTimeout(() => setLooked(true), 2_500); return () => clearTimeout(timer); }, [id, spaceId]);
  const { readAgain } = board;
  const changed = useCallback(() => { readAgain(); void load(); }, [readAgain, load]);
  const clear = useClear(data, host.viewerMemberId ?? null, changed);
  /* THE THIRD PANEL holds the sub-tasks, where the window has room for it beside a terminal. */
  const main = useRef<HTMLElement>(null);
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const box = main.current;
    if (!box || typeof ResizeObserver === 'undefined') return undefined;
    const size = new ResizeObserver(() => setRoom(box.clientWidth));
    size.observe(box);
    return () => size.disconnect();
  }, []);
  const [beside, setBeside] = useState<{ of: EntityId; id: EntityId } | null>(null);
  const kids = shown ? tree.kids.get(shown.id)?.length ?? 0 : 0;
  const [adding, setAdding] = useState<{ of: EntityId; n: number } | null>(null);
  /* Its start is set up over the task that is open, which stays. */
  const [starting, setStarting] = useState<{ id: EntityId; under: EntityId | null } | null>(null);
  const asideFits = !oneSurface && room >= MIDDLE + 320;
  const asideOpen = asideFits && memory.isOpen('aside') !== false;
  const inAside = asideOpen && beside && beside.of === shown?.id ? tasks.get(beside.id) ?? null : null;
  const addTo = (of: EntityId) => { memory.set('aside', true); setBeside(null); setAdding((was) => ({ of, n: (was?.n ?? 0) + 1 })); };
  const setUp = useCallback((one: EntityId, under: EntityId | null) => { void load(); setStarting({ id: one, under }); }, [load]);
  /* The list came without what is in them. */
  const { more } = here;
  const midId = shown?.id, besideId = inAside?.id;
  useEffect(() => { for (const one of [midId, besideId]) if (one) void more(one).catch(() => undefined); }, [midId, besideId, more]);
  const at = shown ? order.findIndex((t) => t.id === shown.id) : -1;
  const step = useCallback((by: 1 | -1) => {
    if (order.length === 0) return;
    const next = order[(Math.max(at, by === 1 ? -1 : 0) + by + order.length) % order.length]!;
    if (next.id !== id) onGo('tasks', next.id, { replace: true });
  }, [order, at, id, onGo]);
  const onTask = page === 'tasks' && shown !== null;
  useEffect(() => {
    if (!onTask) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.defaultPrevented) return;
      if ((event.target as Element | null)?.closest?.('input, textarea, select, [contenteditable="true"], .xterm, [role="dialog"], [role="separator"]') || document.querySelector('.dk-dialog')) return;
      event.preventDefault();
      step(event.key === 'ArrowLeft' ? -1 : 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onTask, step]);

  /* Every Space has an address, and the app enters the one that is named in it. */
  const goIn = useCallback((space: SpaceId, to: SymphonyPlace, one?: EntityId) => {
    if (space === spaceId) return onGo(to, one);
    memory.set(space, true);
    memory.set(spaceId, memory.isOpen(spaceId) ?? true);
    onEnter(space, { view: 'symphony', page: to, ...(one ? { id: one } : {}) });
  }, [spaceId, onGo, onEnter, memory]);
  const onPeek = useCallback((one: EntityId, kind?: string, space?: SpaceId) => setPeek({ id: one, kind: kind ?? data.detailOf(one)?.kind ?? 'entity', spaceId: space ?? spaceId }), [data, spaceId]);

  /* THE TABS follow the address. On the way into another Space the address is ahead of the page, and then nobody writes. */
  const place = useMemo<Place>(() => ({ spaceId, page, ...(id ? { id } : {}) }), [spaceId, page, id]);
  useEffect(() => {
    if (navStore.getState().spaceId !== spaceId) return;
    const next = follow(store.getState(), place);
    if (next) store.setState(next);
  }, [store, place, spaceId]);
  /* A voice room has no sheet that reads it. Its tab wants its name. */
  const { pull } = data;
  const inRoom = page === 'items' && id !== undefined && call.room?.id === id;
  useEffect(() => { if (inRoom && id) pull?.(id); }, [inRoom, id, pull]);
  const known = id ? (shown ? { title: shown.title, kind: 'task' } : data.detailOf(id) ?? null) : null;
  useEffect(() => {
    if (!known) return;
    const next = named(store.getState(), place, known.title, known.kind);
    if (next) store.setState(next);
  }, [store, place, tabs, known?.title, known?.kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const show = useCallback((to: Place) => goIn(to.spaceId, to.page, to.id), [goIn]);
  const inTab = useCallback((to: Place, title: string | null = null, kind: string | null = null) => {
    store.setState(add(store.getState(), to, title, kind));
    show(to);
  }, [store, show]);
  const closeTab = useCallback((key: string) => {
    const { tabs: left, next } = close(store.getState(), key);
    const last = left.tabs.length === 0;
    store.setState(left);
    if (next) show(next); else if (last) onGo('tasks');
  }, [store, show, onGo]);
  const openSpace = useCallback((space: SpaceId) => { if (space === spaceId) doors.openView({ view: 'tabs' }); else onEnter(space, { view: 'tabs' }); }, [spaceId, doors, onEnter]);

  const running = useMemo(() => {
    const all = new Map<string, number>();
    for (const s of sessions) if (!isOver(s) && s.teammate) all.set(s.teammate.id, (all.get(s.teammate.id) ?? 0) + 1);
    return all;
  }, [sessions]);
  const above = shown?.parentId ? tasks.get(shown.parentId)?.session ?? null : null;
  const lastProject = useMemo(() => [...sessions].filter((s) => s.project?.title).sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))[0]?.project?.title ?? null, [sessions]);
  const made = (one: EntityId) => { changed(); onGo('tasks', one, { replace: page === 'tasks' && one === id }); };
  /* On a phone the bar is the page, and what is chosen in it takes its place. */
  const chosen = page !== 'tasks' || id !== undefined;

  return (
    <div className="dk" data-testid="symphony" data-page={page} data-chosen={chosen || undefined} data-phone={oneSurface || undefined}>
      <div className="dk-in">
      {hidden ? null : <div className="dk-side" style={{ width: Math.min(bar.width, BAR.max) }}>
        <Bar phone={oneSurface} data={data} here={here} memory={memory} page={page} id={id} onGo={goIn} onTab={inTab} onPeek={onPeek} onHide={turnBar} onOpenSpace={openSpace} clear={clear} />
        <div className="dk-side__edge"><PanelResizer side="left" label="Spaces and tasks" width={Math.min(bar.width, BAR.max)} minWidth={BAR.min} maxWidth={BAR.max} onResize={bar.setWidth} onReset={bar.reset} /></div>
      </div>}
      <main className="dk-panel" ref={main}>
        {oneSurface ? null : <TabStrip tabs={tabs.tabs} active={tabs.active} spaces={data.spaces} here={spaceId} onShow={show} onClose={closeTab} onNew={() => inTab({ spaceId, page: 'new' })} onBar={hidden ? turnBar : undefined} />}
        {page === 'teammates' ? (
          <div className="dk-page"><h1>Teammates</h1><Teammates data={data} busyWith={running} onOpen={(who) => onPeek(who, 'team_member')} onGive={(who) => { setMate(who); onGo('new'); }} /></div>
        ) : page === 'town' ? (
          <Town key={spaceId} data={data} here={here.asOf === null ? here : { ...here, tasks: NO_TASKS, ready: false }} sessions={sessions} reads={reads} spaceName={data.spaces.find((space) => space.id === spaceId)?.name ?? 'This Space'}
            onOpenTask={(one, space) => goIn(space, 'tasks', one)} onPeek={onPeek} onNew={() => onGo('new')} />
        ) : page === 'items' && id && (known?.kind === 'voice_channel' || call.room?.id === id) ? (
          <RoomPage key={id} seam={data.seam} spaceId={spaceId} id={id} name={known?.title ?? call.room?.title ?? 'Voice room'} />
        ) : page === 'items' && id ? (
          <Sheet key={id} opened={{ id, kind: known?.kind ?? 'entity' }} host={host} sessions={sessions} reads={reads} onBringBack={onBringBack} onOpen={(one, kind) => onPeek(one, kind)} onClose={() => onGo('tasks')} />
        ) : page === 'chats' && id ? (
          <div className="dk-hosted" data-testid="symphony-item"><HostedEntityColumn {...host} key={id} entityId={id} omitConnectors onOpenEntity={(e) => onPeek(e)} onClose={() => onGo('tasks')} /></div>
        ) : (page === 'tasks' || page === 'launch') && id ? (
          shown ? (
            <div className="dk-split">
            <TaskView key={shown.id} task={shown} above={shown.parentId ? tasks.get(shown.parentId) : undefined} aside={asideFits ? { open: asideOpen, onTurn: () => memory.set('aside', !asideOpen) } : undefined} tree={tree} host={host} reads={reads} doors={doors} place={{ at: at + 1, of: order.length }} onStep={step} onOpenTask={(one) => onGo('tasks', one)} onPeek={onPeek}
              onSubTask={() => (asideFits ? addTo(shown.id) : onGo('new', shown.id))} onStart={setUp} onBringBack={onBringBack} onChanged={changed} clear={clear} busyOn={here.busyOn} onGone={() => onGo('tasks')} />
            {asideOpen ? <Aside task={shown} open={inAside} room={room - MIDDLE} tree={tree} host={host} reads={reads} doors={doors} onOpen={(one) => setBeside(one ? { of: shown.id, id: one } : null)} onClose={() => memory.set('aside', false)}
              onOpenTask={(one) => onGo('tasks', one)} onPeek={onPeek} adding={adding?.of === shown.id ? adding.n : 0} onAdd={() => addTo(shown.id)} onStart={setUp} onBringBack={onBringBack} onChanged={changed} clear={clear} busyOn={here.busyOn} /> : null}
            </div>
          ) : <div className="dk-page"><p className="dk-note" role="status">{here.ready && here.asOf === null && looked ? 'This task is not in this Space, or it was deleted.' : 'Reading the task.'}</p></div>
        ) : (
          <div className="dk-page dk-start">
            <h1>{shown ? 'New sub-task' : 'What do you want done?'}</h1>
            <p className="dk-quiet">{shown ? <>Under <button type="button" className="dk-link" onClick={() => onGo('tasks', shown.id)}>{shown.title}</button></> : `In ${data.spaces.find((space) => space.id === spaceId)?.name ?? 'this Space'}`}</p>
            <StartBox key={shown?.id ?? 'top'} data={data} lastProject={lastProject} teammateId={mate} autoFocus={!oneSurface || page === 'new'} onMade={made} onChat={(chat) => onGo('chats', chat)}
              under={shown ? { id: shown.id, title: shown.title, reportsTo: shown.session && !isOver(shown.session) ? { id: shown.session.id as EntityId, name: shown.session.teammate?.title ?? 'the session' } : null } : undefined} />
            {shown ? null : <><Waits title="Needs you" all={tree.roots.needs} onPick={(one) => onGo('tasks', one)} /><Waits title="Ready to look at" all={tree.roots.look} onPick={(one) => onGo('tasks', one)} /></>}
          </div>
        )}
      </main>
      </div>
      {page === 'launch' && shown ? (
        <LaunchDialog key={shown.id} data={data} lastProject={lastProject} taskId={shown.id} reportsTo={leads(above)}
          onLaunched={() => { changed(); onGo('tasks', shown.id, { replace: true }); }} onDismiss={() => onGo('tasks', shown.id, { replace: true })} />
      ) : null}
      {starting && page !== 'launch' ? (
        <LaunchDialog key={starting.id} data={data} lastProject={lastProject} taskId={starting.id} reportsTo={leads(starting.under ? tasks.get(starting.under)?.session : null)}
          onLaunched={() => { setStarting(null); changed(); }} onDismiss={() => setStarting(null)} />
      ) : null}
      <Told {...clear} />
      {peek ? (
        <EntityDialog opened={peek} host={host} sessions={sessions} reads={reads} onBringBack={onBringBack} onOpen={(one, kind) => onPeek(one, kind, peek.spaceId)} onClose={() => setPeek(null)}
          onTab={(e) => { setPeek(null); inTab({ spaceId: peek.spaceId, page: pageOfKind(e.kind), id: e.id }, data.detailOf(e.id)?.title ?? null, e.kind); }} />
      ) : null}
    </div>
  );
}

/** Who a new session reports to: that of the task above, while it runs. */
const leads = (session: BoardSession | null | undefined): EntityId | null => (session && !isOver(session) ? session.id as EntityId : null);

/** What was cleared out, and the way back. */
/** What a task keeps for itself beside that panel. */
const MIDDLE = 520;
const TOLD_MS = 12_000;
function Told({ told, busy, hush }: Pick<Clear, 'told' | 'busy' | 'hush'>) {
  useEffect(() => { if (!told || told.bad || busy) return; const timer = setTimeout(hush, TOLD_MS); return () => clearTimeout(timer); }, [told, busy, hush]);
  if (!told?.words && !busy) return null;
  return (
    <div className="dk-toast" role={told?.bad ? 'alert' : 'status'} data-bad={told?.bad || undefined} data-testid="symphony-toast">
      <span>{busy ? 'One moment.' : told!.words}</span>
      {!busy && told?.undo ? <button type="button" className="dk-toast__undo" onClick={() => void told.undo!()}>Undo</button> : null}
      {busy ? null : <IconButton art="close" label="Dismiss" onPress={hush} />}
    </div>
  );
}

function Waits({ title, all, onPick }: { title: string; all: readonly SymphonyTask[]; onPick(id: EntityId): void }) {
  if (all.length === 0) return null;
  return (
    <section className="dk-waits" aria-label={title}>
      <h2>{title} <span className="dk-quiet">{all.length}</span></h2>
      <ul>{all.slice(0, 5).map((task) => <li key={task.id}><button type="button" onClick={() => onPick(task.id)}><RobotOf session={task.session} size={22} /><span className="dk-row__title">{task.title}</span><span className="dk-quiet">{[task.session?.teammate?.title, task.word].filter(Boolean).join(' · ')}</span><Icon art="turn" size={12} /></button></li>)}</ul>
    </section>
  );
}
