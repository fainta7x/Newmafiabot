import { invalidateAppReads } from '../../lib/appReadCache.ts';
import { organizerHeaders } from '../../lib/organizerAuth.ts';
import { countGames } from '../../lib/russianPlural';
import { useEffect, useMemo, useRef, useState } from 'react';
import { weeklyAnnouncementDueMs } from '../../lib/weeklyAnnouncementDue.ts';
import { Check, MessageCircle, RefreshCw, Search } from 'lucide-react';
import { api, type EveningParticipant } from '../../lib/api.ts';
import { guestContactHref } from '../../lib/guestContact.ts';
import { getEveningOperationalStatus } from '../../lib/eveningParticipantView.ts';
import { getEveningResponse } from '../../lib/eveningResponse.ts';
import { formatRubles } from '../../lib/formatRubleAmount.ts';
import { appConfirm } from '../../lib/appConfirm.ts';
import { CURSE_NAME } from '../../shared/playerCurse.ts';

type RegistrationState = 'games' | 'thinking' | 'declined' | 'unknown';
type Filter = 'all' | 'working' | 'expected' | 'present' | 'absent' | 'left' | RegistrationState;
type DeliveryFilter = 'all' | 'delivery' | 'not_sent';
type AudiencePlayer = {
  id: string;
  nickname: string;
  eligible_now?: boolean;
  response_status?: string;
  attention_status?: string;
  telegram_user_id?: string | null;
  telegram_username?: string | null;
  first_sent_at?: string | null;
  delivery_status?: string | null;
  last_error?: string | null;
  reminder_count?: number;
};
type Slot = {
  id: string;
  slot_number: number;
  starts_at: string;
  price?: number;
  participants?: Array<{ id: string; nickname: string; whole_evening?: boolean }>;
};
type Row = {
  playerId: string;
  nickname: string;
  participant: EveningParticipant | null;
  responseStatus: string;
  slots: Slot[];
  state: RegistrationState;
  telegramUserId: string | null;
  telegramUsername: string | null;
  firstSentAt: string | null;
  deliveryStatus: string;
  lastDeliveryError: string | null;
  reminderCount: number;
  eligibleNow: boolean;
  isGuest: boolean;
};

const STATE_LABELS: Record<RegistrationState, string> = {
  games: 'Идёт',
  thinking: 'Думает',
  declined: 'Не будет',
  unknown: 'Нет ответа',
};

// The answer decides the bucket; chosen games only split «идут» in two. A player
// switched to «Думает» keeps their games but must not be counted as coming.
const stateFor = (responseStatus: string): RegistrationState => {
  if (responseStatus === 'declined') return 'declined';
  if (responseStatus === 'thinking') return 'thinking';
  // «Иду» always means every game unless the player picked exact ones (owner, 2026-10-02): no «без игр» bucket.
  // «Приду позже» without games still counts as coming; its games stay empty until chosen.
  if (responseStatus === 'going' || responseStatus === 'late') return 'games';
  return 'unknown';
};

const slotTime = (value: string) => new Date(value).toLocaleTimeString('ru-RU', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Moscow',
});

const operational = (row: Row) => getEveningOperationalStatus({ ...row.participant, response_status: row.responseStatus, registration_status: row.responseStatus });
const isPresent = (row: Row) => operational(row) === 'present';
const isExpected = (row: Row) => Boolean(row.participant && operational(row) === 'expected');
const isWorking = (row: Row) => Boolean(row.participant && operational(row) !== 'declined');
const matchesResponseFilter = (row: Row, filter: RegistrationState, unified: boolean) => !unified ? row.state === filter : filter === 'games' ? ['expected','present'].includes(operational(row)) : operational(row) === filter;
const operationalOrder = ['present','expected','thinking','unknown','declined','absent','left'];
const attendanceLabel = (row: Row) => row.participant?.attendance_status === 'no_show' ? 'Не пришёл' : row.participant?.attendance_status === 'attended' ? (row.participant.left_at ? 'Ушёл' : 'На месте') : 'Явка не отмечена';

