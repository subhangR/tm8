// THE TEAMMATE MAP — real-browser pictures and the layout claims jsdom cannot
// make: nothing scrolls sideways but the map itself, and on a phone the open
// teammate stays in view above its settings (NOT a spec; outside the test glob).
//
//   npx vite --port 4671          # in this package
//   OUT=/tmp/map node e2e/capture-entity-map.mjs
//   BEFORE=1 … on a tree without the map, for the list alone
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const OUT = process.env.OUT ?? '/tmp/entity-map-shots';
const ORIGIN = process.env.ORIGIN ?? 'http://127.0.0.1:4671';
const BEFORE = process.env.BEFORE === '1';
const LIST = `${ORIGIN}/e2e/entity-map-harness.html#/s/sp-atelier/k/teammates`;
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch(
  process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM, args: ['--no-sandbox'] } : {},
);
const failures = [];
const check = (what, ok) => {
  console.log(ok ? 'ok  ' : 'FAIL', what);
  if (!ok) failures.push(what);
};

const SHELLS = {
  desktop: { viewport: { width: 1360, height: 820 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
};

async function capture(shell, theme) {
  const context = await browser.newContext({ ...SHELLS[shell], colorScheme: theme });
  const page = await context.newPage();
  page.on('pageerror', (error) => failures.push(`${shell} ${theme}: ${error}`));
  const shot = (name) => page.screenshot({ path: `${OUT}/${name}-${shell}-${theme}.png` });
  const node = (name) => page.locator('.em-node', { hasText: name });

  await page.goto(LIST);
  await page.getByText('Coordinator').first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(500);
  await shot(BEFORE ? 'before' : 'list');
  if (BEFORE) return context.close();

  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await node('Web builder').waitFor();
  await page.waitForTimeout(400);
  await shot('map');
  check(`${shell} ${theme}: the page itself does not scroll sideways`,
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

  await node('Web builder').click();
  await page.getByText('From Crafter').waitFor();
  await page.waitForTimeout(600);
  await shot('knows');
  check(`${shell} ${theme}: the open teammate is not covered by its settings`,
    await node('Web builder').evaluate((el) => {
      const box = el.getBoundingClientRect();
      const sheet = document.querySelector('.msheet__panel')?.getBoundingClientRect();
      return box.top >= 0 && box.left >= 0 && box.right <= window.innerWidth && (!sheet || box.bottom <= sheet.top);
    }));

  await page.getByRole('tab', { name: 'Links' }).click();
  await page.waitForTimeout(200);
  await shot('links');
  return context.close();
}

await Promise.all(
  Object.keys(SHELLS).flatMap((shell) => ['light', 'dark'].map((theme) => capture(shell, theme))),
);
await browser.close();
if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
