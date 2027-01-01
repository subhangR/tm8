/**
 * WHO WORKED ON A THING: the session or the chat that made it, the sessions on the task it belongs to, and those that wrote on
 * it. Each of them can be written to from the thing itself. tm8 does not record which session changed a text later, only which
 * teammate did, so nobody is named here for that.
 */
import { useEffect, useMemo, useState } from 'react';
import type { BoardSession, EntityId, EntitySummary } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { createCoalescedTrigger } from '../views/event-refresh';

const DID = ['made', 'task', 'wrote'] as const;
export type Did = (typeof DID)[number];
export const DID_WORDS: Readonly<Record<Did, string>> = { made: 'made it', task: 'works on its task', wrote: 'wrote here' };

export interface Worker {
  id: EntityId; kind: 'session' | 'chat'; did: Did;
  /** The teammate, or the name of the chat. */
  name: string; teammateId: string | null; model: string | null;
  /** Its process runs, so it hears at once. One that ended is woken by what is sent to it. */
  live: boolean; startedAt: string;
}
interface Found { it: EntitySummary; did: Did }

const MAX = 8;
const RUNS: readonly string[] = ['spawning', 'running', 'idle'];
const quiet = <T,>(ask: Promise<T>, none: T): Promise<T> => ask.catch(() => none);

/** The one that made it, then those that run, then the one that started last. */
export const inOrder = (all: readonly Worker[]): Worker[] =>
  [...all].sort((a, b) => Number(b.did === 'made') - Number(a.did === 'made') || Number(b.live) - Number(a.live) || (a.startedAt < b.startedAt ? 1 : -1));
/** Who hears when the person chose nobody: one that runs before one that has to be woken. */
export const firstOf = (all: readonly Worker[]): Worker | null => all.find((one) => one.live) ?? all[0] ?? null;

/** Somebody may have done more than one thing. What counts most names them. */
export function onceEach(found: readonly Found[]): Found[] {
  const all = new Map<string, Found>();
  for (const one of [...found].sort((a, b) => DID.indexOf(a.did) - DID.indexOf(b.did))) {
    const { state, deletedAt } = one.it;
    // A terminal without an agent, or the one a login was done in, reads no messages.
    const hears = state.kind === 'chat' || (state.kind === 'work_session' && (state.sessionKind ?? 'agent') === 'agent');
    if (hears && !deletedAt && !all.has(one.it.id)) all.set(one.it.id, one);
  }
  return [...all.values()].slice(0, MAX);
}

export async function readWorkers(seam: Seam, id: EntityId, boardOf: (session: string) => BoardSession | undefined): Promise<Worker[]> {
  const [out, into, messages] = await Promise.all([
    seam.connections(id, { types: ['authored_from', 'attached_to'], direction: 'outgoing', limit: 50 }).then((p) => p.items),
    quiet(seam.connections(id, { types: ['produces', 'tracks'], direction: 'incoming', limit: 50 }).then((p) => p.items), []),
    quiet(seam.messages(id, { order: 'newest', limit: 60 }).then((p) => p.items), []),
  ]);
  const tasks = new Set([...into.map((e) => e.source), ...out.filter((e) => e.type === 'attached_to').map((e) => e.target)].filter((e) => e.kind === 'task').map((e) => e.id));
  const wrote = new Set(messages.flatMap((m) => m.sourceWorkSessionId ?? []));
  const [onTasks, writers] = await Promise.all([
    Promise.all([...tasks].slice(0, 5).map((task) => quiet(seam.connections(task, { types: ['working_on'], direction: 'incoming', limit: 20 }).then((p) => p.items.map((e) => e.source)), []))),
    Promise.all([...wrote].slice(0, MAX).map((one) => quiet<EntitySummary | null>(seam.entity(one), null))),
  ]);
  const found = onceEach([
    ...out.flatMap((e): Found[] => (e.type === 'authored_from' ? [{ it: e.target, did: 'made' }] : e.target.kind === 'chat' ? [{ it: e.target, did: 'wrote' }] : [])),
    ...onTasks.flat().map((it): Found => ({ it, did: 'task' })),
    ...writers.flatMap((it): Found[] => (it ? [{ it, did: 'wrote' }] : [])),
  ]);
  return inOrder(await Promise.all(found.map(async ({ it, did }): Promise<Worker> => {
    if (it.state.kind === 'chat') return { id: it.id, kind: 'chat', did, name: it.title || 'Chat', teammateId: it.state.teammateId ?? null, model: null, live: true, startedAt: it.createdAt };
    const state = it.state as Extract<EntitySummary['state'], { kind: 'work_session' }>;
    const board = boardOf(it.id);
    const who = board ? board.teammate : await quiet(seam.connections(it.id, { types: ['participates_in'], direction: 'incoming', limit: 5 }).then((p) => p.items[0]?.source ?? null), null);
    return { id: it.id, kind: 'session', did, name: who?.title || it.title || 'The session', teammateId: who?.id ?? null, model: state.model, live: RUNS.includes(state.status), startedAt: state.startedAt ?? it.createdAt };
  })));
}

/** Null: not known yet. What the board says of a session is newer than what was read here. */
export function useWorkers(seam: Seam, id: EntityId, on: boolean, sessions: readonly BoardSession[]): readonly Worker[] | null {
  const [read, setRead] = useState<readonly Worker[] | null>(null);
  const board = useMemo(() => new Map(sessions.map((one) => [one.id as string, one])), [sessions]);
  useEffect(() => {
    setRead(null);
    if (!on) return;
    let closed = false;
    let known: readonly Worker[] = [];
    const load = async () => {
      const all = await quiet<Worker[] | null>(readWorkers(seam, id, (one) => board.get(one)), null);
      if (closed) return;
      if (all) known = all;
      setRead(known);
    };
    void load();
    const trigger = createCoalescedTrigger({ quietMs: 700, maxWaitMs: 3_000, run: load });
    const stop = seam.onEvent((event) => {
      if (event.type === 'session.process_changed' || event.type === 'session.outcome_changed' ? known.some((one) => one.id === event.sessionId)
        : event.type === 'edge.upsert' || event.type === 'edge.deleted' ? event.edge.source.id === id || event.edge.target.id === id
          : event.type === 'message.created' && event.anchorId === id) trigger.note();
    });
    return () => { closed = true; stop(); trigger.dispose(); };
    // The board only lends its names here, and it is read again every few seconds.
  }, [seam, id, on]); // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => read?.map((one) => { const b = board.get(one.id); return b ? { ...one, live: b.endedAt === null, model: b.model ?? one.model } : one; }) ?? null, [read, board]);
}