export default function EveningGameRegistrationDashboard({ eveningId, refreshKey = 0, active = true, onChanged, unified = false, onOpenPlayerCard, onEditGuest }: { eveningId: string; refreshKey?: number; active?: boolean; onChanged?: () => void; unified?: boolean; onOpenPlayerCard?: (id: string) => void; onEditGuest?: (participant: EveningParticipant) => void }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [allSlots, setAllSlots] = useState<Slot[]>([]);
  const [maxEveningPrice, setMaxEveningPrice] = useState(0);
  const [audienceCount, setAudienceCount] = useState(0);
  const [readonly, setReadonly] = useState(false);
  const [announcementDueMs, setAnnouncementDueMs] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savingStatusIds, setSavingStatusIds] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState('');
  const [deliveryWarning, setDeliveryWarning] = useState('');
  const [filter, setFilter] = useState<Filter>(unified ? 'working' : 'unknown');
  const [showDelivery, setShowDelivery] = useState(!unified);
  const [showFilters, setShowFilters] = useState(false);
  const [attendanceOpen, setAttendanceOpen] = useState<string | null>(null);
  const [deliveryFilter, setDeliveryFilter] = useState<DeliveryFilter>('all');
  const [search, setSearch] = useState('');
  const [editingResponseId, setEditingResponseId] = useState<string | null>(null);
  const [editingPlayerId, setEditingPlayerId] = useState<string | null>(null);
  const [editingSlotIds, setEditingSlotIds] = useState<string[]>([]);
  // «Проклятье на понос» (owner, 2026-11-19): the bot marks on Friday 10:00 whoever ignored the invitation; here the organizer takes a wrong mark back.
  const [cursed, setCursed] = useState<Set<string>>(() => new Set());
  const [cursingId, setCursingId] = useState<string | null>(null);
  const applyCurses = (body: any) => setCursed(new Set((Array.isArray(body?.items) ? body.items : []).map((item: any) => String(item.player_id))));
  const loadCurses = async () => {
    try {
      const response = await fetch(`/api/crm/curses?evening_id=${encodeURIComponent(eveningId)}`, { credentials: 'include', headers: organizerHeaders(false) });
      if (response.ok) applyCurses(await response.json());
    } catch { /* the button just shows unpressed */ }
  };
  const uncurse = async (row: { playerId: string; nickname: string }) => {
    if (!await appConfirm(`Снять с ${row.nickname} «${CURSE_NAME}» за этот вечер? Неделя за этот вечер отменится.`)) return;
    const on = false;
    setCursingId(row.playerId);
    setError('');
    try {
      const response = await fetch('/api/crm/curses', { method: 'POST', credentials: 'include', headers: organizerHeaders(true), body: JSON.stringify({ evening_id: eveningId, player_id: row.playerId, on }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'Не удалось сохранить проклятье');
      applyCurses(body);
    } catch (curseError: any) {
      setError(curseError?.message || 'Не удалось сохранить проклятье');
    } finally {
      setCursingId(null);
    }
  };

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const headers = organizerHeaders(false);
      const [evening, audienceResponse, slotResponse] = await Promise.all([
        api.getEvening(eveningId),
        fetch(`/api/evenings/${encodeURIComponent(eveningId)}/announcement-overview`, { credentials: 'include', headers }),
        fetch(`/api/evenings/${encodeURIComponent(eveningId)}/slots`, { credentials: 'include', headers }),
      ]);
      const audienceBody = audienceResponse.ok ? await audienceResponse.json().catch(() => ({})) : {};
      setDeliveryWarning(audienceResponse.ok ? '' : 'Не удалось загрузить статус доставки. Ответы уже записавшихся игроков доступны, но список приглашённых может быть неполным.');
      const slotBody = slotResponse.ok ? await slotResponse.json().catch(() => ({})) : {};
      const audiencePlayers: AudiencePlayer[] = Array.isArray(audienceBody?.players) ? audienceBody.players : [];
      const slots: Slot[] = Array.isArray(slotBody?.slots) ? slotBody.slots : [];
      const participants = (evening.participants || []) as EveningParticipant[];
      // A guest (lead) has no player id: its row is keyed `guest:<id>`, and its games are looked up by the guest id.
      const isGuestParticipant = (participant: EveningParticipant) => Boolean((participant as any).is_guest);
      const rowKeyOf = (participant: EveningParticipant) => isGuestParticipant(participant) ? `guest:${participant.id}` : String(participant.player_id);
      const participantByPlayer = new Map(participants.map((participant) => [rowKeyOf(participant), participant]));
      const audienceByPlayer = new Map(audiencePlayers.map((player) => [String(player.id), player]));
      const slotByPlayer = new Map<string, Slot[]>();
      const wholeEveningIds = new Set<string>();
      for (const slot of slots) {
        for (const person of slot.participants || []) {
          // «Иду» without an exact plan is counted in every game by the server and shown as all games.
          // «Приду позже» records only intent, never a slot plan (BUSINESS_RULES), so it is filtered below.
          if (person.whole_evening) wholeEveningIds.add(String(person.id));
          const current = slotByPlayer.get(String(person.id)) || [];
          current.push(slot);
          slotByPlayer.set(String(person.id), current);
        }
      }

      const candidateIds = new Set<string>();
      audiencePlayers.filter((player) => Boolean(player.eligible_now)).forEach((player) => candidateIds.add(String(player.id)));
      participants.forEach((participant) => candidateIds.add(rowKeyOf(participant)));

      const nextRows: Row[] = Array.from(candidateIds).map((playerId) => {
        const participant = participantByPlayer.get(playerId) || null;
        const audience = audienceByPlayer.get(playerId);
        const responseStatus = participant ? getEveningResponse(participant) : String(audience?.response_status || 'unanswered');
        const isGuest = Boolean(participant && isGuestParticipant(participant));
        const slotKey = isGuest && participant ? String(participant.id) : playerId;
        const playerSlots = responseStatus === 'late' && wholeEveningIds.has(slotKey)
          ? []
          : (slotByPlayer.get(slotKey) || []).sort((a, b) => a.slot_number - b.slot_number);
        return {
          playerId,
          nickname: String(participant?.nickname || audience?.nickname || 'Игрок'),
          participant,
          responseStatus,
          slots: playerSlots,
          state: stateFor(responseStatus),
          telegramUserId: audience?.telegram_user_id ? String(audience.telegram_user_id) : null,
          telegramUsername: audience?.telegram_username ? String(audience.telegram_username) : null,
          firstSentAt: audience?.first_sent_at || null,
          deliveryStatus: String(audience?.delivery_status || 'not_sent'),
          lastDeliveryError: audience?.last_error || null,
          reminderCount: Number(audience?.reminder_count || 0),
          eligibleNow: Boolean(audience?.eligible_now),
          isGuest,
        };
      }).sort((a, b) => {
        const priority: Record<RegistrationState, number> = { unknown: 0, thinking: 1, games: 2, declined: 3 };
        return (unified ? operationalOrder.indexOf(operational(a)) - operationalOrder.indexOf(operational(b)) : priority[a.state] - priority[b.state]) || a.nickname.localeCompare(b.nickname, 'ru');
      });

      const dueMs = weeklyAnnouncementDueMs(String((evening as any).starts_at || ''));
      setAnnouncementDueMs(Number.isFinite(dueMs) ? dueMs : null);
      setReadonly(['completed','cancelled'].includes(String(evening.status || '')) || Boolean((evening as any).settled_at));
      setMaxEveningPrice(Number(slotBody?.event?.max_evening_price || 0));
      setAllSlots(slots);
      setAudienceCount(Number(audienceBody?.summary?.audience || audiencePlayers.filter((player) => player.eligible_now).length));
      setRows(nextRows);
    } catch (err: any) {
      setError(err?.message || 'Не удалось загрузить запись на игры');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  // Owner rule (2026-11-13): a change inside the list never reloads it in front of the organizer. The spinner is for the first load of an evening only;
  // later refreshes (after an answer or a game choice) update the rows quietly in place.
  const loadedEveningRef = useRef<string | null>(null);
  useEffect(() => {
    if (!active) return;
    const quiet = loadedEveningRef.current === eveningId;
    loadedEveningRef.current = eveningId;
    void load(quiet);
    void loadCurses();
  }, [eveningId, refreshKey, active]);

  const counts = useMemo(() => ({
    games: rows.filter(row => matchesResponseFilter(row, 'games', unified)).length,
    thinking: rows.filter(row => matchesResponseFilter(row, 'thinking', unified)).length,
    declined: rows.filter(row => matchesResponseFilter(row, 'declined', unified)).length,
    unknown: rows.filter(row => matchesResponseFilter(row, 'unknown', unified)).length,
  }), [rows, unified]);

  const deliveryFailed = (row: Row) => row.eligibleNow && matchesResponseFilter(row, 'unknown', unified) && !row.firstSentAt && row.deliveryStatus === 'failed';
  const failedCount = rows.filter(deliveryFailed).length;
  const sentCount = rows.filter((row) => row.eligibleNow && Boolean(row.firstSentAt)).length;
  const notSentCount = rows.filter((row) => row.eligibleNow && matchesResponseFilter(row, 'unknown', unified) && !row.firstSentAt && row.deliveryStatus !== 'failed').length;
  const visibleRows = useMemo(() => rows.filter((row) => {
    const query = search.trim().toLocaleLowerCase('ru-RU');
    if (query && !row.nickname.toLocaleLowerCase('ru-RU').includes(query)) return false;
    if (deliveryFilter === 'delivery' && !deliveryFailed(row)) return false;
    if (deliveryFilter === 'not_sent' && !(row.eligibleNow && matchesResponseFilter(row, 'unknown', unified) && !row.firstSentAt && row.deliveryStatus !== 'failed')) return false;
    if (query && unified) return true;
    if (filter === 'working') return isWorking(row);
    if (filter === 'expected') return isExpected(row);
    if (filter === 'present') return isPresent(row);
    if (filter === 'absent') return row.participant?.attendance_status === 'no_show';
    if (filter === 'left') return Boolean(row.participant?.left_at);
    return filter === 'all' || matchesResponseFilter(row, filter, unified);
  }), [filter, deliveryFilter, rows, search, unified]);

  const chatUrlFor = (row: Row) => {
    if (row.isGuest) return guestContactHref((row.participant as any)?.contact_kind, (row.participant as any)?.contact_value);
    const username = String(row.telegramUsername || row.participant?.telegram_username || '').trim().replace(/^@/, '');
    if (username) return `https://t.me/${username}`;
    const userId = String(row.telegramUserId || '').trim();
    return userId ? `tg://user?id=${encodeURIComponent(userId)}` : null;
  };

  // The weekly announcement (and the personal DMs with it) goes out by itself at this moment.
  const announcementWhen = (() => {
    if (!announcementDueMs || Date.now() >= announcementDueMs) return '';
    const moscowDay = (ms: number) => new Date(ms).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' });
    const time = new Date(announcementDueMs).toLocaleTimeString('ru-RU', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit' });
    const day = moscowDay(announcementDueMs) === moscowDay(Date.now())
      ? 'сегодня'
      : new Date(announcementDueMs).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow', weekday: 'long', day: 'numeric', month: 'long' });
    return `${day} в ${time} МСК`;
  })();

  const deliveryLabel = (row: Row) => {
    if (row.isGuest) return 'Гость · записан организатором';
    if (!row.eligibleNow) return 'Вне личной рассылки';
    if (row.firstSentAt) return `Анонс доставлен${row.reminderCount ? ` · напоминаний: ${row.reminderCount}` : ''}`;
    if (row.deliveryStatus === 'failed') return 'Анонс не доставлен';
    return announcementWhen ? `Анонс отправится ${announcementWhen}` : 'Анонс ещё не отправлен';
  };

  const setStatus = async (row: Row, status: 'going' | 'late' | 'thinking' | 'declined' | 'unanswered') => {
    if (savingStatusIds.has(row.playerId) || readonly) return;

    const previousResponseStatus = row.responseStatus;
    const previousState = row.state;
    const previousParticipant = row.participant;
    const optimisticState = stateFor(status);

    setError('');
    setSavingStatusIds((current) => {
      const next = new Set(current);
      next.add(row.playerId);
      return next;
    });
    setRows((current) => current.map((item) => item.playerId === row.playerId
      ? { ...item, responseStatus: status, state: optimisticState }
      : item));

    try {
      if (row.participant) {
        await api.updateParticipant(row.participant.id, { response_status: status } as any);
      } else {
        const createdParticipant = await api.addParticipant(eveningId, {
          player_id: row.playerId,
          table_id: null,
          response_status: 'unanswered',
          amount_due: 0,
        });
        await api.updateParticipant(createdParticipant.id, { response_status: status } as any);
      }

      await load(true);
      onChanged?.();
      setEditingResponseId(null);
    } catch (err: any) {
      setRows((current) => current.map((item) => item.playerId === row.playerId
        ? {
          ...item,
          participant: previousParticipant,
          responseStatus: previousResponseStatus,
          state: previousState,
        }
        : item));
      setError(err?.message || `Не удалось сохранить решение игрока ${row.nickname}`);
    } finally {
      setSavingStatusIds((current) => {
        const next = new Set(current);
        next.delete(row.playerId);
        return next;
      });
    }
  };

  const setAttendance = async (row: Row, patch: { attendance_fact?: 'pending' | 'attended_on_time' | 'attended_late' | 'no_show'; left?: boolean }) => {
    if (!row.participant || readonly || savingStatusIds.has(row.playerId)) return;
    setSavingStatusIds(current => new Set(current).add(row.playerId)); setError('');
    try {
      await api.updateParticipant(row.participant.id, patch);
      setAttendanceOpen(null); await load(true); onChanged?.();
    } catch (error: any) { setError(error?.message || 'Не удалось сохранить явку'); }
    finally { setSavingStatusIds(current => { const next = new Set(current); next.delete(row.playerId); return next; }); }
  };
  const markExpected = async (fact: 'attended_on_time' | 'no_show') => {
    const pending = rows.filter(row => row.participant && isExpected(row));
    if (readonly || !pending.length || savingStatusIds.size || savingId) return;
    if (!await appConfirm(fact === 'no_show' ? `Отметить всех оставшихся ожидаемых (${pending.length}) как не пришедших?` : `Отметить всех оставшихся ожидаемых (${pending.length}) как пришедших?`)) return;
    setSavingStatusIds(new Set(pending.map(row => row.playerId))); setError('');
    try { await api.bulkUpdateParticipants(eveningId, pending.map(row => ({ id: row.participant!.id, attendance_fact: fact } as Partial<EveningParticipant>))); await load(true); onChanged?.(); }
    catch (error: any) { setError(error?.message || 'Не удалось сверить явку'); }
    finally { setSavingStatusIds(new Set()); }
  };

  const openSlotEditor = (row: Row) => {
    if (editingPlayerId === row.playerId) {
      setEditingPlayerId(null);
      setEditingSlotIds([]);
      return;
    }
    setEditingPlayerId(row.playerId);
    setEditingSlotIds(row.slots.map((slot) => slot.id));
    setError('');
  };

  const toggleEditingSlot = (slotId: string) => {
    setEditingSlotIds((current) => current.includes(slotId)
      ? current.filter((id) => id !== slotId)
      : [...current, slotId]);
  };

  const saveInlineSlots = async (row: Row) => {
    if (savingId || readonly) return;
    setSavingId(row.playerId);
    setError('');
    try {
      const headers = organizerHeaders();
      const response = await fetch(
        `/api/evenings/${encodeURIComponent(eveningId)}/slots/player/${encodeURIComponent(row.playerId)}`,
        {
          method: 'PUT',
          credentials: 'include',
          headers,
          body: JSON.stringify({ slot_ids: editingSlotIds }),
        },
      );
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'Не удалось сохранить игры игрока');
      setEditingPlayerId(null);
      setEditingSlotIds([]);
      await load(true);
      onChanged?.();
    } catch (err: any) {
      setError(err?.message || 'Не удалось сохранить игры игрока');
    } finally {
      setSavingId(null);
    }
  };

  const editRawTotal = allSlots
    .filter((slot) => editingSlotIds.includes(slot.id))
    .reduce((sum, slot) => sum + Number(slot.price || 0), 0);
  const editTotal = maxEveningPrice > 0 ? Math.min(editRawTotal, maxEveningPrice) : editRawTotal;

  const filterItems: Array<{ id: Filter; label: string; count: number }> = [
    ...(unified ? [{ id: 'working' as const, label: 'Состав', count: rows.filter(isWorking).length }, { id: 'expected' as const, label: 'Ожидаем', count: rows.filter(isExpected).length }, { id: 'present' as const, label: 'На месте', count: rows.filter(isPresent).length }, { id: 'absent' as const, label: 'Не пришли', count: rows.filter(row => row.participant?.attendance_status === 'no_show').length }, { id: 'left' as const, label: 'Ушли', count: rows.filter(row => row.participant?.left_at).length }] : []),
    { id: 'unknown', label: 'Нет ответа', count: counts.unknown },
    { id: 'thinking', label: 'Думают', count: counts.thinking },
    { id: 'games', label: unified ? 'Идут / на месте' : 'Идут', count: counts.games },
    { id: 'declined', label: 'Не будут', count: counts.declined },
    { id: 'all', label: 'Все', count: rows.length },
  ];

  const primaryFilters: Filter[] = ['working', 'expected', 'present'];
  const isPrimary = (id: Filter) => primaryFilters.includes(id) || id === 'all';
  const extraSelection = !isPrimary(filter) ? filterItems.find(item => item.id === filter) : null;
  const renderFilter = (item: (typeof filterItems)[number]) => <button key={item.id} type="button" aria-label={`${item.count} ${item.label}`} aria-pressed={filter === item.id} onClick={() => setFilter(item.id)} className={`min-h-11 min-w-0 rounded-[10px] px-2 text-[12px] font-semibold ${filter === item.id ? 'bg-accent text-white' : 'bg-surface-2 text-text-secondary'}`}>{item.label} <span className="ml-1 opacity-70">{item.count}</span></button>;

  return (
    <section className="rounded-[16px] border border-border-soft bg-surface-1 p-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-bold text-text-primary">{unified ? 'Участники вечера' : 'Ответы игроков'}</h2>
          {!unified ? <p className="mt-1 text-[12px] leading-5 text-text-secondary">Ответ, доставка анонса, личный контакт и игры — в одном списке.</p> : null}
          {unified ? <button type="button" className="mt-2 min-h-11 rounded-lg bg-surface-2 px-2 text-[12px] text-text-secondary" aria-expanded={showDelivery} onClick={() => { if (!showDelivery) setShowFilters(true); setShowDelivery(value => !value); setDeliveryFilter('all'); }}>Доставка приглашений {showDelivery ? '▴' : '▾'}</button> : null}
          {showDelivery ? <p className="mt-1 text-[11px] text-text-muted">В рассылке: {audienceCount} · доставлено: {sentCount} · ошибок доставки: {failedCount}</p> : null}
          {showDelivery && !loading && !deliveryWarning ? <p data-testid="audience-explainer" className="mt-1 text-[11px] leading-4 text-text-muted">
            В списке все игроки клуба с привязанным Telegram, не на паузе и подходящие по уровню и формату этого вечера — не только записавшиеся.
            {notSentCount > 0 ? (announcementWhen
              ? ` Анонс отправится сам ${announcementWhen}, тогда бот напишет игрокам лично.`
              : sentCount === 0 && failedCount === 0
                ? ' «Анонс ещё не отправлен» у всех: по этому вечеру личная рассылка ещё не запускалась.'
                : ` «Анонс ещё не отправлен» у ${notSentCount}: личная рассылка до них ещё не дошла.`) : ''}
          </p> : null}
        </div>
        <button type="button" disabled={loading} onClick={() => { invalidateAppReads(); void load(true); }} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[11px] border border-border-soft bg-surface-2 text-text-secondary disabled:opacity-40" aria-label="Обновить">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="mt-3" role="group" aria-label="Фильтр по ответу">
        {unified ? <>
          <div className="grid grid-cols-3 gap-1.5">{filterItems.filter(item => primaryFilters.includes(item.id)).map(renderFilter)}</div>
          <div className="mt-1.5 grid grid-cols-2 gap-1.5">{filterItems.filter(item => item.id === 'all').map(renderFilter)}<button type="button" aria-expanded={showFilters} aria-controls="evening-extra-filters" onClick={() => setShowFilters(value => !value)} className={`min-h-11 min-w-0 rounded-[10px] px-2 text-[12px] font-semibold ${extraSelection && !showFilters ? 'bg-accent text-white' : 'bg-surface-2 text-text-secondary'}`}>{extraSelection && !showFilters ? `${extraSelection.label} ${extraSelection.count}` : 'Другие фильтры'} {showFilters ? '▴' : '▾'}</button></div>
          <div id="evening-extra-filters" hidden={!showFilters} className={showFilters ? 'mt-1.5 grid grid-cols-2 gap-1.5' : 'hidden'}>{showFilters ? filterItems.filter(item => !isPrimary(item.id)).map(renderFilter) : null}</div>
        </> : <><p className="mb-2 text-[12px] font-semibold text-text-secondary">Ответ игрока</p><div className="flex flex-wrap gap-1.5">{filterItems.map(renderFilter)}</div></>}
      </div>
      {showDelivery ? <div className="mt-3" role="group" aria-label="Фильтр доставки анонса">
        <p className="mb-1 text-[12px] text-text-muted">Доставка анонса</p>
        <div className="flex flex-wrap gap-1.5">
          {([{ id: 'all', label: 'Любая' }, { id: 'delivery', label: `Не доставлено · ${failedCount}` }, { id: 'not_sent', label: `Не отправлено · ${notSentCount}` }] as const).map((item) => <button key={item.id} type="button" aria-pressed={deliveryFilter === item.id} onClick={() => setDeliveryFilter(item.id)} className={`min-h-11 rounded-lg border px-2.5 text-[12px] ${deliveryFilter === item.id ? 'border-accent text-accent' : 'border-border-soft text-text-muted'}`}>{item.label}</button>)}
        </div>
      </div> : null}
      {unified && filter === 'expected' && !readonly && rows.some(isExpected) ? <div className="mt-3 grid grid-cols-2 gap-2"><button type="button" disabled={savingStatusIds.size > 0 || Boolean(savingId)} onClick={() => void markExpected('attended_on_time')} className="min-h-11 rounded-lg bg-success-soft text-success text-sm font-bold">Все были</button><button type="button" disabled={savingStatusIds.size > 0 || Boolean(savingId)} onClick={() => void markExpected('no_show')} className="min-h-11 rounded-lg bg-danger-soft text-danger text-sm font-bold">Остальных не было</button></div> : null}
      <label className="relative mt-3 block">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Найти игрока по имени" aria-label="Найти игрока" className="mobile-field w-full !pl-12" style={{ paddingLeft: 48 }} data-testid="responses-player-search" />
      </label>

      {error ? <div className="mt-3 rounded-[11px] bg-danger-soft px-3 py-2 text-[11px] text-danger">{error}</div> : null}
      {deliveryWarning ? <div className="mt-3 rounded-[11px] bg-warning-soft px-3 py-2 text-[12px] text-warning">{deliveryWarning}</div> : null}
      {readonly ? <div className="mt-3 rounded-[11px] bg-surface-2 px-3 py-2 text-[10px] text-text-muted">Вечер завершён — запись доступна только для просмотра.</div> : null}
      {loading ? <p className="py-5 text-center text-[11px] text-text-secondary">Загружаю запись…</p> : null}

      {!loading ? <div className="mt-3 space-y-2">
        {visibleRows.map((row) => {
          const busy = savingId === row.playerId || savingStatusIds.has(row.playerId);
          const editing = editingPlayerId === row.playerId;
          const responseOpen = editingResponseId === row.playerId;
          const chatUrl = chatUrlFor(row);
          return <div key={row.playerId} data-testid={`evening-answer-row-${row.playerId}`} className="rounded-[13px] bg-surface-2 p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                {unified && row.participant && (row.isGuest ? onEditGuest && !readonly : onOpenPlayerCard) ? <button type="button" className="block min-h-11 max-w-full break-words text-left text-[13px] font-bold text-text-primary" onClick={() => row.isGuest ? onEditGuest?.(row.participant!) : onOpenPlayerCard?.(row.playerId)}>{row.nickname}{row.isGuest ? ' · гость' : ''}</button> : <strong className="block truncate text-[13px] font-bold text-text-primary">{row.nickname}</strong>}
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  {unified && row.participant && ['present','left','absent'].includes(operational(row)) ? <span className={`rounded-[7px] px-2 py-1 text-[12px] font-bold ${isPresent(row) ? 'bg-success-soft text-success' : operational(row) === 'absent' ? 'bg-danger-soft text-danger' : 'bg-surface-1 text-text-secondary'}`}>{attendanceLabel(row)}</span> : <span className={`rounded-[7px] px-2 py-1 text-[11px] font-semibold ${row.state === 'games' ? 'bg-success-soft text-success' : row.state === 'declined' ? 'bg-danger-soft text-danger' : row.state === 'unknown' ? 'bg-warning-soft text-warning' : 'bg-surface-1 text-text-secondary'}`}>{row.responseStatus === 'late' ? 'Придёт позже' : unified && operational(row) === 'expected' ? 'Ожидаем' : STATE_LABELS[row.state]}</span>}
                  {showDelivery ? <span className={`text-[11px] ${deliveryFailed(row) ? 'text-danger' : 'text-text-muted'}`}>{deliveryLabel(row)}</span> : null}
                  {unified && row.participant ? <span className="text-[11px] text-text-muted">{['present','left','absent'].includes(operational(row)) ? `Ответ: ${row.responseStatus === 'late' ? 'Придёт позже' : STATE_LABELS[row.state]}` : attendanceLabel(row)}</span> : null}
                </div>
                {showDelivery && row.lastDeliveryError && deliveryFailed(row) ? <p className="mt-1 break-words text-[11px] text-danger">Причина: {row.lastDeliveryError}</p> : null}
                {row.slots.length ? <p className="mt-1 text-[11px] text-text-muted">{unified ? 'План игр:' : 'Игры:'} {row.slots.map((slot) => `${slot.slot_number} (${slotTime(slot.starts_at)})`).join(' · ')}</p> : null}
              </div>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2">
              <button type="button" aria-expanded={responseOpen} disabled={busy || readonly} onClick={() => { setEditingResponseId(responseOpen ? null : row.playerId); setEditingPlayerId(null); }} className={`min-h-11 rounded-[10px] px-2 text-[12px] font-semibold disabled:opacity-40 ${responseOpen ? 'bg-accent text-white' : 'bg-surface-1 text-text-primary'}`}>Ответ {responseOpen ? '▴' : '▾'}</button>
              {!row.isGuest ? <button type="button" aria-expanded={editing} disabled={busy || readonly} onClick={() => { setEditingResponseId(null); openSlotEditor(row); }} className={`min-h-11 rounded-[10px] px-2 text-[12px] font-semibold disabled:opacity-40 ${editing ? 'bg-accent text-white' : 'bg-surface-1 text-text-primary'}`}>Игры {editing ? '▴' : '▾'}</button> : null}
              {chatUrl ? <a href={chatUrl} target="_blank" rel="noreferrer" aria-label={`Написать ${row.nickname}`} className="flex min-h-11 items-center justify-center gap-1.5 rounded-[10px] bg-surface-1 px-2 text-[12px] font-semibold text-accent"><MessageCircle className="h-4 w-4" />Написать</a> : <span className="flex min-h-11 items-center justify-center rounded-[10px] bg-surface-1 px-2 text-center text-[11px] text-text-muted">Нет контакта</span>}
            </div>
            {unified && row.participant && !readonly ? <div className="mt-2 grid grid-cols-2 gap-2"><button type="button" disabled={busy} onClick={() => void setAttendance(row, row.participant!.attendance_status === 'attended' ? { left: !row.participant!.left_at } : { attendance_fact: 'attended_on_time', left: false })} className="min-h-11 rounded-lg bg-surface-1 px-2 text-[12px] font-bold text-success disabled:opacity-40">{row.participant.attendance_status === 'attended' ? row.participant.left_at ? 'Вернулся' : 'Ушёл' : 'Пришёл'}</button><button type="button" disabled={busy} aria-expanded={attendanceOpen === row.playerId} onClick={() => setAttendanceOpen(current => current === row.playerId ? null : row.playerId)} className="min-h-11 rounded-lg bg-surface-1 px-2 text-[12px] font-bold">Явка {attendanceOpen === row.playerId ? '▴' : '▾'}</button></div> : null}
            {unified && row.participant && attendanceOpen === row.playerId && !readonly ? <div role="group" aria-label={`Явка ${row.nickname}`} className="mt-2 grid grid-cols-2 gap-2 rounded-lg border border-border-soft p-2">{([['pending','Снять отметку'],['attended_on_time','Пришёл вовремя'],['attended_late','Пришёл позже'],['no_show','Не пришёл']] as const).map(([fact,label]) => <button key={fact} type="button" disabled={busy} onClick={() => void setAttendance(row, { attendance_fact: fact, left: false })} className="min-h-11 rounded-lg bg-surface-1 px-2 text-xs font-semibold">{label}</button>)}</div> : null}
            {cursed.has(row.playerId) ? <div className="mt-2 flex items-center justify-between gap-2 rounded-[10px] bg-warning-soft px-3 py-1.5" data-testid="evening-curse">
              <span className="min-w-0 text-[12px] font-semibold text-warning">🤢 «{CURSE_NAME}»</span>
              <button type="button" disabled={cursingId === row.playerId} onClick={() => void uncurse(row)} data-testid="evening-curse-remove"
                className="min-h-11 shrink-0 rounded-[10px] bg-surface-1 px-3 text-[12px] font-semibold text-text-primary disabled:opacity-40">Снять проклятье</button>
            </div> : null}
            {responseOpen ? <fieldset className="mt-3 rounded-xl border border-border-soft bg-surface-1 p-2" aria-label={`Ответ ${row.nickname}`}>
              <legend className="px-1 text-[12px] font-semibold text-text-primary">Ответ {row.nickname}</legend>
              <p className="px-2 pb-2 text-[12px] text-text-muted">Выбери ответ — он сохранится сразу.</p>
              <div className="space-y-1">
                {([
                  ['going', 'Иду', 'На весь вечер'], ['late', 'Приду позже', 'Точные игры можно выбрать отдельно'],
                  ['thinking', 'Пока думаю', 'Решение ещё не принято'], ['declined', 'Не иду', 'Отменить предварительный план, не явку'],
                  ['unanswered', 'Нет ответа', 'Сбросить записанный ответ'],
                ] as const).map(([status, label, hint]) => <button key={status} type="button" aria-label={label} aria-pressed={row.responseStatus === status} disabled={busy || readonly} onClick={() => void setStatus(row, status)} className={`flex min-h-12 w-full items-center gap-3 rounded-lg px-3 py-2 text-left disabled:opacity-40 ${row.responseStatus === status ? 'bg-accent/10 text-accent' : 'text-text-secondary hover:bg-surface-2'}`}>
                  <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border ${row.responseStatus === status ? 'border-accent bg-accent text-white' : 'border-border-soft'}`}>{row.responseStatus === status && <Check className="h-3.5 w-3.5" />}</span>
                  <span className="min-w-0"><strong className="block text-[13px] font-semibold">{label}</strong><span className="block text-[11px] text-text-muted">{hint}</span></span>
                </button>)}
              </div>
              <button type="button" disabled={busy} onClick={() => setEditingResponseId(null)} className="mt-2 min-h-11 w-full rounded-lg bg-surface-2 text-[12px] font-semibold text-text-secondary">Закрыть без изменения</button>
            </fieldset> : null}
            {editing ? <div className="mt-3 border-t border-border-soft pt-3">
              <div className="mb-2 flex items-center justify-between gap-2 text-[10px] text-text-muted">
                <span>Точные игры</span>
                <span>{countGames(editingSlotIds.length)} · {formatRubles(editTotal)}</span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {allSlots.map((slot) => {
                  const selected = editingSlotIds.includes(slot.id);
                  return <button
                    key={slot.id}
                    type="button"
                    disabled={busy || readonly}
                    onClick={() => toggleEditingSlot(slot.id)}
                    className={`min-h-[54px] rounded-[11px] border px-3 text-left disabled:opacity-40 ${selected ? 'border-accent bg-accent-soft text-text-primary' : 'border-border-soft bg-surface-1 text-text-secondary'}`}
                  >
                    <strong className="block text-[11px]">Игра {slot.slot_number}</strong>
                    <span className="mt-0.5 block text-[10px] text-text-muted">{slotTime(slot.starts_at)} · {formatRubles(Number(slot.price || 0))} {selected ? '· ✓' : ''}</span>
                  </button>;
                })}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button type="button" disabled={busy} onClick={() => { setEditingPlayerId(null); setEditingSlotIds([]); }} className="min-h-[44px] rounded-[10px] border border-border-soft bg-surface-1 px-3 text-[10px] font-bold text-text-secondary disabled:opacity-40">Отмена</button>
                <button type="button" disabled={busy || readonly} onClick={() => void saveInlineSlots(row)} className="min-h-[44px] rounded-[10px] bg-accent px-3 text-[10px] font-bold text-white disabled:opacity-40">{busy ? 'Сохраняю…' : editingSlotIds.length ? 'Сохранить игры' : 'Снять со всех игр'}</button>
              </div>
            </div> : null}
          </div>;
        })}
        {!visibleRows.length ? <p className="py-5 text-center text-[12px] text-text-muted">{search.trim() ? 'По запросу никого не найдено.' : filter === 'expected' ? 'Все ожидаемые игроки сверены.' : 'В этой группе пока никого.'}</p> : null}
      </div> : null}
    </section>
  );
}
