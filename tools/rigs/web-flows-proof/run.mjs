#!/usr/bin/env node
// Real-browser proof of the L5 web flows (task 01a2451f-3fb2): drives every flow in
// packages/execution/src/web-flows through REAL Chromium (playwright-core) against
// the LOCAL mock sites on 127.0.0.1. No real site is contacted, no real credential
// or card exists here, and nothing is enabled anywhere.
//
// Usage:
//   node tools/rigs/web-flows-proof/run.mjs --flows <compiled web-flows dir> \
//        --playwright <path to playwright-core> --out <evidence dir> [--chromium <chrome binary>] [--container]
// --flows defaults to packages/execution/dist/web-flows (run `pnpm -C packages/execution build`).
//
// Writes <out>/<flow>/<nn>-<step>.png for every evidence step, <out>/<flow>/asks.png
// (the WhatsApp-side transcript of what the user was asked, rendered), and
// <out>/report.json (steps, asks, results, and the leak check).

import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    flows: { type: 'string', default: resolve('packages/execution/dist/web-flows') },
    playwright: { type: 'string', default: 'playwright-core' },
    out: { type: 'string', default: resolve('web-flows-evidence') },
    headed: { type: 'boolean', default: false },
    chromium: { type: 'string' },
    // Inside the Playwright Docker image: single-process Chromium, one browser per flow.
    container: { type: 'boolean', default: false },
  },
});

const req = createRequire(import.meta.url);
const { chromium } = req(args.playwright);
const load = (p) => import(pathToFileURL(join(args.flows, p)).href);
const [{ bookFlight }, { bookHotel }, { webCheckin }, { fillArrivalForm }, { shopAndOrder }, core, ports, fakes, mocks, profiles] = await Promise.all([
  load('flights.js'),
  load('hotels.js'),
  load('checkin.js'),
  load('arrival-form.js'),
  load('shopping.js'),
  load('core.js'),
  load('ports.js'),
  load('testing/fakes.js'),
  load('testing/mock-sites.js'),
  load('testing/profiles.js'),
]);

/** BrowserPort over a real Chromium page. Mirrors FormBrowser's rules, incl. the commit gate. */
class PlaywrightBrowser {
  constructor(page, opts) {
    this.page = page;
    this.opts = opts;
    this.n = 0;
  }
  async goto(url) {
    await this.page.goto(url, { waitUntil: 'load' });
  }
  url() {
    return this.page.url();
  }
  one(selector) {
    return this.page.locator(selector);
  }
  async fill(selector, value) {
    const loc = this.one(selector);
    const plain = ports.isSecretRef(value) ? this.opts.resolveSecret(value) : value;
    const tag = await loc.evaluate((el) => el.tagName.toLowerCase());
    if (tag === 'select') await loc.selectOption(plain);
    else await loc.fill(plain);
  }
  async check(selector) {
    await this.one(selector).check();
  }
  async navigate(loc) {
    await Promise.all([this.page.waitForNavigation({ waitUntil: 'load', timeout: 10_000 }), loc.click()]);
  }
  async click(selector) {
    const loc = this.one(selector);
    if ((await loc.getAttribute('data-commit')) === 'true') throw new Error(`click: ${selector} is a committing control; use commit() with an approval token`);
    await this.navigate(loc);
  }
  async commit(selector, token, action) {
    const loc = this.one(selector);
    if (new URL(this.page.url()).origin.toLowerCase() !== action.origin) throw new Error(`commit refused: page is not on ${action.origin}`);
    const label = ((await loc.textContent()) ?? '').replace(/\s+/g, ' ').trim();
    if (label !== action.label) throw new Error(`commit refused: control says "${label}", approval was for "${action.label}"`);
    const check = this.opts.verify(token, action);
    if (!check.ok) throw new Error(`commit refused: ${check.reason}`);
    await this.navigate(loc);
  }
  async exists(selector) {
    return (await this.page.locator(selector).count()) > 0;
  }
  async text(selector) {
    return ((await this.one(selector).first().textContent()) ?? '').replace(/\s+/g, ' ').trim();
  }
  async rows(selector, fields) {
    return this.page.locator(selector).evaluateAll(
      (rows, fields) =>
        rows.map((row) => {
          const out = {};
          for (const [key, spec] of Object.entries(fields)) {
            const at = spec.lastIndexOf('@');
            const sel = at >= 0 ? spec.slice(0, at) : spec;
            const attr = at >= 0 ? spec.slice(at + 1) : null;
            const t = sel ? row.querySelector(sel) : row;
            out[key] = !t ? '' : attr ? (t.getAttribute(attr) ?? '') : (t.textContent ?? '').replace(/\s+/g, ' ').trim();
          }
          return out;
        }),
      fields,
    );
  }
  async screenshot(label) {
    this.n += 1;
    const path = join(this.opts.dir, `${String(this.n).padStart(2, '0')}-${label.replace(/[^a-z0-9-]+/gi, '_')}.png`);
    await this.page.screenshot({ path, fullPage: true });
    return { label, url: this.page.url(), path };
  }
}

