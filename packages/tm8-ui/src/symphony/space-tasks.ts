/** THE TASKS OF ONE SPACE, READ AND KEPT FRESH: of the Space the person is in as things happen, of another one now and then while its tree is open. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AttentionRequest, BoardSession, DurableWorkspaceEvent, EntityId, EntitySummary, SpaceId } from '@tm8/contract';
import { isOver } from '../agents-board/agents';
import type { Seam } from '../data/seam';
import { createCoalescedTrigger } from '../views/event-refresh';
import { symphonyTasks, treeOf, type SymphonyTask, type Tree } from './symphony-model';

const TASKS_MAX = 100;
/** Events come for one Space only. */
const ELSEWHERE_MS = 30_000;

export interface SpaceTasks {
  tasks: ReadonlyMap<EntityId, SymphonyTask>;
  tree: Tree;
  ready: boolean;
  failed: boolean;
  load(): Promise<void>;
  /** The sub-tasks of one that is opened up. */
  more(id: EntityId): Promise<void>;
}

/**
 * The last tasks that something happened on, with those that sessions work on and the tasks above them, so that a tree is
 * whole up to its root.
 */
export function useSpaceTasks(seam: Seam, spaceId: string, sessions: readonly BoardSession[], requests: readonly AttentionRequest[], how: { here: boolean; also?: EntityId | undefined }): SpaceTasks {
  const { here, also } = how;
  const wanted = useMemo(() => [...new Set([also, ...sessions.filter((s) => !isOver(s)).map((s) => s.task?.id)].filter(Boolean))].sort().join(' '), [sessions, also]);
  const [rows, setRows] = useState<ReadonlyMap<EntityId, EntitySummary> | null>(null);
  const [failed, setFailed] = useState(false);
  const put = useCallback((all: readonly EntitySummary[]) => setRows((now) => { const next = new Map(now); for (const e of all) next.set(e.id, e); return next; }), []);
  const load = useCallback(async () => {
    const ask = (filters: { idIn: EntityId[] } | undefined, limit: number) =>
      seam.query({ spaceId: spaceId as SpaceId, kinds: ['task'], ...(filters ? { filters } : {}), sort: 'activityAt_desc', limit }).then((r) => r.page.items);
    try {
      const found = new Map((await ask(undefined, TASKS_MAX)).map((e) => [e.id, e]));
      let missing = (wanted ? wanted.split(' ') : []).filter((id) => !found.has(id as EntityId)) as EntityId[];
      for (let up = 0; up < 6; up += 1) {
        if (missing.length > 0) for (const e of await ask({ idIn: missing.slice(0, 100) }, 100)) found.set(e.id, e);
        const above = [...new Set([...found.values()].flatMap((e) => (e.parentId && !found.has(e.parentId) ? [e.parentId] : [])))];
        if (above.length === 0 || above.every((id) => missing.includes(id))) break;
        missing = above;
      }
      put([...found.values()]);
      setFailed(false);
    } catch { setFailed(true); }
  }, [seam, spaceId, wanted, put]);
  useEffect(() => {
    void load();
    if (!here) return;
    const trigger = createCoalescedTrigger({ quietMs: 800, maxWaitMs: 5_000, run: load });
    const stop = seam.onEvent((event: DurableWorkspaceEvent) => {
      if ((event.type === 'entity.upsert' || event.type === 'entity.deleted') && event.entity.kind === 'task') trigger.note();
    });
    return () => { stop(); trigger.dispose(); };
  }, [load, seam, here]);
  const more = useCallback(async (id: EntityId) => { put((await seam.children(id, { limit: 100 })).items); }, [seam, put]);
  const tasks = useMemo(() => symphonyTasks([...(rows?.values() ?? [])], sessions, requests), [rows, sessions, requests]);
  const tree = useMemo(() => treeOf(tasks), [tasks]);
  return { tasks, tree, ready: rows !== null, failed, load, more };
}

const NOBODY: readonly BoardSession[] = [];
const NOTHING: readonly AttentionRequest[] = [];

/** A Space the person is not in. Its board says who works and who asks. */
export function useTasksElsewhere(seam: Seam, spaceId: string): SpaceTasks {
  const [sessions, setSessions] = useState<readonly BoardSession[]>(NOBODY);
  const all = useSpaceTasks(seam, spaceId, sessions, NOTHING, { here: false });
  const { load } = all;
  const board = seam.commands.workBoard;
  useEffect(() => {
    if (!board) return;
    let closed = false;
    const read = () => { if (!document.hidden) board.board(spaceId).then((b) => { if (!closed) setSessions(b.sessions); }, () => undefined); };
    read();
    const timer = setInterval(() => { read(); if (!document.hidden) void load(); }, ELSEWHERE_MS);
    return () => { closed = true; clearInterval(timer); };
  }, [board, spaceId, load]);
  return all;
}
