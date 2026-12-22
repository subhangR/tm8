/**
 * THE RECORDER of the Observe dashboard (467): each start of tm8, a sample every 15 seconds, and each minute's requests.
 *
 * It must never cost a request anything. It has a database connection of its own, so it never stands in the queue the
 * requests wait in. It writes one small statement for each tick. And it keeps nothing back: what a tick could not write
 * is gone, because a database that is away for an hour must not find an hour of samples waiting in memory.
 */
import type { Db, DbClaims } from '../db/types.js';
import type { JobOutcome, JobStatus, ScheduledJob } from '../scheduler/types.js';
import type { MachineReader } from './machine.js';
import type { RequestTotals } from './requests.js';

export const SAMPLE_EVERY_MS = 15_000;
const MINUTE_MS = 60_000;

/** What can be seen of a start, and of the reason for it, from the process that started. */
export interface StartFacts {
  readonly at: Date;
  /** The commit that runs. Null when this is not a git checkout. */
  readonly build: string | null;
  readonly machineBootedAt: Date;
  /** How many processes of tm8's the kernel has ended for memory. Null when it does not say. */
  readonly memoryKills: number | null;
}

/** tm8's own queues at this moment. */
export interface QueueReading {
  readonly dbInUse: number;
  readonly dbWaiting: number;
  readonly readsWaiting: number;
  readonly connections: number;
}

export interface TelemetryRecorderOptions {
  readonly db: Pick<Db, 'rpc'>;
  /** What opens the doors of 467 and 468. Set where the server is put together (main.ts), like every job's. */
  readonly claims: DbClaims;
  /** `work_sessions.node_id` of this server's sessions. */
  readonly nodeId: string;
  readonly machine: Pick<MachineReader, 'read'>;
  readonly requests: RequestTotals;
  readonly memoryKills: () => Promise<number | null>;
  readonly queues: () => QueueReading;
  readonly jobs: () => readonly Pick<JobStatus, 'name' | 'runs' | 'failures' | 'lastRunAt' | 'lastError'>[];
}

export class TelemetryRecorder {
  private start: StartFacts | null = null;
  private startId: number | null = null;
  private longestWaitMs: number | null = null;

  constructor(private readonly options: TelemetryRecorderOptions) {}

  /**
   * The boot is over, and the sessions it found dead are ended: they are part of what this restart cost. Never rejects.
   * When the database does not answer, the next tick tries again, with the moment tm8 really started.
   */
  async begin(start: StartFacts): Promise<void> {
    this.start = start;
    await this.recorded(start).catch(() => undefined);
  }

  /** Asked to stop. Never rejects: it must not hold up a shutdown. */
  async stop(at: Date): Promise<void> {
    if (this.startId === null) return;
    await this.options.db.rpc(this.options.claims, 'record_telemetry_stop', [this.startId, at]).catch(() => undefined);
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
    const withTheMinute = minutes.length === 0 ? [null, null, null] : [
      JSON.stringify(minutes),
      JSON.stringify(Object.fromEntries(this.options.jobs().map((job) => [job.name, {
        runs: job.runs, failures: job.failures, lastRunAt: job.lastRunAt, lastRunFailed: job.lastError !== null,
      }]))),
      await this.options.memoryKills(),
    ];
    await this.options.db.rpc(this.options.claims, 'record_telemetry',
      [await this.recorded(this.start), JSON.stringify(sample), ...withTheMinute]);
    return { affected: 1 + minutes.length };
  }

  /** Tokens and cost read since the last time (468). */
  addUp(): Promise<number> {
    return this.options.db.rpc<number>(this.options.claims, 'add_up_telemetry_usage', []);
  }

  /** What is older than 14 days, folded (468). */
  fold(): Promise<number> {
    return this.options.db.rpc<number>(this.options.claims, 'fold_telemetry', []);
  }

  /** The row of this run in `telemetry_starts`. */
  private async recorded(start: StartFacts): Promise<number> {
    this.startId ??= await this.options.db.rpc<number>(this.options.claims, 'record_telemetry_start', [
      this.options.nodeId, start.at, start.build, start.machineBootedAt, start.memoryKills]);
    return this.startId;
  }
}

/** Its three jobs, on the one scheduler. No jitter for the samples: they are evenly spaced, or they are not samples. */
export function telemetryJobs(recorder: TelemetryRecorder): ScheduledJob[] {
  return [
    { name: 'telemetry.recorder', intervalMs: SAMPLE_EVERY_MS, jitterRatio: 0, quiet: true, timeoutMs: MINUTE_MS, run: () => recorder.tick() },
    { name: 'telemetry.totals', intervalMs: MINUTE_MS, quiet: true, run: async () => ({ affected: await recorder.addUp() }) },
    { name: 'retention.telemetry', intervalMs: 60 * MINUTE_MS, quiet: true, run: async () => ({ affected: await recorder.fold() }) },
  ];
}
