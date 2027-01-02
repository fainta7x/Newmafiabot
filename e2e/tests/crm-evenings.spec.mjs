import { expect, test } from '@playwright/test';

const expectNoHorizontalOverflow = async (page, label) => {
  const metrics = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  expect.soft(metrics.document, `${label}: document overflow`).toBeLessThanOrEqual(metrics.viewport + 1);
  expect.soft(metrics.body, `${label}: body overflow`).toBeLessThanOrEqual(metrics.viewport + 1);
};

const attachViewport = async (page, testInfo, name) => {
  const path = testInfo.outputPath(name);
  await page.screenshot({ path, fullPage: false });
  await testInfo.attach(name, { path, contentType: 'image/png' });
};

test.describe('Organizer events mobile workflow', () => {
  test.use({ viewport: { width: 390, height: 713 }, deviceScaleFactor: 2.4 });

  test('separates current work, future plans, history and the calendar', async ({ page }, testInfo) => {
    await page.goto('/e2e/crm-evenings.html');
    await page.evaluate(() => document.fonts.ready);

    await expect(page.getByRole('heading', { name: 'События', exact: true })).toBeVisible();
    await expect(page.getByTestId('crm-new-evening')).toBeVisible();
    await expect(page.getByTestId('crm-events-calendar')).toHaveCount(0);

    const typeTabs = page.getByRole('navigation', { name: 'Типы событий' });
    await expect(typeTabs.getByRole('button', { name: 'Вечера', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(typeTabs.getByRole('button', { name: 'Турниры', exact: true })).toBeVisible();
    await expect(typeTabs.getByRole('button', { name: 'Свои события', exact: true })).toBeVisible();

    const timeTabs = page.getByRole('navigation', { name: 'Период событий' });
    await expect(timeTabs.getByRole('button', { name: 'Актуальное', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(timeTabs.getByRole('button', { name: /Будущее/ })).toBeVisible();
    await expect(timeTabs.getByRole('button', { name: 'История', exact: true })).toBeVisible();

    const current = page.getByTestId('crm-events-current');
    await expect(current).toBeVisible();
    await expect(current.getByTestId('crm-evening-active')).toBeVisible();
    await expect(current.getByTestId('crm-evening-active')).toContainText('Идёт сейчас');
    // The rest of the week is one list under the nearest evening.
    await expect(current.getByTestId('crm-week-events')).toContainText('Вечер для новичков');
    await expect(current.getByTestId('crm-events-stale-drafts')).toContainText('Черновики требуют решения');
    // The existing format priority puts the next club evening in «Следом»,
    // even when a novice evening occurs earlier within the week.
    await expect(current.getByTestId('crm-events-next').getByTestId('crm-evening-later')).toBeVisible();
    await expect(page.getByTestId('crm-evening-later')).toHaveCount(1);
    await expect(page.getByTestId('crm-evening-completed')).toHaveCount(0);
    await expectNoHorizontalOverflow(page, 'current events');
    await attachViewport(page, testInfo, 'crm-events-current.png');

    await current.getByTestId('crm-evening-active').getByRole('button', { name: /Открыть вечер/ }).click();
    await expect.poll(() => page.evaluate(() => document.body.dataset.openEvening)).toBe('active');

    await timeTabs.getByRole('button', { name: /Будущее/ }).click();
    const future = page.getByTestId('crm-events-future');
    await expect(future).toBeVisible();
    await expect(future.getByTestId('crm-evening-planned')).toBeVisible();
    await expect(future.getByTestId('crm-evening-later')).toHaveCount(0);
    await expect(page.getByTestId('crm-evening-active')).toHaveCount(0);
    await expect(page.getByTestId('crm-evening-completed')).toHaveCount(0);
    await expect(future.getByRole('button', { name: '+ След. пятница', exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page, 'future events');
    await attachViewport(page, testInfo, 'crm-events-future.png');

    await timeTabs.getByRole('button', { name: 'История', exact: true }).click();
    const history = page.getByTestId('crm-events-history');
    await expect(history).toBeVisible();
    await expect(history.getByTestId('crm-evening-completed')).toContainText('Прошлый клубный вечер');
    await expect(history.getByTestId('crm-evening-completed')).toContainText(/3\s800 ₽/);
    await expect(page.getByTestId('crm-evening-active')).toHaveCount(0);
    await expectNoHorizontalOverflow(page, 'event history');
    await attachViewport(page, testInfo, 'crm-events-history.png');

    const calendarButton = page.getByRole('button', { name: 'Календарь', exact: true });
    expect(await calendarButton.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    await calendarButton.click();
    const calendar = page.getByTestId('crm-events-calendar');
    await expect(calendar).toBeVisible();
    await expect(page.getByTestId('crm-calendar-compact')).toBeVisible();
    await expectNoHorizontalOverflow(page, 'calendar requested');

    const calendarToggle = page.getByRole('button', { name: /Календарь клуба.*Месяц/ });
    await calendarToggle.click();
    const expanded = page.getByTestId('crm-calendar-expanded');
    await expect(expanded).toBeVisible();
    expect(await expanded.getByRole('button', { name: 'Предыдущий месяц' }).evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    expect(await expanded.getByRole('button', { name: 'Следующий месяц' }).evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    await attachViewport(page, testInfo, 'crm-events-calendar.png');
  });

  test('keeps overdue and additional active evenings out of Future without hiding them', async ({ page }, testInfo) => {
    await page.goto('/e2e/crm-evenings.html?scenario=edge');
    await page.evaluate(() => document.fonts.ready);

    const current = page.getByTestId('crm-events-current');
    await expect(current.getByTestId('crm-evening-active')).toBeVisible();
    await expect(current.getByTestId('crm-week-events')).toContainText('Незакрытый предыдущий вечер');

    const attention = current.getByTestId('crm-events-attention');
    await expect(attention.getByTestId('crm-evening-overdue')).toBeVisible();
    await expect(attention.getByTestId('crm-evening-overdue')).toContainText('Ожидает запуска');
    await expectNoHorizontalOverflow(page, 'current event edge cases');
    await attachViewport(page, testInfo, 'crm-events-current-attention.png');

    const timeTabs = page.getByRole('navigation', { name: 'Период событий' });
    await timeTabs.getByRole('button', { name: /Будущее/ }).click();
    const future = page.getByTestId('crm-events-future');
    await expect(future.getByTestId('crm-evening-planned')).toBeVisible();
    await expect(future.getByTestId('crm-evening-later')).toBeVisible();
    await expect(future.getByTestId('crm-evening-active')).toHaveCount(0);
    await expect(future.getByTestId('crm-evening-active-old')).toHaveCount(0);
    await expect(future.getByTestId('crm-evening-overdue')).toHaveCount(0);
    await expectNoHorizontalOverflow(page, 'future event edge cases');
  });
  test('requires a deliberate date and a second confirmation before creating an evening', async ({ page }) => {
    await page.goto('/e2e/crm-evenings.html');
    await page.getByTestId('crm-new-evening').click();
    const date = page.getByTestId('evening-create-date');
    const time = page.getByTestId('evening-create-time');
    await expect(date).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Проверить дату' })).toBeDisabled();
    await page.getByRole('button', { name: 'Ближайшая пятница' }).click();
    await expect(date).not.toHaveValue('');
    await expect(time).toHaveValue('19:00');
    await page.getByRole('button', { name: 'Проверить дату' }).click();
    await expect(page.getByTestId('evening-create-confirmation')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Да, создать вечер' })).toBeEnabled();
    await time.fill('21:00');
    await expect(page.getByTestId('evening-create-confirmation')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Проверить дату' })).toBeVisible();
    await expect(page.getByTestId('evening-date-summary')).toContainText('21:00');
    await expectNoHorizontalOverflow(page, 'new evening date review');
  });

  test('the next Friday shortcut opens date review instead of creating directly', async ({ page }) => {
    await page.goto('/e2e/crm-evenings.html');
    await page.getByRole('navigation', { name: 'Период событий' }).getByRole('button', { name: /Будущее/ }).click();
    await page.getByRole('button', { name: '+ След. пятница' }).click();
    await expect(page.getByTestId('evening-create-date')).not.toHaveValue('');
    await expect(page.getByRole('button', { name: 'Проверить дату' })).toBeVisible();
    await expect(page.getByTestId('evening-create-confirmation')).toHaveCount(0);
  });

});

for (const width of [360,390]) {
  test.describe('Reschedule at '+width+'px',()=>{
    test.use({viewport:{width,height:width===360?640:713},deviceScaleFactor:2.4});
    test('separates the public-post choice from the schedule save',async({page},testInfo)=>{
      await page.goto('/e2e/crm-evenings.html?scenario=reschedule');
      await page.evaluate(()=>document.fonts.ready);
      await page.getByRole('button',{name:'Перенести начало'}).click();
      const choice=page.getByRole('checkbox',{name:/Опубликовать пост о переносе/});
      await expect(choice).not.toBeChecked();
      await page.getByLabel('Новое время начала').fill('21:00');
      await expectNoHorizontalOverflow(page,'reschedule unchecked');
      await attachViewport(page,testInfo,'reschedule-unchecked-'+width+'.png');
      await page.getByRole('button',{name:'Сохранить',exact:true}).click();
      await expect(page.getByText(/без отдельного публичного поста/)).toBeVisible();
      expect(await page.evaluate(()=>JSON.parse(document.body.dataset.rescheduleBody||'{}'))).toMatchObject({starts_at:'2026-12-04T21:00:00+03:00',publish_reschedule_post:false});
      await expect(page.getByRole('button',{name:'Повторить недоставленные'})).toHaveCount(0);
      await page.getByRole('button',{name:'Перенести начало'}).click();
      await expect(choice).not.toBeChecked();
      await page.getByLabel('Новое время начала').fill('22:00');
      await choice.check();
      await expectNoHorizontalOverflow(page,'reschedule checked');
      await attachViewport(page,testInfo,'reschedule-checked-'+width+'.png');
      await page.getByRole('button',{name:'Сохранить',exact:true}).click();
      await expect.poll(()=>page.evaluate(()=>JSON.parse(document.body.dataset.rescheduleBody||'{}'))).toMatchObject({starts_at:'2026-12-04T22:00:00+03:00',publish_reschedule_post:true});
      await expect(page.getByText(/Начало перенесено/)).toBeVisible();
    });
  });
}

for (const [width,height] of [[360,640],[390,844],[1366,768]]) {
  test(`one date selection post at ${width}x${height}`,async({page},info)=>{
    await page.setViewportSize({width,height});
    await page.goto('/e2e/crm-evenings.html?scenario=date-choice');
    await page.getByRole('button',{name:'Выбрать дату вечера · общий пост'}).click();
    const date=offset=>{ const d=new Date(Date.now()+offset*86400000); d.setHours(20,0,0,0); return d.toLocaleDateString('sv-SE',{timeZone:'Europe/Moscow'}); };
    await page.getByLabel('Первая дата').fill(date(3));
    await page.getByLabel('Вторая дата').fill(date(9));
    await page.getByRole('button',{name:'Подготовить пост'}).click();
    await expect(page.getByText('Тестовый сбор на две даты')).toBeVisible();
    await expect(page.getByText('Могу в оба дня')).toBeVisible();
    expect(await page.evaluate(()=>document.body.dataset.dateChoicePublished)).toBeUndefined();
    await expectNoHorizontalOverflow(page,'date choice draft');
    await attachViewport(page,info,`date-choice-draft-${width}.png`);
    await page.getByRole('button',{name:'Опубликовать в Telegram'}).click();
    await expect(page.getByText('Синтетический игрок · оба дня')).toHaveCount(2);
    await expect(page.getByText('Тестовый сбор на две даты')).toHaveCount(0);
    await page.getByLabel('Выбранный вечер').selectOption('later');
    await expectNoHorizontalOverflow(page,'date choice tally');
    await attachViewport(page,info,`date-choice-tally-${width}.png`);
    await page.getByRole('button',{name:'Подтвердить и записать игроков'}).click();
    await expect(page.getByText(/Добавлено игроков: 1/)).toBeVisible();
    await page.getByRole('button',{name:'Открыть выбранный вечер'}).click();
    await expect.poll(()=>page.evaluate(()=>document.body.dataset.openEvening)).toBe('later');
  });
}
