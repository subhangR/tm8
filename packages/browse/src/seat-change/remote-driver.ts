/** Trusted remote-container capability. Never expose leases, credentials, CDP or Page to a model. */
import { chromium, type Browser } from 'playwright-core';
import type { BrowserDriver, BrowserLaunch, DisposableBrowser } from '../drivers/driver.js';
import type { Scope } from '../contract.js';
import { seatAgentEnabled } from '@tm8/contract';
import { refuse } from '../errors.js';

/** Broker must authenticate the provider and independently verify its isolation evidence. */
export interface RemoteSeatLease {
  id: string;
  endpoint: string;
  /** Short-lived CDP credentials; never put these in endpoint URLs, logs or task messages. */
  headers: Record<string, string>;
  expiresAt: number;
  scope: Scope;
  proxyServer: string;
  isolation: {
    kind: 'exclusive-container';
    freshProfile: true;
    sandboxEnforced: true;
    exclusiveTask: true;
    proxyEnforced: true;
    directEgressDenied: true;
    fixtureNetworkOnly: true;
    downloadsDenied: true;
    serviceWorkersDenied: true;
    destroyProfileOnRevoke: true;
  };
  /** Opaque authenticated attestation reference; boolean fields alone are not proof. */
  attestationId: string;
}
export interface RemoteSeatLeaseBroker {
  /** Must provision one fresh container/profile with the supplied proxy before returning CDP. */
  acquire(input: { scope: Scope; proxyServer: string }): Promise<RemoteSeatLease>;
  /** Independent authenticated verification, bound to every lease field and requested scope/proxy. */
  verify(lease: RemoteSeatLease, expected: { scope: Scope; proxyServer: string }): Promise<boolean>;
  /** Idempotently terminate the remote browser/container, revoke CDP credentials and erase profile. */
  revoke(leaseId: string): Promise<void>;
  /** Authenticated positive destruction confirmation; disconnecting CDP is insufficient. */
  destroyed(leaseId: string): Promise<boolean>;
}
export type RemoteSeatCdpConnector = (endpoint: string, options: { headers: Record<string, string>; timeout: number }) => Promise<Browser>;
export interface RemoteSeatDriverOptions {
  broker: RemoteSeatLeaseBroker;
  /** Exact reviewed HTTPS/WSS service origins. Trusted configuration, never page/model input. */
  allowedServiceOrigins: readonly string[];
  env: NodeJS.ProcessEnv;
  connect?: RemoteSeatCdpConnector;
  now?: () => number;
}
function sameScope(a: Scope, b: Scope): boolean {
  return a.ownerId === b.ownerId && a.taskId === b.taskId && a.sessionId === b.sessionId && a.jobId === b.jobId && a.policyVersion === b.policyVersion;
}
/** Remote service must route this proxy address from its own namespace; localhost is not the caller. */
export class RemoteSeatContainerDriver implements BrowserDriver {
  readonly kind = 'container' as const;
  #dirty = false;
  #leases = new Set<string>();
  constructor(private options: RemoteSeatDriverOptions) {}
  async launch(input: BrowserLaunch): Promise<DisposableBrowser> {
    const { broker, env } = this.options;
    const now = this.options.now ?? Date.now;
    if (!seatAgentEnabled(env)) refuse('disabled');
    if (this.#dirty) refuse('isolation_unavailable');
    const proxy = new URL(input.proxyServer);
    if (proxy.protocol !== 'http:' || proxy.hostname !== '127.0.0.1' || !proxy.port || !proxy.username || !proxy.password || proxy.pathname !== '/' || proxy.search || proxy.hash) refuse('isolation_unavailable');
    const expected = { scope: structuredClone(input.scope), proxyServer: input.proxyServer };
    let lease: RemoteSeatLease | undefined;
    let browser: Browser | undefined;
    let registered = false;
    const cleanup = async () => {
      let failed = false;
      if (lease) {
        try { await broker.revoke(lease.id); } catch { failed = true; }
      }
      try { await browser?.close(); } catch { failed = true; }
      if (lease) {
        try { if (!await broker.destroyed(lease.id)) failed = true; } catch { failed = true; }
        if (registered) this.#leases.delete(lease.id);
      }
      if (failed) { this.#dirty = true; refuse('isolation_unavailable'); }
    };
    try {
      lease = await broker.acquire(expected);
      const endpoint = new URL(lease.endpoint);
      const allowed = this.options.allowedServiceOrigins.some(origin => {
        try { const u = new URL(origin); return ['https:', 'wss:'].includes(u.protocol) && u.origin === origin && endpoint.origin === origin; } catch { return false; }
      });
      const isolation = lease.isolation;
      if (!lease.id || !lease.attestationId || !allowed || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || !sameScope(lease.scope, expected.scope) || lease.proxyServer !== expected.proxyServer || !Number.isSafeInteger(lease.expiresAt) || lease.expiresAt <= now() || lease.expiresAt > now() + 15 * 60_000 || isolation.kind !== 'exclusive-container' || isolation.freshProfile !== true || isolation.sandboxEnforced !== true || isolation.exclusiveTask !== true || isolation.proxyEnforced !== true || isolation.directEgressDenied !== true || isolation.fixtureNetworkOnly !== true || isolation.downloadsDenied !== true || isolation.serviceWorkersDenied !== true || isolation.destroyProfileOnRevoke !== true || this.#leases.has(lease.id)) refuse('isolation_unavailable');
      this.#leases.add(lease.id); registered = true;
      if (!await broker.verify(lease, expected) || !seatAgentEnabled(env) || lease.expiresAt <= now()) refuse('isolation_unavailable');
      const connect = this.options.connect ?? ((endpoint, options) => chromium.connectOverCDP(endpoint, options));
      browser = await connect(lease.endpoint, { headers: { ...lease.headers }, timeout: 10_000 });
      if (!seatAgentEnabled(env) || lease.expiresAt <= now()) refuse('isolation_unavailable');
      const contexts = browser.contexts();
      if (contexts.length !== 1) refuse('isolation_unavailable');
      const context = contexts[0]!;
      if (context.pages().length > 1 || context.serviceWorkers().length !== 0) refuse('isolation_unavailable');
      await context.clearPermissions();
      await context.routeWebSocket('**/*', route => route.close());
      const page = context.pages()[0] ?? await context.newPage();
      // Reject inherited navigation/storage. Fresh-profile proof remains the broker's responsibility.
      if (page.url() !== 'about:blank') refuse('isolation_unavailable');
      let closing: Promise<void> | undefined;
      let expiry: ReturnType<typeof setTimeout> | undefined;
      const close = () => { if (expiry) clearTimeout(expiry); return closing ??= cleanup(); };
      page.on('download', download => { void download.cancel(); });
      page.on('dialog', dialog => { void dialog.dismiss(); });
      page.on('filechooser', () => { void close().catch(() => {}); });
      context.on('page', extra => { if (extra !== page) void close().catch(() => {}); });
      browser.on('disconnected', () => { void close().catch(() => {}); });
      // Service enforces expiry independently; this timer also tears down disconnected callers.
      if (!seatAgentEnabled(env) || lease.expiresAt <= now()) refuse('isolation_unavailable');
      expiry = setTimeout(() => { void close().catch(() => {}); }, Math.max(0, lease.expiresAt - now()));
      expiry.unref();
      return { context, page, profilePath: `remote-lease:${lease.id}`, close };
    } catch {
      try { await cleanup(); } catch { /* Fail closed and retain dirty state. */ }
      refuse('isolation_unavailable');
    }
  }
}
