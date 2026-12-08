import { expect, test } from '@playwright/test';
import { auditScreen } from './support/layoutAudit.mjs';

// Real PlayerDrawingTelephone UI, synthetic candidates only, no production requests.
for (const [width, height] of [[360,640],[390,844],[1366,768],[1440,900],[1920,1089]]) {
  test(`telephone activity picker at ${width}x${height}`, async ({ page }, info) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height });
    await page.goto('/e2e/drawing-telephone.html?mode=create&activityFixture=1');
    const guesser = page.getByTestId('telephone-guesser');
    const first = page.getByTestId('telephone-first');
    const group = (picker, name) => picker.getByTestId('telephone-group-'+name);
    await expect(guesser.locator('.tp-group-title')).toHaveText(['Играют','Играют иногда','Давно не играли','Ещё не играли']);
    await expect(group(guesser,'active').getByRole('button')).toHaveText(['Тест сегодня08.12.2026','Тест семь01.12.2026']);
    await expect(group(guesser,'sometimes').getByRole('button')).toHaveText(['Тест восемь30.11.2026','Тест четырнадцать24.11.2026']);
    await expect(group(guesser,'rarely').getByRole('button')).toHaveText(['Тест пятнадцать23.11.2026','Тест давно17.11.2026']);
    await expect(group(guesser,'never').getByRole('button')).toHaveText(['Тест второй новичок','Тест новичок']);
    await expect(group(guesser,'never').getByTestId('telephone-last-played')).toHaveCount(0);
    await page.evaluate(()=>document.fonts.ready);
    for (const name of ['active','sometimes','rarely','never']) {
      const button=group(guesser,name).getByRole('button').first();
      await button.scrollIntoViewIfNeeded();
      await button.click({trial:true});
      expect(await page.evaluate(auditScreen),name).toEqual([]);
    }
    await page.screenshot({path:info.outputPath('activity-groups.png'),animations:'disabled'});
    await guesser.getByRole('searchbox').fill('Тест новичок');
    await expect(guesser.getByRole('button',{name:'Тест новичок',exact:true})).toBeVisible();
    await expect(guesser.locator('.tp-group-title')).toHaveText(['Ещё не играли']);
    await guesser.getByRole('button',{name:'Тест новичок',exact:true}).click();
    await expect(first.getByRole('button',{name:'Тест новичок',exact:true})).toHaveCount(0);
    await first.getByRole('button',{name:'Тест второй новичок',exact:true}).click();
    await page.getByLabel('Фраза').fill('Синтетическая фраза');
    await expect(page.getByTestId('telephone-start')).toBeEnabled();
    await page.getByTestId('telephone-start').click();
    await expect(page.getByTestId('telephone-first')).toHaveCount(0);
  });
}
