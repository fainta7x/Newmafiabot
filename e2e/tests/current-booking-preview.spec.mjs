import { test, expect } from '@playwright/test';
for (const width of [360,390]) test(`booking uses server facts and survives save failure at ${width}px`, async ({ page },info) => {
 await page.setViewportSize({width,height:740});
 await page.goto('/e2e/player-cabinet.html?booking=novice&route=%2Fplayer%2Fevents%2Fpreview-evening&saveFailures=1&slowSave=1');
 await expect(page.getByText('2/2',{exact:true})).toBeVisible();
 await expect(page.getByText(/нужно 2 игры/)).toBeVisible();
 await expect(page.getByText('Ведущий: Очень длинный ник ведущего вечера · Игроки: 8 из 8 · собрано')).toHaveCount(2);
 const first=page.getByRole('button',{name:'Выбрать игру 1'});
 await first.click();
 const save=page.getByRole('button',{name:'Сохранить мой план'});
 await save.click();
 await expect(page.getByRole('alert').filter({hasText:'Не удалось сохранить'})).toBeVisible();
 await save.click();
 await expect(first).toBeDisabled();
 await expect(page.getByRole('button',{name:'Весь вечер'})).toBeDisabled();
 await expect.poll(()=>page.evaluate(()=>typeof window.__releaseSlotSave)).toBe('function');
 await page.evaluate(()=>window.__releaseSlotSave());
 await expect(page.getByText('План сохранён')).toBeVisible();
 await expect(first).toBeEnabled();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:info.outputPath(`booking-novice-${width}.png`)});
 await page.goto('/e2e/player-cabinet.html?booking=rating&route=%2Fplayer%2Fevents%2Fpreview-evening');
 await expect(page.getByText(/500 ₽ за вечер/)).toBeVisible();
 await expect(page.getByText('500 ₽',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Отменить запись',exact:true}).click();
 const cancelDialog=page.getByRole('alertdialog');
 await expect(cancelDialog).toBeVisible();
 await cancelDialog.getByRole('button',{name:'Отменить запись',exact:true}).click();
 await expect(page.getByText('Запись отменена',{exact:true})).toBeVisible();
 await expect(page.getByText('0 ₽',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Весь вечер'}).click();
 await expect(page.getByText('500 ₽',{exact:true})).toBeVisible();
});
test('existing detail and payment failures recover without reloading the app',async({page})=>{
 await page.goto('/e2e/player-cabinet.html?booking=novice&route=%2Fplayer%2Fevents%2Fpreview-evening&slotFailures=1&overviewFailures=1');
 const slots=page.getByRole('alert').filter({hasText:'Не удалось загрузить игры'});
 const detail=page.getByRole('alert').filter({hasText:'Не удалось загрузить вечер'});
 await slots.getByRole('button',{name:'Повторить'}).click();
 await expect(page.getByRole('button',{name:/Игра 1 ·/})).toBeVisible();
 await detail.getByRole('button',{name:'Повторить'}).click();
 await expect(page.getByText('Вечер в деталях')).toBeVisible();
 await page.goto('/e2e/player-cabinet.html?route=%2Fplayer%2Fwallet%2Fpayments&paymentFailures=2');
 const error=page.getByTestId('player-payments-error');
 await expect(error).toBeVisible();
 await expect(page.getByText('Загрузка оплаты…',{exact:true})).toHaveCount(0);
 await error.getByRole('button',{name:'Повторить'}).click();
 await expect(error).toHaveCount(0);
 await expect(page.getByRole('heading',{name:'Долги и предстоящие вечера'})).toBeVisible();
});


// Isolated fixtures only; neither production nor real contact data.
const desktopSizes = [[390,740], [1366,768], [1920,1080]];
const baseline = process.env.PLAYER_BOOKING_SETTINGS_BASELINE === '1';
const suiteName = baseline ? 'baseline booking settings' : 'desktop booking settings';
for (const [width,height] of desktopSizes) {
  test(`${suiteName}: booking at ${width}x${height}`, async ({page},info) => {
    await page.setViewportSize({width,height});
    await page.goto('/e2e/player-cabinet.html?bookingSettingsFixture=1&route=%2Fplayer%2Fevents%2Fpreview-evening');
    const slots = page.getByRole('button',{name:/^Выбрать игру \d+$/});
    await expect(slots).toHaveCount(4);
    await expect(page.getByRole('button',{name:'Изменений нет'})).toBeDisabled();
    // Both current and exact main use the owner's activity tariff rule; the old three-week copy was removed earlier.
    await expect(page.getByTestId('price-depends-on-activity')).toContainText('Постоянный тариф');
    await expect(page.getByTestId('price-depends-on-activity')).toContainText('400 ₽ за вечер');
    await page.evaluate(async () => { await document.fonts.ready; window.scrollTo(0,0); });
    const suffix = baseline ? 'before' : 'after';
    await page.screenshot({path:info.outputPath(`booking-${suffix}-${width}x${height}.png`),animations:'disabled'});
    if (baseline) return;
    const total = page.getByTestId('player-booking-total');
    const nav = page.getByTestId('player-bottom-nav');
    const header = page.getByTestId('player-top-bar');
    if(width>=1024){
      const [a,b,c,n,h] = await Promise.all([page.getByTestId('player-booking-slot-1').boundingBox(),page.getByTestId('player-booking-slot-2').boundingBox(),total.boundingBox(),nav.boundingBox(),header.boundingBox()]);
      expect(a.x+a.width).toBeLessThan(c.x);
      expect(b.x+b.width).toBeLessThan(c.x);
      expect(a.y).toBeGreaterThan(h.y+h.height);
      expect(b.y+b.height).toBeLessThan(n.y);
      expect(c.y+c.height).toBeLessThan(n.y);
    }
    const explanation = page.getByTestId('booking-price-explanation');
    await expect(explanation).toHaveJSProperty('open',false);
    await explanation.locator('summary').focus();
    await page.keyboard.press('Enter');
    await expect(explanation).toHaveJSProperty('open',true);
    await page.keyboard.press('Enter');
    await expect(explanation).toHaveJSProperty('open',false);
    await slots.nth(1).focus();
    await page.keyboard.press('Space');
    const save = page.getByRole('button',{name:'Сохранить мой план'});
    await expect(save).toBeEnabled();
    await save.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('План сохранён')).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.screenshot({path:info.outputPath(`booking-saved-${width}x${height}.png`),animations:'disabled'});
  });
  test(`${suiteName}: settings at ${width}x${height}`, async ({page},info) => {
    await page.setViewportSize({width,height});
    await page.goto('/e2e/player-cabinet.html?bookingSettingsFixture=1&route=%2Fplayer%2Fsettings');
    const settings = page.getByTestId('player-settings');
    const toc = page.getByRole('navigation',{name:'Разделы настроек'});
    await expect(settings.getByTestId('profile-save')).toBeVisible();
    await expect(toc.getByRole('link')).toHaveCount(5);
    await expect(page.locator('#player-identity-nickname')).toHaveValue('Тестовый игрок');
    await expect(page.locator('#player-identity-phone')).toHaveValue('');
    await expect(page.locator('#player-identity-full-name')).toHaveValue('');
    await page.evaluate(async () => { await document.fonts.ready; window.scrollTo(0,0); });
    const suffix = baseline ? 'before' : 'after';
    await page.screenshot({path:info.outputPath(`settings-${suffix}-${width}x${height}.png`),animations:'disabled'});
    if (baseline) return;
    if(width>=1024){
      const [n,d] = await Promise.all([toc.boundingBox(),page.locator('#settings-data').boundingBox()]);
      expect(n.x+n.width).toBeLessThan(d.x);
      expect(d.width).toBeGreaterThan(650);
      expect(Math.abs(n.y-d.y)).toBeLessThan(12);
    }
    for (const [id,label] of [['data','Данные'],['notifications','Уведомления'],['invites','Приглашения'],['privacy','Приватность'],['music','Музыка']]){
      const link=toc.getByRole('link',{name:label,exact:true});
      await link.focus();
      await page.keyboard.press('Enter');
      const target=page.locator('#settings-'+id);
      await expect(target).toBeFocused();
      const [box,h,n] = await Promise.all([target.boundingBox(),page.getByTestId('player-top-bar').boundingBox(),page.getByTestId('player-bottom-nav').boundingBox()]);
      expect(box.y).toBeGreaterThanOrEqual(h.y+h.height-1);
      expect(box.y).toBeLessThan(n.y);
      await expect(link).toHaveAttribute('aria-current','location');
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await page.screenshot({path:info.outputPath(`settings-${id}-${width}x${height}.png`),animations:'disabled'});
    }
    await page.locator('#settings-music summary').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#settings-music')).toHaveJSProperty('open',true);
  });
}


// Verify the actual cabinet route and its save action for each tariff. The
// server-side history/price computation is tested separately with real SQLite.
if (!baseline) for (const [tier,label,game,cap] of [
  ['regular','Постоянный тариф',100,400],
  ['sometimes','Тариф «Хожу иногда»',100,500],
  ['stopped','Тариф «Давно не был»',200,800],
]) for (const [width,height] of [[390,740],[1366,768],[1920,889]]) {
  test(`club tariff ${tier} at ${width}x${height}`,async({page},info)=>{
    await page.setViewportSize({width,height});
    await page.goto('/e2e/player-cabinet.html?bookingSettingsFixture=1&tariffFixture='+tier+'&route=%2Fplayer%2Fevents%2Fpreview-evening');
    const card=page.getByTestId('price-depends-on-activity');
    await expect(card).toContainText(`${label}: ${game} ₽ за игру, не больше ${cap} ₽ за вечер`);
    const slots=page.getByRole('button',{name:/^Выбрать игру \d+$/});
    await expect(slots).toHaveCount(6);
    const explanation=page.getByTestId('booking-price-explanation');
    await explanation.locator('summary').click();
    await expect(explanation).toContainText('0–2 пропуска — не больше 400 ₽');
    await expect(explanation).toContainText('3–7 — не больше 500 ₽');
    await expect(explanation).toContainText('от 8 — 200 ₽ за игру, не больше 800 ₽');
    await expect(explanation).toContainText('Отменённые, не состоявшиеся вечера и другие форматы не считаются');
    await expect(explanation).toContainText('Для игроков из другого города всегда действует постоянный тариф, независимо от числа пропусков.');
    await expect(explanation).toContainText('Продление оплачивают отдельно только участники игр продления.');
    await expect(page.getByTestId('player-booking-total').getByText(2*game+' ₽',{exact:true})).toBeVisible();
    await expect(explanation).not.toContainText('3 недели');
    await expect(explanation).not.toContainText('двух месяцев');
    await explanation.locator('summary').click();
    await page.getByRole('button',{name:'Весь вечер',exact:true}).click();
    const total=page.getByTestId('player-booking-total');
    await expect(total.getByText(cap+' ₽',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Сохранить мой план'}).click();
    await expect(page.getByText('План сохранён')).toBeVisible();
    await expect(total.getByText(cap+' ₽',{exact:true})).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.evaluate(async()=>{await document.fonts.ready;window.scrollTo(0,0);});
    await page.screenshot({path:info.outputPath(`club-tariff-${tier}-${width}x${height}.png`),animations:'disabled'});
  });
}
