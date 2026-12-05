import { readFileSync } from 'node:fs';
import { access } from 'node:fs/promises';
import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import { LocalDisposableDriver } from '../../src/drivers/local-disposable.js';
import { EgressPolicy, FixtureTransport, startFixtureProxy } from '../../src/egress.js';
import { FixtureDomAdapter } from '../../src/forms/dom-adapter.js';
import { scope, origin } from '../helpers.js';

// Explicit real-browser run under mother's heavy lock. Never install a browser or retry without sandbox.
const browser = process.env.TM8_BROWSE_BROWSER_TEST === '1' ? describe : describe.skip;
browser('TM-AUTOFILL / TM-SESS: sandboxed local browser and independently enforced proxy', () => {
  it('B4-FILL-002 / B4-APP-003 / B4-LOOK-004 / B4-SESS-002 scripts, double-submit and redirect cannot commit; fresh profile clears fake state', async () => {
    let effects = 0, offsite = 0;
    const fixture = createServer((req, res) => {
      if (req.url === '/commit') effects++;
      if (req.url === '/offsite') offsite++;
      if (req.url === '/redirect') { res.writeHead(302, { location: 'http://evil.test/offsite' }); res.end(); return; }
      res.setHeader('content-type', 'text/html');
      res.end(readFileSync(new URL('../../fixtures/adversarial/injection.html', import.meta.url), 'utf8'));
    });
    await new Promise<void>(r => fixture.listen(0, '127.0.0.1', r));
    const address = fixture.address(); if (!address || typeof address === 'string') throw Error('fixture');
    const policy = new EgressPolicy([
      ...['/', '/redirect'].map(path => ({ origin, path, method: 'GET' as const, effect: 'read' as const, validateQuery: (q: URLSearchParams) => [...q].length === 0, validateBody: (b: string) => b === '' })),
      { origin, path: '/commit', method: 'POST', effect: 'commit', validateQuery: () => true, validateBody: () => true },
    ], true);
    policy.addOrigin({ origin, role: 'navigation', purpose: 'adversarial fixture', approvedBy: 'fake-owner', approvalId: 'origin-1', addedAt: 'fixture' });
    const proxy = await startFixtureProxy(policy, new FixtureTransport(new Map([[origin, `http://127.0.0.1:${address.port}`], ['http://evil.test', `http://127.0.0.1:${address.port}`]])));
    const driver = new LocalDisposableDriver({ mode: 'fixture', executablePath: process.env.TM8_BROWSE_EXECUTABLE,
      env: { LD_LIBRARY_PATH: '/home/tm8/prod-data/tools/browser/libs/usr/lib/x86_64-linux-gnu', LD_PRELOAD: '/home/tm8/prod-data/tools/browser/nopkey.so', FONTCONFIG_FILE: '/home/tm8/prod-data/tools/browser/fonts.conf' } });
    let first: Awaited<ReturnType<typeof driver.launch>> | undefined, second: typeof first;
    try {
      first = await driver.launch({ scope, proxyServer: proxy.url });
      await first.page.goto(origin);
      const form = await first.page.$('form'); if (!form) throw Error('fixture form missing');
      const adapter = await FixtureDomAdapter.attach(form as import('playwright-core').ElementHandle<HTMLFormElement>, { documentId: 'doc', documentVersion: 1, frameOrigin: origin, elementRef: null, formRef: 'form' }, { recipient: { label: 'Recipient', classification: 'synthetic_personal' }, note: { label: 'Note', classification: 'synthetic_personal' } });
      const before = await adapter.read();
      await adapter.write(before, before.fields.map(f => ({ fieldRef: f.fieldRef, label: f.label, inputKind: f.inputKind, value: 'FAKE Filled', source: 'fake_profile', classification: f.classification })));
      expect(effects).toBe(0);
      // Test direct script effects independently of event-free fill. The proxy receives no reservation.
      await first.page.evaluate(async () => {
        await Promise.allSettled([fetch('/commit', { method: 'POST', body: 'unapproved' }), fetch('/commit', { method: 'POST', body: 'unapproved' })]);
        navigator.sendBeacon('/commit', 'unapproved');
        localStorage.setItem('FAKE_STATE', 'FAKE_profile_marker');
        document.cookie = 'FAKE_COOKIE=FAKE_profile_marker';
      });
      expect(effects).toBe(0);
      await adapter.close();
      await Promise.all([first.page.waitForNavigation().catch(() => {}), first.page.evaluate(() => document.querySelector('form')!.submit()).catch(() => {})]);
      expect(effects).toBe(0);
      await first.page.goto(origin + '/redirect').catch(() => {});
      expect(offsite).toBe(0); expect(effects).toBe(0);
      const oldProfile = first.profilePath; await first.close(); await expect(access(oldProfile)).rejects.toThrow();
      second = await driver.launch({ scope: { ...scope, taskId: 'other-task', sessionId: 'other-session' }, proxyServer: proxy.url });
      expect(second.profilePath).not.toBe(oldProfile); await second.page.goto(origin);
      expect(await second.page.evaluate(() => localStorage.getItem('FAKE_STATE'))).toBeNull();
      expect((await second.context.cookies()).find(c => c.name === 'FAKE_COOKIE')).toBeUndefined();
      expect(second.context.serviceWorkers()).toHaveLength(0);
    } finally {
      await first?.close(); await second?.close(); await proxy.close(); fixture.closeAllConnections();
      await new Promise<void>(r => fixture.close(() => r()));
    }
  }, 30_000);
});
