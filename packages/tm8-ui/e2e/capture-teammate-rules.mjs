// A TEAMMATE'S RULES AND TOOLS — real-browser pictures of the map's settings
// panel, and the layout claims jsdom cannot make (NOT a spec; outside the test
// glob).
//
//   npx vite --port 4671          # in this package
//   OUT=/tmp/rules node e2e/capture-teammate-rules.mjs
//   BEFORE=1 … on a tree without the rules, for the panel as it was
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const OUT = process.env.OUT ?? '/tmp/teammate-rules-shots';
const ORIGIN = process.env.ORIGIN ?? 'http://127.0.0.1:4671';
const BEFORE = process.env.BEFORE === '1';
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
  narrow: { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
};

async function capture(shell, theme) {
  const context = await browser.newContext({ ...SHELLS[shell], colorScheme: theme });
  const page = await context.newPage();
  page.on('pageerror', (error) => failures.push(`${shell} ${theme}: ${error}`));
  const shot = async (name) => {
    await page.waitForTimeout(250);
    if (shell !== 'narrow') await page.screenshot({ path: `${OUT}/${name}-${shell}-${theme}.png` });
    check(`${shell} ${theme} ${name}: nothing in the panel runs past its edge`, await page.evaluate(() => {
      const body = document.querySelector('.em-panel__body');
      return document.documentElement.scrollWidth <= window.innerWidth && body.scrollWidth <= body.clientWidth;
    }));
  };

  await page.goto(`${ORIGIN}/e2e/entity-map-harness.html#/s/sp-atelier/k/teammates`);
  await page.getByText('Coordinator').first().waitFor({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await page.locator('.em-node', { hasText: 'Crafter' }).click();
  await page.getByText('From Worker').first().waitFor();
  await page.waitForTimeout(600);
  await shot(BEFORE ? 'before' : 'waiting');
  if (BEFORE) return context.close();

  await page.getByRole('tab', { name: 'Rules' }).click();
  await shot('rules');
  await page.getByRole('radio', { name: /Only me/ }).check();
  await page.waitForTimeout(250);
  check(`${shell} ${theme}: a picked rule stays picked`, await page.getByRole('radio', { name: /Only me/ }).isChecked());

  await page.getByRole('tab', { name: 'Tools' }).click();
  await shot('tools');
  if (shell !== 'desktop') {
    check(`${shell} ${theme}: a switch can be hit with a thumb`, await page.getByRole('switch').first().evaluate((el) => {
      const box = el.getBoundingClientRect();
      const y = box.top + box.height / 2;
      return [y - 21, y + 21].every((at) => document.elementFromPoint(box.left + box.width / 2, at) === el);
    }));
  }
  await page.getByRole('switch', { name: 'Use the web' }).click();
  await page.waitForTimeout(250);
  check(`${shell} ${theme}: a switch turns on`, await page.getByRole('switch', { name: 'Use the web' }).getAttribute('aria-checked') === 'true');

  await page.getByRole('tab', { name: /^Knows/ }).click();
  await page.getByRole('button', { name: /^Keep: Buttons/ }).click();
  await page.getByRole('button', { name: /^Keep: Buttons/ }).waitFor({ state: 'detached' });
  await page.getByRole('button', { name: /^Drop: / }).click();
  await page.getByTestId('memory-suggested').waitFor({ state: 'detached' });
  check(`${shell} ${theme}: the kept memory is now one it knows`, await page.getByTestId('memory-row').count() === 2);
  return context.close();
}

for (const shell of Object.keys(SHELLS)) {
  await Promise.all(['light', 'dark'].map((theme) => capture(shell, theme)));
}
await browser.close();
if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
