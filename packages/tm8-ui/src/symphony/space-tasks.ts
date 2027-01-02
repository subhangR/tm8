/** THE TASKS OF ONE SPACE, READ AND KEPT FRESH: of the Space the person is in as things happen, of another one now and then while its tree is open. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AttentionRequest, BoardSession, DurableWorkspaceEvent, EntityId, EntitySummary, SpaceId } from '@tm8/contract';
import { useStore } from 'zustand';
import { isOver } from '../agents-board/agents';
import { ofSpace, useKept, type KeptStore } from '../data/kept';
import type { Seam } from '../data/seam';
import { createCoalescedTrigger } from '../views/event-refresh';
import { asideOf, withoutLater } from './later';
import { asItWas, symphonyTasks, treeOf, type SymphonyTask, type Tree } from './symphony-model';

const TASKS_MAX = 100;
const AT_ONCE = 100;
/** Events come for one Space only. */
const ELSEWHERE_MS = 30_000;
/** An event brings the task itself along. The list is read after it all the same, for what an event does not say, but not for each. */
const AFTER = { quietMs: 4_000, maxWaitMs: 20_000 };

export interface SpaceTasks {
  tasks: ReadonlyMap<EntityId, SymphonyTask>;
  /** Without what the person put off. */
  tree: Tree;
  /** What they put off, until something happens on it. */
  later: readonly SymphonyTask[];
  /** A session works on it now. */
  busyOn(id: string): boolean;
  /** There is a list. Whether it is the one of now, `asOf` says. */
  ready: boolean;
  /** This is what was there last time, and from when. Then nothing in it is shown as running. Null: it was just read. */
  asOf: number | null;
  failed: boolean;
  load(): Promise<void>;
  /** The sub-tasks of one that is opened up. */
  more(id: EntityId): Promise<void>;
}

/** What is kept of a Space for the next time. */
interface LastTime { rows: readonly EntitySummary[]; sessions: readonly BoardSession[]; asks: readonly AttentionRequest[] }
type Rows = ReadonlyMap<EntityId, EntitySummary>;
const NOBODY: readonly BoardSession[] = [];
const NOTHING: readonly AttentionRequest[] = [];

const newer = (a: EntitySummary, b: EntitySummary | undefined): boolean => !b || a.version > b.version || (a.version === b.version && a.activityAt >= b.activityAt);

/**
 * The last tasks that something happened on, with those that sessions work on and the tasks above them, so that a tree is
 * whole up to its root. `sessions` and `requests` are null until they are read.
 */
