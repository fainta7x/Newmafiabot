/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { generate, confirm } = vi.hoisted(() => ({ generate: vi.fn(), confirm: vi.fn() }));
vi.mock('../lib/api.ts', () => ({ api: { generateTournamentSeating: generate } }));
vi.mock('../lib/appConfirm.ts', () => ({ appConfirm: confirm }));
vi.mock('../components/crm/tournaments/SeatingExportModal.tsx', () => ({ SeatingExportModal: () => null }));
import { TournamentSeatMessagesCard } from '../components/crm/tournaments/TournamentSeatMessagesCard.tsx';

afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe('initial tournament seating', () => {
  it('copies just the chosen participant’s places in game-number order', async () => {
    const tournament = { title: 'Кубок', participants: [{ id: 'p1', display_name: 'Первый' }, { id: 'p2', display_name: 'Другой' }], games: [
      { game_number: 2, status: 'planned', seats: [{ participant_id: 'p1', seat_number: 7 }, { participant_id: 'p2', seat_number: 8 }] },
      { game_number: 1, status: 'planned', seats: [{ participant_id: 'p1', seat_number: 3 }, { participant_id: 'p2', seat_number: 5 }] },
    ] } as any;
    render(<TournamentSeatMessagesCard tournamentId="cup5" status="draft" games={tournament.games} tournament={tournament} />);
    fireEvent.click(screen.getByText('Личная рассадка игрока'));
    fireEvent.click(screen.getByRole('button', { name: /Первый/ }));
    const field = await screen.findByRole('textbox', { name: 'Личная рассадка' }) as HTMLTextAreaElement;
    expect(field.value).toBe('Кубок\nПервый\n\nИгра №1 — место №3\nИгра №2 — место №7');
    expect(field.value).not.toContain('Другой');
  });

  it.each(['unique', 'random'] as const)('creates an empty draft with %s and refreshes readiness', async (mode) => {
    generate.mockResolvedValue({ success: true });
    const onChanged = vi.fn();
    render(<TournamentSeatMessagesCard tournamentId="cup5" status="draft" games={[]} onChanged={onChanged} />);
    expect(screen.queryByText('Рассадка для игроков (PNG)')).toBeNull();
    expect(screen.queryByText('Разослать места игрокам')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Сформировать рассадку' }));
    fireEvent.click(screen.getByTestId(`tournament-seating-${mode}`));
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(generate).toHaveBeenCalledExactlyOnceWith('cup5', mode);
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.getByText(/Рассадка сформирована:/)).toBeTruthy();
  });

  it('shows a server error and allows retry without reporting success', async () => {
    generate.mockRejectedValue(new Error('ROSTER_NOT_READY'));
    const onChanged = vi.fn();
    render(<TournamentSeatMessagesCard tournamentId="cup5" status="draft" games={[]} onChanged={onChanged} />);
    fireEvent.click(screen.getByRole('button', { name: 'Сформировать рассадку' }));
    fireEvent.click(screen.getByTestId('tournament-seating-unique'));
    expect(await screen.findByText('ROSTER_NOT_READY')).toBeTruthy();
    expect(onChanged).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Сформировать рассадку' }).hasAttribute('disabled')).toBe(false);
  });

  it('keeps confirmation when replacing existing seating', async () => {
    confirm.mockResolvedValue(false);
    render(<TournamentSeatMessagesCard tournamentId="cup5" status="draft" games={[{ status: 'planned' }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Перегенерировать рассадку' }));
    fireEvent.click(screen.getByTestId('tournament-seating-random'));
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(generate).not.toHaveBeenCalled();
  });

  it.each(['active', 'completed', 'correction'])('does not expose generation after draft: %s', (status) => {
    render(<TournamentSeatMessagesCard tournamentId="cup5" status={status} games={[]} />);
    expect(screen.queryByTestId('tournament-seat-messages')).toBeNull();
  });

  it.each(['unique', 'random'] as const)('regenerates remaining active-tournament games with %s after confirmation', async (mode) => {
    confirm.mockResolvedValue(true);
    generate.mockResolvedValue({ success: true });
    const onChanged = vi.fn();
    render(<TournamentSeatMessagesCard tournamentId="cup5" status="active" games={[{status:'completed'},{status:'active'},{status:'planned'}]} onChanged={onChanged} />);
    fireEvent.click(screen.getByRole('button', { name: 'Перегенерировать рассадку' }));
    fireEvent.click(screen.getByTestId(`tournament-seating-${mode}`));
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(generate).toHaveBeenCalledExactlyOnceWith('cup5', mode);
    expect(confirm.mock.calls[0][0]).toContain('не начатых игр (1)');
    expect(confirm.mock.calls[0][0]).toContain('Текущая игра и результаты сохранятся');
  });

  it('does not offer regeneration when all active-tournament games have started', () => {
    render(<TournamentSeatMessagesCard tournamentId="cup5" status="active" games={[{status:'completed'},{status:'active'}]} />);
    expect(screen.queryByRole('button', { name: 'Перегенерировать рассадку' })).toBeNull();
  });
});