const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

/** Render what the user saw on WhatsApp (questions, approvals, hidden one-time inputs). */
async function renderAsks(page, asks, path, title) {
  const bubbles = asks
    .map(
      (a) => `<div class="b agent"><div class="k">${esc(a.type)}</div>${esc(a.text).replace(/\n/g, '<br>')}</div>
              <div class="b user">${esc(a.answer)}</div>`,
    )
    .join('');
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>
    body{font:14px system-ui,sans-serif;background:#e5ddd5;margin:0;padding:16px;width:520px}
    h1{font-size:15px;margin:0 0 12px} .b{border-radius:8px;padding:8px 10px;margin:6px 0;max-width:420px;box-shadow:0 1px 1px #0002}
    .agent{background:#fff} .user{background:#dcf8c6;margin-left:auto;text-align:right}
    .k{font-size:11px;color:#888;text-transform:uppercase}</style>
    <h1>${esc(title)} — what the user was asked (stand-in for the L4 WhatsApp asks)</h1>${bubbles}`);
  await page.screenshot({ path, fullPage: true });
}

const PASSPORTS = { 'Asha Rao': 'K1234567', 'Ravi Rao': 'K7654321' };
const DOB = '1990-04-12';

const sites = await mocks.startMockSites();
const launch = () =>
  chromium.launch({
    headless: !args.headed,
    args: ['--no-sandbox', ...(args.container ? ['--disable-dev-shm-usage', '--disable-gpu', '--single-process', '--no-zygote'] : [])],
    ...(args.chromium ? { executablePath: args.chromium } : {}),
  });
let browser = await launch();
const report = { startedAt: new Date().toISOString(), chromium: browser.version(), flows: [] };

async function run(name, fn, policy = {}) {
  const dir = join(args.out, name);
  await mkdir(dir, { recursive: true });
  const approvals = new fakes.FakeApprovals({ choose: policy.choose ?? ((_q, o) => o[0]?.id ?? null), approve: policy.approve ?? (() => true) });
  const answer = (kind, prompt) => {
    if (kind === 'passport_number') return Object.entries(PASSPORTS).find(([n]) => prompt.includes(n))?.[1] ?? 'K0000000';
    if (kind === 'cvv') return mocks.TEST_CARD.cvv;
    if (kind === 'date') return DOB;
    if (kind === 'otp' && prompt.includes('bank')) return mocks.BANK_SMS.last;
    if (kind === 'otp') return sites.arrival.state.inbox.get('asha@example.test') ?? 'none';
    throw new Error(`unexpected one-time ask ${kind}`);
  };
  const vault = new fakes.FakeVault(policy.saved ?? {}, answer, approvals);
  if (args.container && report.flows.length) {
    await browser.close();
    browser = await launch();
  }
  const context = await browser.newContext({ viewport: { width: 1000, height: 760 } });
  const page = await context.newPage();
  const port = new PlaywrightBrowser(page, { dir, resolveSecret: (r) => vault.resolve(r), verify: (t, a) => approvals.redeem(t, a) });
  const ctx = { taskId: 'task-l5-proof', browser: port, approvals, secrets: vault, log: [] };
  const entry = { name, ok: false };
  try {
    entry.result = await fn(ctx);
    entry.ok = true;
  } catch (e) {
    entry.stopped = e instanceof core.FlowStop ? { reason: e.reason, message: e.message } : { error: String(e?.stack ?? e) };
    entry.ok = policy.expectStop ? entry.stopped.reason === policy.expectStop : false;
  }
  const visible = JSON.stringify([ctx.log, approvals.asks]);
  const secrets = [...Object.values(PASSPORTS), mocks.TEST_CARD.cvv, DOB, mocks.MART_LOGIN.password];
  entry.leakCheck = secrets.filter((s) => visible.includes(s)).length === 0 ? 'no plaintext secret in step log or asks' : 'LEAK';
  if (entry.leakCheck === 'LEAK') entry.ok = false;
  entry.log = ctx.log;
  entry.asks = approvals.asks;
  await renderAsks(page, approvals.asks, join(dir, 'asks.png'), name);
  await context.close();
  report.flows.push(entry);
  console.log(`${entry.ok ? 'PASS' : 'FAIL'} ${name}${entry.stopped ? ` (stopped: ${entry.stopped.reason ?? 'error'})` : ''}`);
}

const pax = [{ fullName: 'Asha Rao' }, { fullName: 'Ravi Rao' }];
const flightReq = { from: 'DEL', to: 'DXB', date: '2027-01-10', passengers: pax, email: 'asha@example.test' };
let pnr = '';
try {
  await run('1-flight-booking', async (ctx) => {
    const r = await bookFlight(ctx, profiles.mockAirProfile(sites.air.site.base), flightReq);
    pnr = r.pnr;
    return r;
  });
  await run('1b-flight-price-changed-after-approval', (ctx) => bookFlight(ctx, profiles.mockAirProfile(sites.air.site.base), flightReq), {
    approve: () => ((sites.air.state.fareBumpMinor = 50000), true),
    expectStop: 'summary_changed',
  });
  sites.air.state.fareBumpMinor = 0;
  await run('2-hotel-booking', (ctx) =>
    bookHotel(ctx, profiles.mockStayProfile(sites.stay.site.base), {
      city: 'Goa',
      checkin: '2027-02-01',
      checkout: '2027-02-03',
      guests: 2,
      guest: { fullName: 'Asha Rao', email: 'asha@example.test', phone: '+910000000000' },
    }),
  );
  await run(
    '3-web-checkin-paid-seat',
    (ctx) =>
      webCheckin(ctx, profiles.mockCheckinProfile(sites.air.site.base), {
        pnr,
        lastName: 'Rao',
        passengers: [
          { fullName: 'Asha Rao', nationality: 'IN' },
          { fullName: 'Ravi Rao', nationality: 'IN' },
        ],
        seatPreference: 'window',
      }),
    { choose: (q, o) => (q.includes('seat') ? (o.find((x) => x.detail !== 'free')?.id ?? null) : (o[0]?.id ?? null)) },
  );
  await run('4-arrival-declaration', (ctx) =>
    fillArrivalForm(ctx, profiles.mockArrivalProfile(sites.arrival.site.base), {
      email: 'asha@example.test',
      phone: '+971500000000',
      fullName: 'Asha Rao',
      nationality: 'Indian',
      flightNumber: 'SL101',
      arrivalDate: '2027-01-10',
      seatNumber: '12A',
      departureCountry: 'United Arab Emirates',
      addressInCountry: '12 Test Lane, Bengaluru 560001',
      localPhone: '+910000000000',
      symptoms: 'no',
    }),
  );
  const shops = [profiles.mockShopProfile('MockMart', sites.mart.site.base), profiles.mockShopProfile('MockStyle', sites.style.site.base)];
  const shipTo = { fullName: 'Asha Rao', line1: '12 Test Lane', city: 'Bengaluru', pincode: '560001', phone: '+910000000000' };
  await run('5a-shop-electronics-saved-login', (ctx) => shopAndOrder(ctx, shops, { query: 'wireless headphones', shipTo }), {
    choose: (_q, o) => o.find((x) => x.label.includes('MockMart'))?.id ?? null,
    saved: { [sites.mart.site.base]: { username: mocks.MART_LOGIN.email, password: mocks.MART_LOGIN.password } },
  });
  await run('5b-shop-clothing-size-guest', (ctx) => shopAndOrder(ctx, shops, { query: 't-shirt navy', size: 'XL', quantity: 2, shipTo }), {
    choose: (q, o) => (q.includes('which size') ? 'L' : (o.find((x) => x.label.includes('MockStyle'))?.id ?? null)),
  });
  await run('5c-shop-declined', (ctx) => shopAndOrder(ctx, shops, { query: 'wireless headphones', shipTo }), { approve: () => false, expectStop: 'declined' });
} finally {
  report.mockState = {
    airBookings: sites.air.state.bookings.length,
    hotelBookings: sites.stay.state.bookings.length,
    declarations: sites.arrival.state.declarations.length,
    martOrders: sites.mart.state.orders.length,
    styleOrders: sites.style.state.orders.length,
  };
  report.finishedAt = new Date().toISOString();
  await writeFile(join(args.out, 'report.json'), JSON.stringify(report, null, 2));
  await browser.close();
  await sites.close();
}
const failed = report.flows.filter((f) => !f.ok);
console.log(`${report.flows.length - failed.length}/${report.flows.length} passed; mock state ${JSON.stringify(report.mockState)}`);
process.exit(failed.length ? 1 : 0);
