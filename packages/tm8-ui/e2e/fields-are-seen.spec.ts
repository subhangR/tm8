/**
 * EVERY FIELD IS SEEN, in the light and in the dark: at its edge, or just inside it, the picture differs from the ground
 * around it. It is measured in the picture, because a field in the colour of its page has a name, a size and no text to
 * check, and so every other check passes it. That is how the sign-in page once had no fields in the dark.
 *
 * The sample space is enough for it. `src/styles/dark-as-light.test.ts` holds the rule behind it in the stylesheets.
 */
import { expect, test, type Page } from '@playwright/test';

const PAGES: readonly { name: string; address?: string; press?: readonly string[] }[] = [
  { name: 'the sign-in page' },
  { name: 'the settings', address: 'settings/profile' },
  { name: 'a window', address: 'home', press: ['.shell-switcher__trigger', 'text=Add a server'] },
  { name: 'a task', address: 'home?tab=task-blocked' },
  { name: 'a channel', address: 'home', press: ['[data-testid="new-button"]', '[data-testid="new-channel"]'] },
];

/** The faintest two greys that lie on each other on purpose are 1.11 apart. */
const SEEN = 1.08;

const FIELDS = 'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="range"]), textarea, select, [role="textbox"]';

function signIn() {
  const pass = { token: 'sample', account: { handle: 'ada', displayName: 'Ada', id: 'ada' } };
  localStorage.setItem('tm8ui.auth.passes.v1', JSON.stringify({ [location.origin]: pass }));
  localStorage.setItem('tm8ui.auth.known.v1', JSON.stringify({ [location.origin]: [{ handle: 'ada', displayName: 'Ada' }] }));
}

/** Of each field on the screen, how far its edge or its fill, or that of a frame close around it, is from the ground. */
async function measure(page: Page): Promise<{ name: string; apart: number }[]> {
  const picture = (await page.screenshot()).toString('base64');
  return page.evaluate(async ([png, selector]) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    const paint = canvas.getContext('2d', { willReadFrequently: true })!;
    paint.drawImage(image, 0, 0);
    const scale = image.width / innerWidth;
    const light = (x: number, y: number) => {
      const [r, g, b] = [...paint.getImageData(Math.floor(x * scale), Math.floor(y * scale), 1, 1).data].slice(0, 3)
        .map((value) => value / 255).map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const apart = (one: number, other: number) => (Math.max(one, other) + 0.05) / (Math.min(one, other) + 0.05);
    const whole = ({ left, top, right, bottom, width, height }: DOMRect) =>
      width > 20 && height > 10 && left >= 6 && top >= 6 && right < innerWidth - 6 && bottom < innerHeight - 6;
    return [...document.querySelectorAll<HTMLElement>(selector!)].filter((field) => whole(field.getBoundingClientRect())).map((field) => {
      const boxes: DOMRect[] = [];
      for (let at: HTMLElement | null = field; at && boxes.length < 5; at = at.parentElement) boxes.push(at.getBoundingClientRect());
      const best = boxes.filter((box) => whole(box) && box.height < 260).flatMap(({ left, top, width, height }) => {
        const middle = top + height / 2;
        const ground = light(left - 4, middle);
        const under = light(left + width / 2, top + height + 4);
        return [0.5, 1.5, 5].map((in_) => apart(ground, light(left + in_, middle))).concat([0.5, 1.5].map((up) => apart(under, light(left + width / 2, top + height - up))));
      });
      return { name: field.getAttribute('aria-label') ?? field.getAttribute('name') ?? field.className, apart: Math.max(1, ...best) };
    });
  }, [picture, FIELDS] as const);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`in the ${colorScheme}`, () => {
    test.use({ colorScheme, viewport: { width: 1440, height: 900 } });
    for (const { name, address, press = [] } of PAGES) {
      test(name, async ({ page }) => {
        await page.addInitScript(() => localStorage.setItem('tm8-ui:real-seam', '0'));
        if (address) await page.addInitScript(signIn);
        await page.goto(`/#/s/sp-atelier/${address ?? 'home'}`);
        for (const door of press) await page.locator(door).first().click();
        await expect(page.locator(FIELDS).first()).toBeVisible({ timeout: 30_000 });
        /* What slides or fades in has arrived. */
        await page.waitForTimeout(1_000);
        const fields = await measure(page);
        expect(fields.length).toBeGreaterThan(0);
        expect(fields.filter(({ apart }) => apart < SEEN)).toEqual([]);
      });
    }
  });
}
