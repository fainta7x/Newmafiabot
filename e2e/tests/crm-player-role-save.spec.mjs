import { expect, test } from '@playwright/test';

const shot = async (page, testInfo, name) => {
  const path = testInfo.outputPath(name);
  await page.screenshot({ path, fullPage: false });
  await testInfo.attach(name, { path, contentType: 'image/png' });
};

const noOverflow = async (page) => {
  const widths = await page.evaluate(() => ({ viewport: innerWidth, doc: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  expect(widths.doc).toBeLessThanOrEqual(widths.viewport + 1);
  expect(widths.body).toBeLessThanOrEqual(widths.viewport + 1);
};

const openKinder = async (page) => {
  await page.goto('/e2e/crm-players.html');
  await page.evaluate(() => document.fonts.ready);
  const search = page.getByPlaceholder('Ник, имя, телефон или Telegram');
  await search.fill('Киндер');
  const row = page.getByTestId('crm-active-player-list').getByRole('button').filter({ hasText: 'Киндер' }).first();
  await expect(row).toBeVisible();
  await row.click();
  await expect(page.getByTestId('crm-player-work-card')).toBeVisible();
};

test.describe('CRM player classification persistence', () => {
  test.use({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 2 });

  test('saves game, club and judge roles, refetches them and keeps the player card open', async ({ page }, testInfo) => {
    await openKinder(page);
    await noOverflow(page);
    await shot(page, testInfo, 'crm-player-card-360x800.png');

    const summary = page.getByTestId('crm-player-access-summary');
    await expect(summary).toContainText('Новичок');
    await page.getByTestId('crm-player-access-edit').click();

    const sheet = page.getByTestId('crm-player-access-sheet');
    await expect(sheet).toBeVisible();
    const selects = sheet.getByRole('combobox');
    await expect(selects).toHaveCount(3);
    await selects.nth(0).selectOption('club');
    await selects.nth(2).selectOption('team');
    const hosting = sheet.getByTestId('crm-player-host-formats');
    await hosting.getByRole('checkbox', { name: /Вечера для новичков/ }).check();
    await hosting.getByRole('checkbox', { name: /Клубные вечера/ }).check();
    await noOverflow(page);
    await shot(page, testInfo, 'crm-player-access-editor-360x800.png');

    await page.getByRole('button', { name: 'Сохранить', exact: true }).click();

    await expect(sheet).not.toBeVisible();
    await expect(page.getByTestId('crm-player-work-card')).toBeVisible();
    await expect(summary).toContainText('Играет в клубе');
    await expect(summary).toContainText('Помогает клубу');
    await expect(summary).toContainText('Ведёт: новички, клубные');
    await expect(page.getByTestId('crm-player-access-success')).toContainText('подтверждены повторным чтением');
    await shot(page, testInfo, 'crm-player-role-save-persisted-360x800.png');

    await page.getByTestId('crm-player-access-edit').click();
    const reopened = page.getByTestId('crm-player-access-sheet');
    const persisted = reopened.getByRole('combobox');
    await expect(persisted.nth(0)).toHaveValue('club');
    await expect(persisted.nth(1)).toHaveValue('regular');
    await expect(persisted.nth(2)).toHaveValue('team');
    const reopenedHosting = reopened.getByTestId('crm-player-host-formats');
    await expect(reopenedHosting.getByRole('checkbox', { name: /Клубные вечера/ })).toBeChecked();
    await expect(reopenedHosting.getByRole('checkbox', { name: /Рейтинг и турниры/ })).not.toBeChecked();
  });

  test('keeps the editor open with selected values after a server error and shows CRM confirmation', async ({ page }, testInfo) => {
    await openKinder(page);
    await page.getByTestId('crm-player-access-edit').click();
    const sheet = page.getByTestId('crm-player-access-sheet');

    await page.getByRole('button', { name: 'Дать доступ к кабинету организатора', exact: true }).click();
    await expect(page.getByText('Дать доступ к кабинету организатора?', { exact: true })).toBeVisible();
    await shot(page, testInfo, 'crm-player-crm-authorization-confirmation-360x800.png');
    await page.getByRole('button', { name: 'Отмена', exact: true }).click();

    await page.evaluate(() => { document.body.dataset.failNextPlayerPatch = '1'; });
    const gameLevel = sheet.getByRole('combobox').nth(0);
    await gameLevel.selectOption('tournament');
    await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await expect(page.getByTestId('crm-player-access-error')).toContainText('Тестовая ошибка валидации');
    await expect(sheet).toBeVisible();
    await expect(gameLevel).toHaveValue('tournament');
    await shot(page, testInfo, 'crm-player-validation-error-360x800.png');

    await page.setViewportSize({ width: 360, height: 520 });
    await expect(page.getByRole('button', { name: 'Сохранить', exact: true })).toBeVisible();
    await noOverflow(page);
    await shot(page, testInfo, 'crm-player-telegram-keyboard-constrained-360.png');
  });

  test('«Данные и фото» opens over the player card and keeps the card open (owner report 2026-09-30)', async ({ page }) => {
    await openKinder(page);
    await page.getByRole('button', { name: 'Данные и фото' }).click();
    await expect(page.getByRole('button', { name: 'Редактировать данные' })).toBeVisible();
    await page.getByRole('button', { name: 'Редактировать данные' }).click();
    await expect(page.getByRole('heading', { name: 'Редактировать игрока' }).or(page.getByText('Редактировать игрока'))).toBeVisible();
    await expect(page.getByTestId('crm-player-work-card')).toBeAttached();
  });

  test('handles long player text without horizontal overflow at supported mobile widths', async ({ page }, testInfo) => {
    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/e2e/crm-players.html');
      await page.evaluate(() => document.fonts.ready);
      const search = page.getByPlaceholder('Ник, имя, телефон или Telegram');
      await search.fill('Очень длинный');
      const row = page.getByTestId('crm-active-player-list').getByRole('button').filter({ hasText: 'Очень длинный никнейм' }).first();
      await expect(row).toBeVisible();
      await row.click();
      await expect(page.getByTestId('crm-player-work-card')).toBeVisible();
      await noOverflow(page);
      await page.getByTestId('crm-player-access-edit').click();
      await expect(page.getByTestId('crm-player-access-sheet')).toBeVisible();
      await noOverflow(page);
      if (width === 360) await shot(page, testInfo, 'crm-player-long-nickname-360x800.png');
    }
  });
});

// Regression: the real player sheet used to cover the global confirmation host.
for (const viewport of [{ width: 360, height: 640 }, { width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test(`tariff confirmation stays above the player sheet at ${viewport.width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await openKinder(page);
    const card = page.getByTestId('crm-player-work-card');
    await card.getByText('Финансы и служебные настройки', { exact: true }).click();
    const input = card.getByPlaceholder('Обычный тариф');
    const save = card.getByRole('button', { name: 'Сохранить тариф' });
    await input.fill('250');
    await save.click();
    const confirm = page.getByTestId('app-confirm');
    const yes = confirm.getByTestId('app-confirm-ok');
    await expect(confirm).toBeVisible();
    await shot(page, testInfo, `tariff-confirm-${viewport.width}.png`);
    await expect.poll(() => yes.evaluate(el => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
    await confirm.getByRole('button', { name: 'Отмена' }).click();
    await expect(confirm).toHaveCount(0);
    await expect(card).toBeVisible();
    await expect(input).toHaveValue('250');
    expect(await page.locator('body').getAttribute('data-flat-fee-writes')).toBeNull();
    await save.click();
    await yes.click();
    await expect(confirm).toHaveCount(0);
    await expect(card).toBeVisible();
    await expect(card.getByText('Тариф сохранён. Закрытые вечера не изменены.')).toBeVisible();
    await expect(page.locator('body')).toHaveAttribute('data-saved-flat-fee', '250');
    await expect(page.locator('body')).toHaveAttribute('data-flat-fee-writes', '1');
  });
}
