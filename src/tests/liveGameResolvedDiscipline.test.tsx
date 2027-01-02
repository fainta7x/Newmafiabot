/** @vitest-environment jsdom */
// Discipline after a resolved voting must not consume the cancellation of the next voting.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import LiveGameEngine from '../components/LiveGameEngine';
import { advanceLiveEngineJournal } from '../lib/liveEngineJournal';
import { createInitialGameDiscipline } from '../lib/gameDiscipline';
import { deactivateTableDecisionSelection } from '../components/LiveGameEngine/tableDecisionSelectionStore';

type Seat = { slot: number; alive?: boolean; exit?: string };

const roleOf = (slot: number) => (slot === 10 ? 'Дон' : slot >= 8 ? 'Мафия' : slot === 7 ? 'Шериф' : 'Мирный');

const player = ({ slot, alive = true, exit }: Seat, spoken: boolean) => ({
  slot_num: slot, user_id: slot, nickname: `Игрок ${slot}`, role: roleOf(slot), team: slot >= 8 ? 'Чёрные' : 'Красные',
  fouls: 0, minor_tech_fouls: 0, major_tech_fouls: 0, removal_reason: null, alive, nominated_this_round: false,
  has_spoken_this_round: spoken, mute_this_round: false, is_pu: false, best_move_guesses: [], kick: false, ppk: false,
  bonus_points: 0, lh_points: 0, will_protocol_points: 0, will_opinion_points: 0, dc_points: 0,
  eliminated_phase: alive ? '' : 'Ранее', has_foul_penalty: false, exit_reason: alive ? 'alive' : (exit || 'voted_day'),
});

/** A saved position: `out` are the seats already out of the game (voted out earlier unless said otherwise). */
const position = (phase: string, out: Seat[], extra: Record<string, unknown> = {}) => {
  const outBySlot = new Map(out.map((seat) => [seat.slot, seat]));
  const activePlayers = Array.from({ length: 10 }, (_, index) => {
    const slot = index + 1;
    const gone = outBySlot.get(slot);
    // Positions taken at the start of the day speeches: nobody has spoken yet.
    return player(gone ? { ...gone, alive: false } : { slot }, phase !== 'day_speeches');
  });
  return {
    activePlayers,
    nominations: [], nominationsMap: {}, phase, roundNumber: 3, dayStarterSlot: 1, nightSubPhase: 'intro', postNightStage: 'none',
    protocolMarkers: { firstKilledSlot: null, zeroRoundVotedSlot: null, bestMoveSource: null, bestMoveSourceSlot: null, bestMoveSeats: [] },
    activeBestMoveSource: null, activeBestMoveSlot: null, pendingBestMoveSeats: [], bestMoveDeadlineMs: null,
    votingRounds: [], activeVotingRoundIndex: 0, votesByPlayer: {}, votes: {}, votingStage: 'collecting', revoteSpeakerIndex: 0,
    tableLeaveVotesInput: 0, tableDecisionSelectionKey: null, tableDecisionSelectedVoterSlots: [], currentVotingNomineeIndex: 0,
    activeSpeakerSlot: null, customTimerLabel: null, timeLeft: 60, timerMax: 60, isTimerRunning: false,
    zeroNightSubPhase: null, zeroNightMusicState: 'pending', shotPlayerSlot: null, donCheckSlot: null, donCheckResult: null,
    sheriffCheckSlot: null, sheriffCheckResult: null, nightLogs: [], votingFarewellQueue: [], votingFarewellIndex: 0,
    discipline: createInitialGameDiscipline(activePlayers.map((p: any) => ({ id: String(p.slot_num), team: p.team === 'Чёрные' ? 'black' : 'red' }))),
    savedAt: '21:00',
    ...extra,
  };
};

