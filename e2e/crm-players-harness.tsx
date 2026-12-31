import ReactDOM from 'react-dom/client';
import { Calendar, Menu, RefreshCw, Users } from 'lucide-react';
import { api } from '../src/lib/api.ts';
import { AppConfirmHost } from '../src/components/ui/AppConfirmHost.tsx';
import PlayersHubCRM from '../src/components/crm/PlayersHubCRM.tsx';
import './appStyles.ts';

const futureStart = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
const now = new Date().toISOString();

const evening = {
  id: 'evening-friday',
  title: 'Пятничный клубный вечер',
  starts_at: futureStart,
  timezone: 'Europe/Moscow',
  format: 'CASUAL',
  status: 'published',
  default_price: 100,
  venue: 'Суп с Котом',
  notes: '',
} as any;

const players = [
  { id: 'bogdan', nickname: 'Богдан', full_name: 'Богдан С.', contact_status: 'normal', days_since_last_visit: 4, open_tasks_count: 1, attendance_count: 8, avatar_updated_at: null, game_level: 'club', club_role: 'member', judge_level: 'none', organizer_player_access: true , telegram_linked: true, bot_blocked_at: '2026-11-15T10:00:00Z' },
  { id: 'kinder', nickname: 'Киндер', full_name: null, contact_status: 'normal', days_since_last_visit: 6, open_tasks_count: 0, attendance_count: 3, avatar_updated_at: null, game_level: 'novice', club_role: 'member', judge_level: 'none', organizer_player_access: false },
  { id: 'pristan', nickname: 'Пристань', full_name: null, contact_status: 'normal', days_since_last_visit: 9, open_tasks_count: 0, attendance_count: 12, avatar_updated_at: null, game_level: 'tournament', club_role: 'team', judge_level: 'host', organizer_player_access: false },
  { id: 'matroskina', nickname: 'Матроскина', full_name: 'Анна', contact_status: 'normal', days_since_last_visit: 32, open_tasks_count: 0, attendance_count: 5, avatar_updated_at: null, game_level: 'club', club_role: 'member', judge_level: 'none', organizer_player_access: false },
  { id: 'vid', nickname: 'Вид', full_name: null, contact_status: 'paused', days_since_last_visit: 18, open_tasks_count: 0, attendance_count: 7, avatar_updated_at: null, game_level: 'club', club_role: 'guest', judge_level: 'none', organizer_player_access: false },
  { id: 'longname', nickname: 'Очень длинный никнейм игрока который должен переноситься без горизонтального скролла', full_name: 'Очень длинное имя игрока для проверки мобильной карточки', contact_status: 'normal', days_since_last_visit: 2, open_tasks_count: 0, attendance_count: 4, avatar_updated_at: null, game_level: 'club', club_role: 'member', judge_level: 'none', organizer_player_access: false },
] as any[];

const baseDetails = {
  phone: null,
  telegram_user_id: null,
  source: 'club',
  notes: null,
  contact_status: 'normal',
  engagement_stage: 'regular',
  calculated_stage: 'regular',
  club_role: 'member',
  judge_level: 'none',
  organizer_player_access: false,
  preferred_format: 'Клубный',
  referred_by: null,
  attendance_count: 3,
  no_show_count: 0,
  tokens: 0,
  elo: 1000,
  elo_seed: 1000,
  last_visit: new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString(),
  do_not_invite_until: null,
  pause_reason: null,
  gameStats: { totalGames: 8, wins: 4, winRate: 50, roleCounts: { citizen: 4, sheriff: 1, mafia: 2, don: 1 }, bestMoves: 0, firstKilled: 0, zeroRoundVoted: 0 },
  stats: { attendanceCount: 3 },
  nextTask: null,
  tasks: [],
  activities: [],
  eveningHistory: [],
  futureBookings: [],
  clubGames: [],
  tournamentGames: [],
  tournaments: [],
  tournamentAwards: [],
  awardTournaments: [],
  awardStats: { firstPlaces: 0, secondPlaces: 0, thirdPlaces: 0, nominations: 0 },
  achievements: null,
};

