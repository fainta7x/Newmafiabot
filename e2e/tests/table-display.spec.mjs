import {expect,test} from '@playwright/test';

test('synthetic club judge pairs an independent black screen and shows the actual chosen card', async({page,context},info)=>{
  test.setTimeout(60_000);
  await page.setViewportSize({width:1366,height:768});
  await page.addInitScript(()=>sessionStorage.setItem('role_deal_card_seconds','0'));
  await page.goto('/e2e/live-game.html');
  await page.getByTitle('Экран стола · тест').click();
  const controls=page.getByTestId('table-display-controls');
  const camera=controls.getByLabel('Камера стола');
  await camera.fill('javascript:alert(1)');await expect(controls.getByRole('button',{name:'Открыть видео стола'})).toBeDisabled();
  await camera.fill('https://example.com/live');await expect(controls.getByRole('link',{name:'Открыть видео стола'})).toHaveAttribute('href','https://example.com/live');
  await controls.getByRole('button',{name:'Подключить экран'}).click();
  const link=await controls.getByLabel('Приватная ссылка экрана стола').inputValue();
  expect(link).toContain('/e2e/table-display.html#demo.');
  const display=await context.newPage();await display.setViewportSize({width:844,height:390});
  await display.addInitScript(()=>{window.__spoken=[];window.speechSynthesis.speak=u=>window.__spoken.push(u.text);window.speechSynthesis.cancel=()=>{};});
  await display.goto(link);
  await expect(controls.getByText('Экран на связи')).toBeVisible();
  await expect(display.getByTestId('table-display-surface')).toHaveText('');
  await expect(display.getByText('Камера стола')).toHaveCount(0);
  await display.getByRole('button',{name:'Включить голос и звук'}).click();
  await controls.getByRole('button',{name:'Стоп игра'}).click();
  await expect.poll(()=>display.evaluate(()=>window.__spoken)).toContain('Стоп игра');
  await expect(display.getByTestId('table-display-surface')).toHaveText('');
  await page.getByRole('button',{name:'Закрыть настройки OBS'}).click();
  await page.getByRole('button',{name:'Подтвердить состав'}).click();
  await page.getByRole('button',{name:'Раздать виртуальные карты'}).click();
  await page.getByRole('button',{name:'Начать раздачу',exact:true}).click();
  await page.getByTestId('virtual-deal-go').click();
  await expect(display.getByTestId('table-display-deal-prompt')).toContainText('Игрок №1');
  await expect(display.getByLabel('Закрытая карта №10')).toBeVisible();
  await expect.poll(()=>display.evaluate(()=>window.__spoken)).toContain('Игрок номер 1, проснитесь, выберите карту.');
  await page.getByRole('button',{name:'Карта №1',exact:true}).click();
  const judgeCard=page.locator('.deal-face [data-role-card-face]');await expect(judgeCard).toBeVisible();
  const screenCard=display.getByTestId('table-display-card');await expect(screenCard).toBeVisible();
  expect(await screenCard.locator('[data-role-card-face]').getAttribute('data-role-card-face')).toEqual(await judgeCard.getAttribute('data-role-card-face'));
  await page.screenshot({path:info.outputPath('judge-table-display.png')});await display.screenshot({path:info.outputPath('private-card-screen.png')});
  const roleText=await screenCard.innerText();expect((await display.evaluate(()=>window.__spoken)).join(' ')).not.toContain(roleText);
  await page.getByTestId('virtual-deal-next-player').click();
  await expect(screenCard).toHaveCount(0);
  await display.reload();await expect(display.getByTestId('table-display-card')).toHaveCount(0);
  await display.close();
});

