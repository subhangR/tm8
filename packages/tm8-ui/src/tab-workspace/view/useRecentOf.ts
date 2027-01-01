/**
 * The rows of one kind that were active last. Read again when one of that kind changes, at most every fifteen seconds, and
 * not while the tab is hidden: the sidebar stands on every open page, and a busy Space has events all the time.
 */
import { useEffect, useState } from 'react';
import type { CollectionQuery, DurableWorkspaceEvent, EntitySummary } from '@tm8/contract';
import { useShellFrame } from './context';

const QUIET_MS = 2_000;
export const AT_MOST_EVERY_MS = 15_000;

const isAbout = (event: DurableWorkspaceEvent, kind: string): boolean =>
  (event.type === 'entity.upsert' || event.type === 'entity.deleted') && event.entity.kind === kind;

/** `undefined` until the first answer, and when the node cannot give one. `statuses` must be a constant. */
export function useRecentOf(kind: string, limit: number, statuses?: readonly string[]): readonly EntitySummary[] | undefined {
  const { gate } = useShellFrame();
  const seam = gate.data?.seam;
  const spaceId = gate.data?.spaceId;
  const [rows, setRows] = useState<readonly EntitySummary[] | undefined>(undefined);
  useEffect(() => {
    setRows(undefined);
    if (!seam || !spaceId) return undefined;
    let live = true;
    let timer: number | undefined;
    let changed = false;
    let readAt = 0;
    const read = async () => {
      timer = undefined;
      changed = false;
      readAt = Date.now();
      const result = await seam
        .query({
          spaceId,
          kinds: [kind],
          filters: { deleted: 'exclude', ...(statuses ? { status: [...statuses] } : {}) },
          sort: 'activityAt_desc',
          limit,
        } as CollectionQuery)
        .catch(() => undefined);
      if (live && result) setRows(result.page.items);
    };
    const plan = () => {
      if (!changed || timer !== undefined || document.hidden) return;
      timer = window.setTimeout(() => void read(), Math.max(QUIET_MS, readAt + AT_MOST_EVERY_MS - Date.now()));
    };
    void read();
    const unsubscribe = seam.onEvent((event) => {
      if (!isAbout(event as DurableWorkspaceEvent, kind)) return;
      changed = true;
      plan();
    });
    document.addEventListener('visibilitychange', plan);
    return () => {
      live = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', plan);
      unsubscribe();
    };
  }, [seam, spaceId, kind, limit, statuses]);
  return rows;
}
