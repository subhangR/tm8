/** EVERY READ GOES OUT AS THE CATALOG HAS IT, and with the right pass on a server that pins sessions to a Space. */
import { describe, expect, it } from 'vitest';
import { isGateOperation } from '../auth/space-sessions';
import { createHttpClient } from '../data/real/http';
import { createTelemetryPort } from './port';

function wire() {
  const asked: { op: string | undefined; url: string }[] = [];
  let op: string | undefined;
  const port = createTelemetryPort(createHttpClient({
    baseUrl: '',
    fetch: async (url, init) => { asked.push({ op, url: `${init?.method ?? 'GET'} ${String(url)}` }); return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }); },
    spaceSession: { credentialFor: (name) => { op = name; return null; }, recover: async () => false },
  }));
  return { port, asked };
}

describe('the telemetry port', () => {
  it('asks for each screen by its operation, with the period in the query', async () => {
    const { port, asked } = wire();
    const period = { spaceId: 'sp-1', from: '2026-12-08T00:00:00.000Z' } as Parameters<typeof port.usage>[0];
    await port.overview(period);
    await port.sessions({ ...period, limit: 500 });
    await port.session('ws 1');
    await port.usage(period);
    await port.server({ from: period.from });
    await port.delivery(period);
    await port.security(period);
    await port.alerts(period);
    const query = '?spaceId=sp-1&from=2026-12-08T00%3A00%3A00.000Z';
    expect(asked).toEqual([
      { op: 'telemetry.overview.get', url: `GET /v2/telemetry/overview${query}` },
      { op: 'telemetry.sessions.query', url: `GET /v2/telemetry/sessions${query}&limit=500` },
      { op: 'telemetry.sessions.get', url: 'GET /v2/telemetry/sessions/ws%201' },
      { op: 'telemetry.usage.get', url: `GET /v2/telemetry/usage${query}` },
      { op: 'node.telemetry.get', url: 'GET /v2/node/telemetry?from=2026-12-08T00%3A00%3A00.000Z' },
      { op: 'telemetry.delivery.get', url: `GET /v2/telemetry/delivery${query}` },
      { op: 'telemetry.security.get', url: `GET /v2/telemetry/security${query}` },
      { op: 'telemetry.alerts.list', url: `GET /v2/telemetry/alerts${query}` },
    ]);
    // The machine belongs to no Space, so its read keeps the login's own pass. The others need the Space's.
    expect(asked.filter((a) => isGateOperation(a.op as never)).map((a) => a.op)).toEqual(['node.telemetry.get']);
  });
});
