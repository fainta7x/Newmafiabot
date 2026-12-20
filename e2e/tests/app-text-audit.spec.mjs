import { expect, test } from '@playwright/test';
import { auditScreen } from './support/layoutAudit.mjs';

// The layout and text gate for every app page outside the Live Engine game route (owner, 2026-10-27: «не только Live
// Engine, а вообще везде»). Each page is opened in its harness, checked, and then every visible tab of it is opened and
// checked too. LIVE_TEXT_AUDIT_REPORT=1 prints all findings; e2e/fonts-ci.conf gives a local run the fonts CI has.

const cabinet = (route, extra = '') => `/e2e/player-cabinet.html?route=${encodeURIComponent(route)}${extra}`;

export const PAGES = [
  ['crm-evening-cached', '/e2e/crm-evening-roster.html?cache=1'],
  ['evening-cancel', '/e2e/evening-cancel.html'],
  ['player-avatar', '/e2e/player-avatar.html'],
  ...['new','long','playing','won','lost','admin','card','error'].map(mode=>[`daily-word-${mode}`,`/e2e/daily-word.html?mode=${mode}`]),
  ...['new','playing','notes','won','lost','error'].map(mode=>[`daily-sudoku-${mode}`,`/e2e/daily-sudoku.html?mode=${mode}`]),
  ...['none','nodate','open','joined','drawn','closed','error','crm-new','crm-open','crm-bound','crm-drawn'].map(mode=>[`santa-${mode}`,`/e2e/secret-santa.html?mode=${mode}`]),
  ...['list','empty','active','create','contact','draft','draw','caption','last','choose','chooseguesser','guess','waiting','done','error'].map(mode=>[`telephone-${mode}`,`/e2e/drawing-telephone.html?mode=${mode}`]),
  ['cabinet-home', cabinet('/player')],
  // An organizer with «Ведение» and a five-digit balance: «2LA Noire» broke into letters (owner, 2026-11-18).
  ['cabinet-home-busy-topbar', cabinet('/player', '&tokens=26280')],
  ['cabinet-home-live', '/e2e/player-cabinet.html?scenario=live'],
  ['corporate-program-player', '/e2e/corporate-program.html'],
  ['corporate-program-crm', '/e2e/corporate-program.html?mode=crm'],
  ['cabinet-events', cabinet('/player/events')],
  ['cabinet-evening', cabinet('/player/events/preview-evening', '&booking=novice')],
  ['cabinet-games', cabinet('/player/games')],
  ['cabinet-club', cabinet('/player/club')],
  ['cabinet-club-history', cabinet('/player/club/history', '&root=1&historyMatchFixture=1')],
  ['cabinet-rating', cabinet('/player/rating')],
  ['cabinet-rating-tournaments', cabinet('/player/rating/tournaments')],
  ['cabinet-stats', cabinet('/player/stats')],
  ['cabinet-career', cabinet('/player/career')],
  ['cabinet-profile', cabinet('/player/profile')],
  ['cabinet-profile-elo', cabinet('/player/profile/elo')],
  ['cabinet-seasons', cabinet('/player/seasons')],
  ['cabinet-recaps', cabinet('/player/recaps')],
  ['cabinet-settings', cabinet('/player/settings')],
  ['cabinet-wallet', cabinet('/player/wallet')],
  ['cabinet-wallet-shop', cabinet('/player/wallet/shop', '&scenario=personal')],
  ['cabinet-wallet-shop-seated', cabinet('/player/wallet/shop', '&scenario=seated')],
  ['cabinet-poker', cabinet('/player/poker')],
  ['cabinet-clocktower', cabinet('/player/clocktower')],
  ['cabinet-conduct', cabinet('/player/conduct')],
  ['player-shell', '/e2e/player-shell.html'],
  ['player-profile', '/e2e/player-profile.html'],
  ['player-profile-friend', '/e2e/player-profile.html?target=friend'],
  ['player-rating', '/e2e/player-rating.html'],
  ['player-game-detail', '/e2e/player-game-detail.html'],
  ['player-game-recap', '/e2e/player-game-detail.html?screen=recap'],
  ['profile-form', '/e2e/profile-form.html'],
  ['gomafia-career', '/e2e/gomafia-career.html'],
  ['trophy-icons', '/e2e/trophy-icons.html'],
  ['split-vote', '/e2e/split-vote.html'],
  ['split-vote-three', '/e2e/split-vote.html?tab=split-three'],
  ['split-vote-articles', '/e2e/split-vote.html?tab=articles'],
  ['poker', '/e2e/poker-harness.html'],
  ['publication-recovery', '/e2e/publication-recovery.html'],
  ['crm-login', '/e2e/crm-login.html'],
  ['player-login', '/e2e/vk-login.html'],
  ['player-login-vk-waiting', '/e2e/vk-login.html?mode=waiting'],
  ['organizer-crm', '/e2e/organizer-crm.html'],
  ['organizer-crm-active', '/e2e/organizer-crm.html?scenario=active'],
  ['crm-overview', '/e2e/crm-overview.html'],
  ['crm-evenings', '/e2e/crm-evenings.html'],
  ['crm-telegram-adoption', '/e2e/crm-evenings.html?scenario=telegram-adoption'],
  ['crm-evening-roster', '/e2e/crm-evening-roster.html'],
  ['crm-closeout', '/e2e/crm-closeout.html'],
  ['crm-players', '/e2e/crm-players.html'],
  ['crm-analytics', '/e2e/crm-analytics.html'],
  ['crm-more', '/e2e/crm-more.html'],
  ['crm-gift-outreach', '/e2e/crm-gift-outreach.html'],
  ['evening-prices', '/e2e/evening-prices.html'],
  ['owner-evenings', '/e2e/owner-evenings.html'],
  ['owner-evenings-answers', '/e2e/owner-evenings.html?screen=answers'],
  ['project-board', '/e2e/project-board.html'],
  ['protocol-window', '/e2e/protocol-window.html?draft=1'],
  ['protocol-window-completed', '/e2e/protocol-window.html'],
  ['protocol-window-tournament', '/e2e/protocol-window.html?kind=tournament&draft=1'],
  ['tournament-live-game', '/e2e/tournament-live-game.html?mode=audit'],
  ['free-game', '/e2e/live-game.html?mode=free'],
  ['free-game-parked', '/e2e/live-game.html?mode=free&parked=1'],
  ...['games-open','games-hidden','results-hidden','seating-choice','seating-empty','public-link','seating-active','official-results'].map(mode=>[`player-tournament-${mode}`,`/e2e/player-tournament.html?mode=${mode}`]),
  ['live-game-cabinet', '/e2e/live-game-cabinet.html', 'phone'],
  ['live-game-cabinet-night', '/e2e/live-game-cabinet.html?phase=night', 'phone'],
  ['live-game-overlay', '/e2e/live-game-overlay.html', 'broadcast'],
  ['live-reveal', '/e2e/live-reveal.html'],
  ['live-broadcast-reveal', '/e2e/live-broadcast-reveal.html', 'broadcast'],
];

