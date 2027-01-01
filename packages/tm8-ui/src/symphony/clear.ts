/**
 * CLEARING TASKS OUT: done, later or archive, one or many at a time, and each can be taken back. A person who says that a task is
 * done is not asked for more: its open points are ticked with it, and the sub-tasks that nobody works on are done too.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { isCollabError, type AcceptanceCriterion, type EntityId, type EntitySummary, type WorkStatus } from '@tm8/contract';
import { isOver } from '../agents-board/agents';
import type { Seam } from '../data/seam';
import type { GateData } from '../views/useGateData';
import { asideOf, putLater, setGone, takeBack } from './later';
import type { Group, SymphonyTask } from './symphony-model';

/** What is needed of a task to clear it out. `group`: where its tree stands in the list. */
export type Clearable = Pick<SymphonyTask, 'id' | 'title' | 'session'> & { group: Group };
/** `after`: reads the list again. `busyOn`: a session works on that task now. */
export interface How { after?: (() => unknown) | undefined; busyOn?: ((id: string) => boolean) | undefined }
export interface Clear {
  done(tasks: readonly Clearable[], how?: How): Promise<void>;
  later(tasks: readonly Clearable[]): void;
  archive(tasks: readonly Clearable[], how?: How): Promise<void>;
  /** Open again, or back from later. */
  back(task: Clearable, how?: How): Promise<void>;
  told: { words: string; undo?: (() => Promise<void>) | undefined; bad?: boolean } | null;
  busy: boolean;
  hush(): void;
}

const context = () => ({ clientMutationId: crypto.randomUUID() });
const isOpen = (e: EntitySummary): boolean => !e.deletedAt && e.state.kind === 'task' && e.state.status !== 'done' && e.state.status !== 'cancelled';

/** Somebody may write at the same moment. Then it is done on what the task says now. */
async function onFresh<T>(act: () => Promise<T>): Promise<T> {
  for (let again = 0; ; again += 1) {
    try { return await act(); } catch (error) { if (again >= 3 || !isCollabError(error) || error.code !== 'version_conflict') throw error; }
  }
}

export interface Finished { id: EntityId; status: WorkStatus; points: AcceptanceCriterion[] }

/** Null: it was done already. What is given back is enough to take it back. */
export async function finish(seam: Seam, id: EntityId, by: string | null): Promise<Finished | null> {
  let before: Finished | null = null;
  return onFresh(async () => {
    let fresh = await seam.entity(id);
    if (fresh.state.kind !== 'task' || fresh.content.kind !== 'task') throw new Error('This is not a task any more.');
    if (fresh.state.status === 'done') return before;
    before ??= { id, status: fresh.state.status, points: fresh.content.acceptanceCriteria };
    if (fresh.state.completionGate === 'pr_merged') throw new Error(`\u201c${fresh.title}\u201d waits for its pull request to be merged, and the server holds to that. You can archive it, or put it off.`);
    if (fresh.content.acceptanceCriteria.some((one) => !one.done)) {
      const doneAt = new Date().toISOString();
      await seam.commands.patchTask(id, { ...context(), expectedVersion: fresh.version, acceptanceCriteria: fresh.content.acceptanceCriteria.map((one) => (one.done ? one : { ...one, done: true, ...(by ? { doneBy: by as EntityId } : {}), doneAt })) });
      fresh = await seam.entity(id);
    }
    await seam.commands.complete(id, { ...context(), expectedVersion: fresh.version, completerIds: by ? [by as EntityId] : [] });
    return before;
  });
}

/** Done leads back through open only. Points that were ticked with it are open again, and one that was added since stays. */
export async function unfinish(seam: Seam, was: Finished): Promise<void> {
  await seam.commands.work(was.id, { ...context(), status: 'open' });
  const open = new Set(was.points.filter((one) => !one.done).map((one) => one.id));
  if (open.size > 0) {
    await onFresh(async () => {
      const fresh = await seam.entity(was.id);
      if (fresh.content.kind !== 'task') return;
      await seam.commands.patchTask(was.id, { ...context(), expectedVersion: fresh.version, acceptanceCriteria: fresh.content.acceptanceCriteria.map((one) => {
        if (!open.has(one.id)) return one;
        const { doneBy: _by, doneAt: _at, ...rest } = one;
        return { ...rest, done: false };
      }) });
    });
  }
  if (was.status !== 'open' && was.status !== 'done' && was.status !== 'cancelled') await seam.commands.work(was.id, { ...context(), status: was.status });
}

