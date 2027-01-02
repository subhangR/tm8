/**
 * HOW LONG IT TAKES, AS A PERSON SEES IT: the first load, cold and warm, and then one step after the other through Symphony.
 *
 *   node e2e/perf/measure.mjs --url https://127.0.0.1:7830 --space <id> --other <id of another Space> [--runs 5] [--out times.json]
 *
 * IT ONLY READS. It starts a Chrome of its own with an empty profile, and in the page every request goes out only when the
 * operation catalog calls it a read, so it marks nothing as seen and starts nothing. What the app would write over its socket
 * (the open tabs of a workspace) does not leave the page either. It is pointed at a build behind `serve.mjs`, or at a real
 * server: for one that asks who it is, give TM8_PERF_USER and TM8_PERF_PASSWORD in the environment. That session is
 * signed out at the end, and nothing of it is written down.
 *
 * COLD is a browser that never saw the app. WARM is the same browser, in a new tab, with the app's scripts, its service
 * worker and its storage in place. Each time counts from the address or the press to the frame in which the thing stands
 * there. `--cpu 4` makes the page's own work four times slower, which is about a phone. The middle one of all runs is printed, and beside it what the time went to: how many reads and for how long at
 * least one was on its way, and for how long the page was busy with its own scripts.
 */
import { writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { OPERATIONS } from '@tm8/contract';

const arg = (name, none) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? none : process.argv[at + 1]; };
const url = arg('url', 'https://127.0.0.1:7830');
const space = arg('space');
const other = arg('other');
const runs = Number(arg('runs', 5));
const only = arg('only', '');
const cpu = Number(arg('cpu', 1));

/* A pinned session for a Space is how a server that wants one lets its Spaces be read. */
const READS = OPERATIONS.filter((op) => op.kind === 'read' || op.name === 'auth.space.enter').map((op) => `^${op.method} ${op.path.replace(/:[a-zA-Z]+/g, '[^/]+')}$`);

