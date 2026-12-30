import { organizerHeaders } from '../../lib/organizerAuth.ts';
import { isOpenEvening } from '../../lib/eveningStatus.ts';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { canHostEveningFormat } from '../../lib/hostFormats.ts';
import { AlertCircle, Search, UserPlus, Users, X } from 'lucide-react';
import { api, type EveningParticipant, type EveningTable, type GameEvening, type Player } from '../../lib/api';
import { clubGamesApi, type ClubGameRecord } from '../../lib/clubGamesApi';
import { allowedTableSizes, tableRolesLabel } from '../../lib/tableComposition.ts';
import { getRotationPriority, sortEveningRotationCandidates, type RotationPreviousGame } from '../../lib/eveningRotation.ts';
import { isEveningGameEligible, toggleParticipantInSeats } from '../../lib/eveningRoster';
import { getEveningAttendanceFact } from '../../lib/eveningResponse';
import { PlayerAvatar } from '../ui/PlayerAvatar';
import { JudgeAssignmentFields, type JudgeIdentityMode } from './JudgeAssignmentFields';
import TableScoutingCard from './TableScoutingCard.tsx';
import { formatRubles } from '../../lib/formatRubleAmount.ts';
import { readJsonResponse } from '../../lib/requestJson.ts';
// An error answer is an error, not an empty seating (architecture item 5, 2026-11-03).
const okJson = (response: Response) => readJsonResponse(response, 'Не удалось загрузить рассадку');

interface EveningGameCreateSheetProps {
  evening: GameEvening;
  tables: EveningTable[];
  participants: EveningParticipant[];
  games: ClubGameRecord[];
  onClose: () => void;
  onCreated: (game: ClubGameRecord) => void;
}

// «Может вести» marks (src/lib/hostFormats.ts); the server checks the same rule.
const playerCanJudgeFormat = (player: Player, format: string) => canHostEveningFormat(player as any, format);

const gameIsCompleted = (game: ClubGameRecord) => game.status === 'completed' || Boolean(game.club_protocol?.protocol?.winner_team);

const priorityLabel = (reason: ReturnType<typeof getRotationPriority>['reason']) => {
  if (reason === 'sat_out') return 'Не играл прошлую';
  if (reason === 'early_exit') return 'ПУ / нулевой круг';
  if (reason === 'winner') return 'Победившая команда';
  return 'Кандидат на пропуск';
};

const shuffledCopy = <T,>(items: T[]): T[] => {
  const shuffled = items.slice();
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
};

