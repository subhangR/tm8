/** The indexer's answers to a busy database, with no database: what it counts and what it lets pass. */
import { describe, expect, it } from 'vitest';

import type { Db, DbClaims } from '../../src/db/types.js';
import { backfillStep, indexBatch, maintenance } from '../../src/search/indexer.js';

const claims = {} as DbClaims;

/** A database that answers each door from a table, or throws what the table holds. */
function fakeDb(doors: Record<string, unknown>): { db: Db; calls: string[] } {
  const calls: string[] = [];
  const db = {
    async rpc(_claims: DbClaims, fn: string): Promise<unknown> {
      calls.push(fn);
      const answer = doors[fn];
      if (answer instanceof Error) throw answer;
      return answer ?? null;
    },
  } as unknown as Db;
  return { db, calls };
}

const lockTimeout = (): Error => Object.assign(new Error('canceling statement due to lock timeout'), {
  code: 'upstream_unavailable', details: { sqlstate: '55P03' },
});

describe('the indexer and a busy database', () => {
  it('counts a claim a newer write overtook as stale, not as indexed or failed', async () => {
    const { db, calls } = fakeDb({
      'public.search_claim': [{ entityId: 'e1', seq: 3, hash: null, source: null }],
      'public.search_apply': { stale: true },
    });
    expect(await indexBatch(db, claims)).toEqual({ claimed: 1, indexed: 0, unchanged: 0, removed: 0, failed: 0, stale: 1 });
    expect(calls).toEqual(['public.search_claim', 'public.search_apply']);
  });

  it('counts an entity with nothing to index as removed when its claim held', async () => {
    const { db } = fakeDb({
      'public.search_claim': [{ entityId: 'e1', seq: 3, hash: null, source: null }],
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
    expect(calls).toEqual(['public.search_reconcile']);
  });

  it('does not swallow any other failure of those two doors', async () => {
    const broken = Object.assign(new Error('permission denied'), { details: { sqlstate: '42501' } });
    await expect(backfillStep(fakeDb({ 'public.search_backfill': broken }).db, claims)).rejects.toThrow('permission denied');
    await expect(maintenance(fakeDb({ 'public.search_reconcile': broken }).db, claims)).rejects.toThrow('permission denied');
  });
});
