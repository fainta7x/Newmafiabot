import {expect,test} from '@playwright/test';
import {auditScreen} from './support/layoutAudit.mjs';
for(const [width,height] of [[360,640],[390,844],[1366,768]]) test(`Lightweight company search ${width}x${height}`,async({page},info)=>{
 await page.setViewportSize({width,height});
 await page.goto('/e2e/player-cabinet.html?lfgPreview=1&route='+encodeURIComponent('/player/club'));
 const panel=page.getByTestId('player-lfg');
 await panel.getByRole('button',{name:/Ищу активность сегодня/}).click();
 const active=panel.getByRole('switch');await expect(active).toHaveAttribute('aria-checked','false');await active.click();await expect(active).toHaveAttribute('aria-checked','true');
 const tag=panel.getByLabel('Интересы').getByRole('button',{name:'Покер',exact:true});await tag.click();await expect(tag).toHaveAttribute('aria-pressed','true');
 await panel.getByLabel('Фильтр интересов').getByRole('button',{name:'Покер',exact:true}).click();
 await panel.getByRole('button',{name:'Собрать компанию · Покер'}).click();const invite=panel.getByRole('button',{name:'Пригласить Учебный игрок'});await expect(invite).toBeVisible();
 await invite.scrollIntoViewIfNeeded();await expect.poll(()=>page.evaluate(auditScreen)).toEqual([]);await page.screenshot({path:info.outputPath(`lfg-company-${width}.png`),animations:'disabled'});
 await invite.click();await expect(panel.getByText('Ждём ответ: Учебный игрок')).toBeVisible();await expect(invite).toHaveCount(0);
});