const VIEWPORTS = [[360, 640, false], [390, 844, false], [1366, 768, false], [1440, 900, false], [1920, 1089, false], [360, 640, true], [390, 844, true]];
const WIDE_FONT = ':root{--font-sans:"DejaVu Sans",sans-serif}html,body{font-family:"DejaVu Sans",sans-serif}*{letter-spacing:.04em!important}';

for (const [width, height, wideFont] of VIEWPORTS) {
  test.describe(`app text audit at ${width}x${height}${wideFont ? ' in a wide font' : ''}`, () => {
    // An OBS broadcast scene is drawn for OBS's 1920×1080 canvas, so it is checked once, at that size.
    // A phone fixture (one centre panel in a phone column) is checked on phones only.
    for (const [name, url, kind] of PAGES.filter(([, , kind]) => (kind !== 'broadcast' || (width === 1440 && !wideFont)) && (kind !== 'phone' || width < 700))) {
      test(name, async ({ page }, info) => {
        test.setTimeout(60_000);
        await page.setViewportSize(kind === 'broadcast' ? { width: 1920, height: 1080 } : { width, height });
        if (wideFont) await page.addInitScript((css) => document.addEventListener('DOMContentLoaded', () => { const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style); }), WIDE_FONT);
        const report = [];
        const check = async (screen) => {
          await page.waitForTimeout(400);
          for (const issue of await page.evaluate(auditScreen)) report.push(`${screen}: ${issue}`);
        };
        await page.goto(url);
        await page.waitForLoadState('networkidle').catch(() => {});
        if (name === 'corporate-program-player') {
          const roster = page.getByRole('region', { name: 'Кто записался' });
          await expect(roster.getByRole('listitem')).toHaveCount(2);
          await expect(roster.getByText('Борис с длинным ником')).toBeVisible();
          await expect(roster.getByText('+1 гость', { exact: true })).toBeVisible();
          await expect(page.getByRole('region', { name: 'Программа', exact: true }).getByRole('heading', { level: 3 })).toHaveCount(9);
          await expect(page.getByRole('button', { name: 'Игрок · 2/8 ✓' })).toBeVisible();
          await expect(page.getByRole('region', { name: 'Обмен подарками' }).getByRole('link', { name: /Тайного Санту/ })).toHaveAttribute('href', '/player/santa');
        }
        if (name === 'corporate-program-crm') {
          await page.getByText('Программа и участники', { exact: true }).click();
          await expect(page.getByLabel('Название', { exact: true })).toHaveCount(11);
          await expect(page.getByText('Зрители: Борис с длинным ником', { exact: true })).toBeVisible();
          await expect(page.getByText(/Записаны на событие, но не участвуют/)).toContainText('Борис с длинным ником');
        }
        await check(name);
        await page.screenshot({ path: info.outputPath(`${name}.png`) });
        if (name === 'crm-telegram-adoption') {
          const messageUrl = 'https://t.me/c/1234567890/23456/345678';
          await page.getByText('Обновить существующий пост', { exact: true }).click();
          const input = page.getByLabel('Ссылка на сообщение в теме записи');
          await input.fill(messageUrl);
          await expect(input).toHaveValue(messageUrl);
          await page.getByRole('checkbox', { name: 'Вернуть пропавшую первую игру' }).check();
          const submit = page.getByRole('button', { name: 'Проверить и обновить', exact: true });
          await expect(submit).toBeDisabled();
          await page.getByLabel('Время первой игры по Москве').fill('20:00');
          await expect(submit).toBeEnabled();
          await check(`${name} › форма со ссылкой и временем`);
          await page.screenshot({ path: info.outputPath(`${name}-form.png`) });

          await submit.click();
          const confirmation = page.getByRole('alertdialog', { name: 'Обновить этот пост в Telegram?' });
          await expect(confirmation).toBeVisible();
          await expect(confirmation).toContainText(messageUrl);
          await expect(confirmation).toContainText('Вернётся первая игра в 20:00');
          // Inline URLs are unbroken text; also check every wrapped URL rect against its actual text box.
          const visibleMessageUrl = await confirmation.getByText(/Проверь, что ссылка ведёт/).evaluate((paragraph, url) => {
            const node = paragraph.firstChild;
            if (!(node instanceof Text)) return false;
            const start = node.data.indexOf(url);
            if (start < 0) return false;
            const range = document.createRange();
            range.setStart(node, start);
            range.setEnd(node, start + url.length);
            const bounds = paragraph.getBoundingClientRect();
            const rects = [...range.getClientRects()];
            return rects.length > 0 && rects.every(rect => rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1
              && rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1);
          }, messageUrl);
          expect(visibleMessageUrl).toBe(true);
          await expect(page.locator('body')).not.toHaveAttribute('data-adoption-body', /./);
          await check(`${name} › подтверждение`);
          await page.screenshot({ path: info.outputPath(`${name}-confirm.png`) });

          await confirmation.getByRole('button', { name: 'Обновить пост', exact: true }).click();
          await expect(page.getByText(/Первая игра возвращена на 20:00.*Существующий анонс обновлён/)).toBeVisible();
          await expect(page.locator('body')).toHaveAttribute('data-adoption-body', JSON.stringify({ message_url: messageUrl, first_game_time: '20:00' }));
          await expect(page.getByText('#345678', { exact: true })).toBeVisible();
          await check(`${name} › успех`);
          await page.screenshot({ path: info.outputPath(`${name}-success.png`) });
        }
        // Every tab the page shows, one after another (a tab that disappears on the way is skipped).
        const tabs = await page.getByRole('tab').all();
        for (const [index, tab] of tabs.entries()) {
          if (!(await tab.isVisible().catch(() => false)) || await tab.isDisabled().catch(() => true)) continue;
          const label = ((await tab.textContent().catch(() => '')) || `tab ${index + 1}`).replace(/\s+/g, ' ').trim().slice(0, 30);
          await tab.click({ timeout: 3000 }).catch(() => {});
          await check(`${name} › ${label}`);
        }
        if (process.env.LIVE_TEXT_AUDIT_REPORT) console.log(`\n=== ${width}x${height}${wideFont ? '-wide' : ''} ${name} ===\n${report.join('\n') || 'clean'}`);
        await info.attach('report.txt', { body: report.join('\n') || 'clean', contentType: 'text/plain' });
        expect(report).toEqual([]);
      });
    }
  });
}
