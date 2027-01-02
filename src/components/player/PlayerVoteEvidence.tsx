import { useEffect, useId, useMemo, useState } from 'react';
import type { RedVoteEvidence } from '../../lib/gameActionFacts';
import type { Share } from '../../lib/gameStatistics';
import { GAME_ROLES, getGameRoleDefinition } from '../../shared/gameRoles';
import { openPlayerGame } from './playerProfileNavigation';

export type VoteEvidenceScope = { playerId: string; viewerId: string; period: string; format: string; onRefresh: () => void };
type EvidenceRow = RedVoteEvidence & { title: string | null; gameNumber: number | null; gameKey: string | null };
type Evidence = { filters: { period: string; format: string }; share: Share; unknown: number; votes: EvidenceRow[] };
type VoteFilter = 'all' | 'black' | 'red' | 'unknown';
const filters: Array<[VoteFilter, string]> = [['all', 'Все'], ['black', 'В чёрных'], ['red', 'В красных'], ['unknown', 'Без роли']];
const targetTeam = (row: EvidenceRow): Exclude<VoteFilter, 'all'> => getGameRoleDefinition(row.targetRole)?.team ?? 'unknown';
const preferenceKey = (scope: VoteEvidenceScope) => 'profile-vote-view:' + JSON.stringify([scope.viewerId, scope.playerId, scope.period, scope.format]);
const readPreference = (key: string) => {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || '{}');
    return { open: value.open === true, filter: (filters.some(([id]) => id === value.filter) ? value.filter : 'all') as VoteFilter };
  } catch { return { open: false, filter: 'all' as VoteFilter }; }
};
const validNumber = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0;
const validOptionalNumber = (value: unknown) => value === null || validNumber(value);
const validRow = (row: any): row is EvidenceRow => row && (row.source === 'club' || row.source === 'tournament')
  && typeof row.gameId === 'string' && row.gameId.startsWith(row.source + ':') && row.gameId.length > row.source.length + 1
  && (row.gameKey === null || row.gameKey === row.gameId)
  && typeof row.date === 'string' && Number.isFinite(Date.parse(row.date))
  && (row.ownRole === 'citizen' || row.ownRole === 'sheriff')
  && validNumber(row.round) && row.round > 1 && validOptionalNumber(row.number) && validOptionalNumber(row.seq)
  && validNumber(row.targetSeat) && (row.targetRole === null || getGameRoleDefinition(row.targetRole) !== null)
  && (row.critical === null || typeof row.critical === 'boolean')
  && (row.title === null || typeof row.title === 'string') && validOptionalNumber(row.gameNumber);

function validateEvidence(body: any, scope: VoteEvidenceScope, share: Share, unknown: number): Evidence {
  if (!body || !Array.isArray(body.votes) || !body.votes.every(validRow) || !body.share || !body.filters) throw new Error('Не удалось загрузить детали голосований');
  const votes: EvidenceRow[] = body.votes;
  const black = votes.filter(row => targetTeam(row) === 'black').length;
  const red = votes.filter(row => targetTeam(row) === 'red').length;
  const unclassified = votes.length - black - red;
  if (body.filters.period !== scope.period || body.filters.format !== scope.format
    || body.share.count !== share.count || body.share.total !== share.total || body.share.percent !== share.percent
    || body.unknown !== unknown || black !== share.count || red !== share.total - share.count || unclassified !== unknown) {
    throw new Error('Статистика изменилась. Обновите профиль, чтобы увидеть актуальные голоса.');
  }
  return body;
}

const formatDate = (date: string) => new Date(date).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' });

