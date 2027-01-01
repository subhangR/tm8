/** EVERYTHING OF ONE KIND IN A SPACE, AS A TREE: under what it is part of, and a session under the one that started it. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DurableWorkspaceEvent, EntityId, EntityKind, EntitySummary, SpaceId } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { ofSpace, useKept, type KeptStore } from '../data/kept';
import { launchedRowsFilter, tileChildCount, treeParentOf } from '../domain';
import { createCoalescedTrigger } from '../views/event-refresh';

const PAGE = 50;
/** So many rows are kept for the next time. The list begins with fewer. */
const KEPT = 120;
/** Events come for one Space only. */
const ELSEWHERE_MS = 30_000;

export interface KindTree {
  roots: readonly EntitySummary[];
  kidsOf(id: string): readonly EntitySummary[];
  /** How many are under it, also before they are read. */
  countOf(row: EntitySummary): number;
  ready: boolean;
  /** It is what was there last time, and from when. Null: it was just read. */
  asOf: number | null;
  failed: boolean;
  /** There are older ones on the server. */
  older: boolean;
  readOlder(): Promise<void>;
  load(): Promise<void>;
  openUp(id: EntityId): Promise<void>;
}

/** The rows as a tree. One whose parent was not read stands at the top, and a ring of parents is cut, so none is lost. */
export function kindTree(rows: readonly EntitySummary[]): { roots: EntitySummary[]; kids: Map<string, EntitySummary[]> } {
  const all = new Map(rows.map((row) => [row.id as string, row]));
  const rootOf = (row: EntitySummary): boolean => {
    const seen = new Set<string>([row.id]);
    for (let up = treeParentOf(row); up; up = all.has(up) ? treeParentOf(all.get(up)!) : null) { if (seen.has(up)) return true; seen.add(up); }
    return false;
  };
  const roots: EntitySummary[] = [];
  const kids = new Map<string, EntitySummary[]>();
  for (const row of [...rows].sort((a, b) => (a.activityAt < b.activityAt ? 1 : a.activityAt > b.activityAt ? -1 : 0))) {
    const up = treeParentOf(row);
    if (!up || !all.has(up) || rootOf(row)) roots.push(row); else kids.set(up, [...(kids.get(up) ?? []), row]);
  }
  return { roots, kids };
}

export function useKindTree(seam: Seam, spaceId: SpaceId, kind: EntityKind, here: boolean, kept?: KeptStore): KindTree {
  const key = ofSpace(spaceId, `kind/${kind}`);
  const last = useKept<readonly EntitySummary[]>(kept, key);
  const [rows, setRows] = useState<ReadonlyMap<string, EntitySummary> | null>(null);
  const [failed, setFailed] = useState(false);
  const [next, setNext] = useState<string | null>(null);
  const paged = useRef(false);
  const put = useCallback((all: readonly EntitySummary[]) => setRows((now) => { const map = new Map(now); for (const e of all) map.set(e.id, e); return map; }), []);
  /* What is above a row is read with it, so a tree is whole up to its root. */
  const whole = useCallback(async (found: readonly EntitySummary[]): Promise<EntitySummary[]> => {
    const all = new Map(found.map((e) => [e.id as string, e]));
    const asked = new Set<string>();
    for (let up = 0; up < 6; up += 1) {
      const above = [...new Set([...all.values()].map(treeParentOf))].filter((id): id is string => id !== null && !all.has(id) && !asked.has(id)).slice(0, 100);
      if (above.length === 0) break;
      for (const id of above) asked.add(id);
      for (const e of (await seam.query({ spaceId, kinds: [kind], filters: { idIn: above as EntityId[] }, limit: 100 })).page.items) all.set(e.id, e);
    }
    return [...all.values()];
  }, [seam, spaceId, kind]);
  const load = useCallback(async () => {
    try {
      const { page } = await seam.query({ spaceId, kinds: [kind], sort: 'activityAt_desc', limit: PAGE });
      put(await whole(page.items));
      if (!paged.current) setNext(page.nextCursor ?? null);
      setFailed(false);
    } catch { setFailed(true); }
  }, [seam, spaceId, kind, put, whole]);
  const readOlder = useCallback(async () => {
    if (!next) return;
    const { page } = await seam.query({ spaceId, kinds: [kind], sort: 'activityAt_desc', limit: PAGE, cursor: next });
    paged.current = true;
    put(await whole(page.items));
    setNext(page.nextCursor ?? null);
  }, [seam, spaceId, kind, next, put, whole]);
  useEffect(() => {
    void load();
    if (!here) {
      const timer = setInterval(() => { if (!document.hidden) void load(); }, ELSEWHERE_MS);
      return () => clearInterval(timer);
    }
    const trigger = createCoalescedTrigger({ quietMs: 800, maxWaitMs: 5_000, run: load });
    const stop = seam.onEvent((event: DurableWorkspaceEvent) => {
      if ((event.type !== 'entity.upsert' && event.type !== 'entity.deleted') || event.entity.kind !== kind) return;
      if (event.type === 'entity.deleted') { const { id } = event.entity; setRows((now) => { if (!now?.has(id)) return now; const map = new Map(now); map.delete(id); return map; }); }
      trigger.note();
    });
    return () => { stop(); trigger.dispose(); };
  }, [load, seam, kind, here]);
  const openUp = useCallback(async (id: EntityId) => {
    const launched = kind === 'work_session' ? launchedRowsFilter([id]) : null;
    put(launched ? (await seam.query({ spaceId, kinds: [kind], filters: launched as { launchedBy: EntityId[] }, sort: 'activityAt_desc', limit: 100 })).page.items : (await seam.children(id, { limit: 100 })).items.filter((e) => e.kind === kind));
  }, [seam, spaceId, kind, put]);
  useEffect(() => { if (rows) kept?.put(key, [...rows.values()].slice(0, KEPT)); }, [rows, kept, key]);
  const before = rows === null ? last : null;
  const tree = useMemo(() => kindTree([...(rows?.values() ?? before?.data ?? [])]), [rows, before]);
  return {
    roots: tree.roots, ready: rows !== null || before !== null, asOf: before?.at ?? null, failed, older: next !== null, readOlder, load, openUp,
    kidsOf: (id) => tree.kids.get(id) ?? [],
    countOf: (row) => tileChildCount(row, tree.kids.get(row.id)?.length ?? 0, kind === 'work_session'),
  };
}
