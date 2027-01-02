import { getJsonIfOk } from '../../lib/requestJson.ts';
import { readScreenCache, writeScreenCache } from '../../lib/screenCache.ts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DailyWordCard } from './PlayerDailyWord.tsx';
import WhatsNewCard from './WhatsNewCard.tsx';
import VotePromptCard from './VotePromptCard.tsx';
import { EVENING_FORMAT_LABELS, normalizeEveningFormat } from '../../lib/eveningFormat.ts';
import { getPlayerGameRoleLabel as roleLabel } from '../../lib/playerGameRoleLabels.ts';
import type { PlayerMeResponse } from '../../types/player.ts';
import CuratorTasksCard from './CuratorTasksCard.tsx';
import { formatRubles } from '../../lib/formatRubleAmount.ts';
import { usePlayerDebtSummary } from '../../hooks/usePlayerDebtSummary.ts';
import { hasHomeEveningBooking, homeEveningResponse, selectHomeEvening, type HomeEvening } from '../../lib/playerHomeEvening.ts';
import { getEveningResponseLabel } from '../../lib/eveningResponse.ts';

type NoviceState = {
  player: { club_stage: string };
  applications: Array<{ status: string; entry_route?: string }>;
  free_visits_remaining: number;
  can_self_register: boolean;
};

type RatingPlayer = {
  place: number;
  player_id: string;
};

const formatEveningDate = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('ru-RU', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Moscow',
  }).format(date);
};

const formatGameDate = (value: string | null | undefined) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'Europe/Moscow' }).format(date);
};

const streakLabel = (games: PlayerMeResponse['games']['all']) => {
  const completed = games.filter((game) => game.status === 'completed' && typeof game.won === 'boolean');
  if (!completed.length) return null;
  const firstResult = completed[0].won;
  let count = 0;
  for (const game of completed) {
    if (game.won !== firstResult) break;
    count += 1;
  }
  if (!count) return null;
  return `${count} ${firstResult ? (count === 1 ? 'победа' : 'победы') : (count === 1 ? 'поражение' : 'поражения')} подряд`;
};

