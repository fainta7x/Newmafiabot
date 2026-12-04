import { expect, test } from '@playwright/test';
import { auditScreen } from './support/layoutAudit.mjs';
for (const [width,height] of [[360,640],[390,844],[1366,768],[1440,900],[1920,1089]]) {
  test(`retained CRM route and answers at ${width}x${height}`, async ({page},info) => {
    await page.setViewportSize({width,height});
    await page.goto('/e2e/crm-evening-roster.html?cache=1');
    await page.getByRole('button',{name:'Маршрут',exact:true}).click();
    await expect(page.getByTestId('evening-route')).toBeVisible();
    expect(await page.evaluate(auditScreen)).toEqual([]);
    await page.getByRole('button',{name:'Участники',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Участники вечера'})).toBeVisible();
    await page.getByRole('group',{name:'Фильтр по ответу',exact:true}).getByRole('button',{name:/Все/}).click();
    await expect(page.getByText('Матроскина',{exact:true})).toBeVisible();
    await page.screenshot({path:info.outputPath('answers.png')});
    expect(await page.evaluate(auditScreen)).toEqual([]);
    const counts=async()=>{const all=JSON.parse(await page.locator('body').getAttribute('data-request-counts'));return Object.fromEntries(Object.entries(all).filter(([key])=>/route$|slots$|announcement-overview$/.test(key)));};
    const before=await counts();
    await page.getByRole('button',{name:'Маршрут',exact:true}).click();
    await expect(page.getByTestId('evening-route')).toBeVisible();
    await page.getByRole('button',{name:'Участники',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Участники вечера'})).toBeVisible();
    await expect(page.getByText('Матроскина',{exact:true})).toBeVisible();
    expect(await counts()).toEqual(before);
    await page.screenshot({path:info.outputPath('returned-answers.png')});
  });
}