const bogdanDetails = {
  ...baseDetails,
  id: 'bogdan',
  nickname: 'Богдан',
  full_name: 'Богдан С.',
  telegram_username: 'bogdan_mafia',
  telegram_user_id: '777',
  notes: 'Предпочитает заранее понимать, во сколько его первая игра.',
  game_level: 'club',
  organizer_player_access: true,
  attendance_count: 8,
  tokens: 120,
  elo: 1042,
  last_visit: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString(),
  gameStats: { totalGames: 21, wins: 11, winRate: 52, roleCounts: { citizen: 12, sheriff: 3, mafia: 4, don: 2 }, bestMoves: 2, firstKilled: 1, zeroRoundVoted: 0 },
  stats: { attendanceCount: 8 },
  nextTask: { id: 'task-1', title: 'Уточнить время приезда', status: 'open', due_at: futureStart, created_at: now },
  tasks: [
    { id: 'task-1', title: 'Уточнить время приезда', status: 'open', due_at: futureStart, created_at: now },
    { id: 'task-0', title: 'Отправить правила клуба', status: 'done', due_at: null, created_at: now, completed_at: now },
  ],
  activities: [
    { id: 'a1', type: 'contact', outcome: 'answered', description: 'Подтвердил, что будет в пятницу', occurred_at: now, created_at: now },
    { id: 'a2', type: 'invite', outcome: 'sent', description: 'Получил личный анонс', occurred_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(), created_at: now },
  ],
  eveningHistory: [
    { id: 'eh1', evening_id: 'old-evening', evening_title: 'Клубный вечер', evening_date: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(), registration_status: 'going', arrival_status: 'arrived', created_at: now },
  ],
  futureBookings: [
    { id: 'booking-1', evening_id: evening.id, registration_status: 'going', arrival_status: 'on_time', created_at: now },
  ],
} as any;

const kinderDetails = {
  ...baseDetails,
  id: 'kinder',
  nickname: 'Киндер',
  full_name: null,
  telegram_username: 'kinder_mafia',
  game_level: 'novice',
} as any;

const longNameDetails = {
  ...baseDetails,
  id: 'longname',
  nickname: 'Очень длинный никнейм игрока который должен переноситься без горизонтального скролла',
  full_name: 'Очень длинное имя игрока для проверки мобильной карточки',
  telegram_username: 'long_mobile_player',
  notes: 'Длинная служебная заметка для проверки переноса текста в узкой карточке без обрезания кнопок и появления горизонтального скролла.',
  game_level: 'club',
} as any;

const detailsById: Record<string, any> = { bogdan: bogdanDetails, kinder: kinderDetails, longname: longNameDetails };

api.getPlayers = async () => players as any;
api.getPlayer = async (id: string) => detailsById[id] || { ...baseDetails, ...players.find((player) => player.id === id) } as any;

globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const url = new URL(raw, window.location.origin);
  const method = String(init?.method || 'GET').toUpperCase();

  // VIP block of the player card (owner, 2026-11-03): only with ?vip=1, otherwise the owner-only API refuses as for a helper.
  if (url.pathname.startsWith('/api/admin/vip-probability-rules')) {
    const vip = new URLSearchParams(window.location.search).get('vip') === '1';
    const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (!vip) return reply({ error: 'Настройки доступны только организатору клуба' }, 403);
    if (url.pathname.endsWith('/game-quotas')) return reply({ quotas: [{ playerId: 'bogdan', wholeEvening: true, maxSuccessfulGames: null }] });
    if (method === 'GET') return reply({ rules: [
      { id: 'v1', playerId: 'bogdan', kind: 'role', role: 'sheriff', otherPlayerId: null, percent: 50, enabled: true },
      { id: 'v2', playerId: 'bogdan', kind: 'same_color', role: null, otherPlayerId: 'pristan', percent: 70, enabled: true },
      { id: 'v3', playerId: 'bogdan', kind: 'different_color', role: null, otherPlayerId: 'kinder', percent: 30, enabled: false },
    ] });
    return reply({ ok: true });
  }
  if (/^\/api\/crm\/leads\/[^/]+\/booking-link$/.test(url.pathname) && method === 'POST') return new Response(JSON.stringify({ url: 'https://2lamafia.ru/igry/#booking=' + 'a'.repeat(43) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  // «Лиды» (owner, 2026-11-16): three leads at different stages and one open novice evening.
  if (url.pathname === '/api/crm/leads' && method === 'GET') {
    const soon = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const lead = (id: string, nickname: string, extra: Record<string, unknown>) => ({ player_id: id, nickname, contact_kind: 'vk', contact_value: `https://vk.com/${id}`, source: 'vk', source_label: 'Пост ВКонтакте',
      referred_by: null, added_by: 'crm', created_at: new Date(Date.now() - 2 * 3_600_000).toISOString(), status: 'active', recall_count: 0, evening: null, stage: 'new', last_visit_at: null, message: `Привет, ${nickname}!`, ...extra });
    return new Response(JSON.stringify({ evenings: [{ id: 'novice-1', starts_at: soon, title: 'Вечер новичков' }], leads: [
      lead('ivan_k', 'Иван', { evening: { id: 'novice-1', starts_at: soon }, stage: 'booked' }),
      lead('marina_s', 'Марина Длиннофамильная', { contact_kind: 'telegram', contact_value: '@marina_s', source: 'site', source_label: 'Сайт', stage: 'written' }),
      lead('oleg', 'Олег', { contact_kind: 'phone', contact_value: '+79101112233', source: 'friend', source_label: 'Привёл знакомый', referred_by: 'Богданчик', stage: 'came', last_visit_at: new Date(Date.now() - 2 * 86_400_000).toISOString() }),
      lead('anna', 'Анна', { status: 'recall', recall_count: 1 }),
    ] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (url.pathname === '/api/crm/curses' && method === 'GET') return new Response(JSON.stringify({ until: '2026-11-26T16:00:00Z' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  if (url.pathname.includes('/tokens')) {
    return new Response(JSON.stringify({ player_id: url.pathname.split('/')[3] || 'bogdan', balance: 120, ledger: { items: [], total: 0, limit: 5, offset: 0 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }

  const organizerAccessMatch = url.pathname.match(/^\/api\/players\/([^/]+)\/organizer-access$/);
  if (method === 'PATCH' && organizerAccessMatch) {
    const playerId = decodeURIComponent(organizerAccessMatch[1]);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const enabled = Boolean(body.enabled);
    if (detailsById[playerId]) detailsById[playerId].organizer_player_access = enabled;
    const row = players.find((player) => player.id === playerId);
    if (row) row.organizer_player_access = enabled;
    return new Response(JSON.stringify({ player_id: playerId, organizer_player_access: enabled }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }

  const playerMatch = url.pathname.match(/^\/api\/players\/([^/]+)$/);
  if (method === 'GET' && playerMatch) {
    const playerId = decodeURIComponent(playerMatch[1]);
    return new Response(JSON.stringify(detailsById[playerId] || { ...baseDetails, ...players.find((player) => player.id === playerId) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }

  if (method === 'PATCH' && url.pathname === '/api/players/kinder/club-flat-fee') {
    const patch = JSON.parse(String(init?.body || '{}'));
    document.body.dataset.savedFlatFee = String(patch.club_flat_fee);
    document.body.dataset.flatFeeWrites = String(Number(document.body.dataset.flatFeeWrites || '0') + 1);
    return new Response(JSON.stringify({ success: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }

  if (method === 'PATCH' && playerMatch) {
    const playerId = decodeURIComponent(playerMatch[1]);
    if (document.body.dataset.failNextPlayerPatch === '1') {
      delete document.body.dataset.failNextPlayerPatch;
      return new Response(JSON.stringify({ error: 'Тестовая ошибка валидации' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    }
    const patch = init?.body ? JSON.parse(String(init.body)) : {};
    if (detailsById[playerId]) Object.assign(detailsById[playerId], patch);
    const row = players.find((player) => player.id === playerId);
    if (row) Object.assign(row, patch);
    return new Response(JSON.stringify(detailsById[playerId] || { id: playerId, ...patch }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }

  if (method === 'POST' && url.pathname === `/api/evenings/${evening.id}/participants/bulk`) {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    document.body.dataset.signupPlayer = String(body.player_ids?.[0] || '');
    document.body.dataset.signupStatus = String(body.registration_status || '');
    return new Response(JSON.stringify({ success: true, addedCount: 1, skippedCount: 0, waitlistCount: 0, participants: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }

  return new Response(JSON.stringify({ error: 'E2E route not mocked' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
};

const nav = [
  { id: 'overview', label: 'Сегодня', icon: RefreshCw },
  { id: 'evenings', label: 'События', icon: Calendar },
  { id: 'players', label: 'Игроки', icon: Users },
  { id: 'more', label: 'Ещё', icon: Menu },
];

function Harness() {
  return (
    <div className="crm-premium relative mx-auto min-h-screen w-full max-w-[430px] lg:max-w-6xl overflow-x-hidden bg-[#090a0d] font-sans text-white">
      <main className="px-3 pb-28 pt-3">
        <PlayersHubCRM
          evenings={[evening]}
          onOpenEvening={(id) => { document.body.dataset.openEvening = id; }}
          onCrmChanged={() => undefined}
        />
      </main>

      <nav className="organizer-bottom-nav glass-nav fixed bottom-0 left-0 right-0 z-40 grid min-h-[64px] h-[calc(64px+env(safe-area-inset-bottom))] grid-cols-4 border-t border-border-soft pb-safe sm:hidden">
        {nav.map((item) => {
          const Icon = item.icon;
          const active = item.id === 'players';
          return (
            <button key={item.id} data-testid={`crm-nav-${item.id}`} type="button" className={`organizer-bottom-nav__item relative flex min-h-[48px] min-w-0 flex-col items-center justify-center px-1 ${active ? 'organizer-bottom-nav__item--active' : ''}`}>
              <Icon className={`h-[21px] w-[21px] ${active ? 'text-accent' : 'text-text-muted'}`} />
              <span className={`mt-1 max-w-full truncate text-[11px] leading-none ${active ? 'font-bold text-text-primary' : 'font-medium text-text-muted'}`}>{item.label}</span>
              {active ? <span className="absolute top-1 h-0.5 w-5 rounded-full bg-accent" /> : null}
            </button>
          );
        })}
      </nav>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(<><Harness /><AppConfirmHost /></>);
