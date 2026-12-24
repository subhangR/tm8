/**
 * WHAT TM8 HAS TAKEN IS CARRIED OUT (491). A message waits in the database until its typing begins, and a launch until its
 * agent does: through a restart, however tm8 ended, and for as long as a host is silent.
 */
import type { Db } from '../db/types.js';
import type { WaitingMessage, WaitingMessages } from '../facade/services/w2/execution.js';
import type { ScheduledJob } from '../scheduler/types.js';
import { WORKER } from './job.js';

const EVERY_MS = 5_000;

export function waitingMessages(db: Pick<Db, 'rpc'>, nodeId: string): WaitingMessages {
  return {
    nodeId,
    settleInterrupted: () => db.rpc<number>(WORKER, 'settle_interrupted_deliveries', [nodeId]),
    next: (busy) => db.rpc<WaitingMessage[]>(WORKER, 'next_waiting_messages', [nodeId, [...busy]]),
  };
}

/** A new message is typed at once, and so is what waits for an agent that begins. This is for the rest: a host that is back, or the database. */
export function createTypeWaitingJob(typeWaiting: () => Promise<void>): ScheduledJob {
  return { name: 'messages.type-waiting', intervalMs: EVERY_MS, runOnStart: true, quiet: true, run: () => typeWaiting() };
}

/** Whom a former tm8 was asked to start and did not get to (`SpawnService.takeUpLaunches`). */
export function createTakeUpLaunchesJob(takeUp: () => Promise<number>): ScheduledJob {
  return {
    name: 'execution.take-up-launches', intervalMs: EVERY_MS, runOnStart: true, quietSkips: true,
    async run() {
      const begun = await takeUp();
      return begun > 0 ? { affected: begun } : { skipped: true, reason: 'nobody waits for a start' };
    },
  };
}
