/**
 * THE RECORDER of the Observe dashboard (467): each start of tm8, a sample every 15 seconds, and each minute's requests.
 *
 * It must never cost a request anything. It has a database connection of its own, so it never stands in the queue the
 * requests wait in. It writes one small statement for each tick. And it keeps nothing back: what a tick could not write
 * is gone, because a database that is away for an hour must not find an hour of samples waiting in memory.
 */
import { oomKillObserved } from '@tm8/execution';

import type { Db, DbClaims } from '../db/types.js';
import type { JobOutcome, JobStatus, ScheduledJob } from '../scheduler/types.js';
import type { MachineReader } from './machine.js';
import type { RequestTotals } from './requests.js';

export const SAMPLE_EVERY_MS = 15_000;
const MINUTE_MS = 60_000;

/** How many processes the kernel has ended for memory. Null where it does not say. */
export interface MemoryKills {
  /** Of tm8's, since this run began. */
  readonly own: number | null;
  /** Of everything beside it too. Unlike the first, it goes on when tm8 starts again. */
  readonly above: number | null;
}

/** What the session hosts said when tm8 came up again (490), by session id. */
export interface HeldSessions {
  /** They went on. */
  readonly kept: readonly string[];
  /** They ended by themselves while tm8 was away. */
  readonly ended: readonly string[];
}

/** What can be seen of a start, and of the reason for it, from the process that started. */
export interface StartFacts {
  readonly at: Date;
  /** The commit that runs. Null when this is not a git checkout. */
  readonly build: string | null;
  readonly machineBootedAt: Date;
  readonly memoryKills: MemoryKills;
  /** Left out where there is no host: agents end with tm8 there. */
  readonly held?: HeldSessions;
}

/** tm8's own queues at this moment. */
export interface QueueReading {
  readonly dbInUse: number;
  readonly dbWaiting: number;
  readonly readsWaiting: number;
  readonly connections: number;
}

export interface TelemetryRecorderOptions {
  readonly db: Pick<Db, 'rpc' | 'query'>;
  /** What opens the doors of 467 and 468. Set where the server is put together (main.ts), like every job's. */
  readonly claims: DbClaims;
  /** `work_sessions.node_id` of this server's sessions. */
  readonly nodeId: string;
  readonly machine: Pick<MachineReader, 'read'>;
  readonly requests: RequestTotals;
  /** Never rejects. */
  readonly memoryKills: () => Promise<MemoryKills>;
  readonly queues: () => QueueReading;
  readonly jobs: () => readonly Pick<JobStatus, 'name' | 'runs' | 'failures' | 'lastRunAt' | 'lastError'>[];
}

const NOT_RECORDED_YET: JobOutcome = { skipped: true, reason: 'the start of this run is not recorded yet' };

export class TelemetryRecorder {
  private start: StartFacts | null = null;
  private startId: number | null = null;
  private longestWaitMs: number | null = null;
  /** `MemoryKills.own`, as last seen. */
  private ownKills: number | null = null;

  constructor(private readonly options: TelemetryRecorderOptions) {}

  /**
   * The boot is over, and the sessions it found dead are ended: they are part of what this restart cost. Never rejects.
   * When the database does not answer, the next tick tries again, with the moment tm8 really started.
   */
  async begin(start: StartFacts): Promise<void> {
    this.start = start;
    this.ownKills = start.memoryKills.own;
    await this.recorded(start).catch(() => undefined);
  }

  /**
   * Asked to stop. Never rejects: it must not hold up a shutdown. The system stops the whole of tm8 when it ends one of
   * its processes for memory, and that looks like any other request to stop, but for the count.
   */
  async stop(at: Date): Promise<void> {
    if (this.startId === null) return;
    const forMemory = oomKillObserved(this.ownKills, (await this.options.memoryKills()).own);
    await this.options.db.rpc(this.options.claims, 'record_telemetry_stop', [this.startId, at, forMemory]).catch(() => undefined);
  }

  /** How long the slowest event of one round can have waited (events/pump.ts). */
  noteEventWait(ms: number): void {
    this.longestWaitMs = Math.max(this.longestWaitMs ?? 0, ms);
  }

