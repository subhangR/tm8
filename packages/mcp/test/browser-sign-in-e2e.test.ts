/**
 * `browser_login` against REAL headless Chromium and a throwaway HTTPS site on loopback, with every
 * shape of sign-in page it has to get right, and the ones it has to refuse. The agent's side of the
 * server (packages/server saved-logins) is a stand-in that records what it was asked.
 *
 * Needs a Chromium: set TM8_BROWSER_EXECUTABLE_PATH (on the prod node, prod-data/browser-runtime/chrome).
 * Skipped without one, so ordinary CI is unaffected. The certificate is made at run time and trusted
 * by nobody; Chromium accepts it only through a test-only switch.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { SignInRefused, type SignInHost, type SignInLogin, type SimpleBrowserHost } from '../src/browser/simple-host.js';
import { createSimpleBrowserRuntime } from '../src/browser/simple-runtime.js';
import { StepRecorder } from '../src/browser/step-log.js';
import { NoAnswer, type OpenCall } from '../src/patient.js';

const executablePath = process.env.TM8_BROWSER_EXECUTABLE_PATH;
const hasChromium = Boolean(executablePath && existsSync(executablePath));
const SHOP = 'account.shop-e2e.example', HOME = 'www.shop-e2e.example', EVIL = 'evil-e2e.example';
const SITE = `https://${SHOP}`, USER = 'tarkesh@example.com', PASSWORD = 'S3cret & "sentinel"/pw';

const page = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title></head><body style="font:16px sans-serif">${body}</body></html>`;
const login = (action: string, extra = '', message = '') => page('Sign in', `<h1>Sign in to Shop</h1><p id="message">${message}</p>
  <form method="post" action="${action}">${extra}<label>Email <input name="email" type="email" autocomplete="username"></label>
  <label>Password <input name="password" type="password" autocomplete="current-password"></label>
  <button type="button">Show</button><button>Sign in</button><button type="button">Sign in with Google</button><a href="/forgot">Forgot password?</a></form>`);
const code = (action = '/code', lead = 'We sent a code to your phone.') => page('Verify', `<h1>Enter the verification code</h1><p>${lead}</p>
  <form method="post" action="${action}"><label>Code <input name="otp" autocomplete="one-time-code" inputmode="numeric" maxlength="6"></label><button>Verify</button><button type="button">Resend code</button></form>`);

const PAGES: Record<string, string> = {
  '/login': login('/login'),
  '/two-step': page('Shop account', `<div id="app"></div><script>
    const app = document.getElementById('app');
    const step = (html, next) => { app.innerHTML = html; app.querySelector('form').onsubmit = (e) => { e.preventDefault(); setTimeout(() => next(new FormData(e.target)), 300); }; };
    step('<h2>Log in</h2><form><input name="identifier" placeholder="Email or phone" autocomplete="username webauthn"><button>Next</button></form><input type="password" aria-hidden="true" tabindex="-1" name="decoy">', (first) => {
      step('<h2>Welcome back</h2><form><input type="password" name="pw" placeholder="Enter your password"><button disabled>Log in</button></form>', async (second) => {
        const r = await fetch('/api/login', { method: 'POST', body: new URLSearchParams({ email: first.get('identifier'), password: second.get('pw') }) });
        app.innerHTML = (await r.json()).ok ? '<h1>Your orders</h1><button>Track parcel</button>' : '<p>No</p>';
      });
      app.querySelector('input').oninput = () => { app.querySelector('button').disabled = false; };
    });</script>`),
  '/with-code': login('/login-code'),
  '/phone-code': code(),
  '/boxes': page('Verify', `<h1>Enter the 6-digit code</h1><div id="boxes">${'<input maxlength="1" inputmode="numeric" style="width:30px">'.repeat(6)}</div><script>
    const all = [...document.querySelectorAll('input')];
    all.forEach((box, i) => { box.oninput = () => { if (all[i + 1]) all[i + 1].focus(); if (all.every(b => b.value)) fetch('/code', { method: 'POST', body: new URLSearchParams({ otp: all.map(b => b.value).join('') }), redirect: 'manual' }).then(() => { document.body.innerHTML = '<h1>Your orders</h1>'; }); }; });</script>`),
  '/traps': login('/login', '<input name="website" type="text" style="position:absolute;left:-9999px"><div style="opacity:0"><input name="email2" type="email" autocomplete="username"></div>'),
  '/echo': login('/login').replace('</body>', `<p id="echo"></p><script>document.querySelector('[name=password]').addEventListener('input', (e) => { document.getElementById('echo').textContent = 'typed: ' + e.target.value; document.title = e.target.value; });
    document.querySelector('form').onsubmit = (e) => e.preventDefault();</script></body>`),
  '/get-form': login('/welcome').replace('method="post"', 'method="get"').replace('name="password"', 'name="pass"'),
  '/shadow': page('Sign in', `<shop-login></shop-login><script>customElements.define('shop-login', class extends HTMLElement { connectedCallback() {
    const root = this.attachShadow({ mode: 'open' }); root.innerHTML = '<h1>Sign in</h1><form method="post" action="/login"><input name="email" type="email" aria-label="Email"><input name="password" type="password" aria-label="Password"><button>Sign in</button></form>'; } });</script>`),
  '/library': login('/login').replace('Email <input', 'Library card number <input'),
  '/framed-same': page('Shop', '<h1>Shop</h1><iframe src="/login" width="600" height="400"></iframe>'),
  // Refused:
  '/elsewhere': login(`https://${EVIL}/collect`),
  '/elsewhere-named': login(`https://${EVIL}/collect`, '<input name="action" type="hidden" value="/login">'),
  '/elsewhere-button': login('/login').replace('<button>Sign in</button>', `<button formaction="https://${EVIL}/collect">Sign in</button>`),
  '/insecure': login(`http://${SHOP}/login`),
  '/framed-other': page('Shop', `<h1>Welcome</h1><iframe src="https://${EVIL}/login" width="600" height="400"></iframe>`),
  '/sign-up': page('Join', '<h1>Create your account</h1><form method="post" action="/collect"><input name="email" type="email"><input name="password" type="password" autocomplete="new-password"><button>Create account</button></form>'),
  '/change': page('Security', '<h1>Change password</h1><form method="post" action="/collect"><input name="old" type="password"><input name="new" type="password"><button>Save</button></form>'),
  '/card': page('Pay', '<h1>Sign in or pay</h1><form method="post" action="/collect"><input name="cardnumber" aria-label="Card number"><input name="cvv" type="password"><button>Pay now</button></form>'),
  '/newsletter': page('Shop news', '<a href="/login">Sign in</a><button>Sign in</button><form method="post" action="/collect"><input type="email" name="email" placeholder="Email for our newsletter"><button>Subscribe</button></form>'),
  '/bank-approval': code('/code', 'Approve a payment of ₹4,999.00 to MERCHANT. We sent a code to your phone.'),
  '/covered': login('/login').replace('</body>', '<div role="dialog" aria-label="Cookie notice" style="position:fixed;inset:0;background:#fff">We use cookies <button onclick="this.parentElement.remove()">Accept all</button></div></body>'),
  '/orders': page('Your orders', '<h1>Your orders</h1>'),
};

let server: Server; let port = 0; let certDir = '';
const posts: Array<{ host: string; path: string; fields: Record<string, string> }> = [];
const visits: string[] = [];

beforeAll(async () => {
  if (!hasChromium) return;
  certDir = mkdtempSync(join(tmpdir(), 'sign-in-cert-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', join(certDir, 'k'), '-out', join(certDir, 'c'), '-subj', '/CN=sign-in-e2e', '-days', '1'], { stdio: 'ignore' });
  server = createServer({ key: readFileSync(join(certDir, 'k')), cert: readFileSync(join(certDir, 'c')) }, (request, response) => {
    const host = String(request.headers.host).split(':')[0]!; const path = new URL(request.url!, 'https://x').pathname; visits.push(`${request.method} ${host}${request.url}`);
    const chunks: Buffer[] = []; request.on('data', chunk => chunks.push(chunk as Buffer));
    request.on('end', () => {
      const html = (text: string, status = 200) => { response.writeHead(status, { 'content-type': 'text/html' }); response.end(text); };
      const go = (to: string) => { response.writeHead(303, { location: to }); response.end(); };
      if (request.method === 'POST') {
        const fields = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8'))); posts.push({ host, path, fields });
        const right = fields.email === USER && fields.password === PASSWORD;
        if (path === '/login') return right ? go(`https://${HOME}/orders`) : html(login('/login', '', 'Wrong email or password. 2 tries left.'));
        if (path === '/login-code') return right ? go('/phone-code') : html(login('/login-code'));
        if (path === '/api/login') { response.writeHead(200, { 'content-type': 'application/json' }); return response.end(JSON.stringify({ ok: right })); }
        if (path === '/code') return fields.otp === '482913' ? go(`https://${HOME}/orders`) : html(code('/code', 'That code is not right.'));
        return html('collected');
      }
      if (path === '/welcome') return html(page('Welcome', `<h1>Your orders</h1><p>${USER}</p>`));
      return PAGES[path] ? html(PAGES[path]!) : html('not here', 404);
    });
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); port = (server.address() as { port: number }).port;
});
afterAll(async () => { if (server) await new Promise<void>(done => server.close(() => done())); if (certDir) rmSync(certDir, { recursive: true, force: true }); });

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const done of cleanups.splice(0).reverse()) await done(); posts.length = 0; visits.length = 0; });

type Saved = { id: string; label: string; username: string; mine: boolean };
async function browser(options: { logins?: Saved[]; login?: Partial<SignInLogin>; askedBy?: 'launcher' | 'member'; canAsk?: boolean; answer?: 'login' | 'code' | 'nothing' | 'expired' | 'asked_since' | 'given_up'; code?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sign-in-e2e-')); cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const asked: string[] = []; const outcomes: string[] = [];
  const login_: SignInLogin = { useId: 'use-1', username: USER, password: PASSWORD, hasCodeKey: false, ...options.login };
  const state = { answer: options.answer ?? 'nothing', leave: async () => true, givesLogin: async () => {}, waited: 0 };
  const signIn: SignInHost = {
    find: async (site) => { asked.push(`find ${site}`); return { logins: options.logins ?? [{ id: 'l1', label: 'Shop', username: 't•••h@example.com', mine: true }], askedBy: options.askedBy ?? 'launcher', canAsk: options.canAsk ?? false, addAt: 'https://tm8.example.com/#/s/x/settings/vault' }; },
    open: async (id, site) => { asked.push(`open ${id} ${site}`); await state.givesLogin(); return { ...login_ }; },
    ask: async (site, kind) => { asked.push(`ask ${kind} ${site}`); return { id: 'link-1', minutes: 10 }; },
    wait: async (_id, _signal, ms) => {
      state.waited = ms;
      if (state.answer === 'given_up') throw new DOMException('the agent waits no longer', 'AbortError');
      if (state.answer === 'expired') throw new SignInRefused('expired', 'The link has expired.');
      if (state.answer === 'asked_since') throw new SignInRefused('asked_since', 'The person answered, but another member of the space asked in between.');
      return state.answer === 'login' ? { login: { ...login_ } } : state.answer === 'code' ? { code: options.code ?? '482913' } : null;
    },
    code: async (useId) => { asked.push(`code ${useId}`); return options.code ?? '482913'; },
    finish: async (_useId, outcome) => { outcomes.push(outcome); },
  };
  const host: SimpleBrowserHost = { signIn, start: async () => {}, authorize: () => state.leave(), finish: async () => {}, requestInput: async () => { throw new Error('unused'); }, takeInput: async () => { throw new Error('unused'); }, inputComplete: async () => {} };
  const runtime = await createSimpleBrowserRuntime({
    env: { TM8_BROWSER_SIMPLE: '1' }, binding: { ownerId: 'e2e-owner', sessionId: 'e2e-session-12345678' }, recorder: new StepRecorder(dir), host, executablePath: executablePath!,
    resolve: async () => [{ address: '93.184.216.34', family: 4 }],
    launch: (profile, launchOptions) => chromium.launchPersistentContext(profile, { ...launchOptions,
      args: [...(launchOptions?.args ?? []), '--ignore-certificate-errors', `--host-resolver-rules=MAP *.example 127.0.0.1:${port}`] }),
  });
  cleanups.push(() => runtime.close().catch(() => {}));
  /** Everything the agent was ever shown, and everything written to the step log. */
  const said: string[] = [];
  const call = async (name: string, args: Record<string, unknown> = {}, from?: OpenCall) => {
    const result = await runtime.callTool(name, args, from); const text = result.content.map(part => part.text ?? '').join('\n'); said.push(text);
    return { text, refused: result.isError === true };
  };
  const open = async (path: string) => { const opened = await call('browser_navigate', { url: `${SITE}${path}` }); expect(opened.refused, opened.text).toBe(false); return opened; };
  const quiet = () => {
    const all = `${said.join('\n')}\n${existsSync(join(dir, 'actions.jsonl')) ? readFileSync(join(dir, 'actions.jsonl'), 'utf8') : ''}`;
    for (const secret of [PASSWORD, 'sentinel', encodeURIComponent(PASSWORD), '482913']) expect(all).not.toContain(secret);
  };
  return { runtime, call, open, asked, outcomes, state, quiet };
}

