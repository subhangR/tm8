/**
 * A closed simple browser stays closed; the SESSION no longer does. Found live on 2026-12-11: after
 * one browser_close every later call was refused for the rest of the WhatsApp session.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createRestartingSimpleBrowserRuntime, createSimpleBrowserRuntime, type SimpleBrowserRuntime, type SimpleBrowserRuntimeOptions } from '../src/browser/simple-runtime.js';
import { StepRecorder } from '../src/browser/step-log.js';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const done of cleanups.splice(0).reverse()) await done(); });

/** A stand-in browser: closes on browser_close, answers every other tool while open. */
function stub(id: number) {
  let closed = false;
  const runtime: SimpleBrowserRuntime = {
    listTools: async () => [],
    callTool: vi.fn(async (name: string) => {
      if (closed) return { isError: true, content: [{ type: 'text' as const, text: 'closed' }] };
      if (name === 'browser_close') { closed = true; return { content: [] }; }
      return { content: [{ type: 'text' as const, text: `browser ${id}` }] };
    }),
    close: vi.fn(async () => { closed = true; }),
    isClosed: () => closed,
  };
  return runtime;
}
const options = { env: { TM8_BROWSER_SIMPLE: '1' } } as unknown as SimpleBrowserRuntimeOptions;
const text = (result: { content: Array<{ text?: string }> }) => result.content[0]?.text;

it('starts a fresh browser on the next call after browser_close, and never from browser_close itself', async () => {
  const made: SimpleBrowserRuntime[] = [];
  const create = vi.fn(async () => { const r = stub(made.length + 1); made.push(r); return r; });
  const runtime = await createRestartingSimpleBrowserRuntime(options, create);
  expect(text(await runtime.callTool('browser_snapshot', {}))).toBe('browser 1');
  await runtime.callTool('browser_close', {});
  await runtime.callTool('browser_close', {});
  expect(create).toHaveBeenCalledTimes(1);
  expect(text(await runtime.callTool('browser_navigate', { url: 'https://example.com/' }))).toBe('browser 2');
  expect(create).toHaveBeenCalledTimes(2);
  expect(made[0]!.close).toHaveBeenCalled();
  await runtime.close();
  expect(made[1]!.close).toHaveBeenCalled();
});

it('returns the host refusal instead of a browser when the restart is not authorized', async () => {
  let n = 0;
  const create = vi.fn(async () => {
    if (++n > 1) throw new Error('Browser unavailable: authenticated requester/restart host refused.');
    return stub(1);
  });
  const runtime = await createRestartingSimpleBrowserRuntime(options, create);
  await runtime.callTool('browser_close', {});
  const refused = await runtime.callTool('browser_navigate', { url: 'https://example.com/' });
  expect(refused.isError).toBe(true);
  expect(text(refused)).toContain('restart host refused');
  await runtime.close();
});

it('caps restarts per serving process', async () => {
  let n = 0;
  const create = vi.fn(async () => stub(++n));
  const runtime = await createRestartingSimpleBrowserRuntime(options, create, 2);
  for (let i = 0; i < 2; i++) { await runtime.callTool('browser_close', {}); await runtime.callTool('browser_snapshot', {}); }
  await runtime.callTool('browser_close', {});
  const capped = await runtime.callTool('browser_snapshot', {});
  expect(capped.isError).toBe(true);
  expect(text(capped)).toContain('restart limit');
  expect(create).toHaveBeenCalledTimes(3);
  await runtime.close();
});

it('does not restart after the session itself is shut down', async () => {
  const create = vi.fn(async () => stub(1));
  const runtime = await createRestartingSimpleBrowserRuntime(options, create);
  await runtime.close();
  await runtime.callTool('browser_snapshot', {});
  expect(create).toHaveBeenCalledTimes(1);
});

const executablePath = process.env.TM8_BROWSER_EXECUTABLE_PATH;
const hasChromium = Boolean(executablePath && existsSync(executablePath));
const HOST = 'restart.e2e.example';

it.skipIf(!hasChromium)('real Chromium: close, then navigate again in the same session with a new empty profile', async () => {
  const server = createServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }); response.end('<!doctype html><p>restart fixture page</p>'); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  cleanups.push(() => new Promise<void>(resolve => server.close(() => resolve())));
  const port = (server.address() as { port: number }).port;
  const dir = mkdtempSync(join(tmpdir(), 'simple-browser-restart-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const profiles: string[] = [];
  const runtime = await createRestartingSimpleBrowserRuntime({
    env: { TM8_BROWSER_SIMPLE: '1' },
    binding: { ownerId: 'e2e-owner', sessionId: 'e2e-session-12345678' },
    recorder: new StepRecorder(dir),
    executablePath: executablePath!,
    resolve: async () => [{ address: '93.184.216.34', family: 4 }],
    launch: (profile, launchOptions) => {
      profiles.push(profile);
      return chromium.launchPersistentContext(profile, { ...launchOptions,
        args: [...(launchOptions?.args ?? []), `--host-resolver-rules=MAP ${HOST} 127.0.0.1:${port}`,
          '--disable-features=HttpsUpgrades,HttpsFirstBalancedMode,HttpsFirstModeV2'] });
    },
  }, createSimpleBrowserRuntime);
  cleanups.push(() => runtime.close().catch(() => {}));
  const first = await runtime.callTool('browser_navigate', { url: `http://${HOST}/` });
  expect(String(first.content[0]!.text)).toContain('restart fixture page');
  await runtime.callTool('browser_close', {});
  expect(existsSync(profiles[0]!)).toBe(false);
  const again = await runtime.callTool('browser_navigate', { url: `http://${HOST}/` });
  expect(again.isError, JSON.stringify(again.content)).not.toBe(true);
  expect(String(again.content[0]!.text)).toContain('restart fixture page');
  expect(profiles).toHaveLength(2);
  expect(profiles[1]).not.toBe(profiles[0]);
});

it('gives every restarted browser its own host client (new job id), never reusing the finished one', async () => {
  const hosts: unknown[] = [];
  const first = { start: vi.fn(), authorize: vi.fn(), finish: vi.fn() };
  const create = vi.fn(async (o: SimpleBrowserRuntimeOptions) => { hosts.push(o.host); return stub(hosts.length); });
  let n = 0;
  const freshHost = vi.fn(() => ({ start: vi.fn(), authorize: vi.fn(), finish: vi.fn(), id: ++n }) as never);
  const runtime = await createRestartingSimpleBrowserRuntime({ ...options, host: first as never }, create, 10, freshHost);
  await runtime.callTool('browser_close', {}); await runtime.callTool('browser_snapshot', {});
  await runtime.callTool('browser_close', {}); await runtime.callTool('browser_snapshot', {});
  expect(hosts[0]).toBe(first);
  expect(freshHost).toHaveBeenCalledTimes(2);
  expect(new Set(hosts).size).toBe(3);
  await runtime.close();
});