  /** Rejects when the database does not answer. What it had taken is dropped. */
  async tick(): Promise<JobOutcome> {
    const minutes = this.options.requests.take();
    const eventWait = this.longestWaitMs;
    this.longestWaitMs = null;
    if (this.start === null) return { skipped: true, reason: 'the boot is not over' };

    const machine = await this.options.machine.read();
    const queues = this.options.queues();
    const sample = {
      at: machine.at.toISOString(), cores: machine.cores, cpu_percent: machine.cpuPercent, load_1m: machine.load,
      memory_used: machine.memoryUsed, memory_total: machine.memoryTotal, swap_used: machine.swapUsed, swap_total: machine.swapTotal,
      waiting_percent: machine.waitingPercent, disk_used: machine.diskUsed, disk_total: machine.diskTotal,
      db_in_use: queues.dbInUse, db_waiting: queues.dbWaiting, reads_waiting: queues.readsWaiting, connections: queues.connections,
      event_delay_ms: eventWait,
    };
    // What has to outlive a restart goes with the minute: that is often enough.
    const kills = minutes.length === 0 ? null : await this.options.memoryKills();
    this.ownKills = kills?.own ?? this.ownKills;
    const withTheMinute = kills === null ? [null, null, null] : [
      JSON.stringify(minutes),
      JSON.stringify(Object.fromEntries(this.options.jobs().map((job) => [job.name, {
        runs: job.runs, failures: job.failures, lastRunAt: job.lastRunAt, lastRunFailed: job.lastError !== null,
      }]))),
      kills.above,
    ];
    await this.options.db.rpc(this.options.claims, 'record_telemetry',
      [await this.recorded(this.start), JSON.stringify(sample), ...withTheMinute]);
    return { affected: 1 + minutes.length };
  }

  /** Tokens and cost read since the last time (468). */
  async addUp(): Promise<JobOutcome> {
    if (this.startId === null) return NOT_RECORDED_YET;
    const { changed, skipped } = await this.options.db.rpc<{ changed: number; skipped: number }>(
      this.options.claims, 'add_up_telemetry_usage', [this.startId]);
    return { affected: changed, ...(skipped > 0 ? { reason: `${skipped} could not be added` } : {}) };
  }

  /** What is older than 14 days, folded (468). */
  async fold(): Promise<JobOutcome> {
    if (this.startId === null) return NOT_RECORDED_YET;
    return { affected: await this.options.db.rpc<number>(this.options.claims, 'fold_telemetry', []) };
  }

  /** The row of this run in `telemetry_starts`. */
  private async recorded(start: StartFacts): Promise<number> {
    if (this.startId !== null) return this.startId;
    // Asked before it is used: the database client writes a line for every function it does not find.
    const [tables] = await this.options.db.query<{ there: boolean }>(
      this.options.claims, `select to_regclass('public.telemetry_starts') is not null as there`);
    if (!tables?.there) throw new Error('this database has no tables for telemetry yet (467 to 469)');
    this.startId = await this.options.db.rpc<number>(this.options.claims, 'record_telemetry_start', [
      this.options.nodeId, start.at, start.build, start.machineBootedAt, start.memoryKills.above,
      ...(start.held ? [start.held.kept, start.held.ended] : [])]);
    return this.startId;
  }
}

/** Its three jobs, on the one scheduler. No jitter for the samples: they are evenly spaced, or they are not samples. */
export function telemetryJobs(recorder: TelemetryRecorder): ScheduledJob[] {
  return [
    { name: 'telemetry.recorder', intervalMs: SAMPLE_EVERY_MS, jitterRatio: 0, quiet: true, timeoutMs: MINUTE_MS, run: () => recorder.tick() },
    { name: 'telemetry.totals', intervalMs: MINUTE_MS, quiet: true, run: () => recorder.addUp() },
    { name: 'retention.telemetry', intervalMs: 60 * MINUTE_MS, quiet: true, run: () => recorder.fold() },
  ];
}