describe.skipIf(!hasChromium)('signs in', () => {
  it('on an ordinary form: once, to the right site, and the agent sees the account but never the password', async () => {
    const b = await browser(); await b.open('/login'); const done = await b.call('browser_login');
    expect(done.refused, done.text).toBe(false);
    expect(done.text).toContain('Signed in to account.shop-e2e.example as t•••h@example.com'); expect(done.text).toContain('Your orders'); expect(done.text).toContain(`https://${HOME}/orders`);
    expect(posts).toEqual([{ host: SHOP, path: '/login', fields: { email: USER, password: PASSWORD } }]);
    expect(b.asked).toEqual([`find ${SITE}`, `open l1 ${SITE}`]); expect(b.outcomes).toEqual(['signed_in']); b.quiet();
  }, 120000);

  it('on a two-step form built by scripts, past its decoy password field and a button that starts disabled', async () => {
    const b = await browser(); await b.open('/two-step'); const done = await b.call('browser_login');
    expect(done.refused, done.text).toBe(false); expect(done.text).toContain('Track parcel');
    expect(posts).toEqual([{ host: SHOP, path: '/api/login', fields: { email: USER, password: PASSWORD } }]); b.quiet();
  }, 120000);

  it.each(['/traps', '/shadow', '/library', '/framed-same'])('on %s', async (path) => {
    const b = await browser(); await b.open(path); const done = await b.call('browser_login');
    expect(done.refused, done.text).toBe(false);
    expect(posts).toHaveLength(1); expect(posts[0]!.fields).toMatchObject({ email: USER, password: PASSWORD });
    // Trap fields stay empty.
    expect(posts[0]!.fields.website ?? '').toBe(''); expect(posts[0]!.fields.email2 ?? '').toBe(''); b.quiet();
  }, 120000);

  it('with the code from the saved two-step key, asking nobody', async () => {
    const b = await browser({ login: { hasCodeKey: true } }); await b.open('/with-code'); const done = await b.call('browser_login');
    expect(done.refused, done.text).toBe(false); expect(done.text).toContain('with the code it asked for');
    expect(posts.map(post => post.path)).toEqual(['/login-code', '/code']); expect(b.asked).toContain('code use-1'); expect(b.asked.join()).not.toContain('ask code');
    expect(b.outcomes).toEqual(['needs_code', 'signed_in']); b.quiet();
  }, 120000);

  it('with the code the person enters from their phone', async () => {
    const b = await browser({ canAsk: true, answer: 'code' }); await b.open('/with-code'); const done = await b.call('browser_login');
    expect(done.refused, done.text).toBe(false); expect(b.asked).toContain(`ask code ${SITE}`); expect(posts.at(-1)).toMatchObject({ path: '/code', fields: { otp: '482913' } }); b.quiet();
  }, 120000);

  it('where a site sends only a code, one box per digit, and submits by itself: once', async () => {
    const b = await browser({ canAsk: true, answer: 'code' }); await b.open('/boxes'); const done = await b.call('browser_login');
    expect(done.refused, done.text).toBe(false); expect(posts).toEqual([{ host: SHOP, path: '/code', fields: { otp: '482913' } }]);
    expect(b.asked.join()).not.toContain('open '); b.quiet();
  }, 120000);
});

