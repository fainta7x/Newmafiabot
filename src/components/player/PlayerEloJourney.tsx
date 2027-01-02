import { formatPlayerGameDate } from '../../lib/playerGameDate.ts';
import { round2 } from '../../shared/numbers.ts';
import { useEffect, useMemo, useState } from 'react';

type EloEvent = {
  id: string;
  source: 'club' | 'tournament';
  date: string;
  title: string;
  game_number: number;
  team: 'red' | 'black';
  won: boolean;
  elo_before: number;
  elo_after: number;
  elo_delta: number;
  expected_percent: number;
  base_team_delta: number;
  carry_modifier: number;
  carry_effect: number;
  team_delta: number;
  personal_game_points: number;
  personal_delta: number;
  explanation: { headline: string; details: string[]; formula: string };
};

type PreviewOutcome = { expected_percent: number; elo_delta: number; team_delta: number; carry_modifier: number } | null;
type EloJourneyData = {
  player: { id: string; nickname: string; elo: number; seed: number };
  summary: { games: number; current: number; computed_current: number; chart_start?: number; peak: number; floor: number; net: number; last_delta: number };
  scope?: { period: string; period_label: string; format: string; format_label: string };
  preview: {
    basis: string;
    red: { win: PreviewOutcome; loss: PreviewOutcome };
    black: { win: PreviewOutcome; loss: PreviewOutcome };
  };
  events: EloEvent[];
};

const signed = (value: number) => `${value > 0 ? '+' : ''}${round2(value)}`;
const dateText = formatPlayerGameDate;

function JourneyChart({ seed, events }: { seed: number; events: EloEvent[] }) {
  const values = [seed, ...events.map((event) => event.elo_after)];
  if (values.length < 2) return <div className="grid h-32 place-items-center text-xs text-white/55">График появится после первой рейтинговой игры</div>;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = Math.max(20, max - min);
  const pad = Math.max(8, range * 0.12);
  const low = min - pad;
  const high = max + pad;
  const points = values.map((value, index) => {
    const x = values.length === 1 ? 180 : 12 + (index / (values.length - 1)) * 336;
    const y = 126 - ((value - low) / (high - low)) * 110;
    return `${x},${y}`;
  }).join(' ');

  return (
    <figure className="overflow-hidden rounded-2xl bg-black/20 px-2 py-2">
      <div className="relative">
      <svg viewBox="0 0 360 140" className="h-36 w-full" role="img" aria-label="График изменения Elo">
        <line x1="12" y1="16" x2="348" y2="16" stroke="currentColor" className="text-white/[0.06]" />
        <line x1="12" y1="71" x2="348" y2="71" stroke="currentColor" className="text-white/[0.06]" />
        <line x1="12" y1="126" x2="348" y2="126" stroke="currentColor" className="text-white/[0.06]" />
        <polyline points={points} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="text-amber-200" />
        {values.map((value, index) => {
          const [x, y] = points.split(' ')[index].split(',').map(Number);
          return <circle key={`${index}:${value}`} cx={x} cy={y} r={index === values.length - 1 ? 4 : 2.5} fill="currentColor" className={index === values.length - 1 ? 'text-amber-100' : 'text-white/55'}><title>{index === 0 ? `До первой игры: ${round2(value)} Elo` : `${dateText(events[index - 1].date)}: ${round2(value)} Elo`}</title></circle>;
        })}
      </svg>
      <div className="absolute left-3 top-2 text-[11px] text-white/55">{Math.round(high)}</div>
      <div className="absolute bottom-2 left-3 text-[11px] text-white/55">{Math.round(low)}</div>
      </div>
      <figcaption data-testid="elo-chart-endpoints" className="mt-2 grid grid-cols-2 gap-3 border-t border-white/10 pt-2 text-[11px] leading-4 text-white/55">
        <div><div>До первой игры</div><div className="mt-1 text-sm font-semibold text-white/85">{round2(seed)} Elo</div><div>{dateText(events[0].date)}</div></div>
        <div className="text-right"><div>После последней</div><div className="mt-1 text-sm font-semibold text-white/85">{round2(events[events.length - 1].elo_after)} Elo</div><div>{dateText(events[events.length - 1].date)}</div></div>
      </figcaption>
    </figure>
  );
}

