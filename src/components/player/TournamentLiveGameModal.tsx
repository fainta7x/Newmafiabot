import { LiveGameCheckpointStatus } from '../game/LiveGameCheckpointStatus.tsx';
import VirtualRoleDeal from '../game/VirtualRoleDeal.tsx';
import { tournamentRoleDealApi } from '../../lib/clubGamesApi.ts';
import { completeLiveRosterIdentity } from '../../lib/liveRosterCorrections.ts';
import { completeLiveRoleAssignments } from '../../lib/liveRoleCorrections.ts';
import { forgetOpenLiveGame, rememberOpenLiveGame } from '../../lib/liveGameResume.ts';
import { confirmedBestMoves } from '../../lib/gameProtocolCore.ts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, EyeOff, MonitorUp, X } from 'lucide-react';
import TournamentBroadcastPanel from './TournamentBroadcastPanel.tsx';
import { useDealBroadcast } from '../game/useDealBroadcast.ts';
import LiveGameEngine from '../LiveGameEngine.tsx';
import { GameProtocolModal } from '../crm/tournaments/GameProtocolModal.tsx';
import type { Player as LegacyPlayer, GameSlot } from '../../types.ts';
import type { PlayerResultData, TournamentGameProtocolData } from '../../lib/api.ts';
import {
  buildLiveBroadcastState,
  mergeBroadcastDayVotes,
  type LiveBroadcastDayVote,
} from '../../lib/liveBroadcast.ts';
import { applyStoredDeathProtocolsToResults, beginTournamentDeathProtocolScope, clearStoredDeathProtocols, readStoredDeathProtocols, tournamentDeathProtocolKey } from '../../lib/liveDeathProtocol.ts';
import { buildFinalChronology } from '../../lib/liveGameEventLog.ts';
import {
  LEGACY_LIVE_SESSION_KEY,
  liveEvidenceSignature,
  renumberVotingRoundsSequentially,
  updateLiveProtocolEvidence,
  type LiveProtocolEvidence,
} from '../../lib/liveClubSession.ts';
import { getJson, sendJson } from '../../lib/requestJson.ts';
import { normalizeGameRole, normalizeWinnerTeam } from '../../shared/gameRoles.ts';
import { useLiveGameCheckpoint } from '../game/useLiveGameCheckpoint';
import { LiveGameContinueGate } from '../game/LiveGameContinueGate';
import { gameKey } from '../../shared/game';
import { DealSeatPlayersContext } from '../game/dealSeatPlayers';
import { SeatIdentityContext } from '../LiveGameEngine/seatIdentityContext';
import { NumbersAutoOpenContext } from '../LiveGameEngine/numbersAutoOpenContext.ts';
import { PlayerAvatar } from '../ui/PlayerAvatar';

const buildLegacyPlayers = (results: PlayerResultData[], judgeName: string | null | undefined): LegacyPlayer[] => {
  const players: LegacyPlayer[] = results.slice().sort((a, b) => a.seat_number - b.seat_number).map((player, index) => ({
    id: index + 1,
    user_id: index + 1,
    nickname: player.display_name,
    full_name: player.display_name,
    username: '',
    games_played: 0,
    games_won: 0,
    elo: 0,
    debt: 0,
    total_paid: 0,
    tokens: 0,
    achievements: [],
    last_visit: null,
    notes: `__tournament_role__:${player.role || ''}`,
  }));
  players.push({
    id: 10001,
    user_id: 10001,
    nickname: judgeName || 'Судья',
    full_name: judgeName || 'Судья',
    username: '',
    games_played: 0,
    games_won: 0,
    elo: 0,
    debt: 0,
    total_paid: 0,
    tokens: 0,
    achievements: [],
    last_visit: null,
    notes: '__tournament_engine_judge__',
  });
  return players;
};

