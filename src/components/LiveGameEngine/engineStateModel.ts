import { GAME_ROLES, normalizeGameRole, normalizeWinnerTeam } from '../../shared/gameRoles.ts';
import type { ZeroRoundRule } from '../../shared/zeroRoundRule.ts';
import type { VotingRound } from '../../shared/tournamentVoting.js';
import {
  createInitialGameDiscipline,
  type GameDiscipline,
  type PendingActionType,
} from '../../lib/gameDiscipline.js';
import {
  createEmptyLiveProtocolMarkers,
  type BestMoveSource,
  type LiveProtocolMarkers,
} from '../../lib/gameProtocolCore.js';
import { normalizeReveals, type LiveReveal } from '../../lib/liveReveals.ts';
import type { StoredDeathProtocols } from '../../lib/liveDeathProtocol';
import { getTableDecisionSelectionSnapshot } from './tableDecisionSelectionStore.js';
import type { ActivePlayerState, NightSubPhase, Phase } from './types.js';

export type VotingStage = 'setup' | 'collecting' | 'round_result' | 'revote_speeches' | 'table_decision' | 'resolved';
export type PostNightStage = 'none' | 'farewell' | 'death_protocol';
export type ZeroNightMusicState = 'pending' | 'playing' | 'stopped';

export type PendingDisciplineConfirmation = {
  slot: number;
  action: PendingActionType;
};

export type LiveSnapshot = {
  activePlayers: ActivePlayerState[];
  nominations: number[];
  nominationsMap: Record<number, number>;
  phase: Phase;
  roundNumber: number;
  dayStarterSlot?: number;
  nightSubPhase: NightSubPhase;
  postNightStage: PostNightStage;
  protocolMarkers: LiveProtocolMarkers;
  /** «Вскрытие»: who openly claimed to be the Sheriff and the checks they announced. Optional for legacy snapshots. */
  reveals?: LiveReveal[];
  activeBestMoveSource: BestMoveSource | null;
  activeBestMoveSlot: number | null;
  pendingBestMoveSeats: number[];
  bestMoveDeadlineMs: number | null;
  votingRounds: VotingRound[];
  activeVotingRoundIndex: number;
  votesByPlayer: Record<number, number>;
  votes: Record<number, number>;
  votingStage: VotingStage;
  revoteSpeakerIndex: number;
  /** Seat whose speech was extended by +30 s for two fouls; part of the snapshot so Undo takes the extension back too. */
  speechExtendedSlot?: number | null;
  tableLeaveVotesInput: number | null;
  /** Exact raised-hand selection for the raise/leave table decision. Optional for legacy recovery snapshots. */
  tableDecisionSelectionKey?: string | null;
  tableDecisionSelectedVoterSlots?: number[];
  currentVotingNomineeIndex: number;
  activeSpeakerSlot: number | null;
  customTimerLabel: string | null;
  timeLeft: number;
  timerMax: number;
  isTimerRunning: boolean;
  zeroNightSubPhase: 'agreement' | 'sheriff' | 'seating' | null;
  zeroNightMusicState: ZeroNightMusicState;
  /** Regular-night music is a separate judge step too, and Undo must restore it. */
  nightMusicState?: ZeroNightMusicState;
  /** The confirmed marks belong to the snapshot, not to an eliminated seat forever. */
  deathProtocols?: StoredDeathProtocols;
  shotPlayerSlot: number | null;
  /** The judge's reading of a night nobody was shot in (owner, 2026-11-02): why the mafia missed and who is to blame. */
  nightMiss?: { reason: 'error' | 'intentional'; seats: number[] } | null;
  donCheckSlot: number | null;
  donCheckResult: boolean | null;
  sheriffCheckSlot: number | null;
  sheriffCheckResult: string | null;
  nightLogs: { round: number; log: string }[];
  votingFarewellQueue: number[];
  votingFarewellIndex: number;
  /** Optional for snapshots saved before the rule existed (they ran the tournament rule). */
  zeroRoundRule?: ZeroRoundRule;
  breakSpeechSlot?: number | null;
  /** Who voted for whom in the round a revote follows («Поделилось также», owner 2026-10-27); absent in older sessions. */
  previousRoundVotes?: { roundIndex: number; votes: Record<number, number> } | null;
  discipline: GameDiscipline;
};

/** Convert only vocabulary: all game facts and identities remain untouched. Invalid roles never become guessed citizens. */
export const canonicalizeLivePlayers = (players: readonly (Omit<ActivePlayerState, 'role' | 'team'> & { role: unknown; team?: unknown })[]): ActivePlayerState[] => players.map(player => {
  const role = normalizeGameRole(player.role);
  if (!role) throw new Error(`Неизвестная роль на месте #${player.slot_num}`);
  const team = GAME_ROLES[role].team;
  const storedTeam = normalizeWinnerTeam(player.team);
  if (player.team != null && (!storedTeam || storedTeam !== team)) throw new Error(`Роль и команда не совпадают на месте #${player.slot_num}`);
  return { ...player, role, team };
});