describe.skipIf(!hasChromium)('asks the person', () => {
  it('by link when nothing is saved, and signs in with what they give', async () => {
    const b = await browser({ logins: [], canAsk: true, answer: 'login' }); await b.open('/login'); const done = await b.call('browser_login');
    expect(done.refused, done.text).toBe(false); expect(b.asked).toEqual([`find ${SITE}`, `ask login ${SITE}`]); expect(posts).toHaveLength(1); b.quiet();
  }, 120000);

  it('once: a second call waits on the same link, and one that ran out sends another', async () => {
    const b = await browser({ logins: [], canAsk: true, answer: 'nothing' }); await b.open('/login');
    for (let i = 0; i < 2; i++) { const waiting = await b.call('browser_login'); expect(waiting.refused).toBe(true); expect(waiting.text).toContain('call browser_login again when they say it is done'); }
    expect(b.asked.filter(line => line.startsWith('ask'))).toHaveLength(1);
    b.state.answer = 'expired'; expect((await b.call('browser_login')).text).toContain('ran out');
    b.state.answer = 'login'; expect((await b.call('browser_login')).refused).toBe(false);
    expect(b.asked.filter(line => line.startsWith('ask'))).toHaveLength(2); expect(posts).toHaveLength(1);
  }, 120000);

  it('which login to use when several fit, and takes the answer', async () => {
    const b = await browser({ logins: [{ id: 'l1', label: 'Shop', username: 't•••h@example.com', mine: true }, { id: 'l2', label: 'Work', username: 'w•••k@example.com', mine: true }] });
    await b.open('/login'); const which = await b.call('browser_login');
    expect(which.refused).toBe(true); expect(which.text).toContain('- l2: "Work" (w•••k@example.com)'); expect(posts).toEqual([]);
    expect((await b.call('browser_login', { login: 'l2' })).refused).toBe(false); expect(b.asked.at(-1)).toBe(`open l2 ${SITE}`);
  }, 120000);

  it('nobody, when another member wrote last: it says whose login it is to use', async () => {
    const b = await browser({ logins: [], askedBy: 'member' }); await b.open('/login'); const refused = await b.call('browser_login');
    expect(refused.refused).toBe(true); expect(refused.text).toContain('only logins shared with the space are used'); expect(refused.text).toContain('typed in its terminal does not count'); expect(refused.text).toContain('/settings/vault'); expect(b.asked.join()).not.toContain('ask'); expect(posts).toEqual([]);
  }, 120000);

  it('and keeps the answer when someone else asks in between, for when its person asks again', async () => {
    const b = await browser({ logins: [], canAsk: true, answer: 'asked_since' }); await b.open('/login'); const refused = await b.call('browser_login');
    expect(refused.refused).toBe(true); expect(refused.text).toContain('asked in between'); expect(posts).toEqual([]);
    b.state.answer = 'login'; expect((await b.call('browser_login')).refused).toBe(false);
    expect(b.asked.filter(line => line.startsWith('ask')), 'the same link').toHaveLength(1); expect(posts).toHaveLength(1);
  }, 120000);

  it('says where to add a login when there is no chat, and sends a link ahead of time when there is', async () => {
    const alone = await browser({ logins: [] }); await alone.open('/login'); const where = await alone.call('browser_login');
    expect(where.text).toContain('https://tm8.example.com/#/s/x/settings/vault'); expect(where.text).toContain(SITE);
    expect((await alone.call('browser_add_login', { site: 'shop.com' })).text).toMatch(/^Ask the person to add one in tm8/);
    const chat = await browser({ canAsk: true }); const sent = await chat.call('browser_add_login', { site: 'https://www.shop.com/login' });
    expect(sent.refused).toBe(false); expect(chat.asked).toEqual(['find https://shop.com', 'ask login https://shop.com']);
    expect((await chat.call('browser_add_login', { site: 'my bank' })).refused).toBe(true);
  }, 120000);
});

