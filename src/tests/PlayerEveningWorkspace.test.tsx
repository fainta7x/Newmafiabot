/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import PlayerEveningWorkspace from '../components/player/PlayerEveningWorkspace.tsx';

vi.mock('../components/player/playerProfileNavigation.ts', () => ({
  openCanonicalPlayerProfile: vi.fn(),
}));

const overview = {
  evening: { id: 'eve', title: 'Friday', status: 'active', capacity: 20 },
  participation: { response_status: 'going', registration_status: 'confirmed', attendance_status: 'attended', can_change_selection: false },
  roster: [
    { player_id: 'self', nickname: 'Мой ник', table_id: 'a', response_status: 'going', attendance_status: 'attended', is_self: true },
    { player_id: 'other', nickname: 'Другой игрок', table_id: 'b', response_status: 'going', attendance_status: 'attended', is_self: false },
  ],
  tables: [
    { id: 'a', name: 'Стол А', host_name: 'Ведущий А', capacity: 10, players: [] },
    { id: 'b', name: 'Стол Б', host_name: 'Ведущий Б', capacity: 10, players: [] },
  ],
  games: [
    { id: 1, game_key: null, local_number: 1, global_number: 1, table_id: 'a', table_name: 'Стол А', status: 'draft', winner_team: null, judge_name: 'Ведущий А', self_seat: 4, players: [{ seat_number: 4, nickname: 'Мой ник', player_id: 'self' }] },
    { id: 2, game_key: null, local_number: 2, global_number: 2, table_id: 'b', table_name: 'Стол Б', status: 'draft', winner_team: null, judge_name: 'Ведущий Б', self_seat: null, players: [{ seat_number: 4, nickname: 'Другой игрок', player_id: 'other' }] },
    { id: 3, game_key: 'club:3', local_number: 3, global_number: 3, table_id: 'a', table_name: 'Стол А', status: 'completed', winner_team: 'red', judge_name: 'Ведущий А', self_seat: 4, players: [{ seat_number: 4, nickname: 'Мой ник', player_id: 'self' }] },
  ],
  score: { red: 1, black: 0, completed: 1, running: 2 },
};

describe('PlayerEveningWorkspace', () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

  it('refreshes in place after the player\'s own action: no «Загружаем…» and the same table stays on screen', async () => {
    let calls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      calls += 1;
      const body = { ok: true, json: async () => overview } as Response;
      return calls === 1 ? Promise.resolve(body) : new Promise((resolve) => { setTimeout(() => resolve(body), 40); });
    });
    const { rerender } = render(<PlayerEveningWorkspace eveningId="eve" refreshKey={0} />);
    const table = await screen.findByText('Игра 1 · Стол А');
    rerender(<PlayerEveningWorkspace eveningId="eve" refreshKey={1} />);
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 10); }); });
    expect(screen.queryByText('Загружаем участников и игры…')).toBeNull();
    expect(table.isConnected).toBe(true);
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 80); }); });
    expect(calls).toBeGreaterThan(1);
    expect(table.isConnected).toBe(true);
  });

  it('lets an arrived regular player change their own answer and preserves the attendance label', async () => {
    let answer = 'unanswered';
    const send = vi.spyOn(globalThis,'fetch').mockImplementation(async (url, init) => {
      if (String(url).endsWith('/respond')) { answer = JSON.parse(String(init?.body)).response_status; return new Response(JSON.stringify({success:true,evening_id:'eve',response_status:answer})); }
      return new Response(JSON.stringify({...overview, evening:{...overview.evening,format:'CASUAL'}, participation:{...overview.participation,response_status:answer,can_change_selection:true}, roster:[],tables:[],games:[]}));
    });
    render(<PlayerEveningWorkspace eveningId="eve" />);
    fireEvent.click(await screen.findByRole('button',{name:/Ответ: Пока нет записи/}));
    fireEvent.click(screen.getByRole('button',{name:'Иду',exact:true}));
    await screen.findByRole('button',{name:/Ответ: Иду/});
    expect(screen.getByText('Присутствие отмечено')).toBeTruthy();
    expect(send).toHaveBeenCalledWith('/api/player/evenings/eve/respond',expect.objectContaining({method:'POST',body:JSON.stringify({response_status:'going'})}));
  });

  it('offers immediate retry when the overview fails to load', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Нет связи' }), { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...overview, roster: [], tables: [], games: [] }), { status: 200 }));
    render(<PlayerEveningWorkspace eveningId="eve" />);
    await screen.findByText('Нет связи');
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    await screen.findByText('Вечер в деталях');
    expect(screen.queryByText('Нет связи')).toBeNull();
  });

  it('does not restore an old permission after a newer poll confirmed attendance', async () => {
    vi.useFakeTimers();
    let finishOld!: (value: Response) => void;
    const current = { ...overview, roster: [], tables: [], games: [] };
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }))
      .mockResolvedValueOnce(new Response(JSON.stringify(current), { status: 200 }));
    const allowed = vi.fn();
    render(<PlayerEveningWorkspace eveningId="eve" onCanChangeSelection={allowed} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
    expect(allowed).toHaveBeenLastCalledWith(false);
    await act(async () => { finishOld(new Response(JSON.stringify({ ...current, participation: { ...current.participation, can_change_selection: true } }), { status: 200 })); });
    expect(allowed).not.toHaveBeenCalledWith(true);
    expect(screen.getByText('Присутствие отмечено')).toBeTruthy();
  });

  it('renders both tables, safely distinguishes identical seat numbers and opens a completed protocol', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true, json: async () => overview,
    } as Response);
    const open = vi.fn();
    render(<PlayerEveningWorkspace eveningId="eve" onOpenGame={open} />);

    expect(await screen.findByText('Участники и рассадка · 2')).toBeTruthy();
    expect(screen.getByText('Игра 1 · Стол А')).toBeTruthy();
    expect(screen.getByText('Игра 2 · Стол Б')).toBeTruthy();
    expect(screen.getByText('Игра 3 · Стол А')).toBeTruthy();
    const self = screen.getAllByText('#4 Мой ник')[0];
    const other = screen.getByText('#4 Другой игрок');
    expect(self.className).toContain('emerald');
    expect(other.className).not.toContain('emerald');
    expect(screen.queryByText('Дон')).toBeNull();
    const link = screen.getByRole('link', { name: /Протокол/ });
    fireEvent.click(link);
    expect(open).toHaveBeenCalledWith('club:3', 'eve');
    expect(globalThis.fetch).toHaveBeenCalledWith('/api/player/evenings/eve/overview', expect.objectContaining({ credentials: 'include' }));
  });
});