export const mapEngineResult = (
  previousProtocol: TournamentGameProtocolData,
  previousResults: PlayerResultData[],
  gameData: any,
) => {
  const bySeat = new Map(previousResults.map((player) => [Number(player.seat_number), player]));
  const slots: GameSlot[] = Array.isArray(gameData?.slots) ? gameData.slots : [];
  const markers = gameData?.protocol_markers || {};

  const firstKilled = markers.firstKilledSlot ? bySeat.get(Number(markers.firstKilledSlot)) : null;
  const zeroRoundVoted = markers.zeroRoundVotedSlot ? bySeat.get(Number(markers.zeroRoundVotedSlot)) : null;
  const ppkSlot = slots.find((slot: any) => Boolean(slot?.ppk))?.slot_num || null;
  const ppkPlayer = ppkSlot ? bySeat.get(Number(ppkSlot)) : null;

  const bestMoves: NonNullable<TournamentGameProtocolData['best_moves']> = [];
  for (const move of confirmedBestMoves(markers)) {
    const player = bySeat.get(move.slot);
    if (player) bestMoves.push({ participant_id: player.participant_id, source: move.source, seat_numbers: move.seats });
  }

  const playerResults = previousResults.map((previous) => {
    const slot: any = slots.find((candidate: any) => Number(candidate.slot_num) === Number(previous.seat_number));
    if (!slot) return previous;
    return {
      ...previous,
      role: previous.role || normalizeGameRole(slot.role),
      exit_type: slot.exit_reason || (slot.alive ? 'alive' : previous.exit_type),
      regular_fouls: Number(slot.fouls || 0),
      minor_technical_fouls: Number(slot.minor_tech_fouls || 0),
      major_technical_fouls: Number(slot.major_tech_fouls || 0),
      technical_fouls: Number(slot.minor_tech_fouls || 0) + Number(slot.major_tech_fouls || 0),
      removal_reason: slot.removal_reason || previous.removal_reason || null,
      notes: slot.status_reason && !slot.alive ? slot.status_reason : previous.notes,
    } as PlayerResultData;
  });

  const winner = normalizeWinnerTeam(gameData?.winning_team);
  if (!winner) throw new Error('Движок не передал победившую команду. Результат не сохранён; проверьте завершение игры.');

  const protocol: TournamentGameProtocolData = {
    ...previousProtocol,
    status: 'draft',
    winner_team: winner,
    end_reason: (gameData?.end_reason || 'normal') as any,
    ppk_culprit_participant_id: gameData?.end_reason === 'ppk' ? (ppkPlayer?.participant_id || null) : null,
    first_killed_participant_id: firstKilled?.participant_id || null,
    zero_round_voted_participant_id: zeroRoundVoted?.participant_id || null,
    best_moves: bestMoves,
    best_move_participant_id: bestMoves[0]?.participant_id || null,
    best_move_source: bestMoves[0]?.source || null,
    best_move_seats: bestMoves[0]?.seat_numbers || [],
    // The voting rounds and nights recorded while the game was played — without them the protocol asks to
    // enter the votes again (owner, 2026-10-03).
    votes: Array.isArray(gameData?.votes) && gameData.votes.length ? renumberVotingRoundsSequentially(gameData.votes) : (previousProtocol.votes || []),
    shots: Array.isArray(gameData?.shots) && gameData.shots.length ? gameData.shots : (previousProtocol.shots || []),
    // The chronology of the game — kept next to the protocol for analysis and statistics.
    events: Array.isArray(gameData?.events) && gameData.events.length ? gameData.events : (previousProtocol.events || []),
    judge_notes: [previousProtocol.judge_notes, gameData?.protocol_text, 'Живое ведение завершено. Перед финальным подтверждением стоит проверить журнал голосований и ночей.'].filter(Boolean).join('\n') || null,
  };

  // Optimistic seat-to-participant guard: CRM seating can change between the fresh GET
  // and our PUT. The server rejects that race rather than attributing actions to someone else.
  const live_seat_bindings = previousResults.map((row) => ({ seat_number: Number(row.seat_number), participant_id: String(row.participant_id) }));
  return { protocol, player_results: playerResults, live_seat_bindings };
};

/** Never save to a stale seating snapshot when the CRM request failed or returned incomplete data. */
export const requireFreshTournamentLivePayload = async (
  load: () => Promise<TournamentLivePayload>,
): Promise<TournamentLivePayload> => {
  let current: TournamentLivePayload;
  try {
    current = await load();
  } catch {
    throw new Error('Не удалось получить актуальный состав игры из CRM. Результат сохранён на устройстве — повторите сохранение при восстановлении связи.');
  }
  const seats = current.player_results || [];
  const participantIds = seats.map((seat) => String(seat.participant_id || ''));
  const numbers = seats.map((seat) => Number(seat.seat_number));
  if (seats.length !== 10 || new Set(numbers).size !== 10
      || numbers.some((number) => !Number.isInteger(number) || number < 1 || number > 10)
      || participantIds.some((id) => !id) || new Set(participantIds).size !== 10) {
    throw new Error('CRM вернула неполный или неоднозначный состав турнира. Результат не отправлен — обновите данные и повторите.');
  }
  if (current.protocol?.status === 'completed' || current.game?.status === 'completed') {
    throw new Error('Игра уже завершена в CRM. Повторная запись запрещена; откройте сохранённый протокол.');
  }
  return current;
};

