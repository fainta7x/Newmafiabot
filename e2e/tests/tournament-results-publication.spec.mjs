import { expect, test } from '@playwright/test';
import { auditScreen } from './support/layoutAudit.mjs';
for (const [width,height] of [[360,640],[390,844],[1366,768],[1440,900],[1920,1089]]) {
  test(`tournament results publication at ${width}x${height}`, async ({page}, info) => {
    await page.setViewportSize({width,height});
    await page.goto('/e2e/player-tournament.html?mode=official-results');
    const button=page.getByRole('button',{name:'Опубликовать итоги',exact:true});
    await expect(button).toBeVisible();
    expect(await page.evaluate(auditScreen)).toEqual([]);
    await page.screenshot({path:info.outputPath('results-publication.png')});
    await button.click();
    await expect(page.getByText('Опубликовать итоги турнира в настроенных каналах и уведомить участников?',{exact:true})).toBeVisible();
    expect(await page.evaluate(auditScreen)).toEqual([]);
    await page.screenshot({path:info.outputPath('results-confirmation.png')});
  });
}
