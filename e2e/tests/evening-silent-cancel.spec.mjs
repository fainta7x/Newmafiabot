import { expect, test } from '@playwright/test';
import { auditScreen } from './support/layoutAudit.mjs';
for (const [width,height] of [[360,640],[390,844],[1366,768],[1440,900],[1920,1089]]) {
  test(`silent evening cancellation at ${width}x${height}`, async ({page},info) => {
    await page.setViewportSize({width,height});
    await page.goto('/e2e/evening-cancel.html');
    await expect(page.getByRole('textbox')).toHaveValue('Вечер для новичков 4 декабря отменён.');
    expect(await page.evaluate(auditScreen)).toEqual([]);
    await page.screenshot({path:info.outputPath('cancel-normal.png')});
    await page.getByRole('checkbox',{name:'Отменить без сообщений'}).check();
    await expect(page.getByRole('textbox')).toHaveCount(0);
    expect(await page.evaluate(auditScreen)).toEqual([]);
    await page.screenshot({path:info.outputPath('cancel-silent.png')});
    await page.getByRole('button',{name:'Отменить без сообщений',exact:true}).click();
    await expect(page.getByText('Вечер отменён',{exact:true})).toBeVisible();
  });
}
test('CRM background fills the desktop viewport', async ({page},info) => {
  await page.setViewportSize({width:1534,height:881});
  await page.goto('/e2e/organizer-crm.html');
  await expect(page.locator('.crm-premium')).toBeVisible();
  const bounds=await page.locator('.crm-premium').evaluate(el=>({left:el.getBoundingClientRect().left,width:el.getBoundingClientRect().width}));
  expect(bounds).toEqual({left:0,width:1534});
  await page.screenshot({path:info.outputPath('crm-full-width.png')});
});

for (const [width,height] of [[360,640],[390,844],[1366,768],[1440,900],[1920,1089]]) {
  test(`restore evening at ${width}x${height}`, async ({page},info) => {
    await page.setViewportSize({width,height});
    await page.goto('/e2e/evening-cancel.html?restore');
    await expect(page.getByRole('button',{name:'Восстановить вечер',exact:true})).toBeVisible();
    expect(await page.evaluate(auditScreen)).toEqual([]);
    await page.screenshot({path:info.outputPath('restore-before.png'),animations:'disabled'});
    await page.getByRole('button',{name:'Восстановить вечер',exact:true}).click();
    const dialog=page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    // Base UI fades the popup in; visibility alone is not settled visual evidence.
    await expect(dialog).toHaveCSS('opacity','1');
    await expect(page.locator('[data-slot="dialog-backdrop"]')).toHaveCSS('opacity','1');
    expect(await page.evaluate(auditScreen)).toEqual([]);
    await page.screenshot({path:info.outputPath('restore-confirm.png'),animations:'disabled'});
    await page.getByRole('button',{name:'Восстановить',exact:true}).click();
    await expect(page.getByText('Запись открыта',{exact:true})).toBeVisible();
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate(auditScreen)).toEqual([]);
    await page.screenshot({path:info.outputPath('restore-after.png'),animations:'disabled'});
  });
}