/** All open sub-tasks, the deepest first. */
export async function openUnder(seam: Seam, id: EntityId, depth = 0): Promise<EntitySummary[]> {
  if (depth >= 8) return [];
  const out: EntitySummary[] = [];
  let cursor: string | undefined;
  do {
    const page = await seam.children(id, { limit: 100, ...(cursor ? { cursor } : {}) });
    for (const kid of page.items.filter((e) => e.kind === 'task' && !e.deletedAt)) { out.push(...await openUnder(seam, kid.id, depth + 1)); if (isOpen(kid)) out.push(kid); }
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return out;
}

const many = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
const called = (tasks: readonly { title: string }[]): string => (tasks.length === 1 ? `\u201c${tasks[0]!.title.length > 44 ? `${tasks[0]!.title.slice(0, 43).trimEnd()}\u2026` : tasks[0]!.title}\u201d` : many(tasks.length, 'task'));
const why = (error: unknown): string => String((error as { message?: string } | null)?.message ?? error);

export function useClear(data: GateData, by: string | null, changed: () => void): Clear {
  const { seam, nodeKey } = data;
  const store = asideOf(nodeKey);
  const [told, tell] = useState<Clear['told']>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef(changed);
  latest.current = changed;
  const run = useCallback(async (act: () => Promise<Clear['told']>, after?: () => unknown) => {
    setBusy(true);
    try { tell(await act()); } catch (error) { tell({ words: why(error), bad: true }); } finally { setBusy(false); latest.current(); void after?.(); }
  }, []);
  /* One after the other: a hundred at once would be a hundred answers the page waits for. What fails is said, and the rest goes on. */
  const each = async <T,>(tasks: readonly Clearable[], act: (task: Clearable) => Promise<T>): Promise<{ ok: { task: Clearable; got: T }[]; bad: string[] }> => {
    const ok: { task: Clearable; got: T }[] = [];
    const bad: string[] = [];
    for (const task of tasks) { try { ok.push({ task, got: await act(task) }); } catch (error) { bad.push(why(error)); } }
    return { ok, bad };
  };
  const also = (words: string, bad: readonly string[]): string => (bad.length === 0 ? words : `${words} ${bad.length === 1 ? bad[0] : `${bad.length} could not be: ${bad[0]}`}`.trim());
  const undoing = useCallback((act: () => Promise<unknown>, after?: () => unknown) => () => run(async () => { await act(); return null; }, after), [run]);

  const done = useCallback<Clear['done']>((tasks, { after, busyOn } = {}) => run(async () => {
    const was: Finished[] = [];
    let ticked = 0;
    let under = 0;
    const one = async (id: EntityId) => { const before = await finish(seam, id, by); if (before) { was.push(before); ticked += before.points.filter((p) => !p.done).length; } };
    const { ok, bad } = await each(tasks, async (task) => {
      const kids = (await openUnder(seam, task.id)).filter((kid) => !busyOn?.(kid.id) && !tasks.some((t) => t.id === kid.id));
      await one(task.id);
      for (const kid of kids) { await one(kid.id); under += 1; }
    });
    takeBack(store, ok.map(({ task }) => task.id));
    const with_ = [under > 0 ? many(under, 'sub-task') : '', ticked > 0 ? many(ticked, 'open point') : ''].filter(Boolean).join(' and ');
    const runs = ok.some(({ task }) => task.session && !isOver(task.session));
    return {
      words: also(ok.length === 0 ? '' : `${called(ok.map(({ task }) => task))} ${ok.length === 1 ? 'is' : 'are'} done${with_ ? `, with ${with_}` : ''}.${runs ? ' A session still runs on it.' : ''}`, bad), bad: ok.length === 0,
      undo: was.length > 0 ? undoing(async () => { for (const each_ of [...was].reverse()) await unfinish(seam, each_); }, after) : undefined,
    };
  }, after), [seam, by, run, store, undoing]);

  const archive = useCallback<Clear['archive']>((tasks, { after } = {}) => run(async () => {
    const { ok, bad } = await each(tasks, async (task) => {
      const kids = (await openUnder(seam, task.id)).length;
      await seam.commands.deleteEntity(task.id, context());
      setGone(store, [task.id], true);
      return kids;
    });
    const under = ok.reduce((sum, { got }) => sum + got, 0);
    const runs = ok.some(({ task }) => task.session && !isOver(task.session));
    return {
      words: also(ok.length === 0 ? '' : `${called(ok.map(({ task }) => task))} ${ok.length === 1 ? 'is' : 'are'} archived${under > 0 ? `, with ${many(under, 'open sub-task')}` : ''}.${runs ? ' A session still runs on it.' : ''}`, bad), bad: ok.length === 0,
      undo: ok.length > 0 ? undoing(async () => { for (const { task } of ok) { await seam.commands.restoreEntity(task.id, context()); setGone(store, [task.id], false); } }, after) : undefined,
    };
  }, after), [seam, run, store, undoing]);

  const later = useCallback<Clear['later']>((tasks) => {
    putLater(store, tasks);
    tell({ words: `${called(tasks)} ${tasks.length === 1 ? 'is' : 'are'} for later. ${tasks.length === 1 ? 'It comes' : 'They come'} back when something happens.`, undo: async () => { takeBack(store, tasks.map((one) => one.id)); tell(null); } });
  }, [store]);

  const back = useCallback<Clear['back']>((task, { after } = {}) => {
    if (store.getState().later[task.id]) { takeBack(store, [task.id]); return Promise.resolve(); }
    return run(async () => { await seam.commands.work(task.id, { ...context(), status: 'open' }); return { words: `${called([task])} is open again.` }; }, after);
  }, [seam, run, store]);

  return useMemo(() => ({ done, archive, later, back, told, busy, hush: () => tell(null) }), [done, archive, later, back, told, busy]);
}
