import './appStyles.ts';
import { createRoot } from 'react-dom/client';
import CustomEventsPanel from '../src/components/crm/CustomEventsPanel.tsx';
import PlayerCustomEventDetail from '../src/components/player/PlayerCustomEventDetail.tsx';
import { newYearProgramSeed } from '../src/shared/newYearProgram.ts';

const isCrm = new URLSearchParams(location.search).get('mode') === 'crm';
const program = newYearProgramSeed.map((item, index) => ({
  ...item,
  ...(item.link ? {} : {
    playerLimit: index === 0 ? 8 : 10,
    spectatorLimit: 12,
    description: 'Пример описания конкурса. Можно записаться игроком или посмотреть игру из зала.',
  }),
}));
const day = `${new Date().getUTCFullYear() + 1}-12-25`;
const event = {
  id: 'corporate-layout-preview', title: 'Новогодний корпоратив 2LA Noire',
  description: 'Праздничная программа клуба: конкурсы, команды и обмен подарками.',
  starts_at: `${day}T16:00:00Z`, ends_at: `${day}T20:00:00Z`,
  signup_deadline: `${day}T15:00:00Z`, venue: 'Тестовая площадка',
  participant_limit: 24, participant_count: 7, price_rub: 0,
  registration_open: 1, registration_status: 'registered', allow_guest: 1,
  guest_count: 1, status: 'published', visibility: 'everyone',
  announce_telegram_channel: 1,
};
const alice = { id: 'a', nickname: 'Алиса из команды Зелёных' };
const boris = { id: 'b', nickname: 'Борис с длинным ником' };
const manage = {
  program, eventRoster: [{ ...alice, guest_count: 0 }, { ...boris, guest_count: 1 }],
  choices: [
    { activity_id: program[0].id, player_id: alice.id, nickname: alice.nickname, role: 'player' },
    { activity_id: program[0].id, player_id: boris.id, nickname: boris.nickname, role: 'spectator' },
  ],
  santa: { participants: [alice], notParticipating: [boris] },
};
const detail = {
  ...event,
  registration_roster: [{ nickname: alice.nickname, guest_count: 0 }, { nickname: boris.nickname, guest_count: 1 }],
  program: program.map((item, index) => ({
    ...item, playerCount: index === 0 ? 2 : 0, spectatorCount: index === 0 ? 3 : 0,
    myRole: index === 0 ? 'player' : null,
  })),
};
const api = '/api/custom-events';
window.fetch = async (input) => {
  const path = new URL(input instanceof Request ? input.url : String(input), location.origin).pathname;
  if (path === `${api}/manage`) return Response.json([event]);
  if (path === `${api}/${event.id}/program/manage`) return Response.json(manage);
  if (path === `${api}/${event.id}`) return Response.json(detail);
  return Response.json({ error: 'Неизвестный путь тестовой страницы' }, { status: 404 });
};
createRoot(document.getElementById('root')!).render(isCrm
  ? <main className="mx-auto max-w-[780px] space-y-3 px-3 py-4"><CustomEventsPanel /></main>
  : <PlayerCustomEventDetail eventId={event.id} onBack={() => {}} onSaved={() => {}} />);
