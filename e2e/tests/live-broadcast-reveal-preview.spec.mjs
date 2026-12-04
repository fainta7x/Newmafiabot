import { test, expect } from '@playwright/test';
import { expectKilledSeatTarget } from './support/killedSeatTarget.mjs';

// The OBS screen at full HD: a revealed player is marked and the announced checks sit on his card.
test('broadcast shows reveals and announced checks on the player cards at 1920x1080', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/e2e/live-broadcast-reveal.html');
  await expect(page.locator('.live-broadcast-player')).toHaveCount(10);
  await expect(page.locator('.live-broadcast-reveal-banner')).toHaveCount(2);
  const don = page.locator('.live-broadcast-player', { has: page.locator('.live-broadcast-seat-number', { hasText: /^10$/ }) });
  await expect(don.locator('.live-broadcast-fact.is-reveal')).toContainText('кр');
  await expect(don.locator('.live-broadcast-reveal-banner')).toBeVisible();
  // Two players revealed: the two competing versions of the table are shown side by side.
  await expect(page.locator('.live-broadcast-version')).toHaveCount(2);
  await expect(page.locator('.live-broadcast-versions')).toContainText('Две версии стола');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight + 1)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('broadcast-reveals-1920.png') });
});

for (const viewport of [{ width: 1920, height: 1080 }, { width: 1366, height: 768 }]) {
  test(`OBS killed-seat target is centered and fully visible at ${viewport.width}px`, async ({ page }, info) => {
    await page.setViewportSize(viewport);
    await page.goto('/e2e/live-broadcast-reveal.html');
    const card = page.locator('.live-broadcast-player.exit-killed');
    await expect(card).toHaveCount(1);
    await expectKilledSeatTarget(card);
    await card.screenshot({ path: info.outputPath(`obs-killed-seat-${viewport.width}.png`) });
  });
}
