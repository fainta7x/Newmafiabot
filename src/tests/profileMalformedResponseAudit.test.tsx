/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
  vi.unstubAllGlobals();
});

const malformed = (kind: 'html'|'empty-object') => kind==='html'
  ? Promise.resolve(new Response('<html>Gateway error</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }))
  : response({});

describe('profile responses with an invalid successful HTTP body', () => {
  it.each(['html','empty-object'] as const)('reports a broken public profile as an error and retries (%s)', async (kind) => {
    let attempts=0;
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => String(input).includes('/summary')
      ? (++attempts===1?malformed(kind):response(summary('other','Игрок после повтора')))
      : response({})));
    render(<CanonicalPremiumPlayerProfile playerId="other" selfPlayerId="self" mode="public" />);
    expect((await screen.findByRole('alert')).textContent).toContain('Ошибка загрузки');
    expect(screen.queryByTestId('profile-stats-hidden')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Повторить загрузку профиля'}));
    await screen.findByText('Игрок после повтора');
    expect(attempts).toBe(2);
    expect(screen.queryByTestId('profile-stats-hidden')).toBeNull();
  });
  it.each(['html','empty-object'] as const)('does not present a malformed game-list body as an empty successful list (%s)', async (kind) => {
    let attempts=0;
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/summary')) return response(summary('self', 'Игрок'));
      if (url.includes('/games?')) return ++attempts===1?malformed(kind):response({games:[],total:0});
      return response({});
    }));
    render(<CanonicalPremiumPlayerProfile playerId="self" selfPlayerId="self" mode="self" initialTab="games" />);
    await screen.findByText('Ошибка загрузки');
    expect(screen.queryByText('По выбранным фильтрам игр нет.')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Повторить'}));
    await screen.findByText('По выбранным фильтрам игр нет.');
    expect(attempts).toBe(2);
  });
});
