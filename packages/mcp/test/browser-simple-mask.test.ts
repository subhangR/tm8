/**
 * Over-masking regressions, against REAL headless Chromium and a throwaway loopback server.
 *
 * Found live on 2026-12-11 (WhatsApp, Dubai Chamber championship page):
 *  1. A page's checkbox default value "on" was treated as a scrub term, so every "on" in the page
 *     text became "[input hidden]" ("Champi[input hidden]ship").
 *  2. The screenshot decision read body.textContent INCLUDING script/style source, so an ordinary
 *     page whose JavaScript merely mentions "password" or "otp" was screenshotted as one solid
 *     mask. The snapshot already judged visible text only; the screenshot now does the same.
 * The private-page boundary does not move: a page whose VISIBLE text asks for a password is still
 * masked whole, and a value the agent typed is still scrubbed.
 *
 * Needs a Chromium (TM8_BROWSER_EXECUTABLE_PATH); skipped without one, like browser-simple-e2e.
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
const HOST = 'mask.e2e.example';
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const done of cleanups.splice(0).reverse()) await done(); });

const pages: Record<string, string> = {
  '/ordinary': `<!doctype html><html><body>
    <h1>Championship registration is open</h1>
    <p>Submission opens in January; contact the organisers on WhatsApp.</p>
    <label><input type="checkbox" name="news"> Send me updates</label>
    <select aria-label="Language"><option value="en">English</option><option value="ar">Arabic</option></select>
    <input aria-label="Team name">
    <script>/* password reset and otp helpers live in this bundle */ var helper = 'verification code';</script>
    <style>.otp-box { display: none }</style>
  </body></html>`,
  '/reviews': `<!doctype html><html><body>
    <div><button>Show less</button><span>N</span><span>Natasha</span><span>Netherlands</span></div>
    <table><tr>${Array.from({length:31},(_,i)=>`<td>${i+1}</td>`).join('')}</tr></table>
    <p>Hotel review: lovely stay</p></body></html>`,
  '/card': `<!doctype html><html><body><p>Saved card</p><span>4111 1111 1111 1111</span></body></html>`,
  '/ssn': `<!doctype html><html><body><p>Enter your SSN to continue</p></body></html>`,
  '/login': `<!doctype html><html><body><p>Enter your account password to continue</p><input aria-label="Notes"></body></html>`,
};

async function serve() {
  const server = createServer((request, response) => {
    const body = pages[request.url ?? ''];
    if (!body) return void response.writeHead(404).end();
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(body);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanups.push(() => new Promise<void>(resolve => server.close(() => resolve())));
  return (server.address() as { port: number }).port;
}

async function runtimeFor(port: number, masks: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'simple-browser-mask-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const runtime = await createSimpleBrowserRuntime({
    env: { TM8_BROWSER_SIMPLE: '1' },
    binding: { ownerId: 'e2e-owner', sessionId: 'e2e-session-12345678' },
    recorder: new StepRecorder(dir),
    executablePath: executablePath!,
    resolve: async () => [{ address: '93.184.216.34', family: 4 }],
    launch: async (profile, options) => {
      const context = await chromium.launchPersistentContext(profile, {
        ...options,
        args: [...(options?.args ?? []), `--host-resolver-rules=MAP ${HOST} 127.0.0.1:${port}`,
          '--disable-features=HttpsUpgrades,HttpsFirstBalancedMode,HttpsFirstModeV2'],
      });
      // Record which region the runtime chose to mask; the pixels themselves are not inspected.
      const page = context.pages()[0] ?? await context.newPage();
      const original = page.screenshot.bind(page);
      page.screenshot = (async (shot?: Parameters<typeof original>[0]) => {
        masks.push(String(shot?.mask?.[0]));
        return original(shot);
      }) as typeof page.screenshot;
      return context;
    },
  });
  cleanups.push(() => runtime.close().catch(() => {}));
  return runtime;
}

it.skipIf(!hasChromium)('keeps ordinary page text intact and screenshots it with only the inputs masked', async () => {
  const masks: string[] = [];
  const runtime = await runtimeFor(await serve(), masks);
  const opened = await runtime.callTool('browser_navigate', { url: `http://${HOST}/ordinary` });
  expect(opened.isError, JSON.stringify(opened.content)).not.toBe(true);
  const text = String(opened.content[0]!.text);
  // Checkbox "on" and select "en" are page-defined values, not secrets: words stay whole.
  expect(text).toContain('Championship registration is open');
  expect(text).toContain('contact the organisers on WhatsApp');
  expect(text).not.toContain('[input hidden]');

  const shot = await runtime.callTool('browser_take_screenshot', {});
  expect(shot.isError, JSON.stringify(shot.content)).not.toBe(true);
  // Script/style source mentioning password/otp no longer blanks the page: only inputs are masked.
  expect(masks.at(-1)).toContain('input, textarea, select');
  expect(masks.at(-1)).not.toMatch(/locator\('body'\)$/);
});

it.skipIf(!hasChromium)('still masks a page whose visible text asks for a password, and still scrubs typed values', async () => {
  const masks: string[] = [];
  const runtime = await runtimeFor(await serve(), masks);
  await runtime.callTool('browser_navigate', { url: `http://${HOST}/login` });
  await runtime.callTool('browser_take_screenshot', {});
  expect(masks.at(-1)).toMatch(/locator\('body'\)$/);

  const opened = await runtime.callTool('browser_navigate', { url: `http://${HOST}/ordinary` });
  const ref = /textbox "Team name" \[ref=(e\d+)\]/.exec(String(opened.content[0]!.text))?.[1];
  expect(ref).toBeTruthy();
  await runtime.callTool('browser_type', { target: ref, text: 'Championship' });
  const after = String((await runtime.callTool('browser_snapshot', {})).content[0]!.text);
  // A typed value of 3+ characters is still scrubbed wherever the page echoes it.
  expect(after).toContain('[input hidden] registration is open');
  expect(after).not.toContain('Championship');
});

it.skipIf(!hasChromium)('does not read words or separate numbers as private, but still masks a real card number or SSN request', async () => {
  const masks: string[] = [];
  const runtime = await runtimeFor(await serve(), masks);
  const reviews = await runtime.callTool('browser_navigate', { url: `http://${HOST}/reviews` });
  // "Show less" + "Natasha" is not an SSN, and calendar days 1..31 are not a card number.
  expect(String(reviews.content[0]!.text)).toContain('Hotel review: lovely stay');
  await runtime.callTool('browser_take_screenshot', {});
  expect(masks.at(-1)).not.toMatch(/locator\('body'\)$/);
  for (const path of ['/card', '/ssn']) {
    const opened = await runtime.callTool('browser_navigate', { url: `http://${HOST}${path}` });
    expect(String(opened.content[0]!.text), path).toContain('[private page content hidden]');
    await runtime.callTool('browser_take_screenshot', {});
    expect(masks.at(-1), path).toMatch(/locator\('body'\)$/);
  }
});