export default function PlayerHomeDashboard({
  data,
  onOpenEvents,
  onOpenGames,
  onOpenMyGames,
  onOpenGame,
  onOpenRating,
  onOpenEloHistory,
  onOpenWallet,
  onOpenLearning,
  onOpenDailyWord,
}: {
  data: PlayerMeResponse;
  onOpenEvents: (eventId?: string | null) => void;
  onOpenGames: () => void;
  /** «Вечера → Мои игры»; without it the button falls back to onOpenGames. */
  onOpenMyGames?: () => void;
  /** Opens the specific game instead of sending «Последняя игра» to the archive. */
  onOpenGame?: (gameKey: string) => void;
  onOpenRating: () => void;
  /** Existing personal Elo history, distinct from the club rating. */
  onOpenEloHistory?: () => void;
  /** «Кошелёк → Оплата»: pay a debt for past evenings. */
  onOpenWallet?: () => void;
  /** «Прогресс → Обучение». */
  onOpenLearning?: () => void;
  onOpenDailyWord?: () => void;
}) {
  // «Следующий вечер» shows the last list of this device at once and refreshes it in the background (owner, 2026-11-18:
  // everything else on the home screen came at once, the next evening kept loading; «Экраны без подгрузки»).
  const eveningsCacheKey = `player:evenings:${data.player.id}`;
  const [evenings, setEvenings] = useState<HomeEvening[] | null>(() => readScreenCache<HomeEvening[]>(eveningsCacheKey));
  const [eveningsError, setEveningsError] = useState(false);
  const eveningRequestSeq = useRef(0);
  const [rating, setRating] = useState<RatingPlayer[] | null>(null);
  const [novice, setNovice] = useState<NoviceState | null>(null);
  const debtSummary = usePlayerDebtSummary(data.player.id);
  const debt = debtSummary.amount;
  const [news, setNews] = useState<Array<{ text: string; published_at: string }>>([]);
  const [newsOpen, setNewsOpen] = useState(false);

  // «Главная» (owner decision 2026-10-06): what to do now — a debt for past evenings — and the club news.
  useEffect(() => {
    let cancelled = false;
    getJsonIfOk<any>('/api/player/news')
      .then((body) => { if (!cancelled && Array.isArray(body?.news)) setNews(body.news); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    getJsonIfOk<any>('/api/player/novice')
      .then((body) => { if (!cancelled && body?.player) setNovice(body as NoviceState); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  const loadEvenings = useCallback(async () => {
    const requestId = ++eveningRequestSeq.current;
    // With a kept list on screen the refresh is silent; without one the loader shows as before.
    setEvenings((current) => (current && readScreenCache(eveningsCacheKey) ? current : null));
    setEveningsError(false);
    try {
      const body = await getJsonIfOk<any>('/api/player/evenings');
      if (!body) throw new Error('Evenings request failed');
      if (!Array.isArray(body?.evenings)) throw new Error('Invalid evenings response');
      if (requestId === eveningRequestSeq.current) { setEvenings(body.evenings); writeScreenCache(eveningsCacheKey, body.evenings); }
    } catch {
      // An unavailable schedule is not evidence that the club has no evenings; a kept list stays on screen.
      if (requestId === eveningRequestSeq.current && !readScreenCache(eveningsCacheKey)) setEveningsError(true);
    }
  }, [eveningsCacheKey]);

  useEffect(() => {
    void loadEvenings();
    return () => { eveningRequestSeq.current += 1; };
  }, [loadEvenings]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const body = await getJsonIfOk<any>('/api/rating');
        if (!body) return;
        if (!cancelled) setRating(Array.isArray(body?.players) ? body.players : []);
      } catch {
        if (!cancelled) setRating([]);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const nextEvening = useMemo(() => {
    // An evening that is already running is shown in the LIVE bar above; «Следующий
    // вечер» is the next one the player can still plan for.
    return selectHomeEvening(evenings || []);
  }, [evenings]);
  const personalEvening = nextEvening ? hasHomeEveningBooking(nextEvening) : false;
  const nextResponse = nextEvening ? homeEveningResponse(nextEvening) : 'unanswered';
  const selectedGames = nextEvening?.participation?.slot_numbers || [];

  // Newcomers choose a route first: novices unlock their evenings immediately;
  // experienced players wait for organizer assessment.
  const awaitingFirstApplication = novice !== null && !novice.can_self_register;
  const pendingApplication = awaitingFirstApplication && novice.applications.find((item) => item.status === 'NEW');
  const onNovicePath = novice?.player.club_stage === 'NOVICE_ACTIVE';

  const selfRating = rating?.find((item) => item.player_id === data.player.id) || null;
  const stats = data.games.stats;
  const latestGame = data.games.all[0] as PlayerMeResponse['games']['all'][number] | undefined;
  const currentStreak = streakLabel(data.games.all);
  const recentResult = latestGame?.status === 'completed' && typeof latestGame.won === 'boolean'
    ? `${latestGame.won ? 'Победа' : 'Поражение'}${latestGame.date ? ` · ${formatGameDate(latestGame.date)}` : ''}`
    : null;

  return (
    <main className="player-workspace-page min-h-screen bg-[#090a0d] px-3 pb-28 pt-3 text-white">
      <div className="player-workspace player-home-layout mx-auto w-full max-w-[430px] space-y-3">
        <header className="px-1 pb-1 pt-1">
          <h1 className="text-2xl font-semibold">Главная</h1>
          <p className="mt-1 text-sm leading-5 text-white/50">Привет, {data.player.nickname}</p>
        </header>

        <div className="player-home-primary space-y-3">
        {awaitingFirstApplication ? (
          <section data-testid="player-home-first-application" className="rounded-[28px] border border-emerald-300/20 bg-emerald-300/[0.07] p-4">
            <div className="text-[12px] font-semibold uppercase tracking-[0.14em] text-emerald-100/70">Добро пожаловать в 2LA Noire</div>
            {pendingApplication ? (
              <>
                <h2 className="mt-2 text-lg font-semibold">{pendingApplication.entry_route === 'NOVICE' ? 'Продолжи путь новичка' : 'Заявка у организатора'}</h2>
                <p className="mt-1 text-sm leading-5 text-white/60">{pendingApplication.entry_route === 'NOVICE'
                  ? 'Подтверждение больше не нужно. Продолжи в «Событиях» и выбери вечер.'
                  : 'Как только её подтвердят, придёт уведомление и можно будет записываться на игры самостоятельно.'}</p>
                {pendingApplication.entry_route === 'NOVICE' ? <button type="button" onClick={() => onOpenEvents()} className="mt-4 min-h-12 w-full rounded-2xl bg-white px-4 text-sm font-semibold text-black">Продолжить в событиях</button> : null}
              </>
            ) : (
              <>
                <h2 className="mt-2 text-lg font-semibold">Выбери свой путь</h2>
                <ol className="mt-2 space-y-1 text-sm leading-5 text-white/65">
                  <li>1. Выбор пути: новичок или уже играет.</li>
                  <li>2. Новичок сразу записывается на вечер; опытного игрока сначала проверит организатор.</li>
                  <li>3. Стоимость — в карточке вечера. Бесплатное участие дарит организатор.</li>
                </ol>
                <button type="button" onClick={() => onOpenEvents()} className="mt-4 flex min-h-12 w-full items-center justify-between rounded-2xl bg-white px-4 text-sm font-semibold text-black">
                  <span>Выбрать путь</span>
                  <span>→</span>
                </button>
              </>
            )}
          </section>
        ) : null}

        <section data-testid="player-home-next" className="rounded-[28px] border border-white/10 bg-white/[0.045] p-4 shadow-[0_18px_60px_rgba(0,0,0,0.22)]">
          <div className="text-[12px] font-semibold uppercase tracking-[0.14em] text-white/50">{personalEvening ? 'Мой следующий вечер' : 'Следующий вечер'}</div>
          {eveningsError ? (
            <div role="alert" data-testid="player-home-evenings-error" className="mt-3 space-y-3 rounded-2xl bg-black/20 px-3 py-4">
              <p className="text-sm leading-5 text-white/65">Не удалось загрузить расписание вечеров.</p>
              <button type="button" onClick={() => void loadEvenings()} className="min-h-11 w-full rounded-xl border border-white/15 bg-white/[0.08] px-3 text-sm font-semibold text-white">
                Повторить
              </button>
            </div>
          ) : evenings === null ? (
            <div className="mt-3 rounded-2xl bg-black/20 px-3 py-4 text-sm text-white/50">Загрузка…</div>
          ) : nextEvening ? (
            <div className="mt-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="break-words text-lg font-semibold">{nextEvening.title}</div>
                  <div className="mt-1 text-sm text-white/55">{formatEveningDate(nextEvening.starts_at)}</div>
                  {nextEvening.venue && <div className="mt-1 line-clamp-2 text-sm leading-5 text-white/45">📍 {nextEvening.venue}</div>}
                </div>
                <span className="shrink-0 rounded-full bg-white/[0.07] px-2.5 py-1 text-[12px] font-medium text-white/65">
                  {EVENING_FORMAT_LABELS[normalizeEveningFormat(nextEvening.format)]}
                </span>
              </div>
              {nextResponse !== 'unanswered' || personalEvening ? (
                <div data-testid="player-home-participation" className="mt-3 rounded-2xl bg-white/[0.04] px-3 py-3 text-sm leading-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-white/85">{getEveningResponseLabel(nextResponse)}</span>
                    {nextEvening.participation?.registration_status === 'waitlist' ? <span className="rounded-full bg-amber-200/10 px-2 py-0.5 text-xs text-amber-100">В резерве</span>
                      : nextEvening.participation?.registration_status === 'confirmed' ? <span className="rounded-full bg-emerald-200/10 px-2 py-0.5 text-xs text-emerald-100">Участие подтверждено</span> : null}
                  </div>
                  {personalEvening && <p className="mt-1 text-xs text-white/55">{selectedGames.length ? `Выбраны игры: ${selectedGames.join(', ')}` : 'Игры не выбраны по отдельности — уточни их в карточке вечера.'}</p>}
                </div>
              ) : null}
              {onNovicePath && normalizeEveningFormat(nextEvening.format) === 'NOVICE' && novice ? (
                <div className="mt-3 rounded-2xl bg-emerald-300/[0.08] px-3 py-2 text-[13px] text-emerald-100/80">
                  Стоимость — в карточке вечера. Подарок отмечает организатор.
                </div>
              ) : null}
              <button type="button" onClick={() => onOpenEvents(nextEvening.id)} className={`mt-4 flex min-h-12 w-full items-center justify-between rounded-2xl px-4 text-sm font-semibold ${awaitingFirstApplication ? 'bg-white/[0.08] text-white/80' : 'bg-white text-black'}`}>
                <span>{awaitingFirstApplication ? 'Посмотреть вечер' : personalEvening ? 'Моя запись' : nextResponse === 'thinking' || nextResponse === 'declined' ? 'Изменить ответ' : 'Выбрать игры'}</span>
                <span>→</span>
              </button>
            </div>
          ) : (
            <div className="mt-3 rounded-2xl bg-black/20 px-3 py-4 text-sm text-white/50">Ближайших игровых вечеров пока нет.</div>
          )}
        </section>

        {onOpenDailyWord && <DailyWordCard onOpen={onOpenDailyWord} />}
        <VotePromptCard />
        <CuratorTasksCard />

        {debt !== null && debt > 0 && onOpenWallet ? (
          <section data-testid="player-home-debt" className="rounded-[28px] border border-rose-300/20 bg-rose-300/[0.07] p-4">
            <div className="text-[12px] font-semibold uppercase tracking-[0.14em] text-rose-100/70">Оплата</div>
            <p className="mt-2 text-base font-semibold">Долг за прошлые вечера: {formatRubles(debt)}</p>
            <p className="mt-1 text-sm leading-5 text-white/55">Оплатить можно в удобное время — способы оплаты в кошельке.</p>
            <button type="button" onClick={onOpenWallet} className="mt-3 flex min-h-12 w-full items-center justify-between rounded-2xl bg-white px-4 text-sm font-semibold text-black">
              <span>Оплатить</span><span>→</span>
            </button>
          </section>
        ) : null}
        {onOpenWallet && debtSummary.status === 'loading' && debt === null && <p role="status" className="px-1 text-xs text-white/50">Проверяем оплату прошлых вечеров…</p>}
        {onOpenWallet && debtSummary.status === 'error' && <section role="alert" data-testid="player-home-debt-error" className="rounded-[28px] border border-amber-200/15 bg-amber-200/[0.04] p-4">
          <p className="text-sm leading-5 text-white/65">{debt === null ? 'Не удалось проверить долг за прошлые вечера.' : `Не удалось обновить долг. Последняя подтверждённая сумма: ${formatRubles(debt)}.`}</p>
          <button type="button" onClick={() => void debtSummary.reload()} className="mt-3 min-h-11 w-full rounded-xl border border-white/15 px-3 text-sm font-semibold">Повторить</button>
        </section>}

        </div>
        <div className="player-home-secondary space-y-3">
        <section data-testid="player-home-my-game" className="rounded-[28px] border border-white/10 bg-white/[.035] p-4">
          <div className="text-[12px] font-semibold uppercase tracking-[0.14em] text-white/50">Моя игра</div>
          {stats.completedGames === 0 ? (
            <p className="mt-2 text-sm leading-5 text-white/60">После первой сыгранной игры здесь появятся Elo, место в рейтинге и процент побед.</p>
          ) : <div className="mt-3 grid grid-cols-4 gap-1.5">
            <div className="min-w-0 py-1"><div className="text-lg font-semibold tabular-nums">{data.player.elo}</div><div className="mt-1 text-[12px] text-white/50">Elo</div></div>
            <div className="min-w-0 py-1"><div className="text-lg font-semibold tabular-nums">{selfRating ? `#${selfRating.place}` : '—'}</div><div className="mt-1 text-[12px] text-white/50">Место</div></div>
            <div className="min-w-0 py-1"><div className="text-lg font-semibold tabular-nums">{stats.completedGames}</div><div className="mt-1 text-[12px] text-white/50">Игры</div></div>
            <div className="min-w-0 py-1"><div className="text-lg font-semibold tabular-nums">{stats.winRate}%</div><div className="mt-1 text-[12px] text-white/50">Винрейт</div></div>
          </div>}
          {(currentStreak || recentResult) ? (
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 rounded-2xl bg-black/15 px-3 py-2 text-[12px] text-white/55">
              {currentStreak ? <span>Серия: <b className="font-semibold text-white/75">{currentStreak}</b></span> : null}
              {recentResult ? <span>Последняя: <b className="font-semibold text-white/75">{recentResult}</b></span> : null}
            </div>
          ) : null}
          {onOpenEloHistory && <button type="button" onClick={onOpenEloHistory} className="ds-focus-ring mt-3 flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-amber-200/20 bg-amber-200/[.05] px-3 text-left text-sm font-semibold text-amber-100/85"><span>История Elo</span><span aria-hidden="true">›</span></button>}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={onOpenRating} className="min-h-11 rounded-xl bg-white/[0.07] px-3 text-sm font-semibold text-white/75">Рейтинг</button>
            <button type="button" onClick={onOpenMyGames || onOpenGames} className="min-h-11 rounded-xl bg-white/[0.07] px-3 text-sm font-semibold text-white/75">Мои игры</button>
          </div>
        {latestGame && (
          <button type="button" onClick={() => onOpenGame ? onOpenGame(latestGame.id) : onOpenGames()} className="min-h-11 w-full mt-3 border-t border-white/10 pt-3 text-left">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-[12px] font-semibold uppercase tracking-[0.12em] text-white/45">Последняя игра</div>
                <div className="mt-1 line-clamp-2 text-sm font-semibold">{latestGame.title || 'Игра'}</div>
                <div className="mt-1 text-xs text-white/50">{[formatGameDate(latestGame.date), roleLabel(latestGame.role), latestGame.won === true ? 'Победа' : latestGame.won === false ? 'Поражение' : null].filter(Boolean).join(' · ')}</div>
              </div>
              <span className="text-xl text-white/35">›</span>
            </div>
          </button>
        )}
        </section>
        <WhatsNewCard />
        {news.length ? (
          <section data-testid="player-home-news" className="rounded-[28px] border border-white/10 bg-white/[0.045] p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[12px] font-semibold uppercase tracking-[0.14em] text-white/50">Новости клуба</div>
              <div className="text-[12px] text-white/40">{formatGameDate(news[0].published_at)}</div>
            </div>
            <p className={`mt-2 whitespace-pre-line text-sm leading-6 text-white/80 ${newsOpen ? '' : 'line-clamp-6'}`}>{news[0].text}</p>
            {news[0].text.length > 280 || news[0].text.split('\n').length > 6 ? (
              <button type="button" onClick={() => setNewsOpen((value) => !value)} className="mt-2 min-h-11 text-sm font-semibold text-white/65">{newsOpen ? 'Свернуть' : 'Читать полностью'}</button>
            ) : null}
          </section>
        ) : null}

        {onOpenLearning ? (
          <button type="button" data-testid="player-home-learning" onClick={onOpenLearning} className="flex min-h-20 w-full items-center justify-between gap-3 rounded-[28px] border border-white/10 bg-white/[0.045] p-4 text-left">
            <span><strong className="block text-base text-white">{stats.completedGames === 0 || onNovicePath ? 'Новичку: с чего начать' : 'Обучение'}</strong><span className="mt-1 block text-sm leading-5 text-white/60">{stats.completedGames === 0 || onNovicePath ? 'Короткие уроки: как пройдёт вечер, роли и правила простыми словами' : 'Уроки, тренажёры по попилу и статьи'}</span></span>
            <span aria-hidden="true" className="text-xl text-white/45">→</span>
          </button>
        ) : (
          <a data-testid="player-split-vote-link" href="/guide?tab=trainers" className="flex min-h-20 items-center justify-between gap-3 rounded-[28px] border border-white/10 bg-white/[0.045] p-4 text-left">
            <span><strong className="block text-base text-white">Тренажёры по попилу</strong><span className="mt-1 block text-sm leading-5 text-white/60">Реши задачи и сдай экзамены по уровням</span></span>
            <span aria-hidden="true" className="text-xl text-white/45">→</span>
          </a>
        )}


        </div>
      </div>
    </main>
  );
}
