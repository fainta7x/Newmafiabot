import {build} from 'vite';
import {build as esbuild} from 'esbuild';
import {cp,mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
const root=process.cwd(), output=path.join(root,'temp/table-display-pilot');
const pages=['e2e/live-game.html','e2e/table-display.html'];
const bootstrap='src/lib/uiPreviewProductionBootstrap.ts';
await build({configFile:path.join(root,'vite.config.ts'),publicDir:false,plugins:[{name:'pilot-bootstrap',transformIndexHtml(){return [{tag:'script',attrs:{type:'module',src:`/${bootstrap}`},injectTo:'head-prepend'}];}}],build:{outDir:output,emptyOutDir:true,sourcemap:false,manifest:true,rolldownOptions:{input:[...pages,bootstrap].map(p=>path.join(root,p))}}});
await cp(path.join(root,'public/assets/deal'),path.join(output,'assets/deal'),{recursive:true});
const manifest=JSON.parse(await readFile(path.join(output,'.vite/manifest.json'),'utf8'));
const bootstrapAsset=manifest[bootstrap]?.file;if(!bootstrapAsset)throw Error('bootstrap');
const csp="default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'";
for(const page of pages){const out=path.join(output,page);let html=(await readFile(out,'utf8')).replace(/<link\b[^>]*href=["']https?:\/\/[^>]*>/gi,'');html=html.replace(`/${bootstrap}`,`/${bootstrapAsset}`).replace('<head>','<head>\n<meta http-equiv="Content-Security-Policy" content="'+csp+'">');await writeFile(out,html);}
await esbuild({entryPoints:['scripts/tableDisplayPilotServer.ts'],bundle:true,platform:'node',format:'esm',target:'node18',outfile:path.join(output,'pilot.mjs')});
await mkdir(output,{recursive:true});
await writeFile(path.join(output,'START-local.cmd'),'@echo off\r\nchcp 65001 > nul\r\ncd /d "%~dp0"\r\nnode pilot.mjs\r\npause\r\n');
await writeFile(path.join(output,'START-lan.cmd'),'@echo off\r\nchcp 65001 > nul\r\ncd /d "%~dp0"\r\nnode pilot.mjs --lan\r\npause\r\n');
await writeFile(path.join(output,'README.txt'),`2LA Mafia — тест удалённого судьи (только вымышленные игроки).\n\n1. Распакуйте архив целиком. Требуется Node.js 18+ (установленный на ПК).\n2. На одном компьютере запустите START-local.cmd. Скопируйте ссылку судьи из окна консоли и откройте в Chrome. Не закрывайте консоль.\n3. В игре нажмите значок монитора «Экран стола · тест» → Подключить экран → Открыть экран. Разместите два окна рядом.\n4. На экране стола до игры по желанию выберите русский голос, прослушайте его, при желании выберите свой локальный музыкальный аудиофайл и нажмите «Включить голос и звук». Файл никуда не отправляется.\n5. В окне судьи закройте настройки. Подтвердите состав, начните виртуальную раздачу. При выборе карты она появляется на столе, кнопка «Повторить карту на экране» служит для повтора. Дальше ведите тестовую игру. Когда судья выбирает проверенного, ответ появляется автоматически; кнопка повторяет его. Фазы автоматически озвучиваются, а таймер речи показывается.\n6. Для отдельного планшета/ПК в одной локальной сети вместо START-local запустите START-lan.cmd (только в доверенной сети). Используйте локальную сетевую ссылку из консоли на ПК судьи, затем откройте приватную ссылку экрана на другом устройстве. Этот тестовый сервер не предназначен для интернета.\n\nЭто независимая репетиция: игра и роли вымышленные, база/Эло/оплаты не затрагиваются. Не используйте для действующего вечера. Видео и микрофон пока через отдельный согласованный видеозвонок. Секреты не показываются на публичном OBS.\nЧтобы остановить — Ctrl+C в консоли.\n`);
console.log('Pilot built:',output);
