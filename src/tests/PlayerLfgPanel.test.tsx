/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PlayerLfgPanel from '../components/player/PlayerLfgPanel.tsx';
import type { LfgSnapshot } from '../shared/lfg.ts';
const base=():LfgSnapshot=>({day:'2026-12-30',self:{active:false,tags:[],format:'any',note:''},candidates:[{player_id:'friend',nickname:'Учебный игрок',active:true,tags:['poker'],format:'online',note:'Свободен после восьми'}],companies:[],invitations:[]});
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

describe('lightweight LFG in the player list',()=>{
 it('opts in, chooses interest and creates company, invite only after explicit click',async()=>{
   let data=base();const writes:string[]=[];
   const fetcher=vi.fn(async (url:string,init?:RequestInit)=>{if(init?.method==='PUT'){writes.push(url);data={...data,self:JSON.parse(String(init.body))};}if(url.endsWith('/companies')&&init?.method==='POST'){writes.push(url);data={...data,companies:[{id:'one',owner_id:'me',owner_nickname:'Я',tag:'poker',format:'any',invites:[]}]};}if(url.endsWith('/invite')){writes.push(url);data={...data,companies:[{...data.companies[0],invites:[{player_id:'friend',nickname:'Учебный игрок',state:'pending'}]}]};}return json(data);});vi.stubGlobal('fetch',fetcher);
   render(<PlayerLfgPanel selfId="me"/>);fireEvent.click(screen.getByRole('button',{name:/Ищу активность сегодня/}));const toggle=await screen.findByRole('switch');expect(toggle.getAttribute('aria-checked')).toBe('false');fireEvent.click(toggle);
   await waitFor(()=>expect(toggle.getAttribute('aria-checked')).toBe('true'));
   fireEvent.click(within(screen.getByLabelText('Интересы')).getByRole('button',{name:'Покер'}));await waitFor(()=>expect(within(screen.getByLabelText('Интересы')).getByRole('button',{name:'Покер'}).getAttribute('aria-pressed')).toBe('true'));
   fireEvent.click(within(screen.getByLabelText('Фильтр интересов')).getByRole('button',{name:'Покер'}));fireEvent.click(screen.getByRole('button',{name:'Собрать компанию · Покер'}));const invite=await screen.findByRole('button',{name:'Пригласить Учебный игрок'});expect(writes.filter(w=>w.endsWith('/invite'))).toHaveLength(0);
   fireEvent.click(invite);await screen.findByText('Ждём ответ: Учебный игрок');expect(writes.filter(w=>w.endsWith('/invite'))).toHaveLength(1);
 });
 it('displays an incoming invitation and accepts explicitly',async()=>{
   let data=base();data={...data,self:{active:true,tags:['poker'],format:'any',note:''},invitations:[{company_id:'group',owner_nickname:'Тестовый организатор',tag:'poker',format:'online'}]};const writes:string[]=[];
   vi.stubGlobal('fetch',vi.fn(async(_url:string,init?:RequestInit)=>{if(init?.method==='POST'){writes.push(String(init.body));data={...data,invitations:[],companies:[{id:'group',owner_id:'other',owner_nickname:'Тестовый организатор',tag:'poker',format:'online',invites:[{player_id:'me',nickname:'Я',state:'accepted'}]}]};}return json(data);}));
   render(<PlayerLfgPanel selfId="me"/>);fireEvent.click(screen.getByRole('button',{name:/Ищу активность сегодня/}));fireEvent.click(await screen.findByRole('button',{name:'Принять'}));await screen.findByRole('button',{name:'Выйти'});expect(writes).toEqual(['{"action":"accept"}']);
 });
 it('does not present malformed/failed response as no players, retries and retains confirmed state',async()=>{
   let failures=2;vi.stubGlobal('fetch',vi.fn(async()=>failures-->0?new Response('<html>error</html>',{status:200}):json(base())));
   render(<PlayerLfgPanel selfId="me"/>);fireEvent.click(screen.getByRole('button',{name:/Ищу активность сегодня/}));await screen.findByRole('alert');expect(screen.queryByText('В этой выборке пока никто не ищет компанию.')).toBeNull();
   fireEvent.click(screen.getByRole('button',{name:'Повторить'}));await screen.findByText('Учебный игрок');expect(screen.queryByRole('alert')).toBeNull();
 });
});
