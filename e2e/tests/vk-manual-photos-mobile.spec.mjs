import { test, expect } from '@playwright/test';
import { auditScreen } from './support/layoutAudit.mjs';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==','base64');
async function boot(page, version, width, height, flags='') {
  await page.setViewportSize({width,height});
  await page.addInitScript(version => {
    window.vkCalls = [];
    if (version) window.Telegram = { WebApp: { platform:'android', initData:'synthetic', isVersionAtLeast:()=>version==='8',
      downloadFile:(params,cb)=>{window.vkCalls.push(['download',params]);cb(false);},
      openLink:url=>window.vkCalls.push(['open',url]) } };
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.vkCalls.push(['copy',text]); if (version==='old') throw Error('denied');}}});
  }, version);
  await page.route('**/api/crm/vk-manual-photos/*/image', route=>route.fulfill({contentType:'image/png',body:png}));
  await page.goto('/e2e/crm-overview.html?home=1&vkPhotos=1'+flags);
  await expect(page.getByTestId('crm-vk-manual-photos')).toBeVisible();
}
for (const [width,height] of [[360,640],[390,844],[1366,768],[1440,900],[1920,1089]]) {
  test(`VK CRM Telegram picker ${width}x${height}`, async ({page},info)=>{
    test.setTimeout(60_000);
    await boot(page,'8',width,height);
    const fresh=page.getByTestId('vk-manual-post-test-new'), old=page.getByTestId('vk-manual-post-test-old');
    const save=fresh.getByRole('button',{name:'Скачать картинку: Тест новый пост'});
    await save.scrollIntoViewIfNeeded(); await save.click({trial:true});
    expect(await page.evaluate(auditScreen)).toEqual([]);
    await save.click();
    await expect(fresh.getByRole('status')).toContainText('Скачивание отменено');
    await expect.poll(()=>page.evaluate(()=>window.vkCalls[0][0])).toBe('download');
    await fresh.getByRole('button',{name:'Открыть в браузере'}).click();
    await fresh.getByRole('button',{name:'Текст',exact:true}).click();
    await expect(fresh.getByRole('button',{name:'Скопировано'})).toBeVisible();
    await old.getByRole('button',{name:'Открыть пост в ВК: Тест старый пост'}).click();
    expect(await page.evaluate(()=>window.vkCalls.map(x=>x[0]))).toEqual(['download','open','copy','open']);
    await old.getByRole('button',{name:'Скачать картинку: Тест старый пост'}).click();
    await expect(old.getByRole('status')).toContainText('Скачивание отменено');
    await page.screenshot({path:info.outputPath('vk-card.png'),animations:'disabled'});
    await fresh.getByRole('button',{name:'Пост выложен: Тест новый пост'}).click();
    await expect(fresh).toHaveCount(0);
    await old.getByRole('button',{name:'Картинка прикреплена: Тест старый пост'}).click();
    await expect(page.getByTestId('crm-vk-manual-photos')).toHaveCount(0);
  });
}
test('old Telegram: external link and full text fallback',async({page})=>{
  await boot(page,'old',390,844);
  const fresh=page.getByTestId('vk-manual-post-test-new');
  await fresh.getByRole('button',{name:'Скачать картинку: Тест новый пост'}).click();
  await expect(fresh.getByRole('status')).toContainText('не поддерживает');
  await fresh.getByRole('button',{name:'Открыть в браузере'}).click();
  await fresh.getByRole('button',{name:'Текст',exact:true}).click();
  await expect(fresh.getByRole('textbox',{name:'Полный текст поста'})).toHaveValue('Тестовый полный текст поста');
  expect(await page.evaluate(()=>window.vkCalls.map(x=>x[0]))).toEqual(['open','copy']);
});
test('desktop Chrome: real download',async({page})=>{
  await boot(page,null,1366,768);
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'Скачать картинку: Тест новый пост'}).click();
  expect((await download).suggestedFilename()).toBe('vk-test-new.png'.replace('test-new','test-new'.slice(0,8)));
});

test('native-link access error is shown; no native download is requested',async({page})=>{
  await boot(page,'8',390,844,'&vkFailLink=1');
  const fresh=page.getByTestId('vk-manual-post-test-new');
  await fresh.getByRole('button',{name:'Скачать картинку: Тест новый пост'}).click();
  await expect(fresh.getByRole('alert')).toHaveText('Тест: нет доступа к картинке');
  expect(await page.evaluate(()=>window.vkCalls)).toEqual([]);
  await expect(fresh.getByRole('button',{name:'Открыть картинку'})).toBeEnabled();
});
test('desktop image request error is shown; no HTML/error document saved',async({page})=>{
  await boot(page,null,390,844,'&vkFailImage=1');
  const fresh=page.getByTestId('vk-manual-post-test-new');
  await fresh.getByRole('button',{name:'Скачать картинку: Тест новый пост'}).click();
  await expect(fresh.getByRole('alert')).toContainText('HTTP 403');
  await expect(fresh.getByRole('button',{name:'Открыть картинку'})).toBeEnabled();
});
