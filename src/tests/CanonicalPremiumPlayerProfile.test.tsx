/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CanonicalPremiumPlayerProfile from '../components/player/CanonicalPremiumPlayerProfile.tsx';

vi.mock('../components/player/PremiumProfileConnections.tsx', () => ({ default: () => <div data-testid="connections-stub" /> }));
vi.mock('../components/player/PremiumProfileShowcase.tsx', () => ({ default: ({ section }: any) => <div data-testid={`showcase-${section}`} /> }));
vi.mock('../components/player/PlayerInsightsPanel.tsx', () => ({ default: () => <div data-testid="insights-stub" /> }));
vi.mock('../components/player/PlayerEloJourney.tsx', () => ({ default: ({ period, format }: { period?: string; format?: string }) => <div data-testid="elo-journey-stub" data-period={period} data-format={format} /> }));
vi.mock('../components/player/SmartFriendInviteSuggestions.tsx', () => ({ default: () => <div data-testid="smart-friends-stub" /> }));
vi.mock('../components/player/PlayerAwardSuggestionAction.tsx', () => ({ default: () => <div data-testid="award-suggestion-stub" /> }));
vi.mock('../components/player/PlayerProfileCompleteness.tsx', () => ({ PlayerProfileCompletionCard: () => <div data-testid="completion-stub" /> }));

const response = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

