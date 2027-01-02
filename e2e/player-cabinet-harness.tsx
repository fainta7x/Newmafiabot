import {metricTableFixture,connectionContentFixture} from './community-content.fixture.ts';
import {structurePeriods,structurePeriodDetail,structureClubWorld,structurePulse} from './community-structure.fixture.ts';
import { resultsContextSeason } from './results-context.fixture.ts';
import App from '../src/App.tsx';
import { DEFAULT_EVENING_PRICES, clubTierPrice, isClubPriceTier, eveningSelectionPrice } from '../src/lib/eveningPrices.ts';
import { clubStoriesFixture } from './club-connection-stories.fixture.ts';
import ReactDOM from 'react-dom/client';
import { useEffect, useState } from 'react';
import { parsePlayerRoute, playerPathForSection } from '../src/lib/appNavigation.ts';
import PlayerCabinetShell from '../src/components/player/PlayerCabinetShell.tsx';
import AppErrorBoundary from '../src/components/ui/AppErrorBoundary.tsx';
import type { PlayerMeResponse } from '../src/types/player.ts';
import type { LfgSnapshot } from '../src/shared/lfg.ts';
import './appStyles.ts';
import {wordFixture} from './daily-word-fixture.ts';
import { emptyActionMetrics } from '../src/lib/gameActionFacts.ts';

const data: PlayerMeResponse = {
 player: { id: 'preview-player', nickname: 'Чагин', full_name: null, phone: null, telegram_username: null, elo: 1542, tokens: Number(new URLSearchParams(location.search).get('tokens') || 100), game_level: 'experienced', club_role: 'organizer', judge_level: 'judge', avatar_url: null },
 achievements: { earned: 0, total: 0, percentage: 0, categories: [] },
 games: { all: [], stats: { totalGames: 24, completedGames: 24, wins: 14, losses: 10, winRate: 58.3, clubGames: 24, tournamentGames: 0, redGames: 16, blackGames: 8, bestMoves: 2, firstKilled: 3, zeroRoundVoted: 0, lastGameAt: null, roleCounts: { citizen: 12, sheriff: 4, mafia: 5, don: 3, unknown: 0 } } },
 tournaments: { games: [], awards: [], award_stats: { firstPlaces: 0, secondPlaces: 0, thirdPlaces: 0, nominations: 0 }, completed_participations: [] },
};
const progressUxFixture = new URLSearchParams(location.search).has('progressUxFixture');
const voteEvidenceFixture = new URLSearchParams(location.search).has('voteEvidenceFixture');
const eloShortcutFixture = new URLSearchParams(location.search).has('eloShortcutFixture');
const comparisonShortcutFixture = new URLSearchParams(location.search).has('comparisonShortcutFixture');
if(progressUxFixture || voteEvidenceFixture || eloShortcutFixture || comparisonShortcutFixture) data.player.nickname='Тестовый игрок';
const voteShare = {count:1,total:2,percent:50};
const emptyShare = {count:0,total:0,percent:null};
const voteActions = emptyActionMetrics();
voteActions.votes.red = {red:1,black:1,sheriff:0,unknown:1};
const voteStats = {games:2,votesAsRed:voteShare,nominationsAsRed:emptyShare,bestMove:{count:0,averageBlack:null,withBlack:emptyShare},firstKilled:emptyShare,sheriffChecks:emptyShare,donChecks:emptyShare,actions:voteActions};
const voteRow = {gameId:'club:synthetic-match-a',gameKey:'club:synthetic-match-a',source:'club',date:'2026-12-05T00:00:00Z',ownRole:'sheriff',round:2,number:1,seq:4,targetSeat:2,targetRole:'mafia',critical:null,title:'Игровой вечер — 4 декабря',gameNumber:51};
const voteRows = [voteRow,{...voteRow,number:2,seq:7,targetSeat:3,targetRole:'citizen'},{...voteRow,gameId:'tournament:synthetic-vote-unknown',gameKey:null,source:'tournament',date:'2026-12-04T00:00:00Z',title:null,gameNumber:null,targetSeat:8,targetRole:null}];

