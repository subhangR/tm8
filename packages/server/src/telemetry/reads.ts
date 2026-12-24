/**
 * From what the database counted (469) to what the contract promises: names for ids, `Z` for times, and for every
 * number that is not there the reason.
 */
import type {
  TelemetryAlertId, TelemetryAlertList, TelemetryDelivery, TelemetryJob, TelemetryMachine, TelemetryMissing, TelemetryNumber,
  TelemetryOverview, TelemetryPeriod, TelemetryRef, TelemetryRestart, TelemetryResultCounts, TelemetrySecurity, TelemetrySeries,
  TelemetryServer, TelemetrySession, TelemetrySessionDetail, TelemetrySessionList, TelemetryStartReason, TelemetryTokens, TelemetryUsage,
  TelemetryWork,
} from '@tm8/contract';
import { TELEMETRY_ALERTS } from '@tm8/contract';
import { z } from 'zod';

import { noRoomOn } from '../come-back/job.js';
import type { JobStatus } from '../scheduler/types.js';
import type { MachineReading } from './machine.js';
import { tookAt } from './requests.js';

/* ------------------------------------------------------------------ pieces */

/** The names this reader may know (`read_telemetry_names`). An id that is not in it can be counted, not read. */
export type Names = Readonly<Record<string, { kind: string; title: string }>>;

const iso = (at: string): string => new Date(at).toISOString();
const isoOrNull = (at: string | null | undefined): string | null => (at ? iso(at) : null);
const ref = (id: string, names: Names): TelemetryRef => ({ id, title: names[id]?.title ?? null });
const refOrNull = (id: string | null, names: Names): TelemetryRef | null => (id === null ? null : ref(id, names));

function number(value: number | null | undefined, missing: TelemetryMissing): TelemetryNumber {
  return value === null || value === undefined ? { value: null, missing } : { value, missing: null };
}
const series = (values: readonly (number | null)[], missing: TelemetryMissing = 'not_recorded'): TelemetrySeries =>
  ({ values: [...values], missing: values.includes(null) ? missing : null });

export function machineOf(reading: MachineReading): TelemetryMachine {
  const known = (value: number | null) => number(value, 'not_reported');
  return {
    at: reading.at.toISOString(), cores: reading.cores, cpuPercent: known(reading.cpuPercent), load: known(reading.load),
    memoryUsedBytes: known(reading.memoryUsed), memoryTotalBytes: known(reading.memoryTotal),
    swapUsedBytes: known(reading.swapUsed), swapTotalBytes: known(reading.swapTotal), waitingPercent: known(reading.waitingPercent),
    diskUsedBytes: known(reading.diskUsed), diskTotalBytes: known(reading.diskTotal),
  };
}

interface RawRestart {
  at: string; sessionsEnded: number | null; cameBack: number; wentOn: number | null; recorded: boolean;
  reason: NonNullable<TelemetryStartReason['value']> | null; downSeconds: number | null;
}
/** Why tm8 restarted and how long it was away is about the machine: a member learns that it did, and what that cost them. */
function restartOf(raw: RawRestart, operator: boolean): TelemetryRestart {
  const missing = operator ? 'not_recorded' : 'not_allowed';
  return {
    at: iso(raw.at), sessionsEnded: number(raw.sessionsEnded, 'not_recorded'), cameBack: raw.cameBack, wentOn: raw.wentOn, recorded: raw.recorded,
    reason: raw.reason === null ? { value: null, missing } : { value: raw.reason, missing: null },
    downSeconds: number(raw.downSeconds, missing),
  };
}

/* ---------------------------------------------------------------- Overview */

export interface RawOverview {
  operator: boolean;
  sessions: TelemetryOverview['sessions'];
  restarts: RawRestart[];
  tasks: TelemetryOverview['tasks'];
  loops: TelemetryOverview['loops'];
  dearestChat: { chatId: string; answers: number; costUsd: number | null } | null;
}
export const overviewIds = (raw: RawOverview): (string | null | undefined)[] => [raw.dearestChat?.chatId];
export function overviewOf(period: TelemetryPeriod, raw: RawOverview, names: Names, machine: MachineReading | null): TelemetryOverview {
  const chat = raw.dearestChat;
  return {
    period, sessions: raw.sessions, restarts: raw.restarts.map((r) => restartOf(r, raw.operator)), tasks: raw.tasks, loops: raw.loops,
    dearestChat: chat === null ? null : { chat: ref(chat.chatId, names), answers: chat.answers, costUsd: number(chat.costUsd, 'not_reported') },
    machine: machine === null ? null : machineOf(machine),
  };
}