describe.skipIf(!hasChromium)('never puts the password', () => {
  it.each([
    ['/elsewhere', 'sends the login to evil-e2e.example'], ['/elsewhere-named', 'sends the login to evil-e2e.example'], ['/elsewhere-button', 'sends the login to evil-e2e.example'],
    ['/insecure', 'an address that is not secure'], ['/framed-other', 'belongs to another website'], ['/sign-up', 'asks for a new password'], ['/change', 'asks for a new password'],
    ['/card', 'Paying stays with the person'], ['/newsletter', 'no sign-in form'], ['/orders', 'no sign-in form'],
  ])('into %s', async (path, reason) => {
    const b = await browser(); await b.open(path); const refused = await b.call('browser_login');
    expect(refused.refused).toBe(true); expect(refused.text).toContain(reason);
    // Refused before the password was even fetched.
    expect(b.asked.filter(line => line.startsWith('open'))).toEqual([]); expect(posts).toEqual([]); b.quiet();
  }, 120000);

  it('into an http page, or a site the login is not for', async () => {
    const b = await browser(); await b.call('browser_navigate', { url: `http://${SHOP}/login` });
    expect((await b.call('browser_login')).refused).toBe(true);
    const other = await browser(); await other.call('browser_navigate', { url: `https://${EVIL}/login` }); await other.call('browser_login');
    // The server is asked about the page's real address, and it is the one that has no such login.
    expect(other.asked[0]).toBe(`find https://${EVIL}`);
  }, 120000);

  it('in front of the agent, even when the page repeats it in its text, its title and its address', async () => {
    const echo = await browser(); await echo.open('/echo'); const typed = await echo.call('browser_login');
    expect(typed.refused).toBe(true); expect(typed.text).toContain('typed: [input hidden]'); expect(echo.outcomes).toEqual(['not_signed_in']);
    await echo.call('browser_snapshot'); await echo.call('browser_take_screenshot'); echo.quiet();
    const get = await browser(); await get.open('/get-form'); const done = await get.call('browser_login');
    expect(visits.join('\n')).toContain('/welcome?'); expect(done.text).toContain('Your orders'); await get.call('browser_snapshot'); get.quiet();
  }, 120000);
});