/** In the page, before anything of it runs. */
function watch({ marks, reads, pass }) {
  localStorage.setItem(`tm8.credentials-setup-dismissed.v1.local.${pass?.account.handle ?? 'owner'}`, '1');
  if (pass) localStorage.setItem('tm8ui.auth.passes.v1', JSON.stringify({ [location.origin]: pass }));
  const rules = reads.map((one) => new RegExp(one));
  const ask = window.fetch;
  window.fetch = (input, init) => {
    const { pathname, origin } = new URL(typeof input === 'string' ? input : input.url ?? String(input), location.href);
    const method = (init?.method ?? input.method ?? 'GET').toUpperCase();
    if (method === 'GET' || (origin === location.origin && rules.some((rule) => rule.test(`${method} ${pathname}`)))) { if (init?.body) window.__perf.asked.push({ path: pathname, body: String(init.body) }); return ask(input, init); }
    (window.__held ??= []).push(`${method} ${pathname}`);
    return Promise.resolve(new Response(JSON.stringify({ error: { code: 'forbidden', message: 'measuring only reads', requestId: 'perf', retryable: false } }), { status: 403, headers: { 'content-type': 'application/json' } }));
  };
  navigator.sendBeacon = () => true;
  const say = WebSocket.prototype.send;
  WebSocket.prototype.send = function send(data) { if (typeof data === 'string' && !/"type":"(workspace|craft)\./.test(data)) say.call(this, data); };
  const t = (window.__perf = { at: {}, tasks: [], asked: [] });
  new PerformanceObserver((list) => { for (const e of list.getEntries()) t.tasks.push([e.startTime, e.duration]); }).observe({ type: 'longtask', buffered: true });
  const look = () => {
    for (const [name, css] of Object.entries(marks)) if (!(name in t.at) && document.querySelector(css)) { t.at[name] = 0; requestAnimationFrame(() => { t.at[name] = performance.now(); }); }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

const MARKS = {
  symphony: { something: '#root *:not(.kit-boot):not(.kit-boot *)', bar: '[data-testid=symphony-bar]', list: '[data-testid=symphony-row]', field: '[data-testid=symphony-box]' },
  home: { something: '#root *:not(.kit-boot):not(.kit-boot *)', list: '[data-testid=list-tile]', home: '[data-testid=home-stage]' },
};

/** What lies between two moments: reads (how many, and how long one was out), and the page's own work. */
const spent = (page, from, to) => page.evaluate(([a, b]) => {
  const cover = (all) => { let sum = 0; let end = a; for (const [s, e] of all.map(([s, e]) => [Math.max(s, a), Math.min(e, b)]).filter(([s, e]) => e > s).sort((x, y) => x[0] - y[0])) { sum += Math.max(0, e - Math.max(s, end)); end = Math.max(end, e); } return Math.round(sum); };
  const all = performance.getEntriesByType('resource').filter((r) => r.startTime < b && r.responseEnd > a);
  const reads = all.filter((r) => r.name.includes('/v2/'));
  const files = all.filter((r) => /\.(js|css)$/.test(r.name));
  return {
    reads: reads.filter((r) => r.startTime >= a).length, readMs: cover(reads.map((r) => [r.startTime, r.responseEnd])), files: files.length, fileMs: cover(files.map((r) => [r.startTime, r.responseEnd])),
    fileKb: Math.round(files.reduce((n, r) => n + r.transferSize, 0) / 1000), busyMs: cover(window.__perf.tasks.map(([s, d]) => [s, s + d])),
  };
}, [from, to]);

/** Every read of a load, in the order they went out: when, for how long, how much of that the server took, and what was asked. */
async function listReads(page, name, [after, before] = [0, Infinity]) {
  const all = await page.evaluate(([a, b]) => performance.getEntriesByType('resource').filter((r) => r.name.includes('/v2/') && r.startTime >= a && r.startTime <= b).map((r) => ({ from: Math.round(r.startTime), ms: Math.round(r.duration), wait: Math.round(r.responseStart - r.requestStart), kb: Math.round(r.encodedBodySize / 100) / 10, what: r.name.replace(/^.*\/v2/, '') })), [after, before === Infinity ? 1e12 : before]);
  const asked = await page.evaluate(() => window.__perf.asked.splice(0));
  const bodies = new Map();
  for (const one of asked) bodies.set(one.path, [...(bodies.get(one.path) ?? []), one.body]);
  console.log(`--- reads of ${name}: ${all.length}`);
  for (const r of all) console.log(`${String(r.from).padStart(6)} +${String(r.ms).padEnd(5)} server ${String(r.wait).padEnd(5)} ${String(r.kb).padStart(6)} kB  ${r.what.slice(0, 110)} ${(bodies.get(`/v2${r.what}`)?.shift() ?? '').slice(0, 170)}`);
}

async function load(context, name, hash) {
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  if (cpu > 1) await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: cpu });
  await page.addInitScript(watch, { marks: MARKS[name], reads: READS, pass });
  await page.addInitScript(() => performance.setResourceTimingBufferSize(5000));
  await page.goto(`${url}/${hash}`, { waitUntil: 'commit' });
  const names = Object.keys(MARKS[name]);
  await page.waitForFunction((all) => all.every((one) => window.__perf.at[one] > 0), names);
  /* It can be used when its list is there and the page has been quiet for half a second. */
  const usable = await page.waitForFunction(() => {
    const { at, tasks } = window.__perf;
    const last = Math.max(at.list, ...tasks.map(([s, d]) => s + d));
    return performance.now() - last > 500 ? last : false;
  }).then((h) => h.jsonValue());
  const at = { ...(await page.evaluate(() => window.__perf.at)), usable };
  if (process.argv.includes('--reads')) await listReads(page, name);
  return { page, times: Object.fromEntries(Object.entries(at).map(([k, v]) => [k, { ms: Math.round(v) }])), toList: await spent(page, 0, at.list) };
}

/** Presses `css` and waits until `there` is so, as the page sees it. */
async function step(page, press, there, hold) {
  await page.waitForSelector(press, { state: 'attached', timeout: 20_000 });
  const [from, to] = await page.evaluate(([css, want, ms]) => new Promise((done, fail) => {
    const find = (one) => document.querySelector(one);
    const el = find(css);
    if (!el) return fail(new Error(`nothing to press: ${css}`));
    const from = performance.now();
    el.click();
    const look = () => {
      if (want.every((one) => (one.startsWith('!') ? !find(one.slice(1)) : find(one)))) return requestAnimationFrame(() => done([from, performance.now()]));
      if (performance.now() - from > ms) return fail(new Error(`not there: ${want}`));
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }), [press, there, hold ?? 45_000]);
  const took = { ms: Math.round(to - from), ...(await spent(page, from, to)) };
  if (process.argv.includes('--reads')) await listReads(page, press, [from, to]);
  await page.waitForTimeout(1_200);
  return took;
}

const KINDS = ['team_member', 'work_session', 'doc', 'drawing', 'artifact', 'chat', 'pull_request', 'file', 'form', 'memory', 'task'];
const at = (id) => `[data-testid=symphony-space][data-space="${id}"]`;
const row = (id) => `[data-testid=symphony-row][data-task="${id}"] .dk-row__main`;
const shows = (id) => [`[data-testid=symphony-task][data-task="${id}"]`, '!.dk-task__scroll > .dk-note[role=status]'];

async function walk(page, note) {
  const roots = (where) => page.evaluate((css) => [...document.querySelectorAll(`${css} > ul > [data-testid=symphony-row]`)].map((e) => e.dataset.task), at(where));
  const [one, two] = (await roots(space)).slice(0, 2);
  note('open a task', await step(page, row(one), shows(one)));
  note('open a second task', await step(page, row(two), shows(two)));
  note('back to the first task', await step(page, row(one), shows(one)));
  if (await page.$('[data-testid=symphony-session]')) note('the session of a task', await step(page, '[data-testid=symphony-session]', ['[data-testid=work-session-content]']));
  /* The deployed Symphony may not have the line of kinds yet. */
  if (!(await page.$('[data-testid=symphony-kind]'))) return;
  for (const kind of KINDS) note(`list: ${kind}`, await step(page, `${at(space)} [data-testid=symphony-kind][data-kind=${kind}]`, kind === 'task' ? [`${at(space)} [data-testid=symphony-row]`] : [`${at(space)} [data-testid=symphony-kind-list][data-kind=${kind}], ${at(space)} > .dk-bar__note:not([role=status])`]));
  note('list again: work_session', await step(page, `${at(space)} [data-testid=symphony-kind][data-kind=work_session]`, [`${at(space)} [data-testid=symphony-kind-list][data-kind=work_session]`]));
  const sessions = await page.evaluate(() => [...document.querySelectorAll('[data-testid=symphony-kind-list] > [data-testid=symphony-kind-row]')].filter((e) => e.querySelector('.dk-live')?.dataset.state === 'completed').map((e) => e.dataset.id).slice(0, 2));
  const open = (id) => `[data-testid=symphony-kind-row][data-id="${id}"] .dk-row__main`;
  /* A session of a task is shown on the task, and one without a task by itself. */
  const page_ = (id) => [`[data-testid=symphony-kind-row][data-id="${id}"] > .dk-row[data-current]`, '.dk-panel [data-testid=work-session-content]', '[data-testid=session-stats-total]'];
  if (sessions.length === 2) {
    note('open a session', await step(page, open(sessions[0]), page_(sessions[0])));
    const words = ['[data-testid=work-session-transcript-surface]:not([hidden]) [data-testid=transcript-turns] > *'];
    note('its transcript', await step(page, '[data-testid=session-open-transcript]', words));
    note('open a second session', await step(page, open(sessions[1]), page_(sessions[1])));
    note('back to the first session', await step(page, open(sessions[0]), page_(sessions[0])));
    if (await page.$('[data-testid=session-open-transcript]')) note('its transcript again', await step(page, '[data-testid=session-open-transcript]', words));
  }
  await step(page, `${at(space)} [data-testid=symphony-kind][data-kind=task]`, [`${at(space)} [data-testid=symphony-row]`]);
  if (!other) return;
  note('open another Space in the bar', await step(page, `${at(other)} .dk-space__name`, [`${at(other)} [data-testid=symphony-row]`]));
  const there = (await roots(other))[0];
  note('open a task of another Space', await step(page, row(there), [...shows(there), `${at(other)} .dk-space[data-here]`]));
  note('back to a task of the first Space', await step(page, row(one), [...shows(one), `${at(space)} .dk-space[data-here]`]));
}

/** Signs in as the app does, for a browser. */
async function signIn() {
  const username = process.env.TM8_PERF_USER;
  if (!username) return null;
  const back = await fetch(`${url}/v2/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url, 'x-tm8-client': 'tm8-ui' }, body: JSON.stringify({ username, password: process.env.TM8_PERF_PASSWORD, kind: 'browser' }) });
  const { data, error } = await back.json();
  if (!data) throw new Error(`not signed in: ${error?.code ?? back.status}`);
  const cookies = back.headers.getSetCookie().map((line) => { const [pair] = line.split(';'); const cut = pair.indexOf('='); return { name: pair.slice(0, cut), value: pair.slice(cut + 1), url, httpOnly: true, secure: true }; });
  const { account } = data;
  return { cookies, pass: { token: data.token, sessionId: data.session.sessionId, expiresAt: data.session.expiresAt, signedInAt: new Date().toISOString(), account: { handle: account.username, displayName: account.displayName ?? account.username, accountId: account.accountId, identityId: account.identityId, isOwner: account.isOwner, isNodeAdmin: account.isNodeAdmin } } };
}
const who = await signIn();
const pass = who?.pass;

const all = new Map();
const note = (name, got) => all.set(name, [...(all.get(name) ?? []), got]);
const browser = await chromium.launch({ channel: 'chrome', args: ['--ignore-certificate-errors'] });
try {
  for (let run = 0; run < runs; run += 1) {
    for (const [name, hash] of [['symphony', `#/s/${space}/symphony`], ['home', `#/s/${space}/home`]]) {
      if (only && !only.split(',').includes(name)) continue;
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: true });
      if (who) await context.addCookies(who.cookies);
      for (const how of ['cold', 'warm']) {
        const { page, times, toList } = await load(context, name, hash);
        for (const [what, got] of Object.entries(times)) note(`${name} ${how}: ${what}`, what === 'list' ? { ...got, ...toList } : got);
        /* Long enough for the service worker to have stored the app, and for what is kept to be written. */
        await page.waitForTimeout(3_500);
        if (name === 'symphony' && how === 'warm' && !process.argv.includes('--loads')) await walk(page, note).catch((error) => console.error(`run ${run + 1}:`, error.message.split('\n')[0]));
        await page.close();
      }
      await context.close();
    }
  }
} finally {
  await browser.close();
  if (pass) await fetch(`${url}/v2/auth/logout`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${pass.token}` }, body: '{}' }).then((r) => console.log(`signed out: ${r.status}`));
}

const middle = (got) => [...got].sort((a, b) => a.ms - b.ms)[Math.floor((got.length - 1) / 2)];
for (const [name, got] of all) {
  const { ms, ...rest } = middle(got);
  const of = [rest.reads ? `${rest.reads} reads, ${rest.readMs} ms` : '', rest.fileKb ? `${rest.files} files, ${rest.fileKb} kB, ${rest.fileMs} ms` : '', rest.busyMs ? `busy ${rest.busyMs} ms` : ''].filter(Boolean).join(' · ');
  console.log(`${name.padEnd(36)} ${String(ms).padStart(6)} ms   (${Math.min(...got.map((g) => g.ms))} to ${Math.max(...got.map((g) => g.ms))})   ${of}`);
}
if (arg('out')) writeFileSync(arg('out'), JSON.stringify(Object.fromEntries(all), null, 1));
