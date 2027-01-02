import ReactDOM from 'react-dom/client';
import { useState } from 'react';
import EveningTelegramCard from '../src/components/crm/EveningTelegramCard.tsx';
import EveningStartTimeEditor from '../src/components/crm/EveningStartTimeEditor.tsx';
import { EveningsList } from '../src/components/crm/EveningsList.tsx';
import type { GameEvening } from '../src/lib/api.ts';
import './appStyles.ts';

const atOffset = (days: number, hour = 20) => {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  date.setHours(hour, 0, 0, 0);
  return date.toISOString();
};

const regularEvenings = [
  {
    id: 'draft',
    title: 'Старый черновик вечера',
    starts_at: atOffset(-10),
    timezone: 'Europe/Moscow',
    venue: 'Суп с Котом',
    format: 'CASUAL',
    status: 'draft',
    capacity: 10,
    default_price: 100,
    created_at: atOffset(-12),
    updated_at: atOffset(-10),
    registered_count: 6,
    attended_count: 0,
    total_revenue: 0,
  },
  {
    id: 'active',
    title: 'Рейтинговый вечер',
    starts_at: atOffset(-1),
    timezone: 'Europe/Moscow',
    venue: 'Суп с Котом',
    format: 'RATING',
    status: 'active',
    capacity: 10,
    default_price: 100,
    created_at: atOffset(-14),
    updated_at: atOffset(0),
    registered_count: 12,
    attended_count: 10,
    total_revenue: 3200,
  },
  {
    id: 'planned',
    title: 'Вечер для новичков',
    starts_at: atOffset(2),
    timezone: 'Europe/Moscow',
    venue: 'Суп с Котом',
    format: 'NOVICE',
    status: 'published',
    capacity: 10,
    default_price: 100,
    created_at: atOffset(-3),
    updated_at: atOffset(-1),
    registered_count: 8,
    attended_count: 0,
    total_revenue: 0,
  },
  {
    id: 'later',
    title: 'Клубный вечер на следующей неделе',
    starts_at: atOffset(9),
    timezone: 'Europe/Moscow',
    venue: 'Суп с Котом',
    format: 'CASUAL',
    status: 'published',
    capacity: 10,
    default_price: 100,
    created_at: atOffset(-2),
    updated_at: atOffset(-1),
    registered_count: 4,
    attended_count: 0,
    total_revenue: 0,
  },
  {
    id: 'completed',
    title: 'Прошлый клубный вечер',
    starts_at: atOffset(-14),
    timezone: 'Europe/Moscow',
    venue: 'Суп с Котом',
    format: 'CASUAL',
    status: 'completed',
    capacity: 10,
    default_price: 100,
    created_at: atOffset(-20),
    updated_at: atOffset(-13),
    registered_count: 11,
    attended_count: 10,
    total_revenue: 3800,
  },
] as unknown as GameEvening[];

const activeEvening = regularEvenings.find((evening) => evening.id === 'active')!;
const plannedEvening = regularEvenings.find((evening) => evening.id === 'planned')!;
const laterEvening = regularEvenings.find((evening) => evening.id === 'later')!;
const completedEvening = regularEvenings.find((evening) => evening.id === 'completed')!;
const edgeEvenings: GameEvening[] = [
  activeEvening,
  {
    ...activeEvening,
    id: 'active-old',
    title: 'Незакрытый предыдущий вечер',
    starts_at: atOffset(-4),
  },
  {
    ...plannedEvening,
    id: 'overdue',
    title: 'Сегодняшний вечер ожидает запуска',
    starts_at: atOffset(-2),
  },
  plannedEvening,
  laterEvening,
  completedEvening,
];

const evenings = new URLSearchParams(window.location.search).get('scenario') === 'edge'
  ? edgeEvenings
  : regularEvenings;

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

