/**
 * capture-chat-composer — HAS THE CHAT'S BOX KEPT ITS SIZE, AND DOES ALL OF IT FIT?
 *
 *   node e2e/capture-chat-composer.mjs                  starts vite, measures, prints; exit code 1 when something is off
 *   node e2e/capture-chat-composer.mjs --shots <dir>    and takes a picture of each page
 *
 *   AUDIT_BASE=http://127.0.0.1:4742   measures a dev server that is running already
 *   AUDIT_CHROME=/path/to/a/browser    where the system has no Google Chrome (see `mobile-audit.mjs`)
 *
 * NO CHECK RUNS THIS YET. Run it after a change to the box, its row or the page around it.
 *
 * The size is fixed on purpose: 840 by 110 on a window of 1440 by 900 and 366 by 120 on a phone
 * of 390 by 844, in a chat, beside the list of chats, in a new chat and on Home, empty or with
 * a line in it.
 * It grows with the text and with nothing else. vitest cannot see that: jsdom loads no
 * stylesheet, so every size is zero there.
 *
 * On every page: the size, one row of controls under the field, nothing past the box's edges.
 * On the phone also 44 by 44 for each control and 8 between them, down to a screen of 320. The chat
 * it opens is answering, so with a line in the field Stop and Send stand there side by side.
 */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';

const shotsAt = process.argv.indexOf('--shots');
const SHOTS = shotsAt === -1 ? null : process.argv[shotsAt + 1];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const LINE = 'Check lane 2 and tell me what is left.';
const CHAT = 'ent-chat-launch';
const LAPTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844, phone: true };

const PAGES = [
  { name: 'a chat', at: LAPTOP, path: `home?tab=${CHAT}`, box: [840, 110] },
  { name: 'a chat beside the list', at: LAPTOP, path: `home?tab=${CHAT}`, press: [['button', 'Show the list']], box: [840, 110] },
  { name: 'a new chat', at: LAPTOP, path: `home?tab=${CHAT}`, press: [['button', /^New$/], ['menuitem', /^Chat/]], box: [840, 110] },
  { name: 'Home', at: LAPTOP, path: 'home', box: [840, 110] },
  { name: 'a chat', at: PHONE, path: `home/chat/${CHAT}`, box: [366, 120] },
  { name: 'a new chat', at: PHONE, path: 'home/chat', box: [366, 120] },
  { name: 'Home', at: PHONE, path: 'home', box: [366, 120] },
  // The phones around it: as wide as the screen leaves it, 12 on each side.
  ...[320, 360, 430].map((width) => (
    { name: 'a chat', at: { ...PHONE, width }, path: `home/chat/${CHAT}`, box: [width - 24, 120] })),
];

