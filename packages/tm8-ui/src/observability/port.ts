/**
 * THE TELEMETRY PORT: the reads behind Observe, one for each screen (contract `telemetry.ts`). Every call the eight
 * pages make is in this file, and nothing here writes.
 *
 * WHO MAY READ WHAT IS THE SERVER'S ANSWER. Every read but one names a Space, and covers that Space alone; Security is
 * for its admins. The server's own numbers belong to the machine and not to a Space, so that read is a `node.` one: it
 * goes out with the login itself, because a session pinned to a Space never holds server admin.
 */
import type {
  TelemetryAlertList, TelemetryDelivery, TelemetryOverview, TelemetryPeriodQuery, TelemetrySecurity, TelemetryServer,
  TelemetryServerQuery, TelemetrySessionDetail, TelemetrySessionList, TelemetrySessionsQuery, TelemetryUsage,
} from '@tm8/contract';
import type { HttpClient } from '../data/real/http';

export interface TelemetryPort {
  overview(query: TelemetryPeriodQuery): Promise<TelemetryOverview>;
  sessions(query: TelemetrySessionsQuery): Promise<TelemetrySessionList>;
  session(workSessionId: string): Promise<TelemetrySessionDetail>;
  usage(query: TelemetryPeriodQuery): Promise<TelemetryUsage>;
  server(query: TelemetryServerQuery): Promise<TelemetryServer>;
  delivery(query: TelemetryPeriodQuery): Promise<TelemetryDelivery>;
  security(query: TelemetryPeriodQuery): Promise<TelemetrySecurity>;
  alerts(query: TelemetryPeriodQuery): Promise<TelemetryAlertList>;
}

export function createTelemetryPort(http: Pick<HttpClient, 'callPath'>): TelemetryPort {
  const get = <T>(path: string, query?: object): Promise<T> =>
    http.callPath<T>('GET', path, query ? { query: { ...query } } : undefined);
  return {
    overview: (query) => get('/v2/telemetry/overview', query),
    sessions: (query) => get('/v2/telemetry/sessions', query),
    session: (id) => get(`/v2/telemetry/sessions/${encodeURIComponent(id)}`),
    usage: (query) => get('/v2/telemetry/usage', query),
    server: (query) => get('/v2/node/telemetry', query),
    delivery: (query) => get('/v2/telemetry/delivery', query),
    security: (query) => get('/v2/telemetry/security', query),
    alerts: (query) => get('/v2/telemetry/alerts', query),
  };
}
