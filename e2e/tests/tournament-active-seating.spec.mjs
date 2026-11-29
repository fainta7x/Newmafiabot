import { expect, test } from '@playwright/test';
import { auditScreen } from './support/layoutAudit.mjs';

for (const [width,height] of [[360,640],[390,844],[1366,768],[1440,900],[1920,1089]]) {
  test(`regenerate remaining tournament seats at ${width}x${height}`, async ({page},info) => {
    await page.setViewportSize({width,height});
    await page.goto('/e2e/player-tournament.html?mode=seating-active');
    const check=async name=>{
      expect(await page.evaluate(auditScreen)).toEqual([]);
      await page.screenshot({path:info.outputPath(`${name}.png`)});
    };
    await expect(page.getByRole('button',{name:'Перегенерировать рассадку'})).toBeVisible();
    await check('active');
    await page.getByRole('button',{name:'Перегенерировать рассадку'}).click();
    await expect(page.getByTestId('tournament-seating-random')).toBeVisible();
    await check('methods');
    await page.getByTestId('tournament-seating-unique').click();
    await expect(page.getByText(/Текущая игра и результаты сохранятся/)).toBeVisible();
    await check('confirm');
    await page.getByTestId('app-confirm-ok').click();
    await expect(page.getByText('Рассадка перегенерирована: уникальная.')).toBeVisible();
    await check('regenerated');
  });
}
