import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRemoteBrowserRuntime, type RemoteBrowserRuntimeOptions } from '../src/browser/remote-runtime.js';
import { StepRecorder } from '../src/browser/step-log.js';
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach(d => rmSync(d, { recursive: true, force: true })));
function fixture() {
  let url = 'about:blank';
  let input = false;
  const page = { goto: vi.fn(async (u: string) => { url = u; }), url: () => url, title: async () => 'Example Domain', locator: () => ({ count: async () => input ? 1 : 0, ariaSnapshot: async () => '- heading "Example Domain"' }), screenshot: vi.fn(async () => Buffer.from('png')), close: vi.fn(async () => {}), on: vi.fn() };
  const context = { newPage: async () => page, close: vi.fn(async () => {}), route: vi.fn(async () => {}), routeWebSocket: vi.fn(async () => {}), on: vi.fn() };
  const browser = { newContext: vi.fn(async () => context), contexts: vi.fn(() => ['shared-profile']), close: vi.fn() };
  const dir = mkdtempSync(join(tmpdir(), 'remote-runtime-')); dirs.push(dir);
  const options: RemoteBrowserRuntimeOptions = { env: { TM8_GENERAL_BROWSER: '1', TM8_GENERAL_BROWSER_READONLY: '1' }, binding: { taskId: 'task-12345678', sessionId: 'session', ownerId: 'owner' }, policy: { taskId: 'task-12345678', allowedHosts: ['example.com'] }, recorder: new StepRecorder(dir), endpoint: { url: 'wss://cdp.example.com/browser', headers: { Authorization: 'secret' }, allowedOrigins: ['wss://cdp.example.com'] }, publicOrigins: ['https://example.com'], publicEgressEnforced: true, authorizeBinding: vi.fn(async () => true), connect: vi.fn(async () => browser) };
  return { options, page, context, browser, input: () => { input = true; } };
}
describe('rootless remote read-only runtime', () => {
  it('defaults off before connecting and scrubs endpoint errors', async () => {
    const f = fixture(); f.options.env = {};
    await expect(createRemoteBrowserRuntime(f.options)).rejects.toThrow('Remote browser unavailable');
    expect(f.options.connect).not.toHaveBeenCalled();
    f.options.env = { TM8_GENERAL_BROWSER: '1', TM8_GENERAL_BROWSER_READONLY: '1' };
    f.options.connect = async () => { throw new Error('secret provider endpoint'); };
    await expect(createRemoteBrowserRuntime(f.options)).rejects.toThrow(/^Remote browser unavailable$/);
  });
  it('creates and closes only owned context despite existing default profile', async () => {
    const f = fixture(); const runtime = await createRemoteBrowserRuntime(f.options);
    expect((await runtime.listTools()).map(t => t.name)).toEqual(['browser_navigate', 'browser_snapshot', 'browser_take_screenshot', 'browser_close']);
    const result = await runtime.callTool('browser_navigate', { url: 'https://example.com/' });
    expect(JSON.stringify(result)).toContain('Example Domain');
    expect(JSON.stringify(result)).toContain('untrusted_web_content');
    await runtime.close(); await runtime.close();
    expect(f.context.close).toHaveBeenCalledTimes(1);
    expect(f.browser.contexts).not.toHaveBeenCalled(); expect(f.browser.close).toHaveBeenCalledTimes(1);
  });
  it('blocks mutation, raw input, credentials, queries, off-origin and recorder leaks', async () => {
    const f = fixture(); const record = vi.spyOn(f.options.recorder, 'write'); const runtime = await createRemoteBrowserRuntime(f.options);
    for (const [name, args] of [['browser_type', { text: 'passport' }], ['browser_snapshot', { text: 'otp' }], ['browser_navigate', { url: 'https://example.com/?card=secret' }], ['browser_navigate', { url: 'https://localhost/' }]] as const) expect((await runtime.callTool(name, args)).isError).toBe(true);
    expect(record).not.toHaveBeenCalled(); expect(f.page.goto).not.toHaveBeenCalled(); await runtime.close();
  });
  it('suppresses all observations on input pages and revokes binding before each action', async () => {
    const f = fixture(); const runtime = await createRemoteBrowserRuntime(f.options); f.input();
    expect((await runtime.callTool('browser_navigate', { url: 'https://example.com/' })).isError).toBe(true);
    expect((await runtime.callTool('browser_take_screenshot', {})).isError).toBe(true); expect(f.page.screenshot).not.toHaveBeenCalled();
    f.options.authorizeBinding = async () => false;
    expect((await runtime.callTool('browser_snapshot', {})).isError).toBe(true); await runtime.close();
  });
  it('intercepts requests and denies POST, private destinations and websocket traffic', async () => {
    const f = fixture(); const runtime = await createRemoteBrowserRuntime(f.options);
    const handler = f.context.route.mock.calls[0]![1] as unknown as (r: any) => Promise<void>;
    for (const [method,url] of [['POST','https://example.com/'],['GET','https://127.0.0.1/'],['GET','https://example.com/']]) {
      const route = { request: () => ({ method: () => method, url: () => url }), continue: vi.fn(), abort: vi.fn() }; await handler(route);
      expect(method === 'GET' && url === 'https://example.com/' ? route.continue : route.abort).toHaveBeenCalled();
    }
    await runtime.close();
  });
  it('disconnects even when context cleanup or setup fails', async () => {
    const f=fixture(); f.context.close.mockRejectedValue(new Error('private diagnostic'));
    const runtime=await createRemoteBrowserRuntime(f.options);
    await expect(runtime.close()).rejects.toThrow('Remote browser cleanup unavailable');
    expect(f.browser.close).toHaveBeenCalledTimes(1);
    const g=fixture(); g.browser.newContext.mockRejectedValue(new Error('private diagnostic'));
    await expect(createRemoteBrowserRuntime(g.options)).rejects.toThrow(/^Remote browser unavailable$/);
    expect(g.browser.close).toHaveBeenCalledTimes(1);
  });

});
