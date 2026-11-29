import { expect, test } from '@playwright/test';
import { auditScreen } from './support/layoutAudit.mjs';

for (const [width, height] of [[360, 640], [390, 844], [1366, 768], [1440, 900], [1920, 1089]]) {
  test(`initial tournament seating at ${width}x${height}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await page.goto('/e2e/player-tournament.html?mode=seating-empty');
    const check = async (name) => {
      await page.screenshot({ path: info.outputPath(`${name}.png`) });
      expect(await page.evaluate(auditScreen)).toEqual([]);
    };
    await expect(page.getByRole('button', { name: 'Сформировать рассадку' })).toBeVisible();
    await check('initial');
    await page.getByRole('button', { name: 'Сформировать рассадку' }).click();
    await expect(page.getByTestId('tournament-seating-unique')).toBeVisible();
    await expect(page.getByTestId('tournament-seating-random')).toBeVisible();
    await check('methods');
  });
}
