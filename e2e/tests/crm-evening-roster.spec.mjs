import { expect, test } from '@playwright/test';
import { auditScreen } from './support/layoutAudit.mjs';

const expectNoHorizontalOverflow = async (page, label) => {
  const metrics = await page.evaluate(() => ({ viewport: window.innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  expect.soft(metrics.document, `${label}: document overflow`).toBeLessThanOrEqual(metrics.viewport + 1);
  expect.soft(metrics.body, `${label}: body overflow`).toBeLessThanOrEqual(metrics.viewport + 1);
};

const attachViewport = async (page, testInfo, name) => {
  const path = testInfo.outputPath(name);
  await page.screenshot({ path, fullPage: false });
  await testInfo.attach(name, { path, contentType: 'image/png' });
};

for (const width of [360, 390]) {
  test.describe(`Organizer evening operations at ${width}px`, () => {
    test.use({ viewport: { width, height: width === 360 ? 640 : 713 }, deviceScaleFactor: 2.4 });

    test('keeps secondary navigation compact, preserves RSVP truth and prevents list overflow', async ({ page }, testInfo) => {
      await page.goto('/e2e/crm-evening-roster.html');
      await page.evaluate(() => document.fonts.ready);
      const roster = page.getByTestId('evening-active-roster');
      const answers = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Участники вечера', exact: true }) }).last();
      const nav = page.getByRole('navigation', { name: 'Рабочие разделы вечера' });
      await expect(nav).toBeVisible();
      await expect(page.getByRole('combobox', { name: 'Организатор вечера' })).not.toBeVisible();
      await expect(nav.getByRole('button', { name: 'Участники', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Участники', exact: true })).toHaveCount(1);
      await expect(nav.getByRole('button', { name: 'Оплата', exact: true })).toBeVisible();
      await expect(nav.getByRole('button', { name: 'Ещё', exact: true })).toBeVisible();
      await expect(nav.getByRole('button', { name: 'Задачи', exact: true })).toHaveCount(0);
      await nav.getByRole('button', { name: 'Ещё', exact: true }).click();
      await expect(page.getByTestId('evening-secondary-panes')).toBeVisible();
      await expect(nav.getByRole('button', { name: 'Задачи', exact: true })).toBeVisible();
      await expect(nav.getByRole('button', { name: 'Столы', exact: true })).toBeVisible();
      await expect(nav.getByRole('button', { name: 'Закрытие', exact: true })).toBeVisible();
      await nav.getByRole('button', { name: 'Участники', exact: true }).click();
      await expect(roster).toBeVisible();
      await expect(answers.getByTestId('evening-answer-row-pristan')).toBeVisible(); // Thinking is still a participant, not an expected arrival.
      // On the initial mobile viewport a participant, not only filters, must be visible.
      await expect(answers.locator('[data-testid^="evening-answer-row-"]').first()).toBeInViewport();
      await expect(answers.getByRole('button', { name: /Другие фильтры/ })).toHaveAttribute('aria-expanded', 'false');
      await expectNoHorizontalOverflow(page, 'roster');
      await attachViewport(page, testInfo, `crm-active-roster-${width}.png`);

      await answers.getByRole('button', { name: '1 Ожидаем', exact: true }).click();
      await expect(answers.getByTestId('evening-answer-row-bogdan')).toBeVisible();
      await expect(answers.getByTestId('evening-answer-row-pristan')).toHaveCount(0);
      await expect(answers.getByTestId('evening-answer-row-vid')).toHaveCount(0);
      await answers.getByRole('textbox', { name: 'Найти игрока', exact: true }).fill('ВИД');
      await expect(answers.getByTestId('evening-answer-row-vid')).toBeVisible();
      await answers.getByRole('textbox', { name: 'Найти игрока', exact: true }).fill('');
      await expect(answers.getByRole('button', { name: '1 Ожидаем', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await answers.getByTestId('evening-answer-row-bogdan').getByRole('button', { name: 'Пришёл', exact: true }).click();
      await expect(answers.getByText('Все ожидаемые игроки сверены.')).toBeVisible();

      await roster.getByRole('button', { name: 'Добавить игрока на вечер' }).click();
      const sheet = page.getByRole('dialog', { name: 'Добавить в состав вечера' });
      await expect(sheet).toContainText('не ставит ответ «Иду»');
      // «Судья регистрирует профиль» (owner, 2026-11-02): the third tab must pass the layout and text audit.
      await sheet.getByTestId('roster-add-mode-new').click();
      await expect(sheet.getByTestId('roster-new-player-form')).toBeVisible();
      expect(await page.evaluate(auditScreen), 'new player tab').toEqual([]);
      await sheet.getByRole('button', { name: 'Игроки', exact: true }).click();
      await sheet.getByRole('button', { name: /Ручной Игрок С Очень Длинным Ником/ }).click();
      await sheet.getByRole('button', { name: 'Добавить в состав · 1', exact: true }).click();
      // The manually added player is arrived, so open the matching filter before inspecting them.
      await expect(sheet).not.toBeVisible();
      await answers.getByRole('button', { name: /^\d+ На месте$/, exact: true }).click();
      const manualRow = answers.getByTestId('evening-answer-row-manual');
      await expect(manualRow).toBeVisible();
      // An explicit arrival leaves the original answer unchanged.
      await expect(manualRow).toContainText('Нет ответа');
      await expect(manualRow).toContainText('На месте');
      const manualBody = await page.evaluate(() => JSON.parse(document.body.dataset.bulkParticipantBody || '{}'));
      expect(manualBody.response_status).toBe('unanswered');
      expect(manualBody.registration_status).toBe('invited');
      await attachViewport(page, testInfo, `crm-manual-rsvp-${width}.png`);
      // A manually checked-in player can now explicitly answer without losing attendance.
      await manualRow.getByRole('button', { name: /^Ответ/ }).click();
      await manualRow.getByRole('button', { name: 'Иду', exact: true }).click();
      await expect(manualRow).toContainText('Ответ: Идёт');
      await expect(manualRow).toContainText('На месте');
      await manualRow.getByRole('button', { name: 'Ушёл', exact: true }).click();
      await expect(manualRow).toHaveCount(0);
      await answers.getByRole('button', { name: /Другие фильтры/ }).click();
      await answers.getByRole('button', { name: '1 Ушли', exact: true }).click();
      await expect(manualRow).toContainText('Ушёл');
      await manualRow.getByRole('button', { name: 'Вернулся', exact: true }).click();
      await answers.getByRole('button', { name: /Другие фильтры/ }).click();

      // A different player is booked in advance, not marked as arrived, even during the evening.
      await roster.getByRole('button', { name: 'Добавить игрока на вечер' }).click();
      await sheet.getByRole('button', { name: 'Записать заранее', exact: true }).click();
      await sheet.getByRole('button', { name: /Иногородний игрок/ }).click();
      await sheet.getByRole('button', { name: 'Добавить в состав · 1', exact: true }).click();
      await expect(sheet).not.toBeVisible();
      await answers.getByRole('button', { name: '1 Ожидаем', exact: true }).click();
      const visitor = answers.getByTestId('evening-answer-row-visitor');
      await expect(visitor).toContainText('Ожидаем');
      await expect(visitor).toContainText('Явка не отмечена');
      await expect(visitor.getByRole('button', { name: 'Пришёл', exact: true })).toBeVisible();
      // Arrival can be corrected in the same list, with RSVP unchanged.
      await visitor.getByRole('button', { name: 'Пришёл', exact: true }).click();
      await answers.getByRole('button', { name: /^\d+ На месте$/, exact: true }).click();
      await visitor.getByRole('button', { name: /^Явка/ }).click();
      await visitor.getByRole('button', { name: 'Снять отметку', exact: true }).click();
      await answers.getByRole('button', { name: '1 Ожидаем', exact: true }).click();
      await expect(visitor).toContainText('Ожидаем');
      await expect(visitor).toContainText('Явка не отмечена');
      await expectNoHorizontalOverflow(page, 'unified participants');
      await attachViewport(page, testInfo, `crm-advance-booking-${width}.png`);
      await nav.getByRole('button', { name: 'Оплата', exact: true }).click();
      const payments = page.getByTestId('evening-payments-panel');
      await expect(payments).toBeVisible();
      await payments.getByRole('button', { name: '3 Не оплатили', exact: true }).click();
      await expect(payments.getByTestId('evening-payment-row-ep-vid')).toHaveCount(0);
      await payments.getByRole('textbox', { name: 'Найти игрока в оплатах' }).fill('Вид');
      await expect(payments.getByTestId('evening-payment-row-ep-vid')).toBeVisible();
      await payments.getByRole('button', { name: 'Очистить поиск' }).click();
      await payments.getByTestId('evening-payment-row-ep-bogdan').getByRole('button', { name: 'Принять оплату', exact: true }).click();
      await expect(payments.getByRole('button', { name: '2 Не оплатили', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(payments.getByTestId('evening-payment-row-ep-bogdan')).toHaveCount(0);
      await expectNoHorizontalOverflow(page, 'payments');
      const heights = await payments.locator('button:visible').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height));
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
      await attachViewport(page, testInfo, `crm-payments-filtered-${width}.png`);
      await payments.getByTestId('evening-payment-row-ep-matroskina').getByRole('button', { name: 'Принять оплату', exact: true }).click();
      // The player added by hand has arrived (#1114), so he owes for the evening too.
      await payments.getByTestId('evening-payment-row-ep-manual').getByRole('button', { name: 'Принять оплату', exact: true }).click();
      await expect(payments.getByText('Все оплаты отмечены.')).toBeVisible();
      await page.getByRole('button', {name:'Игры', exact:true}).click();
      await expect(page.getByRole('button', {name:'Игры', exact:true})).toHaveAttribute('aria-current','page');
      await page.getByRole('button', {name:'Вечер', exact:true}).click();
      await expect(nav.getByRole('button',{name:'Оплата',exact:true})).toHaveAttribute('aria-current','page');
      await expect(payments).toBeVisible();
    });

    test('distinguishes a judge lookup failure from an empty assignment and recovers on retry', async ({page},testInfo) => {
      await page.goto('/e2e/crm-evening-roster.html?staff-error');
      const nav=page.getByRole('navigation',{name:'Рабочие разделы вечера'});
      await nav.getByRole('button',{name:'Ещё',exact:true}).click();
      await nav.getByRole('button',{name:'Столы',exact:true}).click();
      await expect(page.getByText('Не удалось загрузить судью',{exact:true})).toBeVisible();
      await expect(page.getByText('Не назначен',{exact:true})).toHaveCount(0);
      await expectNoHorizontalOverflow(page,'judge lookup failure');
      await attachViewport(page,testInfo,`crm-staff-error-${width}.png`);
      // Synthetic endpoint recovers, only the user's retry should refresh the data.
      await page.evaluate(()=>{ document.body.dataset.staffOnline='yes'; });
      await page.getByRole('button',{name:'Повторить загрузку судьи'}).click();
      await expect(page.getByText('Тестовый судья',{exact:true})).toBeVisible();
      await expect(page.getByRole('button',{name:'Повторить загрузку судьи'})).toHaveCount(0);
      await expectNoHorizontalOverflow(page,'judge lookup recovered');
      await attachViewport(page,testInfo,`crm-staff-recovered-${width}.png`);
    });
  });
}
