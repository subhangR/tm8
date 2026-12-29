/** The indexer's answers to a busy database, with no database: what it counts and what it lets pass. */
import { describe, expect, it } from 'vitest';

import type { Db, DbClaims } from '../../src/db/types.js';
import { backfillStep, indexBatch, maintenance, recountFlagged } from '../../src/search/indexer.js';
import { createSearchMaintenanceJob, runSearchIndexerTick } from '../../src/scheduler/jobs/search-indexer.js';
import type { JobContext } from '../../src/scheduler/types.js';

const claims = {} as DbClaims;

/** A database that answers each door from a table (or a function of its arguments), or throws what comes out of it. */
function fakeDb(doors: Record<string, unknown>): { db: Db; calls: string[] } {
  const calls: string[] = [];
  const rpc = async (fn: string, args: readonly unknown[] = []): Promise<unknown> => {
    calls.push(fn);
    const door = doors[fn];
    const answer = typeof door === 'function' ? (door as (...a: readonly unknown[]) => unknown)(...args) : door;
    if (answer instanceof Error) throw answer;
    return answer ?? null;
  };
  const db = {
    rpc: (_claims: DbClaims, fn: string, args?: readonly unknown[]) => rpc(fn, args),
    tx: (_claims: DbClaims, work: (q: unknown) => Promise<unknown>) => work({ rpc, query: async () => [] }),
  } as unknown as Db;
  return { db, calls };
}

const lockTimeout = (): Error => Object.assign(new Error('canceling statement due to lock timeout'), {
  code: 'upstream_unavailable', details: { sqlstate: '55P03' },
});

const statementTimeout = (): Error => Object.assign(new Error('too busy'), {
  code: 'upstream_unavailable', details: { sqlstate: '57014' },
});

describe('a Space too large to recount between two batches', () => {
  const recount = (spaceId: unknown): unknown => (spaceId === 'large' ? statementTimeout() : { updated: 1, removed: 2 });

  it('is left to the repair pass, and costs the others nothing', async () => {
    const { db } = fakeDb({ 'public.search_recount_due': ['large', 'small'], 'public.search_recount_terms': recount });
    expect(await recountFlagged(db, claims)).toEqual({ spaces: ['small'], tooLarge: ['large'], termsUpdated: 1, termsRemoved: 2 });
    const all = fakeDb({ 'public.search_reconcile': { spaces: ['large', 'small'] }, 'public.search_recount_terms': recount });
    expect(await maintenance(all.db, claims)).toMatchObject({ spaces: 1, termsUpdated: 1, termsRemoved: 2 });
  });

  it('comes first in the repair pass when it lost content; the pass runs an hour after the start and then every six', async () => {
    const order: unknown[] = [];
    const doors = {
      'public.search_reconcile': { spaces: ['a', 'b', 'c'] }, 'public.search_recount_due': ['c'],
      'public.search_recount_terms': (spaceId: unknown) => { order.push(spaceId); return {}; },
    };
    const job = createSearchMaintenanceJob({ db: fakeDb(doors).db, claims: async () => claims });
    const context = { signal: new AbortController().signal } as JobContext;
    expect(job).toMatchObject({ intervalMs: 60 * 60_000, runOnStart: false });
    const recounted: number[] = [];
    for (let hour = 1; hour <= 8; hour += 1) {
      await job.run(context);
      if (order.length > 0) recounted.push(hour);
      if (order.length > 0) expect(order.splice(0)).toEqual(['c', 'a', 'b']);
    }
    expect(recounted).toEqual([1, 7]);
  });

  it('is tried once by the job, not once a minute', async () => {
    const asked: unknown[] = [];
    const { db, calls } = fakeDb({
      'public.search_backfill': { done: true },
      'public.search_recount_due': (_limit: unknown, skip: unknown) => { asked.push(skip); return skip === null ? ['large'] : []; },
      'public.search_recount_terms': recount,
    });
    const options = { db, claims: async () => claims, recounted: new Map<string, number>(), recountGapMs: 0 };
    for (let tick = 0; tick < 3; tick += 1) await runSearchIndexerTick(options, new AbortController().signal);
    expect(asked).toEqual([null, ['large'], ['large']]);
    expect(calls.filter((fn) => fn === 'public.search_recount_terms')).toHaveLength(1);
  });

  it('does not hide any other failure of a recount', async () => {
    const { db } = fakeDb({ 'public.search_recount_due': ['a'], 'public.search_recount_terms': new Error('broken') });
    await expect(recountFlagged(db, claims)).rejects.toThrow('broken');
  });
});

describe('the indexer and a busy database', () => {
  it('counts a claim a newer write overtook as stale, not as indexed or failed', async () => {
    const { db, calls } = fakeDb({
      'public.search_claim': [{ entityId: 'e1', seq: 3, hash: null }],
      'public.search_apply': { stale: true },
    });
    expect(await indexBatch(db, claims)).toEqual({ claimed: 1, indexed: 0, unchanged: 0, removed: 0, failed: 0, stale: 1 });
    expect(calls).toEqual(['public.search_claim', 'public.search_read', 'public.search_apply']);
  });

  it('counts an entity with nothing to index as removed when its claim held', async () => {
    const { db } = fakeDb({
      'public.search_claim': [{ entityId: 'e1', seq: 3, hash: null }],
      'public.search_apply': { removed: true },
    });
    expect(await indexBatch(db, claims)).toMatchObject({ removed: 1, stale: 0, failed: 0 });
  });

  it('lets a lock timeout on the backfill pass: the next tick asks again', async () => {
    const { db } = fakeDb({ 'public.search_backfill': lockTimeout() });
    expect(await backfillStep(db, claims)).toEqual({ done: false, enqueued: 0 });
  });

  it('lets a lock timeout on the repair pass, and recounts nothing', async () => {
    const { db, calls } = fakeDb({ 'public.search_reconcile': lockTimeout() });
    expect(await maintenance(db, claims)).toEqual({ requeued: 0, dropped: 0, retried: 0, termsUpdated: 0, termsRemoved: 0, spaces: 0 });
    expect(calls).toEqual(['public.search_reconcile', 'public.search_recount_due']);
  });

  it('does not swallow any other failure of those two doors', async () => {
    const broken = Object.assign(new Error('permission denied'), { details: { sqlstate: '42501' } });
    await expect(backfillStep(fakeDb({ 'public.search_backfill': broken }).db, claims)).rejects.toThrow('permission denied');
    await expect(maintenance(fakeDb({ 'public.search_reconcile': broken }).db, claims)).rejects.toThrow('permission denied');
  });
});
