/**
 * Telemetry, put together: what main.ts plugs into the server, the event pump and the scheduler.
 *
 * Built only for a process that owns its lifetime and runs background jobs. Without it nothing is counted, and the
 * reads say "not recorded".
 */
import { execFile } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';

import { readOomKillCount, readOomKillCountAbove } from '@tm8/execution';

import { REPO_ROOT } from '../configs/locate.js';
import { createDb } from '../db/index.js';
import { HostMetricsSampler } from '../node-metrics/host-metrics.js';
import type { ScheduledJob } from '../scheduler/types.js';
import { MachineReader } from './machine.js';
import { TelemetryRecorder, telemetryJobs, type HeldSessions, type MemoryKills, type TelemetryRecorderOptions } from './recorder.js';
import { RequestTotals, outcomeOf } from './requests.js';
import { ServerWatch, copyStatusFile } from './warnings.js';

export interface Telemetry {
  /** One catalog operation was answered. `error` is what its handler threw, undefined when it did not. */
  onAnswered(tookMs: number, error: unknown): void;
  /** One round of sending events is over: none of them waited longer than this. */
  onEventRound(longestWaitMs: number): void;
  readonly jobs: readonly ScheduledJob[];
  /** The boot is over. `held`: what the session hosts said, where there are any (490). Never rejects. */
  begin(at: Date, held?: HeldSessions): Promise<void>;
  /** Asked to stop. Bounded, and never rejects. */
  stop(at: Date): Promise<void>;
  close(): Promise<void>;
}

/** A shutdown has other things to do than to wait for a database that is away. */
const STOP_BOUND_MS = 2_000;

export function createTelemetry(options: {
  readonly databaseUrl: string;
  readonly dataDir: string;
} & Pick<TelemetryRecorderOptions, 'claims' | 'nodeId' | 'queues' | 'jobs'>): Telemetry {
  // ONE connection, and its own: a sample never stands in the queue a request waits in, and is still taken when that
  // queue is full. The first totals go through all the history there is, hence the longer limit.
  const db = createDb(options.databaseUrl, { max: 1, statementTimeoutMillis: 60_000, idleTimeoutMillis: 60_000 });
  const requests = new RequestTotals();
  const recorder = new TelemetryRecorder({
    db, requests, claims: options.claims, nodeId: options.nodeId, queues: options.queues, jobs: options.jobs,
    memoryKills: readMemoryKills,
    machine: new MachineReader({ sampler: new HostMetricsSampler({ dataDir: options.dataDir }) }),
  });
  let stopping: Promise<void> | undefined;
  const watch = new ServerWatch({ db, claims: options.claims, nodeId: options.nodeId, dataDir: options.dataDir, copyStatus: copyStatusFile() });
  return {
    onAnswered: (tookMs, error) => requests.record(tookMs, outcomeOf(error)),
    onEventRound: (longestWaitMs) => recorder.noteEventWait(longestWaitMs),
    jobs: [...telemetryJobs(recorder), { name: 'telemetry.warnings', intervalMs: 60_000, quiet: true, run: () => watch.look() }],
    async begin(at, held) {
      const [build, memoryKills] = await Promise.all([readBuild(REPO_ROOT), readMemoryKills()]);
      await recorder.begin({
        at, build, memoryKills, machineBootedAt: new Date(Date.now() - os.uptime() * 1000), held,
      });
    },
    stop(at) {
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<void>((resolve) => { timer = setTimeout(resolve, STOP_BOUND_MS).unref(); });
      return stopping = Promise.race([recorder.stop(at), late]).finally(() => { clearTimeout(timer); });
    },
    async close() {
      await stopping; // The listener can close, and the recorder with it, while that word is on its way.
      await db.end().catch(() => undefined);
    },
  };
}

async function readMemoryKills(): Promise<MemoryKills> {
  const [own, above] = await Promise.all([readOomKillCount(), readOomKillCountAbove()]);
  return { own, above };
}

/**
 * The commit this server runs, which is how a deploy is told from a restart. A deployed checkout belongs to root, and
 * git refuses another user's checkout unless it is named. Null where there is no checkout (the desktop app).
 */
export async function readBuild(root: string): Promise<string | null> {
  try {
    const { stdout } = await promisify(execFile)('git', ['-c', `safe.directory=${root}`, '-C', root, 'rev-parse', 'HEAD'], { timeout: 5_000 });
    return stdout.trim();
  } catch {
    return null;
  }
}