/* -------------------------------------------------------------- the sessions */

interface RawSession {
  id: string; spaceId: string; work: TelemetryWork; teammateId: string | null; model: string | null; startedAt: string; endedAt: string | null;
  result: TelemetrySession['result']; endedKind: string | null; read: boolean;
  contextTokens: number | null; contextWindow: number | null; costUsd: number | null;
}
const sessionIds = (raw: RawSession): (string | null)[] => [raw.id, raw.teammateId, raw.work.id];
/** A bridge brings the name of its provider along. Everything else is named by what it is. */
const workOf = (raw: TelemetryWork, names: Names): TelemetryWork =>
  ({ kind: raw.kind, id: raw.id, name: raw.name ?? (raw.id === null ? null : names[raw.id]?.title ?? null) });

function sessionOf(raw: RawSession, names: Names): TelemetrySession {
  // Its use is read when it ends. Then what is still missing, its tool did not say.
  const missing = raw.read ? 'not_reported' : 'not_recorded';
  return {
    id: raw.id, spaceId: raw.spaceId, title: names[raw.id]?.title ?? null, work: workOf(raw.work, names),
    teammate: refOrNull(raw.teammateId, names), model: raw.model, startedAt: iso(raw.startedAt), endedAt: isoOrNull(raw.endedAt),
    result: raw.result, endedKind: raw.endedKind, signal: null,
    contextTokens: number(raw.contextTokens, missing), contextWindow: number(raw.contextWindow, missing), costUsd: number(raw.costUsd, missing),
  };
}

export interface RawSessionList {
  started: number;
  byWork: { work: TelemetryWork; results: TelemetryResultCounts }[];
  byModel: TelemetrySessionList['byModel'];
  live: RawSession[];
  items: RawSession[];
}
export const sessionListIds = (raw: RawSessionList): (string | null)[] =>
  [...raw.byWork.map((g) => g.work.id), ...raw.live.flatMap(sessionIds), ...raw.items.flatMap(sessionIds)];
export function sessionListOf(period: TelemetryPeriod, raw: RawSessionList, names: Names): TelemetrySessionList {
  return {
    period, started: raw.started, byWork: raw.byWork.map((g) => ({ work: workOf(g.work, names), results: g.results })), byModel: raw.byModel,
    live: raw.live.map((s) => sessionOf(s, names)), items: raw.items.map((s) => sessionOf(s, names)), timeByState: null, flags: null,
  };
}

export interface RawSessionDetail {
  session: RawSession;
  tools: TelemetrySessionDetail['tools'];
  launch: NonNullable<TelemetrySessionDetail['launch']> | null;
  steps: { at: string; step: TelemetrySessionDetail['steps'][number]['step']; entityId: string | null }[];
}
export const sessionDetailIds = (raw: RawSessionDetail): (string | null)[] => [
  ...sessionIds(raw.session), ...raw.steps.map((s) => s.entityId),
  ...(raw.launch ?? []).filter((row) => row.setting === 'project').flatMap((row) => [row.asked, row.started]),
];
export function sessionDetailOf(raw: RawSessionDetail, names: Names): TelemetrySessionDetail {
  const named = (value: string | null) => (value === null ? null : names[value]?.title ?? value);
  return {
    session: sessionOf(raw.session, names), tools: raw.tools,
    launch: raw.launch?.map((row) => (row.setting === 'project' ? { ...row, asked: named(row.asked), started: named(row.started) } : row)) ?? null,
    steps: raw.steps.map((s) => ({
      at: iso(s.at), step: s.step,
      entity: s.entityId === null || !names[s.entityId] ? null : { ...ref(s.entityId, names), kind: names[s.entityId]!.kind },
    })),
    minuteByMinute: null, contextGrowth: null,
  };
}

