import {expect,test} from '@playwright/test';
import {writeFileSync,copyFileSync} from 'node:fs';
import {auditScreen} from './support/layoutAudit.mjs';
const before=process.env.RESULTS_CAPTURE==='before';
for(const[width,height]of [[360,640],[390,844],[1366,768],[1440,900]])test(`Results context at ${width}x${height}`,async({page},info)=>{
  test.setTimeout(60_000);await page.setViewportSize({width,height});
  const check=async(name,capture=false)=>{
    await page.evaluate(()=>document.fonts.ready);
    const findings=await page.evaluate(auditScreen);
    if(!before)expect(findings,name).toEqual([]);
    else writeFileSync(info.outputPath(`${name}-findings.json`),JSON.stringify(findings,null,2));
    const path=info.outputPath(`${name}-${width}.png`);await page.screenshot({path,animations:'disabled'});
    if(capture&&width===390&&process.env.RESULTS_CAPTURE)copyFileSync(path,new URL(`../../docs/reviews/2026-10-28-results-context/${before?'before':'after'}-${name}.png`,import.meta.url));
  };
  await page.goto('/e2e/player-profile.html?results-context=1');
  await page.getByRole('button',{name:'Карьера',exact:true}).click();
  await page.getByRole('button',{name:'Elo',exact:true}).click();
  await page.getByLabel('Формат вечера',{exact:true}).selectOption('RATING');
  await expect(page.locator('.profile-elo')).toContainText('Рейтинговый');
  if(!before){await expect(page.getByTestId('elo-chart-endpoints')).toContainText('1550');await expect(page.getByTestId('elo-chart-endpoints')).toContainText('1500');await expect(page.getByTestId('elo-history-count')).toHaveText('Показано: 8 из 9 · сначала новые');}
  await page.locator('.profile-elo-content > section').first().scrollIntoViewIfNeeded();await check('elo',true);
  const event=page.locator('.elo-event-list > div').filter({hasText:'№4'}).getByRole('button').first();await event.click();
  if(!before){await expect(event).toContainText('Поражение');await expect(event).toContainText('+5');}
  await check('elo-outcome');
  await page.getByRole('button',{name:'Все 9',exact:true}).click();
  if(!before)await expect(page.getByTestId('elo-history-count')).toHaveText('Показано: 9 из 9 · сначала новые');
  await check('elo-all');
  await page.getByRole('button',{name:'Игры',exact:true}).click();
  if(!before)await expect(page.getByTestId('profile-game-range')).toHaveText('Игры 1–15 из 18 · сначала новые');
  await page.getByText('Дополнительные фильтры',{exact:true}).evaluate(el=>el.scrollIntoView({block:'start'}));await check('games',true);
  await page.getByRole('button',{name:'Дальше',exact:true}).click();
  await expect(page.locator('.profile-game-list > article')).toHaveCount(3);
  if(!before)await expect(page.getByTestId('profile-game-range')).toHaveText('Игры 16–18 из 18 · сначала новые');
  await check('games-page-2');
  await page.getByText('Дополнительные фильтры',{exact:true}).click();
  await page.getByLabel('Роль',{exact:true}).selectOption('mafia');
  await expect(page.locator('.profile-game-list > article')).toHaveCount(0);
  if(!before)await expect(page.getByTestId('profile-game-range')).toHaveText('Найдено игр: 0');
  await check('games-empty');
  await page.goto('/e2e/player-cabinet.html?community=1&route='+encodeURIComponent('/player/seasons/history'));
  await expect(page.getByLabel('Выбрать лигу')).toHaveValue('demo-past');
  await expect(page.getByRole('region',{name:'Мой результат в сезоне'})).toContainText('2 победы из 4 игр');await check('archive',true);
  await page.getByLabel('Выбрать лигу').selectOption('demo-season');
  await expect(page.getByRole('region',{name:'Мой результат в сезоне'})).toContainText('6 побед из 10 игр');await check('current-season');
  await page.getByRole('button',{name:'Показать места 6–10',exact:true}).click();
  await expect(page.getByText('Показаны места 1–10. Участников в сезоне: 21.',{exact:true})).toBeVisible();await check('current-season-more');
});


