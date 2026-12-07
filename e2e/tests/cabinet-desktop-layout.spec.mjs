import { test, expect } from '@playwright/test';

for (const width of [390, 1024, 1366, 1440]) {
  test(`Cabinet and CRM home hierarchy at ${width}px`, async ({ page }, info) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height: width === 1366 ? 768 : 900 });
    const shot = async name => {
      await page.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await expect(page.getByText('Этот сценарий пока не подготовлен в предпросмотре', { exact: true })).toHaveCount(0);
      await page.mouse.move(0, 0);
      await page.screenshot({ animations: 'disabled', path: info.outputPath(`${name}-${width}.png`), fullPage: true });
    };
    await page.goto('/e2e/organizer-crm.html');
    await expect(page.getByTestId('crm-week-events')).toBeVisible();
    if (width >= 1024) {
      const agenda = await page.locator('.crm-today-agenda').boundingBox();
      const week = await page.locator('.crm-today-week').boundingBox();
      expect(Math.abs(week.y-agenda.y)).toBeLessThan(2);
      // Equal columns (owner, 2026-10-12): the week of evenings must not be a small fragment next to «Дела».
      expect(Math.abs(agenda.width-week.width)).toBeLessThan(week.width*0.15);
    }
    await shot('crm-upcoming');
    await page.goto('/e2e/organizer-crm.html?scenario=active');
    await expect(page.getByTestId('crm-today-evening-card')).toBeVisible();
    await shot('crm-active');
    await page.goto('/e2e/player-cabinet.html');
    await expect(page.getByTestId('player-home-next')).toBeVisible();
    await expect(page.getByTestId('player-home-news')).toBeVisible();
    if (width >= 1024) {
      const body = await page.locator('.player-home-layout').boundingBox();
      expect(body.width).toBeGreaterThan(900);
      const primary = await page.locator('.player-home-primary').boundingBox();
      const secondary = await page.locator('.player-home-secondary').boundingBox();
      expect(Math.abs(primary.y-secondary.y)).toBeLessThan(2);
      expect(primary.x+primary.width).toBeLessThan(secondary.x);
    }
    await shot('player-home');
    await page.getByRole('button', { name: 'Мои игры', exact: true }).scrollIntoViewIfNeeded();
    await shot('player-home-bottom');
    const nav = page.getByRole('navigation', { name: 'Основная навигация' });
    await nav.getByRole('button', { name: 'Вечера', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Календарь', exact: true })).toBeVisible();
    await shot('evenings-list');
    await page.getByRole('button', { name: 'Календарь', exact: true }).click();
    await expect(page.locator('.player-event-calendar')).toBeVisible();
    await shot('evenings-calendar');
    for (const name of ['Прошедшие', 'Мои игры']) {
      await page.getByLabel('Разделы вечеров').getByRole('button', { name, exact: true }).click();
      await shot(`evenings-${name}`);
    }
    await nav.getByRole('button', { name: 'Сообщество', exact: true }).click();
    await page.getByLabel('Разделы сообщества').getByRole('button',{name:'Рейтинг',exact:true}).click();
    await expect(page.getByTestId('rating-self-row')).toBeVisible();
    await shot('community-rating');
    for (const name of ['Лига', 'Турниры']) {
      await page.getByLabel('Разделы рейтинга').getByRole('button', { name, exact: true }).click();
      await shot(`rating-${name}`);
    }
    for (const name of ['Игроки', 'Связи']) {
      await page.getByLabel('Разделы сообщества').getByRole('button', { name, exact: true }).click();
      if (name === 'Игроки') await expect(page.getByTestId('club-directory').getByRole('button')).toHaveCount(10);
      if (name === 'Связи') await expect(page.getByTestId('club-stories')).toBeVisible();
      await shot(`community-${name}`);
      if (name === 'Связи') {
        const stories = page.getByTestId('club-stories');
        await expect(stories.getByText('Чёрные тройки', { exact: true })).toBeVisible();
        await shot('stories-teams');
        await stories.getByText('Шериф и мирный', { exact: true }).evaluate(el => el.scrollIntoView({ block: 'center' }));
        await shot('stories-sheriff');
        for (const [label, view] of [['Соперники', 'opposition'], ['За одним столом', 'circle']]) {
          await page.getByLabel('Что показать').getByRole('button', { name: label, exact: true }).click();
          await page.getByTestId(`club-stories-${view}`).evaluate(el => el.scrollIntoView({ block: 'center' }));
          await shot(`stories-${view}`);
        }
        await stories.getByText('Что здесь считается', { exact: true }).click();
        await stories.locator('details').evaluate(el => el.scrollIntoView({ block: 'center' }));
        await shot('stories-help');
        await page.getByLabel('Что показать').getByRole('button', { name: 'Напарники', exact: true }).click();
        const duos = page.getByTestId('club-duos');
        await duos.evaluate(el => el.scrollIntoView({ block: 'center' }));
        await expect(duos.getByText('Александра с длинным никнеймом', { exact: true })).toBeVisible();
        // The first recorded pairing has one home in «Новые связки», without a duplicate in duos.
        await expect(duos.getByRole('button', { name: 'Открыть профиль Новая пара', exact: true })).toHaveCount(0);
        await expect(stories.getByText('Новые связки', { exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'По числу игр', exact: true }).click();
        await expect(duos.getByText('Ночной игрок', { exact: true })).toBeVisible();
        await shot('connections-most-played');
        const firstPair = stories.getByRole('button', { name: 'Открыть профиль Новая пара', exact: true });
        await expect(firstPair).toHaveCount(1);
        await firstPair.evaluate(button => button.scrollIntoView({ block: 'center' }));
        const firstBox = await firstPair.boundingBox();
        const firstFooter = await nav.boundingBox();
        expect(firstBox.y).toBeGreaterThanOrEqual(56);
        expect(firstBox.y + firstBox.height).toBeLessThanOrEqual(firstFooter.y);
        await shot('connections-first-game');
      }
    }
    await page.getByLabel('Разделы сообщества').getByRole('button',{name:'Игроки',exact:true}).click();
    await page.getByLabel('Разделы игроков').getByRole('button',{name:'Форма',exact:true}).click();await shot('players-form');
    await page.getByLabel('Разделы сообщества').getByRole('button',{name:'История',exact:true}).click();
    for(const name of ['Вечера и игры','Зал славы']){await page.getByLabel('Разделы истории').getByRole('button',{name,exact:true}).click();await shot(`history-${name}`);}
    await page.getByTestId('player-quick-wallet').click();
    await expect(page.getByRole('navigation', { name: 'Разделы кошелька' })).toBeVisible();
    for (const name of ['Оплата', 'Магазин', 'Ставки', 'История']) {
      await page.getByRole('navigation', { name: 'Разделы кошелька' }).getByRole('button', { name: new RegExp(`${name}$`) }).click();
      if (name === 'Оплата') {
        await expect(page.getByText('По игровым вечерам', { exact: true })).toHaveCount(0);
        await expect(page.getByText('оплачено всего', { exact: true })).toBeVisible();
      }
      await shot(`wallet-${name}`);
    }
    await page.getByTestId('player-quick-settings').click();
    await expect(page.getByTestId('player-settings')).toBeVisible();
    await shot('player-settings');
    await page.getByTestId('profile-save').scrollIntoViewIfNeeded();
    await shot('player-settings-save');
    await page.getByText('Моя музыка для вечера', { exact: true }).click();
    await expect(page.getByPlaceholder('Ссылка на трек Яндекс Музыки')).toHaveCount(2);
    await shot('player-settings-music');
    const lastMusicAction = page.getByRole('button', { name: 'Добавить', exact: true }).last();
    await lastMusicAction.scrollIntoViewIfNeeded();
    const musicBox = await lastMusicAction.boundingBox();
    const navBox = await nav.boundingBox();
    expect(musicBox.y + musicBox.height).toBeLessThanOrEqual(navBox.y);
    await shot('player-settings-music-bottom');
  });
}

