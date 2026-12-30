/**
 * THE DESK: tasks and teammates, the two things a person works with here. Type a task and a session starts on it. The list
 * is one tree, sorted by who has to act, and a task opens beside it. It took the place of the Agents page (2026-12-31).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AttentionRequest, BoardSession, DurableWorkspaceEvent, EntityId, EntitySummary, SpaceId } from '@tm8/contract';
import { isOver } from '../agents-board/agents';
import { useWork, type WorkReads } from '../agents-board/reads';
import { useAttentionOptional, type NeedsYouDoors } from '../attention';
import { createCoalescedTrigger } from '../views/event-refresh';
import type { HostedColumnBundle } from '../views/hostedEntityColumn';
import { deskTasks, GROUPS, GROUP_TITLE, sessionsInOrder, treeOf, type DeskTask, type Group, type Tree } from './desk-model';
import { EntityDialog, Icon } from './parts';
import { StartBox } from './StartBox';
import { TaskView } from './TaskView';
import { Teammates } from './Teammates';
import './desk.css';

export type DeskPage = 'tasks' | 'teammates';
export interface DeskScreenProps {
  page: DeskPage;
  taskId?: EntityId | undefined;
  host: HostedColumnBundle;
  reads: WorkReads;
  doors: NeedsYouDoors;
  /** `replace`: a step to the next one, which Back does not go through one by one. */
  onGo(page: DeskPage, taskId?: EntityId, how?: { replace: boolean }): void;
  onBringBack(sessionId: string): Promise<unknown>;
  band?: HTMLElement | null;
}

const TASKS_MAX = 100;
const NONE: readonly BoardSession[] = [];
const shownAtFirst: Readonly<Record<Group, number>> = { needs: 30, look: 15, working: 30, resting: 10, done: 0 };

/**
 * The last tasks that something happened on, with those that sessions work on and the tasks above them, so that a tree is
 * whole up to its root. The sub-tasks of a task come when it is opened up (`more`).
 */
function useTasks(host: HostedColumnBundle, onBoard: string) {
  const { seam, spaceId } = host.data;
  const [rows, setRows] = useState<ReadonlyMap<EntityId, EntitySummary> | null>(null);
  const [failed, setFailed] = useState(false);
  const put = useCallback((all: readonly EntitySummary[]) => setRows((now) => { const next = new Map(now); for (const e of all) next.set(e.id, e); return next; }), []);
  const load = useCallback(async () => {
    const ask = (filters: { idIn: EntityId[] } | undefined, limit: number) =>
      seam.query({ spaceId: spaceId as SpaceId, kinds: ['task'], ...(filters ? { filters } : {}), sort: 'activityAt_desc', limit }).then((r) => r.page.items);
    try {
      const found = new Map((await ask(undefined, TASKS_MAX)).map((e) => [e.id, e]));
      let missing = (onBoard ? onBoard.split(' ') : []).filter((id) => !found.has(id as EntityId)) as EntityId[];
      for (let up = 0; up < 6; up += 1) {
        if (missing.length > 0) for (const e of await ask({ idIn: missing.slice(0, 100) }, 100)) found.set(e.id, e);
        const above = [...new Set([...found.values()].flatMap((e) => (e.parentId && !found.has(e.parentId) ? [e.parentId] : [])))];
        if (above.length === 0 || above.every((id) => missing.includes(id))) break;
        missing = above;
      }
      put([...found.values()]);
      setFailed(false);
    } catch { setFailed(true); }
  }, [seam, spaceId, onBoard, put]);
  useEffect(() => {
    void load();
    const trigger = createCoalescedTrigger({ quietMs: 800, maxWaitMs: 5_000, run: load });
    const stop = seam.onEvent((event: DurableWorkspaceEvent) => {
      if ((event.type === 'entity.upsert' || event.type === 'entity.deleted') && event.entity.kind === 'task') trigger.note();
    });
    return () => { stop(); trigger.dispose(); };
  }, [load, seam]);
  const more = useCallback(async (id: EntityId) => { put((await seam.children(id, { limit: 100 })).items); }, [seam, put]);
  return { rows, failed, load, more };
}

