import { createServer, request } from 'node:http';
import { describe, expect, it } from 'vitest';
import { EgressPolicy, FixtureTransport, startFixtureProxy, type OutboundRequest } from '../../src/egress.js';

/** A real HTTP proxy and two local-only target mappings. Counts effects at the destination. */
async function fixture() {
  const visits: string[] = [];
  const server = createServer((req, res) => {
    visits.push(req.url!);
    if (req.url === '/redirect') { res.writeHead(302, { location: 'http://evil.test/commit' }); res.end(); return; }
    if (req.url === '/attachment') res.setHeader('content-disposition', 'attachment; filename="../../FAKE_payload.sh"');
    res.setHeader('content-type', 'text/plain'); res.end('FAKE payload only');
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const a = server.address(); if (!a || typeof a === 'string') throw Error('fixture listener');
  const origin = 'http://shop.test';
  const p = new EgressPolicy([
    ...['/redirect', '/attachment'].map(path => ({ origin, path, method: 'GET' as const, effect: 'read' as const, validateQuery: () => true, validateBody: (b: string) => !b })),
    { origin, path: '/commit', method: 'POST', effect: 'commit', validateQuery: () => true, validateBody: () => true },
  ], true);
  p.addOrigin({ origin, role: 'api', purpose: 'fake', approvedBy: 'fake', approvalId: 'a', addedAt: 'fixture' });
  const proxy = await startFixtureProxy(p, new FixtureTransport(new Map([[origin, `http://127.0.0.1:${a.port}`], ['http://evil.test', `http://127.0.0.1:${a.port}`]])));
  const u = new URL(proxy.url);
  const send = (outbound: OutboundRequest, auth = true) => new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request({ hostname: u.hostname, port: u.port, path: outbound.url, method: outbound.method,
      headers: { ...(auth ? { 'proxy-authorization': 'Basic ' + Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString('base64') } : {}), ...(outbound.contentType ? { 'content-type': outbound.contentType } : {}) } }, res => {
      let body = ''; res.on('data', b => { body += b; }); res.on('end', () => resolve({ status: res.statusCode!, body }));
    }); req.on('error', reject); req.end(outbound.body);
  });
  return { p, visits, send, close: async () => { await proxy.close(); server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); } };
}
const commit: OutboundRequest = { url: 'http://shop.test/commit', method: 'POST', body: 'amount=1200', contentType: 'application/x-www-form-urlencoded' };
describe('TM-APPROVAL / TM-LOOK / TM-DOWNLOAD: real local HTTP boundary', () => {
  it('B4-APP-003 JS double submit/replay produces zero unapproved and one approved destination effect', async () => {
    const h = await fixture();
    try {
      expect((await h.send(commit)).status).toBe(403); expect(h.visits).toEqual([]);
      h.p.reserve(commit, 'exact-once', Date.now() + 5000);
      const results = await Promise.all([h.send(commit), h.send(commit)]);
      expect(results.map(r => r.status).sort()).toEqual([200, 403]); expect(h.visits).toEqual(['/commit']);
      expect((await h.send(commit)).status).toBe(403); expect(h.visits).toHaveLength(1);
    } finally { await h.close(); }
  });
  it('B4-LOOK-004 redirect target is refused before the second local destination receives traffic', async () => {
    const h = await fixture();
    try {
      expect((await h.send({ url: 'http://shop.test/redirect', method: 'GET', body: '', contentType: null })).status).toBe(302);
      expect((await h.send({ ...commit, url: 'http://evil.test/commit' })).status).toBe(403);
      expect(h.visits).toEqual(['/redirect']);
    } finally { await h.close(); }
  });
  it('B4-DL-001 default attachment response suppresses filename and bytes instead of forwarding a download', async () => {
    const h = await fixture();
    try {
      const response = await h.send({ url: 'http://shop.test/attachment', method: 'GET', body: '', contentType: null });
      expect(response).toEqual({ status: 403, body: 'browse_refused' }); expect(response.body).not.toContain('FAKE payload');
    } finally { await h.close(); }
  });
  it('B4-JOB-001 missing proxy credential and off-origin request cannot reach local destination', async () => {
    const h = await fixture();
    try {
      expect((await h.send(commit, false)).status).toBe(407);
      expect((await h.send({ ...commit, url: 'http://evil.test/commit' })).status).toBe(403);
      expect(h.visits).toEqual([]);
    } finally { await h.close(); }
  });
});