export function useSpaceTasks(seam: Seam, spaceId: string, sessions: readonly BoardSession[] | null, requests: readonly AttentionRequest[] | null, nodeKey: string, how: { here: boolean; also?: EntityId | undefined; kept?: KeptStore | undefined }): SpaceTasks {
  const { here, also, kept } = how;
  const key = ofSpace(spaceId, 'symphony');
  const last = useKept<LastTime>(kept, key);
  const wanted = useMemo(() => [...new Set([also, ...(sessions ?? NOBODY).filter((s) => !isOver(s)).map((s) => s.task?.id)].filter(Boolean))].sort().join(' '), [sessions, also]);
  /* What was read since this was opened, and whether the list itself is among it. */
  const [read, setRead] = useState<{ rows: Rows; list: boolean }>({ rows: new Map(), list: false });
  const [failed, setFailed] = useState(false);
  const have = useRef<Map<EntityId, EntitySummary>>(new Map());
  /* What came while the list was being read is newer than the list. */
  const since = useRef(new Set<EntityId>());
  const put = useCallback((all: readonly EntitySummary[], list = false) => {
    if (list) {
      /* The list goes back to some moment without a gap. What lies after that and is not in it is not there any more. */
      const back = all.length < TASKS_MAX ? '' : all[all.length - 1]!.activityAt;
      const found = new Set(all.map((e) => e.id));
      for (const e of have.current.values()) if (e.activityAt > back && !found.has(e.id) && !since.current.has(e.id)) have.current.delete(e.id);
    } else for (const e of all) since.current.add(e.id);
    for (const e of all) if (newer(e, have.current.get(e.id))) have.current.set(e.id, e);
    setRead((now) => ({ rows: new Map(have.current), list: now.list || list }));
  }, []);
  const ask = useCallback((filters: { idIn: EntityId[] } | { parentIn: EntityId[] } | undefined, limit: number) =>
    seam.query({ spaceId: spaceId as SpaceId, kinds: ['task'], ...(filters ? { filters } : {}), sort: 'activityAt_desc', limit }).then((r) => r.page.items), [seam, spaceId]);

  /** What is still missing of the trees: the tasks that are worked on, the one on the screen, and what is above any. One that is not found is not asked for again. */
  const gone = useRef(new Set<string>());
  const whole = useCallback(async () => {
    for (let up = 0; up < 8; up += 1) {
      const open = new Set<EntityId>((wanted ? wanted.split(' ') : []) as EntityId[]);
      for (const e of have.current.values()) if (e.parentId) open.add(e.parentId);
      const missing = [...open].filter((id) => !have.current.has(id) && !gone.current.has(id)).slice(0, AT_ONCE);
      if (missing.length === 0) return;
      const found = await ask({ idIn: missing }, AT_ONCE);
      for (const id of missing) if (!found.some((e) => e.id === id)) gone.current.add(id);
      put(found);
    }
  }, [ask, put, wanted]);
  const wholeNow = useRef(whole);
  wholeNow.current = whole;
  const load = useCallback(async () => {
    try {
      since.current.clear();
      const found = await ask(undefined, TASKS_MAX);
      gone.current.clear();
      put(found, true);
      await wholeNow.current();
      setFailed(false);
    } catch { setFailed(true); }
  }, [ask, put]);
  useEffect(() => { if (wanted) whole().catch(() => setFailed(true)); }, [whole, wanted]);

  useEffect(() => {
    void load();
    if (!here) return;
    const trigger = createCoalescedTrigger({ ...AFTER, run: load });
    /* Many events of one moment are one new list. */
    let came: EntitySummary[] = [];
    let soon: ReturnType<typeof setTimeout> | undefined;
    const fold = () => { soon = undefined; const all = came; came = []; put(all); void wholeNow.current().catch(() => undefined); };
    const stop = seam.onEvent((event: DurableWorkspaceEvent) => {
      if (event.spaceId !== spaceId || (event.type !== 'entity.upsert' && event.type !== 'entity.deleted') || event.entity.kind !== 'task') return;
      if (event.type === 'entity.deleted') {
        const { id } = event.entity;
        came = came.filter((e) => e.id !== id);
        if (have.current.delete(id)) setRead((now) => ({ ...now, rows: new Map(have.current) }));
      } else {
        came.push(event.entity);
        soon ??= setTimeout(fold, 120);
      }
      trigger.note();
    });
    return () => { stop(); trigger.dispose(); clearTimeout(soon); };
  }, [load, seam, here, spaceId, put]);

  /* Many rows are opened at once when a page begins, and their sub-tasks are one read. */
  const asked = useRef<{ ids: Set<EntityId>; answer: Promise<void> } | null>(null);
  const more = useCallback((id: EntityId): Promise<void> => {
    if (!asked.current) {
      const ids = new Set<EntityId>();
      asked.current = { ids, answer: Promise.resolve().then(async () => {
        asked.current = null;
        const all = [...ids];
        const found = await ask({ parentIn: all.slice(0, AT_ONCE) }, 200);
        put(found);
        /* There is more than one answer holds, so each is asked for itself. */
        if (found.length === 200 && all.length > 1) for (const one of all) put((await seam.children(one, { limit: 100 })).items);
      }) };
    }
    asked.current.ids.add(id);
    return asked.current.answer;
  }, [ask, put, seam]);

  /* Until the list, the sessions and what waits have all been read, last time stands in for what is missing. */
  const fresh = read.list && sessions !== null && requests !== null;
  const asOf = !fresh && last ? last.at : null;
  useEffect(() => {
    if (fresh) kept?.put(key, { rows: [...read.rows.values()], sessions, asks: requests } satisfies LastTime);
  }, [fresh, kept, key, read.rows, sessions, requests]);

  const aside = useStore(asideOf(nodeKey));
  const before = asOf === null ? undefined : last?.data;
  const rows = useMemo<Rows>(() => (read.list || !before ? read.rows : new Map([...before.rows.map((e) => [e.id, e] as const), ...read.rows])), [read, before]);
  const shownSessions = sessions ?? before?.sessions ?? NOBODY;
  const shownAsks = requests ?? before?.asks ?? NOTHING;
  const tasks = useMemo(() => {
    const all = symphonyTasks([...rows.values()].filter((e) => !aside.gone.has(e.id)), shownSessions, shownAsks);
    return asOf === null ? all : asItWas(all);
  }, [rows, shownSessions, shownAsks, aside.gone, asOf]);
  const { tree, later } = useMemo(() => withoutLater(treeOf(tasks), aside.later), [tasks, aside.later]);
  const worked = useMemo(() => new Set<string | undefined>(shownSessions.filter((s) => !isOver(s)).map((s) => s.task?.id)), [shownSessions]);
  const busyOn = useCallback((id: string) => worked.has(id), [worked]);
  return { tasks, tree, later, busyOn, ready: read.list || asOf !== null, asOf, failed, load, more };
}

/** A Space the person is not in. Its board says who works and who asks. */
export function useTasksElsewhere(seam: Seam, spaceId: string, nodeKey: string, kept?: KeptStore): SpaceTasks {
  const board = seam.commands.workBoard;
  const [sessions, setSessions] = useState<readonly BoardSession[] | null>(board ? null : NOBODY);
  const all = useSpaceTasks(seam, spaceId, sessions, NOTHING, nodeKey, { here: false, kept });
  const { load } = all;
  useEffect(() => {
    if (!board) return;
    let closed = false;
    /* A board that cannot be read keeps no list back. */
    const read = () => { if (!document.hidden) board.board(spaceId).then((b) => { if (!closed) setSessions(b.sessions); }, () => { if (!closed) setSessions((now) => now ?? NOBODY); }); };
    read();
    const timer = setInterval(() => { read(); if (!document.hidden) void load(); }, ELSEWHERE_MS);
    return () => { closed = true; clearInterval(timer); };
  }, [board, spaceId, load]);
  return all;
}
