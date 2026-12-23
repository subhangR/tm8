/**
 * Search v1 — the two scheduler jobs that keep the index (DESIGN.md §8).
 *
 * `search.indexer` runs about once a second. A tick with an empty queue is one
 * indexed read and returns; a tick with work drains it in batches until its
 * time budget is spent, so a burst of writes is searchable within a second or
 * two and never holds the scheduler. When the queue is empty it queues the next
 * slice of the backfill, then hands the rest of the tick to the embedding
 * stage if the node has one.
 *
 * `search.maintenance` is the slow repair pass.
 *
 * Polling, not LISTEN/NOTIFY: the server's pool is transaction-scoped and a
 * listener would need a dedicated connection and its own reconnect logic to
 * save, at most, one second.
 */
import type { Db, DbClaims } from '../../db/types.js';
import { backfillStep, indexBatch, maintenance } from '../../search/indexer.js';
import type { JobContext, JobOutcome, ScheduledJob } from '../types.js';

export const SEARCH_INDEXER_JOB_NAME = 'search.indexer';
export const SEARCH_MAINTENANCE_JOB_NAME = 'search.maintenance';

/** Embeds a batch of passages that have no vector yet. Returns how many it stored. */
export type EmbedStage = (claims: DbClaims, signal: AbortSignal, budgetMs: number) => Promise<number>;

export interface SearchIndexerOptions {
  db: Db;
  claims: () => Promise<DbClaims>;
  intervalMs?: number;
  batchSize?: number;
  /** How long one tick may keep draining before it yields. */
  tickBudgetMs?: number;
  backfillBatch?: number;
  embed?: EmbedStage;
}

export async function runSearchIndexerTick(options: SearchIndexerOptions, signal: AbortSignal): Promise<JobOutcome> {
  const claims = await options.claims();
  const budget = options.tickBudgetMs ?? 4_000;
  const started = Date.now();
  const left = (): number => budget - (Date.now() - started);
  const totals = { indexed: 0, unchanged: 0, removed: 0, failed: 0, backfilled: 0, embedded: 0 };

  let queueEmpty = false;
  while (!signal.aborted && left() > 0) {
    const batch = await indexBatch(options.db, claims, options.batchSize ?? 50);
    totals.indexed += batch.indexed;
    totals.unchanged += batch.unchanged;
    totals.removed += batch.removed;
    totals.failed += batch.failed;
    if (batch.claimed === 0) {
      queueEmpty = true;
      break;
    }
  }

  if (queueEmpty && !signal.aborted) {
    const step = await backfillStep(options.db, claims, options.backfillBatch ?? 500);
    totals.backfilled = step.enqueued;
  }

  if (options.embed && !signal.aborted && left() > 250) {
    totals.embedded = await options.embed(claims, signal, left());
  }

  const affected = totals.indexed + totals.unchanged + totals.removed + totals.backfilled + totals.embedded;
  if (affected === 0 && totals.failed === 0) {
    return { skipped: true, reason: 'nothing queued' };
  }
  return { affected, detail: { ...totals } };
}

export function createSearchIndexerJob(options: SearchIndexerOptions): ScheduledJob {
  return {
    name: SEARCH_INDEXER_JOB_NAME,
    intervalMs: options.intervalMs ?? 1_000,
    runOnStart: true,
    quietSkips: true,
    timeoutMs: 60_000,
    async run(ctx: JobContext): Promise<JobOutcome> {
      return runSearchIndexerTick(options, ctx.signal);
    },
  };
}

export interface SearchMaintenanceOptions {
  db: Db;
  claims: () => Promise<DbClaims>;
  intervalMs?: number;
}

export function createSearchMaintenanceJob(options: SearchMaintenanceOptions): ScheduledJob {
  return {
    name: SEARCH_MAINTENANCE_JOB_NAME,
    intervalMs: options.intervalMs ?? 6 * 60 * 60_000,
    jitterRatio: 0.1,
    runOnStart: false,
    timeoutMs: 10 * 60_000,
    async run(ctx: JobContext): Promise<JobOutcome> {
      const result = await maintenance(options.db, await options.claims(), ctx.signal);
      const affected = result.requeued + result.dropped + result.retried + result.termsUpdated + result.termsRemoved;
      if (affected === 0) return { skipped: true, reason: 'index is consistent' };
      return { affected, detail: { ...result } };
    },
  };
}
