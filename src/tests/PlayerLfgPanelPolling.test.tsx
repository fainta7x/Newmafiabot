/** @vitest-environment jsdom */
import express from 'express';
import request from 'supertest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {createDatabaseConnection,type DatabaseWrapper} from '../db/index.ts';
import {generatePlayerSessionToken} from '../server/auth.ts';
import playerLfgRoutes from '../server/routes/playerLfgRoutes.ts';
import PlayerLfgPanel from '../components/player/PlayerLfgPanel.tsx';
let db:DatabaseWrapper|undefined;
afterEach(()=>{cleanup();delete (document as unknown as {visibilityState?:string}).visibilityState;vi.restoreAllMocks();vi.unstubAllGlobals();vi.useRealTimers();db?.sqlite.close();db=undefined;});
const setup=async()=>{
 vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-12-30T12:00:00Z'));
 db=createDatabaseConnection(':memory:',{isolatedTest:true});
 const now=new Date().toISOString();
 for(const [id,nickname]of [['sender','Учебный организатор'],['recipient','Учебный игрок']])
  await db.run('INSERT INTO players (id,nickname,created_at,updated_at) VALUES (?,?,?,?)',[id,nickname,now,now]);
 const app=express();app.use(express.json());app.use((req,_res,next)=>{
  const id=String(req.header('x-test-player')||'');
  req.cookies=id?{player_token:generatePlayerSessionToken(id)}:{};req.db=db!;next();
 });app.use('/api/player',playerLfgRoutes);
 const call=(id:string,path:string,method='GET',body?:object)=>{
  const r=method==='POST'?request(app).post(path):method==='PUT'?request(app).put(path):request(app).get(path);
  const a=r.set('x-test-player',id);return body===undefined?a:a.send(body);
 };
 let timeTick:(()=>void)|null=null;
 const actualInterval=window.setInterval.bind(window),actualClear=window.clearInterval.bind(window);
 vi.spyOn(window,'setInterval').mockImplementation((handler,timeout,...args)=>{
  if(timeout===30_000&&typeof handler==='function'){timeTick=()=>{handler(...args)};return 909 as unknown as ReturnType<typeof window.setInterval>;}
  return actualInterval(handler,timeout,...args) as unknown as ReturnType<typeof window.setInterval>;
 });
 vi.spyOn(window,'clearInterval').mockImplementation(handle=>{if(handle===909)timeTick=null;else actualClear(handle)});
 const fetcher=vi.fn(async(url:string,init?:RequestInit)=>{
  const result=await call('recipient',url,init?.method??'GET',init?.body===undefined?undefined:JSON.parse(String(init.body)));
  return new Response(JSON.stringify(result.body),{status:result.status,headers:{'Content-Type':'application/json'}});
 });vi.stubGlobal('fetch',fetcher);
 const status=(id:string,active:boolean)=>call(id,'/api/player/lfg/status','PUT',{active,tags:active?['poker']:[],format:'online',note:''});
 return {call,status,fetcher,activePolling:()=>timeTick!==null,tick:()=>timeTick?.()};
};
describe('collapsed company panel visibility and polling',()=>{
 it('active recipient sees incoming online poker invitation while collapsed, then accepts explicitly',async()=>{
  const f=await setup();expect((await f.status('sender',true)).status).toBe(200);expect((await f.status('recipient',true)).status).toBe(200);
  render(<PlayerLfgPanel selfId="recipient"/>);
  const title=await screen.findByText('Статус включён');expect(title).toBeTruthy();
  const header=screen.getByRole('button',{name:/Ищу активность сегодня/});expect(header.getAttribute('aria-expanded')).toBe('false');
  const group=(await f.call('sender','/api/player/lfg/companies','POST',{tag:'poker',format:'online'})).body.companies[0].id;
  expect((await f.call('sender',`/api/player/lfg/companies/${group}/invite`,'POST',{player_id:'recipient'})).status).toBe(200);
  // No interaction in recipient UI: the existing 30-second refresh must update
  // the collapsed badge, otherwise the new invitation is effectively invisible.
  expect(f.activePolling()).toBe(true);
  const getCount=f.fetcher.mock.calls.length;
  Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
  await act(async()=>{f.tick()});
  expect(f.fetcher.mock.calls.length).toBe(getCount);
  // Returning from another app on the phone updates immediately, not 30s later.
  Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});
  await act(async()=>{document.dispatchEvent(new Event('visibilitychange'))});
  await screen.findByText(/Приглашения: 1/);expect(header.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(header);await screen.findByText('Учебный организатор приглашает: Покер · Онлайн');
  fireEvent.click(screen.getByRole('button',{name:'Принять'}));await screen.findByRole('button',{name:'Выйти'});
  const sender=(await f.call('sender','/api/player/lfg')).body;
  expect(sender.companies[0].invites).toEqual([{player_id:'recipient',nickname:'Учебный игрок',state:'accepted'}]);
  expect(f.fetcher.mock.calls.filter(([,a])=>a?.method==='POST')).toHaveLength(1);
 });
 it('does not poll inactive collapsed panel, stops after midnight',async()=>{
  const f=await setup();render(<PlayerLfgPanel selfId="recipient"/>);await screen.findByText('0 ищут компанию');
  expect(f.activePolling()).toBe(false);fireEvent.click(screen.getByRole('button',{name:/Ищу активность сегодня/}));
  const toggle=await screen.findByRole('switch');fireEvent.click(toggle);await waitFor(()=>expect(toggle.getAttribute('aria-checked')).toBe('true'));
  const header=screen.getByRole('button',{name:/Ищу активность сегодня/});fireEvent.click(header);expect(f.activePolling()).toBe(true);
  vi.setSystemTime(new Date('2026-12-30T21:00:00Z'));
  await act(async()=>{f.tick()});await screen.findByText('0 ищут компанию');await waitFor(()=>expect(f.activePolling()).toBe(false));
 });
});
