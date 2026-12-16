/**
 * Over-masking regressions, against REAL headless Chromium and a throwaway loopback server.
 *
 * Found live on 2026-12-11 (WhatsApp, Dubai Chamber championship page):
 *  1. A page's checkbox default value "on" was treated as a scrub term, so every "on" in the page
 *     text became "[input hidden]" ("Champi[input hidden]ship").
 *  2. The screenshot decision read body.textContent INCLUDING script/style source, so an ordinary
 *     page whose JavaScript merely mentions "password" or "otp" was screenshotted as one solid
 *     mask. The snapshot already judged visible text only; the screenshot now does the same.
 * Found live after deploy on 2026-12-16 (en.wikipedia.org/wiki/Chromium), the reason agents said
 * they could not browse:
 *  3. A text node that was only a year ("1797") read as a one-time code and blanked the whole page
 *     and the whole screenshot. A bare number is now private only beside a private label.
 *  4. The agent's own search term was scrubbed from the results page it led to.
 * The private-page boundary does not move: a page whose VISIBLE text asks for a password is still
 * masked whole, a labelled code or a real card number still masks it, and screenshots still mask
 * every private or prefilled field.
 * Found live on 2026-12-16 (Booking.com, Amazon.in):
 *  5. Screenshots painted over EVERY input, so the search box the agent filled and the filter
 *     checkboxes were magenta and the screenshot could not prove what was searched. Only fields named
 *     as secrets, or holding a value the agent did not type or send in the URL, are masked now.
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
  '/article': `<!doctype html><html><body><h1>Chromium</h1><p>Discovered in</p><span>1797</span>
    <p>Price</p><span>1299</span><span>9780199605637</span><p>Ref 4111-2222</p></body></html>`,
  '/code': `<!doctype html><html><body><p>Your one-time code</p><b>482913</b></body></html>`,
  '/wall': `<!doctype html><html><head><title>Just a moment...</title></head><body><p>Checking your browser before accessing the site.</p></body></html>`,
  '/otp': `<!doctype html><html><body><p>Your OTP: 482913</p></body></html>`,
  '/results': `<!doctype html><html><body><h1>Results for winter jacket</h1>
    <input aria-label="Search" value="winter jacket">
    <label><input type="checkbox" checked> Free delivery</label>
    <input aria-label="Email" value="someone@example.com">
    <input aria-label="Card number" placeholder="Card number">
    <div id="host"></div>
    <script>document.getElementById('host').attachShadow({mode:'open'}).innerHTML='<input type="password" aria-label="Shadow PIN">';</script>
  </body></html>`,
  '/login': `<!doctype html><html><body><p>Enter your account password to continue</p><p>Bank offer on HDFC Credit Card</p>
    <input type="password" aria-label="Password"><button>Forgot password?</button><input aria-label="Notes"></body></html>`,
};

async function serve() {
  const server = createServer((request, response) => {
    const body = pages[(request.url ?? '').split('?')[0]!];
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
        // The region, then the fields it covers at that moment: "locator(...) => Password|Email".
        const region = shot?.mask?.[0];
        const covered = region ? await region.evaluateAll(elements => elements.map(element =>
          element.getAttribute('aria-label') || element.getAttribute('type') || element.tagName.toLowerCase())) : [];
        masks.push(`${String(region)} => ${covered.join('|')}`);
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
  // Script/style source mentioning password/otp no longer blanks the page, and a checkbox, a
  // dropdown and an empty text box hold nothing private: nothing is masked.
  expect(masks.at(-1)).not.toMatch(/locator\('body'\)/);
  expect(masks.at(-1)).toMatch(/ => $/);
});

it.skipIf(!hasChromium)('reads a page that only NAMES a secret, masks and refuses its private field, and shows the agent its own typed text', async () => {
  const masks: string[] = [];
  const runtime = await runtimeFor(await serve(), masks);
  const login = String((await runtime.callTool('browser_navigate', { url: `http://${HOST}/login` })).content[0]!.text);
  // Words are not secrets (Amazon.in "Credit Card" offers blanked whole product pages, 2026-12-16).
  expect(login).toContain('Bank offer on HDFC Credit Card');
  expect(login).toContain('button "Forgot password?"');
  const field = /textbox "Private input \(secure handoff required\)" \[ref=(e\d+)\]/.exec(login)?.[1];
  expect(field).toBeTruthy();
  expect((await runtime.callTool('browser_type', { target: field, text: 'hunter22' })).isError).toBe(true);
  await runtime.callTool('browser_take_screenshot', {});
  // The private field itself is still masked in every screenshot; the empty Notes box is not.
  expect(masks.at(-1)).toMatch(/ => Password$/);

  const opened = await runtime.callTool('browser_navigate', { url: `http://${HOST}/ordinary` });
  const ref = /textbox "Team name" \[ref=(e\d+)\]/.exec(String(opened.content[0]!.text))?.[1];
  expect(ref).toBeTruthy();
  await runtime.callTool('browser_type', { target: ref, text: 'Championship' });
  const after = String((await runtime.callTool('browser_snapshot', {})).content[0]!.text);
  // The agent's own typed text is not hidden from the agent (search results stay readable).
  expect(after).toContain('Championship registration is open');
  expect(after).not.toContain('[input hidden]');
  await runtime.callTool('browser_take_screenshot', {});
  // The agent's own typed text shows in the screenshot too (Booking.com / Amazon.in search boxes, 2026-12-16).
  expect(masks.at(-1)).toMatch(/ => $/);
});

it.skipIf(!hasChromium)('reads years, prices and ISBNs as public, but masks a code shown beside its label', async () => {
  const masks: string[] = [];
  const runtime = await runtimeFor(await serve(), masks);
  const article = String((await runtime.callTool('browser_navigate', { url: `http://${HOST}/article` })).content[0]!.text);
  expect(article).toContain('1797');
  expect(article).toContain('1299');
  expect(article).toContain('9780199605637');
  expect(article).not.toContain('[private page content hidden]');
  await runtime.callTool('browser_take_screenshot', {});
  expect(masks.at(-1)).not.toMatch(/locator\('body'\) => /);
  const code = String((await runtime.callTool('browser_navigate', { url: `http://${HOST}/code` })).content[0]!.text);
  expect(code).toContain('[private page content hidden]');
  expect(code).not.toContain('482913');
  await runtime.callTool('browser_take_screenshot', {});
  expect(masks.at(-1)).toMatch(/locator\('body'\) => /);
});

it.skipIf(!hasChromium)('does not read words or separate numbers as private, but still masks a real card number or a labelled code', async () => {
  const masks: string[] = [];
  const runtime = await runtimeFor(await serve(), masks);
  const reviews = await runtime.callTool('browser_navigate', { url: `http://${HOST}/reviews` });
  // "Show less" + "Natasha" is not an SSN, and calendar days 1..31 are not a card number.
  expect(String(reviews.content[0]!.text)).toContain('Hotel review: lovely stay');
  await runtime.callTool('browser_take_screenshot', {});
  expect(masks.at(-1)).not.toMatch(/locator\('body'\) => /);
  const ssn = String((await runtime.callTool('browser_navigate', { url: `http://${HOST}/ssn` })).content[0]!.text);
  expect(ssn).toContain('Enter your SSN to continue');
  for (const path of ['/card', '/otp']) {
    const opened = await runtime.callTool('browser_navigate', { url: `http://${HOST}${path}` });
    expect(String(opened.content[0]!.text), path).toContain('[private page content hidden]');
    await runtime.callTool('browser_take_screenshot', {});
    expect(masks.at(-1), path).toMatch(/locator\('body'\) => /);
  }
});

it.skipIf(!hasChromium)('says plainly when a site serves a bot wall, and not on an ordinary page', async () => {
  const runtime = await runtimeFor(await serve(), []);
  const wall = String((await runtime.callTool('browser_navigate', { url: `http://${HOST}/wall` })).content[0]!.text);
  expect(wall).toContain('appears to block automated browsers');
  expect(wall).toContain('suggest another site');
  const ordinary = String((await runtime.callTool('browser_navigate', { url: `http://${HOST}/ordinary` })).content[0]!.text);
  expect(ordinary).not.toContain('block automated browsers');
});

it.skipIf(!hasChromium)('masks private and prefilled fields, but shows the search text from the URL and the filter checkboxes', async () => {
  const masks: string[] = [];
  const runtime = await runtimeFor(await serve(), masks);
  const opened = await runtime.callTool('browser_navigate', { url: `http://${HOST}/results?k=winter+jacket` });
  expect(opened.isError, JSON.stringify(opened.content)).not.toBe(true);
  await runtime.callTool('browser_take_screenshot', {});
  const covered = String(masks.at(-1)).split(' => ')[1]!.split('|');
  // The search text came from the URL the agent opened, and a checkbox holds nothing private.
  expect(covered).not.toContain('Search');
  expect(covered).not.toContain('checkbox');
  // A value the page prefilled is masked; a field named as a secret is masked even when empty,
  // and so is one inside an open shadow root.
  expect(covered).toEqual(expect.arrayContaining(['Email', 'Card number', 'Shadow PIN']));
  // The marks are removed again afterwards.
  const after = await runtime.callTool('browser_snapshot', {});
  expect(after.isError).not.toBe(true);
});