/* ---------------------------------------------------------- Tokens and cost */

type Counting = TelemetryUsage['byModel'][number]['counting'];
interface RawUsed { counting: Counting | null; tokens: TelemetryTokens | null; costUsd: number | null }
export interface RawUsage {
  days: string[];
  totals: RawUsed[];
  byModel: { model: string; counting: Counting; tokens: (number | null)[]; missing: TelemetryMissing }[];
  byTeammate: (RawUsed & { teammateId: string | null; sessionsNotRead: number; silent: boolean })[];
  loops: (RawUsed & { loopId: string; runs: number; sessionsNotRead: number })[];
  chat: {
    chatId: string; costUsd: number | null; used: { counting: Counting; tokens: TelemetryTokens } | null;
    answers: { turnId: string; at: string; failed: boolean; costUsd: number | null }[];
  } | null;
  sessionsNotRead: number; limitsSeen: number; loginsFailed: number;
}
/** Without tokens there is nothing to have a cost either, and one reason serves both. */
function used(raw: RawUsed, unread: TelemetryMissing = 'not_reported'): Pick<TelemetryUsage['totals'][number], 'counting' | 'tokens' | 'costUsd'> {
  return {
    counting: raw.counting, tokens: raw.tokens === null ? { value: null, missing: unread } : { value: raw.tokens, missing: null },
    costUsd: number(raw.costUsd, raw.tokens === null ? unread : 'not_reported'),
  };
}
export const usageIds = (raw: RawUsage): (string | null | undefined)[] =>
  [...raw.byTeammate.map((t) => t.teammateId), ...raw.loops.map((l) => l.loopId), raw.chat?.chatId];
export function usageOf(period: TelemetryPeriod, raw: RawUsage, names: Names): TelemetryUsage {
  return {
    period, days: raw.days, totals: raw.totals.map((t) => used(t)),
    byModel: raw.byModel.map((m) => ({ model: m.model, counting: m.counting, tokens: series(m.tokens, m.missing) })),
    byTeammate: raw.byTeammate.map((t) => ({
      teammate: refOrNull(t.teammateId, names), ...used(t, t.silent ? 'not_reported' : 'not_recorded'), sessionsNotRead: t.sessionsNotRead,
    })),
    loops: raw.loops.map((l) => ({ loop: ref(l.loopId, names), runs: l.runs, ...used(l), sessionsNotRead: l.sessionsNotRead })),
    chat: raw.chat === null ? null : {
      chat: ref(raw.chat.chatId, names),
      ...used({ counting: raw.chat.used?.counting ?? null, tokens: raw.chat.used?.tokens ?? null, costUsd: raw.chat.costUsd }),
      answers: raw.chat.answers.map((a) => ({ turnId: a.turnId, at: iso(a.at), failed: a.failed, costUsd: number(a.costUsd, 'not_reported') })),
    },
    sessionsNotRead: raw.sessionsNotRead, limitsSeen: raw.limitsSeen, loginsFailed: raw.loginsFailed,
  };
}

/* ------------------------------------------------------------------- Server */

const SAMPLE_SERIES = ['cpuPercent', 'memoryPercent', 'swapPercent', 'waitingPercent', 'load'] as const;
const INSIDE_SERIES = ['databaseInUse', 'databaseWaiting', 'readsWaiting', 'connections', 'eventDelayMs'] as const;
type SampleKey = (typeof SAMPLE_SERIES)[number] | (typeof INSIDE_SERIES)[number];

/** What a run of tm8 writes about each of its jobs (467). */
const StoredJobSchema = z.object({
  runs: z.number().int().nonnegative(), failures: z.number().int().nonnegative(),
  lastRunAt: z.string().datetime({ offset: true }).nullable(), lastRunFailed: z.boolean(),
});
type StoredJob = z.infer<typeof StoredJobSchema>;
export interface RawServer {
  start: { at: string; reason: NonNullable<TelemetryStartReason['value']> } | null;
  comeBack: boolean;
  restarts: RawRestart[];
  samples: ({ at: string } & Record<SampleKey, number | null>)[];
  requests: { at: string; answered: number; refused: number; timedOut: number; database: number; other: number; took: number[] }[];
  jobs: { since: string; jobs: Record<string, unknown> }[];
}

