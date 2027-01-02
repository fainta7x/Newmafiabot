// @vitest-environment jsdom
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import EveningDateChoicePanel from '../components/crm/EveningDateChoicePanel.tsx';
vi.mock('../components/ui/MobileSheet.tsx',()=>({default:({open,children,footer}:any)=>open?<div>{children}{footer}</div>:null}));
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
const date=(offset:number)=>new Date(Date.now()+offset*86400000).toLocaleDateString('sv-SE',{timeZone:'Europe/Moscow'});
describe('date choice organizer panel',()=>{
 it('prepares, explicitly publishes, shows both lists, and transfers only on selected event',async()=>{
  const first_date=date(3),second_date=date(5);const c={id:'synthetic-choice',first_date,second_date,status:'draft'};
  const post={text:'Синтетический пост',reply_markup:{inline_keyboard:[[{text:'Первая дата'},{text:'Вторая дата'}],[{text:'Могу в оба дня'}]]}};
  const fresh={...c,post,votes:[],counts:{first:0,second:0,both:0}};
  const opened={...fresh,status:'open',votes:[{player_id:'p1',nickname:'Тестовый игрок',answer:3}],counts:{first:1,second:1,both:1}};
  const f=vi.fn(async(url:string,init?:RequestInit)=>{
   if(url.endsWith('/publish'))return Response.json(opened);
   if(url.endsWith('/resolve'))return Response.json({...opened,status:'resolved',chosen_evening_id:'evening2',added:1,skipped:[]});
   if(url.endsWith('/synthetic-choice'))return Response.json(fresh);
   if(init?.method==='POST')return Response.json(c);
   return Response.json([]);
  });vi.stubGlobal('fetch',f);
  const event={id:'evening2',title:'Тестовый вечер',status:'published',format:'CASUAL',starts_at:`${second_date}T21:00:00+03:00`};const onOpen=vi.fn();
  render(<EveningDateChoicePanel evenings={[event as any]} onOpenEvening={onOpen}/>);
  fireEvent.click(screen.getByText('Выбрать дату вечера · общий пост'));await waitFor(()=>expect(f).toHaveBeenCalled());
  fireEvent.change(screen.getByLabelText('Первая дата'),{target:{value:first_date}});fireEvent.change(screen.getByLabelText('Вторая дата'),{target:{value:second_date}});
  fireEvent.click(screen.getByText('Подготовить пост'));await screen.findByText('Синтетический пост');
  expect(f.mock.calls.some(([url])=>url.endsWith('/publish'))).toBe(false);expect(screen.getByText('Могу в оба дня')).toBeTruthy();
  fireEvent.click(screen.getByText('Опубликовать один пост в Telegram'));await screen.findByText('Оба дня: 1. Один игрок учитывается один раз на каждую подходящую дату.');
  expect(screen.getAllByText('Тестовый игрок · оба дня')).toHaveLength(2);
  fireEvent.change(screen.getByLabelText('Выбранный вечер'),{target:{value:'evening2'}});fireEvent.click(screen.getByText('Подтвердить и записать игроков'));
  await screen.findByText(/Добавлено игроков: 1/);expect(f.mock.calls.find(([url])=>url.endsWith('/resolve'))?.[1]?.body).toBe(JSON.stringify({evening_id:'evening2'}));
  fireEvent.click(screen.getByText('Открыть выбранный вечер'));expect(onOpen).toHaveBeenCalledWith('evening2');
 });
});
