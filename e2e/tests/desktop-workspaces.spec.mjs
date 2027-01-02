import { test, expect } from '@playwright/test';

for (const width of [390, 700, 1024, 1366, 1440]) {
  test(`CRM and profile workspaces at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 1366 ? 768 : 900 });
    await page.goto('/e2e/organizer-crm.html');
    await expect(page.getByTestId('crm-today-header')).toBeVisible();
    const main = await page.locator('.crm-premium > main').boundingBox();
    if (width >= 1024) expect(main.width).toBeGreaterThan(900);
    if (width === 700) {
      const nav = await page.locator('.organizer-bottom-nav').boundingBox();
      const padding = await page.locator('.crm-premium > main').evaluate(node => parseFloat(getComputedStyle(node).paddingBottom));
      expect(padding).toBeGreaterThanOrEqual(nav.height);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`crm-${width}.png`), fullPage: true });
    if (width >= 1024) {
      await page.getByRole('button', { name: 'Ещё', exact: true }).click();
      await expect(page.locator('.crm-more-menu')).toBeVisible();
      await expect(page.locator('[data-crm-duplicate-primary-title]')).toBeHidden();
      // «Ещё» is six category tiles on one screen; a tap goes one level down (owner, 2026-11-10).
      await expect(page.getByTestId('crm-more-cat-system')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1)).toBe(true);
      await page.getByTestId('crm-more-cat-system').click();
      await expect(page.getByTestId('crm-more-data')).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`crm-more-${width}.png`), fullPage: true });
      for (const [url, ready] of [['/e2e/crm-players.html', '[data-testid="crm-active-player-list"]'], ['/e2e/crm-evening-roster.html', '.crm-premium main'], ['/e2e/crm-analytics.html', '[data-testid="crm-analytics"]']]) {
        await page.goto(url);
        await expect(page.locator(ready)).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`${url.split('/').pop().replace('.html', '')}-${width}.png`), fullPage: true });
        if (url === '/e2e/crm-players.html') {
          await page.getByPlaceholder('Ник, имя, телефон или Telegram').fill('Киндер');
          await page.getByTestId('crm-active-player-list').getByRole('button').filter({ hasText: 'Киндер' }).first().click();
          await expect(page.getByTestId('crm-player-work-card')).toBeVisible();
          await page.screenshot({ path: testInfo.outputPath(`crm-player-card-${width}.png`) });
          await page.getByTestId('crm-player-access-edit').click();
          await expect(page.getByTestId('crm-player-access-sheet')).toBeVisible();
          const save = page.getByRole('button', { name: 'Сохранить', exact: true });
          await expect(save).toBeInViewport();
          await page.screenshot({ path: testInfo.outputPath(`crm-player-access-${width}.png`) });
        }
      }
    }
    if (width >= 1024) {
      await page.goto('/e2e/player-cabinet.html');
      await page.getByTestId('player-nav-progress').click();
      await expect(page.getByTestId('profile-key-stats')).toBeVisible();
      expect((await page.locator('.profile-content').boundingBox()).width).toBeGreaterThan(900);
      await page.screenshot({ path: testInfo.outputPath(`profile-in-cabinet-${width}.png`), fullPage: true });
    }
    await page.goto('/e2e/player-profile.html');
    const profile = page.getByTestId('canonical-premium-profile');
    await expect(profile.getByTestId('profile-key-stats')).toBeVisible();
    const content = await profile.locator('main').boundingBox();
    if (width >= 1024) expect(content.width).toBeGreaterThan(900);
    await page.screenshot({ path: testInfo.outputPath(`profile-overview-${width}.png`), fullPage: true });
    // Open by default since 2026-10-12: unfold only when it is folded.
    const detailedStats = profile.getByTestId('profile-more-stats');
    if (!(await detailedStats.evaluate((element) => element.open))) await detailedStats.locator(':scope > summary').click();
    if (width >= 1024) {
      const stats = await profile.getByTestId('profile-more-stats').boundingBox();
      expect(stats.width).toBeGreaterThan(content.width - 90);
    }
    await page.screenshot({ path: testInfo.outputPath(`profile-expanded-${width}.png`), fullPage: true });
    for (const label of ['Игры', 'Роли', 'Elo', 'Награды', 'Моя история', 'Связи']) {
      // The profile groups related content: Career contains games, roles and Elo;
      // Awards contains both the showcase and club history.
      if (label === 'Игры') await profile.getByRole('button', { name: 'Карьера', exact: true }).click();
      await profile.getByRole('button', { name: label, exact: true }).click();
      await expect(profile.getByText('Загрузка…', { exact: true })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (label === 'Игры') {
        await profile.getByText('Дополнительные фильтры', { exact: true }).click();
        await expect(profile.getByRole('combobox', { name: 'Роль', exact: true })).toBeVisible();
        const action = await profile.getByRole('link', { name: 'Открыть игру ›' }).first().boundingBox();
        expect(action.height).toBeGreaterThanOrEqual(44);
      }
      if (label === 'Elo' && width >= 1024) {
        const elo = await profile.locator('.profile-elo-content').boundingBox();
        expect(elo.width).toBeGreaterThan(content.width - 60);
        await profile.locator('.elo-event-list button').first().click();
        await expect(profile.getByText('10 + 5', { exact: true })).toBeVisible();
      }
      if (label === 'Игры' || label === 'Роли') {
        const list = profile.locator(label === 'Игры' ? '.profile-game-list' : '.profile-role-list');
        // The request effect can start after the no-loading-text check. Never capture an empty list.
        await expect(list.locator(':scope > article')).toHaveCount(label === 'Игры' ? 3 : 4);
        const rows = await list.locator(':scope > article').all();
        for (const row of rows) expect((await row.boundingBox()).width).toBeGreaterThan((await list.boundingBox()).width - 40);
      }
      await page.screenshot({ path: testInfo.outputPath(`profile-${label}-${width}.png`), fullPage: true });
    }
  });
}


// Exact same fixtures are used for baseline screenshots and new assertions.
// No real club player identifiers, contacts or production requests.
const progressBaseline=process.env.PLAYER_PROGRESS_BASELINE==='1';
for(const [width,height] of [[390,713],[1366,768],[1920,889]]){
  test(`${progressBaseline?'baseline progress UX':'progress UX'} at ${width}x${height}`,async({page},info)=>{
    await page.setViewportSize({width,height});
    const open=route=>page.goto('/e2e/player-cabinet.html?progressUxFixture=1&route='+encodeURIComponent(route));
    const shot=async name=>{await page.evaluate(async()=>{await document.fonts.ready;});await page.screenshot({path:info.outputPath(`${name}-${progressBaseline?'before':'after'}-${width}x${height}.png`),animations:'disabled'});};
    const noOverflow=async()=>expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await open('/player/profile/overview');
    const profile=page.getByTestId('canonical-premium-profile');
    const summary=profile.getByTestId('profile-key-stats');
    const analytics=profile.getByTestId('player-result-observations');
    await expect(summary).toContainText('#12');
    await expect(analytics).toBeVisible();
    await shot('progress');
    if(!progressBaseline){
      await expect(summary.getByTestId('profile-elo-place')).toHaveText('#27');
      await expect(summary.getByTestId('profile-season-place')).toHaveText('#12');
      await expect(summary).toContainText('Место в клубе по Elo');
      await expect(summary).toContainText('Место в сезоне по победам');
      const [a,footer,top]=await Promise.all([analytics.boundingBox(),page.getByTestId('player-bottom-nav').boundingBox(),page.getByTestId('player-top-bar').boundingBox()]);
      if(width>=1024){
        expect(a.y).toBeGreaterThan(top.y+top.height);
        expect(a.y+48).toBeLessThan(footer.y);
        const scroll=await profile.locator('main').evaluate(el=>({overflow:getComputedStyle(el).overflowY,client:el.clientHeight,content:el.scrollHeight,document:document.scrollingElement.scrollHeight>innerHeight}));
        expect(scroll.overflow).toBe('visible');
        expect(scroll.content-scroll.client).toBeLessThanOrEqual(1);
        expect(scroll.document).toBe(true);
        await page.evaluate(()=>window.scrollTo(0,document.scrollingElement.scrollHeight));
        expect(await page.evaluate(()=>window.scrollY)).toBeGreaterThan(0);
        await page.evaluate(()=>window.scrollTo(0,0));
      }else{
        expect(await profile.locator('main').evaluate(el=>getComputedStyle(el).overflowY)).toBe('auto');
      }
      const analyticButton=analytics.getByRole('button',{name:/Моя аналитика/});
      await analyticButton.focus();await page.keyboard.press('Enter');
      await expect(analyticButton).toHaveAttribute('aria-expanded','true');
      await expect(analytics.getByText('Тестовая аналитика')).toBeVisible();
      await profile.getByRole('combobox',{name:'Период статистики'}).selectOption('recent10');
      await expect(profile.getByTestId('profile-stats-scope-note')).toContainText('Последние 10 игр');
      await profile.getByRole('button',{name:'Карьера',exact:true}).focus();await page.keyboard.press('Enter');
      await expect(profile.getByRole('navigation',{name:'Разделы карьеры'})).toBeVisible();
      await profile.getByRole('button',{name:'Обзор',exact:true}).click();
      await expect(profile.getByRole('combobox',{name:'Период статистики'})).toHaveValue('recent10');
      await noOverflow();
    }
    await open('/player/rating');
    const self=page.getByTestId('rating-self-card');
    const table=page.getByRole('region',{name:'Игроки рейтинга'});
    await expect(self).toContainText('#27');
    await shot('rating');
    if(!progressBaseline){
      await expect(self).toContainText('Моё место по клубному Elo');
      if(width>=1024){const [s,t]=await Promise.all([self.boundingBox(),table.boundingBox()]);expect(s.x).toBeGreaterThan(t.x+t.width);}
      const search=page.getByRole('searchbox',{name:'Найти в рейтинге'});
      await search.focus();await page.keyboard.type('Тестовый игрок');
      await expect(page.getByTestId('rating-self-row')).toBeVisible();
      await expect(page.getByRole('status').filter({hasText:'Найдено: 1'})).toBeVisible();
      await page.getByRole('button',{name:'Очистить поиск'}).focus();await page.keyboard.press('Enter');
      await expect(search).toHaveValue('');
      for(const label of ['Лига','Турниры','Elo']){
        const tab=page.getByLabel('Разделы рейтинга').getByRole('button',{name:label,exact:true});
        await tab.focus();await page.keyboard.press('Enter');
        await noOverflow();
      }
    }
    await open('/player/club/games');
    const tower=page.getByTestId('player-club-clocktower');
    await expect(tower).toBeVisible();
    // The catalog card is below the fold on mobile. Capture the actual card,
    // not an unrelated screenshot of the first three games.
    await tower.evaluate(el=>el.scrollIntoView({block:'center',inline:'nearest'}));
    await shot('clocktower-catalog');
    if(!progressBaseline)await expect(tower).toContainText('Анонс · онлайн-игра пока недоступна');
    await tower.focus();
    if(!progressBaseline){
      const [c,h,n]=await Promise.all([tower.boundingBox(),page.getByTestId('player-top-bar').boundingBox(),page.getByTestId('player-bottom-nav').boundingBox()]);
      expect(c.y).toBeGreaterThanOrEqual(h.y+h.height-1);
      expect(c.y+c.height).toBeLessThanOrEqual(n.y+1);
    }
    await page.keyboard.press('Enter');
    const screen=page.getByTestId('player-clocktower');
    await expect(screen.getByRole('alert')).toBeVisible();
    await shot('clocktower');
    if(!progressBaseline){
      await expect(screen).toContainText('В приложении пока нет онлайн-игры');
      await expect(screen.getByTestId('clocktower-create')).toHaveCount(0);
      await expect(screen.getByTestId('clocktower-rules')).toBeVisible();
      const title=screen.locator('header').getByText('Кровь на часовой башне',{exact:true});
      const [heading,bar]=await Promise.all([title.boundingBox(),screen.locator('header').boundingBox()]);
      expect(heading.y).toBeGreaterThanOrEqual(bar.y);
      expect(heading.y+heading.height).toBeLessThanOrEqual(bar.y+bar.height);
      await noOverflow();
      await page.goto('/e2e/player-cabinet.html?progressUxFixture=1&roomsAvailable=1&route=%2Fplayer%2Fclocktower');
      await expect(page.getByTestId('clocktower-create')).toBeVisible();
      await expect(page.getByText('Комнаты для организации настольных встреч (не онлайн-игра).')).toBeVisible();
      await shot('clocktower-rooms-available');
    }
  });
}


// Cross-package acceptance: no page reload between the two scroll owners.
// Run on the combined tree, then again with the actual current main.
if(!progressBaseline) for(const [width,height] of [[390,713],[1366,768],[1920,889]]){
  test(`combined scroll progress UX at ${width}x${height}`,async({page},info)=>{
    await page.setViewportSize({width,height});
    await page.goto('/e2e/player-cabinet.html?scenario=stale-live&progressUxFixture=1&route=%2Fplayer%2Fevents');
    const nav=page.getByTestId('player-bottom-nav');
    const nearest=page.getByTestId('player-nearest-event');
    const profile=page.getByTestId('canonical-premium-profile');
    const analytics=profile.getByTestId('player-result-observations');
    const footer=()=>nav.boundingBox();
    const noOverflow=async()=>expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    const assertDocumentOwns=async target=>{
      const scroll=await target.evaluate(el=>{
        const nested=[];
        for(let node=el.parentElement;node&&node!==document.body;node=node.parentElement){
          if(/(auto|scroll)/.test(getComputedStyle(node).overflowY)&&node.scrollHeight>node.clientHeight+1)nested.push(node.id||node.className);
        }
        return {nested,rootOverflow:getComputedStyle(document.getElementById('root')).overflowY,document:document.scrollingElement===document.documentElement||document.scrollingElement===document.body};
      });
      expect(scroll.nested).toEqual([]);
      expect(scroll.rootOverflow).toBe('visible');
      expect(scroll.document).toBe(true);
    };
    const focusClear=async target=>{
      await expect(target).toBeFocused();
      const [box,h,n]=await Promise.all([target.boundingBox(),page.getByTestId('player-top-bar').boundingBox(),footer()]);
      expect(box.y).toBeGreaterThanOrEqual(h.y+h.height-1);
      expect(box.y+box.height).toBeLessThanOrEqual(n.y+1);
    };
    const checkEvenings=async label=>{
      await expect(nearest).toContainText('Пятничный вечер клуба 2LA Noire');
      await expect(page.getByTestId('player-evening-protocols')).toHaveJSProperty('open',false);
      if(width>=1024){
        await assertDocumentOwns(nearest);
        await page.getByRole('button',{name:/Формат:/}).focus();
        await page.evaluate(()=>window.scrollTo(0,0));
        await page.keyboard.press('Tab');await focusClear(nearest);
        await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab');await focusClear(nearest);
      }
      await noOverflow();
      await page.screenshot({path:info.outputPath(`combined-evenings-${label}-${width}x${height}.png`),animations:'disabled'});
    };
    await checkEvenings('first');
    await nav.getByRole('button',{name:'Прогресс',exact:true}).click();
    await expect(profile).toBeVisible();
    await expect(nearest).toHaveCount(0);
    await expect(analytics).toBeVisible();
    const analyticButton=analytics.getByRole('button',{name:/Моя аналитика/});
    if(width>=1024){
      await assertDocumentOwns(analyticButton);
      expect(await profile.locator('main').evaluate(el=>getComputedStyle(el).overflowY)).toBe('visible');
      await page.evaluate(()=>window.scrollTo(0,document.scrollingElement.scrollHeight));
      expect(await page.evaluate(()=>window.scrollY)).toBeGreaterThan(0);
      await analyticButton.focus();await focusClear(analyticButton);
    }else{
      expect(await profile.locator('main').evaluate(el=>getComputedStyle(el).overflowY)).toBe('auto');
      expect((await footer()).width).toBe(width);
      await analyticButton.focus();
    }
    await page.keyboard.press('Enter');
    await expect(analyticButton).toHaveAttribute('aria-expanded','true');
    await expect(analytics.getByText('Тестовая аналитика')).toBeVisible();
    await noOverflow();
    await page.screenshot({path:info.outputPath(`combined-progress-${width}x${height}.png`),animations:'disabled'});
    await nav.getByRole('button',{name:'Вечера',exact:true}).click();
    await expect(profile).toHaveCount(0);
    await checkEvenings('return');
  });
}

// Real cabinet, private synthetic ballots only. This test is intentionally
// outside the baseline screenshot comparison for the existing progress UI.
for (const [width,height] of [[360,640],[390,844],[1366,768]]) {
  test(`private vote details at ${width}x${height}`, async ({page},info) => {
    await page.setViewportSize({width,height});
    await page.goto('/e2e/player-cabinet.html?root=1&voteEvidenceFixture=1&route='+encodeURIComponent('/player/profile/overview'));
    const evidence = page.getByTestId('red-vote-evidence');
    const toggle = evidence.getByRole('button',{name:/Голоса в чёрных/});
    const filters = evidence.getByRole('group',{name:'Фильтр голосов'});
    const assertLayout = async () => {
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      expect(await evidence.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
      for(const button of await filters.getByRole('button').all()){
        const box=await button.boundingBox();
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x+box.width).toBeLessThanOrEqual(width+1);
      }
    };
    await expect(toggle).toHaveAttribute('aria-expanded','false');
    await expect(filters).toHaveCount(0);
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded','true');
    await expect(evidence.getByRole('listitem')).toHaveCount(3);
    await expect(evidence.getByRole('article')).toHaveCount(2);
    await expect(evidence.getByText('№2 · Мафия')).toBeVisible();
    await expect(evidence.getByText('№3 · Мирный')).toBeVisible();
    await expect(evidence.getByText('№8 · Роль не указана')).toBeVisible();
    await expect(evidence).toContainText('переголосование 1');
    await expect(evidence).toContainText('не входят в процент точности');
    await expect(toggle).toContainText('50%');
    await expect(filters.getByRole('button')).toHaveCount(4);
    await expect(evidence.getByRole('link',{name:/Открыть игру/})).toHaveCount(1);
    await assertLayout();
    await filters.evaluate(el=>el.scrollIntoView({block:'center',inline:'nearest'}));
    await page.screenshot({path:info.outputPath(`vote-details-all-${width}.png`),animations:'disabled'});
    for(const [name,target] of [['В красных · 1','№3 · Мирный'],['Без роли · 1','№8 · Роль не указана'],['В чёрных · 1','№2 · Мафия']]){
      const filter=filters.getByRole('button',{name,exact:true});
      await filter.focus();
      await page.keyboard.press('Enter');
      await expect(filter).toHaveAttribute('aria-pressed','true');
      await expect(evidence.getByRole('listitem')).toHaveCount(1);
      await expect(evidence.getByText(target)).toBeVisible();
      await expect(toggle).toContainText('50%');
      await assertLayout();
    }
    const match=evidence.getByRole('link',{name:/Открыть игру/});
    await expect(match).toHaveAttribute('href','/player/games/club%3Asynthetic-match-a');
    await match.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('game-score-sheet')).toBeVisible();
    await expect(page.getByTestId('game-hero')).toContainText('№51');
    await page.getByRole('button',{name:'← Назад',exact:true}).click();
    await expect(evidence.getByText('№2 · Мафия')).toBeVisible();
    await expect(filters.getByRole('button',{name:'В чёрных · 1',exact:true})).toHaveAttribute('aria-pressed','true');
    await expect(evidence.getByRole('listitem')).toHaveCount(1);
    await assertLayout();
    await filters.evaluate(el=>el.scrollIntoView({block:'center',inline:'nearest'}));
    await page.screenshot({path:info.outputPath(`vote-details-return-${width}.png`),animations:'disabled'});
  });
}

// The two shortcuts lead to the same existing personal history, then to the
// existing protocol and back to the exact selected event (synthetic only).
for (const [width,height] of [[360,640],[390,844],[1366,768]]) {
  test(`Elo shortcuts and protocol return at ${width}x${height}`, async ({page},info) => {
    await page.setViewportSize({width,height});
    await page.goto('/e2e/player-cabinet.html?root=1&eloShortcutFixture=1&route='+encodeURIComponent('/player'));
    const home=page.getByTestId('player-home-my-game');
    const history=home.getByRole('button',{name:'История Elo',exact:true});
    await expect(history).toBeVisible();
    expect((await history.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await history.focus(); await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/player\/profile\/elo$/);
    await expect(page.getByRole('heading',{name:'История Elo',exact:true})).toBeVisible();
    const event=page.getByRole('button',{name:/Игровой вечер — 4 декабря · №51/});
    await expect(event).toHaveAttribute('aria-expanded','false');
    await event.focus(); await page.keyboard.press('Enter');
    await expect(event).toHaveAttribute('aria-expanded','true');
    await expect(page.getByText('10 + 2 = 12')).toBeVisible();
    const protocol=page.getByRole('button',{name:/Открыть протокол/});
    await protocol.click(); await expect(page.getByTestId('game-score-sheet')).toBeVisible();
    await expect(page.getByTestId('game-hero')).toContainText('№51');
    await page.getByRole('button',{name:'← Назад',exact:true}).click();
    await expect(event).toHaveAttribute('aria-expanded','true');
    await expect(page.getByText('10 + 2 = 12')).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await event.evaluate(el=>el.scrollIntoView({block:'center',inline:'nearest'}));
    await page.screenshot({path:info.outputPath(`elo-history-return-${width}.png`),animations:'disabled'});
    await page.getByRole('button',{name:'Обзор',exact:true}).click();
    const profileEntry=page.getByTestId('profile-key-stats').getByRole('button',{name:'История Elo',exact:true});
    await expect(profileEntry).toBeVisible(); await profileEntry.click();
    await expect(page).toHaveURL(/\/player\/profile\/elo$/);
    await expect(event).toHaveAttribute('aria-expanded','true');
  });
}

// A personal recent-ten window cannot be reused as a common club comparison.
for (const [width,height] of [[360,640],[390,844],[1366,768]]) {
  test(`direct profile comparison at ${width}x${height}`, async ({page},info) => {
    await page.setViewportSize({width,height});
    await page.goto('/e2e/player-cabinet.html?root=1&comparisonShortcutFixture=1&route='+encodeURIComponent('/player/profile/overview'));
    await page.getByLabel('Период статистики').selectOption('recent10');
    await expect(page.getByTestId('profile-stats-scope-note')).toContainText('Последние 10 игр');
    const entry=page.getByTestId('profile-comparison-shortcut').getByRole('button',{name:'Сравнить с другими игроками ›'});
    const originalProfileUrl = new URL('/player/profile/overview?comparisonShortcutFixture=1', page.url()).href;
    await expect(page).toHaveURL(originalProfileUrl);
    await entry.click();
    await expect(page.getByText('Последние 10 игр у каждого свои. Для сравнения выберите общий период.')).toBeVisible();
    // The root harness retains its fixture query before real application navigation.
    // Check the whole original URL, proving the period chooser did not navigate.
    await expect(page).toHaveURL(originalProfileUrl);
    await page.getByTestId('profile-comparison-shortcut').getByRole('button',{name:'Тестовый сезон',exact:true}).click();
    await expect(page).toHaveURL(/\/player\/club\/metrics$/);
    await expect(page.getByLabel('Категория показателей')).toHaveValue('accuracy');
    await expect(page.getByLabel('Первый игрок')).toHaveValue('preview-player');
    await expect(page.getByLabel('Второй игрок')).toHaveValue('');
    await expect(page.getByTestId('metric-ratings-scope')).toContainText('Тестовый сезон');
    await page.getByLabel('Второй игрок').selectOption('p2');
    await page.getByRole('button',{name:'Показать сравнение',exact:true}).click();
    await expect(page.getByTestId('compare-votes_accuracy')).toContainText('−25 п.п.');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.getByTestId('metric-comparison').scrollIntoViewIfNeeded();
    await page.screenshot({path:info.outputPath(`profile-comparison-${width}.png`),animations:'disabled'});
  });
}
