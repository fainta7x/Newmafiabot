import { normalizeEveningFormat } from '../../lib/eveningFormat.ts';
import { countGames, countPlayers } from '../../lib/russianPlural';
import { useEffect, useMemo, useRef, useState } from 'react';
import PlayerEventSlotDetail from './PlayerEventSlotDetail.tsx';
import PlayerPokerTournamentDetail from './PlayerPokerTournamentDetail.tsx';
import PlayerCustomEventDetail from './PlayerCustomEventDetail.tsx';
import { getJson, getJsonIfOk, sendJson } from '../../lib/requestJson.ts';
import { formatRubles } from '../../lib/formatRubleAmount.ts';

type EventSlot = {
  id: string;
  slot_number: number;
  starts_at: string;
  registered_count: number;
  selected?: boolean;
};

type EventItem = {
  id: string;
  title: string;
  starts_at: string;
  venue?: string | null;
  format: string;
  status?: string;
  event_type: 'evening' | 'tournament' | 'custom' | 'poker';
  assembled?: boolean;
  assembled_slots?: number;
  required_slots?: number;
  price_per_game?: number;
  participant_count?: number;
  participant_limit?: number;
  /** Poker tournaments: «registration» or «running», and the minimum for an automatic start. */
  poker_status?: string;
  min_players?: number;
  registration_status?: string | null;
  slots?: EventSlot[];
};

type Filter = 'all' | 'novice' | 'club' | 'rating' | 'tournament' | 'custom' | 'poker';
type View = 'list' | 'calendar';

type NoviceState = {
  player: { club_stage: string; game_level: string };
  applications: Array<{ id: string; status: string; entry_route: 'NOVICE' | 'EXPERIENCED' | 'OTHER_CITY'; evening_id?: string | null; evening_title?: string | null; reservation_status?: string | null }>;
  novice_visits: number;
  free_visits_remaining: number;
  next_novice_price_per_game: number;
  can_self_register: boolean;
};

const FILTERS: Array<[Filter, string]> = [
  ['all', 'Все форматы'],
  ['novice', 'Новички'],
  ['club', 'Клуб'],
  ['rating', 'Рейтинг'],
  ['tournament', 'Турниры'],
  ['custom', 'Ивенты'],
  ['poker', 'Покер'],
];

const SLOT_CAPACITY = 11;

const eventKind = (event: EventItem): Filter => {
  if (event.event_type === 'custom') return 'custom';
  if (event.event_type === 'poker') return 'poker';
  if (event.event_type === 'tournament') return 'tournament';
  const format = String(event.format || '').toUpperCase();
  if (format.includes('NOV')) return 'novice';
  if (format.includes('RAT')) return 'rating';
  return 'club';
};

const kindLabel = (event: EventItem) => ({
  novice: 'Новички',
  club: 'Клубный',
  rating: 'Рейтинг',
  tournament: 'Турнир',
  custom: 'Ивент',
  poker: 'Покер',
  all: 'Все',
} as const)[eventKind(event)];

const kindTone = (event: EventItem) => {
  if (eventKind(event) === 'tournament') return 'bg-violet-400/15 text-violet-100';
  if (eventKind(event) === 'custom') return 'bg-fuchsia-400/15 text-fuchsia-100';
  if (eventKind(event) === 'poker') return 'bg-rose-400/15 text-rose-100';
  if (eventKind(event) === 'novice') return 'bg-sky-400/15 text-sky-100';
  if (eventKind(event) === 'rating') return 'bg-amber-400/15 text-amber-100';
  return 'bg-emerald-400/15 text-emerald-100';
};