export function DeskScreen({ page, taskId, host, reads, doors, onGo, onBringBack, band }: DeskScreenProps) {
  const { data } = host;
  const board = useWork(reads.board, null, reads.onMoved);
  const sessions = board.data?.sessions ?? NONE;
  const onBoard = useMemo(() => [...new Set([taskId, ...sessions.filter((s) => !isOver(s)).map((s) => s.task?.id)].filter(Boolean))].sort().join(' '), [sessions, taskId]);
  const { rows, failed, load, more } = useTasks(host, onBoard);
  const attention = useAttentionOptional();
  const requests = useMemo(() => {
    const all = new Map<string, AttentionRequest>();
    for (const row of attention?.queue('all', 'all') ?? []) for (const r of row.requests) all.set(r.id, r);
    return [...all.values()];
  }, [attention]);
  const tasks = useMemo(() => deskTasks([...(rows?.values() ?? [])], sessions, requests), [rows, sessions, requests]);
  const tree = useMemo(() => treeOf(tasks), [tasks]);
  const order = useMemo(() => sessionsInOrder(tree), [tree]);
  const [open, setOpen] = useState<ReadonlySet<EntityId>>(new Set());
  const [adding, setAdding] = useState<EntityId | null>(null);
  const [mate, setMate] = useState<string | null>(null);
  const [profile, setProfile] = useState<EntityId | null>(null);
  const shown = taskId ? tasks.get(taskId) ?? null : null;

  /* A tree with something in it that runs or asks is open by itself, until the person closes it. */
  const touched = useRef(new Set<EntityId>());
  useEffect(() => {
    const urgent = new Set<EntityId>();
    for (const task of tasks.values()) {
      if (task.group !== 'needs' && task.group !== 'working' && task.group !== 'look') continue;
      for (let up = task.parentId; up && tasks.has(up) && !urgent.has(up); up = tasks.get(up)!.parentId) urgent.add(up);
    }
    const fresh = [...urgent].filter((id) => !touched.current.has(id));
    if (fresh.length === 0) return;
    fresh.forEach((id) => touched.current.add(id));
    setOpen((now) => new Set([...now, ...fresh]));
  }, [tasks]);
  const toggle = (id: EntityId) => {
    touched.current.add(id);
    if (!open.has(id)) void more(id).catch(() => undefined);
    setOpen((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; });
  };

  const { readAgain } = board;
  const changed = useCallback(() => { readAgain(); void load(); }, [readAgain, load]);
  const at = shown ? order.findIndex((t) => t.id === shown.id) : -1;
  const step = useCallback((by: 1 | -1) => {
    if (order.length === 0) return;
    const next = order[(at + by + order.length) % order.length]!;
    if (at < 0 || next.id !== taskId) onGo('tasks', next.id, { replace: true });
  }, [order, at, taskId, onGo]);
  useEffect(() => {
    if (!shown) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.defaultPrevented) return;
      if ((event.target as Element | null)?.closest?.('input, textarea, select, [contenteditable="true"], .xterm, [role="dialog"]') || document.querySelector('.dk-dialog')) return;
      event.preventDefault();
      step(event.key === 'ArrowLeft' ? -1 : 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shown, step]);

  const running = useMemo(() => {
    const all = new Map<string, number>();
    for (const s of sessions) if (!isOver(s) && s.teammate) all.set(s.teammate.id, (all.get(s.teammate.id) ?? 0) + 1);
    return all;
  }, [sessions]);
  const lastProject = useMemo(() => [...sessions].filter((s) => s.project?.title).sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))[0]?.project?.title ?? null, [sessions]);
  const waits = tree.roots.needs.length + tree.roots.look.length;

  return (
    <div className="dk" data-testid="desk" data-page={page} data-open={shown ? '' : undefined}>
      {band ? createPortal(<span className="dk-band">{page === 'tasks' ? 'Tasks' : 'Teammates'}</span>, band) : null}
      <nav className="dk-spaces" aria-label="Spaces">
        <h2>Spaces</h2>
        {data.spaces.map((space) => {
          const here = space.id === data.spaceId;
          return (
            <button key={space.id} type="button" aria-current={here ? 'true' : undefined} onClick={() => { if (!here) data.selectSpace(space.id); }}>
              <span>{space.name}</span>
              {here && waits > 0 ? <span className="dk-count" data-waits="" title="Waits for you">{waits}</span> : null}
              {here && tree.roots.working.length > 0 ? <span className="dk-count" title="Working">{tree.roots.working.length}</span> : null}
            </button>
          );
        })}
      </nav>
      <div className="dk-list">
        <div className="dk-list__in">
          <div className="dk-tabs" role="group" aria-label="Page">
            <button type="button" aria-pressed={page === 'tasks'} onClick={() => onGo('tasks')}>Tasks</button>
            <button type="button" aria-pressed={page === 'teammates'} onClick={() => onGo('teammates')}>Teammates</button>
          </div>
          {page === 'teammates' ? <Teammates data={data} busyWith={running} onOpen={setProfile} onGive={(id) => { setMate(id); onGo('tasks'); }} /> : (
            <>
              <StartBox data={data} lastProject={lastProject} teammateId={mate} autoFocus onMade={(id) => { changed(); onGo('tasks', id, { replace: Boolean(taskId) }); }} />
              {!rows ? <p className="dk-note" role="status">{failed ? <>tm8 could not read the tasks. <button type="button" className="dk-link" onClick={() => void load()}>Try again</button></> : 'Reading the tasks.'}</p>
                : tasks.size === 0 ? <p className="dk-note">No tasks yet. Type one above and press Enter.</p>
                : GROUPS.map((group) => (
                  <GroupOf key={group} group={group} all={tree.roots[group]} tree={tree} open={open} current={taskId} adding={adding} data={data} lastProject={lastProject}
                    onToggle={toggle} onAdd={setAdding} onPick={(id) => onGo('tasks', id)} onMade={(id, under) => { changed(); touched.current.add(under); setOpen((now) => new Set([...now, under])); setAdding(null); onGo('tasks', id, { replace: Boolean(taskId) }); }} />
                ))}
            </>
          )}
        </div>
      </div>
      {page === 'tasks' && shown ? (
        <TaskView key={shown.id} task={shown} host={host} reads={reads} doors={doors} place={{ at: at + 1, of: order.length }} onStep={step}
          onOpenTask={(id) => { void more(shown.id).then(() => onGo('tasks', id), () => undefined); }} onClose={() => onGo('tasks')} onBringBack={onBringBack} onChanged={changed} />
      ) : null}
      {profile ? <EntityDialog opened={{ id: profile, kind: 'team_member' }} host={host} onOpen={setProfile} onTab={(e) => { setProfile(null); doors.openEntity(e.id, e.kind); }} onClose={() => setProfile(null)} /> : null}
    </div>
  );
}