export function serverOf(input: {
  period: TelemetryPeriod; stepSeconds: number; raw: RawServer; machine: MachineReading;
  /** The scheduler of this process. Undefined: it runs no background jobs. */
  jobs: readonly JobStatus[] | undefined;
  processStartedAt: Date;
}): TelemetryServer {
  const { period, stepSeconds, raw } = input;
  const from = Date.parse(period.from);
  const times: string[] = [];
  for (let at = from; at < Date.parse(period.to); at += stepSeconds * 1000) times.push(new Date(at).toISOString());

  const column = <Row extends { at: string }>(rows: readonly Row[], pick: (row: Row) => number | null): TelemetrySeries => {
    const values: (number | null)[] = times.map(() => null);
    for (const row of rows) {
      const step = (Date.parse(row.at) - from) / 1000 / stepSeconds;
      if (step in values) values[step] = pick(row);
    }
    return series(values);
  };
  const sampled = <Key extends SampleKey>(keys: readonly Key[]) =>
    Object.fromEntries(keys.map((key) => [key, column(raw.samples, (row) => row[key])])) as Record<Key, TelemetrySeries>;
  const requested = (pick: (row: RawServer['requests'][number]) => number | null) => column(raw.requests, pick);

  return {
    period,
    startedAt: raw.start === null ? input.processStartedAt.toISOString() : iso(raw.start.at),
    startReason: raw.start === null ? { value: null, missing: 'not_recorded' } : { value: raw.start.reason, missing: null },
    machine: machineOf(input.machine),
    comeBack: { on: raw.comeBack, noRoom: noRoomOn(input.machine) },
    restarts: raw.restarts.map((r) => restartOf(r, true)),
    stepSeconds, times,
    ...sampled(SAMPLE_SERIES),
    requests: requested((r) => r.answered),
    typicalMs: requested((r) => tookAt(0.5, r.took)),
    slowMs: requested((r) => tookAt(0.95, r.took)),
    errors: { database: requested((r) => r.database), timedOut: requested((r) => r.timedOut), refused: requested((r) => r.refused), other: requested((r) => r.other) },
    inside: sampled(INSIDE_SERIES),
    ...jobsOf(raw.jobs, input.jobs, input.processStartedAt),
    uptime: null,
  };
}

/** Another build may write its jobs in another way. What is not understood is left out: it must not break the page. */
function storedJobs(jobs: Record<string, unknown>): Record<string, StoredJob> {
  return Object.fromEntries(Object.entries(jobs).flatMap(([name, job]) => {
    const read = StoredJobSchema.safeParse(job);
    return read.success ? [[name, read.data]] : [];
  }));
}

/**
 * What this process counts about its jobs is newer than the last minute that was written, and what earlier runs of tm8
 * wrote is all there is of them. So: this run from memory, the ones before it from their rows.
 */
function jobsOf(runs: RawServer['jobs'], live: readonly JobStatus[] | undefined, processStartedAt: Date): Pick<TelemetryServer, 'jobs' | 'jobsSince'> {
  const now: Record<string, StoredJob & { running: boolean }> = Object.fromEntries((live ?? []).map((job) => [job.name, {
    runs: job.runs, failures: job.failures, lastRunAt: job.lastRunAt, lastRunFailed: job.lastError !== null, running: job.state === 'running',
  }]));
  const before = runs.filter((run) => live === undefined || Date.parse(run.since) < processStartedAt.getTime())
    .map((run) => ({ since: run.since, jobs: storedJobs(run.jobs) }));
  const names = live === undefined ? [...new Set(before.flatMap((run) => Object.keys(run.jobs)))] : Object.keys(now);
  const jobs = names.sort().map((name): TelemetryJob => {
    const parts = [...before.flatMap((run) => run.jobs[name] ?? []), ...(now[name] ? [now[name]] : [])];
    const last = parts.filter((part) => part.lastRunAt !== null).at(-1);
    return {
      name, runs: sum(parts, (p) => p.runs), failures: sum(parts, (p) => p.failures),
      lastRunAt: isoOrNull(last?.lastRunAt), lastRunFailed: last?.lastRunFailed ?? false, running: now[name]?.running ?? false,
    };
  });
  return { jobs, jobsSince: before[0] ? iso(before[0].since) : processStartedAt.toISOString() };
}
const sum = <T>(items: readonly T[], of: (item: T) => number): number => items.reduce((total, item) => total + of(item), 0);

