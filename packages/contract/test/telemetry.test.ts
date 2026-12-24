import { describe, expect, it } from 'vitest';
import {
  TELEMETRY_ALERTS,
  TELEMETRY_RESULTS,
  TelemetryAlertListSchema,
  TelemetryMachineSchema,
  TelemetryNumberSchema,
  TelemetryPeriodQuerySchema,
  TelemetrySecuritySchema,
  TelemetryServerSchema,
  TelemetrySessionDetailSchema,
  TelemetrySessionSchema,
  TelemetrySessionsQuerySchema,
  TelemetryUsageSchema,
  type TelemetryMachine,
  type TelemetrySecurity,
  type TelemetrySession,
  type TelemetryUsage,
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
  id: SESSION, spaceId: SPACE, title: 'Draw the map',
  work: { kind: 'project', id: SPACE, name: 'Weather app' },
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
      machine, comeBack: { on: true, noRoom: null }, restarts: [], stepSeconds: 900, times: [NOW, NOW],
      cpuPercent: nothing, memoryPercent: nothing, swapPercent: nothing, waitingPercent: nothing, load: nothing,
      requests: nothing, typicalMs: nothing, slowMs: nothing,
      errors: { database: nothing, timedOut: nothing, refused: nothing, other: nothing },
      inside: { databaseInUse: nothing, databaseWaiting: nothing, readsWaiting: nothing, connections: nothing, eventDelayMs: nothing },
      jobs: [], jobsSince: NOW, uptime: null,
    };
    expect(TelemetryServerSchema.parse(server)).toEqual(server);
    expect(TelemetryServerSchema.safeParse({ ...server, uptime: { up: 60 } }).success).toBe(false);
  });
});

describe('telemetry: a day or a teammate tm8 has no numbers for does not read 0', () => {
  const period = { spaceId: SPACE, from: NOW, to: NOW };
  const days = ['2026-12-20', '2026-12-21', '2026-12-22'];
  const spent = { value: { input: 1, cacheRead: 2, cacheWrite: 3, output: 4 }, missing: null };
  const usage: TelemetryUsage = {
    period, days,
    totals: [
      { counting: 'claude', tokens: spent, costUsd: { value: 1.5, missing: null } },
      // This tool does not say what it wrote to its cache.
      { counting: 'codex', tokens: { value: { ...spent.value, cacheWrite: null }, missing: null }, costUsd: { value: null, missing: 'not_reported' } },
    ],
    byModel: [{ model: 'claude-opus-5-5', counting: 'claude', tokens: { values: [null, 0, 10], missing: 'not_recorded' } }],
    byTeammate: [
      { teammate: null, counting: 'claude', tokens: spent, costUsd: { value: 1.5, missing: null }, sessionsNotRead: 2 },
      { teammate: { id: SESSION, title: 'Quiet teammate' }, counting: null, tokens: { value: null, missing: 'not_reported' },
        costUsd: { value: null, missing: 'not_reported' }, sessionsNotRead: 4 },
    ],
    loops: [], chat: null, sessionsNotRead: 6, limitsSeen: 0, loginsFailed: 0,
  };

  it('keeps a day before the totals began apart from a day without use', () => {
    expect(TelemetryUsageSchema.parse(usage)).toEqual(usage);
    const plain = { ...usage, byModel: [{ ...usage.byModel[0], tokens: [0, 0, 10] }] };
    expect(TelemetryUsageSchema.safeParse(plain).success).toBe(false);
  });

  it('lists a teammate whose tool reports nothing, with the reason', () => {
    const zero = { ...usage.byTeammate[1], tokens: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 } };
    expect(TelemetryUsageSchema.safeParse({ ...usage, byTeammate: [zero] }).success).toBe(false);
  });

  it('keeps a day whose connector calls are no longer kept apart from a day without calls', () => {
    const calls = { values: [null, 0, 3], missing: 'not_recorded' as const };
    const security: TelemetrySecurity = {
      period, stops: [], connectorCalls: { days, succeeded: calls, failed: calls, refused: calls },
      refusals: [], findings: null, approvals: [],
    };
    expect(TelemetrySecuritySchema.parse(security)).toEqual(security);
  });
});

describe('telemetry: shapes are strict and the lists are closed', () => {
  it('knows eight results, the last for an ending tm8 did not record', () => {
    expect(TELEMETRY_RESULTS).toEqual([
      'finished', 'restart', 'stopped', 'crashed', 'login_revoked', 'live', 'never_launched', 'unknown']);
  });

  it('answers all fourteen alerts, each once', () => {
    expect(TELEMETRY_ALERTS).toHaveLength(14);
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