export default function PlayerEloJourney({
  onBack,
  onOpenGame,
  embedded = false,
  period = 'all',
  format = 'all',
  viewerId,
}: {
  onBack?: () => void;
  onOpenGame?: (gameId: string) => void;
  embedded?: boolean;
  period?: string;
  format?: string;
  viewerId?: string;
}) {
  const [data, setData] = useState<EloJourneyData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [team, setTeam] = useState<'red' | 'black'>('red');
  const [showAll, setShowAll] = useState(false);
  const [openEvent, setOpenEvent] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const preferenceKey = viewerId ? 'elo-history-view:' + JSON.stringify([viewerId, period, format]) : null;
  const rememberEvent = (id: string | null) => {
    if (!preferenceKey) return;
    try { if (id) sessionStorage.setItem(preferenceKey, id); else sessionStorage.removeItem(preferenceKey); } catch { /* Optional UI preference only. */ }
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setData(null);
    setOpenEvent(null);
    setShowAll(false);
    setError(null);
    const query = new URLSearchParams();
    if (period !== 'all') query.set('period', period);
    if (format !== 'all') query.set('format', format);
    void fetch(`/api/player/elo-journey${query.toString() ? `?${query}` : ''}`, { credentials: 'include' })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body?.error || 'Не удалось загрузить историю Elo');
        if (cancelled) return;
        if (!body?.player || !body?.summary || !body?.preview || !Array.isArray(body.events) || (viewerId && body.player.id !== viewerId)) throw new Error('Не удалось загрузить историю Elo');
        setData(body as EloJourneyData);
        if (preferenceKey) {
          try {
            const previous = sessionStorage.getItem(preferenceKey);
            const index = body.events.findIndex((event: EloEvent) => event.id === previous);
            if (index >= 0) {
              setOpenEvent(previous);
              setShowAll(body.events.length - index > 8);
            }
          } catch { /* Optional UI preference only. */ }
        }
      })
      .catch((err: any) => { if (!cancelled) setError(err?.message || 'Не удалось загрузить историю Elo'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [period, format, retry, viewerId, preferenceKey]);

  const newest = useMemo(() => data ? data.events.slice().reverse() : [], [data]);

  if (loading) return <main className={`grid ${embedded ? 'min-h-[46vh]' : 'min-h-screen'} place-items-center bg-[#090a0d] text-white`}><div className="text-center"><div className="text-3xl">📈</div><div className="mt-2 text-xs text-white/30">Собираем историю Elo…</div></div></main>;
  if (error || !data) return <main className={`grid ${embedded ? 'min-h-[46vh]' : 'min-h-screen'} place-items-center bg-[#090a0d] px-4 text-white`}><div className="w-full max-w-[430px] rounded-3xl border border-rose-200/10 bg-rose-200/[0.04] p-5 text-center"><div className="text-sm font-semibold">{error || 'История Elo недоступна'}</div><button type="button" onClick={() => setRetry(value => value + 1)} className="mt-4 min-h-11 w-full rounded-xl bg-white px-4 text-sm font-semibold text-black">Повторить загрузку</button>{onBack && <button type="button" onClick={onBack} className="mt-2 min-h-11 rounded-xl border border-white/15 px-4 text-sm">Назад</button>}</div></main>;

  const preview = data.preview[team];
  const events = showAll ? newest : newest.slice(0, 8);

  return (
    <main className={`${embedded ? 'profile-elo pt-2' : 'min-h-screen px-3 pb-28 pt-3'} bg-[#090a0d] text-white`}>
      <div className={`${embedded ? 'profile-elo-content' : ''} mx-auto w-full max-w-[430px] space-y-3`}>
        {!embedded && <div className="flex items-start gap-3 px-1 pt-1">
          {onBack && <button type="button" onClick={onBack} className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-white/10 bg-white/[0.05] text-white/55">←</button>}
          <div className="min-w-0 flex-1"><h1 className="mt-1 text-2xl font-semibold">История Elo</h1><p className="mt-1 text-xs leading-5 text-white/40">Каждая игра даёт очки за результат команды, силу состава и твою личную игру.</p></div>
        </div>}

        {embedded && <h2 className="px-1 text-lg font-semibold">История Elo</h2>}
        <section className="rounded-[28px] border border-amber-200/10 bg-gradient-to-br from-amber-200/[0.07] to-white/[0.025] p-4">
          <div className="flex items-end justify-between gap-3"><div><div className="text-[11px] uppercase tracking-[0.14em] text-white/30">Текущий Elo</div><div className="mt-1 text-4xl font-black">{Math.round(data.summary.current)}</div><div className="mt-1 text-[10px] text-white/40">Общий рейтинг, не зависит от периода</div></div><div className={`text-right text-lg font-black ${data.summary.net > 0 ? 'text-emerald-300' : data.summary.net < 0 ? 'text-rose-300' : 'text-white/50'}`}>{signed(data.summary.net)}<div className="mt-0.5 text-[11px] font-medium text-white/35">{data.scope && (data.scope.period !== 'all' || data.scope.format !== 'all') ? 'за выбранные игры' : `от старта ${Math.round(data.player.seed)}`}</div></div></div>
          <div className="mt-4"><JourneyChart seed={data.summary.chart_start ?? data.player.seed} events={data.events} /></div>
          {data.events.length > 0 && data.scope && data.scope.format !== 'all' && <p className="mt-2 text-[11px] leading-4 text-white/55">Точки — реальные значения Elo после выбранных игр. Между ними могли быть игры других форматов. Сумма начислений за выбранные игры: {signed(data.summary.net)} Elo.</p>}
          <div className="mt-1 text-[11px] text-white/50">{data.scope ? `${data.scope.period_label} · ${data.scope.format_label}` : 'Вся карьера'}</div><div className="mt-3 grid grid-cols-3 gap-1.5 text-center"><div className="py-2"><div className="text-sm font-bold">{Math.round(data.summary.peak)}</div><div className="text-[11px] text-white/55">пик на графике</div></div><div className="py-2"><div className="text-sm font-bold">{Math.round(data.summary.floor)}</div><div className="text-[11px] text-white/55">минимум на графике</div></div><div className="py-2"><div className="text-sm font-bold">{data.summary.games}</div><div className="text-[11px] text-white/55">игр в Elo</div></div></div>
        </section>

        <section className="profile-elo-history rounded-[24px] border border-white/[0.06] bg-white/[0.025] p-3">
          <div className="flex items-end justify-between gap-3 px-1"><div><h2 className="text-sm font-semibold text-white/85">История изменений</h2><p data-testid="elo-history-count" className="mt-0.5 text-[11px] leading-4 text-white/55">Показано: {events.length} из {newest.length} · сначала новые</p><p className="mt-1 text-[11px] leading-4 text-white/55">Нажми на игру, чтобы увидеть расчёт Elo.</p></div>{newest.length > 8 && <button type="button" onClick={() => setShowAll((value) => !value)} className="min-h-11 rounded-lg px-2 text-xs font-semibold text-white/65">{showAll ? 'Свернуть' : `Все ${newest.length}`}</button>}</div>
          <div className="elo-event-list mt-3 space-y-1.5">{events.length ? events.map((event) => {
            const open = openEvent === event.id;
            return <div key={event.id} className="overflow-hidden rounded-2xl bg-black/20"><button type="button" aria-expanded={open} onClick={() => { const next = open ? null : event.id; setOpenEvent(next); rememberEvent(next); }} className="flex w-full items-center gap-3 p-3 text-left"><div aria-hidden="true" className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${event.won ? 'bg-emerald-300/10' : 'bg-rose-300/10'}`}>{event.won ? '✓' : '×'}</div><div className="min-w-0 flex-1"><div className="break-words text-xs font-semibold leading-5">{event.title}{event.game_number > 0 ? ` · №${event.game_number}` : ''}</div><div className="mt-0.5 text-[11px] text-white/55">{dateText(event.date)} · {event.source === 'tournament' ? 'турнир' : 'клуб'}</div><div className={`mt-1 text-[11px] ${event.won ? 'text-emerald-300' : 'text-rose-300'}`}>{event.won ? 'Победа' : 'Поражение'} · {event.team === 'red' ? 'за красных' : 'за чёрных'}</div></div><div className="shrink-0 text-right"><div className={`text-sm font-black ${event.elo_delta > 0 ? 'text-emerald-300' : event.elo_delta < 0 ? 'text-rose-300' : 'text-white/45'}`}>{signed(event.elo_delta)}</div><div className="text-[11px] text-white/55">{Math.round(event.elo_before)} → {Math.round(event.elo_after)}</div></div></button>{open && <div className="border-t border-white/[0.05] px-3 pb-3 pt-2"><div className="text-xs font-semibold">{event.explanation.headline}</div><p className="mt-2 text-[11px] leading-4 text-white/55">Оценка шанса победы команды до игры: {event.expected_percent}%.</p><dl className="mt-3 grid grid-cols-2 gap-3 text-xs">{[["Команда",event.team_delta],["Личная игра",event.personal_delta]].filter(([,value])=>typeof value==="number"&&Number.isFinite(value)).map(([label,value])=><div key={String(label)}><dt className="text-white/60">{String(label)}</dt><dd className="mt-1 text-sm font-semibold">{signed(Number(value))} Elo</dd></div>)}</dl><h3 className="mt-3 text-xs font-semibold text-white/70">Полный расчёт</h3><div className="mt-2 space-y-1">{event.explanation.details.map((detail) => <div key={detail} className="text-[11px] leading-4 text-white/35">• {detail}</div>)}</div><div className="mt-2 rounded-xl bg-white/[0.04] px-2.5 py-2 font-mono text-[11px] text-white/45">{event.explanation.formula}</div>{onOpenGame && <button type="button" onClick={() => onOpenGame(event.id)} className="mt-2 inline-flex min-h-11 items-center rounded-lg px-2 text-xs font-semibold text-white/65">Открыть протокол ›</button>}</div>}</div>;
          }) : <div className="px-3 py-8 text-center text-xs text-white/55">В выбранном периоде нет рейтинговых игр.</div>}</div>
        </section>

        <details className="rounded-[24px] border border-sky-200/10 bg-sky-200/[0.03] p-4">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-sky-100/80">Что если следующая игра?</summary>
          <div className="mt-3 grid grid-cols-2 gap-1 rounded-xl bg-black/20 p-1"><button type="button" onClick={() => setTeam('red')} className={`min-h-11 rounded-lg text-xs font-semibold ${team === 'red' ? 'bg-white text-black' : 'text-white/45'}`}>🔴 За красных</button><button type="button" onClick={() => setTeam('black')} className={`min-h-11 rounded-lg text-xs font-semibold ${team === 'black' ? 'bg-white text-black' : 'text-white/45'}`}>⚫ За чёрных</button></div>
          <div className="mt-3 grid grid-cols-2 gap-2"><div className="rounded-2xl bg-emerald-300/[0.07] p-3"><div className="text-[11px] text-emerald-100/45">Если победа</div><div className="mt-1 text-2xl font-black text-emerald-300">{preview.win ? signed(preview.win.elo_delta) : '—'}</div><div className="mt-1 text-[11px] text-white/55">шанс команды {preview.win?.expected_percent ?? '—'}%</div></div><div className="rounded-2xl bg-rose-300/[0.07] p-3"><div className="text-[11px] text-rose-100/45">Если поражение</div><div className="mt-1 text-2xl font-black text-rose-300">{preview.loss ? signed(preview.loss.elo_delta) : '—'}</div><div className="mt-1 text-[11px] text-white/55">шанс команды {preview.loss?.expected_percent ?? '—'}%</div></div></div>
          <p className="mt-3 text-xs leading-5 text-white/55">Ориентир, а не обещание результата. {data.preview.basis} Реальная десятка и личные баллы изменят итог.</p>
        </details>
      </div>
    </main>
  );
}
