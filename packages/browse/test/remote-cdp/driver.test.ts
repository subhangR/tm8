import { describe, it, expect, vi } from 'vitest';
import type { Browser } from 'playwright-core';
import { RemoteCdpDriver, type RemoteLease, type RemoteBinding } from '../../src/remote-cdp.js';
const env = { TM8_BROWSE_MODE: 'fixture', TM8_BROWSE_CHAT: '1', TM8_WHATSAPP_SEAT_AGENT: '1', TM8_BRIDGE_ASKS: '1' };
const scope = { ownerId: 'owner', taskId: 'task', sessionId: 'session', jobId: 'job', policyVersion: 1 };
const proxyServer = 'http://fixture:secret@proxy.test:8080';
function setup(mutate: (lease: RemoteLease) => void = () => {}) {
  const context = { close: vi.fn(async () => {}), routeWebSocket: vi.fn(async () => {}), on: vi.fn(), newPage: vi.fn(async () => ({ fake: true })) };
  const browser = { close: vi.fn(async () => {}), contexts: vi.fn(() => []), newContext: vi.fn(async () => context) };
  const acquire = vi.fn(async ({ binding }: { binding: RemoteBinding }) => {
    const lease: RemoteLease = { id: binding.generation, binding: { ...binding }, profileId: binding.generation, expiresAt: Date.now() + 60000, endpoint: 'wss://cdp.test/lease', headers: { Authorization: 'Bearer SECRET' }, attestation: { dedicatedBrowser: true, sandboxed: true, persistentProfile: false, freshProfile: true, enforcedProxy: proxyServer, directEgressDenied: true, policy: 'seat-fixture-v1' } };
    mutate(lease); return lease;
  });
  const revoke = vi.fn(async () => {});
  const connect = vi.fn(async () => browser as unknown as Browser);
  const options = { env: { ...env }, broker: { acquire, revoke }, endpointOrigins: ['wss://cdp.test'], connect };
  const driver = new RemoteCdpDriver(options);
  return { driver, options, acquire, revoke, connect, context, browser };
}
describe('remote isolated lease driver (fake broker and CDP only)', () => {
  it('binds every lease to scope and fresh generation, uses auth headers, closes/revokes exactly once', async () => {
    const s = setup();
    const a = await s.driver.launch({ scope, proxyServer });
    const b = await s.driver.launch({ scope, proxyServer });
    expect(a.profilePath).not.toBe(b.profilePath);
    expect(s.acquire.mock.calls[0]![0]).toMatchObject({ binding: scope, proxyServer, policy: 'seat-fixture-v1' });
    expect(s.connect).toHaveBeenCalledWith('wss://cdp.test/lease', { headers: { Authorization: 'Bearer SECRET' }, timeout: 15000 });
    expect(s.browser.newContext).toHaveBeenCalledWith({ acceptDownloads: false, serviceWorkers: 'block', permissions: [], ignoreHTTPSErrors: false });
    await Promise.all([a.close(), a.close()]); await b.close();
    expect(s.revoke).toHaveBeenCalledTimes(2);
    expect(s.context.close).toHaveBeenCalledTimes(2);
  });
  for (const key of Object.keys(env)) it(`requires exact flag ${key}`, async () => {
    const s = setup(); s.options.env[key as keyof typeof env] = 'live';
    await expect(s.driver.launch({ scope, proxyServer })).rejects.toThrow('disabled');
    expect(s.acquire).not.toHaveBeenCalled();
  });
  for (const key of [...Object.keys(scope), 'generation']) it(`rejects mismatched ${key} and revokes before connect`, async () => {
    const s = setup(l => Object.assign(l.binding, { [key]: 'wrong' }));
    await expect(s.driver.launch({ scope, proxyServer })).rejects.toThrow('isolation_unavailable');
    expect(s.connect).not.toHaveBeenCalled(); expect(s.revoke).toHaveBeenCalledOnce();
  });
  const invalid: Array<[string, (l: RemoteLease) => void]> = [
    ['expired lease', l => l.expiresAt = Date.now() - 1],
    ['unbounded lease', l => l.expiresAt = Infinity],
    ['missing sandbox', l => Object.assign(l.attestation, { sandboxed: false })],
    ['persistent profile', l => Object.assign(l.attestation, { persistentProfile: true })],
    ['shared browser', l => Object.assign(l.attestation, { dedicatedBrowser: false })],
    ['reused profile', l => Object.assign(l.attestation, { freshProfile: false })],
    ['direct egress', l => Object.assign(l.attestation, { directEgressDenied: false })],
    ['different proxy', l => l.attestation.enforcedProxy = 'http://other:8080'],
    ['different policy', l => Object.assign(l.attestation, { policy: 'live' })],
    ['untrusted endpoint', l => l.endpoint = 'wss://evil.test/'],
    ['insecure endpoint', l => l.endpoint = 'http://cdp.test/'],
    ['URL secret', l => l.endpoint += '?token=SECRET'],
    ['missing auth', l => l.headers = {}],
    ['header injection', l => l.headers = { Authorization: 'SECRET\r\nX: evil' }],
  ];
  for (const [name, mutate] of invalid) it(`refuses ${name}`, async () => {
    const s = setup(mutate);
    await expect(s.driver.launch({ scope, proxyServer })).rejects.toThrow('isolation_unavailable');
    expect(s.connect).not.toHaveBeenCalled(); expect(s.revoke).toHaveBeenCalledOnce();
  });
  it('rejects a default CDP context, never adopts it', async () => {
    const s = setup(); s.browser.contexts.mockReturnValue([{}] as never[]);
    await expect(s.driver.launch({ scope, proxyServer })).rejects.toThrow('isolation_unavailable');
    expect(s.browser.newContext).not.toHaveBeenCalled(); expect(s.browser.close).toHaveBeenCalledOnce(); expect(s.revoke).toHaveBeenCalledOnce();
  });
  it('revokes partial acquisitions and sanitizes provider failures', async () => {
    const s = setup(); s.acquire.mockRejectedValueOnce(Error('SECRET'));
    await expect(s.driver.launch({ scope, proxyServer })).rejects.toThrow(/^isolation_unavailable$/);
    expect(s.revoke).toHaveBeenCalledOnce(); expect(s.connect).not.toHaveBeenCalled();
  });
  it('releases on transport/setup errors and never falls back', async () => {
    const s = setup(); s.context.newPage.mockRejectedValueOnce(Error('SECRET'));
    await expect(s.driver.launch({ scope, proxyServer })).rejects.toThrow(/^isolation_unavailable$/);
    expect(s.revoke).toHaveBeenCalledOnce(); expect(s.browser.close).toHaveBeenCalledOnce(); expect(s.context.close).toHaveBeenCalledOnce(); expect(s.connect).toHaveBeenCalledOnce();
  });
  it('cleanup failure is sticky, attempts every cleanup and poisons driver', async () => {
    const s = setup(); const a = await s.driver.launch({ scope, proxyServer });
    s.context.close.mockRejectedValueOnce(Error('SECRET'));
    await expect(a.close()).rejects.toThrow(/^isolation_unavailable$/);
    await expect(a.close()).rejects.toThrow(/^isolation_unavailable$/);
    expect(s.revoke).toHaveBeenCalledOnce(); expect(s.browser.close).toHaveBeenCalledOnce();
    await expect(s.driver.launch({ scope, proxyServer })).rejects.toThrow('isolation_unavailable');
    expect(s.acquire).toHaveBeenCalledOnce();
  });
  it('revokes on server-enforced lease expiry', async () => {
    vi.useFakeTimers();
    try {
      const s = setup(); await s.driver.launch({ scope, proxyServer });
      await vi.advanceTimersByTimeAsync(60001);
      expect(s.revoke).toHaveBeenCalledOnce(); expect(s.context.close).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });
  it('failed revoke also poisons subsequent use', async () => {
    const s = setup(); s.revoke.mockRejectedValueOnce(Error('SECRET'));
    const a = await s.driver.launch({ scope, proxyServer });
    await expect(a.close()).rejects.toThrow('isolation_unavailable');
    await expect(s.driver.launch({ scope, proxyServer })).rejects.toThrow('isolation_unavailable');
  });
  it('rejects repeated lease/profile identity', async () => {
    const s = setup(l => { l.id = 'same'; l.profileId = 'same'; });
    const a = await s.driver.launch({ scope, proxyServer }); await a.close();
    await expect(s.driver.launch({ scope, proxyServer })).rejects.toThrow('isolation_unavailable');
    expect(s.connect).toHaveBeenCalledOnce();
  });
});