export const EveningGameCreateSheet: React.FC<EveningGameCreateSheetProps> = ({ evening, tables, participants, games, onClose, onCreated }) => {
  const [selectedTableId, setSelectedTableId] = useState(tables[0]?.id || '');
  const [judgeMode, setJudgeMode] = useState<JudgeIdentityMode>('linked');
  const [judgePlayerId, setJudgePlayerId] = useState('');
  const [judgeName, setJudgeName] = useState('');
  const [eveningJudgeId, setEveningJudgeId] = useState('');
  const [eveningGuestJudgeName, setEveningGuestJudgeName] = useState('');
  const [judgePickerOpen, setJudgePickerOpen] = useState(false);
  const autoPlanned = useRef(false);
  const [crmPlayers, setCrmPlayers] = useState<Player[]>([]);
  const [roster, setRoster] = useState<EveningParticipant[]>(participants);
  const [seats, setSeats] = useState<string[]>(Array(10).fill(''));
  const [plannedSlotId, setPlannedSlotId] = useState('');
  const [plannedSlots, setPlannedSlots] = useState<Array<{ id: string; slot_number: number; status?: string }>>([]);
  const [plannedSeats, setPlannedSeats] = useState<Array<{ slot_id: string; tableId: string; seat: number; playerId: string; started?: number | boolean }>>([]);
  const [planLoaded, setPlanLoaded] = useState(false);
  useEffect(() => {
    let current = true;
    Promise.all([
      fetch(`/api/evenings/${encodeURIComponent(evening.id)}/slots`, { credentials: 'include', headers: organizerHeaders(false) }).then(okJson),
      fetch(`/api/evenings/${encodeURIComponent(evening.id)}/seating`, { credentials: 'include', headers: organizerHeaders(false) }).then(okJson),
    ]).then(([plan, placement]) => {
      if (!current) return;
      setPlannedSlots(plan.slots || []);
      setPlannedSeats(placement.seats || []);
      setPlanLoaded(true);
    }).catch(() => setPlanLoaded(true));
    return () => { current = false; };
  }, [evening.id]);
  const [query, setQuery] = useState('');
  const [manualPlayerQuery, setManualPlayerQuery] = useState('');
  const [guestNickname, setGuestNickname] = useState('');
  const [addingParticipant, setAddingParticipant] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Prepayment at the table (NOVICE/RATING): seated players who still owe, returned by the server.
  const [unpaid, setUnpaid] = useState<Array<{ participant_id: string; nickname: string; amount_due: number; amount_paid: number }>>([]);
  const [payingId, setPayingId] = useState<string | null>(null);

  useEffect(() => {
    setRoster((current) => {
      const merged = new Map(current.map((participant) => [participant.id, participant]));
      participants.forEach((participant) => merged.set(participant.id, participant));
      return Array.from(merged.values());
    });
  }, [participants]);

  const completedGames = useMemo(() => games.filter(gameIsCompleted), [games]);
  const lastCompletedGame = useMemo(() => completedGames.slice().sort((a, b) => b.id - a.id)[0] || null, [completedGames]);
  const previousRotationGame = useMemo<RotationPreviousGame | null>(() => {
    if (!lastCompletedGame?.club_protocol) return null;
    return {
      protocol: lastCompletedGame.club_protocol.protocol,
      player_results: lastCompletedGame.club_protocol.player_results,
    };
  }, [lastCompletedGame]);

  const playCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const game of completedGames) {
      for (const result of game.club_protocol?.player_results || []) {
        const participantId = String(result.participant_id || '');
        if (participantId) counts.set(participantId, (counts.get(participantId) || 0) + 1);
      }
    }
    return counts;
  }, [completedGames]);

  const linkedJudgePlayerId = judgeMode === 'linked' ? String(judgePlayerId || '') : '';
  const eligible = useMemo(() => sortEveningRotationCandidates(
    roster
      .filter((participant) => isEveningGameEligible(participant) && (!linkedJudgePlayerId || String(participant.player_id || '') !== linkedJudgePlayerId))
      .map((participant) => ({ ...participant, play_count: playCounts.get(participant.id) || 0 })),
    previousRotationGame,
  ), [roster, playCounts, previousRotationGame, linkedJudgePlayerId]);
  const byId = useMemo(() => new Map(roster.map((participant) => [participant.id, participant])), [roster]);
  const byPlayerId = useMemo(() => new Map(
    roster.filter((participant) => String(participant.player_id || '').trim()).map((participant) => [String(participant.player_id), participant]),
  ), [roster]);
  const eligibleIds = useMemo(() => new Set(eligible.map((participant) => participant.id)), [eligible]);
  // The judge of a game is chosen from the evening's own list (owner, 2026-11-16: «чтобы ведущий игры выбирался из списка
  // вечера (а то сейчас там можно любого выбрать)»): who answered «Иду»/«Опоздаю» or came, the evening judge and the
  // judges of its tables. A judge chosen earlier stays in the list so an open game never loses him.
  const eveningPeopleIds = useMemo(() => new Set([
    ...roster.filter((participant) => !participant.left_at && (isEveningGameEligible(participant) || ['going', 'late'].includes(String(participant.response_status || '')))).map((participant) => String(participant.player_id || '')),
    eveningJudgeId, judgePlayerId, ...tables.map((table) => String(table.host_player_id || '')),
  ].filter(Boolean)), [roster, eveningJudgeId, judgePlayerId, tables]);
  const judgePlayers = useMemo(() => crmPlayers
    .filter((player) => eveningPeopleIds.has(String(player.id)) && playerCanJudgeFormat(player, evening.format))
    .slice()
    .sort((a, b) => a.nickname.localeCompare(b.nickname, 'ru')), [crmPlayers, evening.format, eveningPeopleIds]);
  const manualCandidates = useMemo(() => {
    const q = manualPlayerQuery.trim().toLocaleLowerCase('ru-RU');
    if (!q) return [];
    return crmPlayers
      .filter((player) => {
        if (linkedJudgePlayerId && String(player.id) === linkedJudgePlayerId) return false;
        const existing = byPlayerId.get(String(player.id));
        if (existing && isEveningGameEligible(existing)) return false;
        return player.nickname.toLocaleLowerCase('ru-RU').includes(q)
          || String(player.full_name || '').toLocaleLowerCase('ru-RU').includes(q);
      })
      .slice()
      .sort((a, b) => a.nickname.localeCompare(b.nickname, 'ru'))
      .slice(0, 8);
  }, [crmPlayers, manualPlayerQuery, byPlayerId, linkedJudgePlayerId]);
  const visible = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('ru-RU');
    return eligible.filter((participant) => !q || participant.nickname.toLocaleLowerCase('ru-RU').includes(q));
  }, [eligible, query]);
  const selectedParticipantIds = seats.filter(Boolean);
  const selectedCount = selectedParticipantIds.length;
  // Table size (user-approved 2026-09-24): 10 players; a novice evening may seat 8 or 9.
  const tableSizes = allowedTableSizes(evening.format);
  const minTable = tableSizes[0];
  const smallTablesAllowed = tableSizes.length > 1;
  // Seats are numbered from #1 without gaps, so a smaller table takes the first seats.
  const seatsContiguous = seats.slice(0, selectedCount).every(Boolean);
  const sizeReady = tableSizes.includes(selectedCount) && seatsContiguous;
  const eveningCanStart = isOpenEvening(evening);
  const missingPresent = Math.max(0, minTable - eligible.length);
  // Registered or answered «going» but attendance not marked yet: the usual reason for a short list.
  const awaitingList = roster.filter((participant) => !eligibleIds.has(participant.id) && (!linkedJudgePlayerId || String(participant.player_id || '') !== linkedJudgePlayerId) && getEveningAttendanceFact(participant) === 'pending' && !['declined', 'cancelled'].includes(String(participant.registration_status || '')) && participant.response_status !== 'declined');
  const awaitingArrival = awaitingList.length;

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    void api.getPlayers()
      .then((items) => setCrmPlayers(items.slice().sort((a, b) => a.nickname.localeCompare(b.nickname, 'ru'))))
      .catch(() => setCrmPlayers([]));
    // The «Судья вечера» is suggested for every new game; it can be changed right here.
    void fetch(`/api/evenings/${encodeURIComponent(evening.id)}/staff`, { credentials: 'include' })
      .then((response) => (response.ok ? response.json() : null))
      .then((staff) => {
        const judgeId = staff?.judge?.player_id ? String(staff.judge.player_id) : '';
        if (judgeId) {
          setEveningJudgeId(judgeId);
          setJudgePlayerId((current) => current || judgeId);
        } else if (staff?.judge?.nickname) {
          const name = String(staff.judge.nickname);
          setEveningGuestJudgeName(name);
          setJudgeMode('external');
          setJudgeName(name);
          setJudgePlayerId('');
        }
      })
      .catch(() => undefined);
    return () => { document.body.style.overflow = previousOverflow; };
  }, []);

  // The seating of a planned game fills the table at once (owner, 2026-11-03: «рассадка не подтягивается в новую игру» — the
  // load button waited for the optional «Стол» field, which nobody fills). The game's own table is taken from the plan.
  const loadPlannedSeats = (slotId: string, tableId = selectedTableId) => {
    const planned = plannedSeats.filter(item => item.slot_id === slotId);
    const table = tableId && planned.some(item => item.tableId === tableId) ? tableId : planned[0]?.tableId || '';
    if (!table) return;
    if (table !== selectedTableId) changeTable(table);
    const next = Array(10).fill('');
    for (const assigned of planned.filter(item => item.tableId === table)) {
      const participant = byPlayerId.get(String(assigned.playerId));
      if (participant && eligibleIds.has(participant.id) && assigned.seat >= 1 && assigned.seat <= 10) next[assigned.seat - 1] = participant.id;
    }
    setSeats(next);
  };
  const choosePlannedSlot = (slotId: string) => { setPlannedSlotId(slotId); if (slotId) loadPlannedSeats(slotId); };
  const changeTable = (tableId: string) => {
    setSelectedTableId(tableId);
    const table = tables.find((item) => item.id === tableId);
    // The first table is judged by the evening judge, another table by its own judge (owner, 2026-11-15).
    const tableJudgeId = tableId && tableId !== tables[0]?.id ? String(table?.host_player_id || '') : eveningJudgeId;
    if (tableJudgeId) {
      setJudgeMode('linked');
      changeJudgePlayer(tableJudgeId);
    } else if ((!tableId || tableId === tables[0]?.id) && eveningGuestJudgeName) {
      setJudgeMode('external'); setJudgeName(eveningGuestJudgeName); setJudgePlayerId('');
    }
  };

  // Planned players whose arrival is not marked yet: their seats wait for «Пришёл».
  const absentPlanned = plannedSeats
    .filter((item) => item.slot_id === plannedSlotId && item.tableId === selectedTableId)
    .map((item) => ({ seat: item.seat, participant: byPlayerId.get(String(item.playerId)) }))
    .filter((item) => item.participant && !eligibleIds.has(item.participant.id));
  const planNote = absentPlanned.length
    ? `Не отмечен приход — места пустые: ${absentPlanned.map((item) => `№${item.seat} ${item.participant!.nickname}`).join(', ')}. Отметьте «Пришёл» — игрок сядет на своё место.`
    : '';

  // The next game of the evening plan opens with its seating already on the table (owner, 2026-11-15).
  useEffect(() => {
    if (autoPlanned.current || !planLoaded || roster.length === 0) return;
    autoPlanned.current = true;
    const startedSlots = new Set(plannedSeats.filter((item) => Number(item.started)).map((item) => item.slot_id));
    const next = plannedSlots
      .filter((slot) => (!slot.status || slot.status === 'open') && !startedSlots.has(slot.id))
      .sort((a, b) => Number(a.slot_number) - Number(b.slot_number))[0];
    if (!next) return;
    setPlannedSlotId(next.id);
    if (plannedSeats.some((item) => item.slot_id === next.id)) loadPlannedSeats(next.id);
  }, [planLoaded, plannedSlots, plannedSeats, roster.length]);

  const changeJudgePlayer = (playerId: string) => {
    setJudgePlayerId(playerId);
    if (!playerId) return;
    setSeats((previous) => previous.map((participantId) => {
      const participant = participantId ? byId.get(participantId) : null;
      return participant && String(participant.player_id || '') === String(playerId) ? '' : participantId;
    }));
  };

  const toggle = (participantId: string) => {
    const participant = byId.get(participantId);
    if (linkedJudgePlayerId && participant && String(participant.player_id || '') === linkedJudgePlayerId) {
      setError('Судья этой игры не может одновременно быть игроком.');
      return;
    }
    setSeats((previous) => toggleParticipantInSeats(previous, participantId));
  };

  const selectNewParticipant = (participant: EveningParticipant) => {
    setRoster((previous) => {
      const next = previous.filter((item) => item.id !== participant.id);
      return [...next, participant];
    });
    setSeats((previous) => toggleParticipantInSeats(previous, participant.id));
  };

  // «Одно окно» (owner, 2026-11-02): mark a registered player as arrived and seat them without leaving the game sheet.
  const arriveAndSeat = async (participant: EveningParticipant) => {
    if (addingParticipant) return;
    setAddingParticipant(true);
    setError(null);
    try {
      const updated = await api.updateParticipant(participant.id, { attendance_status: 'attended' });
      // A player with a seat in the planned game takes that seat (owner, 2026-11-15).
      const planned = plannedSeats.find((item) => item.slot_id === plannedSlotId && item.tableId === selectedTableId && String(item.playerId) === String(updated.player_id || ''));
      if (planned && planned.seat >= 1 && planned.seat <= 10) {
        setRoster((previous) => [...previous.filter((item) => item.id !== updated.id), updated]);
        setSeats((previous) => previous[planned.seat - 1] ? toggleParticipantInSeats(previous, updated.id) : previous.map((value, index) => index === planned.seat - 1 ? updated.id : value));
      } else selectNewParticipant(updated);
    } catch (err: any) {
      setError(err?.message || 'Не удалось отметить приход');
    } finally {
      setAddingParticipant(false);
    }
  };

  const addKnownPlayer = async (player: Player) => {
    if (addingParticipant) return;
    setAddingParticipant(true);
    setError(null);
    try {
      const existing = byPlayerId.get(String(player.id));
      if (existing) {
        setSeats((previous) => toggleParticipantInSeats(previous, existing.id));
      } else {
        const added = await api.addParticipant(evening.id, {
          player_id: player.id,
          response_status: 'unanswered',
          amount_due: evening.default_price,
        });
        selectNewParticipant(added);
      }
      setManualPlayerQuery('');
    } catch (err: any) {
      setError(err?.message || 'Не удалось добавить игрока на вечер');
    } finally {
      setAddingParticipant(false);
    }
  };

  const addGuest = async () => {
    if (addingParticipant) return;
    setAddingParticipant(true);
    setError(null);
    try {
      const added = await api.addParticipant(evening.id, {
        nickname: guestNickname.trim() || 'Гость без профиля',
        response_status: 'unanswered',
        amount_due: evening.default_price,
      });
      selectNewParticipant(added);
      setGuestNickname('');
    } catch (err: any) {
      setError(err?.message || 'Не удалось добавить гостя');
    } finally {
      setAddingParticipant(false);
    }
  };

  // «Судья регистрирует профиль игрока» (owner, 2026-11-02): a person without a profile gets a real one right here and sits in the game.
  const createProfileAndAdd = async () => {
    const nickname = guestNickname.trim();
    if (!nickname || addingParticipant) return;
    setAddingParticipant(true);
    setError(null);
    try {
      const created = await api.createPlayer({ nickname, source: 'manual', contact_status: 'normal' } as any);
      const added = await api.addParticipant(evening.id, {
        player_id: created.id,
        response_status: 'unanswered',
        amount_due: evening.default_price,
      });
      selectNewParticipant(added);
      setGuestNickname('');
    } catch (err: any) {
      setError(err?.message || 'Не удалось создать профиль');
    } finally {
      setAddingParticipant(false);
    }
  };

  const clearSeat = (index: number) => setSeats((previous) => previous.map((value, seatIndex) => seatIndex === index ? '' : value));
  const autoSelect = () => {
    const randomized = eligible.slice();
    let start = 0;
    while (start < randomized.length) {
      const first = randomized[start];
      const firstPriority = getRotationPriority(first.id, previousRotationGame);
      const firstPlayCount = Number(first.play_count || 0);
      let end = start + 1;
      while (end < randomized.length) {
        const next = randomized[end];
        const nextPriority = getRotationPriority(next.id, previousRotationGame);
        const samePriority = nextPriority.tier === firstPriority.tier
          && (firstPriority.reason !== 'loser' || nextPriority.survival === firstPriority.survival)
          && Number(next.play_count || 0) === firstPlayCount;
        if (!samePriority) break;
        end += 1;
      }
      randomized.splice(start, end - start, ...shuffledCopy(randomized.slice(start, end)));
      start = end;
    }
    const selected = randomized.slice(0, 10).map((participant) => participant.id);
    if (!tableSizes.includes(selected.length)) return;
    setSeats([...selected, ...Array(Math.max(0, 10 - selected.length)).fill('')].slice(0, 10));
  };
  const create = async () => {
    if (!eveningCanStart || creating || !sizeReady || (judgeMode === 'linked' && !judgePlayerId) || (judgeMode === 'external' && !judgeName.trim())) return;
    if (linkedJudgePlayerId && seats.some((participantId) => String(byId.get(participantId)?.player_id || '') === linkedJudgePlayerId)) {
      setError('Судья этой игры не может одновременно быть игроком.');
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const linkedJudge = judgeMode === 'linked'
        ? crmPlayers.find((player) => String(player.id) === String(judgePlayerId))
        : null;
      const created = await clubGamesApi.create(evening.id, {
        evening_table_id: selectedTableId || null,
        planned_slot_id: plannedSlotId || undefined,
        judge_player_id: judgeMode === 'linked' ? judgePlayerId : null,
        judge_name: judgeMode === 'linked' ? (linkedJudge?.nickname || null) : (judgeName.trim() || null),
        judge_guest: judgeMode === 'external',
        seats: seats.slice(0, selectedCount).map((participantId, index) => ({ participant_id: participantId, seat_number: index + 1 })),
      });
      setUnpaid([]);
      onCreated(created);
    } catch (err: any) {
      if (err?.body?.code === 'prepayment_required' && Array.isArray(err.body.unpaid)) {
        setUnpaid(err.body.unpaid);
        setError(null);
        return;
      }
      setError(err?.message || 'Не удалось создать игру');
    } finally {
      setCreating(false);
    }
  };

  // The debtor list belongs to the lineup the server checked; a changed lineup must be re-checked.
  useEffect(() => { setUnpaid([]); }, [seats]);

  const markPrepaid = async (row: { participant_id: string; amount_due: number }) => {
    if (payingId || !seats.includes(row.participant_id)) return;
    setPayingId(row.participant_id);
    try {
      await api.updateParticipant(row.participant_id, { amount_paid: Number(row.amount_due || 0), payment_status: 'paid' } as any);
      setUnpaid((current) => current.filter((item) => item.participant_id !== row.participant_id));
    } catch (err: any) {
      setError(err?.message || 'Не удалось отметить оплату');
    } finally {
      setPayingId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/80 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="flex max-h-[100dvh] w-full min-w-0 flex-col gap-3 overflow-y-auto overflow-x-hidden overscroll-contain rounded-t-[24px] border border-border-soft bg-surface-1 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-text-primary sm:max-h-[92dvh] sm:max-w-2xl sm:rounded-[24px] sm:pb-4">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1"><h3 className="text-[18px] font-black">Новая игра</h3></div>
          <button type="button" onClick={onClose} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] bg-surface-2 text-text-muted hover:text-text-primary"><X className="h-4 w-4" /></button>
        </div>

        {error ? <div className="flex items-start gap-2 rounded-[12px] border border-danger/25 bg-danger-soft px-3 py-2.5 text-[11px] text-danger"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><span>{error}</span></div> : null}
        {unpaid.length ? (
          <section data-testid="game-prepayment-required" className="rounded-[14px] border border-warning/30 bg-warning-soft/40 p-3">
            <div className="text-[13px] font-bold text-warning">Сначала предоплата</div>
            <p className="mt-0.5 text-[12px] leading-4 text-text-secondary">Эти игроки за столом ещё не оплатили вечер. Отметьте оплату — и создавайте игру.</p>
            <div className="mt-2 space-y-1.5">
              {unpaid.map((row) => (
                <div key={row.participant_id} className="flex min-h-11 items-center gap-2 rounded-[10px] bg-surface-1 px-2.5">
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate text-[13px] text-text-primary">{row.nickname}</strong>
                    <span className="text-[12px] text-text-muted">к оплате {formatRubles(row.amount_due - row.amount_paid)}</span>
                  </span>
                  <button type="button" disabled={Boolean(payingId)} onClick={() => void markPrepaid(row)} className="min-h-10 shrink-0 rounded-[9px] bg-success-soft px-3 text-[13px] font-bold text-success disabled:opacity-40">
                    {payingId === row.participant_id ? 'Сохраняем…' : 'Оплатил'}
                  </button>
                </div>
              ))}
            </div>
          </section>
        ) : null}
        {!eveningCanStart ? <div className="flex items-start gap-2 rounded-[12px] border border-warning/25 bg-warning-soft px-3 py-2.5 text-[11px] text-warning"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><span>Сначала опубликуй вечер. Игры создаются только внутри опубликованного или уже активного вечера.</span></div> : null}
        {eveningCanStart && missingPresent > 0 ? <div className="flex items-start gap-2 rounded-[12px] border border-warning/25 bg-warning-soft px-3 py-2.5 text-[11px] text-warning"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><span>{awaitingArrival > 0 ? `Явка отмечена у ${eligible.length} из ${minTable} нужных, ещё ${awaitingArrival} записаны, но не отмечены. Отметь пришедших в «Добавить игрока или гостя».` : `Для игры не хватает ${missingPresent} ${missingPresent === 1 ? 'пришедшего участника' : 'пришедших участников'}. Добавь игрока или гостя ниже.`}</span></div> : null}

        <div data-testid="game-setup-row" className="space-y-2 rounded-[14px] border border-border-soft bg-surface-2 p-3">
          {plannedSlots.length > 0 ? <label className="flex min-h-11 items-center justify-between gap-3 text-[13px] text-text-secondary">Игра
            <select data-testid="planned-slot-select" value={plannedSlotId} onChange={event => choosePlannedSlot(event.target.value)} className="min-h-11 min-w-0 rounded-xl border border-border-soft bg-surface-1 px-3 text-[13px] font-bold text-text-primary">
              <option value="">Без плана</option>
              {plannedSlots.map(slot => <option key={slot.id} value={slot.id}>№{slot.slot_number} по плану</option>)}
            </select>
          </label> : null}
          {tables.length > 1 ? <label className="flex min-h-11 items-center justify-between gap-3 text-[13px] text-text-secondary">Стол
            <select data-testid="table-select" value={selectedTableId} onChange={(event) => changeTable(event.target.value)} className="min-h-11 min-w-0 rounded-xl border border-border-soft bg-surface-1 px-3 text-[13px] font-bold text-text-primary">{tables.map((table) => <option key={table.id} value={table.id}>{table.name}</option>)}</select>
          </label> : null}
          <div className="flex min-h-11 items-center justify-between gap-3 text-[13px] text-text-secondary">
            <span className="min-w-0">Судья: <strong data-testid="game-judge-name" className="text-text-primary">{judgeMode === 'linked' ? (crmPlayers.find((player) => String(player.id) === String(judgePlayerId))?.nickname || (judgePlayerId ? '…' : 'не выбран')) : (judgeName.trim() || 'не выбран')}</strong>{judgeMode === 'external' ? ' · гость' : ''}</span>
            <button type="button" data-testid="change-judge" onClick={() => setJudgePickerOpen(true)} className="min-h-11 shrink-0 rounded-xl border border-border-soft bg-surface-1 px-3 text-[13px] font-bold text-text-primary">Сменить</button>
          </div>
          {planNote ? <p role="status" className="text-[12px] text-warning">{planNote}</p> : null}
        </div>

        <div className="space-y-2 rounded-[16px] border border-border-soft bg-surface-2 p-2.5">
          <div className="flex items-center gap-1.5 text-[12px] font-black text-text-secondary"><Users className="h-3.5 w-3.5" />Рассадка · {smallTablesAllowed ? `${selectedCount} из 8–10` : `${selectedCount}/10`}</div>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
            {seats.map((participantId, index) => {
              const participant = participantId ? byId.get(participantId) : null;
              const isGuest = Boolean(participant && ((participant as any).is_guest || !String(participant.player_id || '').trim()));
              return <button key={index} type="button" data-testid={`game-seat-${index + 1}`} onClick={() => participantId && clearSeat(index)} className={`flex min-h-11 min-w-0 items-center gap-2 rounded-[11px] border px-2 py-1.5 text-left ${participant ? 'border-accent/40 bg-accent-soft' : 'border-border-soft bg-surface-1'}`}><span className="shrink-0 font-mono text-[11px] font-black text-text-muted">{index + 1}</span><span className="min-w-0 flex-1"><span className={`block break-words text-[12px] font-bold leading-tight ${participant ? 'text-text-primary' : 'text-text-muted'}`}>{participant?.nickname || '—'}</span>{isGuest ? <span className="block text-[10px] font-black uppercase text-text-muted">без профиля</span> : null}</span></button>;
            })}
          </div>
          <p className="text-[11px] text-text-muted">Нажми на место, чтобы освободить его; игрока — в списке ниже.</p>
          {selectedCount === 0 ? <button type="button" data-testid="auto-select" onClick={autoSelect} disabled={eligible.length < minTable} className="min-h-11 w-full rounded-[11px] bg-accent px-2 text-[13px] font-black text-white disabled:opacity-30">Подобрать</button> : null}
          {smallTablesAllowed && tableSizes.includes(selectedCount) ? (
            <p data-testid="table-roles" className="rounded-[10px] bg-surface-1 px-2.5 py-2 text-[11px] font-semibold leading-4 text-text-secondary">Стол на {selectedCount}: {tableRolesLabel(selectedCount)}.</p>
          ) : null}
        </div>

        <TableScoutingCard participantIds={selectedParticipantIds} />

        <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wide text-text-muted"><span>Пришли · можно посадить</span><span>{visible.length}</span></div>
        <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Поиск участника" className="w-full rounded-[12px] border border-border-soft bg-surface-2 py-2.5 pl-9 pr-3 text-[13px] text-text-primary outline-none placeholder:text-text-muted" /></div>
        <div className="grid shrink-0 grid-cols-2 content-start gap-2 pr-1">
          {visible.map((participant) => {
            const seatIndex = seats.indexOf(participant.id); const selected = seatIndex >= 0;
            const priority = getRotationPriority(participant.id, previousRotationGame);
            const isGuest = Boolean((participant as any).is_guest || !String(participant.player_id || '').trim());
            return <button key={participant.id} type="button" onClick={() => toggle(participant.id)} className={`flex min-w-0 items-center gap-2 rounded-[12px] border p-2.5 text-left ${selected ? 'border-accent bg-accent-soft' : 'border-border-soft bg-surface-2'}`}>{isGuest ? <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border-soft bg-surface-1 text-[10px] font-black text-text-muted">Г</div> : <PlayerAvatar nickname={participant.nickname} playerId={participant.player_id} forceStoredLookup size="sm" />}<div className="min-w-0 flex-1"><strong className="block break-words text-[11px] leading-tight text-text-primary">{participant.nickname}</strong><span className="block break-words text-[10px] leading-snug text-text-muted">{isGuest ? 'Гость без профиля' : priorityLabel(priority.reason)} · игр {participant.play_count}</span></div>{selected && <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px] bg-accent text-[10px] font-black text-white">{seatIndex + 1}</span>}</button>;
          })}
          {visible.length === 0 && <div className="col-span-2 py-8 text-center text-[12px] text-text-muted">Участников не найдено</div>}
        </div>

        <details open={eveningCanStart && missingPresent > 0} data-testid="add-player-section" className="rounded-[16px] border border-border-soft bg-surface-2">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-3 py-2.5 text-[12px] font-black text-text-secondary"><UserPlus className="h-4 w-4" />Добавить игрока или гостя{awaitingList.length ? ` · не отмечены ${awaitingList.length}` : ''}</summary>
          <div className="space-y-3 border-t border-border-soft p-3">
            {awaitingList.length > 0 ? <section data-testid="awaiting-arrival" className="space-y-2 rounded-[12px] border border-border-soft bg-surface-1 p-2.5">
          <div className="flex items-center justify-between gap-2 text-[10px] font-black uppercase tracking-wide text-text-muted"><span>Записаны, приход не отмечен</span><span>{awaitingList.length}</span></div>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {awaitingList.map((participant) => <div key={participant.id} className="flex min-w-0 items-center gap-2 rounded-[12px] border border-border-soft bg-surface-1 p-2">
              <PlayerAvatar playerId={participant.player_id} nickname={participant.nickname} size="xs" />
              <span className="min-w-0 flex-1 break-words text-[13px] font-semibold leading-snug text-text-primary">{participant.nickname}</span>
              <button type="button" data-testid={`arrive-and-seat-${participant.id}`} disabled={addingParticipant || !eveningCanStart} onClick={() => void arriveAndSeat(participant)} className="min-h-11 shrink-0 rounded-[10px] bg-success-soft px-3 text-[13px] font-bold text-success disabled:opacity-40">Пришёл · за стол</button>
            </div>)}
          </div>
        </section> : null}
            <div className="space-y-1.5">
              <div className="text-[10px] font-black uppercase tracking-wide text-text-muted">Игрок клуба</div>
              <input value={manualPlayerQuery} onChange={(event) => setManualPlayerQuery(event.target.value)} placeholder="Например, Фандорин" className="w-full rounded-[11px] border border-border-soft bg-surface-1 px-3 py-2.5 text-[12px] text-text-primary outline-none placeholder:text-text-muted" />
              {manualCandidates.length > 0 ? <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">{manualCandidates.map((player) => {
                const existing = byPlayerId.get(String(player.id));
                return <button key={player.id} type="button" disabled={addingParticipant} onClick={() => addKnownPlayer(player)} className="flex min-h-11 items-center gap-2 rounded-[11px] border border-border-soft bg-surface-1 px-2.5 text-left disabled:opacity-50"><PlayerAvatar nickname={player.nickname} playerId={player.id} forceStoredLookup size="sm" /><span className="min-w-0 flex-1"><strong className="block truncate text-[11px] text-text-primary">{player.nickname}</strong><span className="block truncate text-[10px] text-text-muted">{existing ? 'Уже на вечере · сделать доступным для игры' : 'Добавить на вечер и в игру'}</span></span></button>;
              })}</div> : manualPlayerQuery.trim() ? <div className="text-[10px] text-text-muted">Подходящих игроков вне доступного состава не найдено.</div> : null}
            </div>
            <div className="space-y-1.5 rounded-[12px] border border-border-soft bg-surface-1 p-2.5">
              <div className="text-[10px] font-black uppercase tracking-wide text-text-muted">Гость без профиля</div>
              <p className="text-[11px] leading-4 text-text-muted">Без профиля — только на этот вечер, без рейтинга.</p>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[1fr_auto]">
                <input value={guestNickname} onChange={(event) => setGuestNickname(event.target.value)} placeholder="Имя / ник · можно оставить пустым" className="min-h-11 rounded-[11px] border border-border-soft bg-surface-2 px-3 text-[12px] text-text-primary outline-none placeholder:text-text-muted" />
                <button type="button" disabled={addingParticipant} onClick={addGuest} className="min-h-11 rounded-[11px] bg-accent px-4 text-[10px] font-black text-white disabled:opacity-35">Добавить гостя в игру</button>
              </div>
              <button type="button" data-testid="create-profile-and-add" disabled={addingParticipant || !guestNickname.trim()} onClick={createProfileAndAdd} className="min-h-11 w-full rounded-[11px] border border-accent/40 bg-accent-soft px-4 text-[10px] font-black text-text-primary disabled:opacity-35">Создать профиль с этим ником и добавить в игру</button>
            </div>
          </div>
        </details>

        <button type="button" disabled={!eveningCanStart || !sizeReady || creating || (judgeMode === 'linked' && !judgePlayerId) || (judgeMode === 'external' && !judgeName.trim())} onClick={create} data-testid="create-game" className="min-h-12 w-full shrink-0 rounded-[12px] bg-accent text-[13px] font-black text-white disabled:opacity-35">{creating ? 'Создаём…' : !eveningCanStart ? 'Сначала опубликуй вечер' : selectedCount < minTable ? `Выбери ещё ${minTable - selectedCount}` : !seatsContiguous ? 'Заполни места подряд с #1' : selectedCount === 10 || !smallTablesAllowed ? 'Создать игру' : `Создать игру на ${selectedCount}`}</button>
      </div>
      {judgePickerOpen ? (
        <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/70 sm:items-center sm:p-4" role="dialog" aria-label="Судья игры">
          <div className="w-full max-w-md space-y-3 rounded-t-[20px] border border-border-soft bg-surface-1 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:rounded-[20px]">
            <div className="flex items-center justify-between gap-3"><h4 className="text-[16px] font-black">Судья игры</h4><button type="button" aria-label="Закрыть" onClick={() => setJudgePickerOpen(false)} className="flex h-11 w-11 items-center justify-center rounded-[12px] bg-surface-2 text-text-muted"><X className="h-4 w-4" /></button></div>
            <JudgeAssignmentFields
              mode={judgeMode}
              players={judgePlayers}
              judgePlayerId={judgePlayerId}
              judgeName={judgeName}
              disabled={creating}
              onModeChange={(mode) => { setJudgeMode(mode); if (mode === 'external') setJudgePlayerId(''); }}
              onJudgePlayerIdChange={changeJudgePlayer}
              onJudgeNameChange={setJudgeName}
            />
            <button type="button" data-testid="judge-picker-done" onClick={() => setJudgePickerOpen(false)} className="min-h-12 w-full rounded-[12px] bg-accent text-[13px] font-black text-white">Готово</button>
          </div>
        </div>
      ) : null}
    </div>
  );
};