// Reproduce identical match rows opening different existing protocol keys.
// All fixtures are synthetic; no production requests or contact information.
const historyBaseline=process.env.PLAYER_HISTORY_BASELINE==='1';
for(const[width,height]of [[360,640],[390,844],[1366,768],[1440,900],[1920,889],[1920,1089]]) test(`${historyBaseline?'baseline match numbers':'distinct match numbers'} at ${width}x${height}`,async({page},info)=>{
  test.setTimeout(60_000);
  await page.setViewportSize({width,height});
  const go=()=>page.goto('/e2e/player-cabinet.html?root=1&historyMatchFixture=1&route='+encodeURIComponent('/player/club/history'));
  await go();
  const matches=page.getByRole('button',{name:/Игровой вечер — 4 декабря/});
  await expect(matches).toHaveCount(2);
  const first=matches.nth(0),second=matches.nth(1);
  await page.evaluate(async()=>{await document.fonts.ready;});
  await first.evaluate(el=>el.scrollIntoView({block:'center',inline:'nearest'}));
  await page.screenshot({path:info.outputPath(`recent-matches-${historyBaseline?'before':'after'}-${width}x${height}.png`),animations:'disabled'});
  if(historyBaseline)return;
  await expect(first).toContainText('Игра №51');
  await expect(second).toContainText('Игра №50');
  await expect(first).toHaveAccessibleName(/Игра №51.*Игровой вечер/);
  await expect(second).toHaveAccessibleName(/Игра №50.*Игровой вечер/);
  const region=page.getByRole('region',{name:'Последние матчи'});
  const rows=region.getByRole('button');
  await expect(rows).toHaveCount(5);
  for(const [index,row] of (await rows.all()).entries()){
    // Audit each row in the usable viewport, including fixed navigation and text overlap.
    await row.evaluate(el=>el.scrollIntoView({block:'center',inline:'nearest'}));
    await expect(row).toBeInViewport();
    await row.click({trial:true});
    expect(await page.evaluate(auditScreen),`match row ${index+1} at ${width}x${height}`).toEqual([]);
    const geometry=await row.evaluate(el=>{
      const r=el.getBoundingClientRect();
      const clipped=[...el.querySelectorAll('div,span')].some(n=>n.scrollWidth>n.clientWidth+1||n.scrollHeight>n.clientHeight+1);
      return {left:r.left,right:r.right,width:innerWidth,clipped};
    });
    expect(geometry.left).toBeGreaterThanOrEqual(0);
    expect(geometry.right).toBeLessThanOrEqual(geometry.width);
    expect(geometry.clipped).toBe(false);
  }
  for(const row of (await rows.all()).slice(2)){
    await expect(row).not.toContainText('Игра №');
    await expect(row).not.toHaveAccessibleName(/Игра №/);
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  for(const[index,number,key]of [[0,51,'club:synthetic-match-a'],[1,50,'club:synthetic-match-b']]){
    if(index)await go();
    // Tab traverses the actual adjacent native buttons in list order.
    await matches.nth(0).focus();
    await page.keyboard.press('Tab');
    await expect(matches.nth(1)).toBeFocused();
    if(index===0){await page.keyboard.press('Shift+Tab');await expect(matches.nth(0)).toBeFocused();}
    await page.keyboard.press('Enter');
    const full=page.getByRole('button',{name:'Открыть полный протокол ›',exact:true});
    await expect(full).toBeVisible();
    const spotlight=page.locator('section').filter({has:full});
    await expect(spotlight).toHaveCount(1);
    await expect(spotlight.getByText('Игра №'+number,{exact:true})).toBeVisible();
    await full.focus();await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp('/player/games/'+encodeURIComponent(key)+'$'));
    await expect(page.getByTestId('game-score-sheet')).toContainText('Итоговый бланк · №'+number);
    await page.screenshot({path:info.outputPath(`protocol-${number}-${width}x${height}.png`),animations:'disabled'});
  }
});