let movedStart='2026-12-04T20:00:00+03:00';
let notice: any=null;
const scenario=new URLSearchParams(window.location.search).get('scenario');
const rescheduleScenario=scenario==='reschedule';
const adoptionScenario=scenario==='telegram-adoption';
let adopted=false;
let dateChoiceFixture:any=null;
globalThis.fetch = async (input: RequestInfo | URL,init?:RequestInit) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const url = new URL(raw, window.location.origin);
  if (scenario==='date-choice' && url.pathname.startsWith('/api/evening-date-choices')) {
    if (url.pathname==='/api/evening-date-choices' && init?.method==='POST') {
      const body=JSON.parse(String(init.body));
      dateChoiceFixture={id:'synthetic-date-choice',...body,status:'draft',votes:[],counts:{first:0,second:0,both:0},post:{text:'Тестовый сбор на две даты',reply_markup:{inline_keyboard:[[{text:new Date(`${body.first_date}T12:00:00Z`).toLocaleDateString('ru-RU',{day:'numeric',month:'long',timeZone:'UTC'})},{text:new Date(`${body.second_date}T12:00:00Z`).toLocaleDateString('ru-RU',{day:'numeric',month:'long',timeZone:'UTC'})}],[{text:'Могу в оба дня'}]]}}};
      return jsonResponse(dateChoiceFixture);
    }
    if (url.pathname==='/api/evening-date-choices') return jsonResponse(dateChoiceFixture?[dateChoiceFixture]:[]);
    if (!dateChoiceFixture) return jsonResponse({error:'Сбор отсутствует'},404);
    if (url.pathname.endsWith('/publish') && init?.method==='POST') {
      document.body.dataset.dateChoicePublished='1';
      dateChoiceFixture={...dateChoiceFixture,status:'open',votes:[{player_id:'p1',nickname:'Синтетический игрок',answer:3}],counts:{first:1,second:1,both:1}};
    }
    if (url.pathname.endsWith('/resolve') && init?.method==='POST') {
      const body=JSON.parse(String(init.body));if(body.evening_id!=='later')return jsonResponse({error:'Unexpected fixture event'},400);
      dateChoiceFixture={...dateChoiceFixture,status:'resolved',chosen_evening_id:'later',added:1,skipped:[]};
    }
    return jsonResponse(dateChoiceFixture);
  }
  if (adoptionScenario) {
    if (url.pathname === '/api/telegram-settings/evenings/telegram-adoption') {
      return jsonResponse({
        canonical_format: 'CASUAL',
        desired_destination_ids: ['club'],
        can_adopt_club_post: !adopted,
        destinations: [{ id: 'club', name: 'Основной клуб', active: true, configured: true,
          published: adopted, message_id: adopted ? 345678 : null }],
      });
    }
    if (url.pathname === '/api/evenings/telegram-adoption/recruitment-state') {
      return jsonResponse({ underfilled_slots: [], can_recruit: false });
    }
    if (url.pathname === '/api/telegram-settings/actions/adopt-club-post/telegram-adoption' && init?.method === 'POST') {
      const body=JSON.parse(String(init.body));
      document.body.dataset.adoptionBody=JSON.stringify(body);
      if (body.message_url !== 'https://t.me/c/1234567890/23456/345678' || body.first_game_time !== '20:00') return jsonResponse({ error: 'Unexpected fixture message' }, 400);
      adopted=true;
      return jsonResponse({ success: true, message_id: 345678, first_game_time: body.first_game_time });
    }
    return jsonResponse({ error: 'Unexpected adoption route' }, 404);
  }
  if (rescheduleScenario && url.pathname.endsWith('/reschedule-notice')) return jsonResponse({notice});
  if (rescheduleScenario && url.pathname.endsWith('/slots')) {
    if (init?.method==='PUT') {
      const body=JSON.parse(String(init.body)); document.body.dataset.rescheduleBody=JSON.stringify(body); movedStart=body.starts_at;
      notice={telegram_status:body.publish_reschedule_post?'published':'skipped',vk_status:body.publish_reschedule_post?'published':'skipped',personal_status:'queued',retry_available:true};
    }
    return jsonResponse({event:{slot_count:6,slot_duration_minutes:60,price_per_game:100,starts_at:movedStart,ends_at:null},slots:[],reschedule:{unmatched:[]}});
  }
  if (url.pathname === '/api/tournaments') return jsonResponse([]);
  return jsonResponse({ error: 'E2E route not mocked' }, 404);
};

function RescheduleScenario(){const [startsAt,setStartsAt]=useState(movedStart);return <div className="rounded-xl bg-surface-1 p-3"><EveningStartTimeEditor eveningId="reschedule" status="published" startsAt={startsAt} onMoved={event=>setStartsAt(event.starts_at)}/></div>}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <main className="crm-premium min-h-screen bg-[#090a0d] px-3 pb-8 pt-3 text-white">
    <div className="mx-auto w-full max-w-[430px]">
      {adoptionScenario ? <EveningTelegramCard eveningId="telegram-adoption" embedded /> : rescheduleScenario ? <RescheduleScenario/> : <EveningsList
        evenings={evenings}
        eveningsFooter={<div>Свои события</div>}
        onOpenEvening={(id) => { document.body.dataset.openEvening = id; }}
        onCreateEvening={async () => undefined}
      />}
    </div>
  </main>,
);