const summary = (id: string, nickname: string) => ({
  player: { id, nickname, elo: 1200, avatar_url: null },
  stats: { games: 12, wins: 7 },
  recent_games: [],
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('CanonicalPremiumPlayerProfile', () => {
  it('ignores a stale profile response after switching players', async () => {
    let resolveOld!: (value: Response) => void;
    const oldSummary = new Promise<Response>((resolve) => { resolveOld = resolve; });
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/profiles/old/summary')) return oldSummary;
      if (url.includes('/profiles/old/birthday')) return response({ day: 1, month: 1 });
      if (url.includes('/profiles/new/summary')) return response(summary('new', 'Новый игрок'));
      if (url.includes('/profiles/new/birthday')) return response({ day: 2, month: 2 });
      return response({});
    }));

    const view = render(<CanonicalPremiumPlayerProfile playerId="old" selfPlayerId="self" />);
    view.rerender(<CanonicalPremiumPlayerProfile playerId="new" selfPlayerId="self" />);

    expect(await screen.findByText('Новый игрок')).toBeDefined();
    resolveOld(new Response(JSON.stringify(summary('old', 'Старый игрок')), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    expect(screen.queryByText('Старый игрок')).toBeNull();
    expect(screen.getByText('Новый игрок')).toBeDefined();
  });

  it('shows private vote details only for the loaded authorized profile with its effective filter', async () => {
    const empty = { count: 0, total: 0, percent: null };
    const game_stats = {games:1,votesAsRed:{count:1,total:1,percent:100},nominationsAsRed:empty,bestMove:{count:0,averageBlack:null,withBlack:empty},firstKilled:empty,sheriffChecks:empty,donChecks:empty};
    const scope = {period:'all',format:'RATING',seasons:[],formats:[{key:'RATING',label:'Рейтинговый',games:1},{key:'CASUAL',label:'Клубный',games:1}],period_label:'Вся карьера',format_label:'Рейтинговый'};
    const row = {gameId:'club:1',date:'2026-10-12T18:00:00Z',source:'club',ownRole:'citizen',round:2,number:1,seq:4,targetSeat:2,targetRole:'mafia',critical:null,title:'Матч',gameNumber:7,gameKey:'club:1'};
    const fetchMock=vi.fn((input:RequestInfo|URL)=>{
      const url=String(input);
      if(url.includes('/profiles/self/summary')) return response({...summary('self','Свой профиль'),viewer:{is_self:true,is_organizer:false},stats:{games:1,wins:1},game_stats,filters:scope});
      if(url.includes('/profiles/other/summary')) return response({...summary('other','Другой профиль'),viewer:{is_self:false,is_organizer:false},stats:{games:1,wins:1},game_stats,filters:scope});
      if(url.includes('/profiles/self/vote-evidence')) return response({filters:{period:'all',format:'RATING'},share:game_stats.votesAsRed,unknown:0,votes:[row]});
      return response({});
    });
    vi.stubGlobal('fetch',fetchMock);
    sessionStorage.setItem('profile-view:self:self',JSON.stringify({statPeriod:'all',statFormat:'RATING'}));
    sessionStorage.setItem('profile-view:self:other',JSON.stringify({statPeriod:'all',statFormat:'RATING'}));
    const view=render(<CanonicalPremiumPlayerProfile playerId="self" selfPlayerId="self" mode="self" />);
    fireEvent.click(await screen.findByRole('button',{name:/Голоса в чёрных/}));
    expect(await screen.findByText('№2 · Мафия')).toBeDefined();
    expect(fetchMock.mock.calls.some(([input])=>String(input)==='/api/player/profiles/self/vote-evidence?period=all&format=RATING')).toBe(true);
    view.rerender(<CanonicalPremiumPlayerProfile playerId="other" selfPlayerId="self" mode="public" />);
    await screen.findByText('Другой профиль');
    expect(screen.queryByRole('button',{name:/Голоса в чёрных/})).toBeNull();
    expect(screen.getByText('Голоса в чёрных')).toBeDefined();
    expect(screen.queryByText('№2 · Мафия')).toBeNull();
    expect(fetchMock.mock.calls.some(([input])=>String(input).includes('/profiles/other/vote-evidence'))).toBe(false);
  });

  it('offers the comparison shortcut only on the own verified overview',async()=>{
    const onCompare=vi.fn();const filters={period:'all',format:'all',period_label:'Вся карьера',format_label:'Все форматы',seasons:[],formats:[]};
    vi.stubGlobal('fetch',vi.fn((input:RequestInfo|URL)=>{const u=String(input);return u.includes('/summary')?response({...summary(u.includes('/profiles/self/')?'self':'other',u.includes('/profiles/self/')?'Я':'Другой'),filters}):response({});}));
    const view=render(<CanonicalPremiumPlayerProfile playerId="self" selfPlayerId="self" mode="self" onCompare={onCompare}/>);
    fireEvent.click(await screen.findByRole('button',{name:'Сравнить с другими игроками ›'}));expect(onCompare).toHaveBeenCalledWith({period:'all',format:'all'});
    view.rerender(<CanonicalPremiumPlayerProfile playerId="other" selfPlayerId="self" mode="public" onCompare={onCompare}/>);await screen.findByText('Другой');
    expect(screen.queryByTestId('profile-comparison-shortcut')).toBeNull();
  });

  it('sends canonical enumerated game filters', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/summary')) return response(summary('self', 'Игрок'));
      if (url.includes('/birthday')) return response({});
      if (url.includes('/games?')) return response({ games: [], total: 0 });
      return response({});
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<CanonicalPremiumPlayerProfile playerId="self" selfPlayerId="self" mode="self" />);
    await screen.findByText('Игрок');
    fireEvent.click(screen.getByRole('button', { name: 'Карьера' }));
    fireEvent.click(screen.getByRole('button', { name: 'Игры' }));
    fireEvent.click(screen.getByText('Дополнительные фильтры'));
    fireEvent.change(screen.getByLabelText('Роль'), { target: { value: 'sheriff' } });
    fireEvent.change(screen.getByLabelText('Команда'), { target: { value: 'black' } });
    fireEvent.change(screen.getByLabelText('Результат'), { target: { value: 'win' } });
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => {
      const value = String(url);
      return value.includes('role=sheriff') && value.includes('team=black') && value.includes('result=win');
    })).toBe(true));
    expect(screen.getByLabelText('Выбранные фильтры игр').textContent).toContain('Шериф · Чёрные · Победа');
    fireEvent.click(screen.getByRole('button', { name: 'Сбросить фильтры' }));
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([url]) => String(url)).filter(url => url.includes('/games?'));
      expect(urls.at(-1)).not.toMatch(/role=|team=|result=|from=|to=/);
    });
    expect(screen.queryByLabelText('Выбранные фильтры игр')).toBeNull();
  });

  it('keeps fetched games visible when the active nested Games tab is clicked again', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/summary')) return response(summary('self', 'Игрок'));
      if (url.includes('/birthday')) return response({});
      if (url.includes('/games?')) return response({ games: [{ id: 'club:g7', title: 'Тестовый вечер', role: 'sheriff' }], total: 1 });
      return response({});
    }));
    render(<CanonicalPremiumPlayerProfile playerId="self" selfPlayerId="self" mode="self" />);
    await screen.findByText('Игрок');
    fireEvent.click(screen.getByRole('button', { name: 'Карьера' }));
    expect(await screen.findByText('Тестовый вечер')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Игры' }));
    expect(screen.getByText('Тестовый вечер')).toBeDefined();
  });

  it('renders elo_after as the primary Elo value with the rounded delta (the old «До игры» line duplicated them)', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/summary')) return response(summary('self', 'Игрок'));
      if (url.includes('/birthday')) return response({});
      if (url.includes('/elo?')) return response({ points: [{ id: 'club:g1', title: 'Игра 7', game_number: 7, date: '2026-09-01T18:00:00.000Z', elo_before: 1190, elo_after: 1205, elo_delta: 15 }] });
      return response({});
    }));
    // another player's Elo history is the simple list from the profile endpoint
    render(<CanonicalPremiumPlayerProfile playerId="other" selfPlayerId="self" mode="public" />);
    await screen.findByText('Игрок');
    fireEvent.click(screen.getByRole('button', { name: 'Карьера' }));
    fireEvent.click(screen.getByRole('button', { name: 'Elo' }));
    expect(await screen.findByText('1205')).toBeDefined();
    expect(screen.getByText('+15')).toBeDefined();
    expect(screen.queryByText(/До игры/)).toBeNull();
  });

  it('shows the player his own Elo journey in the Elo tab and opens the tab named by the address', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => String(input).includes('/summary') ? response(summary('self', 'Игрок')) : response({})));
    render(<CanonicalPremiumPlayerProfile playerId="self" selfPlayerId="self" mode="self" initialTab="elo" />);
    expect(await screen.findByTestId('elo-journey-stub')).toBeDefined();
    // the simple list of the profile endpoint is not fetched for himself: one history, not two
    expect(screen.queryByText('История Elo')).toBeNull();
  });

  it('opens the existing own Elo tab directly from the overview, not another player profile', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => String(input).includes('/summary') ? response(summary(String(input).includes('/other/')?'other':'self', 'Игрок')) : response({})));
    const onTabChange=vi.fn();
    const view=render(<CanonicalPremiumPlayerProfile playerId="self" selfPlayerId="self" mode="self" onTabChange={onTabChange} />);
    fireEvent.click(await screen.findByRole('button',{name:'История Elo'}));
    expect(onTabChange).toHaveBeenCalledWith('elo');
    expect(await screen.findByTestId('elo-journey-stub')).toBeDefined();
    view.unmount();
    render(<CanonicalPremiumPlayerProfile playerId="other" selfPlayerId="self" mode="public" />);
    await screen.findByText('Игрок');
    expect(screen.queryByRole('button',{name:'История Elo'})).toBeNull();
  });

  it('shares the selected season and evening format with the own Elo journey', async () => {
    const filters = {
      period: 'all', format: 'all', period_label: 'Всё время', format_label: 'Все форматы',
      seasons: [{ key: 'period:summer', label: 'Лето 2026', games: 8 }],
      formats: [{ key: 'RATING', label: 'Рейтинговый', games: 6 }, { key: 'CASUAL', label: 'Клубный', games: 2 }],
    };
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => String(input).includes('/summary')
      ? response({ ...summary('self', 'Игрок'), filters: { ...filters,
        period: String(input).includes('period=period%3Asummer') ? 'period:summer' : 'all',
        format: String(input).includes('format=RATING') ? 'RATING' : 'all',
      } })
      : response({})));
    render(<CanonicalPremiumPlayerProfile playerId="self" selfPlayerId="self" mode="self" initialTab="elo" />);
    await screen.findByTestId('elo-journey-stub');
    fireEvent.change(await screen.findByLabelText('Период статистики'), { target: { value: 'period:summer' } });
    fireEvent.change(screen.getByLabelText('Формат вечера'), { target: { value: 'RATING' } });
    await waitFor(() => expect(screen.getByTestId('elo-journey-stub').getAttribute('data-period')).toBe('period:summer'));
    expect(screen.getByTestId('elo-journey-stub').getAttribute('data-format')).toBe('RATING');
  });

  it('keeps Learning as a first-level Progress category and supports old deep links', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => String(input).includes('/summary') ? response(summary('self', 'Игрок')) : response({})));
    const view = render(<CanonicalPremiumPlayerProfile playerId="self" selfPlayerId="self" mode="self" learning={<p data-testid="learning-hub-stub">Мои уроки</p>} initialTab="learning" />);
    expect(await screen.findByTestId('learning-hub-stub')).toBeDefined();
    const main = screen.getByRole('navigation', { name: 'Разделы прогресса' });
    expect(main.querySelectorAll('button')).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'Карьера' }));
    expect(screen.getByRole('navigation', { name: 'Разделы карьеры' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Роли' }));
    expect(screen.getByRole('button', { name: 'Карьера' }).getAttribute('aria-current')).toBe('page');
    view.rerender(<CanonicalPremiumPlayerProfile playerId="self" selfPlayerId="self" mode="self" learning={<p data-testid="learning-hub-stub">Мои уроки</p>} initialTab="elo" />);
    expect(screen.getByRole('button', { name: 'Карьера' }).getAttribute('aria-current')).toBe('page');
    view.rerender(<CanonicalPremiumPlayerProfile playerId="self" selfPlayerId="self" mode="self" learning={<p data-testid="learning-hub-stub">Мои уроки</p>} initialTab="learning" />);
    expect(await screen.findByTestId('learning-hub-stub')).toBeDefined();
  });

  it('shows owner-only award suggestion and delegates personal connections to its owner', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => String(input).includes('/summary') ? response(summary('self', 'Игрок')) : response({})));
    render(<CanonicalPremiumPlayerProfile playerId="self" selfPlayerId="self" mode="self" />);
    await screen.findByText('Игрок');
    fireEvent.click(screen.getByRole('button', { name: 'Награды' }));
    expect(screen.getByTestId('award-suggestion-stub')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Связи' }));
    expect(screen.getByTestId('connections-stub')).toBeDefined();
  });

  it('shows the games with Russian labels, the title, the Elo change and a link to the game', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/summary')) return response(summary('self', 'Игрок'));
      if (url.includes('/birthday')) return response({});
      if (url.includes('/games?')) return response({ total: 2, games: [{ id: 'club:g9', title: 'Вечер 3 октября', game_number: 4, date: '2026-10-03T18:00:00.000Z', role: 'mafia', team: 'black', won: true, elo_delta: 12.4, seat_number: 3, first_killed: true, best_move: false, judge_bonus: 0.5, table_name: 'Стол 1', judge_name: 'Иван' }, { id: 'tournament:t1', title: 'Турнир', game_number: 2, date: '2026-10-02T18:00:00.000Z', role: 'citizen', team: 'red', won: false, elo_delta: -5 }] });
      return response({});
    }));
    render(<CanonicalPremiumPlayerProfile playerId="self" selfPlayerId="self" mode="self" />);
    await screen.findByText('Игрок');
    fireEvent.click(screen.getByRole('button', { name: 'Карьера' }));
    fireEvent.click(screen.getByRole('button', { name: 'Игры' }));
    expect(await screen.findByText(/Вечер 3 октября · №4/)).toBeDefined();
    expect(screen.getByText(/Мафия · Чёрные · победа/)).toBeDefined();
    expect(screen.queryByText('mafia')).toBeNull();
    expect(screen.getByText('Elo +12')).toBeDefined();
    expect(screen.getByText('№3 за столом')).toBeDefined();
    expect(screen.getByText('ПУ')).toBeDefined();
    expect(screen.getByText('Доп судьи +0.5')).toBeDefined();
    expect(screen.getByText('Стол 1 · судья Иван')).toBeDefined();
    // every game opens its own page in the «Игры» section, club and tournament games alike
    const links = screen.getAllByRole('link', { name: /Открыть игру/ });
    expect(links).toHaveLength(2);
    expect(links[0].getAttribute('href')).toBe('/player/games/club%3Ag9');
    expect(links[1].getAttribute('href')).toBe('/player/games/tournament%3At1');
  });

  it('says so when another player has hidden his statistics instead of showing dashes', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/summary')) return response({ player: { id: 'other', nickname: 'Скрытный', elo: null, avatar_url: null }, stats: null, recent_games: [] });
      if (url.includes('/birthday')) return response({});
      if (url.includes('/elo?')) return response({ error: 'Игровая статистика скрыта игроком' }, 403);
      return response({});
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<CanonicalPremiumPlayerProfile playerId="other" selfPlayerId="self" mode="public" />);
    await screen.findByText('Скрытный');
    expect(screen.getByTestId('profile-stats-hidden')).toBeDefined();
    expect(screen.queryByTestId('profile-elo-place')).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url) === '/api/rating')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Карьера' }));
    fireEvent.click(screen.getByRole('button', { name: 'Elo' }));
    expect(await screen.findByText('Игровая статистика скрыта игроком')).toBeDefined();
    expect(screen.queryByText(/Истории Elo пока нет/)).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url) === '/api/rating')).toBe(false);
  });

  it('uses the exact club leaderboard place instead of the summary rank for tied Elo', async () => {
    const fetchMock=vi.fn((input: RequestInfo | URL)=>{
      const url=String(input);
      if(url.includes('/summary')) return response({
        ...summary('self','Борис'),
        player:{...summary('self','Борис').player,rating_position:1},
        season:{label:'Осень 2026',games:4,wins:3,win_rate:75,place:3,total_players:18},
      });
      if(url==='/api/rating') return response({players:[
        {player_id:'tie',nickname:'Алексей',elo:1200,place:1},
        {player_id:'self',nickname:'Борис',elo:1200,place:2},
      ]});
      return response({});
    });
    vi.stubGlobal('fetch',fetchMock);
    render(<CanonicalPremiumPlayerProfile playerId="self" selfPlayerId="self" mode="self"/>);
    const hero=await screen.findByTestId('profile-key-stats');
    const place=await within(hero).findByTestId('profile-elo-place');
    expect(place.textContent).toBe('#2');
    expect(within(hero).getByText('Место в клубе по Elo',{exact:true})).toBeDefined();
    expect(within(hero).queryByText('#1',{exact:true})).toBeNull();
    expect(within(hero).getByText('Место в сезоне по победам',{exact:true})).toBeDefined();
    expect(within(hero).getByTestId('profile-season-place').textContent).toBe('#3');
    expect(fetchMock.mock.calls.some(([url])=>String(url)==='/api/rating')).toBe(true);
  });

  it.each([
    {name:'excluded/unplayed player',body:{players:[{player_id:'eligible',place:1,elo:1000}]},status:200},
    {name:'invalid canonical place',body:{players:[{player_id:'self',place:0,elo:1200}]},status:200},
    {name:'unavailable leaderboard',body:{error:'Нет связи'},status:503},
  ])('does not present a summary rank as a club place for $name',async({body,status})=>{
    let resolveRating!: (value:Response)=>void;
    const rating=new Promise<Response>(resolve=>{resolveRating=resolve;});
    const fetchMock=vi.fn((input:RequestInfo|URL)=>{
      const url=String(input);
      if(url.includes('/summary')) return response({...summary('self','Тестовый игрок'),player:{...summary('self','Тестовый игрок').player,rating_position:1}});
      if(url==='/api/rating') return rating;
      return response({});
    });
    vi.stubGlobal('fetch',fetchMock);
    render(<CanonicalPremiumPlayerProfile playerId="self" selfPlayerId="self" mode="self"/>);
    const hero=await screen.findByTestId('profile-key-stats');
    await waitFor(()=>expect(fetchMock.mock.calls.some(([url])=>String(url)==='/api/rating')).toBe(true));
    expect(within(hero).queryByTestId('profile-elo-place')).toBeNull();
    await act(async()=>{resolveRating(await response(body,status));await rating;});
    expect(within(hero).queryByTestId('profile-elo-place')).toBeNull();
    expect(within(hero).queryByText('Место в клубе по Elo',{exact:true})).toBeNull();
    expect(within(hero).getByText('Текущий Elo · всё время',{exact:true})).toBeDefined();
  });

  it('carries the former «Карьера» numbers in the overview: streaks, season, red and black', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/summary')) return response({
        ...summary('self', 'Игрок'),
        stats: { games: 21, wins: 12, win_rate: 57, current_streak: 3, best_streak: 5, red: { games: 15, wins: 9, win_rate: 60 }, black: { games: 6, wins: 3, win_rate: 50 }, first_killed: 2, best_moves: 1, zero_round_voted: 0 },
        season: { label: 'Осень 2026', games: 4, wins: 3, win_rate: 75, place: 2, total_players: 18 },
        game_stats: { games: 21, votesAsRed: { count: 5, total: 7, percent: 71 }, nominationsAsRed: { count: 0, total: 0, percent: null }, bestMove: { count: 0, averageBlack: null, withBlack: { count: 0, total: 0, percent: null } }, firstKilled: { count: 0, total: 0, percent: null }, sheriffChecks: { count: 0, total: 0, percent: null }, donChecks: { count: 0, total: 0, percent: null } },
      });
      if (url.includes('/birthday')) return response({});
      return response({});
    }));
    render(<CanonicalPremiumPlayerProfile playerId="self" selfPlayerId="self" mode="self" />);
    await screen.findByText('Игрок');
    const season = await screen.findByTestId('profile-season');
    const keyStats = screen.getByTestId('profile-key-stats');
    // Both surfaces intentionally name the same season: the detailed season block
    // and the key-stat card distinguishing seasonal wins from club Elo.
    expect(within(season).getByRole('heading', { name: /^Осень 2026$/ })).toBeDefined();
    expect(within(keyStats).getByText('Осень 2026', { exact: true })).toBeDefined();
    expect(screen.getAllByText('Осень 2026', { exact: true })).toHaveLength(2);
    expect(within(season).getByText('3 побед из 4 · 75%', { exact: true })).toBeDefined();
    expect(within(season).getByText('по победам · из 18', { exact: true })).toBeDefined();
    expect(within(keyStats).getByText('Место в сезоне по победам', { exact: true })).toBeDefined();
    expect(within(keyStats).getByTestId('profile-season-place').textContent).toBe('#2');
    // The season place repeats inside «Подробная статистика».
    expect(keyStats.textContent).toContain('#2');
    expect(keyStats.textContent).toContain('57%');
    expect(screen.getAllByText('#2')).toHaveLength(2);
    expect(screen.getByText('Рекорд серии')).toBeDefined();
    expect(screen.getByText('За красных')).toBeDefined();
    expect(screen.getByText(/По всем доступным журналам: 21 из 21 игр/)).toBeDefined();
  });

  it('recounts the key numbers for the chosen season and format and says what is counted', async () => {
    const filters = (period: string, format: string, periodLabel: string, formatLabel: string) => ({
      period, format, period_label: periodLabel, format_label: formatLabel,
      seasons: [{ key: 'period:autumn', label: 'Осень 2026', games: 5 }],
      formats: [{ key: 'RATING', label: 'Рейтинговый', games: 4 }, { key: 'CASUAL', label: 'Клубный', games: 8 }],
    });
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/birthday')) return response({});
      if (url.includes('/summary')) {
        const scoped = url.includes('period=period%3Aautumn') && url.includes('format=RATING');
        return response({
          ...summary('self', 'Игрок'),
          stats: scoped ? { games: 3, wins: 2, win_rate: 67 } : { games: 12, wins: 7, win_rate: 58 },
          filters: scoped ? filters('period:autumn', 'RATING', 'Осень 2026', 'Рейтинговый') : filters('all', 'all', 'Всё время', 'Все форматы'),
        });
      }
      return response({});
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<CanonicalPremiumPlayerProfile playerId="self" selfPlayerId="self" mode="self" />);
    await screen.findByText('Игрок');
    expect(screen.getByTestId('profile-stats-scope-note').textContent).toContain('Всё время · Все форматы');
    expect(screen.getByTestId('profile-key-stats').textContent).toContain('7 из 12');

    fireEvent.change(screen.getByLabelText('Период статистики'), { target: { value: 'period:autumn' } });
    fireEvent.change(screen.getByLabelText('Формат вечера'), { target: { value: 'RATING' } });
    await waitFor(() => expect(screen.getByTestId('profile-stats-scope-note').textContent).toContain('Осень 2026 · Рейтинговый'));
    expect(screen.getByTestId('profile-key-stats').textContent).toContain('2 из 3');
    expect(screen.getByTestId('profile-key-stats').textContent).toContain('67%');
    expect(screen.getByTestId('profile-key-stats').textContent).toContain('Место в сезоне');
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('period=period%3Aautumn&format=RATING'))).toBe(true);
  });
});