test('a real night check selection sends the canonical Don answer, undo never repeats it', async({page,context},info)=>{
  await page.setViewportSize({width:1366,height:768});
  await page.goto('/e2e/live-game.html?mode=remote-night');
  await page.getByRole('button',{name:'Восстановить',exact:true}).click();
  await page.getByRole('button',{name:'Экран стола · тест'}).click();
  const controls=page.getByTestId('table-display-controls');await controls.getByRole('button',{name:'Подключить экран'}).click();
  const display=await context.newPage();await display.setViewportSize({width:1024,height:600});await display.goto(await controls.getByLabel('Приватная ссылка экрана стола').inputValue());
  await expect(controls.getByText('Экран на связи')).toBeVisible();await page.getByRole('button',{name:'Закрыть панель'}).click();
  const seat=page.locator('.evening-live-engine-shell .live-seat-card[data-seat="4"]');await seat.click();
  const check=display.getByTestId('table-display-check');await expect(check).toContainText('№4');await expect(check).toContainText('Шериф');
  await display.screenshot({path:info.outputPath('private-check-1024.png')});
  await page.locator('.evening-live-engine-shell .live-seat-card[data-seat="7"]').click();
  await expect(check).toContainText('№7');await expect(check).toContainText('Не шериф');
  await page.getByTestId('live-game-step-back').click();await expect(check).toHaveCount(0);
  await display.close();
});

// Read-only synthetic frame fixtures exercise the actual table page without
// pairing or modifying a real game. All ten closed cards, a long check label,
// the timer and the sound button must fit a phone including landscape.
for (const viewport of [{width:360,height:800},{width:390,height:844},{width:430,height:932},{width:844,height:390}]) {
  test(`table display fits ${viewport.width}x${viewport.height}`, async({browser,baseURL},info)=>{
    const context=await browser.newContext({baseURL,viewport,isMobile:true,hasTouch:true,deviceScaleFactor:1});
    const page=await context.newPage();
    let frame={seq:1,remainingMs:0,signal:{kind:'blank'}};
    await page.route('**/pilot-api/display',route=>route.fulfill({json:frame}));
    await page.route('**/pilot-api/display/ack',route=>route.fulfill({json:{ok:true}}));
    const within=async locator=>{
      await expect(locator).toBeVisible();const rect=await locator.boundingBox();expect(rect.x).toBeGreaterThanOrEqual(-1);expect(rect.y).toBeGreaterThanOrEqual(-1);expect(rect.x+rect.width).toBeLessThanOrEqual(viewport.width+1);expect(rect.y+rect.height).toBeLessThanOrEqual(viewport.height+1);
    };
    try {
      await page.goto(`/e2e/table-display.html#pilot.${'a'.repeat(43)}`);
      const audio=page.getByRole('button',{name:'Включить голос и звук'});await within(audio);expect((await audio.boundingBox()).height).toBeGreaterThanOrEqual(44);
      // Do not speak or play real audio in the regression test.
      frame={seq:2,remainingMs:10000,signal:{kind:'cue',cue:'deal',seat:1,count:10}};
      await within(page.getByTestId('table-display-deal-prompt'));
      for(let n=1;n<=10;n++)await within(page.getByLabel(`Закрытая карта №${n}`,{exact:true}));
      await page.screenshot({path:info.outputPath(`table-deal-${viewport.width}.png`)});
      frame={seq:3,remainingMs:10000,signal:{kind:'card',role:'citizen',seconds:10}};
      await within(page.getByTestId('table-display-card'));
      await within(page.locator('[data-role-card-face="citizen"]'));
      frame={seq:4,remainingMs:15000,signal:{kind:'check',checker:'don',seat:7,positive:false,seconds:15}};
      await expect(page.getByTestId('table-display-check')).toContainText('Не шериф');await within(page.getByText('Не шериф',{exact:true}));
      frame={seq:5,remainingMs:15000,signal:{kind:'timer',seat:1,seconds:60}};
      await within(page.getByTestId('table-display-timer'));
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width+1);
      await page.screenshot({path:info.outputPath(`table-timer-${viewport.width}.png`)});
    } finally {await context.close();}
  });
}