const jsonClone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export const createEmptyActivePlayer = (slot: number): ActivePlayerState => ({
  slot_num: slot,
  user_id: 0,
  nickname: '',
  role: 'citizen',
  team: 'red',
  fouls: 0,
  minor_tech_fouls: 0,
  major_tech_fouls: 0,
  removal_reason: null,
  alive: true,
  nominated_this_round: false,
  has_spoken_this_round: false,
  mute_this_round: false,
  is_pu: false,
  best_move_guesses: [],
  kick: false,
  ppk: false,
  bonus_points: 0,
  lh_points: 0,
  will_protocol_points: 0,
  will_opinion_points: 0,
  dc_points: 0,
  eliminated_phase: '',
  has_foul_penalty: false,
  exit_reason: 'alive',
});

// 10 seats, or 8–9 at a novice table; anything else falls back to the classic 10.
const snapshotTableSize = (snapshot: LiveSnapshot) => {
  const size = snapshot.activePlayers?.length || 0;
  return size >= 8 && size <= 10 ? size : 10;
};

export const createInitialLiveDiscipline = (tableSize = 10): GameDiscipline => createInitialGameDiscipline(
  Array.from({ length: tableSize }, (_, index) => ({ id: String(index + 1), team: 'red' as const })),
);

const getSnapshotTableDecisionSelection = (snapshot: LiveSnapshot) => {
  if (
    snapshot.tableDecisionSelectionKey !== undefined
    || snapshot.tableDecisionSelectedVoterSlots !== undefined
  ) {
    return {
      key: snapshot.tableDecisionSelectionKey ?? null,
      selectedVoterSlots: [...(snapshot.tableDecisionSelectedVoterSlots || [])],
    };
  }

  const currentRound = snapshot.votingRounds?.[snapshot.activeVotingRoundIndex];
  const expectedKey = snapshot.phase === 'day_voting'
    && snapshot.votingStage === 'round_result'
    && currentRound
    ? `${snapshot.activeVotingRoundIndex}:${currentRound.round_number}:${currentRound.nominated_seats.join('-')}`
    : null;
  const liveSelection = getTableDecisionSelectionSnapshot(expectedKey);
  if (!expectedKey || liveSelection.key !== expectedKey) {
    return { key: null, selectedVoterSlots: [] as number[] };
  }
  return liveSelection;
};

export const cloneLiveSnapshot = (snapshot: LiveSnapshot): LiveSnapshot => {
  const tableDecisionSelection = getSnapshotTableDecisionSelection(snapshot);
  const cloned: LiveSnapshot = {
    ...snapshot,
    activePlayers: canonicalizeLivePlayers(jsonClone(snapshot.activePlayers)),
    nominations: [...snapshot.nominations],
    nominationsMap: { ...snapshot.nominationsMap },
    protocolMarkers: jsonClone(snapshot.protocolMarkers),
    pendingBestMoveSeats: [...snapshot.pendingBestMoveSeats],
    votingRounds: jsonClone(snapshot.votingRounds),
    votesByPlayer: { ...snapshot.votesByPlayer },
    votes: { ...snapshot.votes },
    nightLogs: jsonClone(snapshot.nightLogs),
    votingFarewellQueue: [...snapshot.votingFarewellQueue],
    discipline: jsonClone(snapshot.discipline),
  };
  if (snapshot.deathProtocols !== undefined) cloned.deathProtocols = jsonClone(snapshot.deathProtocols);
  if (snapshot.previousRoundVotes !== undefined) cloned.previousRoundVotes = snapshot.previousRoundVotes ? jsonClone(snapshot.previousRoundVotes) : null;

  if (snapshot.reveals !== undefined) cloned.reveals = jsonClone(snapshot.reveals);

  const shouldPersistTableDecisionSelection = snapshot.tableDecisionSelectionKey !== undefined
    || snapshot.tableDecisionSelectedVoterSlots !== undefined
    || tableDecisionSelection.key !== null
    || tableDecisionSelection.selectedVoterSlots.length > 0;
  if (shouldPersistTableDecisionSelection) {
    cloned.tableDecisionSelectionKey = tableDecisionSelection.key;
    cloned.tableDecisionSelectedVoterSlots = [...tableDecisionSelection.selectedVoterSlots];
  }

  return cloned;
};

const isRecoveredFirstKilledBestMove = (snapshot: LiveSnapshot): boolean => (
  snapshot.phase === 'night' && snapshot.nightSubPhase === 'best_move'
);

