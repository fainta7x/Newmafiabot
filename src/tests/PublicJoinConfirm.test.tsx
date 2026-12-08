/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PublicJoinView } from '../components/public/PublicJoinView.vk-direct.tsx';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const slot = (n: number, selected = false) => ({
  id: `s${n}`, slot_number: n, starts_at: `2026-10-02T1${7 + n}:00:00Z`, ends_at: `2026-10-02T1${8 + n}:00:00Z`,
  price: 100, target_players: 11, registered_count: 3, selected, participants: [],
});
const plan = (selected: string[]) => ({
  event: { price_per_game: 100, assembled: false, assembled_slots: 0, required_slots: 2, required_players_per_slot: 11 },
  slots: [slot(1, selected.includes('s1')), slot(2, selected.includes('s2'))],
  selection: { slot_ids: selected, games: selected.length, total: selected.length * 100 },
});
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

describe('VK join page', () => {
  it('saves games only after «Записаться», and then lets the player change them', async () => {
    const posts: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/join-state')) return json({ vk_authenticated: true, authenticated: true, player: { nickname: 'Чагин' } });
      if (url.endsWith('/slots') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        posts.push(body);
        return json(plan(body.slot_ids));
      }
      if (url.endsWith('/slots')) return json(plan([]));
      return json({ id: 'ev', title: 'Игровой вечер', starts_at: '2026-10-02T18:00:00Z', venue: 'Суп с Котом', default_price: 100 });
    }));
    render(<PublicJoinView eveningId="ev" />);

    fireEvent.click(await screen.findByRole('button', { name: /Игра 1/ }));
    expect(posts).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: /Записаться · 1 игр/ }));
    await waitFor(() => expect(posts).toEqual([{ slot_ids: ['s1'] }]));
    expect(await screen.findByText(/Готово, запись есть!/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Игра 2/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить изменения' }));
    await waitFor(() => expect(posts).toEqual([{ slot_ids: ['s1'] }, { slot_ids: ['s1', 's2'] }]));
  });
});


it('shows the one-time rating entry before saving a changed two-game selection', async () => {
  const posts: unknown[] = [];
  const ratingPlan = () => ({ ...plan([]), event: { ...plan([]).event, format: 'RATING', price_per_game: 650 }, pricing: { casual_game: 100, casual_cap: 400, novice_game: 200, novice_cap: null, rating_entry: 650 } });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') posts.push(JSON.parse(String(init.body)));
    if (url.endsWith('/join-state')) return json({ vk_authenticated: true, authenticated: true, player: { nickname: 'Игрок' } });
    if (url.endsWith('/slots')) return json(ratingPlan());
    return json({ id: 'rating', title: 'Рейтинг', format: 'RATING', starts_at: '2026-11-06T18:00:00Z' });
  }));
  render(<PublicJoinView eveningId="rating" />);
  fireEvent.click(await screen.findByRole('button', { name: /Игра 1/ }));
  fireEvent.click(screen.getByRole('button', { name: /Игра 2/ }));
  expect(screen.getByLabelText('Предварительная стоимость').textContent).toBe('650 ₽');
  expect(posts).toEqual([]);
});


it.each([
  {tier:'regular',label:'Постоянный тариф',game:100,cap:400},
  {tier:'sometimes',label:'Тариф «Хожу иногда»',game:100,cap:500},
  {tier:'stopped',label:'Тариф «Давно не был»',game:200,cap:800},
])('shows the server’s $tier tariff and uses its cap in public self-service', async ({tier,label,game,cap}) => {
  const personalPlan={
    ...plan([]),
    event:{...plan([]).event,format:'CASUAL',price_per_game:game,max_evening_price:cap},
    pricing:{casual_game:game,casual_cap:cap,sometimes_cap:500,stopped_game:200,stopped_cap:800,novice_game:200,novice_cap:null,rating_entry:500},
    personal_price:{tier,game,cap,regular_cap:400,sometimes_cap:500,stopped_game:200,stopped_cap:800},
    slots:Array.from({length:6},(_,index)=>({...slot(index+1),price:game})),
  };
  vi.stubGlobal('fetch',vi.fn(async (url:string)=>{
    if(url.endsWith('/join-state'))return json({vk_authenticated:true,authenticated:true,player:{nickname:'Тестовый игрок'}});
    if(url.endsWith('/slots'))return json(personalPlan);
    return json({id:'ev',title:'Тестовый клубный вечер',format:'CASUAL',starts_at:'2026-10-02T18:00:00Z',default_price:100});
  }));
  render(<PublicJoinView eveningId="ev"/>);
  const card=await screen.findByTestId('price-depends-on-activity');
  expect(card.textContent).toContain(`${label}: ${game} ₽ за игру, не больше ${cap} ₽ за вечер`);
  expect(card.textContent).toContain('0–2 пропуска — не больше 400 ₽');
  expect(card.textContent).toContain('3–7 — не больше 500 ₽');
  expect(card.textContent).toContain('от 8 — 200 ₽ за игру, не больше 800 ₽');
  expect(card.textContent).toContain('Для игроков из другого города всегда действует постоянный тариф, независимо от числа пропусков.');
  expect(card.textContent).toContain('Продление оплачивают отдельно только участники игр продления.');
  for(let n=1;n<=2;n++)fireEvent.click(screen.getByRole('button',{name:new RegExp('Игра '+n+'(?:\\D|$)')}));
  expect(screen.getByLabelText('Предварительная стоимость').textContent).toBe(2*game+' ₽');
  for(let n=3;n<=6;n++)fireEvent.click(screen.getByRole('button',{name:new RegExp('Игра '+n+'(?:\\D|$)')}));
  expect(screen.getByLabelText('Предварительная стоимость').textContent).toBe(cap+' ₽');
});
