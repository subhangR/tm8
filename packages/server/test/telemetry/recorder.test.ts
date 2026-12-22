/**
 * The recorder: what it writes on each tick, and that a database that is away costs numbers and nothing else.
 */
import { describe, expect, it, vi } from 'vitest';

import type { DbClaims } from '../../src/db/types.js';
import { Scheduler } from '../../src/scheduler/index.js';
import type { SidecarLogger } from '../../src/sidecar/log.js';
import { TelemetryRecorder, telemetryJobs } from '../../src/telemetry/recorder.js';
import { RequestTotals } from '../../src/telemetry/requests.js';

const T0 = Date.UTC(2026, 11, 22, 11, 0, 0);
const START = { at: new Date(T0), build: 'abc1234', machineBootedAt: new Date(T0 - 86_400_000), memoryKills: 2 };

function setup() {
  let now = T0;
  let away = false;
  const calls: { door: string; args: unknown[]; claims: DbClaims }[] = [];
  const db = {
    rpc: vi.fn(async (claims: DbClaims, door: string, args: readonly unknown[] = []) => {
      if (away) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
      calls.push({ door, args: [...args], claims });
      return door === 'record_telemetry_start' ? 7 : 3;
    }),
  };
  const requests = new RequestTotals(() => now);
  const recorder = new TelemetryRecorder({
    db: db as never, claims: { backgroundJob: 'telemetry' }, nodeId: 'node', requests,
    machine: { read: async () => ({ at: new Date(now), cores: 8, cpuPercent: 50, load: 9, memoryUsed: 5, memoryTotal: 10, swapUsed: null,
      swapTotal: null, waitingPercent: null, diskUsed: 1, diskTotal: 2 }) },
    memoryKills: async () => 3,
    queues: () => ({ dbInUse: 4, dbWaiting: 1, readsWaiting: 2, connections: 6 }),
    jobs: () => [{ name: 'loops.execute-due', runs: 5, failures: 1, lastRunAt: '2026-12-22T10:59:00.000Z', lastError: 'GET /secret failed' }],
  });
  const written = (door: string) => calls.filter((c) => c.door === door).map((c) => c.args.map((a) => (typeof a === 'string' && /^[[{]/.test(a) ? JSON.parse(a) : a)));
  return { recorder, requests, db, calls, written, move: (seconds: number) => { now = T0 + seconds * 1000; }, away: (is: boolean) => { away = is; } };
}

describe('what a tick writes', () => {
  it('records the start once, with the claim it was given', async () => {
    const { recorder, written, calls } = setup();
    await recorder.begin(START);
    await recorder.tick();
    expect(written('record_telemetry_start')).toEqual([['node', START.at, 'abc1234', START.machineBootedAt, 2]]);
    expect(calls.map((c) => c.claims)).toEqual(calls.map(() => ({ backgroundJob: 'telemetry' })));
  });

  it('writes a sample every time, and the minute, the jobs and the kills for memory when the minute is over', async () => {
    const { recorder, requests, written, move } = setup();
    await recorder.begin(START);
    requests.record(12, 'answered');
    recorder.noteEventWait(1_020);
    recorder.noteEventWait(1_300);
    move(15);
    await recorder.tick();
    move(60);
    await recorder.tick();
    const [first, second] = written('record_telemetry');
    expect(first).toEqual([7, { at: '2026-12-22T11:00:15.000Z', cores: 8, cpu_percent: 50, load_1m: 9, memory_used: 5, memory_total: 10,
      swap_used: null, swap_total: null, waiting_percent: null, disk_used: 1, disk_total: 2,
      db_in_use: 4, db_waiting: 1, reads_waiting: 2, connections: 6, event_delay_ms: 1_300 }, null, null, null]);
    expect(second![1]).toMatchObject({ event_delay_ms: null });
    expect(second![2]).toEqual([expect.objectContaining({ at: '2026-12-22T11:00:00.000Z', answered: 1 })]);
    expect(second![3]).toEqual({ 'loops.execute-due': { runs: 5, failures: 1, lastRunAt: '2026-12-22T10:59:00.000Z', lastRunFailed: true } });
    expect(second![4]).toBe(3);
    expect(JSON.stringify(second), 'the message of an error stays where it is').not.toContain('secret');
  });

  it('waits for the boot to be over: sessions it found dead are part of the start', async () => {
    const { recorder, calls } = setup();
    expect(await recorder.tick()).toMatchObject({ skipped: true });
    expect(calls).toEqual([]);
  });

  it('says when it was asked to stop', async () => {
    const { recorder, written } = setup();
    await recorder.begin(START);
    await recorder.stop(new Date(T0 + 5_000));
    expect(written('record_telemetry_stop')).toEqual([[7, new Date(T0 + 5_000)]]);
  });
});

describe('when the database is away', () => {
  it('does not stop the boot or the shutdown, and records the start when it is back', async () => {
    const { recorder, written, away, move } = setup();
    away(true);
    await recorder.begin(START);
    await recorder.stop(new Date());
    await expect(recorder.tick()).rejects.toThrow('ECONNREFUSED');
    away(false);
    move(30);
    await recorder.tick();
    // With the moment it really started.
    expect(written('record_telemetry_start')[0]![1]).toEqual(START.at);
  });

  it('drops what it could not write: nothing waits in memory for a database', async () => {
    const { recorder, requests, written, away, move } = setup();
    await recorder.begin(START);
    away(true);
    requests.record(12, 'answered');
    move(60);
    await expect(recorder.tick()).rejects.toThrow();
    away(false);
    move(75);
    await recorder.tick();
    expect(written('record_telemetry')).toHaveLength(1);
    expect(written('record_telemetry')[0]![2]).toBeNull();
  });

  it('says so once, and once more when it works again', async () => {
    const { recorder, away } = setup();
    const lines: string[] = [];
    const log = (level: string) => (message: string) => { lines.push(`${level} ${message}`); };
    const logger = { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') } as unknown as SidecarLogger;
    const scheduler = new Scheduler({ logger }).registerAll(telemetryJobs(recorder));
    await recorder.begin(START);
    for (const is of [false, false, true, true, true, false, false]) { away(is); await scheduler.runNow('telemetry.recorder'); }
    expect(lines.map((line) => line.split(' (')[0])).toEqual([
      'error job "telemetry.recorder" FAILED', 'info job "telemetry.recorder" works again']);
    expect(scheduler.status().jobs.find((job) => job.name === 'telemetry.recorder')).toMatchObject({ runs: 7, failures: 3, lastError: null });
  });
});

it('runs on the scheduler there is: samples every 15 seconds, totals every minute, folding every hour', async () => {
  const { recorder, written, calls } = setup();
  const jobs = telemetryJobs(recorder);
  expect(jobs.map((job) => [job.name, job.intervalMs])).toEqual([
    ['telemetry.recorder', 15_000], ['telemetry.totals', 60_000], ['retention.telemetry', 3_600_000]]);
  const scheduler = new Scheduler({ logger: { debug() {}, info() {}, warn() {}, error() {} } as unknown as SidecarLogger }).registerAll(jobs);
  expect(await scheduler.runNow('telemetry.totals')).toEqual({ affected: 3 });
  expect(await scheduler.runNow('retention.telemetry')).toEqual({ affected: 3 });
  expect(calls.map((c) => c.door)).toEqual(['add_up_telemetry_usage', 'fold_telemetry']);
  expect(written('record_telemetry')).toEqual([]);
});