const play = async (snapshot: Record<string, unknown>, props: Partial<React.ComponentProps<typeof LiveGameEngine>> = {}) => {
  const onGameFinished = vi.fn();
  localStorage.setItem('mafia_live_session', JSON.stringify(snapshot));
  render(<LiveGameEngine players={[]} initialJudgeId={777} onGameFinished={onGameFinished} onCancel={vi.fn()} onPhaseChange={vi.fn()} {...props} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Восстановить' }));
  return onGameFinished;
};

const buttons = () => screen.getAllByRole('button').map((b) => b.textContent?.trim()).filter(Boolean).join(' | ');
const press = async (name: RegExp | string) => {
  // The numbers window opens by itself during a vote count (owner, 2026-11-02) and repeats «Подвести итог»: the panel's button comes first.
  const [button] = await screen.findAllByRole('button', { name }).catch(() => { throw new Error(`No button ${name}; on screen: ${buttons()}`); });
  fireEvent.click(button);
};

const pressPast = async (name: RegExp | string) => {
  await press(name);
  const prompt = screen.queryByTestId('night-prompt');
  if (!prompt) return;
  const tactic = screen.queryByTestId('night-miss-tactic');
  fireEvent.click((tactic || screen.getByTestId('night-prompt-continue')) as HTMLElement);
};
const seat = (slot: number) => document.querySelector(`.live-seat-card[data-seat="${slot}"]`) as HTMLElement;

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); deactivateTableDecisionSelection(); });
afterEach(() => { cleanup(); deactivateTableDecisionSelection(); localStorage.clear(); sessionStorage.clear(); });

const saved = () => JSON.parse(localStorage.getItem('mafia_live_session')!);
const remove = async (slot: number) => {
  fireEvent.click(seat(slot));
  await press('Удалить');
  await press('Подтвердить удаление');
};

const resolvedFarewell = () => position('day_voting', [{ slot: 2, exit: 'voted_day' }], {
  roundNumber: 2, votingStage: 'resolved', activeSpeakerSlot: 2, votingFarewellQueue: [2],
  customTimerLabel: 'Прощальная речь #2',
  votingRounds: [{ round_number: 1, day_number: 1, is_revote: false, nominated_seats: [2], vote_counts: { 2: 10 }, eligible_voters: 10, parent_round_number: null, outcome: 'single_eliminated', eliminated_seats: [2], table_leave_votes: null }],
});

