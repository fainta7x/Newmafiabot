import { expect, test } from '@playwright/test';
import { auditScreen, auditSeatZones } from './support/layoutAudit.mjs';

// Each viewport starts an isolated browser page and its own game fixture.
// Let Playwright distribute these long independent cases across CI shards
// instead of forcing the entire file (including seven real-time deals) onto one.
test.describe.configure({ mode: 'parallel' });

// Every screen of a live game, phone and desktop (owner, 2026-10-27: «текст на тексте», «ПЕРЕ…»): no text sits on other
// text, no label is cut to «…», nothing leaves its box or the screen, and no button is covered.
// LIVE_TEXT_AUDIT_REPORT=1 prints every finding instead of failing on the first screen.

const ROLE_SEQUENCE = ['Мирный', 'Мафия', 'Мирный', 'Шериф', 'Мирный', 'Мафия', 'Мирный', 'Дон', 'Мирный', 'Мирный'];
// Phones run twice: in the app's font and in a wider one (DejaVu Sans with a little letter spacing), so a label that only
// just fits does not pass — fonts differ between phones, and CI's Chrome renders wider than a local Chromium.
// Actual club Telegram evidence (DESIGN_SYSTEM.md): 390 × 713 CSS px.
// This case exercises the whole game with a reduced host area and live host resize,
// rather than assuming a browser of the same dimensions has the same usable area.
const TELEGRAM = { height: 669, compact: 612, top: 51, bottom: 34 };
const VIEWPORTS = [[360, 640, false], [390, 844, false], [1366, 768, false], [1440, 900, false], [1920, 1089, false], [360, 640, true], [390, 844, true], [390, 713, false, TELEGRAM]];

const tableGrid = (page) => page.locator('.evening-live-engine-shell div[class*="grid-cols-2"][class*="md:grid-cols-5"]').first();
const seatCard = (page, slot) => tableGrid(page).locator(':scope > div').nth(slot - 1);
const clickOptional = async (locator) => { if (await locator.isVisible().catch(() => false)) await locator.click(); };

