import { describe, expect, it } from 'vitest';
import {
  TELEMETRY_ALERTS,
  TELEMETRY_RESULTS,
  TelemetryAlertListSchema,
  TelemetryMachineSchema,
  TelemetryNumberSchema,
  TelemetryPeriodQuerySchema,
  TelemetryServerSchema,
  TelemetrySessionDetailSchema,
  TelemetrySessionSchema,
  TelemetrySessionsQuerySchema,
  type TelemetryMachine,
  type TelemetrySession,
} from '../src/index.js';

const SPACE = '01a00000-0000-7000-8000-000000000001';
const SESSION = '01a00000-0000-7000-8000-000000000002';
const NOW = '2026-12-22T11:21:00.000Z';

const machine: TelemetryMachine = {
  at: NOW, cores: 8,
  cpuPercent: { value: 61.2, missing: null },
  load: { value: 8.9, missing: null },
  memoryUsedBytes: { value: 17_000_000_000, missing: null },
  memoryTotalBytes: { value: 33_000_000_000, missing: null },
  swapUsedBytes: { value: null, missing: 'not_recorded' },
  swapTotalBytes: { value: null, missing: 'not_recorded' },
  waitingPercent: { value: null, missing: 'not_recorded' },
  diskUsedBytes: { value: 150_000_000_000, missing: null },
  diskTotalBytes: { value: 154_000_000_000, missing: null },
};

const session: TelemetrySession = {
  id: SESSION, spaceId: SPACE, title: 'Security architecture',
  work: { kind: 'project', id: SPACE, name: 'ADMP app' },
  teammate: null, model: 'claude-opus-5-5[1m]',
  startedAt: NOW, endedAt: null, result: 'live', endedKind: null, signal: null,
  contextTokens: { value: null, missing: 'not_recorded' },
  contextWindow: { value: null, missing: 'not_reported' },
  costUsd: { value: null, missing: 'not_reported' },
};

describe('telemetry: a number, or the reason there is none', () => {
  it('takes a number without a reason, and zero is a number', () => {
    expect(TelemetryNumberSchema.parse({ value: 12, missing: null })).toEqual({ value: 12, missing: null });
    expect(TelemetryNumberSchema.parse({ value: 0, missing: null })).toEqual({ value: 0, missing: null });
  });

  it('refuses a missing number that does not say why, and a number that also has a reason', () => {
    expect(TelemetryNumberSchema.safeParse({ value: null, missing: null }).success).toBe(false);
    expect(TelemetryNumberSchema.safeParse({ value: null }).success).toBe(false);
    expect(TelemetryNumberSchema.safeParse({ value: 3, missing: 'not_recorded' }).success).toBe(false);
    expect(TelemetryNumberSchema.safeParse({ value: null, missing: 'broken' }).success).toBe(false);
  });
});

describe('telemetry: what cannot be known yet is null', () => {
  it('has no way to claim an agent state, a minute strip, a context curve or an uptime check', () => {
    expect(TelemetrySessionSchema.safeParse({ ...session, signal: 'working' }).success).toBe(false);
    const detail = { session, tools: null, launch: null, steps: [], minuteByMinute: null, contextGrowth: null };
    expect(TelemetrySessionDetailSchema.parse(detail)).toEqual(detail);
    expect(TelemetrySessionDetailSchema.safeParse({ ...detail, minuteByMinute: [] }).success).toBe(false);
    const nothing = { values: [null, null], missing: 'not_recorded' as const };
    const server = {
      period: { spaceId: null, from: NOW, to: NOW }, startedAt: NOW,
      startReason: { value: 'deploy' as const, missing: null },
      machine, restarts: [], stepSeconds: 900, times: [NOW, NOW],
      cpuPercent: nothing, memoryPercent: nothing, swapPercent: nothing, waitingPercent: nothing, load: nothing,
      requests: nothing, typicalMs: nothing, slowMs: nothing,
      errors: { database: nothing, timedOut: nothing, refused: nothing, other: nothing },
      jobs: [], jobsSince: NOW, uptime: null,
    };
    expect(TelemetryServerSchema.parse(server)).toEqual(server);
    expect(TelemetryServerSchema.safeParse({ ...server, uptime: { up: 60 } }).success).toBe(false);
  });
});

describe('telemetry: shapes are strict and the lists are closed', () => {
  it('knows eight results, the last for an ending tm8 did not record', () => {
    expect(TELEMETRY_RESULTS).toEqual([
      'finished', 'restart', 'stopped', 'crashed', 'login_revoked', 'live', 'never_launched', 'unknown']);
  });

  it('answers all twelve alerts, each once', () => {
    expect(TELEMETRY_ALERTS).toHaveLength(12);
    const quiet = TELEMETRY_ALERTS.map((id) => ({
      id, state: { value: 'quiet' as const, missing: null },
      times: { value: 0, missing: null }, affected: { value: null, missing: 'not_recorded' as const }, lastAt: null,
    }));
    const list = { period: { spaceId: SPACE, from: NOW, to: NOW }, items: quiet };
    expect(TelemetryAlertListSchema.parse(list)).toEqual(list);
    expect(TelemetryAlertListSchema.safeParse({ ...list, items: quiet.slice(1) }).success).toBe(false);
  });

  it('refuses a field it does not know', () => {
    expect(TelemetryMachineSchema.safeParse({ ...machine, hostname: 'x' }).success).toBe(false);
    expect(TelemetrySessionSchema.safeParse({ ...session, prompt: 'x' }).success).toBe(false);
  });
});

describe('telemetry: what a caller may ask', () => {
  it('takes one Space or none, and a period', () => {
    expect(TelemetryPeriodQuerySchema.parse({})).toEqual({});
    expect(TelemetryPeriodQuerySchema.parse({ spaceId: SPACE, from: NOW })).toEqual({ spaceId: SPACE, from: NOW });
    expect(TelemetryPeriodQuerySchema.safeParse({ spaceId: 'all' }).success).toBe(false);
    expect(TelemetryPeriodQuerySchema.safeParse({ from: 'yesterday' }).success).toBe(false);
    expect(TelemetryPeriodQuerySchema.safeParse({ space: SPACE }).success).toBe(false);
  });

  it('reads the limit of a query string as a number, within bounds', () => {
    expect(TelemetrySessionsQuerySchema.parse({ limit: '100' })).toEqual({ limit: 100 });
    expect(TelemetrySessionsQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(TelemetrySessionsQuerySchema.safeParse({ limit: '501' }).success).toBe(false);
  });
});
