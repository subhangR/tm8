/**
 * THE TELEMETRY PORT: the reads behind Observe, one for each screen (contract `telemetry.ts`). Every call the eight
 * pages make is in this file, and nothing here writes.
 *
 * WHO MAY READ WHAT IS THE SERVER'S ANSWER. Every read but one names a Space, and covers that Space alone; Security is
 * for its admins. The server's own numbers belong to the machine and not to a Space, so that read is a `node.` one: it
 * goes out with the login itself, because a session pinned to a Space never holds server admin.
 */
import type {
  OperationName, TelemetryAlertList, TelemetryDelivery, TelemetryOverview, TelemetryPeriodQuery, TelemetrySecurity, TelemetryServer,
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

export function createTelemetryPort(http: Pick<HttpClient, 'call'>): TelemetryPort {
  const get = <T>(op: OperationName, query: object): Promise<T> => http.call<T>(op, { query: { ...query } });
  return {
    overview: (query) => get('telemetry.overview.get', query),
    sessions: (query) => get('telemetry.sessions.query', query),
    session: (workSessionId) => http.call('telemetry.sessions.get', { params: { workSessionId } }),
    usage: (query) => get('telemetry.usage.get', query),
    server: (query) => get('node.telemetry.get', query),
    delivery: (query) => get('telemetry.delivery.get', query),
    security: (query) => get('telemetry.security.get', query),
    alerts: (query) => get('telemetry.alerts.list', query),
  };
}