describe('judge engine: discipline after a vote already ended', () => {
  it.each([false, true])('keeps the next-vote cancellation for a living player removed during a voted-out player farewell (native journal: %s)', async (native) => {
    const initial = resolvedFarewell();
    await play({ ...initial, ...(native ? { protocolEvidence: advanceLiveEngineJournal(null, initial).evidence } : {}) });
    await remove(3);
    expect(saved().phase).toBe('day_voting');
    expect(saved().votingStage).toBe('resolved');
    expect(saved().activePlayers.find((p: any) => p.slot_num === 3)).toMatchObject({ alive: false, exit_reason: 'removed' });
    expect(saved().votingRounds[0]).toMatchObject({ outcome: 'single_eliminated', eliminated_seats: [2] });
    expect(saved().discipline).toMatchObject({ isNextVotingCancelled: true, pendingVotingCancellationPlayerIds: ['3'] });
    await press('Завершить последние речи');
    expect(saved().phase).toBe('night');
    expect(saved().discipline.isNextVotingCancelled).toBe(true);
    await press(/Включите музыку/);
    await press(/^Отстрел$/);
    await pressPast(/Проверка Дона/);
    await pressPast(/Проверка Шерифа/);
    await press(/Выключите музыку/);
    await pressPast(/Итоги ночи/);
    await press(/Зафиксировать ночь/);
    expect(saved().phase).toBe('day_speeches');
    expect(saved().discipline.isNextVotingCancelled).toBe(true);
    const aliveSeats = saved().activePlayers.filter((p: any) => p.alive).map((p: any) => p.slot_num);
    const starter = saved().dayStarterSlot;
    const ordered = [...aliveSeats.filter((s: number) => s >= starter), ...aliveSeats.filter((s: number) => s < starter)];
    for (const [index, slot] of ordered.entries()) {
      await press(`Речь #${slot}`);
      if (index === 0) {
        fireEvent.click(seat(8));
        await press('Выставить');
      }
      await press(`Завершить речь #${slot}`);
    }
    expect(saved().nominations).toEqual([8]);
    await press('К голосованию');
    expect(saved().phase).toBe('night');
    expect(saved().discipline.isNextVotingCancelled).toBe(false);
    expect(saved().nightLogs.at(-1)?.log).toContain('голосование отменено');
    if (native) {
      expect(saved().protocolEvidence.votes).toHaveLength(1);
      expect(saved().protocolEvidence.votes[0]).toMatchObject({ day_number: 1, outcome: 'single_eliminated', eliminated_seats: [2] });
    }
  });
  it('a further sanction on an already eliminated player during farewell does not clear a living removal cancellation', async () => {
    await play(resolvedFarewell());
    await remove(3);
    await remove(2);
    expect(saved().discipline).toMatchObject({ isNextVotingCancelled: true, pendingVotingCancellationPlayerIds: ['3'] });
    expect(saved().activePlayers.find((p: any) => p.slot_num === 2)).toMatchObject({ alive: false, exit_reason: 'removed' });
  });
  it('preserves the next-vote cancellation in the club zero-round extra speech', async () => {
    await play(position('day_voting', [], {
      roundNumber: 1, votingStage: 'resolved', activeSpeakerSlot: 2, breakSpeechSlot: 2, zeroRoundRule: 'club',
      customTimerLabel: 'Доп. речь #2', timeLeft: 30, timerMax: 30,
      votingRounds: [{ round_number: 1, day_number: 0, is_revote: false, nominated_seats: [2, 8], vote_counts: { 2: 6, 8: 4 }, eligible_voters: 10, parent_round_number: null, outcome: 'no_elimination', eliminated_seats: [], table_leave_votes: null }],
    }));
    await remove(3);
    expect(saved().phase).toBe('day_voting');
    expect(saved().votingStage).toBe('resolved');
    expect(saved().activePlayers.find((p: any) => p.slot_num === 2)).toMatchObject({ alive: true });
    expect(saved().discipline).toMatchObject({ isNextVotingCancelled: true, pendingVotingCancellationPlayerIds: ['3'] });
  });
  it('sanctioning only an already eliminated player does not create a cancellation', async () => {
    await play(resolvedFarewell());
    await remove(2);
    expect(saved().votingStage).toBe('resolved');
    expect(saved().discipline).toMatchObject({ isNextVotingCancelled: false, pendingVotingCancellationPlayerIds: [] });
    expect(saved().votingRounds[0]).toMatchObject({ outcome: 'single_eliminated', eliminated_seats: [2] });
  });
  it.each([false, true])('removal while votes are still being counted consumes only the current voting cancellation (decided: %s)', async (decided) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const assignments = decided ? { 1: 8, 2: 8, 4: 8, 5: 8, 6: 8, 7: 8 } : { 1: 8, 2: 8 };
      await play(position('day_voting', [], {
        roundNumber: 2, votingStage: 'collecting', nominations: [8, 9], votesByPlayer: assignments,
        votes: { 8: Object.keys(assignments).length, 9: 0 },
        votingRounds: [{ round_number: 1, day_number: 1, is_revote: false, nominated_seats: [8, 9], vote_counts: { 8: Object.keys(assignments).length, 9: 0 }, eligible_voters: 10, parent_round_number: null, outcome: 'pending', eliminated_seats: [], table_leave_votes: null }],
      }));
      const fold = screen.queryByRole('button', { name: 'Свернуть' });
      if (fold) fireEvent.click(fold);
      fireEvent.pointerDown(seat(3), { button: 0, clientX: 10, clientY: 10 });
      await vi.advanceTimersByTimeAsync(700);
      fireEvent.pointerUp(seat(3));
      fireEvent.click(seat(3));
      await press('Удалить');
      await press('Подтвердить удаление');
      expect(saved().activePlayers.find((p: any) => p.slot_num === 3)).toMatchObject({ alive: false, exit_reason: 'removed' });
      expect(saved().discipline).toMatchObject({ isNextVotingCancelled: false, pendingVotingCancellationPlayerIds: [] });
      expect(saved().phase).toBe(decided ? 'day_voting' : 'night');
      if (decided) expect(saved().votingRounds[0]).toMatchObject({ eligible_voters: 9 });
    } finally { vi.useRealTimers(); }
  });

});
