import ReactDOM from 'react-dom/client';
import OrganizerCommandCenter from '../src/components/crm/OrganizerCommandCenter.tsx';
import './appStyles.ts';
import '../src/components/crm/crmOverviewCanonical.css';

const startsAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

const COMMAND_CENTER = {
  snapshot: {
    mode: 'active',
    evening: {
      id: 'e1',
      title: 'Пятничный клубный вечер',
      starts_at: startsAt,
      venue: 'Суп с Котом',
      format: 'CASUAL',
      status: 'published',
    },
    stats: {
      expected: 14,
      present: 10,
      pending_attendance: 0,
      no_show: 0,
      unpaid_count: 3,
      unpaid_amount: 900,
      games: 6,
      completed_games: 2,
      draft_games: 1,
      open_tasks: 4,
      ready_to_close: false,
    },
    current_game: null,
    suggested_lineup: Array.from({ length: 10 }, (_, index) => ({
      participant_id: `participant-${index + 1}`,
      player_id: `player-${index + 1}`,
      nickname: `Игрок ${index + 1}`,
      elo: 1500,
      response_status: 'going',
      attendance_status: 'attended',
      payment_status: 'paid',
      amount_due: 400,
      amount_paid: 400,
      play_count: 1,
      rotation_reason: index < 2 ? 'sat_out' : 'winner',
    })),
    roster: {
      expected: [],
      present: [],
      pending_attendance: [],
      unpaid: [],
    },
    attention: {
      communication: [],
      tasks: [],
    },
    blockers: [],
  },
  wrapup: null,
  generated_at: new Date().toISOString(),
};

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

const vkFixture = new URLSearchParams(location.search).has('vkPhotos');
let vkItems = [{ id:'test-new', title:'Тест новый пост', post_url:null, post_text:'Тестовый полный текст поста', created_at:'2026-12-08T10:00:00Z' }, { id:'test-old', title:'Тест старый пост', post_url:'https://vk.com/wall-1_2', post_text:null, created_at:'2026-12-08T09:00:00Z' }];
const testImage = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), x=>x.charCodeAt(0));
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const url = new URL(raw, window.location.origin);
  // `?unfinished=1`: a past game left in draft (owner, 2026-10-27: game №17 of 23.10).
  if (vkFixture && url.pathname === '/api/crm/vk-manual-photos') return jsonResponse({ items: vkItems });
  if (vkFixture && url.pathname.startsWith('/api/crm/vk-manual-photos/')) {
    const [,id,act] = url.pathname.match(/\/vk-manual-photos\/([^/]+)\/([^/]+)$/) || [];
    if (act === 'image') return new URLSearchParams(location.search).has('vkFailImage') ? jsonResponse({error:'Тест: картинка недоступна'},403) : new Response(testImage, {headers:{'Content-Type':'image/png'}});
    if (act === 'download-link' && init?.method === 'POST') return new URLSearchParams(location.search).has('vkFailLink') ? jsonResponse({error:'Тест: нет доступа к картинке'},403) : jsonResponse({path:'/api/crm/vk-manual-photo-file/' + 'a'.repeat(64),file_name:'vk-test.png'});
    if (act === 'done' && init?.method === 'POST') { vkItems = vkItems.filter(item=>item.id!==id); return jsonResponse({ok:true}); }
  }
  if (url.pathname === '/api/crm/publications/held') return jsonResponse({ items: [] });
  if (url.pathname === '/api/crm/command-center') return jsonResponse(new URLSearchParams(window.location.search).get('unfinished')
    ? { ...COMMAND_CENTER, unfinished_games: [{ id: 17, global_number: 17, evening: { id: 'e0', title: 'Спортивная мафия · пятница', starts_at: '2026-10-23T17:00:00.000Z' } }] }
    : COMMAND_CENTER);
  // `?home=1`: birthdays of the month and the folded «Дела» (owner, 2026-11-10).
  if (new URLSearchParams(window.location.search).get('home') === '1') {
    if (url.pathname === '/api/crm/birthdays') return jsonResponse({ window_days: 45, with_date: 11, total: 40, items: [
      { player_id: 'a', nickname: 'Алоэ', date_label: '10 ноября', days_left: 0 },
      { player_id: 'c', nickname: 'Чагин', date_label: '20 ноября', days_left: 10 },
      { player_id: 'd', nickname: 'Денди', date_label: '12 декабря', days_left: 32 }] });
    if (url.pathname === '/api/crm/agenda') return jsonResponse({ total: 3, snoozed: 0, counts: { now: 1, soon: 2 }, groups: { now: 'Срочно', soon: 'Скоро' }, errors: [], checked: null, items: [
      { id: 'check:unclosed:e1', group: 'now', title: 'Вечер прошёл, но не закрыт', why: 'Закройте вечер.', action: { type: 'evening', evening_id: 'e1', section: 'closeout' }, action_label: 'Закрыть вечер' },
      { id: 'check:a', group: 'soon', title: 'Кураторы: узнать, как дела · 2', why: 'Спроси, что сделано.' },
      { id: 'check:b', group: 'soon', title: 'Профили не заполнены · 22', why: 'Попроси дозаполнить профиль.' }] });
  }
  return jsonResponse({ error: 'E2E route not mocked' }, 404);
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <main className="crm-premium min-h-screen bg-[#090a0d] px-3 pb-8 pt-3 font-sans text-white">
    <div className="crm-overview-canonical mx-auto w-full max-w-[430px]">
      <OrganizerCommandCenter
        overview={null}
        onOpenEvening={(id) => { document.body.dataset.openEvening = id; }}
        onOpenEveningSection={(id, section) => { document.body.dataset.openSection = `${id}:${section}`; }}
        onOpenPlayer={() => undefined}
        onNavigateTab={() => undefined}
        onCreateEvening={() => undefined}
        onRefresh={async () => undefined}
      />
    </div>
  </main>,
);