interface RowsProps {
  tree: Tree; open: ReadonlySet<EntityId>; current: EntityId | undefined; adding: EntityId | null; data: HostedColumnBundle['data']; lastProject: string | null;
  onToggle(id: EntityId): void; onAdd(id: EntityId | null): void; onPick(id: EntityId): void; onMade(id: EntityId, under: EntityId): void;
}

function GroupOf({ group, all, ...rows }: RowsProps & { group: Group; all: readonly DeskTask[] }) {
  const [limit, setLimit] = useState(shownAtFirst[group]);
  if (all.length === 0) return null;
  return (
    <section className="dk-group" aria-label={GROUP_TITLE[group]} data-group={group}>
      <h3>{GROUP_TITLE[group]} <span className="dk-quiet">{all.length}</span></h3>
      <ul>{all.slice(0, limit).map((task) => <Row key={task.id} task={task} depth={0} {...rows} />)}</ul>
      {all.length > limit ? <button type="button" className="dk-link" onClick={() => setLimit(limit + 30)}>{limit === 0 ? 'Show them' : `${all.length - limit} more`}</button> : null}
    </section>
  );
}

function Row({ task, depth, ...rows }: RowsProps & { task: DeskTask; depth: number }) {
  const { tree, open, current, adding, data, lastProject, onToggle, onAdd, onPick, onMade } = rows;
  const kids = tree.kids.get(task.id) ?? [];
  const isOpen = open.has(task.id);
  const { session } = task;
  const live = session && !isOver(session) ? session : null;
  return (
    <li data-testid="desk-row" data-task={task.id}>
      <div className="dk-row" data-current={current === task.id || undefined} style={{ paddingInlineStart: `calc(${Math.min(depth, 6)} * var(--dk-step))` }}>
        <button type="button" className="dk-row__turn" data-open={isOpen || undefined} aria-expanded={isOpen} aria-label={`${isOpen ? 'Close' : 'Open'} the sub-tasks of ${task.title}`} hidden={kids.length === 0} onClick={() => onToggle(task.id)}><Icon art="turn" size={14} /></button>
        <button type="button" className="dk-row__main" aria-current={current === task.id ? 'true' : undefined} onClick={() => onPick(task.id)}>
          <span className="dk-row__title">{task.title}</span>
          {session?.teammate?.title ? <span className="dk-quiet">{session.teammate.title}</span> : null}
        </button>
        <span className="dk-word" data-group={task.group}>{task.word}</span>
        <button type="button" className="dk-icon" aria-label={`Add a sub-task to ${task.title}`} title="Add a sub-task" onClick={() => onAdd(adding === task.id ? null : task.id)} data-testid="desk-add"><Icon art="plus" /></button>
      </div>
      {adding === task.id ? (
        <div className="dk-under">
          <StartBox data={data} lastProject={lastProject} autoFocus onCancel={() => onAdd(null)} onMade={(id) => onMade(id, task.id)}
            under={{ id: task.id, title: task.title, reportsTo: live ? { id: live.id as EntityId, name: live.teammate?.title ?? 'the session' } : null }} />
        </div>
      ) : null}
      {isOpen && kids.length > 0 ? <ul>{kids.map((kid) => <Row key={kid.id} task={kid} depth={depth + 1} {...rows} />)}</ul> : null}
    </li>
  );
}
