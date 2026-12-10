// Smoke tests on the built site: every entry page loads cleanly under the real security headers,
// the demo draft works with real clicks and keys, and the layout holds on a phone.
import {test, expect, cspViolations} from './fixtures.mjs';

const PAGES = ['/', '/?demo', '/?onboarding-demo', '/?practice', '/?cup', '/privacy.html', '/terms.html'];

for (const path of PAGES) {
  test(`loads ${path} with security headers and no errors`, async ({page}) => {
    const response = await page.goto(path);
    expect(response.status()).toBe(200);
    expect(response.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
    await page.waitForLoadState('networkidle');
    expect(await cspViolations(page)).toEqual([]);
    expect(page.problems).toEqual([]);
    // Nothing wider than the screen (no sideways scrolling).
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

test('demo draft: stage, confirm, and two-press keyboard undo', async ({page}) => {
  await page.goto('/?demo');
  const progress = page.locator('#turn-progress');
  await expect(progress).toContainText('0 / 24');
  await page.locator('#hero-groups .hero-tile:not(:disabled)').first().click();
  await page.locator('#suggestions button.primary').click();
  await expect(progress).toContainText('1 / 24');

  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('#notice')).toContainText('again to undo');
  await expect(progress).toContainText('1 / 24');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(progress).toContainText('0 / 24');
});

test('hero portraits fill their tiles', async ({page}) => {
  await page.goto('/?demo');
  const tile = page.locator('#hero-groups .hero-tile').first();
  await tile.scrollIntoViewIfNeeded();
  await expect(tile.locator('img')).toHaveJSProperty('complete', true);
  const [tileBox, imgBox] = await Promise.all([tile.boundingBox(), tile.locator('img').boundingBox()]);
  expect(tileBox.height - imgBox.height).toBeLessThanOrEqual(6); // only the tile border
});

test('hero search announces the highlighted hero', async ({page}) => {
  await page.goto('/?demo');
  await page.locator('#hero-search').fill('lion');
  await expect(page.locator('#hero-search-status')).toContainText('Lion');
});