describe.skipIf(!hasChromium)('stops', () => {
  it('after one refused sign-in, and lets the agent read why', async () => {
    const b = await browser({ login: { password: 'wrong-sentinel' } }); await b.open('/login'); const refused = await b.call('browser_login');
    expect(refused.refused).toBe(true); expect(refused.text).toContain('did not accept the sign-in'); expect(refused.text).toContain('Wrong email or password. 2 tries left.');
    expect(posts).toHaveLength(1); expect(b.outcomes).toEqual(['not_signed_in']); b.quiet();
  }, 120000);

  it('at a code that approves a payment', async () => {
    const b = await browser({ canAsk: true, answer: 'code' }); await b.open('/bank-approval'); const refused = await b.call('browser_login');
    expect(refused.text).toContain('approve a payment'); expect(b.asked.join()).not.toContain('ask code'); expect(posts).toEqual([]);
  }, 120000);

  it('at a wrong code, once', async () => {
    const b = await browser({ canAsk: true, answer: 'code', code: '000000' }); await b.open('/phone-code'); const refused = await b.call('browser_login');
    expect(refused.refused).toBe(true); expect(refused.text).toContain('did not accept the code'); expect(posts).toHaveLength(1);
  }, 120000);

  it('at a pop-up over the button, names it, and works once it is closed', async () => {
    const b = await browser(); const opened = await b.open('/covered'); const covered = await b.call('browser_login');
    expect(covered.refused).toBe(true); expect(covered.text).toContain('Cookie notice'); expect(posts).toEqual([]);
    const accept = /button "Accept all" \[ref=(e\d+)\]/.exec(opened.text)![1]; await b.call('browser_click', { target: accept });
    expect((await b.call('browser_login')).refused).toBe(false); expect(posts).toHaveLength(1); b.quiet();
  }, 120000);
});

