/**
 * AN AGENT ON A PHONE HAS ONE HEAD. Its name stands in the header over each of its four views, and the row of views stands
 * right under it, at one height in all of them. jsdom has no boxes, so it is measured here. The sample space is enough.
 */
import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('its name and the row of its views stand still from view to view', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('tm8-ui:real-seam', '0'));
  await page.goto('/?agents=cases#/s/sp-atelier/e/smp-product-phone');
  const views = page.getByRole('tablist', { name: 'Views of this agent' });
  await expect(views).toBeVisible({ timeout: 30_000 });
  const header = await page.locator('.mobile-header').boundingBox();
  const stands: number[] = [];
  for (const name of ['Progress', 'Transcript', 'Terminal', 'Changes']) {
    await views.getByRole('tab', { name }).click();
    await expect(page.locator('.mobile-header__title')).toHaveText('Product page on phones');
    await expect(page.locator('.pn-head')).toBeHidden();
    stands.push(Math.round((await views.boundingBox())!.y));
  }
  expect(new Set(stands).size).toBe(1);
  expect(Math.abs(stands[0]! - Math.round(header!.y + header!.height))).toBeLessThanOrEqual(1);
});
