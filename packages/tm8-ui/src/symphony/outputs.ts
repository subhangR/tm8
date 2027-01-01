/** WHAT WAS MADE ON A TASK: what it produces and tracks, and what its session made. One read for the bar and for the page of the task. */
import { useEffect, useState } from 'react';
import type { DurableWorkspaceEvent, EntityId, EntitySummary, SpaceId } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { createCoalescedTrigger } from '../views/event-refresh';
import { OUTPUT_KINDS, outputsOf } from './symphony-model';

const quiet = <T,>(ask: Promise<T>, none: T): Promise<T> => ask.catch(() => none);

export async function readOutputs(seam: Seam, spaceId: SpaceId, taskId: EntityId, sessionId: EntityId | null): Promise<EntitySummary[]> {
  const [produced, made] = await Promise.all([
    quiet(seam.connections(taskId, { types: ['produces', 'tracks'], direction: 'outgoing', limit: 100 }).then((p) => p.items.map((e) => e.target)), []),
    sessionId ? quiet(seam.query({ spaceId, kinds: [...OUTPUT_KINDS], filters: { createdIn: sessionId }, sort: 'activityAt_desc', limit: 50 }).then((r) => r.page.items), []) : [],
  ]);
  return outputsOf([produced, made]);
}

const isMade = (event: DurableWorkspaceEvent, ends: readonly (string | null)[]): boolean =>
  ((event.type === 'entity.upsert' || event.type === 'entity.deleted') && (OUTPUT_KINDS as readonly string[]).includes(event.entity.kind))
  || ((event.type === 'edge.upsert' || event.type === 'edge.deleted') && (ends.includes(event.edge.source.id) || ends.includes(event.edge.target.id)));

/** Read again when something of the kind is made. Null: not read yet. */
export function useKept(seam: Seam, read: () => Promise<EntitySummary[]>, ends: string): readonly EntitySummary[] | null {
  const [all, setAll] = useState<readonly EntitySummary[] | null>(null);
  useEffect(() => {
    let closed = false;
    const load = async () => { const got = await quiet(read(), []); if (!closed) setAll(got); };
    void load();
    const trigger = createCoalescedTrigger({ quietMs: 1_000, maxWaitMs: 5_000, run: load });
    const stop = seam.onEvent((event) => { if (isMade(event, ends.split(' '))) trigger.note(); });
    return () => { closed = true; stop(); trigger.dispose(); };
  }, [seam, read, ends]);
  return all;
}
