/**
 * The reads of the Observe dashboard (contract/telemetry.ts), one for each screen.
 *
 * THE DATABASE DECIDES who may read (469): each function refuses by itself, whoever calls it. What is here is the period,
 * the names, the machine's own reading, and the shape. A handler holds a connection for its queries and not while it reads
 * the machine.
 */
import {
  CollabError, TELEMETRY_PERIOD_DAYS, TELEMETRY_PERIOD_MAX_DAYS, TELEMETRY_SESSIONS_LIMIT,
  TelemetryAlertListSchema, TelemetryDeliverySchema, TelemetryOverviewSchema, TelemetryPeriodQuerySchema, TelemetrySecuritySchema,
  TelemetryServerQuerySchema, TelemetryServerSchema, TelemetrySessionDetailSchema, TelemetrySessionListSchema, TelemetrySessionsQuerySchema,
  TelemetryUsageSchema, type TelemetryPeriod, type TelemetryPeriodQuery,
} from '@tm8/contract';
import { z, type ZodTypeAny } from 'zod';

import type { Querier } from '../db/types.js';
import { claimsFor, requireUuidParam } from '../facade/context.js';
import type { FacadeDeps } from '../facade/deps.js';
import { requireHumanSession } from '../facade/handlers/w2/credentials.js';
import type { HandlerRegistry } from '../facade/registry.js';
import type { OperationHandler, RequestContext } from '../http/types.js';
import { HostMetricsSampler } from '../node-metrics/host-metrics.js';
import { MCP_AUDIT_RETENTION_DAYS_DEFAULT } from '../scheduler/jobs/mcp-audit-retention.js';
import type { JobStatus } from '../scheduler/types.js';
import { MachineReader } from './machine.js';
import {
  alertsOf, deliveryIds, deliveryOf, overviewIds, overviewOf, securityIds, securityOf, serverOf, sessionDetailIds, sessionDetailOf,
  sessionListIds, sessionListOf, usageIds, usageOf,
  type Names, type RawAlerts, type RawDelivery, type RawOverview, type RawSecurity, type RawServer, type RawSessionDetail, type RawSessionList,
  type RawUsage,
} from './reads.js';

const DAY_S = 86_400;
const SERVER_PERIOD_DAYS = 1;
/** Lengths of a step, and how many of them a chart can show. A day is 96 steps of 15 minutes. */
const STEPS_S = [60, 300, 900, 3_600, 6 * 3_600, DAY_S] as const;
const STEPS_MAX = 200;
/** What is older than this is kept in steps of five minutes (468). */
const FOLDED_AFTER_S = 14 * DAY_S;

/** A loop may name a project by anything at all. What is no id has no name to look up. */
const isId = (id: unknown): id is string => z.string().uuid().safeParse(id).success;

export interface TelemetryHandlerOptions {
  /** `work_sessions.node_id` of this server. */
  readonly nodeId: string;
  /** The scheduler's jobs at this moment; undefined when this process runs none. */
  readonly jobs?: () => readonly JobStatus[] | undefined;
  readonly machine?: Pick<MachineReader, 'read'>;
  readonly processStartedAt?: Date;
}

