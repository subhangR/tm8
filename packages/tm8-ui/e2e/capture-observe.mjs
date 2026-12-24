// OBSERVE — a picture of every page, and the checks a picture cannot show (NOT a spec: .mjs is outside the test glob).
//
//   npx vite build --config e2e/observe.build.config.ts     # in this package; OBSERVE_DIST says where to
//   OBSERVE_DIST=/tmp/observe-dist OUT=/tmp/observe-shots node e2e/capture-observe.mjs ['<json list of shots>']
//
// A shot: { "path": "/observe/server", "size": ["desktop","phone"], "theme": ["light","dark"], "query": "role=member",
//           "name": "server", "full": true, "steps": [["click","text=Numbers"],["hover","…"],["press","ArrowRight"]] }
// Without a list it takes every page, on a desktop and a phone, in light and dark.
//
// For each shot it prints console errors, anything past the right edge of a phone, text under 11px and touch targets
// under 44px inside the page, and the serious problems axe finds. It exits 1 when there is one.
//
// "graph" instead of a list compares the graph's own filters on two laptops with a build that has no dashboard. The
// pages of Observe stand in the same column, and may not push a filter out of sight.
// TM8_CHROMIUM names a browser when Playwright's own is not installed; TM8_AXE the axe script.
import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join, normalize, resolve } from 'node:path';

const DIST = resolve(process.env.OBSERVE_DIST ?? '/tmp/observe-dist');
const OUT = resolve(process.env.OUT ?? '/tmp/observe-shots');
const AXE = process.env.TM8_AXE ?? createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const SPACE = 'sp-atelier';
const PAGES = ['overview', 'talk', 'talk/earlier', 'talk/messages', 'agents', 'agent', 'tokens', 'server', 'delivery', 'security', 'alerts'];
const SIZES = { desktop: [1440, 900], laptop: [1180, 760], phone: [390, 844], small: [360, 740] };
const LAPTOPS = [[1366, 650], [1440, 789]];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json' };
const list = (v, d) => (v === undefined ? d : Array.isArray(v) ? v : [v]);
const shots = process.argv[2] === 'graph' ? [] : process.argv[2] ? JSON.parse(process.argv[2]) : [
  ...PAGES.map((p) => ({ path: `/observe/${p}`, name: p.replace('/', '-'), size: ['desktop', 'phone'], theme: ['light', 'dark'], full: true })),
  { path: '/observe', name: 'pages', size: ['phone'], theme: ['light', 'dark'] },
  { path: '/graph', name: 'graph', size: ['desktop'], theme: ['light', 'dark'] },
];

