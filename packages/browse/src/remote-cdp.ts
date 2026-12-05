/** Trusted executor capability. Never expose broker, endpoint or headers to chat/model. */
import { randomUUID } from 'node:crypto';
import { chromium, type Browser, type BrowserContext } from 'playwright-core';
import type { BrowserDriver, BrowserLaunch, DisposableBrowser } from './drivers/driver.js';
import type { Scope } from './contract.js';
import { refuse } from './errors.js';

export interface RemoteBinding extends Scope { generation: string }
export interface RemoteLease {
  id: string;
  binding: RemoteBinding;
  /** Dedicated, empty profile/browser; never a shared default CDP context. */
  profileId: string;
  /** Broker must enforce expiry server-side, including after client process death. */
  expiresAt: number;
  endpoint: string;
  headers: Record<string, string>;
  attestation: {
    dedicatedBrowser: true;
    sandboxed: true;
    persistentProfile: false;
    freshProfile: true;
    enforcedProxy: string;
    directEgressDenied: true;
    policy: 'seat-fixture-v1';
  };
}
export interface RemoteLeaseBroker {
  /** Must provision external network enforcement BEFORE exposing a CDP endpoint. */
  acquire(request: { binding: RemoteBinding; proxyServer: string; policy: 'seat-fixture-v1' }): Promise<RemoteLease>;
  /** Idempotently revoke endpoint credentials, terminate browser and erase profile.
   * Must also clean a partially provisioned acquire that threw before returning a lease. */
  revoke(binding: RemoteBinding): Promise<void>;
}
export interface RemoteCdpOptions {
  broker: RemoteLeaseBroker;
  /** Trusted service origin allowlist; credentials use headers, never URL parameters. */
  endpointOrigins: readonly string[];
  env: NodeJS.ProcessEnv;
  /** Test transport injection; production default is playwright-core, never local Chromium. */
  connect?: (endpoint: string, options: { headers: Record<string, string>; timeout: number }) => Promise<Browser>;
}
function enabled(env: NodeJS.ProcessEnv): boolean {
  return env.TM8_BROWSE_MODE === 'fixture' && env.TM8_BROWSE_CHAT === '1'
    && env.TM8_WHATSAPP_SEAT_AGENT === '1' && env.TM8_BRIDGE_ASKS === '1';
}
function sameBinding(a: RemoteBinding, b: RemoteBinding): boolean {
  return a.ownerId === b.ownerId && a.taskId === b.taskId && a.sessionId === b.sessionId
    && a.jobId === b.jobId && a.policyVersion === b.policyVersion && a.generation === b.generation;
}
export class RemoteCdpDriver implements BrowserDriver {
  readonly kind = 'remote-cdp' as const;
  #dirty = false;
  #usedProfiles = new Set<string>();
  #usedLeases = new Set<string>();
  constructor(private readonly options: RemoteCdpOptions) {}
  async launch({ scope, proxyServer }: BrowserLaunch): Promise<DisposableBrowser> {
    if (!enabled(this.options.env)) refuse('disabled');
    if (this.#dirty) refuse('isolation_unavailable');
    const binding: RemoteBinding = { ...scope, generation: randomUUID() };
    let browser: Browser | undefined;
    let context: BrowserContext | undefined;
    let cleanup: Promise<void> | undefined;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    const close = (): Promise<void> => cleanup ??= (async () => {
      clearTimeout(expiry);
      // Every step is attempted even if another fails. Never leak provider error text.
      const results = await Promise.allSettled([
        Promise.resolve().then(() => context?.close()),
        Promise.resolve().then(() => browser?.close()),
        Promise.resolve().then(() => this.options.broker.revoke({ ...binding })),
      ]);
      if (results.some(r => r.status === 'rejected')) {
        this.#dirty = true;
        refuse('isolation_unavailable');
      }
    })();
    try {
      const proxy = new URL(proxyServer);
      if (proxy.protocol !== 'http:' || !proxy.username || !proxy.password || !proxy.port
        || proxy.pathname !== '/' || proxy.search || proxy.hash) refuse('isolation_unavailable');
      const lease = await this.options.broker.acquire({ binding: { ...binding }, proxyServer, policy: 'seat-fixture-v1' });
      const endpoint = new URL(lease.endpoint);
      const a = lease.attestation;
      if (!Number.isFinite(lease.expiresAt) || lease.expiresAt <= Date.now() || lease.expiresAt > Date.now() + 20 * 60000
        || !sameBinding(lease.binding, binding) || !lease.id || !lease.profileId
        || this.#usedProfiles.has(lease.profileId) || this.#usedLeases.has(lease.id)
        || endpoint.protocol !== 'https:' && endpoint.protocol !== 'wss:'
        || endpoint.username || endpoint.password || endpoint.search || endpoint.hash
        || !this.options.endpointOrigins.includes(endpoint.origin)
        || !Object.keys(lease.headers).length || Object.values(lease.headers).some(v => !v || /[\r\n]/.test(v))
        || a.sandboxed !== true || a.persistentProfile !== false || a.dedicatedBrowser !== true || a.freshProfile !== true || a.directEgressDenied !== true
        || a.enforcedProxy !== proxyServer || a.policy !== 'seat-fixture-v1') refuse('isolation_unavailable');
      this.#usedProfiles.add(lease.profileId);
      this.#usedLeases.add(lease.id);
      browser = await (this.options.connect ?? ((url, opts) => chromium.connectOverCDP(url, opts)))(lease.endpoint, { headers: { ...lease.headers }, timeout: 15000 });
      // CDP's preexisting/default context is forbidden. Broker must expose a fresh browser.
      if (browser.contexts().length !== 0) refuse('isolation_unavailable');
      context = await browser.newContext({ acceptDownloads: false, serviceWorkers: 'block', permissions: [], ignoreHTTPSErrors: false });
      const active = context;
      await active.routeWebSocket('**/*', route => route.close());
      active.on('page', page => {
        if (active.pages().length > 1) { void page.close().catch(() => close().catch(() => {})); return; }
        page.on('download', download => { void download.cancel().catch(() => close().catch(() => {})); });
        page.on('dialog', dialog => { void dialog.dismiss().catch(() => close().catch(() => {})); });
        page.on('filechooser', () => { void close().catch(() => {}); });
      });
      const page = await active.newPage();
      if (!enabled(this.options.env) || cleanup || lease.expiresAt <= Date.now()) refuse('isolation_unavailable');
      expiry = setTimeout(() => { void close().catch(() => {}); }, lease.expiresAt - Date.now());
      expiry.unref();
      return { context: active, page, profilePath: `remote:${binding.generation}`, close };
    } catch {
      await close();
      refuse('isolation_unavailable');
    }
  }
}
