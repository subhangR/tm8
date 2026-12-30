/**
 * WHEN IS A MESSAGE IN THE FILE, IN THE SERVER'S ANSWER, AND ON THE PAGE?
 *
 * Watches one test session whose agent writes "STEP n of m" between large tool
 * outputs, in three places at once, and prints a table of times. The session
 * has to be one made for this: the script reads the text of its messages.
 *
 * Usage: node e2e/transcript-live-rec.mjs <ui-origin> <server> <space-id> <session-id> <transcript.jsonl>
 *          [--marks 'STEP \d+ of \d+|ALL DONE'] [--seconds 240] [--shot out.png] [--wheel-up <seconds>]
 */
import { chromium } from '@playwright/test';
import fs from 'node:fs';

const [ui, server, spaceId, sessionId, file, ...rest] = process.argv.slice(2);
const flag = (name, fallback) => { const i = rest.indexOf(`--${name}`); return i < 0 ? fallback : rest[i + 1]; };
const marks = new RegExp(flag('marks', 'STEP \\d+ of \\d+|ALL DONE'));
const until = Date.now() + Number(flag('seconds', 240)) * 1000;
const wheelUp = Number(flag('wheel-up', 0));
const done = flag('done', 'ALL DONE');

const seen = new Map();
const note = (mark, place, there, now) => {
  const row = seen.get(mark) ?? {};
  seen.set(mark, row);
  if (there) { row[place] ??= now; if (row[`${place}Gone`] && !row[`${place}Back`]) row[`${place}Back`] = now; }
  else if (row[place] && !row[`${place}Gone`]) row[`${place}Gone`] = now;
};

let at = 0; let half = '';
function readFile() {
  let size = 0;
  try { size = fs.statSync(file).size; } catch { return; }
  if (size <= at) return;
  const fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(size - at);
  fs.readSync(fd, buf, 0, buf.length, at); fs.closeSync(fd); at = size;
  const lines = (half + buf.toString('utf8')).split('\n'); half = lines.pop();
  for (const line of lines) {
    let rec; try { rec = JSON.parse(line); } catch { continue; }
    // Claude Code's line, or the one of Codex.
    const codex = rec.type === 'response_item' && rec.payload?.type === 'message' && rec.payload.role === 'assistant';
    if (rec.type !== 'assistant' && !codex) continue;
    for (const c of (codex ? rec.payload : rec.message)?.content ?? []) {
      const hit = typeof c.text === 'string' && marks.exec(c.text);
      if (hit) { note(hit[0], 'file', true, Date.now()); seen.get(hit[0]).said = Date.parse(rec.timestamp); }
    }
  }
}

const browser = await chromium.launch({ channel: 'chrome' });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await page.goto(`${ui}/#/s/${spaceId}/e/${sessionId}`);
await page.waitForTimeout(3000);
if (await page.locator('[data-testid="transcript-surface"]').count() === 0) {
  await page.locator('[data-surface="transcript"]').first().click({ timeout: 20000 });
}
await page.waitForSelector('[data-testid="transcript-surface"]', { timeout: 20000 });
await page.waitForTimeout(500);

let finished = false; let doneAt = 0;
let asks = 0; let paused = 0; let looks = 0;
if (wheelUp) setTimeout(() => void page.evaluate(() => {
  const box = document.querySelector('.tr-surface__scroll'); box.scrollTop = 0; box.dispatchEvent(new Event('scroll'));
}), wheelUp * 1000);
const fileTimer = setInterval(readFile, 20);
const serverLoop = (async () => {
  while (Date.now() < until && !finished) {
    try {
      const r = await fetch(`${server}/v2/work-sessions/${sessionId}/transcript`);
      const { data } = await r.json(); asks += 1; const now = Date.now();
      const texts = (data.entries ?? []).filter((e) => e.source === 'assistant').map((e) => marks.exec(e.text)?.[0]).filter(Boolean);
      for (const mark of new Set([...seen.keys(), ...texts])) note(mark, 'server', texts.includes(mark), now);
    } catch { /* the next one */ }
    await new Promise((r) => setTimeout(r, 100));
  }
})();
while (Date.now() < until && !finished) {
  const { texts, pausedNow} = await page.evaluate((src) => {
    const re = new RegExp(src);
    const all = [...document.querySelectorAll('[data-testid="transcript-turn-assistant"]')].map((e) => re.exec(e.textContent)?.[0]).filter(Boolean);
    return { texts: all, pausedNow: !!document.querySelector('[data-testid="transcript-poll-paused"]') };
  }, marks.source);
  const now = Date.now(); looks += 1; if (pausedNow) paused += 1;
  for (const mark of new Set([...seen.keys(), ...texts])) note(mark, 'page', texts.includes(mark), now);
  if (seen.get(done)?.file && !doneAt) doneAt = now;
  if (doneAt && (now - doneAt > 8000)) finished = true;
  await new Promise((r) => setTimeout(r, 40));
}
await serverLoop; clearInterval(fileTimer);
const shot = flag('shot'); if (shot) await page.screenshot({ path: shot });
await browser.close();
const s = (a, b) => (a && b ? ((b - a) / 1000).toFixed(2) : '–');
console.table(Object.fromEntries([...seen].map(([mark, r]) => [mark, {
  'said → file': s(r.said, r.file), 'file → server': s(r.file, r.server), 'file → page': s(r.file, r.page),
  'gone from server after': s(r.server, r.serverGone), 'gone from page after': s(r.page, r.pageGone), 'on the page at the end': Boolean(r.page) && (!r.pageGone || Boolean(r.pageBack)),
}])));
console.log(`page said "paused" in ${paused} of ${looks} looks; ${asks} asks of the server`);