export const normalizeLiveSnapshotForRestore = (snapshot: LiveSnapshot): LiveSnapshot => {
  const protocolMarkers = snapshot.protocolMarkers || createEmptyLiveProtocolMarkers();
  const recoveringFirstKilledBestMove = isRecoveredFirstKilledBestMove(snapshot);
  const votingFinalActionActive = snapshot.phase === 'day_voting';
  const nightFinalActionActive = snapshot.phase === 'night';
  const recoveredFirstKilledBestMoveSource: BestMoveSource | null = recoveringFirstKilledBestMove ? 'first_killed' : null;
  const recoveredBestMoveSource: BestMoveSource | null = votingFinalActionActive && snapshot.activeBestMoveSource === 'zero_round_voted'
    ? 'zero_round_voted'
    : recoveredFirstKilledBestMoveSource;
  const recoveredBestMoveSlot = recoveredBestMoveSource === null
    ? (snapshot.activeBestMoveSlot === 0 ? 0 : null)
    : snapshot.activeBestMoveSlot
      ?? (recoveringFirstKilledBestMove ? protocolMarkers.firstKilledSlot : protocolMarkers.zeroRoundVotedSlot)
      ?? (recoveringFirstKilledBestMove ? snapshot.shotPlayerSlot : null)
      ?? null;

  return {
    ...snapshot,
    activePlayers: canonicalizeLivePlayers(snapshot.activePlayers),
    dayStarterSlot: snapshot.dayStarterSlot ?? (((snapshot.roundNumber - 1) % snapshotTableSize(snapshot)) + 1),
    nominationsMap: snapshot.nominationsMap || {},
    postNightStage: nightFinalActionActive ? (snapshot.postNightStage || 'none') : 'none',
    protocolMarkers,
    reveals: normalizeReveals(snapshot.reveals, snapshotTableSize(snapshot)),
    activeBestMoveSource: recoveredBestMoveSource,
    activeBestMoveSlot: recoveredBestMoveSlot,
    pendingBestMoveSeats: recoveredBestMoveSource === null ? [] : (snapshot.pendingBestMoveSeats || []),
    bestMoveDeadlineMs: recoveredBestMoveSource === null ? null : (snapshot.bestMoveDeadlineMs ?? null),
    votingRounds: snapshot.votingRounds || [],
    activeVotingRoundIndex: snapshot.activeVotingRoundIndex || 0,
    votesByPlayer: snapshot.votesByPlayer || {},
    votes: snapshot.votes || {},
    votingStage: snapshot.votingStage || 'setup',
    revoteSpeakerIndex: snapshot.revoteSpeakerIndex || 0,
    speechExtendedSlot: snapshot.speechExtendedSlot ?? null,
    tableLeaveVotesInput: snapshot.tableLeaveVotesInput ?? null,
    tableDecisionSelectionKey: snapshot.tableDecisionSelectionKey ?? null,
    tableDecisionSelectedVoterSlots: snapshot.tableDecisionSelectedVoterSlots || [],
    currentVotingNomineeIndex: snapshot.currentVotingNomineeIndex || 0,
    activeSpeakerSlot: snapshot.activeSpeakerSlot ?? null,
    customTimerLabel: snapshot.customTimerLabel ?? null,
    timeLeft: snapshot.timeLeft ?? 60,
    timerMax: snapshot.timerMax ?? 60,
    isTimerRunning: Boolean(snapshot.isTimerRunning),
    zeroNightSubPhase: snapshot.zeroNightSubPhase ?? null,
    zeroNightMusicState: snapshot.zeroNightMusicState ?? 'pending',
    shotPlayerSlot: snapshot.shotPlayerSlot ?? null,
    nightMiss: snapshot.nightMiss ?? null,
    donCheckSlot: snapshot.donCheckSlot ?? null,
    donCheckResult: snapshot.donCheckResult ?? null,
    sheriffCheckSlot: snapshot.sheriffCheckSlot ?? null,
    sheriffCheckResult: snapshot.sheriffCheckResult ?? null,
    nightLogs: snapshot.nightLogs || [],
    votingFarewellQueue: votingFinalActionActive ? (snapshot.votingFarewellQueue || []) : [],
    votingFarewellIndex: votingFinalActionActive ? (snapshot.votingFarewellIndex || 0) : 0,
    breakSpeechSlot: votingFinalActionActive ? (snapshot.breakSpeechSlot ?? null) : null,
    discipline: snapshot.discipline || createInitialLiveDiscipline(snapshotTableSize(snapshot)),
  };
};

/** How a player voted out by day leaves the table: in the zero round (day 0) or on a later day (audit L1, 2026-10-26). */
export const votedOutExitReason = (dayNumber: number | undefined): 'voted_zero_round' | 'voted_day' => (dayNumber === 0 ? 'voted_zero_round' : 'voted_day');