/** Port 0: a busy `--port` dies silently, and the numbers are then those of somebody else's tree. */
async function startVite() {
  if (process.env.AUDIT_BASE) return { base: process.env.AUDIT_BASE, stop: () => {} };
  const proc = spawn('./node_modules/.bin/vite', ['--port', '0'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const base = await new Promise((resolve, reject) => {
    let said = '';
    const timer = setTimeout(() => reject(new Error(`vite silent in 30s:\n${said}`)), 30_000);
    const read = (chunk) => {
      said += chunk;
      const port = said.match(/http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/)?.[1];
      if (port) { clearTimeout(timer); resolve(`http://127.0.0.1:${port}`); }
    };
    proc.stdout.on('data', read);
    proc.stderr.on('data', read);
    proc.on('exit', (code) => { clearTimeout(timer); reject(new Error(`vite exited ${code}:\n${said}`)); });
  });
  return { base, stop: () => proc.kill('SIGTERM') };
}

const launch = () => (process.env.AUDIT_CHROME
  ? chromium.launch({ executablePath: process.env.AUDIT_CHROME, args: ['--no-sandbox', '--no-zygote', '--single-process', '--disable-gpu'] })
  : chromium.launch({ channel: 'chrome' }));

/** Runs in the page. */
function measure() {
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const card = [...document.querySelectorAll('.tch-composer')].find(shown);
  if (!card) return null;
  const box = card.getBoundingClientRect();
  const name = (el) => (el.getAttribute('aria-label') || el.textContent.trim() || `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`).slice(0, 40);
  // Two controls share a row when they overlap in height: they differ in height and are centred on each other.
  const rows = [];
  for (const el of [...card.querySelector('.ri-card__foot').children].filter(shown)) {
    const r = el.getBoundingClientRect();
    const row = rows.find((one) => r.top < one.bottom && r.bottom > one.top);
    if (row) { row.top = Math.min(row.top, r.top); row.bottom = Math.max(row.bottom, r.bottom); } else rows.push({ top: r.top, bottom: r.bottom });
  }
  return {
    phone: Boolean(card.closest("[data-shell='mobile']")),
    size: [Math.round(box.width), Math.round(box.height)],
    rows: rows.length,
    past: [...card.querySelectorAll('*')].filter(shown)
      .filter((el) => { const r = el.getBoundingClientRect(); return r.right > box.right + 0.5 || r.left < box.left - 0.5; }).map(name),
    small: [...card.querySelectorAll('button, textarea, select')].filter(shown)
      .map((el) => ({ name: name(el), w: Math.round(el.getBoundingClientRect().width), h: Math.round(el.getBoundingClientRect().height) }))
      .filter(({ w, h }) => w < 44 || h < 44),
    near: [...card.querySelectorAll('.ri-card__foot button')].filter(shown)
      .map((el) => ({ name: name(el), at: el.getBoundingClientRect() })).sort((a, b) => a.at.left - b.at.left)
      .flatMap((one, i, all) => (i > 0 && one.at.left - all[i - 1].at.right < 7.5 ? [`${all[i - 1].name} and ${one.name}`] : [])),
  };
}

function faults(found, page) {
  if (!found) return ['there is no box'];
  const phone = Boolean(page.at.phone);
  return [
    ...(found.phone !== phone ? [`it opened as a ${found.phone ? 'phone' : 'laptop'}`] : []),
    ...(found.size.join() !== page.box.join() ? [`it is ${found.size.join(' by ')}, not ${page.box.join(' by ')}`] : []),
    ...(found.rows !== 1 ? [`${found.rows} rows under the field`] : []),
    ...(found.past.length ? [`past its edge: ${found.past.join(', ')}`] : []),
    ...(phone && found.small.length ? [`under 44: ${found.small.map(({ name, w, h }) => `${name} (${w} by ${h})`).join(', ')}`] : []),
    ...(phone && found.near.length ? [`less than 8 between ${found.near.join('; ')}`] : []),
  ];
}

const { base, stop } = await startVite();
let wrong = 0;
try {
  for (const page of PAGES) {
    const { width, height, phone } = page.at;
    // A browser for each: with one process it does not survive a second context.
    const browser = await launch();
    try {
      const context = await browser.newContext({ viewport: { width, height }, isMobile: Boolean(phone), hasTouch: Boolean(phone) });
      const tab = await context.newPage();
      await tab.goto(`${base}/mobile-audit.html#/s/sp-atelier/${page.path}`, { waitUntil: 'domcontentloaded' });
      const field = tab.locator('.tch-composer textarea').filter({ visible: true }).first();
      await field.waitFor({ timeout: 90_000 });
      const later = tab.getByRole('button', { name: 'Later', exact: true }).first();
      if (await later.isVisible().catch(() => false)) await later.click();
      for (const [role, name] of page.press ?? []) await tab.getByRole(role, { name }).first().click();
      await tab.evaluate(() => document.fonts.ready);
      await tab.waitForTimeout(700);
      const empty = await tab.evaluate(measure);
      if (SHOTS) await tab.screenshot({ path: `${SHOTS}/${width}-${page.name.replaceAll(' ', '-')}.png` });
      await field.fill(LINE);
      await tab.waitForTimeout(300);
      const filled = await tab.evaluate(measure);
      for (const [state, found] of [['empty', empty], ['with a line', filled]]) {
        const off = faults(found, page);
        wrong += off.length;
        console.log(`${off.length ? 'OFF' : 'ok '}  ${width} by ${height}, ${page.name}, ${state}: ${off.length ? off.join('; ') : found.size.join(' by ')}`);
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  stop();
}
console.log(wrong ? `\n${wrong} things are off.` : '\nThe box is as it should be.');
process.exit(wrong ? 1 : 0);
