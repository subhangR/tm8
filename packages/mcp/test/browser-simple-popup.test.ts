/**
 * A control covered by a pop-up used to time out the click, and every timeout disposed of the
 * browser (found live on 2026-12-11: Booking.com's sign-in pop-up over the date picker). A trial
 * click now proves nothing happened, so the agent is told to dismiss the pop-up and the browser
 * stays open. Real headless Chromium against a throwaway loopback server.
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
const HOST = 'popup.e2e.example';
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const done of cleanups.splice(0).reverse()) await done(); });

const PAGE = `<!doctype html><html><body style="margin:0">
  <button id="dates" style="position:absolute;top:40px;left:40px" onclick="document.getElementById('out').textContent='calendar opened'">Select dates</button>
  <p id="out" style="position:absolute;top:120px;left:40px">calendar closed</p>
  <div id="popup" style="position:fixed;inset:0;background:rgba(0,0,0,.5)">
    <button style="position:absolute;top:300px;left:300px" onclick="document.getElementById('popup').remove()">Dismiss sign-in info</button>
  </div>
</body></html>`;

it.skipIf(!hasChromium)('reports a covered control as not done, keeps the browser, and clicks it once the pop-up is gone', async () => {
  const server = createServer((_q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end(PAGE); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  cleanups.push(() => new Promise<void>(resolve => server.close(() => resolve())));
  const port = (server.address() as { port: number }).port;
  const dir = mkdtempSync(join(tmpdir(), 'simple-browser-popup-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const runtime = await createSimpleBrowserRuntime({
    env: { TM8_BROWSER_SIMPLE: '1' },
    binding: { ownerId: 'e2e-owner', sessionId: 'e2e-session-12345678' },
    recorder: new StepRecorder(dir),
    executablePath: executablePath!,
    resolve: async () => [{ address: '93.184.216.34', family: 4 }],
    launch: (profile, options) => chromium.launchPersistentContext(profile, { ...options,
      args: [...(options?.args ?? []), `--host-resolver-rules=MAP ${HOST} 127.0.0.1:${port}`,
        '--disable-features=HttpsUpgrades,HttpsFirstBalancedMode,HttpsFirstModeV2'] }),
  });
  cleanups.push(() => runtime.close().catch(() => {}));
  const page = String((await runtime.callTool('browser_navigate', { url: `http://${HOST}/` })).content[0]!.text);
  const dates = /button "Select dates" \[ref=(e\d+)\]/.exec(page)?.[1];
  const dismiss = /button "Dismiss sign-in info" \[ref=(e\d+)\]/.exec(page)?.[1];
  expect(dates && dismiss, page).toBeTruthy();

  const covered = await runtime.callTool('browser_click', { target: dates });
  expect(covered.isError).toBe(true);
  expect(JSON.stringify(covered.content)).toContain('Nothing was clicked');
  // It names what is on top, so the agent knows what to close.
  expect(JSON.stringify(covered.content)).toContain('covered by: \\"Dismiss sign-in info');
  // Still the same browser, and the covered button was NOT pressed.
  const still = String((await runtime.callTool('browser_snapshot', {})).content[0]!.text);
  expect(still).toContain('calendar closed');

  expect((await runtime.callTool('browser_click', { target: dismiss })).isError).not.toBe(true);
  const fresh = String((await runtime.callTool('browser_snapshot', {})).content[0]!.text);
  const again = /button "Select dates" \[ref=(e\d+)\]/.exec(fresh)?.[1];
  const opened = await runtime.callTool('browser_click', { target: again });
  expect(opened.isError, JSON.stringify(opened.content)).not.toBe(true);
  expect(String(opened.content[0]!.text)).toContain('calendar opened');
}, 60000);