const bookingSettingsFixture = new URLSearchParams(location.search).has('bookingSettingsFixture');
if (bookingSettingsFixture) data.player.nickname = 'Тестовый игрок';
// Dedicated density fixture: the real cabinet receives four complete, synthetic game rows.
if (new URLSearchParams(location.search).get('scenario') === 'compact') {
 data.games.all = ['citizen', 'sheriff', 'mafia', 'don'].map((role, index) => ({
  id: `club:g${index + 1}`, source: 'club', title: 'Клубный вечер', date: '2026-10-14T18:00:00Z', game_number: index + 1,
  role, status: 'completed', won: index % 2 === 0, seat_number: index + 1, judge_name: 'Кавасаки', table_name: 'Главный стол',
  judge_bonus: 0, protocol_bonus: 0, ci_points: 0, penalty_points: 0, disciplinary_penalty_points: 0,
  regular_fouls: 0, minor_technical_fouls: 0, major_technical_fouls: 0, best_move: index === 0, first_killed: index === 0, zero_round_voted: false,
 }));
}
const booking = new URLSearchParams(location.search).get('booking');
const rawTariff = new URLSearchParams(location.search).get('tariffFixture');
const tariffFixture = bookingSettingsFixture && !booking && isClubPriceTier(rawTariff) ? rawTariff : null;
const fixtureTierPrice = tariffFixture ? clubTierPrice(DEFAULT_EVENING_PRICES,tariffFixture) : null;
const fixturePolicy = fixtureTierPrice ? {...DEFAULT_EVENING_PRICES,casual_game:fixtureTierPrice.game,casual_cap:fixtureTierPrice.cap} : DEFAULT_EVENING_PRICES;
const next = new Date(Date.now() + 7 * 86400000).toISOString();
const evening = { id: 'preview-evening', title: 'Пятничный вечер клуба 2LA Noire', starts_at: next, venue: bookingSettingsFixture ? 'Тестовая площадка' : 'Суп с котом', format: booking === 'novice' ? 'NOVICE' : booking === 'rating' ? 'RATING' : 'CASUAL', status: 'published', default_price: 400 };
const personalEvening = { ...evening, response_status: 'late', participation: { response_status: 'late', registration_status: 'waitlist', attendance_status: 'pending', slot_numbers: [1, 3] } };
let paymentFailures = Number(new URLSearchParams(location.search).get('paymentFailures') || (new URLSearchParams(location.search).get('payments') === 'error' ? 1 : 0));
let overviewFailures = Number(new URLSearchParams(location.search).get('overviewFailures') || 0);
let slotFailures = Number(new URLSearchParams(location.search).get('slotFailures') || 0);
let saveFailures = Number(new URLSearchParams(location.search).get('saveFailures') || 0);
const eventSlots = (tariffFixture ? [18,19,20,21,22,23] : [18,19,20,21]).map((hour, index) => ({ id: `slot-${index + 1}`, slot_number: index + 1, starts_at: new Date(new Date(next).setHours(hour, 0, 0, 0)).toISOString(), registered_count: [11, 9, 7, 4, 2, 1][index], selected: index < 2 }));
const calendarEvent = { ...evening, event_type: 'evening', assembled: true, assembled_slots: 1, required_slots: 4, price_per_game: booking === 'rating' ? 500 : 100, slots: eventSlots };
const bookingSlots = (booking === 'novice' ? eventSlots.slice(0,2) : eventSlots).map((slot) => ({ ...slot, price: booking === 'novice' ? 200 : fixtureTierPrice?.game ?? 100, target_players: booking === 'novice' ? 8 : 10, registered_count: booking === 'novice' ? 8 : slot.registered_count, participants: [] }));
let slotPlan = {
 event: { ...evening, event_type: 'evening', assembled: true, assembled_slots: booking === 'novice' ? 2 : 1, required_slots: booking === 'novice' ? 2 : 4, required_players_per_slot: booking === 'novice' ? 8 : 10, judge: { id: 'judge-preview', nickname: 'Очень длинный ник ведущего вечера' }, price_per_game: booking === 'rating' ? 500 : booking === 'novice' ? 200 : fixtureTierPrice?.game ?? 100, max_evening_price: booking ? null : fixtureTierPrice?.cap ?? 400 },
 pricing: fixturePolicy, slots: bookingSlots,
 personal_price: tariffFixture && fixtureTierPrice ? {tier:tariffFixture,...fixtureTierPrice,regular_cap:400,sometimes_cap:500,stopped_game:200,stopped_cap:800} : bookingSettingsFixture && !booking ? { tier: 'regular', game: 100, cap: 400, regular_cap: 400, sometimes_cap: 500, stopped_game: 150, stopped_cap: 600 } : undefined,
 selection: { slot_ids: bookingSlots.filter(s=>s.selected).map(s=>s.id), games: 2, total: booking === 'rating' ? 500 : booking === 'novice' ? 400 : fixtureTierPrice ? 2*fixtureTierPrice.game : 200 },
};
const paymentData = {
 summary: { amount_due: 400, amount_paid: 200, outstanding: 200, historical_debt: 200, open: 1, closed: 2 },
 current: [{ participant_id: 'participant-preview', evening_id: evening.id, title: evening.title, starts_at: evening.starts_at, venue: evening.venue, evening_status: 'published', attendance_status: 'going', amount_due: 400, amount_paid: 200, outstanding: 200, payment_status: 'partial', updated_at: new Date().toISOString() }],
 history: [],
 free_evening_credits: 1,
 online_payment_available: false,
 online_payment: { available: false, provider: null, setup_required: true, purposes: [], token_packages: [], campaigns: [], recent_intents: [] },
};
const staleLive = new URLSearchParams(location.search).get('scenario') === 'stale-live';
const oldEvening = { ...calendarEvent, id: 'old-live-evening', title: 'Незакрытый клубный вечер', starts_at: new Date(Date.now() - 3 * 86400000).toISOString() };
const liveJourney = {
 phase: 'live',
 evening: staleLive ? oldEvening : { ...evening, id: 'live-preview-evening', starts_at: new Date().toISOString(), title: 'Игровой вечер 2LA Noire' },
 participation: { response_status: 'going', attendance_status: 'present', state: 'waiting', seat_number: null },
 score: staleLive ? { red: 3, black: 3, completed: 6, total_created: 6 } : { red: 2, black: 1, completed: 3, total_created: 4 },
 present_count: 14,
 current_game: staleLive ? null : { id: 4, game_key: 'preview-game-4', local_number: 4, global_number: 148, table_name: 'Главный стол', judge_name: 'Кавасаки', created_at: new Date().toISOString(), status: 'draft', winner_team: null, players: Array.from({ length: 10 }, (_, index) => ({ seat_number: index + 1, player_id: `player-${index + 1}`, nickname: ['Насон', 'Камсчастман', 'Кавасаки', 'Пристань', 'Знак', 'Чагин', 'Карагора', 'Дина', 'Гриня', 'Матроскина'][index] })) },
 recent_results: staleLive ? Array.from({ length: 6 }, (_, index) => ({ id: index + 1, game_key: `preview-game-${index + 1}`, local_number: index + 1, winner_team: index % 2 ? 'black' : 'red', table_name: 'Главный стол', judge_name: 'Кавасаки', self_played: true, self_won: index % 2 === 0 })) : [
  { id: 3, game_key: 'preview-game-3', local_number: 3, winner_team: 'red', table_name: 'Главный стол', judge_name: 'Кавасаки', self_played: true, self_won: true },
  { id: 2, game_key: 'preview-game-2', local_number: 2, winner_team: 'black', table_name: 'Главный стол', judge_name: 'Кавасаки', self_played: false, self_won: null },
 ],
 latest_self_game: { game_key: 'preview-game-3', local_number: 3, won: true },
};
const profileSummary = {
 player: { id: data.player.id, nickname: data.player.nickname, avatar_url: null, elo: 1542, ...(progressUxFixture?{rating_position:26}:{}) },
 stats: { games: 24, wins: 14, win_rate: 58, current_streak: 2, best_streak: 5, red: { games: 16, wins: 10, win_rate: 63 }, black: { games: 8, wins: 4, win_rate: 50 }, first_killed: 3, best_moves: 2, zero_round_voted: 0 },
 season: { label: 'Осень 2026', games: 9, wins: 6, win_rate: 67, place: progressUxFixture?12:3, total_players: 30 },
 recent_games: progressUxFixture?Array.from({length:4},(_,i)=>({id:`club:synthetic-${i}`,title:'Тестовая игра',date:'2026-12-01T18:00:00Z',game_number:i+1,role:'citizen',won:i%2===0})):[],
};
const NAMES = ['Насон', 'Кавасаки', 'Пристань', 'Знак', 'Чагин', 'Карагора', 'Дина', 'Гриня', 'Матроскина', 'Камсчастман'];
const rankingRows = NAMES.map((nickname, index) => ({ place: index + 1, player_id: nickname === 'Чагин' ? data.player.id : `p-${index}`, nickname, avatar_url: null, games: 12 - index, wins: 9 - Math.floor(index / 2), win_rate: 75 - index * 3 }));
const season = (key: string, label: string) => ({ key, label, games: 48, players: 21, ranking: rankingRows, viewer: { games: 9, wins: 6, win_rate: 67, place: 5 }, champion: rankingRows[0] });
const clubWorld = {
 viewer_id: data.player.id,
 season: season('2026-autumn', 'Осень 2026'),
 season_records: [{ label: 'Побед подряд', value: 6, player_id: 'p-0', nickname: 'Насон', avatar_url: null }, { label: 'Винрейт', value: 81, player_id: 'p-1', nickname: 'Кавасаки', avatar_url: null }],
 season_history: [season('2026-summer', 'Лето 2026'), season('2026-spring', 'Весна 2026')],
 hall_of_fame: [],
};
const pulse = {
 viewer_id: data.player.id,
 highlights: [{ player_id: 'p-0', nickname: 'Насон', avatar_url: '', type: 'win_streak', text: '4 победы подряд' }],
 power_ranking: rankingRows.map((row) => ({ ...row, avatar_url: '', streak: row.place === 1 ? 4 : 0, score: 90 - row.place * 4, movement: row.place % 3 === 0 ? -1 : 1 })),
 players_with_form: 10,
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
let followupVote:string|null=null;
// Opt-in contact-free history fixture. Keep it alive across the real App's navigation.
const historyMatchFixture = new URLSearchParams(location.search).has('historyMatchFixture');
if (historyMatchFixture) data.player.nickname = 'Тестовый игрок';
const syntheticMatchPlayers = Array.from({length:10},(_,i)=>({player_id:`test-match-player-${i}`,nickname:`Тестовый участник ${i+1}`,seat_number:i+1}));
const syntheticMatches = [
  {game_key:'club:synthetic-match-a',game_number:51},
  {game_key:'club:synthetic-match-b',game_number:50},
  {game_key:'club:synthetic-match-legacy',game_number:0},
  {game_key:'club:synthetic-match-unknown',game_number:null},
  {game_key:'club:synthetic-match-missing'},
].map((game,index)=>({...game,source:'club',event_id:'synthetic-evening',title:index<2?'Игровой вечер — 4 декабря':index===2?'Тестовый старый матч с длинным названием для проверки переноса строки':'Тестовый старый матч без номера',played_at:'2026-12-05T00:00:00.000Z',winner_team:'black',players:syntheticMatchPlayers}));

const lfgPreview = new URLSearchParams(location.search).has('lfgPreview');
if(lfgPreview) data.player.nickname='Тестовый игрок';
let lfgSnapshot:LfgSnapshot={day:'2026-12-30',self:{active:false,tags:[],format:'any',note:''},candidates:lfgPreview?[{player_id:'test-company-friend',nickname:'Учебный игрок',active:true,tags:['poker'],format:'online',note:'Свободен после восьми'}]:[],companies:[],invitations:[]};
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
 const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.origin);
 if(url.pathname==='/api/player/lfg')return json(lfgSnapshot);
 if(lfgPreview&&url.pathname==='/api/player/lfg/status'&&init?.method==='PUT'){lfgSnapshot={...lfgSnapshot,self:JSON.parse(String(init.body))};return json(lfgSnapshot);}
 if(lfgPreview&&url.pathname==='/api/player/lfg/companies'&&init?.method==='POST'){const {tag,format}=JSON.parse(String(init.body));lfgSnapshot={...lfgSnapshot,companies:[{id:'test-company',owner_id:data.player.id,owner_nickname:data.player.nickname,tag,format,invites:[]}]};return json(lfgSnapshot);}
 if(lfgPreview&&url.pathname==='/api/player/lfg/companies/test-company/invite'){lfgSnapshot={...lfgSnapshot,companies:[{...lfgSnapshot.companies[0],invites:[{player_id:'test-company-friend',nickname:'Учебный игрок',state:'pending'}]}]};return json(lfgSnapshot);}

 if(historyMatchFixture && url.pathname==='/api/player/stories') return json({viewer_id:data.player.id,evenings:[],recent_games:syntheticMatches,latest_evening:null});
 if((historyMatchFixture || voteEvidenceFixture || eloShortcutFixture) && url.pathname.startsWith('/api/player/games/')){
   const game=syntheticMatches.find(row=>row.game_key===decodeURIComponent(url.pathname.slice('/api/player/games/'.length)));
   if(game) return json({game:{id:game.game_key,source:game.source,title:game.title,date:game.played_at,game_number:game.game_number,format:'CASUAL',winner_team:game.winner_team,judge_name:'Тестовый ведущий',table_name:'Тестовый стол',elo_affected:false},protocol:{events:[],votes:[],shots:[],end_reason:'normal',replacement:null,judge_notes:null,first_killed:null,zero_round_voted:null,ppk_culprit:null},players:[]});
 }
 if(eloShortcutFixture && url.pathname==='/api/player/elo-journey'){
   const event={id:'club:synthetic-match-a',source:'club',date:'2026-12-05T00:00:00Z',title:'Игровой вечер — 4 декабря',game_number:51,team:'red',won:true,elo_before:1530,elo_after:1542,elo_delta:12,expected_percent:50,team_delta:10,personal_delta:2,explanation:{headline:'Синтетический расчёт Elo',details:['Учебный пример, не реальная игровая запись'],formula:'10 + 2 = 12'}};
   const outcome={expected_percent:50,elo_delta:10,team_delta:10,carry_modifier:1};
   return json({player:{id:data.player.id,nickname:data.player.nickname,elo:1542,seed:1530},summary:{games:1,current:1542,computed_current:1542,peak:1542,floor:1530,net:12,last_delta:12},preview:{basis:'Тестовый пример',red:{win:outcome,loss:{...outcome,elo_delta:-10}},black:{win:outcome,loss:{...outcome,elo_delta:-10}}},events:[event]});
 }
 if(url.pathname==='/api/player/daily-word')return json(wordFixture());
 if(new URLSearchParams(location.search).has('community')){
  if(url.pathname==='/api/player/rating-periods')return json(structurePeriods);
  if(url.pathname.startsWith('/api/player/rating-periods/'))return json(structurePeriodDetail(decodeURIComponent(url.pathname.split('/').pop()!)));
  if(url.pathname==='/api/player/club-world')return json(structureClubWorld(url.searchParams.get('period')));
  if(url.pathname==='/api/player/pulse')return json(structurePulse);
 }
 if (staleLive && /^\/api\/player\/games\/preview-game-[1-6]$/.test(url.pathname)) {
  const number = Number(url.pathname.split('-').pop());
  return json({ game: { id: `preview-game-${number}`, source: 'club', title: oldEvening.title, date: oldEvening.starts_at, game_number: number, format: 'CASUAL', winner_team: number % 2 ? 'red' : 'black', judge_name: 'Кавасаки', table_name: 'Главный стол', elo_affected: false }, protocol: { events: [], votes: [], shots: [], end_reason: 'normal', replacement: null, judge_notes: null, first_killed: null, zero_round_voted: null, ppk_culprit: null }, players: [] });
 }
 if (url.pathname === '/api/player/evenings/preview-evening/slots') {
  if (init?.method === 'PUT') {
   if (saveFailures-- > 0) return json({ error: 'Не удалось сохранить: нет связи' },503);
   const ids: string[] = JSON.parse(String(init.body)).slot_ids;
   const chosen = slotPlan.slots.filter(s => ids.includes(s.id));
   slotPlan = { ...slotPlan, selection: { slot_ids: ids, games: ids.length, total: eveningSelectionPrice(evening.format, chosen.map(s=>s.price), fixturePolicy) } };
   if (new URLSearchParams(location.search).get('slowSave')) await new Promise<void>(resolve => { (window as any).__releaseSlotSave = resolve; });
  } else if (slotFailures-- > 0) return json({ error: 'Не удалось загрузить игры: нет связи' },503);
  return json(slotPlan);
 }
 if (url.pathname === '/api/player/evenings/preview-evening/overview') {
  if (overviewFailures-- > 0) return json({ error: 'Не удалось загрузить вечер: нет связи' },503);
  return json({ evening, participation: { response_status: 'going', registration_status: 'confirmed', attendance_status: 'pending', can_change_selection: true }, roster: [], tables: [{ id: 'one', name: 'Основной стол', host_name: 'Ведущий', capacity: 10, players: [] }], games: [], score: { red: 0, black: 0, completed: 0, running: 0 } });
 }
 if(voteEvidenceFixture && url.pathname==='/api/player/profiles/preview-player/vote-evidence')return json({share:voteShare,unknown:1,votes:voteRows,filters:{period:url.searchParams.get('period')||'all',format:url.searchParams.get('format')||'all'}});
 if (url.pathname.endsWith('/summary') && url.pathname.startsWith('/api/player/profiles/')) {
  if(progressUxFixture || voteEvidenceFixture || comparisonShortcutFixture) return json({...profileSummary,...(voteEvidenceFixture?{viewer:{is_self:true,is_organizer:false},game_stats:voteStats}:{}),filters:{period:url.searchParams.get('period')||'all',format:url.searchParams.get('format')||'all',period_label:url.searchParams.get('period')==='recent10'?'Последние 10 игр':'Вся карьера',format_label:'Все форматы',seasons:[{key:'test-season',label:'Тестовый сезон',games:9}],formats:[{key:'CASUAL',label:'Клубный',games:24},{key:'RATING',label:'Рейтинговый',games:4}]}});
  return json(profileSummary);
 }
 if(progressUxFixture&&url.pathname.startsWith('/api/player/profiles/')&&url.pathname.endsWith('/games'))return json({games:profileSummary.recent_games,total:4});
 if(progressUxFixture&&url.pathname==='/api/player/insights'){
  const recent10={games:10,wins:6,win_rate:60},recent20={games:20,wins:11,win_rate:55};
  return json({player:profileSummary.player,performance:{career:{games:24,wins:14,win_rate:58},recent10,recent20,last30_days:recent10,red:recent10,black:recent10,roles:[],trend_vs_career:2},insights:[{kind:'synthetic',title:'Тестовая аналитика',text:'Только синтетические данные'}],opponents:{nemesis:[],comfortable:[]},social_graph:{center:{player_id:data.player.id,nickname:data.player.nickname,avatar_url:''},nodes:[]},elo_history:{source:'fixture',points:[]}});
 }
 if(progressUxFixture&&url.pathname==='/api/player/clocktower/rooms')return new URLSearchParams(location.search).has('roomsAvailable')?json({rooms:[]}):json({error:'Тестовый сервис недоступен'},503);
 if (url.pathname.endsWith('/birthday')) return json({});
 if (url.pathname.endsWith('/showcase')) return json({ awards: [], pinned_awards: [], history: [] });
 if(url.pathname==='/api/player/stories/past-1/vote'){followupVote=JSON.parse(String(init?.body||'{}')).nominee_player_id;return json({success:true});}
 if(url.pathname==='/api/player/stories/past-1/voting')return json({evening:{id:'past-1',title:'Вечер клуба'},round:new URLSearchParams(location.search).has('runoff')?1:0,voting_open:true,deadline:new Date(Date.now()+86400000).toISOString(),categories:['best_player'],nominees:[{player_id:'p1',nickname:'Александра с длинным никнеймом',avatar_url:'',categories:['best_player']},{player_id:'p2',nickname:'Богданчик',avatar_url:'',categories:['best_player']}],my_votes:followupVote?{best_player:followupVote}:{},results:followupVote?[{category:'best_player',nominee_player_id:followupVote,votes:1}]:[]});
 switch (url.pathname) {
  case '/api/auth/me': return json({ role: 'ORGANIZER', isOrganizer: true, linked: true });
  case '/api/player/me': return json(data);
  case '/api/rating/metrics/table': {
   const table=metricTableFixture(url.searchParams);
   if(!comparisonShortcutFixture)return json(table);
   const own=(p:any)=>p.player_id==='p1'?{...p,player_id:data.player.id,nickname:data.player.nickname,is_me:true}:p;
   const period=url.searchParams.get('period')||'all',format=url.searchParams.get('format')||'all';
   return json({...table,players:table.players.map(own),rows:table.rows.map(own),filters:{...table.filters,period,format,seasons:[{key:'test-season',label:'Тестовый сезон'}]},source:`${period==='all'?'Всё время':'Тестовый сезон'} · ${format==='RATING'?'Рейтинговый':'Все форматы'}`});
  }
  case '/api/rating/metrics': {
   const key=url.searchParams.get('metric')||'wins';
   const metrics=[{key:'wins',label:'Победы',group:'Победы'},{key:'win_rate',label:'Винрейт',group:'Победы'},{key:'elo_gain',label:'Прирост Elo',group:'Elo'},{key:'fed_avg_place',label:'Среднее место на турнирах федерации',group:'Федерация'}];
   const current=metrics.find(item=>item.key===key)||metrics[0];
   return json({metric:{...current,unit:key==='elo_gain'?'elo':key.startsWith('fed_')?'decimal':'count',lowerIsBetter:key.startsWith('fed_'),hint:key.startsWith('fed_')?'Среднее место в опубликованных итогах GoMafia':'Подтверждённые результаты выбранных игр'},metrics,filters:{period:'all',format:'all',period_label:'Всё время',format_label:'Все форматы',seasons:[],formats:[]},games_in_scope:12,total:40,rows:[{rank:1,player_id:'p1',nickname:'Александра с длинным никнеймом',value:8,value_text:key==='elo_gain'?'+8':'8',games:key.startsWith('fed_')?3:12,sample_text:key.startsWith('fed_')?'3 турнира':null,is_me:false}],me:null});
  }
  case '/api/rating/roles': return json({role:{key:url.searchParams.get('role')||'don',label:'Дон',hint:'Результаты по выбранной роли',columns:[]},roles:[{key:'don',label:'Дон'},{key:'mafia',label:'Мафия'},{key:'sheriff',label:'Шериф'},{key:'citizen',label:'Мирный'}],games_in_scope:12,total:40,rows:[{player_id:'p1',nickname:'Александра с длинным никнеймом',games:12,wins:8,win_rate:67,figures:{},is_me:false}]});
  case '/api/player/news': return json({ news: [{ id: 'news-1', published_at: new Date().toISOString(), text: 'В пятницу встречаемся за игровым столом. Выберите удобные игры заранее — это поможет собрать состав и начать вовремя.' }] });
  case '/api/player/novice': return json({ player: { club_stage: 'CLUB', game_level: 'club' }, applications: [], free_visits_remaining: 0, can_self_register: true });
  case '/api/player/profile-completeness': return json({ completeness: { percentage: 100, complete: true, missing_fields: [], important_missing_fields: [], next_missing_field: null, fields: {} } });
  case '/api/player/music-library/player-slots': return json({ slots: [{ slot: 1, entry: null }, { slot: 2, entry: null }] });
  case '/api/player/profile-settings': return json({ player: data.player });
  case '/api/player/notification-preferences': return json({ preferred_channel: 'auto', personal_enabled: true, available_channels: ['telegram'], effective_channel: 'telegram', channel_status: { telegram: { linked: true, available: true }, vk: { linked: false, available: false } } });
  case '/api/player/invite-preferences': return json({ blocked_kinds: ['POKER'], allow_direct_contact: false, kinds: [{ kind: 'NOVICE', label: 'Вечера для новичков' }, { kind: 'CASUAL', label: 'Клубные вечера' }, { kind: 'RATING', label: 'Рейтинговые вечера' }, { kind: 'TOURNAMENT', label: 'Турниры' }, { kind: 'POKER', label: 'Покер за столом' }] });
  case '/api/player/voting/pending': return json({ pending: { round:new URLSearchParams(location.search).has('runoff')?1:0,evening_id: 'past-1', title: 'Вечер клуба', deadline: new Date(Date.now() + (new URLSearchParams(location.search).has('runoff')?1:2) * 86400000).toISOString(), voted: false, my_vote_nickname: null, voters: new URLSearchParams(location.search).has('runoff')?0:3, attendees: 10 } });
  case '/api/player/privacy-settings': return json({ visibility: { real_name: false, birthday_day_month: true, birth_year: false, telegram_username: false, phone: false, game_statistics: true, connections: true } });
  case '/api/player/rating-periods': return json({ active_periods: [], completed_periods: [] });
  case '/api/player/tournaments': return json({ tournaments: [] });
  case '/api/player/relationships': return json({ content:connectionContentFixture(url.searchParams), club_stories: clubStoriesFixture, rivals: rankingRows.slice(0,3).map(r => ({ ...r, avatar_url: '' })), teammates: rankingRows.slice(3,6).map(r => ({ ...r, avatar_url: '' })), club_duos: { red: [{ a_id: 'p1', b_id: 'p2', a_name: 'Александра с длинным никнеймом', b_name: 'Богданчик', team: 'red', games: 12, wins: 8, win_rate: 67, a_avatar_url: '', b_avatar_url: '' }], black: [] }, club_most_played: { red: [{ a_id: 'p3', b_id: 'p4', a_name: 'Чагин', b_name: 'Ночной игрок', team: 'red', games: 20, wins: 11, win_rate: 55, a_avatar_url: '', b_avatar_url: '' }], black: [] }, club_first_games: { red: [], black: [{ a_id: 'p5', b_id: 'p6', a_name: 'Новая пара', b_name: 'Второй игрок', team: 'black', games: 1, wins: 1, win_rate: 100, a_avatar_url: '', b_avatar_url: '' }] }, recent_event: { title: 'Клубный вечер 2 октября', date: '2026-10-02T18:00:00Z', teammates: rankingRows.slice(0,3).map(r => ({ ...r, avatar_url: '' })), rivals: rankingRows.slice(3,6).map(r => ({ ...r, avatar_url: '' })) } });
  case '/api/player/evening-summaries': return json({ summaries: [{ id: 'past-1', title: 'Вечер клуба — итоги', starts_at: new Date(Date.now()-86400000).toISOString(), settled_at: next, venue: 'Суп с котом', games: 4, red_wins: 3, black_wins: 1, score: '3:1', player: { games: 3, wins: 2, losses: 1, win_rate: 67, elo_before: 1520, elo_after: 1542, elo_delta: 22, roles: ['citizen','sheriff'] }, best_elo_rise: null, most_games: null, awards: [], facts: ['Красные выиграли три игры'], game_ids: [] }] });
  case '/api/player/evenings': return json({ evenings: new URLSearchParams(location.search).get('scenario') === 'personal' ? [{ ...evening, id: 'earlier-evening', title: 'Ближайший открытый вечер', starts_at: new Date(Date.now() + 86400000).toISOString(), response_status: 'unanswered' }, personalEvening] : [evening] });
  case '/api/player/calendar': return json({ events: staleLive ? [oldEvening, calendarEvent] : [calendarEvent] });
  case '/api/player/economy': return json({ balance: 100, shop_items: [{ id: 'item-1', name: 'Игровая привилегия', description: 'Пример доступного клубного предложения', price: 50, icon: '◇', item_type: 'service' }], purchases: [], ledger: { items: [], total: 0 } });
  case '/api/player/bets': return json({ balance: 100, active: null, blocked: null, history: [], club_stats: { games: 0, black_wins: 0, red_wins: 0, black_win_rate: null, red_win_rate: null } });
  case '/api/player/gift-collections': return json({ items: [{ collection_id: 'gift-1', status: 'invited', pledged_amount: 0, paid_amount: 0, collection_status: 'open', honoree_nickname: 'Дина', owed: 0 }], payee: null, amounts: [100, 200, 300, 400, 500], min_amount: 100 });
  case '/api/player/payments': {
   // After a retry the same fixture is available; this exercises real error recovery.
   if (paymentFailures-- > 0) return json({ error: 'Нет связи' }, 503);
   return json(paymentData);
  }
  case '/api/rating': if(progressUxFixture)return json({players:Array.from({length:30},(_,i)=>({player_id:i===26?data.player.id:`test-${i}`,nickname:i===26?data.player.nickname:`Тестовый участник ${i+1}`,elo:i===25||i===26?1542:1800-i*10,place:i+1}))}); return json({ players: NAMES.map((nickname,index) => ({ player_id: nickname === 'Чагин' ? data.player.id : `p-${index}`, nickname, elo: 1600-index*20, place: index+1 })) });
  case '/api/player/judging': return json({ player: { judge_level: 'judge', judge_level_label: 'Судья' }, permissions: { novice: true, casual: true, rating: true, tournament: false }, club_games: [], tournament_games: [] });
  case '/api/player/evening-journey': return json({ journey: new URLSearchParams(location.search).get('scenario') === 'live' || staleLive ? liveJourney : { phase: 'idle' } });
  case '/api/player/evening-live-status': return json({ live: new URLSearchParams(location.search).get('scenario') === 'live' || staleLive });
  case '/api/player/notifications': return json({ items: [], unread_count: 0 });
  case '/api/player/games/all': return json({ games: [1,2,3].map(number => ({ id: `club:g${number}`, source: 'club', title: 'Клубный вечер', date: new Date(Date.now()-86400000).toISOString(), game_number: number, format: 'CASUAL', winner_team: number===2 ? 'black' : 'red', judge_name: 'Кавасаки' })) });
  case '/api/player/games/elo': return json({ games: [] });
  case '/api/player/players': return json({ players: NAMES.map((nickname,index) => ({ id: nickname === 'Чагин' ? data.player.id : `p-${index}`, nickname, elo: 1600-index*20, game_level: 'club', avatar_url: null, ...(index === 1 ? { curse_until: '2026-11-26T16:00:00Z' } : {}) })) });
  case '/api/player/pulse': return json(pulse);
  case '/api/player/club-world': return json(new URLSearchParams(location.search).has('results-context') ? {...clubWorld,season_history:[resultsContextSeason('2026-summer','Лето 2026'),resultsContextSeason('2026-spring','Весна 2026',true)]} : clubWorld);
  case '/api/player/stories': return json({ viewer_id: data.player.id, evenings: [], recent_games: [], latest_evening: null });
  // Purchases before a game (#1160): nothing ordered yet, no game open for orders.
  case '/api/player/music-orders': case '/api/player/role-purchases': case '/api/player/seat-swap-orders': return json({ orders: [] });
  // A player seated in a game of a running evening (2026-11-22: the shop failed to open exactly then).
  case '/api/player/game-purchase-options': return json(new URLSearchParams(location.search).get('scenario') === 'seated' ? {
    games: [{ gameId: 42, eveningId: 'preview-evening', eveningTitle: 'Игровой вечер — 20 ноября', number: 1, format: 'CASUAL', canRoleOrSwap: true, ownSeat: 3,
      seats: Array.from({ length: 10 }, (_, index) => ({ seat_number: index + 1, player_id: index === 2 ? data.player.id : `p-${index}`, nickname: index === 2 ? 'Чагин' : `Игрок ${index + 1}` })) }],
    tokenPrices: { role: 10000, music: 5000 }, balance: 26280,
  } : { games: [] });
  default: return json({ error: 'Этот сценарий пока не подготовлен в предпросмотре' }, 404);
 }
};
function CabinetPreview() {
 const readRoute = () => parsePlayerRoute(new URLSearchParams(location.search).get('route') || '/player');
 const [route, setRoute] = useState(readRoute);
 useEffect(() => { const onPop = () => setRoute(readRoute()); addEventListener('popstate', onPop); return () => removeEventListener('popstate', onPop); }, []);
 return <PlayerCabinetShell data={data} canOpenAdmin initialSection={route.section} initialTarget={route.target} onSectionChange={(section, target) => {
  const url = new URL(location.href);
  url.searchParams.set('route', playerPathForSection(section, target));
  history.pushState({}, '', url);
  setRoute(readRoute());
 }} onOpenAdmin={() => { location.href = './crm-evening-roster.html'; }} />;
}
const rootMode = new URLSearchParams(location.search).get('root') === '1';
if (rootMode) {
 const source = new URL(location.href);
 const target = new URL(source.searchParams.get('route') || '/player', location.origin);
 for (const [key, value] of source.searchParams) if (key !== 'root' && key !== 'route') target.searchParams.set(key, value);
 history.replaceState({}, '', target);
}
ReactDOM.createRoot(document.getElementById('root')!).render(<AppErrorBoundary>{rootMode ? <App /> : <CabinetPreview />}</AppErrorBoundary>);