mkdirSync(OUT, { recursive: true });
const server = createServer((req, res) => {
  const file = join(DIST, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch(process.env.TM8_CHROMIUM
  ? { executablePath: process.env.TM8_CHROMIUM, args: ['--no-sandbox', '--enable-unsafe-swiftshader'] }
  : { channel: 'chrome' });

let problems = 0;
/** How many of the graph's filters, and of the rows of its two lists, can be seen. */
async function graphFilters([width, height], query) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', timezoneId: 'UTC', locale: 'en-GB' });
  const page = await context.newPage();
  await page.goto(`${origin}/e2e/observe-harness.html?${query}#/s/${SPACE}/graph`, { waitUntil: 'load' });
  await page.waitForSelector('[data-testid="graph-view"]', { timeout: 40000 });
  await page.getByRole('button', { name: 'All time' }).click();
  await page.getByRole('button', { name: 'Everything', exact: true }).click();
  await page.waitForTimeout(800);
  const seen = await page.evaluate(() => {
    const host = document.querySelector('.app-frame-panel-host').getBoundingClientRect();
    return { filters: [...document.querySelectorAll('.app-frame-panel-host .gv-select__face')].filter((f) => { const b = f.getBoundingClientRect(); return b.top >= host.top - 1 && b.bottom <= host.bottom + 1; }).length };
  });
  await page.screenshot({ path: join(OUT, `graph-${width}x${height}-${query ? 'without' : 'with'}.png`) });
  for (const name of ['Entities', 'Edges']) {
    const face = page.locator('.gv-select__face', { hasText: name });
    await face.scrollIntoViewIfNeeded();
    await face.click();
    await page.waitForTimeout(150);
    seen[name] = await page.evaluate(() => {
      const host = document.querySelector('.app-frame-panel-host').getBoundingClientRect();
      const list = document.querySelector('.gv-select__pop').getBoundingClientRect();
      return [...document.querySelectorAll('.gv-select__pop .gv-select__row')].filter((r) => { const b = r.getBoundingClientRect(); return b.top >= host.top - 1 && b.bottom <= Math.min(host.bottom, list.bottom) + 1; }).length;
    });
    if (name === 'Entities') await page.screenshot({ path: join(OUT, `graph-${width}x${height}-${query ? 'without' : 'with'}-entities.png`) });
    await face.click();
  }
  await context.close();
  return seen;
}
if (process.argv[2] === 'graph') for (const size of LAPTOPS) {
  const [today, now] = [await graphFilters(size, 'telemetry=off'), await graphFilters(size, '')];
  const lost = Object.keys(today).filter((k) => today[k] - now[k] > 1);
  problems += lost.length;
  console.log(`${lost.length ? 'LOOK ' : 'ok   '}the graph at ${size.join(' by ')}: in sight without the dashboard ${JSON.stringify(today)}, with it ${JSON.stringify(now)}`);
}
for (const shot of shots) for (const size of list(shot.size, ['desktop'])) for (const theme of list(shot.theme, ['light'])) {
  const [width, height] = SIZES[size];
  const phone = width < 500;
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone, colorScheme: theme, reducedMotion: 'reduce', timezoneId: 'UTC', locale: 'en-GB' });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date('2026-12-22T14:00:20.000Z'));
  const notes = [];
  page.on('pageerror', (e) => notes.push(`ERROR ${e.message.slice(0, 240)}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/404|favicon|Failed to load resource/.test(m.text())) notes.push(`CONSOLE ${m.text().slice(0, 240)}`); });
  await page.goto(`${origin}/e2e/observe-harness.html?${shot.query ?? ''}#/s/${SPACE}${shot.path}`, { waitUntil: 'load' });
  await page.waitForSelector(shot.wait ?? (shot.path === '/graph' && !phone ? '[data-testid="graph-view"]' : '[data-testid="observe-screen"]'), { timeout: 30000 }).catch(() => notes.push('THE PAGE NEVER CAME'));
  await page.waitForTimeout(shot.settle ?? 500);
  for (const [op, a, b] of shot.steps ?? []) {
    try {
      if (op === 'click') await page.locator(a).first().click({ timeout: 6000 });
      else if (op === 'hover') await page.locator(a).first().hover({ timeout: 6000 });
      else if (op === 'focus') await page.locator(a).first().focus({ timeout: 6000 });
      else if (op === 'press') await page.keyboard.press(a);
      else if (op === 'select') await page.locator(a).first().selectOption(b);
      else if (op === 'wait') await page.waitForTimeout(a);
      else if (op === 'say') console.log(`     ${a} → ${JSON.stringify(await page.evaluate(a)).slice(0, 800)}`);
    } catch (e) { notes.push(`STEP FAILED ${op} ${a}: ${String(e.message).split('\n')[0]}`); }
  }
  if (shot.full) {
    // The page scrolls in its own column. The window grows until all of it is in the picture.
    const more = await page.evaluate(() => { const el = document.querySelector('.ob-page'); return el ? el.scrollHeight - el.clientHeight : 0; });
    if (more > 4) { await page.setViewportSize({ width, height: Math.min(height + more + 4, 9000) }); await page.waitForTimeout(300); }
  }
  const facts = await page.evaluate((isPhone) => {
    const root = document.querySelector('.ob-page') ?? document.body;
    const seen = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.opacity !== '0' && !el.closest('.ob-sr'); };
    const name = (el) => (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 40);
    const out = { wide: [], tiny: [], small: [], page: document.documentElement.scrollWidth - innerWidth };
    for (const el of root.querySelectorAll('*')) {
      if (!seen(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.right > innerWidth + 1 || (r.right > root.getBoundingClientRect().right + 1)) out.wide.push(`${name(el)} (${Math.round(r.right - Math.min(innerWidth, root.getBoundingClientRect().right))}px)`);
      if (el.childElementCount === 0 && el.textContent.trim() && parseFloat(getComputedStyle(el).fontSize) < 11) out.tiny.push(name(el));
      if (isPhone && el.matches('button, a[href], select, input') && (r.height < 43.5 || r.width < 43.5)) out.small.push(`${name(el)} (${Math.round(r.width)}x${Math.round(r.height)})`);
    }
    return out;
  }, phone);
  if (facts.page > 0) notes.push(`THE PAGE SCROLLS SIDEWAYS by ${facts.page}px`);
  if (facts.wide.length) notes.push(`past the right edge: ${facts.wide.slice(0, 5).join('; ')}`);
  if (facts.tiny.length) notes.push(`text under 11px: ${facts.tiny.slice(0, 5).join('; ')}`);
  if (facts.small.length) notes.push(`${facts.small.length} touch targets under 44px: ${facts.small.slice(0, 6).join('; ')}`);
  await page.addScriptTag({ content: readFileSync(AXE, 'utf8') });
  const found = await page.evaluate(async () => (await window.axe.run(document.querySelector('.ob-page') ?? document.querySelector('#root'), { resultTypes: ['violations'] })).violations
    .filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${v.id} x${v.nodes.length}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ') + (n.any[0]?.data?.contrastRatio ? ` ${n.any[0].data.contrastRatio}:1` : '')).join(' | ')}`));
  if (shot.path !== '/graph') notes.push(...found.map((f) => `AXE ${f.slice(0, 320)}`));
  const file = join(OUT, `${shot.name ?? shot.path.replace(/\W+/g, '-').replace(/^-/, '')}-${size}-${theme}.png`);
  await page.screenshot({ path: file });
  problems += notes.length;
  console.log(`${notes.length ? 'LOOK ' : 'ok   '}${file}${notes.map((n) => `\n     ${n}`).join('')}`);
  await context.close();
}
await browser.close();
server.close();
console.log(problems ? `\n${problems} notes` : '\nno notes');
process.exit(problems ? 1 : 0);