// The production report: an old live evening with six completed games must
// not push the next date below the fixed navigation.
for (const [width, height] of [[390, 713], [1366, 768], [1920, 889], [1920, 1080]]) {
  test(`stale live evening and cabinet chrome at ${width}x${height}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await page.goto('/e2e/player-cabinet.html?scenario=stale-live');
    const nav = page.getByRole('navigation', { name: 'Основная навигация' });
    await nav.getByRole('button', { name: 'Вечера', exact: true }).click();
    const live = page.getByTestId('player-evening-live-overview');
    const nearest = page.getByTestId('player-nearest-event');
    const protocols = page.getByTestId('player-evening-protocols');
    await expect(live).toContainText('Незакрытый клубный вечер');
    await expect(nearest).toContainText('Пятничный вечер клуба 2LA Noire');
    await expect(page.locator('.player-event-list')).not.toContainText('Незакрытый клубный вечер');
    await expect(protocols).toHaveJSProperty('open', false);
    await expect(protocols.getByRole('button')).toHaveCount(0);
    const top = page.getByTestId('player-top-bar');
    const bell = page.getByTestId('player-notification-trigger');
    await expect(bell).toBeVisible();
    if (width >= 1024) {
      const [header, footer, notification, card] = await Promise.all([top.boundingBox(), nav.boundingBox(), bell.boundingBox(), nearest.boundingBox()]);
      expect(Math.abs(header.x - footer.x)).toBeLessThan(2);
      expect(Math.abs(header.width - footer.width)).toBeLessThan(2);
      expect(Math.abs(header.x + header.width - notification.x - notification.width - 24)).toBeLessThan(2);
      expect(card.y).toBeGreaterThan(header.y + header.height);
      expect(card.y + 48).toBeLessThan(footer.y);
      await nearest.focus();
      const assertFocusClear = async () => {
        await expect(nearest).toBeFocused();
        const focused = await nearest.boundingBox();
        expect(focused.y).toBeGreaterThan(header.y + header.height - 1);
        expect(focused.y + focused.height).toBeLessThanOrEqual(footer.y + 1);
      };
      await assertFocusClear();
      // Real sequential keyboard navigation must meet the same bounds, in
      // both directions, starting with the card at its original scroll offset.
      const documentScroller = await nearest.evaluate(el => {
        for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
          if (/(auto|scroll)/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) return false;
        }
        return document.scrollingElement === document.documentElement || document.scrollingElement === document.body;
      });
      expect(documentScroller).toBe(true);
      await page.getByRole('button', { name: /Формат:/ }).focus();
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.keyboard.press('Tab');
      await assertFocusClear();
      await page.keyboard.press('Tab');
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.keyboard.press('Shift+Tab');
      await assertFocusClear();
    } else {
      expect((await nav.boundingBox()).width).toBe(width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: info.outputPath(`evenings-after-${width}x${height}.png`), animations: 'disabled' });
    await protocols.locator('summary').focus();
    await page.keyboard.press('Enter');
    await expect(protocols).toHaveJSProperty('open', true);
    await expect(protocols.getByRole('button')).toHaveCount(6);
    await page.screenshot({ path: info.outputPath(`protocols-after-${width}x${height}.png`), fullPage: true, animations: 'disabled' });
    await page.keyboard.press('Enter');
    await expect(protocols).toHaveJSProperty('open', false);
    for (const name of ['Прошедшие', 'Мои игры']) {
      await page.getByLabel('Разделы вечеров').getByRole('button', { name, exact: true }).click();
      await expect(live).toHaveCount(0);
      await expect(nav.getByRole('button', { name: 'Вечера', exact: true })).toHaveAttribute('aria-current', 'page');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: info.outputPath(`evenings-${name}-${width}x${height}.png`), animations: 'disabled' });
    }
    await page.getByLabel('Разделы вечеров').getByRole('button', { name: 'Скоро', exact: true }).click();
    await expect(protocols).toHaveJSProperty('open', false);
    await protocols.locator('summary').click();
    await protocols.getByRole('button', { name: /Игра 6/ }).click();
    await expect(page.getByTestId('game-score-sheet')).toContainText('Итоговый бланк · №6');
    await page.screenshot({ path: info.outputPath(`protocol-detail-after-${width}x${height}.png`), animations: 'disabled' });
  });
}

// Screenshot-only run against the exact PR base with the same synthetic fixture.
// It is deliberately excluded from normal test collection.
if (process.env.PLAYER_DESKTOP_BASELINE === '1') {
  for (const [width, height] of [[390, 713], [1366, 768], [1920, 889], [1920, 1080]]) {
    test(`baseline stale live evening at ${width}x${height}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto('/e2e/player-cabinet.html?scenario=stale-live');
      await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Вечера', exact: true }).click();
      const live = page.getByTestId('player-evening-live-overview');
      await expect(live).toContainText('Незакрытый клубный вечер');
      await expect(live.getByRole('button', { name: /Протокол/ })).toHaveCount(6);
      await expect(page.locator('.player-event-list')).toContainText('Ближайшее');
      await page.evaluate(async () => { await document.fonts.ready; window.scrollTo(0, 0); });
      await page.screenshot({ path: info.outputPath(`evenings-before-${width}x${height}.png`), animations: 'disabled' });
    });
  }
}