it('reports nested tab navigation and restores the page and filters after returning from a game', async () => {
  const route=vi.fn();
  const fetcher=vi.fn((input:RequestInfo|URL)=>{
    const url=String(input);
    if(url.includes('/summary'))return response(summary('memory','Игрок с памятью'));
    if(url.includes('/games?'))return response({games:[{id:'club:1',title:'Нужная игра',role:'sheriff'}],total:40});
    return response({});
  });
  vi.stubGlobal('fetch',fetcher);
  const first=render(<CanonicalPremiumPlayerProfile playerId="memory" selfPlayerId="memory" mode="self" initialTab="games" onTabChange={route}/>);
  await screen.findByText('Нужная игра');
  fireEvent.click(screen.getByText('Дополнительные фильтры'));
  fireEvent.change(screen.getByRole('combobox',{name:'Роль'}),{target:{value:'sheriff'}});
  await waitFor(()=>expect(fetcher.mock.calls.some(([url])=>String(url).includes('role=sheriff'))).toBe(true));
  fireEvent.click(screen.getByRole('button',{name:'Дальше'}));
  await waitFor(()=>expect(fetcher.mock.calls.some(([url])=>String(url).includes('offset=15'))).toBe(true));
  fireEvent.click(screen.getByRole('button',{name:'Роли'}));
  expect(route).toHaveBeenLastCalledWith('roles');
  first.unmount();fetcher.mockClear();
  render(<CanonicalPremiumPlayerProfile playerId="memory" selfPlayerId="memory" mode="self" initialTab="games"/>);
  await screen.findByText('Нужная игра');
  expect(fetcher.mock.calls.some(([url])=>String(url).includes('offset=15')&&String(url).includes('role=sheriff'))).toBe(true);
});

