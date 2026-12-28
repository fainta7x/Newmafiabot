import { expect, test } from '@playwright/test';
import { auditScreen } from './support/layoutAudit.mjs';

for (const [width, height] of [[360,640],[390,844],[1366,768],[1440,900],[1920,1089]]) {
  test(`visible tournament public link at ${width}x${height}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await page.goto('/e2e/player-tournament.html?mode=public-link');
    const button=page.getByRole('button',{name:'Скопировать ссылку на таблицу'});
    await expect(button).toHaveCount(1);
    await expect(button).toBeVisible();
    expect(await page.evaluate(auditScreen)).toEqual([]);
    await page.screenshot({path:info.outputPath('visible-link.png')});
    await button.click();
    await expect(page.getByRole('status')).toContainText('/tournaments/results/permanent-tournament-link');
    expect(await page.evaluate(auditScreen)).toEqual([]);
    await page.screenshot({path:info.outputPath('copied-link.png')});
  });
}

for (const [width, height] of [[360,640],[390,844],[1366,768],[1440,900],[1920,1089]]) {
  test(`delete unplayed tournament with confirmation at ${width}x${height}`, async ({page},info) => {
    await page.setViewportSize({width,height});
    await page.goto('/e2e/player-tournament.html?mode=delete');
    const remove=page.getByRole('button',{name:'Удалить турнир',exact:true});
    await expect(remove).toBeVisible();
    expect(await page.evaluate(auditScreen)).toEqual([]);
    await page.screenshot({path:info.outputPath('delete-action.png')});
    await remove.click();
    const confirm=page.getByRole('alertdialog');
    await expect(confirm).toContainText('mistake-demo');
    expect(await page.evaluate(auditScreen)).toEqual([]);
    await page.screenshot({path:info.outputPath('delete-confirm.png')});
    await confirm.getByRole('button',{name:'Отмена'}).click();
    await expect(confirm).toHaveCount(0);
    await expect(remove).toBeVisible();
    await remove.click();
    await confirm.getByRole('button',{name:'Удалить турнир'}).click();
    await expect(page.getByRole('status')).toContainText('Турнир удалён');
  });
}