export function registerTelemetryHandlers(registry: HandlerRegistry, deps: FacadeDeps, options: TelemetryHandlerOptions): void {
  const machine = options.machine
    ?? new MachineReader({ sampler: new HostMetricsSampler(deps.config.dataDir ? { dataDir: deps.config.dataDir } : {}) });
  const processStartedAt = options.processStartedAt ?? new Date(Date.now() - process.uptime() * 1000);

  /** One transaction: the count, then the names in it that this reader may know. */
  const read = async <Raw>(
    ctx: RequestContext, fn: string, args: readonly unknown[], ids: (raw: Raw) => readonly (string | null | undefined)[],
  ): Promise<{ raw: Raw; names: Names }> => deps.db.tx(claimsFor(await deps.owner(), ctx), async (q: Querier) => {
    const raw = await q.rpc<Raw>(fn, args);
    const wanted = [...new Set(ids(raw).filter(isId))];
    return { raw, names: wanted.length === 0 ? {} : await q.rpc<Names>('read_telemetry_names', [wanted]) };
  });
  /** A read of one Space, or of every Space together, over a period. */
  const overPeriod = <Raw>(
    fn: string, ids: (raw: Raw) => readonly (string | null | undefined)[],
    answer: (period: TelemetryPeriod, raw: Raw, names: Names) => unknown, more: readonly unknown[] = [],
  ): OperationHandler => async (ctx) => {
    const period = daysOf(queryOf(TelemetryPeriodQuerySchema, ctx));
    const { raw, names } = await read<Raw>(ctx, fn, [period.spaceId, period.from, period.to, ...more], ids);
    return answer(period, raw, names);
  };

  registry.registerAll({
    'telemetry.overview.get': overPeriod<RawOverview>('read_telemetry_overview', overviewIds, async (period, raw, names) =>
      TelemetryOverviewSchema.parse(overviewOf(period, raw, names, raw.operator ? await machine.read() : null))),
    'telemetry.sessions.query': async (ctx) => {
      const { limit = TELEMETRY_SESSIONS_LIMIT, ...query } = queryOf(TelemetrySessionsQuerySchema, ctx);
      const period = daysOf(query);
      const { raw, names } = await read<RawSessionList>(ctx, 'read_telemetry_sessions', [period.spaceId, period.from, period.to, limit], sessionListIds);
      return TelemetrySessionListSchema.parse(sessionListOf(period, raw, names));
    },
    'telemetry.sessions.get': async (ctx) => {
      const { raw, names } = await read<RawSessionDetail>(ctx, 'read_telemetry_session', [requireUuidParam(ctx, 'workSessionId')], sessionDetailIds);
      return TelemetrySessionDetailSchema.parse(sessionDetailOf(raw, names));
    },
    'telemetry.usage.get': overPeriod<RawUsage>('read_telemetry_usage', usageIds, (period, raw, names) =>
      TelemetryUsageSchema.parse(usageOf(period, raw, names))),
    'telemetry.delivery.get': overPeriod<RawDelivery>('read_telemetry_delivery', deliveryIds, (period, raw, names) =>
      TelemetryDeliverySchema.parse(deliveryOf(period, raw, names))),
    'telemetry.alerts.list': overPeriod<RawAlerts>('read_telemetry_alerts', () => [], (period, raw) =>
      TelemetryAlertListSchema.parse(alertsOf(period, raw)), [options.nodeId]),
  });
  registry.registerAll({
    'telemetry.security.get': requireHumanSession(overPeriod<RawSecurity>('read_telemetry_security', securityIds, (period, raw, names) =>
      TelemetrySecuritySchema.parse(securityOf(period, raw, names)), [deps.config.mcpAuditRetentionDays ?? MCP_AUDIT_RETENTION_DAYS_DEFAULT]),
    'logins, connector calls and approvals are available to human sessions only'),
    'node.telemetry.get': requireHumanSession(async (ctx) => {
      const asked = periodOf(queryOf(TelemetryServerQuerySchema, ctx), SERVER_PERIOD_DAYS);
      const stepSeconds = stepOf(asked);
      const period = { ...asked, from: startOf(asked.from, stepSeconds) };
      const { raw } = await read<RawServer>(ctx, 'read_telemetry_server',
        [options.nodeId, period.from, period.to, `${stepSeconds} seconds`], () => []);
      return TelemetryServerSchema.parse(serverOf({
        period, stepSeconds, raw, machine: await machine.read(), jobs: options.jobs?.(), processStartedAt,
      }));
    }, 'the numbers of the server are available to human sessions only'),
  });
}

function queryOf<Schema extends ZodTypeAny>(schema: Schema, ctx: RequestContext): ReturnType<Schema['parse']> {
  const parsed = schema.safeParse(Object.fromEntries(ctx.query));
  if (parsed.success) return parsed.data as ReturnType<Schema['parse']>;
  throw new CollabError('invalid_input', 'the query is not one this read understands', { details: { issues: parsed.error.issues } });
}

function periodOf(query: TelemetryPeriodQuery, days: number): TelemetryPeriod {
  const to = query.to === undefined ? Date.now() : Date.parse(query.to);
  const from = query.from === undefined ? to - days * DAY_S * 1000 : Date.parse(query.from);
  if (!(from < to)) throw new CollabError('invalid_input', '`from` must be before `to`');
  if (to - from > TELEMETRY_PERIOD_MAX_DAYS * DAY_S * 1000) {
    throw new CollabError('invalid_input', `a period is at most ${TELEMETRY_PERIOD_MAX_DAYS} days`);
  }
  return { spaceId: query.spaceId ?? null, from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}

/** The beginning of the step of this length that a moment is in. */
const startOf = (at: string, seconds: number): string => new Date(Math.floor(Date.parse(at) / 1000 / seconds) * seconds * 1000).toISOString();

/**
 * Whole UTC days: the first from its beginning, the last to its end or as far as it has come. So everything in an answer
 * counts the same days, and a day counts the same in every answer.
 */
function daysOf(query: TelemetryPeriodQuery): TelemetryPeriod {
  const { spaceId, from, to } = periodOf(query, TELEMETRY_PERIOD_DAYS);
  const end = Math.ceil(Date.parse(to) / 1000 / DAY_S) * DAY_S * 1000;
  return { spaceId, from: startOf(from, DAY_S), to: new Date(Math.min(end, Math.max(Date.parse(to), Date.now()))).toISOString() };
}

/** The shortest step that keeps the chart within its width, and no shorter than what is kept for that time. */
function stepOf(period: TelemetryPeriod): number {
  const seconds = (Date.parse(period.to) - Date.parse(period.from)) / 1000;
  const shortest = Date.now() - Date.parse(period.from) > FOLDED_AFTER_S * 1000 ? 300 : 60;
  return STEPS_S.find((step) => step >= shortest && seconds / step <= STEPS_MAX) ?? DAY_S;
}