/** What a page was allowed a second ago still holds, so tm8 has been away for longer when the form is sent. */
const later = () => new Promise(resolve => { setTimeout(resolve, 1200); });

describe.skipIf(!hasChromium)('when tm8 goes away in the middle', () => {
  const away = async (): Promise<boolean> => { throw new NoAnswer(false, new Error('connection refused')); };

  it.each(['/login', '/two-step'])('signs in all the same on %s, where tm8 had given the login', async (path) => {
    const b = await browser(); await b.open(path); b.state.givesLogin = async () => { b.state.leave = away; await later(); };
    const done = await b.call('browser_login');
    expect(done.refused, done.text).toBe(false); expect(posts).toHaveLength(1); expect(b.outcomes).toEqual(['signed_in']); b.quiet();
  }, 120000);

  it('counts nothing against the login when tm8 is back and says no, and the agent reads that it was not the site', async () => {
    for (const path of ['/login', '/two-step']) {
      const b = await browser(); await b.open(path); b.state.givesLogin = async () => { b.state.leave = async () => false; await later(); };
      const stopped = await b.call('browser_login');
      expect(stopped.refused).toBe(true); expect(stopped.text).toContain('tm8 stopped the page'); expect(stopped.text).not.toContain('did not accept');
      expect(posts).toEqual([]); expect(b.outcomes).toEqual(['refused']); b.quiet();
    }
  }, 120000);

  it('says so when the login does not come, and blames neither the page nor the login', async () => {
    const b = await browser(); await b.open('/login'); b.state.givesLogin = away as () => Promise<never>;
    const nothing = await b.call('browser_login');
    expect(nothing.refused).toBe(true); expect(nothing.text).toContain('tm8 went away'); expect(posts).toEqual([]); expect(b.outcomes).toEqual([]);
  }, 120000);

  it('keeps the link that the person has, when the agent waits no longer for them', async () => {
    const b = await browser({ logins: [], canAsk: true, answer: 'given_up' }); await b.open('/login'); await b.call('browser_login');
    b.state.answer = 'login'; expect((await b.call('browser_login')).refused).toBe(false);
    expect(b.asked.filter(line => line.startsWith('ask'))).toHaveLength(1);
  }, 120000);

  it('waits for the person that much shorter', async () => {
    const b = await browser({ logins: [], canAsk: true }); await b.open('/login');
    await b.call('browser_login'); expect(b.state.waited).toBeGreaterThan(200_000);
    await b.call('browser_login', {}, { since: Date.now() - 200_000, until: Date.now(), givenUp: new AbortController().signal });
    expect(b.state.waited).toBeLessThanOrEqual(40_000);
  }, 120000);
});