for (const [width, height, wideFont, telegram] of VIEWPORTS) {
  test(`live game text audit at ${width}x${height}${wideFont ? ' in a wide font' : ''}${telegram ? ' Telegram compact' : ''}`, async ({ page }, info) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height });
    if (telegram) await page.addInitScript(({ height, top, bottom }) => {
      const handlers = new Map();
      const insets = { top, bottom, left: 0, right: 0 };
      window.Telegram = { WebApp: {
        viewportHeight: height, viewportStableHeight: height,
        safeAreaInset: insets, contentSafeAreaInset: insets,
        ready() {}, expand() {}, disableVerticalSwipes() {},
        onEvent(name, fn) { const list = handlers.get(name) || []; list.push(fn); handlers.set(name, list); },
        offEvent() {},
      } };
      window.__resizeLiveTelegram = height => {
        window.Telegram.WebApp.viewportHeight = height;
        for (const fn of handlers.get('viewportChanged') || []) fn();
      };
    }, telegram);
    const report = [];
    let shot = 0;
    let layerBaseline = null;
    const check = async (screen) => {
      await page.waitForTimeout(250);
      if (telegram) {
        // Unlike toBeVisible(), these checks prove the host work surface fits
        // the safe rectangle and that the first text in the center has no
        // unreachable negative overflow. Later actions remain scrollable.
        const geometry = await page.evaluate(() => {
          const frame = document.querySelector('.live-game-viewport-frame');
          const shell = frame?.querySelector('.evening-live-engine-shell');
          const body = shell?.querySelector('.live-judge-hud__body');
          const child = body?.querySelector(':scope > :not(.sr-only)');
          const y = body?.scrollTop;
          if (body) body.scrollTop = 0;
          const result = {
            shellTop: shell?.getBoundingClientRect().top,
            shellBottom: shell?.getBoundingClientRect().bottom,
            viewport: window.Telegram.WebApp.viewportHeight,
            top: window.Telegram.WebApp.contentSafeAreaInset.top,
            bottom: window.Telegram.WebApp.contentSafeAreaInset.bottom,
            bodyTop: body?.getBoundingClientRect().top,
            childTop: child?.getBoundingClientRect().top,
            bodyOverflow: body ? getComputedStyle(body).overflowY : null,
          };
          if (body) body.scrollTop = y;
          return result;
        });
        // Roster selection is outside the actual live modal; audit it normally.
        if (geometry.shellTop != null) {
          expect(geometry.shellTop, screen).toBeGreaterThanOrEqual(geometry.top - 1);
          expect(geometry.shellBottom, screen).toBeLessThanOrEqual(geometry.viewport - geometry.bottom + 1);
        }
        if (geometry.bodyTop != null && geometry.childTop != null) {
          expect(geometry.childTop, screen).toBeGreaterThanOrEqual(geometry.bodyTop - 1);
          expect(geometry.bodyOverflow, screen).toBe('auto');
        }
      }
      const found = await page.evaluate(auditScreen);
      shot += 1;
      await page.screenshot({ path: info.outputPath(`${String(shot).padStart(2, '0')}-${screen}.png`) });
      for (const issue of found) report.push(`${screen}: ${issue}`);
      // The avatars and nicknames are a separate layer over the board: it must stay on its cards (a banner or panel above the
      // board once pushed the board down and left the layer behind).
      const drift = await page.evaluate(() => {
        const layer = document.querySelector('.evening-live-identity-layer');
        if (!layer || getComputedStyle(layer).display === 'none') return null;
        const cards = [...document.querySelectorAll('.live-seat-card')].filter((card) => card.getBoundingClientRect().height > 40);
        if (!cards.length) return null;
        const cardsTop = Math.min(...cards.map((card) => card.getBoundingClientRect().top));
        return Math.round(layer.getBoundingClientRect().top - cardsTop);
      });
      // The layer's resting offset differs by layout (a few px on desktop), so the first reading is the baseline and a later
      // screen is flagged when the layer moves away from it.
      if (drift !== null) {
        if (layerBaseline === null) layerBaseline = drift;
        else if (Math.abs(drift - layerBaseline) > 6) report.push(`${screen}: the avatar layer moved ${drift - layerBaseline}px off the seat cards`);
      }
      // The parts of a seat card never intersect (owner, 2026-11-02).
      for (const issue of await page.evaluate(auditSeatZones)) report.push(`${screen}: ${issue}`);
    };
    const speech = async (slot, nominee) => {
      await page.getByRole('button', { name: new RegExp(`Речь #${slot}(?:\\s| ·|$)`) }).last().click();
      if (nominee) {
        await seatCard(page, nominee).click();
        await page.locator('div[class*="z-[112]"]').getByRole('button', { name: 'Выставить', exact: true }).click();
      }
      await page.getByRole('button', { name: new RegExp(`Завершить речь #${slot}`) }).click();
    };

    try {
      if (wideFont) await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { const style = document.createElement('style'); style.textContent = ':root{--font-sans:"DejaVu Sans",sans-serif}html,body{font-family:"DejaVu Sans",sans-serif}*{letter-spacing:.04em!important}'; document.head.appendChild(style); }));
      await page.goto('/e2e/live-game.html');
      await check('roster');
      await page.getByRole('button', { name: 'Подтвердить состав' }).click();
      await page.getByTestId('zero-round-rule').getByRole('radio', { name: 'Турнирная' }).click();
      await check('setup');
      await page.getByRole('button', { name: 'Раздать физические карты', exact: true }).click();
      await check('deal-music');
      await page.getByTestId('physical-role-deal-start').click();
      await check('role-deal');
      for (const [index, role] of ROLE_SEQUENCE.entries()) {
        await page.getByRole('button', { name: new RegExp(role) }).click();
        if (index === 4) await check('role-deal-half');
      }
      await check('role-deal-done');
      await page.getByRole('button', { name: /Роли зафиксированы/ }).click();
      await check('zero-night');
      if (telegram) {
        await page.evaluate(height => window.__resizeLiveTelegram(height), telegram.compact);
        await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--tg-viewport-height').trim())).toBe(`${telegram.compact}px`);
        // A 390px club phone should show all seats at once at the top of
        // the work surface. Event history may scroll below the table.
        await expect.poll(() => page.locator('.live-game-viewport-frame .evening-live-engine-shell').evaluate(el => el.scrollTop)).toBe(0);
        const fit = await page.evaluate(() => {
          const shell = document.querySelector('.live-game-viewport-frame .evening-live-engine-shell');
          const { top, bottom } = shell.getBoundingClientRect();
          const cards = [...shell.querySelectorAll('.live-seat-card')];
          const bounds = cards.map(card => card.getBoundingClientRect());
          const result = { count: cards.length, top: Math.min(...bounds.map(r => r.top)), bottom: Math.max(...bounds.map(r => r.bottom)), shellTop: top, shellBottom: bottom };
          return result;
        });
        expect(fit.count).toBe(10);
        expect(fit.top).toBeGreaterThanOrEqual(fit.shellTop - 1);
        expect(fit.bottom).toBeLessThanOrEqual(fit.shellBottom + 1);
        await check('zero-night-compact-host');
      }
      await page.getByRole('button', { name: /Включите музыку/ }).click();
      await check('zero-night-music');
      await page.getByRole('button', { name: /Договорка · 75с/ }).click();
      await check('zero-night-agreement');
      await page.getByRole('button', { name: /Вызов шерифа · 10с/i }).click();
      await page.getByRole('button', { name: /Свободная посадка · 40с/ }).click();
      await page.getByRole('button', { name: /Выключите музыку/ }).click();
      await check('zero-night-end');
      await page.getByRole('button', { name: /Открыть нулевой круг/ }).click();
      await check('zero-round');
      await page.getByRole('button', { name: /Речь #1(?:\s| ·|$)/ }).last().click();
      await check('speech-active');
      // Fouls and the auto-mode switch (owner, 2026-10-31: layout broken with fouls and the auto-mode pop-up).
      await clickOptional(page.getByTestId('live-auto-toggle'));
      await check('auto-mode-on');
      // Auto mode would end speeches by itself in a slow run and skip the screens below: switch it off again.
      await clickOptional(page.getByTestId('live-auto-toggle'));
      for (const [slot, count] of [[1, 2], [3, 3]]) {
        for (let i = 0; i < count; i += 1) {
          await seatCard(page, slot).click();
          await page.getByTestId('live-player-add-regular-foul').click();
        }
      }
      await check('fouls-on-table');
      await seatCard(page, 2).click();
      await check('player-action');
      await page.locator('div[class*="z-[112]"]').getByRole('button', { name: 'Выставить', exact: true }).click();
      await check('speech-nominated');
      await page.getByRole('button', { name: /Завершить речь #1/ }).click();
      await speech(2, 3);
      for (let slot = 3; slot <= 10; slot += 1) await speech(slot);
      await check('speeches-done');
      await page.getByRole('button', { name: 'К голосованию', exact: true }).click();
      await check('voting-announcement');
      await page.getByRole('button', { name: 'Начать голосование', exact: true }).click();
      // «Цифрами» opens by itself, and it can be folded to reach the seat cards (owner, 2026-11-02).
      await check('vote-numbers-auto');
      // Real on-screen Back from the automatic numbers overlay: undo one selected hand, not the whole voting.
      await page.getByRole('button', { name: 'Голос #1', exact: true }).click();
      await check('vote-numbers-before-undo');
      await page.getByTestId('live-vote-overlay-back').click();
      await expect(page.getByRole('button', { name: 'Голос #1', exact: true })).toHaveAttribute('aria-pressed', 'false');
      await check('vote-numbers-after-undo');
      await page.getByRole('button', { name: 'Свернуть', exact: true }).click();
      for (const voter of [1, 2, 3, 4, 5, 6]) await seatCard(page, voter).click();
      await check('vote-count');
      // «Между кем попил?» takes the centre cell alone (stress walk, 2026-11-02).
      // «Попил» opens the numbers window with the choice in it (owner, 2026-11-15); «Отмена» leaves the window open.
      await page.getByTestId('live-quick-split').click();
      await expect(page.getByTestId('live-quick-split-picker')).toBeVisible();
      await check('quick-split-picker');
      await page.getByTestId('live-quick-split-cancel').click();
      await expect(page.getByTestId('live-vote-numbers-sheet')).toBeVisible();
      await check('vote-numbers');
      const numbersSheet = page.getByTestId('live-vote-numbers-sheet');
      await numbersSheet.getByRole('button', { name: 'Попил', exact: true }).click();
      await check('vote-numbers-split-picker');
      const splitSeats = page.getByTestId('live-quick-split-picker').locator('button[data-testid^="live-quick-split-seat-"]');
      await splitSeats.nth(0).click();
      await splitSeats.nth(1).click();
      await check('quick-split-first-speech');
      await page.getByTestId('live-game-step-back').click();
      await expect(numbersSheet.getByRole('button', { name: 'Голос #1', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(numbersSheet.getByRole('button', { name: 'Голос #6', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(numbersSheet.getByRole('button', { name: 'Голос #7', exact: true })).toHaveAttribute('aria-pressed', 'false');
      await check('quick-split-back-to-actual-hands');
      await page.getByRole('button', { name: 'Свернуть', exact: true }).click();
      await page.getByRole('button', { name: /Следующий/ }).click();
      await check('vote-count-last');
      await page.getByRole('button', { name: 'Подвести итог', exact: true }).click();
      await check('voting-result');
      // «Сломал попил красным» (owner, 2026-11-01): the tag question and its picker of red seats.
      await check('voting-result-tag-button');
      await page.getByTestId('live-split-break-tag').click();
      await check('split-break-tag-picker');
      await page.getByRole('group', { name: 'Красный, сломавший попил' }).getByRole('button', { name: '#4', exact: true }).click();
      await check('split-break-tagged');
      await page.getByRole('button', { name: 'Подтвердить', exact: true }).click();
      await check('best-move');
      for (const seat of [1, 4, 8]) await page.locator('div[class*="z-[120]"]').getByRole('button', { name: String(seat), exact: true }).click();
      await page.getByRole('button', { name: 'Подтвердить лучший ход', exact: true }).click();
      await check('last-speech');
      await page.getByRole('button', { name: 'Завершить последние речи', exact: true }).click();
      // The will of the player voted out (owner, 2026-11-01): the same red / black / sheriff marks as the death protocol.
      await check('voting-will');
      await page.getByRole('button', { name: 'Сохранить → дальше', exact: true }).click();
      await check('night');
      // The window «Текущее состояние игры» (stress walk, 2026-11-02: «Заголосован в нулевом круге» was cut to «…» on a phone).
      await page.locator('button[aria-label="Текущее состояние игры"]:visible').first().click();
      await check('state-sheet');
      await page.getByTitle('Закрыть', { exact: true }).click();
      await clickOptional(page.getByRole('button', { name: /Включите музыку/ }));
      await page.getByRole('button', { name: 'Отстрел', exact: true }).click();
      // Tall screens get the banner above the board; a short one (≤ 700 px) carries the stage in the central panel itself.
      if (height > 700) await expect(page.getByTestId('live-night-stage')).toBeVisible();
      else await expect(page.getByTestId('live-judge-hud')).toHaveAttribute('data-night-tone', 'shot');
      await check('night-shooting');
      // «Вы никого не выбрали» (owner, 2026-11-02): the next step with no target asks whether it was a miss and who missed.
      await page.getByRole('button', { name: 'Проверка Дона', exact: true }).click();
      await expect(page.getByTestId('night-prompt')).toBeVisible();
      await check('night-prompt-miss');
      await page.getByTestId('night-miss-error').click();
      await check('night-prompt-miss-who');
      await expect(page.getByTestId('night-miss-save')).toBeDisabled();
      await page.locator('[data-testid^="night-miss-seat-"]').first().click();
      await expect(page.getByTestId('night-miss-save')).toBeEnabled();
      await page.getByTestId('night-prompt').getByRole('button', { name: 'Назад', exact: true }).click();
      await page.getByTestId('night-prompt-choose').click();
      await seatCard(page, 1).click();
      await check('night-shot-chosen');
      await page.getByRole('button', { name: 'Проверка Дона', exact: true }).click();
      await check('night-don');
      await page.getByRole('button', { name: 'Проверка Шерифа', exact: true }).click();
      await expect(page.getByTestId('night-prompt')).toBeVisible();
      await check('night-prompt-don');
      await page.getByTestId('night-prompt-choose').click();
      await seatCard(page, 4).click();
      await check('night-don-chosen');
      await page.getByRole('button', { name: 'Проверка Шерифа', exact: true }).click();
      await check('night-sheriff');
      await clickOptional(page.getByRole('button', { name: /Выключите музыку/ }));
      await page.getByRole('button', { name: /ЛХ первого убитого|Итоги ночи/ }).click();
      await expect(page.getByTestId('night-prompt')).toBeVisible();
      await check('night-prompt-sheriff');
      await page.getByTestId('night-prompt-choose').click();
      await seatCard(page, 6).click();
      await check('night-checks');
      await clickOptional(page.getByRole('button', { name: /Выключите музыку/ }));
      await page.getByRole('button', { name: 'ЛХ первого убитого', exact: true }).click();
      await check('night-best-move');
      for (const seat of [2, 6, 8]) await page.locator('div[class*="z-[120]"]').getByRole('button', { name: String(seat), exact: true }).click();
      await page.getByRole('button', { name: 'Подтвердить лучший ход', exact: true }).click();
      await page.getByRole('button', { name: 'Зафиксировать ночь', exact: true }).click();
      await check('killed-last-speech');
      await page.getByRole('button', { name: /Протокол убитого · \d+с/ }).click();
      await check('death-protocol');
      await page.getByRole('button', { name: 'Сохранить → день', exact: true }).click();
      await check('day-1');
      await page.getByRole('button', { name: /Речь #3(?:\s| ·|$)/ }).last().click();
      await check('day-1-speech');
      // The judge timer with every button it can have at once: −10, +10, pause, reset, mute and «+30 за два фола»
      // (owner, 2026-11-02: the new «+10» must not break the row when the speech-extension button appears).
      await page.getByRole('button', { name: /Завершить речь #3/ }).click();
      await page.getByRole('button', { name: /Речь #4(?:\s| ·|$)/ }).last().click();
      await expect(page.getByTestId('live-hud-speech-extension')).toBeVisible();
      await check('day-1-speech-extension');
      await page.screenshot({ path: info.outputPath('day-1-speech-extension.png') });
      const row = await page.evaluate(() => {
        const buttons = [...document.querySelectorAll('.live-judge-timer__buttons > *')];
        const box = document.querySelector('.live-judge-timer__buttons')?.getBoundingClientRect();
        return { cutOff: buttons.some((node) => { const r = node.getBoundingClientRect(); return r.width < 20 || !box || r.right > box.right + 1 || r.left < box.left - 1; }), count: buttons.length };
      });
      expect(row.cutOff, 'timer buttons row').toBe(false);
    } finally {
      await info.attach('report.txt', { body: report.join('\n') || 'clean', contentType: 'text/plain' });
      if (process.env.LIVE_TEXT_AUDIT_REPORT) console.log(`\n=== ${width}x${height}${wideFont ? '-wide' : ''} ===\n${report.join('\n') || 'clean'}`);
    }
    expect(report).toEqual([]);
  });
}

// The approved alternative deal must pass the same four-size gate as physical dealing.
for (const [width,height,wideFont] of VIEWPORTS.filter(([, , , telegram]) => !telegram)) {
  test(`virtual role deal text audit at ${width}x${height}${wideFont?' wide':''}`,async({page},info)=>{
    test.setTimeout(240_000); // Ten reveals (each waits the 6 s card timer: with 1–3 s the program opened a random card before «Отменить последнюю карту»)/confirmations, manual seat choice, screenshots and the music notice, like the physical audit's bounded budget.
    await page.addInitScript(()=>sessionStorage.setItem('role_deal_card_seconds','6'));
    await page.setViewportSize({width,height});
    if(wideFont)await page.addInitScript(()=>document.addEventListener('DOMContentLoaded',()=>{const style=document.createElement('style');style.textContent='*{font-family:"DejaVu Sans",sans-serif!important;letter-spacing:.04em!important}';document.head.appendChild(style);}));
    const check=async label=>{await page.waitForTimeout(200);expect(await page.evaluate(auditScreen),label).toEqual([]);};
    const next=async()=>{const b=deal.getByTestId('virtual-deal-next-player');await expect(b).toBeEnabled({timeout:9000});await b.click();};
    await page.goto('/e2e/live-game.html');await page.getByRole('button',{name:'Подтвердить состав'}).click();
    await check('choose dealing method');
    await page.screenshot({path:info.outputPath('setup.png')});
    // Owner, 2026-11-03: the virtual deal is the main button on top.
    await page.getByTestId('club-game-start-role-deal').click();const deal=page.getByTestId('virtual-role-deal');
    await check('virtual music');
    await deal.getByTestId('virtual-deal-buy-role').click();await expect(deal.getByTestId('virtual-deal-buy-panel')).toBeVisible();await check('role purchase before the deal');await page.screenshot({path:info.outputPath('virtual-buy.png')});await deal.getByTestId('virtual-deal-buy-role').click();
    await deal.getByRole('button',{name:'Начать раздачу'}).click();await check('before «Стартуем»');await deal.getByTestId('virtual-deal-go').click();
    // The first player's turn opens by itself.
    await expect(deal.getByTestId('virtual-deal-turn')).toContainText('№1 Игрок 1');await expect(deal.getByTestId('virtual-deal-timer')).toBeVisible();await check('card timer');
    await expect(deal.getByRole('button',{name:/№7 Игрок 7/})).toBeVisible();
    await deal.getByRole('button',{name:/№7 Игрок 7/}).click();
    await expect(deal.getByTestId('virtual-deal-turn')).toContainText('№7 Игрок 7');
    const notice=page.getByText(/Музыки для вечера нет — продолжаем/);if(await notice.isVisible())await expect(notice).toBeHidden({timeout:6000});
    await page.screenshot({path:info.outputPath('virtual-deck.png')});
    const cards=deal.getByRole('button',{name:/^Карта №/});
    // Owner, 2026-11-01: numbered cards in two rows and no scrolling on any screen.
    expect(await page.evaluate(()=>[...document.querySelectorAll('[data-testid="virtual-role-deal"], [data-testid="virtual-role-deal"] *')].filter(e=>e.scrollHeight>e.clientHeight+1&&['auto','scroll'].includes(getComputedStyle(e).overflowY)).map(e=>String(e.className).slice(0,40))),'virtual deal scrolls').toEqual([]);
    expect(await page.evaluate(()=>{const g=document.querySelector('[data-testid="virtual-card-grid"]');return g?g.scrollWidth<=g.clientWidth+1:false;}),'card row scrolls sideways').toBe(true);
    await cards.nth(4).click();await expect(deal.getByRole('status').first()).toBeVisible();await check('revealed role');await page.screenshot({path:info.outputPath('virtual-revealed.png')});
    expect(await page.evaluate(()=>[...document.querySelectorAll('[data-testid="virtual-role-deal"], [data-testid="virtual-role-deal"] *')].filter(e=>e.scrollHeight>e.clientHeight+1&&['auto','scroll'].includes(getComputedStyle(e).overflowY)).map(e=>String(e.className).slice(0,30)+' '+e.scrollHeight+'>'+e.clientHeight)),'virtual deal scrolls after the reveal').toEqual([]);
    await next();
    await deal.getByRole('button',{name:'Отменить последнюю карту'}).click();await expect(cards).toHaveCount(10);
    await deal.getByRole('button',{name:'Перераздать всё'}).click();await check('redeal confirmation');
    await deal.getByRole('button',{name:'Нет',exact:true}).click();
    for(let remaining=10;remaining>0;remaining--){
      await deal.getByRole('button',{name:/^Карта №/}).first().click();
      await next();
    }
    // The last card goes straight into the game (owner, 2026-11-03).
    await expect(deal).toHaveCount(0);await expect(page.getByRole('button',{name:/Включите музыку/})).toBeVisible();await check('night after virtual deal');
  });
}