/** Private, lazy breakdown of the exact selected aggregate. Only view preferences are remembered, never ballots. */
export default function PlayerVoteEvidence({ scope, share, unknown }: { scope: VoteEvidenceScope; share: Share; unknown: number }) {
  const panel = useId();
  const key = preferenceKey(scope);
  const [view, setView] = useState(() => readPreference(key));
  const [retry, setRetry] = useState(0);
  const [data, setData] = useState<Evidence | null>(null);
  const [error, setError] = useState('');
  const [visibleGames, setVisibleGames] = useState(10);
  const { open, filter } = view;
  useEffect(() => {
    try { sessionStorage.setItem(key, JSON.stringify(view)); } catch { /* Optional preference. */ }
  }, [key, view]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setData(null); setError('');
    const query = new URLSearchParams({ period: scope.period, format: scope.format });
    fetch(`/api/player/profiles/${encodeURIComponent(scope.playerId)}/vote-evidence?${query}`, { credentials: 'include', signal: controller.signal, cache: 'no-store' })
      .then(async r => {
        if (!r.ok) throw new Error('Не удалось загрузить детали голосований');
        return validateEvidence(await r.json(), scope, share, unknown);
      }).then(value => { if (!controller.signal.aborted) setData(value); })
      .catch(reason => { if (!controller.signal.aborted) setError(reason?.message?.startsWith('Статистика изменилась') ? reason.message : 'Не удалось загрузить детали голосований'); });
    return () => controller.abort();
  }, [open, retry, scope.playerId, scope.period, scope.format, share.count, share.total, share.percent, unknown]);
  const groups = useMemo(() => {
    const result = new Map<string, EvidenceRow[]>();
    for (const row of data?.votes ?? []) {
      if (filter !== 'all' && targetTeam(row) !== filter) continue;
      const previous = result.get(row.gameId) ?? [];
      previous.push(row);
      result.set(row.gameId, previous);
    }
    return [...result.values()].sort((a,b) => Date.parse(b[0].date) - Date.parse(a[0].date));
  }, [data, filter]);
  const counts = { all: share.total + unknown, black: share.count, red: share.total - share.count, unknown };
  return <div data-testid="red-vote-evidence" className="min-w-0">
    <button type="button" aria-expanded={open} aria-controls={panel} onClick={() => setView(v => ({...v,open: !v.open}))}
      className="ds-focus-ring flex min-h-11 w-full min-w-0 items-start justify-between gap-3 rounded-lg py-3 text-left">
      <span className="min-w-0"><span className="block text-sm font-medium text-white/85">Голоса в чёрных</span><span className="mt-1 block text-xs leading-5 text-white/55">{share.total ? `${share.count} из ${share.total} голосов при игре за красных` : 'Роли целей не указаны'}{unknown > 0 ? ` · без роли: ${unknown}` : ''}</span><span className="mt-1 block text-xs text-sky-200/75">{open ? 'Свернуть' : 'Посмотреть голоса'}</span></span>
      <span className="shrink-0 text-lg font-semibold tabular-nums">{share.percent === null ? '—' : `${share.percent}%`} <span className="text-sm text-white/50" aria-hidden="true">{open ? '⌃' : '⌄'}</span></span>
    </button>
    {open && <div id={panel} className="min-w-0 space-y-3 pb-3">
      {error ? <div role="alert" className="rounded-xl bg-rose-200/5 p-3 text-xs text-rose-200"><p>{error}</p><button type="button" className="mt-1 min-h-11 rounded-lg px-2 font-semibold" onClick={error.startsWith('Статистика изменилась') ? scope.onRefresh : () => setRetry(n => n+1)}>{error.startsWith('Статистика изменилась') ? 'Обновить профиль' : 'Повторить загрузку'}</button></div>
        : !data ? <p role="status" className="py-2 text-sm text-white/55">Загружаем голоса…</p>
        : <>
          {unknown > 0 && <p className="text-xs leading-5 text-white/55">Голоса без указанной роли не входят в процент точности.</p>}
          <div role="group" aria-label="Фильтр голосов" className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">{filters.map(([id,label])=><button type="button" key={id} aria-pressed={filter===id} className={'ds-focus-ring min-h-11 min-w-0 rounded-lg border px-2 text-xs font-semibold ' +(filter===id?'border-sky-200/45 bg-sky-200/10 text-sky-100':'border-white/10 text-white/65')} onClick={()=>{setView(v=>({...v,filter:id}));setVisibleGames(10);}}>{label} · {counts[id]}</button>)}</div>
          {groups.length === 0 && <p className="text-sm text-white/55">Нет голосов в выбранной категории.</p>}
          <div className="space-y-2">{groups.slice(0,visibleGames).map(rows=>{
            const game=rows[0];
            return <article key={game.gameId} className="min-w-0 rounded-xl border border-white/10 bg-white/[.025] p-3">
              <h4 className="break-words text-sm font-semibold">{game.title || (game.source==='tournament'?'Турнирная игра':'Клубная игра')}{game.gameNumber ? ` · №${game.gameNumber}` : ''}</h4>
              <p className="mt-1 text-xs text-white/55">{formatDate(game.date)} · {GAME_ROLES[game.ownRole].label}</p>
              <ul className="mt-2 divide-y divide-white/[.07]">{rows.map((row,i)=><li key={`${row.round}:${row.number}:${row.seq}:${i}`} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-xs"><span className="text-white/60">{row.round-1}-й круг{row.number && row.number>1 ? ` · переголосование ${row.number-1}` : row.number===1 ? ' · голосование' : ''}</span><span className={targetTeam(row)==='black'?'font-semibold text-violet-200':targetTeam(row)==='red'?'font-semibold text-rose-200':'text-white/60'}>№{row.targetSeat} · {row.targetRole ? GAME_ROLES[row.targetRole].label : 'Роль не указана'}</span></li>)}</ul>
              {game.gameKey && <a className="ds-focus-ring inline-flex min-h-11 items-center rounded-lg px-2 text-xs font-semibold text-sky-200/75" href={`/player/games/${encodeURIComponent(game.gameKey)}`} onClick={event=>{event.preventDefault();openPlayerGame(game.gameKey!);}}>Открыть игру ›</a>}
            </article>;
          })}</div>
          {groups.length > visibleGames && <button type="button" className="ds-focus-ring min-h-11 w-full rounded-lg border border-white/10 text-sm" onClick={()=>setVisibleGames(n=>n+10)}>Показать ещё игры ({groups.length-visibleGames})</button>}
        </>}
    </div>}
  </div>;
}
