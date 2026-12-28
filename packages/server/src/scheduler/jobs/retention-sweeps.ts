/**
 * What `retention.workspace-events` and `retention.snapshot-prune` do (migration 499).
 *
 * Both delete in short transactions and stop after `TICK_BUDGET_MS`, so a first run
 * on a large table goes on over many ticks. A trim makes room inside the table; the
 * file on disk gets smaller only with a VACUUM FULL.
 */

import type { Db, DbClaims } from '../../db/types.js';
import type { JobContext, JobOutcome } from '../types.js';
import type { RetentionJobOptions } from './retention.js';

export const EVENT_RETENTION_DAYS_DEFAULT = 30;
export const VERSION_RETENTION_DAYS_DEFAULT = 90;

const TICK_BUDGET_MS = 2 * 60_000;
const EVENT_BATCH = 5000;

export interface RetentionSweepOptions {
  db: Pick<Db, 'rpc'>;
  /** Node-owner claims: both doors are for the node admin. */
  claims: () => Promise<DbClaims>;
  /** 0 keeps every event. */
  eventDays?: number;
  /** 0 keeps every version. */
  versionDays?: number;
}

export function createRetentionSweeps(options: RetentionSweepOptions): NonNullable<RetentionJobOptions['sweeps']> {
  const eventDays = options.eventDays ?? EVENT_RETENTION_DAYS_DEFAULT;
  const versionDays = options.versionDays ?? VERSION_RETENTION_DAYS_DEFAULT;
  const running = (ctx: JobContext, until: number) => !ctx.signal.aborted && Date.now() < until;

  return {
    'retention.workspace-events': async (ctx): Promise<JobOutcome> => {
      if (eventDays === 0) return { skipped: true, reason: 'TM8_EVENT_RETENTION_DAYS=0 keeps every event' };
      const claims = await options.claims();
      const until = Date.now() + TICK_BUDGET_MS;
      let affected = 0;
      let last: number;
      do {
        last = await options.db.rpc<number>(claims, 'public.prune_workspace_events', [`${String(eventDays)} days`, EVENT_BATCH]);
        affected += last;
      } while (last === EVENT_BATCH && running(ctx, until));
      return { affected, detail: { retentionDays: eventDays, done: last < EVENT_BATCH } };
    },
    'retention.snapshot-prune': async (ctx): Promise<JobOutcome> => {
      if (versionDays === 0) return { skipped: true, reason: 'TM8_VERSION_RETENTION_DAYS=0 keeps every version' };
      const claims = await options.claims();
      const until = Date.now() + TICK_BUDGET_MS;
      let affected = 0;
      let step: { removed: number; after: string | null; done: boolean } = { removed: 0, after: null, done: false };
      do {
        step = await options.db.rpc<typeof step>(claims, 'public.prune_entity_versions', [`${String(versionDays)} days`, step.after]);
        affected += step.removed;
      } while (!step.done && running(ctx, until));
      return { affected, detail: { retentionDays: versionDays, done: step.done } };
    },
  };
}
