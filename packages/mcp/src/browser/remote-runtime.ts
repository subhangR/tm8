/** Trusted service API, never a model tool: credentials and callbacks stay in the host. */
import { BrowserGuard, type BrowserGuardOptions, type McpToolResult, type UpstreamMcp } from './guard.js';

export interface RemoteBrowserBinding { taskId: string; sessionId: string; ownerId: string }
// Deliberately small transport port, also used by deterministic safety tests.
export interface RemotePage {
  goto(url: string): Promise<unknown>;
  url(): string;
  title(): Promise<string>;
  locator(selector: string): { count(): Promise<number>; ariaSnapshot(): Promise<string> };
  screenshot(options: { type: 'png'; mask: unknown[] }): Promise<Buffer>;
  close(): Promise<void>;
  on(event: string, listener: (...args: any[]) => void): unknown;
}
export interface RemoteContext {
  newPage(): Promise<RemotePage>;
  close(): Promise<void>;
  route(pattern: string, handler: (route: any) => Promise<void>): Promise<void>;
  routeWebSocket(pattern: string, handler: (route: any) => void): Promise<void>;
  on(event: string, listener: (...args: any[]) => void): unknown;
}
export interface RemoteConnection { close(): Promise<void>; newContext(options: Record<string, unknown>): Promise<RemoteContext> }
export interface RemoteBrowserRuntimeOptions {
  env: NodeJS.ProcessEnv;
  binding: RemoteBrowserBinding;
  policy: BrowserGuardOptions['policy'];
  recorder: BrowserGuardOptions['recorder'];
  verifier?: BrowserGuardOptions['verifier'];
  endpoint: { url: string; headers: Record<string, string>; allowedOrigins: readonly string[] };
  /** Trusted authorization check; called again before each tool and request. */
  authorizeBinding(binding: Readonly<RemoteBrowserBinding>): Promise<boolean>;
  /** Vetted exact public HTTPS origins; gateway must also enforce public DNS/egress. */
  publicOrigins: readonly string[];
  /** Trusted infrastructure attestation; CDP routing alone cannot prevent DNS rebinding. */
  publicEgressEnforced: true;
  connect?: (url: string, options: { headers: Record<string, string>; timeout: number }) => Promise<RemoteConnection>;
}
/** Shared guarded surface for trusted local and CDP transports. */
export type ReadonlyBrowserRuntimeOptions = Omit<RemoteBrowserRuntimeOptions, 'endpoint' | 'connect'> & {
  createContext(): Promise<{ context: RemoteContext; close(): Promise<void> }>;
};
const names = ['browser_navigate', 'browser_snapshot', 'browser_take_screenshot', 'browser_close'];
const failure = (): McpToolResult => ({ isError: true, content: [{ type: 'text', text: 'Remote browser refused or unavailable' }] });
function publicOrigin(raw: string): string {
  const u = new URL(raw);
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.pathname !== '/' || u.search || u.hash
    || !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(u.hostname)
    || /\.(?:localhost|local|internal|test|invalid)$/i.test(u.hostname)) throw new Error('Invalid public origin');
  return u.origin;
}
export async function createReadonlyBrowserRuntime(options: ReadonlyBrowserRuntimeOptions): Promise<UpstreamMcp & { close(): Promise<void> }> {
  let context: RemoteContext | undefined;
  let dispose: (() => Promise<void>) | undefined;
  let closing: Promise<void> | undefined;
  let closed = false;
  let tail = Promise.resolve();
  const binding = Object.freeze({ ...options.binding });
  const origins = new Set(options.publicOrigins.map(publicOrigin));
  const active = async () => !closed && options.env.TM8_GENERAL_BROWSER === '1'
    && options.env.TM8_GENERAL_BROWSER_READONLY === '1' && await options.authorizeBinding(binding);
  const close = async () => {
    if (closing) return closing;
    closed = true;
    closing = (async () => {
      let failed = false;
      try { await context?.close(); } catch { failed = true; }
      // connectOverCDP Browser.close disconnects this connection after owned context cleanup.
      try { await dispose?.(); } catch { failed = true; }
      if (failed) throw new Error('Remote browser cleanup unavailable');
    })();
    return closing;
  };
  try {
    if (!binding.ownerId || !binding.sessionId || binding.taskId !== options.policy.taskId
      || options.publicEgressEnforced !== true || options.policy.storageStatePath || options.policy.allowDataUrls || !origins.size || !await active()) throw new Error();
    const lease = await options.createContext();
    dispose = lease.close;
    const owned = context = lease.context;
    const allowed = (raw: string) => {
      try { const u = new URL(raw); return !u.username && !u.password && !u.search && !u.hash && origins.has(u.origin); } catch { return false; }
    };
    await owned.route('**/*', async route => {
      const request = route.request();
      if (await active() && ['GET', 'HEAD'].includes(request.method()) && allowed(request.url())) await route.continue();
      else await route.abort();
    });
    await owned.routeWebSocket('**/*', route => route.close());
    let page: RemotePage | undefined;
    owned.on('page', (other: RemotePage) => {
      if (page && other !== page) void other.close().catch(() => {});
      other.on('download', download => { void download.cancel().catch(() => {}); });
      other.on('dialog', dialog => { void dialog.dismiss().catch(() => {}); });
      other.on('filechooser', () => { void close().catch(() => {}); });
    });
    page = await owned.newPage();
    const current = page;
    const upstream: UpstreamMcp = {
      async listTools() { return names.map(name => ({ name, description: 'Read-only public staging browser; no accounts or input.', inputSchema: { type: 'object' as const, properties: name === 'browser_navigate' ? { url: { type: 'string' } } : {}, ...(name === 'browser_navigate' ? { required: ['url'] } : {}) } })); },
      async callTool(name, args) {
        try {
          if (!await active() || !names.includes(name)) return failure();
          if (name === 'browser_close') { await close(); return { content: [] }; }
          if (name === 'browser_navigate') {
            if (typeof args.url !== 'string' || !allowed(args.url)) return failure();
            await current.goto(args.url);
          }
          if (!await active() || !allowed(current.url())) return failure();
          // Suppress ALL observations on any input-bearing page; no secret echo or screenshot.
          if (await current.locator('input, textarea, select, [contenteditable]').count()) return failure();
          if (name === 'browser_take_screenshot') {
            const bytes = await current.screenshot({ type: 'png', mask: [] });
            return { content: [{ type: 'image', data: bytes.toString('base64'), mimeType: 'image/png' }] };
          }
          const title = await current.title();
          const snapshot = await current.locator('body').ariaSnapshot();
          return { content: [{ type: 'text', text: `- Page URL: ${current.url()}\n- Page Title: ${title}\n### Snapshot\n\`\`\`yaml\n${snapshot}\n\`\`\`` }] };
        } catch { return failure(); }
      },
    };
    const guard = new BrowserGuard({ policy: { ...options.policy, allowedHosts: [...options.policy.allowedHosts] }, upstream, recorder: options.recorder, ...(options.verifier ? { verifier: options.verifier } : {}), screenshots: false });
    return {
      listTools: () => guard.listTools(),
      callTool(name, args) {
        // Reject raw/sensitive input before the recorder sees arguments. No hidden direct dispatch.
        const keys = Object.keys(args);
        if (name === 'browser_navigate' && (typeof args.url !== 'string' || !allowed(args.url))) return Promise.resolve(failure());
        if (!names.includes(name) || keys.some(k => name !== 'browser_navigate' || k !== 'url')) return Promise.resolve(failure());
        const run = tail.then(() => guard.callTool(name, args));
        tail = run.then(() => {}, () => {});
        return run;
      },
      async close() { await tail; try { await close(); } catch { throw new Error('Remote browser cleanup unavailable'); } },
    };
  } catch {
    await close().catch(() => {});
    throw new Error('Remote browser unavailable');
  }
}

/** Remote alternative: validation and disposal happen before shared tool admission. */
export async function createRemoteBrowserRuntime(options: RemoteBrowserRuntimeOptions): Promise<UpstreamMcp & { close(): Promise<void> }> {
  return createReadonlyBrowserRuntime({ ...options, async createContext() {
    const endpoint = new URL(options.endpoint.url);
    if (!['https:', 'wss:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash
      || !options.endpoint.allowedOrigins.includes(endpoint.origin)
      || Object.entries(options.endpoint.headers).some(([k,v]) => !k || !v || /[\r\n]/.test(k + v))) throw new Error();
    const connect = options.connect ?? (async (url, opts) => {
      const moduleName = 'playwright-core';
      const { chromium } = await import(moduleName);
      return chromium.connectOverCDP(url, opts);
    });
    const connection = await connect(endpoint.href, { headers: { ...options.endpoint.headers }, timeout: 15000 });
    try {
      // Never inspect or reuse the service default context.
      const context = await connection.newContext({ acceptDownloads: false, serviceWorkers: 'block', permissions: [], javaScriptEnabled: false });
      return { context, close: () => connection.close() };
    } catch {
      await connection.close().catch(() => {});
      throw new Error('Remote browser unavailable');
    }
  }});
}
