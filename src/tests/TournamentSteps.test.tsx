/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const tournament = {
  id: 't1', title: 'Турнир 3 октября', date: '2026-10-03T12:00:00.000Z', venue: 'Суп с Котом', status: 'draft',
  tournament_evening_flow: 1, organizer_player_id: 'owner', judge_player_id: 'judge',
  participants: [{ id: 'a' }, { id: 'b' }], games: [],
};
const deleteTournament = vi.fn(async (_id: string) => ({ success: true }));
const sendSeatMessages = vi.fn(async () => ({ success: true, game_number: 1, players: 10, new_sent: 8, reached: 8, unreachable: 2 }));
vi.mock('../lib/api.ts', () => ({
  api: { getTournament: vi.fn(async () => tournament), getPlayers: vi.fn(async () => []), sendTournamentSeatMessages: sendSeatMessages, deleteTournament },
}));
vi.mock('../components/crm/tournaments/TournamentEveningSettingsPanel.tsx', () => ({ TournamentEveningSettingsPanel: ({ section }: { section?: string }) => <div>{section === 'registration' ? 'РЕГИСТРАЦИЯ' : 'ПАРАМЕТРЫ'}</div> }));
vi.mock('../components/crm/tournaments/TournamentOfficialResults.tsx', () => ({ TournamentOfficialResults: () => <div>ОФИЦИАЛЬНЫЕ ИТОГИ</div> }));
vi.mock('../components/crm/tournaments/TournamentParticipantsPanel.tsx', () => ({ TournamentParticipantsPanel: () => <div>УЧАСТНИКИ</div> }));
vi.mock('../components/crm/tournaments/TournamentDetailViewBase.tsx', () => ({
  TournamentDetailView: ({ tabs, stacked }: { tabs?: string[]; stacked?: boolean }) => <div>ИГРЫ:{(tabs || ['all']).join(',')}{stacked ? '' : ':tabs'}</div>,
}));

const { TournamentDetailView } = await import('../components/crm/tournaments/TournamentDetailView.tsx');

describe('tournament step screen', () => {
  afterEach(() => cleanup());

  it('opens a tournament with registration on its next step and shows one step at a time', async () => {
    render(<TournamentDetailView tournamentId="t1" onBack={() => undefined} />);
    expect(await screen.findByText('УЧАСТНИКИ')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Скопировать ссылку на таблицу' })).toHaveLength(1);
    fireEvent.click(screen.getByTestId('tournament-step-setup'));
    expect(screen.getAllByRole('button', { name: 'Скопировать ссылку на таблицу' })).toHaveLength(1);
    fireEvent.click(screen.getByTestId('tournament-step-players'));
    // A draft with zero games must still expose the action that creates its first seating.
    expect(screen.getByRole('button', { name: 'Сформировать рассадку' })).toBeTruthy();
    expect(screen.queryByText('ПАРАМЕТРЫ')).toBeNull();
    expect(screen.getByTestId('tournament-step-setup').textContent).toContain('✓');
    fireEvent.click(screen.getByTestId('tournament-step-games'));
    expect(screen.getByText('ИГРЫ:organization,games')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Скопировать ссылку на таблицу' })).toHaveLength(1);
    // the table switch is only on the results step (owner, 2026-11-08)
    expect(screen.queryByTestId('tournament-table-visibility')).toBeNull();
    fireEvent.click(screen.getByTestId('tournament-step-results'));
    expect(screen.getByText('ИГРЫ:standings,nominations')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Скопировать ссылку на таблицу' })).toHaveLength(1);
    expect(screen.getByTestId('tournament-table-visibility')).toBeTruthy();
    // official results only once the tournament is completed (owner, 2026-11-08: all results on one step)
    expect(screen.queryByText('ОФИЦИАЛЬНЫЕ ИТОГИ')).toBeNull();
    cleanup();
    tournament.status = 'completed';
    render(<TournamentDetailView tournamentId="t1" onBack={() => undefined} />);
    expect(await screen.findByText('ОФИЦИАЛЬНЫЕ ИТОГИ')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Скопировать ссылку на таблицу' })).toHaveLength(1);
    tournament.status = 'draft';
  });

  it('deletes a mistaken active tournament only after the explicit confirmation', async () => {
    tournament.status = 'active';
    tournament.games = [{ id: 'g1', status: 'planned' }] as any;
    const onBack = vi.fn();
    render(<TournamentDetailView tournamentId="t1" onBack={onBack} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Удалить турнир' }));
    expect(deleteTournament).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByTestId('app-confirm-ok'));
    await waitFor(() => expect(deleteTournament).toHaveBeenCalledWith('t1'));
    expect(onBack).toHaveBeenCalled();
    cleanup();
    tournament.status = 'draft';
    tournament.games = [];
  });

  it('shows the same step screen for a tournament made the old way: one format for everybody (owner, 2026-10-06)', async () => {
    tournament.tournament_evening_flow = 0;
    render(<TournamentDetailView tournamentId="t1" onBack={() => undefined} />);
    expect(await screen.findByTestId('tournament-steps')).toBeTruthy();
    tournament.tournament_evening_flow = 1;
  });

  it('shows the «send seats» block on the players step once there are games to play', async () => {
    tournament.games = [{ id: 'g1', status: 'planned' }, { id: 'g2', status: 'planned' }] as any;
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<TournamentDetailView tournamentId="t1" onBack={() => undefined} />);
    expect(await screen.findByText('УЧАСТНИКИ')).toBeTruthy();
    expect(screen.getByTestId('tournament-seat-messages')).toBeTruthy();
    // One button, on the players step only (owner, 2026-11-08): the games step does not repeat it.
    fireEvent.click(screen.getByTestId('tournament-step-games'));
    expect(screen.queryByRole('button', { name: /Разослать места игрокам/ })).toBeNull();
    expect(screen.queryByTestId('tournament-seat-messages')).toBeNull();
    fireEvent.click(screen.getByTestId('tournament-step-players'));
    expect(screen.getByRole('button', { name: /Рассадка для игроков \(PNG\)/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Разослать места игрокам/ }));
    // the question is the app's own window, not the browser's (owner, 2026-11-08)
    fireEvent.click(await screen.findByTestId('app-confirm-ok', {}, { timeout: 5000 }));
    await waitFor(() => expect(sendSeatMessages).toHaveBeenCalledWith('t1'));
    expect(await screen.findByText(/отправлены в личные сообщения: 8 из 10 игроков/)).toBeTruthy();
    expect(screen.getByText(/У 2 из 10 нет привязанного Telegram\/VK/)).toBeTruthy();
    cleanup();

    // The page's game list can be stale: when the server says nothing is left to play, the block hides itself.
    tournament.games = [{ id: 'g1', status: 'planned' }] as any;
    sendSeatMessages.mockRejectedValueOnce(new Error('Нет игры, которую ещё нужно играть'));
    render(<TournamentDetailView tournamentId="t1" onBack={() => undefined} />);
    expect(await screen.findByText('УЧАСТНИКИ')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Разослать места игрокам/ }));
    fireEvent.click(await screen.findByTestId('app-confirm-ok', {}, { timeout: 5000 }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Разослать места игрокам/ })).toBeNull());
    cleanup();

    tournament.games = [{ id: 'g1', status: 'completed' }] as any;
    render(<TournamentDetailView tournamentId="t1" onBack={() => undefined} />);
    expect(await screen.findByText('УЧАСТНИКИ')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Разослать места игрокам/ })).toBeNull();
    tournament.games = [];
  });
});