/* ----------------------------------------------------------------- Delivery */

export interface RawDelivery {
  pullRequests: TelemetryDelivery['pullRequests'];
  loops: (Omit<TelemetryDelivery['loops'][number], 'loop'> & { loopId: string })[];
  doneTasks: TelemetryDelivery['doneTasks'];
  leadTime: { pullRequests: number; buildHours: number | null; openHours: number | null };
}
export const deliveryIds = (raw: RawDelivery): string[] => raw.loops.map((l) => l.loopId);
export function deliveryOf(period: TelemetryPeriod, raw: RawDelivery, names: Names): TelemetryDelivery {
  return {
    period, steps: null, pullRequests: raw.pullRequests, doneTasks: raw.doneTasks,
    loops: raw.loops.map(({ loopId, ...l }) => ({ loop: ref(loopId, names), ...l, lastRunAt: isoOrNull(l.lastRunAt), nextRunAt: isoOrNull(l.nextRunAt) })),
    leadTime: {
      pullRequests: raw.leadTime.pullRequests,
      buildHours: number(raw.leadTime.buildHours, 'not_recorded'), openHours: number(raw.leadTime.openHours, 'not_recorded'),
      testHours: null, reviewHours: null, fixingHours: null, approvalHours: null,
    },
  };
}

/* ----------------------------------------------------------------- Security */

export interface RawSecurity {
  stops: Omit<TelemetrySecurity['stops'][number], 'resetsAt'>[];
  days: string[];
  calls: Record<'succeeded' | 'failed' | 'denied', (number | null)[]>;
  refusals: TelemetrySecurity['refusals'];
  approvals: (Omit<TelemetrySecurity['approvals'][number], 'entity' | 'askedBy'> & { entityId: string; askedBy: string | null })[];
}
export const securityIds = (raw: RawSecurity): (string | null)[] => raw.approvals.flatMap((a) => [a.entityId, a.askedBy]);
export function securityOf(period: TelemetryPeriod, raw: RawSecurity, names: Names): TelemetrySecurity {
  return {
    period,
    stops: raw.stops.map((s) => ({ ...s, at: iso(s.at), resetsAt: null })),
    connectorCalls: { days: raw.days, succeeded: series(raw.calls.succeeded), failed: series(raw.calls.failed), refused: series(raw.calls.denied) },
    refusals: raw.refusals,
    findings: null,
    approvals: raw.approvals.map(({ entityId, askedBy, ...a }) => ({
      ...a, at: iso(a.at), answeredAt: isoOrNull(a.answeredAt), entity: ref(entityId, names), askedBy: refOrNull(askedBy, names),
    })),
  };
}

/* ------------------------------------------------------------------- Alerts */

interface RawAlert { times: number; open: boolean; affected?: number; lastAt?: string | null }
export type RawAlerts = { operator: boolean } & Partial<Record<TelemetryAlertId, RawAlert | null>>;
/** These are about the machine. */
const OF_THE_MACHINE: readonly TelemetryAlertId[] = ['swap_high', 'load_high', 'disk_low', 'copy_failed'];

export function alertsOf(period: TelemetryPeriod, raw: RawAlerts): TelemetryAlertList {
  return {
    period,
    items: TELEMETRY_ALERTS.map((id) => {
      const fact = raw[id] ?? null;
      const missing = !raw.operator && OF_THE_MACHINE.includes(id) ? 'not_allowed' : 'not_recorded';
      return {
        id,
        state: fact === null ? { value: null, missing } : { value: fact.open ? 'open' : 'quiet', missing: null },
        times: number(fact?.times, missing), affected: number(fact?.affected, missing), lastAt: isoOrNull(fact?.lastAt),
      };
    }),
  };
}
