/**
 * Robustness found live on 2026-12-11: new-tab links were lost, and every refusal read "private
 * fields require a secure no-save handoff" whatever the cause. Real headless Chromium, loopback fixture.
 */
import { afterEach, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createSimpleBrowserRuntime } from '../src/browser/simple-runtime.js';
import { StepRecorder } from '../src/browser/step-log.js';

const executablePath = process.env.TM8_BROWSER_EXECUTABLE_PATH;
const hasChromium = Boolean(executablePath && existsSync(executablePath));
const HOST = 'robust.e2e.example';
const DEAD = 'dead.e2e.example';
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const done of cleanups.splice(0).reverse()) await done(); });

const pages: Record<string, string> = {
  '/': `<!doctype html><html><body>
    <a href="/hotel" target="_blank">Grand Hotel</a>
    <a href="http://10.0.0.5/admin" target="_blank">Internal admin</a>
    <button id="go" onclick="this.remove()">Vanish</button></body></html>`,
  '/hotel': `<!doctype html><html><body><h1>Grand Hotel details</h1><p>Room from AED 650</p></body></html>`,
};

async function setup() {
  const server = createServer((q, r) => { const body = pages[q.url ?? '']; if (!body) return void r.writeHead(404).end(); r.writeHead(200, { 'content-type': 'text/html' }); r.end(body); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  cleanups.push(() => new Promise<void>(resolve => server.close(() => resolve())));
  const port = (server.address() as { port: number }).port;
  const dir = mkdtempSync(join(tmpdir(), 'simple-browser-robust-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const runtime = await createSimpleBrowserRuntime({
    env: { TM8_BROWSER_SIMPLE: '1' },
    binding: { ownerId: 'e2e-owner', sessionId: 'e2e-session-12345678' },
    recorder: new StepRecorder(dir),
    executablePath: executablePath!,
    resolve: async () => [{ address: '93.184.216.34', family: 4 }],
    launch: (profile, options) => chromium.launchPersistentContext(profile, { ...options,
      // DEAD maps to a closed port, so Chromium itself reports a connection failure.
      args: [...(options?.args ?? []), `--host-resolver-rules=MAP ${HOST} 127.0.0.1:${port}, MAP ${DEAD} 127.0.0.1:9`,
        '--disable-features=HttpsUpgrades,HttpsFirstBalancedMode,HttpsFirstModeV2'] }),
  });
  cleanups.push(() => runtime.close().catch(() => {}));
  return runtime;
}
const text = (r: { content: Array<{ text?: string }> }) => String(r.content[0]?.text ?? '');

it.skipIf(!hasChromium)('follows a new-tab link in the agent tab, but never to a private address', async () => {
  const runtime = await setup();
  const home = text(await runtime.callTool('browser_navigate', { url: `http://${HOST}/` }));
  const hotel = /link "Grand Hotel" \[ref=(e\d+)\]/.exec(home)?.[1];
  const admin = /link "Internal admin" \[ref=(e\d+)\]/.exec(home)?.[1];
  expect(hotel && admin, home).toBeTruthy();
  const opened = await runtime.callTool('browser_click', { target: hotel });
  expect(opened.isError, text(opened)).not.toBe(true);
  expect(text(opened)).toContain('Grand Hotel details');

  const back = text(await runtime.callTool('browser_navigate', { url: `http://${HOST}/` }));
  const admin2 = /link "Internal admin" \[ref=(e\d+)\]/.exec(back)?.[1];
  const blocked = await runtime.callTool('browser_click', { target: admin2 });
  expect(blocked.isError).toBe(true);
  expect(text(blocked)).toContain('not on the public internet');
  // The agent is still on the public page; nothing private was opened.
  expect(text(await runtime.callTool('browser_snapshot', {}))).toContain('Grand Hotel');
}, 60000);

it.skipIf(!hasChromium)('says why: private address, stale ref, and a site that does not load', async () => {
  const runtime = await setup();
  expect(text(await runtime.callTool('browser_navigate', { url: 'http://127.0.0.1/' }))).toContain('not on the public internet');
  const home = text(await runtime.callTool('browser_navigate', { url: `http://${HOST}/` }));
  const vanish = /button "Vanish" \[ref=(e\d+)\]/.exec(home)?.[1];
  await runtime.callTool('browser_click', { target: vanish });
  expect(text(await runtime.callTool('browser_click', { target: vanish }))).toContain('stale');
  const dead = text(await runtime.callTool('browser_navigate', { url: `http://${DEAD}/` }));
  expect(dead).toMatch(/did not load \(net::ERR_[A-Z_]+\)/);
  expect(dead).not.toContain('private fields');
}, 60000);
