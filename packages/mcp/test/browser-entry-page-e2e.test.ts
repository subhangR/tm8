/**
 * The page a one-time link opens, in REAL Chromium at a phone's size, over HTTPS, on the server's
 * real route: what a person sees when they tap the link in WhatsApp. The database-backed store is a
 * stand-in; packages/server proves it separately.
 *
 * Needs a Chromium: set TM8_BROWSER_EXECUTABLE_PATH. Skipped without one.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { CollabError } from '@tm8/contract';
import { createSimpleBrowserRoute } from '../../server/src/browser/simple-route.js';
import { BrowserSimpleService, type BrowserJobBinding } from '../../server/src/browser/simple-service.js';
import { SignInDesk, type SignInAgent } from '../../server/src/saved-logins/sign-in.js';

const executablePath = process.env.TM8_BROWSER_EXECUTABLE_PATH;
const hasChromium = Boolean(executablePath && existsSync(executablePath));
const HOST = 'tm8.entry-e2e.example', ORIGIN = `https://${HOST}`, SITE = 'https://account.shop.com', PASSWORD = 'entry-page-sentinel', SHOTS = process.env.TM8_ENTRY_PAGE_SHOTS;
const binding: BrowserJobBinding = { jobId: '00000000-0000-4000-8000-000000000001', spaceId: 'space', ownerId: 'tarkesh', chatId: 'chat', replyTo: 'm', memberId: 'member', bridgeId: 'bridge' };
const agent: SignInAgent = { binding, claims: { identityId: 'tarkesh', authKind: 'agent_runtime' } };

let server: Server; let browser: Browser; let dir = ''; let service: BrowserSimpleService; let desk: SignInDesk;
const state = { now: Date.now(), live: true, busy: false }; const notices: string[] = []; const saved: unknown[] = []; const seen: string[] = [];

beforeAll(async () => {
  if (!hasChromium) return;
  dir = mkdtempSync(join(tmpdir(), 'entry-page-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', join(dir, 'k'), '-out', join(dir, 'c'), '-subj', '/CN=entry-e2e', '-days', '1'], { stdio: 'ignore' });
  service = new BrowserSimpleService({ file: join(dir, 'jobs.json'), captureOrigin: ORIGIN, authorize: async () => state.live, now: () => state.now, notice: async (_b, text) => { notices.push(text); } });
  desk = new SignInDesk({ linkOrigin: ORIGIN, now: () => state.now, allowed: b => service.allowed(b), chatOf: async () => async (text) => { notices.push(text); }, store: {
    find: async () => ({ askedBy: 'launcher', logins: [] }), open: async () => ({ useId: 'u', username: 'me', password: PASSWORD, hasCodeKey: false }), code: async () => '1', finish: async () => {},
    save: async (_claims, _space, input) => {
      if (state.busy) throw new Error('database is down');
      if (input.username.trim() === '') throw new CollabError('invalid_input', 'Enter the username, email or phone number.', { details: { field: 'username' } });
      if (input.codeKey === '482913') throw new CollabError('invalid_input', 'That is not an authenticator setup key.', { details: { field: 'codeKey' } });
      saved.push(input); return { id: 'login-1' } as never;
    } } });
  await service.start(binding);
  const route = createSimpleBrowserRoute({ service, signIn: desk, captureOrigin: ORIGIN, binding: async () => null,
    resolveIdentity: async (headers) => {
      const who = /who=(\w+)/.exec(String(headers.cookie ?? ''))?.[1];
      if (!who) throw new CollabError('unauthenticated', 'no session');
      return { kind: 'bearer', authKind: 'browser', identityId: who, sessionId: 's', sessionSpaceId: 'space' };
    } });
  server = createServer({ key: readFileSync(join(dir, 'k')), cert: readFileSync(join(dir, 'c')) }, (req, res) => {
    seen.push(`${req.method} ${req.url} ${JSON.stringify(req.headers)}`);
    void route(req, res).then(handled => { if (handled) return; if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<h1>tm8 sign-in</h1>'); } else { res.statusCode = 404; res.end(); } });
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  browser = await chromium.launch({ executablePath: executablePath!, args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1:${(server.address() as { port: number }).port}`] });
});
afterAll(async () => { await browser?.close(); service?.close(); if (server) await new Promise<void>(done => server.close(() => done())); if (dir) rmSync(dir, { recursive: true, force: true }); });

const contexts: BrowserContext[] = [];
afterEach(async () => { for (const context of contexts.splice(0)) await context.close(); notices.length = 0; saved.length = 0; seen.length = 0; state.live = true; state.busy = false; state.now += 60 * 60_000; });

async function open(who: string | null, kind: 'login' | 'code' | 'field' = 'login') {
  const id = kind === 'field' ? (await service.openInput(binding, SITE)).id : (await desk.ask(agent, kind, SITE)).id;
  const url = /https:\S+/.exec(notices.at(-1)!)![0].replace(/\.$/, '');
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); contexts.push(context);
  const signIn = (as: string) => context.addCookies([{ name: 'who', value: as, domain: HOST, path: '/', secure: true, httpOnly: true, sameSite: 'Strict' }]);
  if (who) await signIn(who);
  const page = await context.newPage(); const complaints: string[] = [];
  page.on('console', message => { if (message.type() === 'error' && !/status of 40\d/.test(message.text())) complaints.push(message.text()); }); page.on('pageerror', error => complaints.push(String(error)));
  await page.goto(url);
  return { page, context, signIn, id, url, complaints };
}
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true }); };
const heading = (page: Page) => page.getByRole('heading', { level: 1 });

describe.skipIf(!hasChromium)('the page a one-time link opens', () => {
  it('asks a signed-out person to sign in first, continues when they come back, and saves the login', async () => {
    const { page, context, signIn, id, complaints } = await open(null);
    await heading(page).filter({ hasText: 'Sign in to tm8 first' }).waitFor(); await shot(page, '1-sign-in-first');
    // They sign in to tm8 in the other tab, then return to this one.
    const [other] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: 'Sign in to tm8' }).tap()]);
    await other.waitForLoadState(); expect(await other.textContent('h1')).toBe('tm8 sign-in'); await signIn('tarkesh'); await other.close();
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    await heading(page).filter({ hasText: 'Add your login for account.shop.com' }).waitFor(); await shot(page, '2-add-login');
    // The link's secret is out of the address bar and the history.
    expect(page.url()).toBe(`${ORIGIN}/browser-input`);

    await page.getByLabel('Username, email or phone number').fill('tarkesh@example.com'); await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Show' }).tap(); expect(await page.getByLabel('Password', { exact: true }).getAttribute('type')).toBe('text'); await page.getByRole('button', { name: 'Hide' }).tap();
    await page.getByRole('button', { name: 'Save and sign in' }).tap();
    await heading(page).filter({ hasText: /^Saved$/ }).waitFor(); await shot(page, '3-saved');
    expect(await page.getByRole('status').textContent()).toContain('Your agent is signing in now');
    expect(saved).toEqual([{ site: SITE, username: 'tarkesh@example.com', password: PASSWORD, codeKey: '' }]);
    expect(await desk.answer(agent, id)).toMatchObject({ login: { password: PASSWORD } });
    // Not left in the page, any storage, or anything the browser put in an address or a header.
    expect(await page.evaluate(() => document.documentElement.outerHTML + [...document.querySelectorAll('input')].map(i => i.value) + JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toContain(PASSWORD);
    expect(seen.join('\n')).not.toContain(PASSWORD); expect(complaints).toEqual([]);
  }, 120000);

  it('keeps what was typed after a mistake, says what is wrong and goes to it', async () => {
    const { page, complaints } = await open('tarkesh'); await page.getByLabel('Password', { exact: true }).fill(PASSWORD); await page.getByRole('button', { name: 'Save and sign in' }).tap();
    await page.getByRole('alert').filter({ hasText: 'Enter the username, email or phone number.' }).waitFor();
    // Right under the field it is about, which has the focus.
    expect(await page.evaluate(() => [document.activeElement?.id, document.getElementById('problem')!.previousElementSibling?.querySelector('input')?.id])).toEqual(['username', 'username']); expect(await page.getByLabel('Password', { exact: true }).inputValue()).toBe(PASSWORD);
    await page.getByLabel('Username, email or phone number').fill('me'); await page.getByText('The site also asks for a code').tap(); await page.getByLabel('Setup key').fill('482913'); await page.getByRole('button', { name: 'Save and sign in' }).tap();
    await page.getByRole('alert').filter({ hasText: 'not an authenticator setup key' }).waitFor(); await shot(page, '4-mistake');
    // tm8 itself failing is not the end of the link: the form stays, and trying again works.
    state.busy = true; await page.getByLabel('Setup key').fill(''); await page.getByRole('button', { name: 'Save and sign in' }).tap();
    await page.getByRole('alert').filter({ hasText: 'Try again in a moment' }).waitFor(); expect(saved).toEqual([]);
    state.busy = false; await page.getByRole('button', { name: 'Save and sign in' }).tap(); await heading(page).filter({ hasText: /^Saved$/ }).waitFor(); expect(saved).toHaveLength(1); expect(complaints).toEqual([]);
  }, 120000);

  it('hands a login over once without saving it', async () => {
    const { page, id } = await open('tarkesh'); await page.getByLabel('Username, email or phone number').fill('me'); await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: "Use once, don't save" }).tap(); await heading(page).filter({ hasText: /^Sent$/ }).waitFor();
    expect(await page.getByRole('status').textContent()).toContain('Nothing was saved'); expect(saved).toEqual([]); expect(await desk.answer(agent, id)).toEqual({ login: { username: 'me', password: PASSWORD, hasCodeKey: false } });
  }, 120000);

  it('takes a code, and a single private value', async () => {
    const code = await open('tarkesh', 'code'); await heading(code.page).filter({ hasText: 'Enter the code from account.shop.com' }).waitFor(); await shot(code.page, '5-code');
    await code.page.getByLabel('Code').fill('482 913'); await code.page.getByRole('button', { name: 'Send to my agent' }).tap(); await heading(code.page).filter({ hasText: /^Sent$/ }).waitFor(); expect(await desk.answer(agent, code.id)).toEqual({ code: '482913' });
    const field = await open('tarkesh', 'field'); await field.page.getByLabel('Private value').fill('A1234567'); await field.page.getByRole('button', { name: 'Use once and continue' }).tap(); await heading(field.page).filter({ hasText: /^Sent$/ }).waitFor();
    expect((await service.takeInput(binding, field.id))?.toString()).toBe('A1234567');
  }, 120000);

  it('tells someone else, a late visitor and a second visit why it will not work', async () => {
    const wrong = await open('bhargav'); await wrong.page.getByRole('alert').filter({ hasText: 'This link was sent to someone else' }).waitFor(); expect(await wrong.page.getByLabel('Password', { exact: true }).isVisible()).toBe(false);
    const late = await open('tarkesh'); await late.page.getByLabel('Username, email or phone number').fill('me'); await late.page.getByLabel('Password', { exact: true }).fill(PASSWORD); state.now += 11 * 60_000;
    await late.page.getByRole('button', { name: 'Save and sign in' }).tap(); await late.page.getByRole('status').filter({ hasText: 'has expired' }).waitFor(); await shot(late.page, '6-expired');
    await late.page.goto('about:blank'); await late.page.goto(late.url); await late.page.getByRole('status').filter({ hasText: 'has expired' }).waitFor();
    await late.page.goto('about:blank'); await late.page.goto(`${ORIGIN}/browser-input`); await heading(late.page).filter({ hasText: 'This link is not complete' }).waitFor();
  }, 120000);
});