const formatEventDate = (value: string) => new Date(value).toLocaleString('ru-RU', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit', timeZone: 'Europe/Moscow' });

const formatSlotTime = (value: string) => new Date(value).toLocaleTimeString('ru-RU', {
  hour: '2-digit',
  minute: '2-digit', timeZone: 'Europe/Moscow' });

function SlotLoadGrid({ event, compact = false }: { event: EventItem; compact?: boolean }) {
  if (event.event_type !== 'evening' || !event.slots?.length) return null;

  return (
    <div className={compact ? 'mt-2 flex flex-wrap gap-1' : 'mt-3 grid grid-cols-2 gap-1.5 lg:grid-cols-4'}>
      {event.slots.map((slot) => {
        const ready = Number(slot.registered_count || 0) >= SLOT_CAPACITY;
        return (
          <span
            key={slot.id}
            className={`${compact ? 'rounded-lg px-2 py-1 text-[12px]' : 'rounded-xl px-2.5 py-2 text-[12px]'} ${ready ? 'bg-emerald-300/15 text-emerald-100' : slot.selected ? 'bg-white/[0.10] text-white/80' : 'bg-black/25 text-white/55'}`}
          >
            <span className="font-semibold">{formatSlotTime(slot.starts_at)}</span>
            <span className="ml-1">· {Number(slot.registered_count || 0)}/{SLOT_CAPACITY}{ready ? ' ✓' : ''}</span>
          </span>
        );
      })}
    </div>
  );
}

function EventRow({ event, onOpen }: { event: EventItem; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="min-h-11 w-full rounded-2xl border border-white/10 bg-white/[0.035] p-3 text-left active:bg-white/[0.06]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <b className="line-clamp-2 text-sm leading-5">{event.title}</b>
          <div className="mt-1 text-xs text-white/50">{formatEventDate(event.starts_at)}</div>
          {event.venue && <div className="mt-1 line-clamp-2 text-xs leading-4 text-white/45">📍 {event.venue}</div>}
        </div>
        <div className="shrink-0 text-right">
          <span className={`rounded-full px-2 py-1 text-[12px] ${kindTone(event)}`}>{kindLabel(event)}</span>
          <div className="mt-1 text-[12px] text-white/45">{event.event_type === 'evening' ? (event.assembled ? 'стол собран' : `${event.assembled_slots || 0}/${countGames(event.required_slots || 4)}`) : event.event_type === 'custom' ? `${event.participant_count || 0}/${event.participant_limit || 0}` : event.event_type === 'poker' ? (event.poker_status === 'running' ? 'идёт игра' : `${countPlayers(event.participant_count || 0)}${event.registration_status ? ' · запись есть' : ''}`) : `${countPlayers(event.participant_count || 0)}`}</div>
        </div>
      </div>
      <SlotLoadGrid event={event} compact />
    </button>
  );
}

export default function PlayerEventsCalendar({
  initialEventId = null,
  onEventChange,
  embedded = false,
  liveEveningId = null,
  onOpenGame,
  onOpenPoker,
}: {
  initialEventId?: string | null;
  onEventChange?: (eventId: string | null) => void;
  /** Inside «Вечера»: the section already has its title and tabs. */
  embedded?: boolean;
  /** Presentation only: the current live evening has its own overview. */
  liveEveningId?: string | null;
  onOpenGame?: (gameKey: string, eveningId: string) => void;
  /** Opens the poker section (at the player's tournament table when there is one). */
  onOpenPoker?: (tableId?: string | null) => void;
}) {
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [events, setEvents] = useState<EventItem[]>([]);
  const [selected, setSelected] = useState<EventItem | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [view, setView] = useState<View>('list');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [noviceState, setNoviceState] = useState<NoviceState | null>(null);
  const [applicationBusy, setApplicationBusy] = useState<'NOVICE' | 'EXPERIENCED' | 'OTHER_CITY' | null>(null);
  const [applicationMessage, setApplicationMessage] = useState('');
  const [focusFirstApplication, setFocusFirstApplication] = useState(false);
  const firstApplicationRef = useRef<HTMLElement | null>(null);
  const calendarRequestSeq = useRef(0);
  const loadedMonth = useRef<string | null>(null);

  const monthKey = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;
  const queryEventId = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('event') : null;
  const requestedEventId = initialEventId || queryEventId;

  const load = async () => {
    const requestId = ++calendarRequestSeq.current;
    if (loadedMonth.current !== monthKey) setLoading(true);
    setError('');
    try {
      const body = await getJson<any>(`/api/player/calendar?month=${monthKey}`, 'Не удалось загрузить календарь');
      if (requestId !== calendarRequestSeq.current) return;
      loadedMonth.current = monthKey;
      setEvents(Array.isArray(body.events) ? body.events : []);
      if (body?.novice_state?.player) {
        setNoviceState(body.novice_state);
      } else {
        // The fallback request is independent and can outlive a month change.
        const noviceBody = await getJsonIfOk<any>('/api/player/novice', { cache: 'no-store' });
        if (requestId === calendarRequestSeq.current && noviceBody?.player) setNoviceState(noviceBody);
      }
    } catch (loadError: any) {
      if (requestId !== calendarRequestSeq.current) return;
      setError(loadError?.message || 'Не удалось загрузить календарь');
      if (loadedMonth.current !== monthKey) setEvents([]);
    } finally {
      if (requestId === calendarRequestSeq.current) setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    return () => { calendarRequestSeq.current += 1; };
  }, [monthKey]);

  useEffect(() => {
    let cancelled = false;
    // Wait for this month's calendar: a linked event is usually already in it,
    // and only an event from another month needs a direct lookup.
    if (!requestedEventId || loading) return () => { cancelled = true; };

    const local = events.find((event) => event.id === requestedEventId);
    if (local) {
      setSelected((current) => current?.id === local.id ? current : local);
      if (!initialEventId && queryEventId) onEventChange?.(local.id);
      return () => { cancelled = true; };
    }

    void (async () => {
      try {
        const customBody = await getJsonIfOk<any>(`/api/custom-events/${encodeURIComponent(requestedEventId)}`);
        if (customBody && !cancelled && customBody?.id) {
          const event: EventItem = {
            id: String(customBody.id), title: String(customBody.title || 'Ивент'), starts_at: String(customBody.starts_at || ''),
            venue: customBody.venue ?? null, format: 'CUSTOM', event_type: 'custom', participant_count: Number(customBody.participant_count || 0),
            participant_limit: Number(customBody.participant_limit || 0),
          };
          setSelected(event); if (!initialEventId && queryEventId) onEventChange?.(event.id); return;
        }
        if (requestedEventId.startsWith('ptr_')) {
          const pokerBody = await getJsonIfOk<any>(`/api/player/poker/tournaments/${encodeURIComponent(requestedEventId)}`);
          if (pokerBody && !cancelled && pokerBody?.tournament?.id) {
            const t = pokerBody.tournament;
            setSelected({ id: String(t.id), title: String(t.title || 'Покерный турнир'), starts_at: String(t.start_at || ''), venue: null, format: 'POKER', event_type: 'poker', poker_status: t.status, participant_count: Number(t.players || 0) });
            if (!initialEventId && queryEventId) onEventChange?.(String(t.id));
            return;
          }
        }
        const tournamentBody = await getJsonIfOk<any>(`/api/tournaments/evenings/${encodeURIComponent(requestedEventId)}`);
        if (tournamentBody && !cancelled && tournamentBody?.id) {
          const event: EventItem = {
            id: String(tournamentBody.id || requestedEventId),
            title: String(tournamentBody.title || 'Турнир'),
            starts_at: String(tournamentBody.date || ''),
            venue: tournamentBody.venue ?? null,
            format: 'TOURNAMENT',
            event_type: 'tournament',
            participant_count: Number(tournamentBody.confirmed_count || 0),
          };
          setSelected(event);
          if (!initialEventId && queryEventId) onEventChange?.(event.id);
          return;
        }

        const body = await getJsonIfOk<any>(`/api/player/evenings/${encodeURIComponent(requestedEventId)}/slots`);
        if (!body || cancelled || !body?.event) return;
        const event: EventItem = {
          id: String(body.event.id || requestedEventId),
          title: String(body.event.title || 'Игровой вечер'),
          starts_at: String(body.event.starts_at || ''),
          venue: body.event.venue ?? null,
          format: String(body.event.format || 'STANDARD'),
          event_type: 'evening',
          assembled: Boolean(body.event.assembled),
          assembled_slots: Number(body.event.assembled_slots || 0),
          required_slots: Number(body.readiness?.required_slots || 4),
          price_per_game: Number(body.price_per_game || body.slots?.[0]?.price || 100),
          slots: Array.isArray(body.slots) ? body.slots.map((slot: any) => ({
            id: String(slot.id),
            slot_number: Number(slot.slot_number || 0),
            starts_at: String(slot.starts_at || ''),
            registered_count: Number(slot.registered_count || 0),
            selected: Array.isArray(body.selection?.slot_ids) && body.selection.slot_ids.includes(slot.id),
          })) : [],
        };
        setSelected(event);
        if (!initialEventId && queryEventId) onEventChange?.(event.id);
      } catch {
        // The calendar remains usable even if an old deep link cannot be resolved.
      }
    })();

    return () => { cancelled = true; };
  }, [events, loading, initialEventId, queryEventId, requestedEventId]);

  const visible = useMemo(
    () => events
      .filter((event) => filter === 'all' || eventKind(event) === filter)
      .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime()),
    [events, filter],
  );

  // A date in the past is not the next date, even if the server still reports
  // an open evening. Keep its actual status and actions unchanged.
  const listEvents = visible.filter(event => !((!event.event_type || event.event_type === 'evening') && event.id === liveEveningId));
  const now = Date.now();
  const upcoming = listEvents.filter(event => new Date(event.starts_at).getTime() >= now);
  const earlier = listEvents.filter(event => !(new Date(event.starts_at).getTime() >= now));
  const nearest = upcoming[0] || null;

  const pendingApplication = noviceState?.applications.find((application) => application.status === 'NEW') || null;

  const submitFirstApplication = async (entryRoute: 'NOVICE' | 'EXPERIENCED' | 'OTHER_CITY', selectedEveningId?: string | null) => {
    setApplicationBusy(entryRoute);
    setApplicationMessage('');
    const expectedKind = entryRoute === 'NOVICE' ? 'novice' : 'club';
    const target = events
      .filter((event) => eventKind(event) === expectedKind && ((!event.event_type || event.event_type === 'evening') || new Date(event.starts_at).getTime() >= Date.now() - 6 * 60 * 60 * 1000))
      .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime())[0];
    try {
      // Choosing the novice path alone never books an evening. An older pending
      // application can explicitly retain its selected evening when resumed.
      const body = await sendJson<any>('/api/player/novice/applications', 'POST', {
        entry_route: entryRoute, evening_id: selectedEveningId === undefined
          ? (entryRoute === 'EXPERIENCED' ? target?.id || null : null)
          : selectedEveningId,
      }, 'Не удалось отправить заявку');
      setNoviceState(body.state || noviceState);
      setApplicationMessage(entryRoute === 'NOVICE' ? 'Готово! Теперь можно выбрать новичковый вечер и ответить «Иду».'
        : body.created ? '' : 'Такая заявка уже находится на рассмотрении.');
    } catch (submitError: any) {
      setApplicationMessage(submitError?.message || 'Не удалось отправить заявку');
    } finally {
      setApplicationBusy(null);
    }
  };

  const activeFilterLabel = FILTERS.find(([id]) => id === filter)?.[1] || 'Все форматы';

  const openEvent = (event: EventItem) => {
    setSelected(event);
    onEventChange?.(event.id);
  };

  const closeEvent = () => {
    setSelected(null);
    onEventChange?.(null);
  };

  const openFirstApplication = () => {
    closeEvent();
    setFocusFirstApplication(true);
  };

  useEffect(() => {
    if (selected || !focusFirstApplication || noviceState?.player.club_stage !== 'NEW') return;
    firstApplicationRef.current?.scrollIntoView({ block: 'start' });
    firstApplicationRef.current?.focus();
    setFocusFirstApplication(false);
  }, [selected, focusFirstApplication, noviceState]);

  if (selected?.event_type === 'custom') return <PlayerCustomEventDetail eventId={selected.id} onBack={closeEvent} onSaved={() => void load()} />;
  if (selected?.event_type === 'poker') return <PlayerPokerTournamentDetail tournamentId={selected.id} onBack={closeEvent} onSaved={() => void load()} onOpenPoker={onOpenPoker} />;
  if (selected) return <PlayerEventSlotDetail event={selected} onBack={closeEvent} onSaved={() => void load()} onFirstApplication={openFirstApplication} onOpenGame={onOpenGame} />;

  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const leading = (first.getDay() + 6) % 7;
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const days = Array.from({ length: 42 }, (_, index) => {
    const day = index - leading + 1;
    return day > 0 && day <= count ? day : null;
  });

  return (
    <main className={`player-workspace-page min-h-screen bg-[#090a0d] px-3 pb-28 ${embedded ? 'pt-2' : 'pt-3'} text-white`}>
      <div className="player-workspace mx-auto max-w-[430px]">
        <header className={embedded ? 'sr-only' : 'px-1 pb-3 pt-1'}>
          <h1 className="text-2xl font-semibold">События</h1>
          <p className="mt-1 text-sm leading-5 text-white/50">Ближайший вечер и запись — в первую очередь. Остальные события можно отфильтровать ниже.</p>
        </header>

        {noviceState?.player.club_stage === 'NEW' ? <section ref={firstApplicationRef} tabIndex={-1} aria-label="Первая заявка" className="mb-3 rounded-[24px] border border-sky-300/15 bg-sky-300/[0.07] p-3.5">
          <div className="text-[12px] font-semibold uppercase tracking-[0.12em] text-sky-100/60">Первый раз в 2LA Noire</div>
          {pendingApplication ? (
            <>
              <h2 className="mt-1 text-[18px] font-semibold">Заявка отправлена</h2>
              <p className="mt-1 text-[13px] leading-5 text-white/55">{pendingApplication.entry_route === 'NOVICE'
                ? 'Для новичка подтверждение организатора больше не требуется: запись откроется сразу.'
                : pendingApplication.entry_route === 'OTHER_CITY'
                  ? 'Гость из другого города ждёт подтверждения организатора. После этого запись на вечера откроется.'
                  : 'Опытный игрок ждёт подтверждения организатора. После этого самостоятельная запись откроется.'}</p>
              <div className="mt-3 rounded-2xl border border-sky-200/10 bg-black/20 px-3 py-3 text-[13px] leading-5 text-sky-100/80">
                {pendingApplication.evening_title
                  ? <>Вечер: <strong>{pendingApplication.evening_title}</strong>{pendingApplication.reservation_status === 'reserved' ? ' · место временно зарезервировано.' : '.'}</>
                  : 'Заявка пока не привязана к конкретному вечеру.'}
              </div>
              {pendingApplication.entry_route === 'NOVICE' ? <button type="button" disabled={applicationBusy !== null}
                onClick={() => void submitFirstApplication('NOVICE', pendingApplication.evening_id && events.some((event) => event.id === pendingApplication.evening_id) ? pendingApplication.evening_id : null)}
                className="mt-3 min-h-12 w-full rounded-2xl bg-white px-3 text-[14px] font-semibold text-black">{pendingApplication.evening_id && events.some((event) => event.id === pendingApplication.evening_id)
                  ? 'Начать и записаться на выбранный вечер' : 'Начать без ожидания подтверждения'}</button> : null}
            </>
          ) : (
            <>
              <h2 className="mt-1 text-[18px] font-semibold">Подходящий путь</h2>
              <p className="mt-1 text-[13px] leading-5 text-white/55">Новичкам запись на вечера новичков открывается сразу. Тем, кто уже умеет играть, организатор сначала подтверждает уровень.</p>
              <div className="mt-3 grid gap-2">
                <button disabled={applicationBusy !== null} type="button" onClick={() => void submitFirstApplication('NOVICE')} className="min-h-[52px] rounded-2xl bg-white text-left px-3 text-black"><strong className="block text-[14px]">Я новичок или почти не играл</strong><span className="text-[12px] text-black/55">Запись откроется сразу · стоимость в карточке вечера</span></button>
                <button disabled={applicationBusy !== null} type="button" onClick={() => void submitFirstApplication('EXPERIENCED')} className="min-h-[52px] rounded-2xl border border-white/10 bg-black/20 px-3 text-left"><strong className="block text-[14px]">Я уже умею играть</strong><span className="text-[12px] text-white/45">Первая заявка в основной клуб · уровень подтвердит организатор</span></button>
                <button disabled={applicationBusy !== null} type="button" onClick={() => void submitFirstApplication('OTHER_CITY', null)} className="min-h-[52px] rounded-2xl border border-white/10 bg-black/20 px-3 text-left"><strong className="block text-[14px]">Я гость из другого города</strong><span className="text-[12px] text-white/45">Уже играю у себя · пишем лично только о рейтинговых вечерах и турнирах</span></button>
              </div>
            </>
          )}
          {applicationMessage ? <p className="mt-3 rounded-xl bg-black/20 p-2.5 text-[12px] leading-5 text-white/70">{applicationMessage}</p> : null}
        </section> : null}

        {noviceState?.player.club_stage === 'NOVICE_ACTIVE' ? <section className="mb-3 rounded-[20px] border border-emerald-300/15 bg-emerald-300/[0.07] p-3">
          <strong className="text-[14px] text-emerald-100">Новичковый маршрут активен</strong>
          <p className="mt-1 text-[12px] leading-5 text-white/55">Посещений: {noviceState.novice_visits}. Стоимость — в карточке вечера. Подарок отмечает организатор.</p>
          {applicationMessage ? <p role="status" className="mt-2 text-[13px] leading-5 text-emerald-100/80">{applicationMessage}</p> : null}
        </section> : null}

        {/* The public rules page (/guide) — also the link organizers send to a novice before the first evening. */}
        <a data-testid="player-guide-link" href="/guide" className="mb-2 flex min-h-11 items-center justify-between gap-3 px-1 text-[13px] text-white/55">
          <span className="min-w-0 leading-snug"><span className="font-semibold text-white/80">Правила и словарь</span> · памятка перед первым вечером</span>
          <span aria-hidden="true" className="text-white/35">›</span>
        </a>

        <section className="player-event-controls rounded-[24px] border border-white/[0.07] bg-white/[0.035] p-2.5">
          <div className="flex items-center justify-between gap-2">
            <button type="button" aria-label="Предыдущий месяц" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/[0.06] text-lg text-white/65">‹</button>
            <b className="min-w-0 flex-1 text-center text-sm capitalize">{month.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric', timeZone: 'Europe/Moscow' })}</b>
            <button type="button" aria-label="Следующий месяц" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/[0.06] text-lg text-white/65">›</button>
          </div>
          {/* View and format share one row: less space before the evenings themselves (owner, 2026-10-06). */}
          <div className="mt-2 flex items-stretch gap-1.5 lg:mt-0">
            <div className="grid flex-1 grid-cols-2 gap-1 rounded-xl bg-black/20 p-1">
              <button type="button" onClick={() => setView('list')} className={`min-h-10 rounded-lg text-[13px] font-semibold ${view === 'list' ? 'bg-white text-black' : 'text-white/55'}`}>Список</button>
              <button type="button" onClick={() => setView('calendar')} className={`min-h-10 rounded-lg text-[13px] font-semibold ${view === 'calendar' ? 'bg-white text-black' : 'text-white/55'}`}>Календарь</button>
            </div>
            <button
              type="button"
              onClick={() => setFiltersOpen((value) => !value)}
              aria-expanded={filtersOpen}
              aria-label={`Формат: ${activeFilterLabel}`}
              className={`flex min-h-12 max-w-[42%] shrink-0 items-center gap-1 rounded-xl border px-3 text-[13px] font-semibold ${filter === 'all' ? 'border-white/[0.07] bg-black/20 text-white/65' : 'border-white/25 bg-white/[0.1] text-white'}`}
            >
              <span className="truncate">{filter === 'all' ? 'Формат' : activeFilterLabel}</span>
              <span aria-hidden="true">{filtersOpen ? '▴' : '▾'}</span>
            </button>
          </div>
          {filtersOpen ? (
            <div className="mt-2 grid grid-cols-2 gap-1.5 rounded-xl bg-black/15 p-1.5">
              {FILTERS.map(([id, text]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => { setFilter(id); setFiltersOpen(false); }}
                  aria-pressed={filter === id}
                  className={`min-h-11 rounded-xl px-3 text-[14px] font-medium ${filter === id ? 'bg-white/[0.13] text-white' : 'bg-black/20 text-white/55'}`}
                >
                  {text}
                </button>
              ))}
            </div>
          ) : null}
        </section>

        {error && <div role="alert" data-testid="player-calendar-error" className="mt-3 space-y-3 rounded-2xl border border-rose-300/15 bg-rose-300/[0.07] px-3 py-3 text-sm text-rose-100">
          <p>{error}</p>
          <button type="button" onClick={() => void load()} className="min-h-11 w-full rounded-xl border border-rose-100/20 bg-white/[0.08] px-3 text-sm font-semibold text-white">Повторить</button>
        </div>}
        {loading && <div className="mt-3 rounded-2xl bg-white/[0.035] p-4 text-sm text-white/50">Загрузка событий…</div>}

        {!loading && (!error || loadedMonth.current === monthKey) && view === 'list' && (
          <div className="player-event-list mt-3 space-y-2">
            {nearest && (
              <button data-testid="player-nearest-event" type="button" onClick={() => openEvent(nearest)} className="min-h-11 w-full rounded-[28px] border border-white/12 bg-gradient-to-br from-white/[0.10] to-white/[0.035] p-4 text-left shadow-[0_18px_60px_rgba(0,0,0,0.20)] active:bg-white/[0.08]">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-[12px] font-semibold uppercase tracking-[0.12em] text-white/50">Ближайшее</div>
                    <div className="mt-2 line-clamp-2 text-lg font-semibold leading-6">{nearest.title}</div>
                    <div className="mt-1 text-sm text-white/55">{formatEventDate(nearest.starts_at)}</div>
                    {nearest.venue && <div className="mt-1 line-clamp-2 text-sm leading-5 text-white/45">📍 {nearest.venue}</div>}
                  </div>
                  <span className={`shrink-0 rounded-full px-2.5 py-1.5 text-[12px] font-medium ${kindTone(nearest)}`}>{kindLabel(nearest)}</span>
                </div>
                <SlotLoadGrid event={nearest} />
                <div className="mt-4 flex items-center justify-between gap-3 border-t border-white/[0.07] pt-3">
                  <div className="text-[12px] text-white/50">{nearest.event_type === 'evening' ? `${nearest.assembled_slots || 0}/${countGames(nearest.required_slots || 4)} собрано · ${formatRubles(nearest.price_per_game ?? 0)} ${normalizeEveningFormat(nearest.format) === 'RATING' ? 'за вечер' : 'за игру'}` : nearest.event_type === 'custom' ? `${nearest.participant_count || 0}/${nearest.participant_limit || 0} мест` : nearest.event_type === 'poker' ? (nearest.poker_status === 'running' ? 'идёт игра' : `${countPlayers(nearest.participant_count || 0)}${nearest.registration_status ? ' · запись есть' : ''}`) : `${nearest.participant_count || 0} участников`}</div>
                  <span className="shrink-0 rounded-xl bg-white px-3 py-2 text-sm font-semibold text-black">{nearest.event_type === 'evening' ? 'Выбрать игры' : 'Открыть'} →</span>
                </div>
              </button>
            )}

            {upcoming.slice(1).map((event) => (
              <EventRow key={`${event.event_type}-${event.id}`} event={event} onOpen={() => openEvent(event)} />
            ))}
            {earlier.length > 0 && <section className="space-y-2 lg:col-span-2">
              <h2 className="px-1 text-xs font-semibold text-white/50">Более ранние даты</h2>
              <div className="grid gap-2 lg:grid-cols-2">
                {earlier.map(event => <EventRow key={`${event.event_type}-${event.id}`} event={event} onOpen={() => openEvent(event)} />)}
              </div>
            </section>}

            {!listEvents.length && <div className="rounded-2xl bg-white/[0.035] p-4 text-sm text-white/50">В этом месяце событий выбранного формата пока нет.</div>}
          </div>
        )}

        {!loading && (!error || loadedMonth.current === monthKey) && view === 'calendar' && (
          <section className="player-event-calendar mt-3 rounded-[24px] border border-white/10 bg-white/[0.035] p-2.5">
            <div className="grid grid-cols-7 gap-1 text-center text-[12px] text-white/45">
              {['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((value) => <div key={value}>{value}</div>)}
            </div>
            <div className="mt-1 grid grid-cols-7 gap-1">
              {days.map((day, index) => {
                if (!day) return <div key={`empty-${index}`} className="min-h-[58px]" />;
                const items = visible.filter((event) => {
                  const date = new Date(event.starts_at);
                  return date.getFullYear() === month.getFullYear() && date.getMonth() === month.getMonth() && date.getDate() === day;
                });
                return (
                  <div key={day} className="min-h-[58px] rounded-lg border border-white/[0.05] bg-black/20 p-1">
                    <div className="text-[12px] text-white/50">{day}</div>
                    {items.slice(0, 2).map((event) => (
                      <button key={`${event.event_type}-${event.id}`} type="button" onClick={() => openEvent(event)} aria-label={`${event.title} ${formatEventDate(event.starts_at)}`} className={`mt-1 block min-h-6 w-full rounded px-1 py-1 text-left text-[11px] ${kindTone(event)}`}>
                        <span className="block truncate">{new Date(event.starts_at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' })}</span>
                        <span className="block truncate opacity-70">{kindLabel(event)}</span>
                      </button>
                    ))}
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
