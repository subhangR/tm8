/** WHAT WAS MADE ON A TASK: what it produces and tracks, and what its session made. One read for the bar and for the page of the task. */
import { useEffect, useState } from 'react';
import type { DurableWorkspaceEvent, EntityId, EntitySummary, SpaceId } from '@tm8/contract';
import { ofSpace, useKept, type KeptStore } from '../data/kept';
import type { Seam } from '../data/seam';
import { createCoalescedTrigger } from '../views/event-refresh';
import { OUTPUT_KINDS, outputsOf } from './symphony-model';

export async function readOutputs(seam: Seam, spaceId: SpaceId, taskId: EntityId, sessionId: EntityId | null): Promise<EntitySummary[]> {
  const [produced, made] = await Promise.all([
    seam.connections(taskId, { types: ['produces', 'tracks'], direction: 'outgoing', limit: 100 }).then((p) => p.items.map((e) => e.target)),
    sessionId ? seam.query({ spaceId, kinds: [...OUTPUT_KINDS], filters: { createdIn: sessionId }, sort: 'activityAt_desc', limit: 50 }).then((r) => r.page.items) : [],
  ]);
  return outputsOf([produced, made]);
}

const isMade = (event: DurableWorkspaceEvent, ends: readonly (string | null)[]): boolean =>
  ((event.type === 'entity.upsert' || event.type === 'entity.deleted') && (OUTPUT_KINDS as readonly string[]).includes(event.entity.kind))
  || ((event.type === 'edge.upsert' || event.type === 'edge.deleted') && (ends.includes(event.edge.source.id) || ends.includes(event.edge.target.id)));

/** Read again when something of the kind is made. Null: not read yet. */
export function useOutputs(seam: Seam, read: () => Promise<EntitySummary[]>, ends: string, spaceId: SpaceId, kept?: KeptStore): readonly EntitySummary[] | null {
  /* What was made stays made. Something new joins it when it is read. */
  const key = ofSpace(spaceId, `made/${ends}`);
  const last = useKept<readonly EntitySummary[]>(kept, key);
  const [all, setAll] = useState<readonly EntitySummary[] | null>(null);
  useEffect(() => {
    let closed = false;
    /* One that could not be read takes nothing away. */
    const load = async () => {
      try { const got = await read(); if (closed) return; kept?.put(key, got); setAll(got); } catch { if (!closed) setAll((now) => now ?? kept?.peek<readonly EntitySummary[]>(key)?.data ?? []); }
    };
    void load();
    const trigger = createCoalescedTrigger({ quietMs: 1_000, maxWaitMs: 5_000, run: load });
    const stop = seam.onEvent((event) => { if (isMade(event, ends.split(' '))) trigger.note(); });
    return () => { closed = true; stop(); trigger.dispose(); };
  }, [seam, read, ends, kept, key]);
  return all ?? last?.data ?? null;
}