it('keeps a failed games request distinct from a confirmed empty result and offers retry',async()=>{
  let games=0;
  vi.stubGlobal('fetch',vi.fn((input:RequestInfo|URL)=>{
    const url=String(input);
    if(url.includes('/summary'))return response(summary('retry','Повтор'));
    if(url.includes('/games?'))return ++games===1?response({error:'Нет связи с играми'},503):response({games:[],total:0});
    return response({});
  }));
  render(<CanonicalPremiumPlayerProfile playerId="retry" selfPlayerId="retry" mode="self" initialTab="games"/>);
  await screen.findByText('Нет связи с играми');
  expect(screen.queryByText('По выбранным фильтрам игр нет.')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Повторить'}));
  await screen.findByText('По выбранным фильтрам игр нет.');
  expect(games).toBe(2);
});

it('returns each progress group to its last nested view, including after remount',async()=>{
  vi.stubGlobal('fetch',vi.fn((input:RequestInfo|URL)=>String(input).includes('/summary')?response(summary('groups','Выбор раздела')):response({roles:[]})));
  const first=render(<CanonicalPremiumPlayerProfile playerId="groups" selfPlayerId="groups" mode="self"/>);
  await screen.findByText('Выбор раздела');
  fireEvent.click(screen.getByRole('button',{name:'Карьера'}));
  fireEvent.click(screen.getByRole('button',{name:'Роли'}));
  fireEvent.click(screen.getByRole('button',{name:'Награды'}));
  fireEvent.click(screen.getByRole('button',{name:'Моя история'}));
  fireEvent.click(screen.getByRole('button',{name:'Карьера'}));
  expect(screen.getByRole('button',{name:'Роли'}).getAttribute('aria-current')).toBe('page');
  fireEvent.click(screen.getByRole('button',{name:'Награды'}));
  expect(screen.getByRole('button',{name:'Моя история'}).getAttribute('aria-current')).toBe('page');
  fireEvent.click(screen.getByRole('button',{name:'Связи'}));
  first.unmount();
  render(<CanonicalPremiumPlayerProfile playerId="groups" selfPlayerId="groups" mode="self"/>);
  await screen.findByText('Выбор раздела');
  fireEvent.click(screen.getByRole('button',{name:'Карьера'}));
  expect(screen.getByRole('button',{name:'Роли'}).getAttribute('aria-current')).toBe('page');
  fireEvent.click(screen.getByRole('button',{name:'Награды'}));
  expect(screen.getByRole('button',{name:'Моя история'}).getAttribute('aria-current')).toBe('page');
});


it('shows the actual game range on each page and does not summarize a partial page as the whole sample', async () => {
  vi.stubGlobal('fetch',vi.fn((input:RequestInfo|URL)=>{
    const url=String(input);
    if(url.includes('/summary'))return response(summary('self','Игрок'));
    if(url.includes('/games?')){
      const offset=Number(new URL(url,'http://localhost').searchParams.get('offset')||0);
      const games=Array.from({length:18},(_,index)=>({id:`club:range-${index}`,title:`Игра ${index+1}`}));
      return response({games:games.slice(offset,offset+15),total:18,offset,limit:15});
    }
    return response({});
  }));
  render(<CanonicalPremiumPlayerProfile playerId="self" selfPlayerId="self" mode="self"/>);
  await screen.findByText('Игрок');fireEvent.click(screen.getByRole('button',{name:'Карьера'}));
  expect((await screen.findByTestId('profile-game-range')).textContent).toBe('Игры 1–15 из 18 · сначала новые');
  fireEvent.click(screen.getByRole('button',{name:'Дальше'}));
  await waitFor(()=>expect(screen.getByTestId('profile-game-range').textContent).toBe('Игры 16–18 из 18 · сначала новые'));
});

it('shows zero matching games without an invented first-to-last range',async()=>{
  vi.stubGlobal('fetch',vi.fn((input:RequestInfo|URL)=>String(input).includes('/summary')?response(summary('self','Игрок')):response({games:[],total:0})));
  render(<CanonicalPremiumPlayerProfile playerId="self" selfPlayerId="self" mode="self"/>);
  await screen.findByText('Игрок');fireEvent.click(screen.getByRole('button',{name:'Карьера'}));
  expect((await screen.findByTestId('profile-game-range')).textContent).toBe('Найдено игр: 0');
});