type TournamentLivePayload = {
  protocol: TournamentGameProtocolData;
  player_results: PlayerResultData[];
  game: { game_number?: number | null; status?: string | null } | null;
};

/** Seats whose player differs between two loads of the game (seats changed in the CRM while the game runs). */
export const changedSeats = (before: PlayerResultData[], after: PlayerResultData[]): number[] => {
  const was = new Map(before.map((row) => [Number(row.seat_number), String(row.participant_id || '')]));
  return after
    .filter((row) => was.has(Number(row.seat_number)) && was.get(Number(row.seat_number)) !== String(row.participant_id || ''))
    .map((row) => Number(row.seat_number))
    .sort((a, b) => a - b);
};

/** Seats whose role differs between two loads of the game (roles fixed in the CRM while the engine runs). */
export const changedRoles = (before: PlayerResultData[], after: PlayerResultData[]): number[] => {
  const was = new Map(before.map((row) => [Number(row.seat_number), String(row.role || '')]));
  return after
    .filter((row) => was.has(Number(row.seat_number)) && was.get(Number(row.seat_number)) !== String(row.role || ''))
    .map((row) => Number(row.seat_number))
    .sort((a, b) => a - b);
};

function TournamentLiveGameModalBody({
  tournamentId,
  gameId,
  judgeName,
  obsRemote = false,
  onClose: onCloseProp,
  onCompleted,
}: {
  tournamentId: string;
  gameId: string;
  judgeName?: string | null;
  /** OBS remote control is an organizer tool; an assigned judge only gets the overlay link and the sizes. */
  obsRemote?: boolean;
  onClose: () => void;
  onCompleted: () => void;
}) {
  // A reload returns to this window until the judge closes it or the game ends (liveGameResume).
  useEffect(() => { rememberOpenLiveGame('tournament', gameId); }, [gameId]);
  const onClose = () => { forgetOpenLiveGame('tournament', gameId); onCloseProp(); };
  const [payload, setPayload] = useState<TournamentLivePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [rolesHidden, setRolesHidden] = useState(true);
  const [reviewMode, setReviewMode] = useState(false);
  const [livePhase, setLivePhase] = useState<string>('setup');
  // «Продолжить игру»: the server keeps a copy of this game's session for another device (one mechanism for every game).
  const checkpointSync = useLiveGameCheckpoint(gameKey('tournament', gameId), livePhase, true);
  const [virtualSeats,setVirtualSeats]=useState<PlayerResultData[]|null>(null);
  // The deal lives on the server (the same deal as the club's, owner 2026-11-09). Only a small marker says that one is open, so a
  // reload brings the deal screen back; `open` on the server then resumes the cards already handed out.
  const dealApi = useMemo(() => tournamentRoleDealApi(tournamentId, gameId), [tournamentId, gameId]);
  const dealOpenMarker = `mafia_tournament_deal_open:${gameId}`;
  const setDealOpen = (open: boolean) => { try { if (open) localStorage.setItem(dealOpenMarker, '1'); else localStorage.removeItem(dealOpenMarker); } catch { /* storage may be blocked */ } };
  useEffect(() => {
    if (!payload || virtualSeats || livePhase !== 'setup') return;
    if (completeLiveRoleAssignments(payload.player_results)) return;
    let marked = false;
    try { marked = localStorage.getItem(dealOpenMarker) === '1'; } catch { /* storage may be blocked */ }
    if (marked) setVirtualSeats(payload.player_results.slice().sort((a, b) => a.seat_number - b.seat_number));
  }, [payload, dealOpenMarker, livePhase, virtualSeats]);

  const [broadcastOpen, setBroadcastOpen] = useState(false);
  // Seats the organizer changed in the CRM while this game runs (owner, 2026-10-22: seats can be fixed in a running game).
  const [movedSeats, setMovedSeats] = useState<number[]>([]);
  const [changedRoleSeats, setChangedRoleSeats] = useState<number[]>([]);
  const [latestRoleResults, setLatestRoleResults] = useState<PlayerResultData[] | null>(null);
  const roleAssignments = useMemo(() => completeLiveRoleAssignments(latestRoleResults || payload?.player_results || []), [latestRoleResults, payload]);
  const rosterIdentity = useMemo(() => completeLiveRosterIdentity(latestRoleResults || payload?.player_results || []), [latestRoleResults, payload]);
  const evidenceRef = useRef<LiveProtocolEvidence>({ votes: [], shots: [] });
  const lastSnapshotRef = useRef<any>(null);
  const evidenceKey = `${LEGACY_LIVE_SESSION_KEY}:tournament:${gameId}:protocol`;
  // The death-protocol overlay still reads the legacy global key. Keep it scoped to
  // this tournament game across reloads and while switching between different games.
  useEffect(() => {
    const scope = beginTournamentDeathProtocolScope(gameId);
    const interval = window.setInterval(scope.sync, 75);
    return () => { window.clearInterval(interval); scope.stop(); };
  }, [gameId]);

  const loadLivePayload = async (): Promise<TournamentLivePayload> => {
    const body = await getJson(`/api/tournaments/${encodeURIComponent(tournamentId)}/games/${encodeURIComponent(gameId)}/protocol`, 'Не удалось загрузить турнирный протокол');
    return { protocol: body.protocol, player_results: body.player_results || [], game: body.game || null };
  };

  // Observe complete CRM role assignments; identity/seat changes still use the separate warning path.
  useEffect(() => {
    if (!payload || reviewMode) return;
    let disposed = false;
    let inFlight = false;
    const check = () => {
      if (inFlight) return;
      inFlight = true;
      void loadLivePayload()
        .then((fresh) => {
          if (disposed) return;
          setLatestRoleResults(fresh.player_results);
          setMovedSeats(changedSeats(payload.player_results, fresh.player_results));
          setChangedRoleSeats(changedRoles(payload.player_results, fresh.player_results));
        })
        .catch(() => { /* the next check tries again */ })
        .finally(() => { inFlight = false; });
    };
    const interval = window.setInterval(check, 20_000);
    return () => { disposed = true; window.clearInterval(interval); };
  }, [payload, reviewMode]);

  // Records the votes and shots of the running game, exactly as the club evening does: the engine drops its
  // session when the game ends, so the evidence has to be collected while it is being played.
  useEffect(() => {
    if (!payload || reviewMode) return;
    try {
      const stored = JSON.parse(localStorage.getItem(evidenceKey) || 'null');
      if (stored && Array.isArray(stored.votes) && Array.isArray(stored.shots)) evidenceRef.current = stored;
    } catch {}
    let previous: any = null;
    let lastSignature = '';
    const record = () => {
      try {
        const raw = localStorage.getItem(LEGACY_LIVE_SESSION_KEY);
        if (!raw) return;
        const snapshot = JSON.parse(raw);
        if (!snapshot) return;
        evidenceRef.current = updateLiveProtocolEvidence(evidenceRef.current, snapshot, previous);
        previous = snapshot;
        lastSnapshotRef.current = snapshot;
        const signature = liveEvidenceSignature(evidenceRef.current);
        if (signature !== lastSignature) {
          lastSignature = signature;
          localStorage.setItem(evidenceKey, JSON.stringify(evidenceRef.current));
        }
      } catch {}
    };
    record();
    const interval = window.setInterval(record, 75);
    return () => window.clearInterval(interval);
  }, [payload, reviewMode, evidenceKey]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setError(null);
      try {
        const body = await loadLivePayload();
        if (!cancelled) setPayload(body);
      } catch (loadError: any) {
        if (!cancelled) setError(loadError?.message || 'Не удалось загрузить игру');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [tournamentId, gameId]);

  useEffect(() => {
    if (!payload || livePhase === 'setup' || reviewMode) return;

    const gameNumber = Math.max(1, Number(payload.game?.game_number || 1));
    const metadata = {
      gameId: gameNumber,
      globalGameNumber: gameNumber,
      eveningGameNumber: gameNumber,
      tableName: 'Турнир',
      players: payload.player_results.map((player) => ({
        seat: Number(player.seat_number),
        playerId: null,
        nickname: player.display_name || `Игрок ${player.seat_number}`,
      })),
    };
    const votesKey = `mafia_live_broadcast_votes:tournament:${tournamentId}:${gameId}`;
    let disposed = false;
    let inFlight = false;
    let lastSentSignature = '';
    let lastSuccessfulAt = 0;

    const syncBroadcast = async () => {
      if (disposed || inFlight) return;
      try {
        const raw = localStorage.getItem('mafia_live_session');
        if (!raw) return;
        const built = buildLiveBroadcastState(JSON.parse(raw), metadata);
        if (!built) return;

        let storedVotes: LiveBroadcastDayVote[] = [];
        try {
          const rawVotes = JSON.parse(localStorage.getItem(votesKey) || '[]');
          if (Array.isArray(rawVotes)) storedVotes = rawVotes;
        } catch {}
        const dayVotes = mergeBroadcastDayVotes(storedVotes, built);
        if (JSON.stringify(dayVotes) !== JSON.stringify(storedVotes)) {
          try { localStorage.setItem(votesKey, JSON.stringify(dayVotes)); } catch {}
        }
        const protocols = Object.entries(readStoredDeathProtocols()).map(([seat, protocol]) => ({
          seat: Number(seat),
          red: protocol.red,
          black: protocol.black,
          sheriff: protocol.sheriff,
        }));
        const state = { ...built, dayVotes, protocols };
        const signature = JSON.stringify(state);
        const now = Date.now();
        if (signature === lastSentSignature && now - lastSuccessfulAt < 5_000) return;

        inFlight = true;
        const response = await fetch(`/api/games/tournament/${encodeURIComponent(tournamentId)}/${encodeURIComponent(gameId)}/broadcast-state`, {
          method: 'PUT',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ state }),
        });
        if (!response.ok) throw new Error('Tournament broadcast state rejected');
        lastSentSignature = signature;
        lastSuccessfulAt = now;
      } catch {
        lastSentSignature = '';
      } finally {
        inFlight = false;
      }
    };

    void syncBroadcast();
    const interval = window.setInterval(() => { void syncBroadcast(); }, 650);
    return () => {
      disposed = true;
      window.clearInterval(interval);
    };
  }, [payload, tournamentId, gameId, livePhase, reviewMode]);

  const dealGameNumber = Math.max(1, Number(payload?.game?.game_number || 1));
  useDealBroadcast(Boolean(payload) && livePhase === 'setup' && !reviewMode, payload ? {
    gameId: dealGameNumber, globalGameNumber: dealGameNumber, eveningGameNumber: dealGameNumber, tableName: 'Турнир',
    players: payload.player_results.map((player) => ({ seat: Number(player.seat_number), playerId: null, nickname: player.display_name || `Игрок ${player.seat_number}` })),
  } : null, async (state) => {
    const response = await fetch(`/api/games/tournament/${encodeURIComponent(tournamentId)}/${encodeURIComponent(gameId)}/broadcast-state`, {
      method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state }),
    });
    if (!response.ok) throw new Error('Tournament broadcast state rejected');
  });

  // The same seat cards as an evening game (owner, 2026-11-07: «live engine турнира другой, не современный»): avatar and nickname
  // inside each card, the evening seat grid.
  const seatIdentity = useMemo(() => (slot: number) => {
    const player = (latestRoleResults || payload?.player_results || []).find((item) => Number(item.seat_number) === slot);
    if (!player) return null;
    return (
      <>
        <PlayerAvatar playerId={player.player_id ?? null} nickname={player.display_name || `Игрок ${slot}`} size="xl" forceStoredLookup className="live-seat-id__avatar" />
        <span className="live-seat-id__name" title={player.display_name || ''}>{player.display_name || `Игрок ${slot}`}</span>
      </>
    );
  }, [latestRoleResults, payload]);

  const finishedGameRef = useRef<any>(null);
  // The finished result is kept in the browser until it is saved: if the app is reloaded after a failed save, the judge
  // can still retry instead of losing the whole game (engine audit, 2026-10-04).
  const pendingSaveKey = `mafia_live_pending_save:tournament:${gameId}`;
  useEffect(() => {
    // The copy stays until the game is completed in the CRM (owner, 2026-11-09): «Заполнить протокол вручную» no longer erases it.
    if (payload && (payload.protocol?.status === 'completed' || payload.game?.status === 'completed')) {
      try { localStorage.removeItem(pendingSaveKey); } catch { /* storage may be blocked */ }
      return;
    }
    if (!payload || finishedGameRef.current) return;
    try {
      const raw = localStorage.getItem(pendingSaveKey);
      if (!raw) return;
      finishedGameRef.current = JSON.parse(raw);
      setError('Результат прошлого раза не успел сохраниться. Можно повторить сохранение или заполнить протокол вручную.');
    } catch { /* an unreadable copy is ignored */ }
  }, [payload, pendingSaveKey]);

  // Hands the finished game over to the tournament protocol. The result is kept, so a failed save can be retried
  // or the protocol can be filled by hand — the engine itself cannot finish the game a second time.
  const saveFinishedGame = async (gameData: any) => {
    if (!payload || savingRef.current || !gameData) return;
    savingRef.current = true;
    // Preserve the finished game *before* any network request. A disconnected judge must not
    // lose the game or accidentally assign its result to the old CRM seating.
    finishedGameRef.current = gameData;
    try { localStorage.setItem(pendingSaveKey, JSON.stringify(gameData)); } catch { /* storage may be blocked */ }
    setSaving(true);
    setError(null);
    try {
      const current = await requireFreshTournamentLivePayload(loadLivePayload);
      const now = new Date().toISOString();
      const evidence = gameData.protocol_evidence || evidenceRef.current;
      const events = buildFinalChronology({
        events: evidence.events,
        lastSnapshot: gameData.protocol_snapshot || lastSnapshotRef.current,
        gameData,
        deathProtocols: readStoredDeathProtocols(),
        at: now,
      });
      const next = mapEngineResult(current.protocol, current.player_results, {
        ...gameData,
        votes: evidence.votes,
        shots: evidence.shots,
        events,
      });
      next.player_results = applyStoredDeathProtocolsToResults(next.player_results);
      await sendJson(`/api/tournaments/${encodeURIComponent(tournamentId)}/games/${encodeURIComponent(gameId)}/protocol`, 'PUT', next, 'Не удалось перенести результат в турнирный протокол');
      try { localStorage.removeItem(evidenceKey); } catch {}
      clearStoredDeathProtocols();
      try { localStorage.removeItem(tournamentDeathProtocolKey(gameId)); } catch {}
      finishedGameRef.current = null;
      try { localStorage.removeItem(pendingSaveKey); } catch {}
      setReviewMode(true);
    } catch (saveError: any) {
      setError(saveError?.message || 'Не удалось сохранить результат игры');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const legacyPlayers = useMemo(() => payload ? buildLegacyPlayers(payload.player_results, judgeName) : [], [payload, judgeName]);

  if (reviewMode) {
    // The engine's finished result is kept on this device until the game is completed (T19); say so, so the judge knows it exists.
    let hasEngineCopy = Boolean(finishedGameRef.current);
    if (!hasEngineCopy) { try { hasEngineCopy = Boolean(localStorage.getItem(pendingSaveKey)); } catch { /* storage may be blocked */ } }
    return (
      <GameProtocolModal
        tournamentId={tournamentId}
        gameId={gameId}
        isOpen={true}
        engineCopyNotice={hasEngineCopy ? 'Результат игры из движка не перенесён в протокол. Его копия сохранена на этом устройстве: откройте игру в движке снова и нажмите «Повторить сохранение», или заполните протокол вручную.' : null}
        onClose={onClose}
        onProtocolUpdated={() => {
          onCompleted();
          onClose();
        }}
      />
    );
  }

  return (
    <div className={`fixed inset-0 z-[96] overflow-hidden bg-slate-950 live-game-viewport-frame live-game-viewport-frame--tournament ${rolesHidden ? 'tournament-live-roles-hidden' : ''}`}>
      <style>{`
        @media (max-width: 767px) {
          .tournament-live-shell { height: calc(100dvh - 38px); overflow-y: auto; overscroll-behavior: contain; }
          .tournament-live-shell > div { max-width: none !important; padding: 3px !important; }
        }
        @media (min-width: 768px) {
          .tournament-live-shell .live-judge-hud__body:has(> .live-judge-hud__stack--voting-scroll > .live-judge-vote-summary) {
            align-items: stretch !important;
            overflow: hidden !important;
            padding: 3px 5px !important;
          }
          .tournament-live-shell .live-judge-hud__stack--voting-scroll:has(> .live-judge-vote-summary) {
            height: 100% !important;
            max-height: 100% !important;
            gap: 3px !important;
            justify-content: flex-start !important;
          }
          .tournament-live-shell .live-judge-hud__stack--voting-scroll:has(> .live-judge-vote-summary) > .live-judge-voting-order {
            padding: 3px 4px !important;
            gap: 4px !important;
            border-radius: 8px !important;
          }
          .tournament-live-shell .live-judge-hud__stack--voting-scroll:has(> .live-judge-vote-summary) .live-judge-voting-order__seat {
            min-width: 26px !important;
            height: 21px !important;
            font-size: 8px !important;
          }
          .tournament-live-shell .live-judge-hud__stack--voting-scroll:has(> .live-judge-vote-summary) > .live-judge-hud__title {
            font-size: 11px !important;
            line-height: 1 !important;
          }
          .tournament-live-shell .live-judge-hud__stack--voting-scroll:has(> .live-judge-vote-summary) .live-judge-stat {
            padding: 3px 5px !important;
          }
          .tournament-live-shell .live-judge-hud__stack--voting-scroll:has(> .live-judge-vote-summary) .live-judge-voter-state,
          .tournament-live-shell .live-judge-hud__stack--voting-scroll:has(> .live-judge-vote-summary) > .live-judge-hud__hint {
            max-height: 12px !important;
            overflow: hidden !important;
            white-space: nowrap !important;
            text-overflow: ellipsis !important;
            font-size: 7px !important;
            line-height: 1 !important;
          }
          .tournament-live-shell .live-judge-hud__stack--voting-scroll:has(> .live-judge-vote-summary) > .live-judge-vote-actions {
            display: flex !important;
            visibility: visible !important;
            opacity: 1 !important;
            flex: 0 0 auto !important;
            margin-top: auto !important;
            padding-top: 2px !important;
          }
          .tournament-live-shell .live-judge-hud__stack--voting-scroll:has(> .live-judge-vote-summary) > .live-judge-vote-actions .live-judge-action {
            min-height: 30px !important;
            flex-shrink: 0 !important;
            font-size: 9px !important;
          }
        }
        .tournament-live-roles-hidden .tournament-live-shell [title="Красный"],
        .tournament-live-roles-hidden .tournament-live-shell [title="Дон"],
        .tournament-live-roles-hidden .tournament-live-shell [title="Мафия"],
        .tournament-live-roles-hidden .tournament-live-shell [title="Шериф"] { opacity: 0 !important; }
      `}</style>
      <div className="flex h-[38px] items-center justify-between gap-2 border-b border-slate-800 bg-slate-950/95 px-2">
        <div className="flex min-w-0 items-center gap-2">
          <LiveGameCheckpointStatus status={checkpointSync} />
          <div className="truncate text-xs font-black text-white">Турнир · живое ведение</div>
        </div>
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={() => setBroadcastOpen(true)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-400" title="OBS-трансляция и размер графики" data-testid="tournament-obs-button"><MonitorUp className="h-4 w-4" /></button>
          <button type="button" onClick={() => setRolesHidden((value) => !value)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-400" title={rolesHidden ? 'Показать роли' : 'Скрыть роли'}>{rolesHidden ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}</button>
          <button type="button" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-400" title="Закрыть"><X className="h-4 w-4" /></button>
        </div>
      </div>

      {broadcastOpen ? <TournamentBroadcastPanel tournamentId={tournamentId} gameId={gameId} obsRemote={obsRemote} onClose={() => setBroadcastOpen(false)} /> : null}

      {loading ? <div className="flex h-[70vh] items-center justify-center text-sm text-slate-400">Загрузка игры…</div> : null}
      {error ? (
        <div className="m-4 rounded-2xl bg-rose-500/10 p-4 text-sm text-rose-200" data-testid="tournament-live-error">
          <div>{error}</div>
          {finishedGameRef.current ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => void saveFinishedGame(finishedGameRef.current)} className="min-h-10 rounded-xl bg-white px-4 text-xs font-black text-black">Повторить сохранение</button>
              <button type="button" onClick={() => { setError(null); setReviewMode(true); }} className="min-h-10 rounded-xl border border-white/20 px-4 text-xs font-bold text-white">Заполнить протокол вручную</button>
            </div>
          ) : null}
        </div>
      ) : null}
      {movedSeats.length ? (
        <div className="mx-4 mt-2 rounded-2xl border border-amber-400/40 bg-amber-500/10 p-3 text-xs leading-5 text-amber-100" data-testid="tournament-live-seats-moved">
          В CRM изменена рассадка: {movedSeats.map((seat) => `№${seat}`).join(', ')}. Итог игры запишется на игроков, которые сидят на этих местах сейчас; имена в окне обновятся после переоткрытия.
        </div>
      ) : null}
      {changedRoleSeats.length ? (
        <div className="mx-4 mt-2 rounded-2xl border border-amber-400/40 bg-amber-500/10 p-3 text-xs leading-5 text-amber-100" data-testid="tournament-live-roles-changed">
          В CRM изменены роли: {changedRoleSeats.map((seat) => `№${seat}`).join(', ')}. {roleAssignments ? 'Движок применяет исправления и записывает их в журнал. Прошлые ночные действия проверьте перед подтверждением протокола.' : 'Назначение ролей не заполнено полностью; движок сохраняет последнее полное назначение до завершения правки.'}
        </div>
      ) : null}
      {payload && !loading && !reviewMode && livePhase==='setup' && payload.protocol.status!=='completed' && (latestRoleResults||payload.player_results).length===10 && !roleAssignments ? <div className="mx-4 my-2">
        <button type="button" data-testid="tournament-start-virtual-deal" onClick={()=>{setDealOpen(true);setVirtualSeats((latestRoleResults||payload.player_results).slice().sort((a,b)=>a.seat_number-b.seat_number));}} className="min-h-12 w-full rounded-xl border border-white/20 px-3 py-2 text-sm font-semibold text-white">Раздать виртуальные карты</button>
      </div>:null}
      {virtualSeats ? <DealSeatPlayersContext.Provider value={(seat:number)=>virtualSeats.find(p=>p.seat_number===seat)?.player_id||null}><VirtualRoleDeal dealApi={dealApi} allowRolePurchase={false} seats={virtualSeats.map(p=>({seat_number:p.seat_number,nickname:p.display_name}))} finishLabel="Сохранить роли и вернуться к игре" onCancel={()=>{setDealOpen(false);setVirtualSeats(null);}} onComplete={async assignments=>{
        const fresh=await loadLivePayload();
        const identity=(rows:PlayerResultData[])=>JSON.stringify(rows.slice().sort((a,b)=>a.seat_number-b.seat_number).map(p=>[p.seat_number,p.participant_id,p.player_id]));
        if(identity(fresh.player_results)!==identity(virtualSeats))throw new Error('Состав игры изменился. Закройте раздачу и проверьте игроков.');
        await sendJson(`/api/tournaments/${encodeURIComponent(tournamentId)}/games/${encodeURIComponent(gameId)}/roles`,'PATCH',{roles:Object.entries(assignments).map(([seat,role])=>({seat_number:Number(seat),role}))},'Не удалось сохранить роли');
        const saved=await loadLivePayload();setPayload(saved);setLatestRoleResults(saved.player_results);setDealOpen(false);setVirtualSeats(null);
      }}/></DealSeatPlayersContext.Provider>:null}
      {saving ? <div className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-950/90 text-sm font-black text-white">Переносим результат в протокол…</div> : null}

      {payload && !loading ? (
        <div className="tournament-live-shell evening-live-engine-shell evening-live-seatgrid">
          <NumbersAutoOpenContext.Provider value={true}>
          <SeatIdentityContext.Provider value={seatIdentity}>
          <LiveGameEngine
            players={legacyPlayers}
            initialJudgeId={10001}
            roleAssignments={roleAssignments}
            autoStartWithAssignedRoles={payload.protocol.status !== 'completed'}
            rosterIdentity={rosterIdentity}
            readProtocolEvidence={() => {
              try {
                const raw = localStorage.getItem(LEGACY_LIVE_SESSION_KEY);
                return raw ? updateLiveProtocolEvidence(evidenceRef.current, JSON.parse(raw), lastSnapshotRef.current) : evidenceRef.current;
              } catch { return evidenceRef.current; }
            }}
            sessionKey={`tournament:${gameId}`}
            onCancel={onClose}
            onPhaseChange={setLivePhase}
            rolesHidden={rolesHidden}
            onRolesHiddenChange={setRolesHidden}
            onGameFinished={(gameData) => { void saveFinishedGame(gameData); }}
          />
          </SeatIdentityContext.Provider>
          </NumbersAutoOpenContext.Provider>
        </div>
      ) : null}
    </div>
  );
}

/** «Продолжить игру»: the one gate of every live-game window (`LiveGameContinueGate`). */
export default function TournamentLiveGameModal(props: React.ComponentProps<typeof TournamentLiveGameModalBody>) {
  return <LiveGameContinueGate gameKey={gameKey('tournament', props.gameId)} enabled><TournamentLiveGameModalBody {...props} /></LiveGameContinueGate>;
}
