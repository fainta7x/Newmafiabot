import React, { useState } from 'react';
import { Copy, Image as ImageIcon, RefreshCw, Send } from 'lucide-react';
import type { Tournament } from '../../../lib/api.ts';
import { appConfirm } from '../../../lib/appConfirm.ts';
import { SeatingExportModal } from './SeatingExportModal.tsx';
import { api } from '../../../lib/api.ts';

/**
 * «Личные сообщения: где кто сидит» (owner, 2026-10-03). A visible block, so the organizer does not have to
 * look for the button inside a tab: it sends the seats of the next game to be played to the players in private
 * messages right now. Without a press the first game's message goes out by itself 30 minutes before the start
 * and the next ones right after the previous game's result is posted.
 */
export const TournamentSeatMessagesCard: React.FC<{ tournamentId: string; status: string; games: Array<{ status?: string; started_at?: string | null; completed_at?: string | null }>; tournament?: Tournament; onChanged?: () => void }> = ({ tournamentId, status, games, tournament, onChanged }) => {
  const [showPng, setShowPng] = useState(false);
  const [personalText, setPersonalText] = useState('');
  const [regenBusy, setRegenBusy] = useState(false);
  // «Перегенерировать рассадку» asks which one (owner, 2026-11-18): unique seats or a fully random draw.
  const [choosingMode, setChoosingMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  // The parent's game list is a snapshot: when the server says nothing is left to play, the block hides itself.
  const [nothingLeft, setNothingLeft] = useState(false);
  const hasGameToPlay = games.some((game) => game.status !== 'completed');
  const canSend = !nothingLeft && ['draft', 'active', 'correction'].includes(status) && games.length > 0 && hasGameToPlay;
  const hasSeating = games.length > 0;
  const remainingGames = games.filter(game => game.status === 'planned' && !game.started_at && !game.completed_at).length;
  const canRegenerate = status === 'draft' || (status === 'active' && remainingGames > 0);
  if (!hasSeating && status !== 'draft') return null;

  const regenerate = async (mode: 'unique' | 'random') => {
    if (regenBusy) return;
    const label = mode === 'random' ? 'полностью случайной' : 'уникальной';
    const warning = status === 'active'
      ? `Будет изменена рассадка только не начатых игр (${remainingGames}). Текущая игра и результаты сохранятся. Роли в изменяемых играх нужно будет назначить заново.`
      : `Текущая рассадка всех ${games.length} игр будет заменена ${label}.`;
    if (hasSeating && !(await appConfirm(warning, { title: 'Перегенерировать рассадку?', confirmLabel: 'Перегенерировать', danger: true }))) return;
    setChoosingMode(false);
    setRegenBusy(true);
    setNote(null);
    try {
      await api.generateTournamentSeating(tournamentId, mode);
      setNote({ type: 'success', text: `${hasSeating ? 'Рассадка перегенерирована' : 'Рассадка сформирована'}: ${mode === 'random' ? 'полностью случайная' : 'уникальная'}.` });
      onChanged?.();
    } catch (err: any) {
      setNote({ type: 'error', text: err?.message || 'Ошибка генерации рассадки' });
    } finally {
      setRegenBusy(false);
    }
  };

  const send = async () => {
    if (busy) return;
    if (!(await appConfirm('Каждый игрок получит в личные сообщения, где он сидит в ближайшей игре.', { title: 'Разослать места игрокам?', confirmLabel: 'Разослать' }))) return;
    setBusy(true);
    setNote(null);
    try {
      const result = await api.sendTournamentSeatMessages(tournamentId);
      const missing = result.unreachable > 0
        ? ` У ${result.unreachable} из ${result.players} нет привязанного Telegram/VK или личные сообщения выключены, им не дойдёт.`
        : '';
      if (result.reached === 0) {
        setNote({ type: 'error', text: `Места игры №${result.game_number} никому не дошли: ни у кого из игроков нет привязанного Telegram/VK или личные сообщения выключены.` });
      } else if (result.new_sent === 0) {
        setNote({ type: 'success', text: `Места игры №${result.game_number} уже были разосланы раньше (${result.reached} из ${result.players} игроков).${missing}` });
      } else {
        setNote({ type: 'success', text: `Места игры №${result.game_number} отправлены в личные сообщения: ${result.reached} из ${result.players} игроков.${missing}` });
      }
    } catch (err: any) {
      if (/Нет игры, которую ещё нужно играть/.test(String(err?.message || ''))) {
        setNothingLeft(true);
        return;
      }
      setNote({ type: 'error', text: err?.message || 'Не удалось разослать места' });
    } finally {
      setBusy(false);
    }
  };

  const copyPersonalSeating = async (participant: NonNullable<Tournament['participants']>[number]) => {
    if (!tournament) return;
    const entries = (tournament.games || []).slice().sort((a, b) => a.game_number - b.game_number).flatMap(game => {
      const seat = game.seats?.find(item => item.participant_id === participant.id);
      return seat ? [`Игра №${game.game_number} — место №${seat.seat_number}`] : [];
    });
    if (!entries.length) return;
    const text = [tournament.title, participant.player_nickname || participant.display_name, '', ...entries].join('\n');
    setPersonalText(text);
    try {
      await navigator.clipboard.writeText(text);
      setNote({ type: 'success', text: 'Личная рассадка скопирована.' });
    } catch {
      setNote({ type: 'error', text: 'Не удалось скопировать автоматически. Скопируйте текст ниже.' });
    }
  };

  return (
    <section className="rounded-[18px] border border-border-soft bg-surface-1 p-3.5" data-testid="tournament-seat-messages">
      <h3 className="text-[12px] font-black uppercase tracking-wider text-text-primary">Рассадка</h3>
      {canSend ? (
        <p className="mt-1 text-[11px] leading-4 text-text-muted">
          Личное сообщение «где кто сидит» уходит само за 30 минут до начала и после результата каждой игры; кнопка отправляет его сейчас.
        </p>
      ) : null}
      {note ? (
        <div className={`mt-3 rounded-xl px-3 py-2 text-[11px] font-bold ${note.type === 'success' ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger'}`}>{note.text}</div>
      ) : null}
      <div className="mt-3 grid gap-2">
        {canSend ? (
          <button type="button" disabled={busy} onClick={() => void send()}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[11px] font-black uppercase tracking-wider text-white disabled:opacity-50">
            <Send className="h-4 w-4" />
            {busy ? 'Отправляем…' : 'Разослать места игрокам'}
          </button>
        ) : null}
        {tournament && hasSeating ? (
          <button type="button" onClick={() => setShowPng(true)}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-border-soft bg-surface-2 px-4 text-[11px] font-bold text-text-primary">
            <ImageIcon className="h-4 w-4 text-accent" />
            Рассадка для игроков (PNG)
          </button>
        ) : null}
        {canRegenerate && !choosingMode ? (
          <button type="button" disabled={regenBusy} onClick={() => setChoosingMode(true)} data-testid="tournament-seating-regenerate"
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-border-soft bg-surface-2 px-4 text-[11px] font-bold text-text-primary disabled:opacity-50">
            <RefreshCw className={`h-4 w-4 text-accent ${regenBusy ? 'animate-spin' : ''}`} />
            {hasSeating ? 'Перегенерировать рассадку' : 'Сформировать рассадку'}
          </button>
        ) : null}
        {canRegenerate && choosingMode ? (
          <div className="grid gap-2 rounded-xl border border-border-soft bg-surface-2 p-2.5" data-testid="tournament-seating-mode">
            <button type="button" disabled={regenBusy} onClick={() => void regenerate('unique')} data-testid="tournament-seating-unique"
              className="min-h-[44px] w-full rounded-xl bg-accent px-3 py-2 text-left text-white disabled:opacity-50">
              <strong className="block text-[12px]">Уникальная рассадка</strong>
              <span className="mt-0.5 block text-[11px] leading-4 text-white/85">Каждый игрок садится на каждое место по разу, без одних и тех же соседей подряд</span>
            </button>
            <button type="button" disabled={regenBusy} onClick={() => void regenerate('random')} data-testid="tournament-seating-random"
              className="min-h-[44px] w-full rounded-xl border border-border-soft bg-surface-1 px-3 py-2 text-left text-text-primary disabled:opacity-50">
              <strong className="block text-[12px]">Полностью случайная</strong>
              <span className="mt-0.5 block text-[11px] leading-4 text-text-muted">Каждая игра перемешивается заново: место и соседи могут повторяться</span>
            </button>
            <button type="button" onClick={() => setChoosingMode(false)} className="min-h-[40px] w-full rounded-xl px-3 text-[11px] font-bold text-text-muted">Отмена</button>
          </div>
        ) : null}
      </div>
      {tournament && hasSeating ? (
        <details className="mt-3 rounded-xl border border-border-soft bg-surface-2 p-3">
          <summary className="cursor-pointer text-sm font-bold text-text-primary">Личная рассадка игрока</summary>
          <div className="mt-2 grid gap-1">
            {(tournament.participants || []).map(participant => (
              <button key={participant.id} type="button" onClick={() => void copyPersonalSeating(participant)}
                className="flex min-h-11 items-center justify-between gap-2 rounded-lg bg-surface-1 px-3 text-left text-sm text-text-primary">
                <span>{participant.player_nickname || participant.display_name}</span><Copy className="h-4 w-4 shrink-0 text-accent" aria-label="Скопировать" />
              </button>
            ))}
          </div>
          {personalText ? <textarea readOnly value={personalText} aria-label="Личная рассадка" onFocus={event => event.currentTarget.select()} rows={Math.min(14, personalText.split('\n').length)} className="mt-2 w-full rounded-lg border border-border-soft bg-surface-1 p-3 text-sm text-text-primary" /> : null}
        </details>
      ) : null}
      {tournament ? <SeatingExportModal isOpen={showPng} onClose={() => setShowPng(false)} tournament={tournament} /> : null}
    </section>
  );
};
