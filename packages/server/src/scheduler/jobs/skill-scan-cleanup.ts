/**
 * Removes what skill scans wrote before migration 498 while nothing had changed:
 * versions, activities and events of a file that was only looked at again.
 *
 * One pass over the skills, in steps of one short transaction
 * (`public.clean_skill_scan_leftovers`). A tick works for `tickBudgetMs` and then
 * leaves the disk to others until the next one. The place it reached is kept in
 * memory: after a restart the pass begins again and finds the skills it has done
 * clean. After one full pass there is nothing left to do, because 498 also stopped
 * the scans from writing it.
 */

import type { Db, DbClaims } from '../../db/types.js';
import type { JobContext, JobOutcome, ScheduledJob } from '../types.js';

export const SKILL_SCAN_CLEANUP_JOB_NAME = 'skills.scan-cleanup';

export interface SkillScanCleanupOptions {
  db: Pick<Db, 'rpc'>;
  /** Node-owner claims — the door is node-admin only. */
  claims: () => Promise<DbClaims>;
  /** Versions, and then activities, per transaction. */
  batchSize?: number;
  tickBudgetMs?: number;
}

interface CleanupStep {
  skillId: string;
  versions: number;
  activity: number;
  events: number;
  more: boolean;
}

export function createSkillScanCleanupJob(options: SkillScanCleanupOptions): ScheduledJob {
  let after: string | null = null;
  let finished = false;
  return {
    name: SKILL_SCAN_CLEANUP_JOB_NAME,
    intervalMs: 2 * 60_000,
    jitterRatio: 0.1,
    timeoutMs: 5 * 60_000,
    quietSkips: true,
    async run(ctx: JobContext): Promise<JobOutcome> {
      if (finished) return { skipped: true, reason: 'every skill is clean' };
      const claims = await options.claims();
      const removed = { versions: 0, activity: 0, events: 0 };
      const until = Date.now() + (options.tickBudgetMs ?? 60_000);
      do {
        const step: CleanupStep | null = await options.db.rpc<CleanupStep | null>(
          claims, 'public.clean_skill_scan_leftovers', [after, options.batchSize ?? 1000]);
        if (step === null) {
          finished = true;
          break;
        }
        removed.versions += step.versions;
        removed.activity += step.activity;
        removed.events += step.events;
        if (!step.more) after = step.skillId;
      } while (!ctx.signal.aborted && Date.now() < until);
      return { affected: removed.versions + removed.activity + removed.events, detail: { ...removed, finished } };
    },
  };
}
