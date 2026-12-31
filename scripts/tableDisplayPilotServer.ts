// A standalone, synthetic-data pilot. No production API, database or credentials.
// Bundled separately and shipped with the two preview pages. Launch --lan only
// if the owner expressly wants to use a second device on their local network.
import {createServer,type IncomingMessage,type ServerResponse} from 'node:http';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {readFile,stat} from 'node:fs/promises';
import {networkInterfaces} from 'node:os';
import {extname,resolve,dirname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {TableDisplayHub} from '../src/server/services/tableDisplayService.ts';
const root=dirname(fileURLToPath(import.meta.url));
const hub=new TableDisplayHub();const pass=randomBytes(32).toString('base64url');
const port=4176, lan=process.argv.includes('--lan');
const constantTime=(input:string,expected:string)=>input.length===expected.length&&timingSafeEqual(Buffer.from(input),Buffer.from(expected));
const json=(res:ServerResponse,status:number,value:unknown)=>{res.statusCode=status;res.setHeader('content-type','application/json; charset=utf-8');res.end(JSON.stringify(value));};
const body=async(req:IncomingMessage)=>{const chunks:Buffer[]=[];let size=0;for await(const chunk of req){const buffer=Buffer.from(chunk);size+=buffer.length;if(size>4096)throw Error('large body');chunks.push(buffer);}return JSON.parse(Buffer.concat(chunks).toString()||'{}');};
const types:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.webp':'image/webp','.jpg':'image/jpeg','.woff':'font/woff','.woff2':'font/woff2','.ico':'image/x-icon'};
const server=createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');
 try{
  const url=new URL(req.url||'/','http://localhost');const path=url.pathname;
  if(path==='/pilot-api/display'&&req.method==='GET'){const frame=hub.read(String(req.headers['x-table-display-key']||''));return json(res,frame?200:404,frame||{error:'Экран не подключён'});}
  if(path==='/pilot-api/display/ack'&&req.method==='POST'){const {seq}=await body(req);const ok=hub.ack(String(req.headers['x-table-display-key']||''),seq);return json(res,ok?200:404,{ok});}
  if(path.startsWith('/pilot-api/table-display')){
   if(!constantTime(String(req.headers['x-pilot-judge-key']||''),pass))return json(res,401,{error:'Откройте ссылку судьи из консоли'});
   const controller=String(req.headers['x-table-controller-key']||''),gameId=1,actor='pilot';
   if(path==='/pilot-api/table-display/pair'&&req.method==='POST')return json(res,200,hub.pair(gameId,actor));
   if(path==='/pilot-api/table-display'&&req.method==='GET'){const result=hub.status(gameId,actor,controller);return json(res,result?200:404,result||{error:'Пара не создана'});}
   if(path==='/pilot-api/table-display'&&req.method==='PUT'){const {seq,signal}=await body(req);const result=hub.publish(gameId,actor,controller,seq,signal);return json(res,result.status==='ok'?200:result.status==='invalid'?400:409,result.status==='ok'?{ok:true,seq:result.frame.seq}:{error:result.status==='offline'?'Экран не отвечает':'Сигнал отклонён'});}
   if(path==='/pilot-api/table-display'&&req.method==='DELETE'){const ok=hub.revoke(gameId,actor,controller);return json(res,ok?200:404,{ok});}
   return json(res,404,{error:'Нет команды'});
  }
  if(req.method!=='GET'||path.startsWith('/api/'))return json(res,404,{error:'Тестовая версия: реального API нет'});
  const target=resolve(root,'.'+decodeURIComponent(path==='/'?'/e2e/live-game.html':path));
  if(!target.startsWith(root+sep)||!types[extname(target)]||!(await stat(target)).isFile())return json(res,404,{error:'Файл не найден'});
  res.setHeader('content-type',types[extname(target)]);res.end(await readFile(target));
 }catch{return json(res,404,{error:'Запрос недоступен'});}
});
server.listen(port,lan?'0.0.0.0':'127.0.0.1',()=>{
 console.log('2LA Mafia — ТЕСТОВЫЙ УДАЛЁННЫЙ СУДЬЯ. Никаких реальных данных.');
 const suffix=`:${port}/e2e/live-game.html?pilot=1#judge=${pass}`;
 console.log(`Ссылка судьи (откройте в Chrome):\nhttp://127.0.0.1${suffix}`);
 if(lan){for(const entries of Object.values(networkInterfaces()))for(const ip of entries||[])if(ip.family==='IPv4'&&!ip.internal)console.log(`Локальная сеть: http://${ip.address}${suffix}\nОткройте её на ПК судьи, тогда ссылка экрана будет доступна планшету в том же Wi-Fi.`);}
 console.log('Не публикуйте приватные ссылки. Для завершения Ctrl+C.');
});
