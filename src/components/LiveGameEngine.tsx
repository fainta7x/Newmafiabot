import { useTableDisplay } from './game/TableDisplayContext.tsx';
import { NIGHT_PHASE_SECONDS } from '../shared/gameTimings.ts';
import { appendLiveGameEvents } from '../lib/liveGameEventLog.ts';
import { EveningDeathProtocolOverlay } from './crm/EveningDeathProtocolOverlay';
import { emptyDeathProtocolSelection, normalizeDeathProtocolSelection, readStoredDeathProtocols, restoreStoredDeathProtocols, storeDeathProtocol, type DeathProtocolSelection } from '../lib/liveDeathProtocol';
import { circleNameByTableSize } from '../lib/circleNames.ts';
import { initialLiveRosterEvents, liveRosterCorrectionEvents, restoreJournalRosterIdentity, type LiveRosterIdentity } from '../lib/liveRosterCorrections.ts';
import { applyLiveRoleCorrectionEvents, liveRoleCorrectionEvents, projectLiveRoleSnapshot, type LiveRoleAssignments } from '../lib/liveRoleCorrections.ts';
import { advanceLiveEngineJournal, restoreLiveEngineJournal, type LiveEngineJournal } from '../lib/liveEngineJournal.ts';
import { GAME_ROLES, ENGINE_TEAM_NAMES } from '../shared/gameRoles.ts';
import { consumeAutoRestore } from "../lib/liveGameResume.ts";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { GameSlot } from "../types.js";
import {
  VotingRound,
  calculateVoteRemainder,
  createNextRevoteRound,
  determineVotingResult,
} from "../shared/tournamentVoting.js";
import {
  canRegisterFirstKilled,
  quickSplitAssignments,
  findDecidedVoteLeader,
  getExplicitVoteCounts,
  getSingularZeroRoundElimination,
  liveRoundToTournamentDay,
} from "../lib/liveVoting.js";
import {
  GameDiscipline,
  PendingActionType,
  addMajorTechFoul,
  addMinorTechFoul,
  removeTechFoul,
  addRegularFoul,
  confirmAction,
  consumeNextSpeech,
  createInitialGameDiscipline,
  requestDirectRemoval,
  requestPpk,
  resetNextVotingCancelled,
  restoreRemovedPlayer,
} from "../lib/gameDiscipline.js";
import { getLiveGameTableSize } from "./LiveGameEngine/setupMode.js";
import SetupPhase from "./LiveGameEngine/SetupPhase.js";
import EventsPanel from "./LiveGameEngine/EventsPanel.js";
import SeatCard from "./LiveGameEngine/SeatCard.js";
import CenterPanel from "./LiveGameEngine/CenterPanel.js";
import RevealPanel from "./LiveGameEngine/RevealPanel.tsx";
import { addReveal, removeAnnouncedCheck, removeReveal, setAnnouncedCheck, type LiveReveal, type RevealColor } from "../lib/liveReveals.ts";
import LiveGameHotkeyLayer from "./LiveGameEngine/LiveGameHotkeyLayer.tsx";
import { useLiveGameHotkeys } from "./LiveGameEngine/useLiveGameHotkeys.ts";
import { requestJudgeGameMusicStop } from "./JudgeGameMusicController.js";
import { NightPrompt } from "./LiveGameEngine/NightPrompt.tsx";
import { NightStageStrip } from "./LiveGameEngine/NightStageStrip.tsx";
import { dayStageView, type StageView } from "./LiveGameEngine/dayStageModel.ts";
import { blacksAtTable, donAtTable, donFoundSheriffEarlier, nightStageView, sheriffAtTable } from "./LiveGameEngine/nightStageModel.ts";
import {
  BestMoveProtocolOverlay,
  DisciplineConfirmationOverlay,
  WinnerConfirmationOverlay,
  LiveGameToast,
  PlayerActionOverlay,
  RestorableSessionBanner,
} from "./LiveGameEngine/LiveGameOverlays.js";
import { ActivePlayerState, LiveGameEngineProps, NightSubPhase, Phase } from "./LiveGameEngine/types.js";
import {
  LiveSnapshot,
  PendingDisciplineConfirmation,
  PostNightStage,
  VotingStage,
  ZeroNightMusicState,
  cloneLiveSnapshot,
  createEmptyActivePlayer,
  createInitialLiveDiscipline,
  normalizeLiveSnapshotForRestore,
  votedOutExitReason,
} from "./LiveGameEngine/engineStateModel.js";
import {
  type PersistedLiveSession,
  readRestorableLiveSession,
  removeLiveSession,
  writeLiveSession,
} from "./LiveGameEngine/liveSessionStorage.js";
import { useLiveGameClock } from "./LiveGameEngine/useLiveGameClock.js";
import { EndGameRevealsOverlay } from "./LiveGameEngine/EndGameRevealsOverlay.tsx";
import {
  getTableDecisionSelectionSnapshot,
  restoreTableDecisionSelection,
  toggleTableDecisionVoter,
  useTableDecisionSelection,
} from "./LiveGameEngine/tableDecisionSelectionStore.js";
import {
  autoFillSetupPlayers,
  getSetupStartValidationError,
  selectSetupPlayer,
  selectSetupRole,
  shuffleSetupRoles,
} from "./LiveGameEngine/setupState.js";
import {
  getNextDaySpeaker,
  getNextDayStarterSlot,
  markDaySpeakerSpoken,
} from "./LiveGameEngine/daySpeechModel.js";
import {
  canNightTargetGiveFirstKilledBestMove,
  findNightTarget,
  getDonCheckResult,
  getSheriffCheckResult,
  toggleNightShotTarget,
} from "./LiveGameEngine/nightTargetModel.js";
import {
  getSpeechExtensionAvailability,
  exchangeTwoFoulsForSpeech,
} from "./LiveGameEngine/speechExtensionModel.js";
import {
  BestMoveSource,
  LiveProtocolMarkers,
  clearBestMove,
  createEmptyLiveProtocolMarkers,
  savedBestMoveSeats,
  registerFirstKilled,
  registerZeroRoundVoted,
  setZeroRoundBreaker,
  setSplitBreakTag,
  toggleEloTag,
  setBestMove,
} from "../lib/gameProtocolCore.js";
import { buildVotingFarewellQueue, determineLiveWinner } from "../lib/liveGameFlow.js";
import { teamOfPlayer } from '../shared/gameRoles.ts';
import { CLUB_ZERO_ROUND_BREAK_SPEECH_SECONDS, isZeroRoundRule, type ZeroRoundRule } from '../shared/zeroRoundRule.ts';

export default function LiveGameEngine({ players, initialJudgeId, onGameFinished, onCancel, onPhaseChange, rolesHidden, sessionKey, trainingRoles, roleAssignments, autoStartWithAssignedRoles = false, rosterIdentity, readProtocolEvidence, zeroRoundRule: initialZeroRoundRule = 'tournament' }: LiveGameEngineProps) {
  const tableDisplay = useTableDisplay();
  const tableTransition=useRef(false);
  // The «поднять / оставить» selection: seat taps and seat digits mark voters while it is active.
  const tableDecisionSelectionLive = useTableDecisionSelection();
  const [judgeId, setJudgeId] = useState(initialJudgeId);
  const [phase, setPhase] = useState<Phase>("setup");
  const [roundNumber, setRoundNumber] = useState(1);
  const [dayStarterSlot, setDayStarterSlot] = useState(1);
  const [nightSubPhase, setNightSubPhase] = useState<NightSubPhase>("intro");
  const [postNightStage, setPostNightStage] = useState<PostNightStage>('none');
  // 10 seats, or 8–9 when a novice club game was created for a smaller table.
  const tableSize = getLiveGameTableSize(players);
  const [activePlayers, setActivePlayers] = useState<ActivePlayerState[]>(
    () => Array.from({ length: tableSize }, (_, index) => createEmptyActivePlayer(index + 1))
  );
  const [discipline, setDiscipline] = useState<GameDiscipline>(() => createInitialLiveDiscipline(tableSize));
  const [actionPlayerSlot, setActionPlayerSlot] = useState<number | null>(null);
  const [pendingDisciplineConfirmation, setPendingDisciplineConfirmation] = useState<PendingDisciplineConfirmation | null>(null);
  const [pendingWinner, setPendingWinner] = useState<'Красные' | 'Чёрные' | null>(null);
  // Owner, 2026-11-15: before the game closes, the judge is asked about blacks who claimed to be the Sheriff.
  const [endRevealsWinner, setEndRevealsWinner] = useState<'Красные' | 'Чёрные' | null>(null);
  // «Завещание» of a player voted out: the same red / black / sheriff marks as the death protocol, asked after his farewell minute
  // (owner, 2026-11-01). Club evening games only; the guided training has its own scripted flow.
  const [votingWill, setVotingWill] = useState<{ slot: number; value: DeathProtocolSelection } | null>(null);
  const votingWillEnabled = !trainingRoles && Boolean(sessionKey?.startsWith('club:'));

  const [protocolMarkers, setProtocolMarkers] = useState<LiveProtocolMarkers>(createEmptyLiveProtocolMarkers());
  // «Вскрытие»: who claimed to be the Sheriff and which checks they announced (the judge's hand record).
  const [reveals, setReveals] = useState<LiveReveal[]>([]);
  const [revealPanelOpen, setRevealPanelOpen] = useState(false);
  const [activeBestMoveSource, setActiveBestMoveSource] = useState<BestMoveSource | null>(null);
  const [activeBestMoveSlot, setActiveBestMoveSlot] = useState<number | null>(null);
  const [pendingBestMoveSeats, setPendingBestMoveSeats] = useState<number[]>([]);
  const [bestMoveDeadlineMs, setBestMoveDeadlineMs] = useState<number | null>(null);

  const [toast, setToast] = useState<{ message: string; type: "error" | "warning" | "success" | "info" } | null>(null);
  const {
    timeLeft,
    setTimeLeft,
    timerMax,
    setTimerMax,
    isTimerRunning,
    setIsTimerRunning,
    isMuted,
    setIsMuted,
    playBeep,
  } = useLiveGameClock();
  const [activeSpeakerSlot, setActiveSpeakerSlot] = useState<number | null>(null);
  // The speaker who already bought +30 s for two fouls (needed so a revote speech may exceed its fixed 30 s).
  const [speechExtendedSlot, setSpeechExtendedSlot] = useState<number | null>(null);
  useEffect(() => {
    setSpeechExtendedSlot((current) => (current === activeSpeakerSlot ? current : null));
  }, [activeSpeakerSlot]);
  const [customTimerLabel, setCustomTimerLabel] = useState<string | null>(null);
  const [zeroNightSubPhase, setZeroNightSubPhase] = useState<"agreement" | "sheriff" | "seating" | null>(null);
  const [zeroNightMusicState, setZeroNightMusicState] = useState<ZeroNightMusicState>('pending');
  const [nightMusicState, setNightMusicState] = useState<ZeroNightMusicState>('pending');
  const [undoRevision, setUndoRevision] = useState(0);
  const gameFinishedRef = useRef(false);
  const journalRef = useRef<LiveEngineJournal | null>(null);
  const nativeJournalEnabledRef = useRef(false);
  const roleAuthorityRef = useRef<LiveRoleAssignments | null>(null);
  const rosterBaselineRef = useRef<LiveRosterIdentity | null>(null);
  const [rosterJournalRevision, setRosterJournalRevision] = useState(0);
  if (roleAssignments) roleAuthorityRef.current = roleAssignments;

  const [nominations, setNominations] = useState<number[]>([]);
  const [nominationsMap, setNominationsMap] = useState<Record<number, number>>({});
  const [votes, setVotes] = useState<Record<number, number>>({});
  const [votesByPlayer, setVotesByPlayer] = useState<Record<number, number>>({});
  const [previousRoundVotes, setPreviousRoundVotes] = useState<LiveSnapshot['previousRoundVotes']>(null);
  const [currentVotingNomineeIndex, setCurrentVotingNomineeIndex] = useState(0);
  const [votingRounds, setVotingRounds] = useState<VotingRound[]>([]);
  const [activeVotingRoundIndex, setActiveVotingRoundIndex] = useState(0);
  const [votingStage, setVotingStage] = useState<VotingStage>('setup');
  const [revoteSpeakerIndex, setRevoteSpeakerIndex] = useState(0);
  const [tableLeaveVotesInput, setTableLeaveVotesInput] = useState<number | null>(null);
  const [votingFarewellQueue, setVotingFarewellQueue] = useState<number[]>([]);
  const [zeroRoundRule, setZeroRoundRule] = useState<ZeroRoundRule>(initialZeroRoundRule);
  /** Club rule: the seat the zero-round split was broken into, speaking its extra 30 seconds before the night. */
  const [breakSpeechSlot, setBreakSpeechSlot] = useState<number | null>(null);
  const [votingFarewellIndex, setVotingFarewellIndex] = useState(0);

  const [shotPlayerSlot, setShotPlayerSlot] = useState<number | null>(null);
  const [nightMiss, setNightMiss] = useState<{ reason: 'error' | 'intentional'; seats: number[] } | null>(null);
  const [nightPrompt, setNightPrompt] = useState<'miss' | 'don' | 'sheriff' | null>(null);
  const [donCheckSlot, setDonCheckSlot] = useState<number | null>(null);
  const [donCheckResult, setDonCheckResult] = useState<boolean | null>(null);
  const [sheriffCheckSlot, setSheriffCheckSlot] = useState<number | null>(null);
  const [sheriffCheckResult, setSheriffCheckResult] = useState<string | null>(null);
  const [nightLogs, setNightLogs] = useState<{ round: number; log: string }[]>([]);
  const [protocolNotes, setProtocolNotes] = useState("");

  const [historyStack, setHistoryStack] = useState<LiveSnapshot[]>([]);
  const [restorableSession, setRestorableSession] = useState<PersistedLiveSession | null>(null);
  // After a page reload the resumed game window picks its saved game up by itself (liveGameResume).
  const autoRestoreRef = useRef(false);
  useEffect(() => { if (consumeAutoRestore()) autoRestoreRef.current = true; }, []);
  // The roles switch lives in the game window header (the owner of `rolesHidden`); without one the roles stay hidden.
  const rolesAreVisible = rolesHidden === undefined ? false : !rolesHidden;

  useEffect(() => { onPhaseChange?.(phase); }, [phase, onPhaseChange]);

  // In a real mobile judge modal the scroll position of a previous phase
  // (or a taller Telegram host) must not carry over to a newly displayed table.
  // Leave the journal scroll alone while a phase is in progress. Training and
  // desktop use their own layout and are deliberately untouched.
  const liveWorkSurfaceRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = liveWorkSurfaceRef.current;
    const shell = root?.closest<HTMLElement>('.evening-live-engine-shell');
    if (!root || !shell || !shell.closest('.live-game-viewport-frame:not(.evening-live-training-modal)')) return;
    if (!window.matchMedia('(max-width: 767px)').matches) return;
    shell.scrollTop = 0;
    const body = root.querySelector<HTMLElement>('.live-judge-hud__body');
    if (body) body.scrollTop = 0;
    if (typeof ResizeObserver === 'undefined') return;
    let lastHeight = shell.clientHeight;
    const observer = new ResizeObserver(() => {
      const nextHeight = shell.clientHeight;
      if (nextHeight === lastHeight) return;
      lastHeight = nextHeight;
      const table = root.querySelector<HTMLElement>('.live-seat-card')?.parentElement;
      // A host resize can leave the first row underneath the top bar. If
      // the new board fits, bring the whole board back into view.
      if (table && table.offsetHeight <= nextHeight) shell.scrollTop = 0;
    });
    observer.observe(shell);
    return () => observer.disconnect();
  }, [phase]);


  const showToast = (message: string, type: "error" | "warning" | "success" | "info" = "info", durationMs = 3200) => {
    setToast({ message, type });
    window.setTimeout(() => setToast((current) => current?.message === message ? null : current), durationMs);
  };

  const takeSnapshot = (): LiveSnapshot => {
    const tableDecisionSelection = getTableDecisionSelectionSnapshot();
    return cloneLiveSnapshot({
      activePlayers,
      nominations,
      nominationsMap,
      phase,
      roundNumber,
      dayStarterSlot,
      nightSubPhase,
      postNightStage,
      protocolMarkers,
      reveals,
      activeBestMoveSource,
      activeBestMoveSlot,
      pendingBestMoveSeats,
      bestMoveDeadlineMs,
      votingRounds,
      activeVotingRoundIndex,
      votesByPlayer,
      votes,
      votingStage,
      revoteSpeakerIndex,
      speechExtendedSlot,
      tableLeaveVotesInput,
      tableDecisionSelectionKey: tableDecisionSelection.key,
      tableDecisionSelectedVoterSlots: tableDecisionSelection.selectedVoterSlots,
      currentVotingNomineeIndex,
      activeSpeakerSlot,
      customTimerLabel,
      timeLeft,
      timerMax,
      isTimerRunning,
      zeroNightSubPhase,
      zeroNightMusicState,
      nightMusicState,
      deathProtocols: readStoredDeathProtocols(),
      shotPlayerSlot,
      nightMiss,
      donCheckSlot,
      donCheckResult,
      sheriffCheckSlot,
      sheriffCheckResult,
      nightLogs,
      votingFarewellQueue,
      votingFarewellIndex,
      zeroRoundRule,
      breakSpeechSlot,
      previousRoundVotes,
      discipline,
    });
  };

  const saveSnapshot = () => {
    // Capture before the action, not inside React's deferred state updater. External stores (raise/leave, protocol) may
    // have changed by the time the history updater executes.
    const snapshot = takeSnapshot();
    setHistoryStack((previous) => [...previous.slice(-59), snapshot]);
  };

  const restoreSnapshot = (snapshot: LiveSnapshot, keepRestoredRoles = false) => {
    const normalized = normalizeLiveSnapshotForRestore(snapshot);
    const restored = !keepRestoredRoles && roleAuthorityRef.current
      ? projectLiveRoleSnapshot(normalized, roleAuthorityRef.current) : normalized;
    restoreTableDecisionSelection(
      restored.tableDecisionSelectionKey ?? null,
      restored.tableDecisionSelectedVoterSlots ?? [],
    );
    setActivePlayers(restored.activePlayers);
    setNominations(restored.nominations);
    setNominationsMap(restored.nominationsMap);
    setPhase(restored.phase);
    setRoundNumber(restored.roundNumber);
    setDayStarterSlot(restored.dayStarterSlot ?? 1);
    setNightSubPhase(restored.nightSubPhase);
    setPostNightStage(restored.postNightStage);
    setProtocolMarkers(restored.protocolMarkers);
    setReveals(restored.reveals ?? []);
    setActiveBestMoveSource(restored.activeBestMoveSource);
    setActiveBestMoveSlot(restored.activeBestMoveSlot);
    setPendingBestMoveSeats(restored.pendingBestMoveSeats);
    setBestMoveDeadlineMs(restored.bestMoveDeadlineMs);
    setVotingRounds(restored.votingRounds);
    setActiveVotingRoundIndex(restored.activeVotingRoundIndex);
    setVotesByPlayer(restored.votesByPlayer);
    setVotes(restored.votes);
    setVotingStage(restored.votingStage);
    setRevoteSpeakerIndex(restored.revoteSpeakerIndex);
    setSpeechExtendedSlot(restored.speechExtendedSlot ?? null);
    setTableLeaveVotesInput(restored.tableLeaveVotesInput);
    setCurrentVotingNomineeIndex(restored.currentVotingNomineeIndex);
    setActiveSpeakerSlot(restored.activeSpeakerSlot);
    setCustomTimerLabel(restored.customTimerLabel);
    setTimeLeft(restored.timeLeft);
    setTimerMax(restored.timerMax);
    setIsTimerRunning(restored.isTimerRunning);
    setZeroNightSubPhase(restored.zeroNightSubPhase);
    setZeroNightMusicState(restored.zeroNightMusicState);
    setNightMusicState(restored.nightMusicState ?? (restored.phase === 'night' && restored.nightSubPhase !== 'intro'
      ? (restored.nightSubPhase === 'morning' || restored.nightSubPhase === 'best_move' ? 'stopped' : 'playing') : 'pending'));
    if (!keepRestoredRoles && restored.deathProtocols !== undefined) restoreStoredDeathProtocols(restored.deathProtocols);
    setShotPlayerSlot(restored.shotPlayerSlot);
    setNightMiss(restored.nightMiss ?? null);
    setNightPrompt(null);
    setDonCheckSlot(restored.donCheckSlot);
    setDonCheckResult(restored.donCheckResult);
    setSheriffCheckSlot(restored.sheriffCheckSlot);
    setSheriffCheckResult(restored.sheriffCheckResult);
    setNightLogs(restored.nightLogs);
    setVotingFarewellQueue(restored.votingFarewellQueue);
    setVotingFarewellIndex(restored.votingFarewellIndex);
    // A game saved before the setting existed ran the tournament rule; it goes on under it.
    setZeroRoundRule(isZeroRoundRule(restored.zeroRoundRule) ? restored.zeroRoundRule : 'tournament');
    setBreakSpeechSlot(restored.breakSpeechSlot ?? null);
    setPreviousRoundVotes(restored.previousRoundVotes ?? null);
    setDiscipline(restored.discipline);
  };

  const handleUndoAction = () => {
    if (gameFinishedRef.current) return;
    const snapshot = historyStack[historyStack.length - 1];
    // Starting a game can send the first-night role message; do not restart/deal again via Undo.
    if (snapshot?.phase === 'setup') return;
    if (!snapshot) return showToast("История действий пуста", "warning");
    setActionPlayerSlot(null);
    setPendingDisciplineConfirmation(null);
    setPendingWinner(null);
    setEndRevealsWinner(null);
    setVotingWill(null);
    setUndoRevision((revision) => revision + 1);
    restoreSnapshot(snapshot);
    setHistoryStack((previous) => previous.slice(0, -1));
    // The restored state is the visual confirmation. Do not cover player actions with an informational toast.
    setToast(null);
  };

  const handleAdvanceRevoteSpeaker = (slot: number, nextIndex: number) => {
    saveSnapshot();
    // The pending 30-second penalty is served by this speech (a revote speech is 30 s long). It is consumed when the
    // speech starts, not whenever the discipline changes: a foul given during the speech belongs to the next one.
    const consumed = consumeNextSpeech(discipline, String(slot));
    if (consumed.newState !== discipline) {
      setDiscipline(consumed.newState);
      syncDisciplinePlayer(consumed.newState, slot);
    }
    setRevoteSpeakerIndex(nextIndex);
    setActiveSpeakerSlot(slot);
    setCustomTimerLabel(null);
    setTimerMax(30);
    setTimeLeft(30);
    setIsTimerRunning(true);
  };

  useEffect(() => {
    const storedSession = readRestorableLiveSession(undefined, tableSize, sessionKey);
    if (storedSession) setRestorableSession(storedSession);
    // The table size is fixed for the lifetime of this engine instance.
  }, [tableSize]);

  useEffect(() => {
    if (phase === 'setup') return;
    // A finished game has already dropped its saved session; writing it again would bring the game (and the
    // death-protocol screen) back after the result was handed over.
    if (gameFinishedRef.current) return;
    const data = {
      ...takeSnapshot(),
      nightLogs,
      shotPlayerSlot,
      nightMiss,
      donCheckSlot,
      donCheckResult,
      sheriffCheckSlot,
      sheriffCheckResult,
      historyStack: historyStack.slice(-20).map(cloneLiveSnapshot),
      sessionKey,
      savedAt: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' }),
    };
    if (nativeJournalEnabledRef.current) {
      journalRef.current = advanceLiveEngineJournal(journalRef.current, data);
      writeLiveSession({ ...data, protocolEvidence: journalRef.current.evidence });
    } else writeLiveSession(data);
  }, [
    activePlayers, nominations, nominationsMap, phase, roundNumber, dayStarterSlot, nightSubPhase, postNightStage, protocolMarkers, reveals,
    activeBestMoveSource, activeBestMoveSlot, pendingBestMoveSeats, bestMoveDeadlineMs, votingRounds, activeVotingRoundIndex,
    votesByPlayer, votes, votingStage, revoteSpeakerIndex, speechExtendedSlot, tableLeaveVotesInput, currentVotingNomineeIndex, nightLogs,
    shotPlayerSlot, nightMiss, donCheckSlot, donCheckResult, sheriffCheckSlot, sheriffCheckResult,
    activeSpeakerSlot, customTimerLabel, timeLeft, timerMax, isTimerRunning, discipline,
    zeroNightSubPhase, zeroNightMusicState, nightMusicState, votingFarewellQueue, votingFarewellIndex, zeroRoundRule, breakSpeechSlot, previousRoundVotes, historyStack,
    rosterJournalRevision,
  ]);

  useEffect(() => {
    const assignments = roleAuthorityRef.current;
    if (!assignments || gameFinishedRef.current) return;
    if (phase === 'setup') {
      // Child setup effects may have queued roster initialization: preserve their latest state.
      setActivePlayers(previous => {
        const changes = liveRoleCorrectionEvents(previous, assignments, { nextSeq: 1, at: '', round: 0, phase });
        return changes.length ? applyLiveRoleCorrectionEvents(previous, changes) : previous;
      });
      return;
    }
    const snapshot = takeSnapshot();
    const journal = journalRef.current || {
      snapshot, evidence: readProtocolEvidence?.() || { votes: [], shots: [], events: [] },
    };
    const existing = journal.evidence.events || [];
    const events = liveRoleCorrectionEvents(activePlayers, assignments, {
      nextSeq: (existing.at(-1)?.seq || 0) + 1, at: new Date().toISOString(), round: roundNumber, phase,
    });
    if (!events.length) return;
    // The same commands project current state and every Undo frame; the CRM is the role authority.
    journalRef.current = { ...journal, evidence: { ...journal.evidence, events: appendLiveGameEvents(existing, events) } };
    nativeJournalEnabledRef.current = true;
    const corrected = projectLiveRoleSnapshot(snapshot, assignments, events);
    setActivePlayers(corrected.activePlayers);
    setDiscipline(corrected.discipline);
    setDonCheckResult(corrected.donCheckResult);
    setSheriffCheckResult(corrected.sheriffCheckResult);
    setHistoryStack(previous => previous.map(frame => projectLiveRoleSnapshot(frame, assignments)));
  }, [roleAssignments, activePlayers, phase]);

  // CRM identity corrections are journal facts, not judge actions or retroactive changes to seat-indexed history.
  useEffect(() => {
    if (!rosterIdentity || phase === 'setup' || gameFinishedRef.current) return;
    const snapshot = takeSnapshot();
    const journal = journalRef.current || {
      snapshot, evidence: readProtocolEvidence?.() || { votes: [], shots: [], events: [] },
    };
    const existing = journal.evidence.events || [];
    // Preserve the initial identity mapping for deterministic replay after reload.
    // A legacy journal lacking a baseline cannot be reconstructed: adopt the current CRM roster
    // without inventing old identities or applying historical votes to different participants.
    let previous = rosterBaselineRef.current || restoreJournalRosterIdentity(existing);
    if (!previous) {
      previous = rosterIdentity;
      if (!existing.some(event => event.kind === 'player_reseated')) {
        const seed = initialLiveRosterEvents(rosterIdentity, {
          nextSeq: (existing.at(-1)?.seq || 0) + 1,
          at: new Date().toISOString(), round: roundNumber, phase,
        });
        journalRef.current = { ...journal, evidence: { ...journal.evidence, events: appendLiveGameEvents(existing, seed) } };
        nativeJournalEnabledRef.current = true;
        setRosterJournalRevision(revision => revision + 1);
      }
    }
    rosterBaselineRef.current = previous;
    const journalEvents = journalRef.current?.evidence.events || existing;
    const events = liveRosterCorrectionEvents(previous, rosterIdentity, {
      nextSeq: (journalEvents.at(-1)?.seq || 0) + 1,
      at: new Date().toISOString(), round: roundNumber, phase,
    });
    if (!events.length) return;
    journalRef.current = { ...journal, evidence: { ...journal.evidence, events: appendLiveGameEvents(existing, events) } };
    nativeJournalEnabledRef.current = true;
    rosterBaselineRef.current = rosterIdentity;
    // Persist external events immediately, even if the judge makes no subsequent move.
    setRosterJournalRevision(previous => previous + 1);
    // Do not mutate activePlayers, discipline, votes or Undo frames: these are historical seat facts.
  }, [rosterIdentity, phase]);

  // Judge record of reveals; every change is one Undo step like the other judge actions.
  const handleAddReveal = (seat: number) => { saveSnapshot(); setReveals((previous) => addReveal(previous, seat, tableSize)); };
  const handleRemoveReveal = (seat: number) => { saveSnapshot(); setReveals((previous) => removeReveal(previous, seat)); };
  const handleSetAnnouncedCheck = (seat: number, target: number, color: RevealColor) => { saveSnapshot(); setReveals((previous) => setAnnouncedCheck(previous, seat, target, color, tableSize)); };
  const handleRemoveAnnouncedCheck = (seat: number, target: number) => { saveSnapshot(); setReveals((previous) => removeAnnouncedCheck(previous, seat, target)); };

  /** The hotkey «Вскрытие» for a seat: marks the reveal (once) and opens that player's sheet with the announced checks. */
  const handleRevealFromMenu = (seat: number) => {
    if (!reveals.some((item) => item.seat === seat)) handleAddReveal(seat);
    setActionPlayerSlot(seat);
  };

  useEffect(() => {
    if (restorableSession && autoRestoreRef.current) {
      autoRestoreRef.current = false;
      handleRestoreSession();
    }
  }, [restorableSession]);

  const handleRestoreSession = () => {
    if (!restorableSession) return;
    journalRef.current = restoreLiveEngineJournal(restorableSession);
    nativeJournalEnabledRef.current = Boolean(journalRef.current);
    const restored = normalizeLiveSnapshotForRestore(restorableSession);
    const recoverySnapshot = restored.phase === 'zero_night' && restored.zeroNightMusicState === 'playing'
      ? { ...restored, zeroNightMusicState: 'pending' as const }
      : restored;
    if (restored.phase === 'zero_night') requestJudgeGameMusicStop();
    restoreSnapshot(recoverySnapshot, true);
    const restoredHistory = Array.isArray(restorableSession.historyStack)
      ? restorableSession.historyStack
          .slice(-20)
          .map((snapshot: LiveSnapshot) => normalizeLiveSnapshotForRestore(snapshot))
      : [];
    setHistoryStack(restoredHistory);
    setNightLogs(restorableSession.nightLogs || []);
    setShotPlayerSlot(restorableSession.shotPlayerSlot ?? null);
    setNightMiss(restorableSession.nightMiss ?? null);
    setDonCheckSlot(restorableSession.donCheckSlot ?? null);
    setDonCheckResult(restorableSession.donCheckResult ?? null);
    setSheriffCheckSlot(restorableSession.sheriffCheckSlot ?? null);
    setSheriffCheckResult(restorableSession.sheriffCheckResult ?? null);
    setRestorableSession(null);
    showToast("Прерванная игра восстановлена", "success");
  };

  const handleDiscardSavedSession = () => {
    removeLiveSession();
    setRestorableSession(null);
  };

  const syncDisciplinePlayer = (state: GameDiscipline, slot: number) => {
    const d = state.players[String(slot)];
    if (!d) return;
    setActivePlayers((previous) => previous.map((p) => {
      if (p.slot_num !== slot) return p;
      const removalLabel = d.removedReason === '4th_foul'
        ? `Удалён: 4-й фол (Д${roundNumber})`
        : d.removedReason === '2nd_tech'
          ? `Удалён: 2-й техфол (Д${roundNumber})`
          : d.removedReason === 'direct'
            ? `Удалён судьёй (Д${roundNumber})`
            : p.eliminated_phase;
      return {
        ...p,
        fouls: d.regularFouls,
        minor_tech_fouls: d.minorTechFouls,
        major_tech_fouls: d.majorTechFouls,
        has_foul_penalty: d.has30SecPenalty,
        kick: d.isRemoved || p.kick,
        ppk: d.ppkCaused || p.ppk,
        removal_reason: d.removedReason,
        alive: d.isRemoved ? false : p.alive,
        exit_reason: d.isRemoved ? 'removed' : p.exit_reason,
        eliminated_phase: d.isRemoved ? removalLabel : p.eliminated_phase,
      };
    }));
  };

  const handleAdjustTime = (amount: number) => setTimeLeft((value) => Math.max(0, value + amount));

  const handleStartTimer = (slot: number, duration = 60) => {
    const player = activePlayers.find((p) => p.slot_num === slot);
    if (!player?.alive) return;
    if (player.mute_this_round) {
      markPlayerSpoken(slot);
      return showToast(`Игрок #${slot} пропускает речь`, "warning");
    }

    saveSnapshot();
    const aliveCount = activePlayers.filter((p) => p.alive).length;
    const isGuessingDaySpeech = phase === 'day_speeches' && (aliveCount === 3 || aliveCount === 4);
    const consumed = isGuessingDaySpeech
      ? { duration: null, newState: discipline }
      : consumeNextSpeech(discipline, String(slot));
    const actual = isGuessingDaySpeech ? 60 : (consumed.duration ?? duration);
    if (consumed.newState !== discipline) {
      setDiscipline(consumed.newState);
      syncDisciplinePlayer(consumed.newState, slot);
    }

    setActiveSpeakerSlot(slot);
    setCustomTimerLabel(null);
    setTimerMax(actual);
    setTimeLeft(actual);
    setIsTimerRunning(true);
  };

  const handleStartZeroNightTimer = (sub: "agreement" | "sheriff" | "seating") => {
    saveSnapshot();
    const durations = { agreement: 75, sheriff: 10, seating: 40 };
    const labels = { agreement: "Договорка мафии", sheriff: "Вызов шерифа", seating: "Свободная посадка" };
    setZeroNightSubPhase(sub);
    setCustomTimerLabel(labels[sub]);
    setActiveSpeakerSlot(null);
    setTimerMax(durations[sub]);
    setTimeLeft(durations[sub]);
    setIsTimerRunning(true);
  };

  const nextSpeaker = getNextDaySpeaker(activePlayers, dayStarterSlot);

  // What the judge is told at the top (owner, 2026-11-02): the stage and what to do now, at night and by day (speeches, voting, revote, raise).
  const stageView: StageView | null = (() => {
    if (phase === 'night' && postNightStage === 'none') {
      return { ...nightStageView({ subPhase: nightSubPhase, players: activePlayers, shotSlot: shotPlayerSlot, donSlot: donCheckSlot, donResult: Boolean(donCheckResult), sheriffSlot: sheriffCheckSlot, sheriffResult: sheriffCheckResult }) } as unknown as StageView;
    }
    if (phase !== 'day_speeches' && phase !== 'day_voting') return null;
    const round = votingRounds[activeVotingRoundIndex];
    const aliveSeats = activePlayers.filter((player) => player.alive).map((player) => player.slot_num);
    const nominatedSeats = (round?.nominated_seats ?? nominations).filter((slot) => aliveSeats.includes(slot));
    const revoteWinners = round && votingStage === 'revote_speeches' ? determineVotingResult(round).winners : [];
    return dayStageView({
      phase,
      votingStage,
      isRevote: Boolean(round?.is_revote),
      speakerSlot: activeSpeakerSlot,
      nextSpeakerSlot: nextSpeaker?.slot_num ?? null,
      nominated: nominatedSeats,
      candidateSlot: round?.nominated_seats?.[currentVotingNomineeIndex] ?? null,
      candidateIndex: currentVotingNomineeIndex,
      candidateCount: round?.nominated_seats?.length ?? nominatedSeats.length,
      counted: aliveSeats.filter((seat) => votesByPlayer[seat]).length,
      eligible: aliveSeats.length,
      revoteSpeakerSlot: revoteWinners[revoteSpeakerIndex] ?? activeSpeakerSlot,
      farewellSlot: breakSpeechSlot ?? (votingFarewellQueue.length ? activeSpeakerSlot : null),
    });
  })();

  const markPlayerSpoken = (slot: number) => {
    saveSnapshot();
    setActivePlayers((previous) => markDaySpeakerSpoken(previous, slot));
    setActiveSpeakerSlot(null);
    setIsTimerRunning(false);
  };

  const handleStartNextSpeaker = () => {
    if (!nextSpeaker) return;
    const isFirstSpeechOfDay = activePlayers.every((player) => !player.has_spoken_this_round);
    if (isFirstSpeechOfDay && dayStarterSlot !== nextSpeaker.slot_num) setDayStarterSlot(nextSpeaker.slot_num);
    handleStartTimer(nextSpeaker.slot_num, 60);
  };

  const handleAutoFillSetupPlayers = () => {
    setActivePlayers((previous) => autoFillSetupPlayers(previous, players));
  };

  const handleAutoFillSetupRoles = () => {
    setActivePlayers((previous) => shuffleSetupRoles(previous));
  };

  const handleSelectSetupPlayer = (slot: number, userId: number) => {
    setActivePlayers((previous) => selectSetupPlayer(previous, players, slot, userId));
  };

  const handleSelectSetupRole = (slot: number, role: ActivePlayerState['role']) => {
    setActivePlayers((previous) => selectSetupRole(previous, slot, role));
  };

  const validateSetupAndStart = () => {
    const validationError = getSetupStartValidationError(judgeId, activePlayers);
    if (validationError) return showToast(validationError, "error");
    saveSnapshot();
    setDiscipline(createInitialGameDiscipline(activePlayers.map((p) => ({
      id: String(p.slot_num),
      team: teamOfPlayer(p) ?? 'red',
    }))));
    removeLiveSession();
    journalRef.current = null;
    nativeJournalEnabledRef.current = true;
    setZeroNightMusicState('pending');
    setPhase('zero_night');
  };

  // Tournament preparation has already saved the roster and validated the complete deck.
  // Never overwrite an existing local/server-restored session or auto-start again after Undo.
  const autoStartedAssignedGame = useRef(false);
  useEffect(() => {
    if (!autoStartWithAssignedRoles || trainingRoles || !roleAssignments || phase !== 'setup' || autoStartedAssignedGame.current) return;
    if (restorableSession || readRestorableLiveSession(undefined, tableSize, sessionKey)) return;
    if (getSetupStartValidationError(judgeId, activePlayers)) return;
    if (!activePlayers.every(player => player.role === roleAssignments[player.slot_num])) return;
    autoStartedAssignedGame.current = true;
    validateSetupAndStart();
  }, [autoStartWithAssignedRoles, trainingRoles, roleAssignments, phase, restorableSession, activePlayers, judgeId, tableSize, sessionKey]);

  const handleNominateCandidate = (slot: number) => {
    const player = activePlayers.find((p) => p.slot_num === slot);
    if (!player?.alive || phase !== 'day_speeches') return;
    if (nominations.includes(slot)) {
      saveSnapshot();
      setNominations((previous) => previous.filter((value) => value !== slot));
      setNominationsMap((previous) => { const next = { ...previous }; delete next[slot]; return next; });
      return;
    }
    const nominator = activeSpeakerSlot || 0;
    if (nominator <= 0) return showToast("Выставление возможно только во время речи игрока", "warning");
    if (Object.values(nominationsMap).includes(nominator)) {
      // Owner, 2026-11-02: a short hint that is gone after one second, so it never covers the buttons on a short phone.
      return showToast(`Игрок #${nominator} уже выставлял кандидата в эту речь`, "warning", 1000);
    }
    saveSnapshot();
    setNominations((previous) => [...previous, slot]);
    setNominationsMap((previous) => ({ ...previous, [slot]: nominator }));
    showToast(`#${slot} выставлен ${nominations.length + 1}-м на речи #${nominator}`, "success");
  };

  const removeRegularFoul = (slot: number) => {
    const id = String(slot);
    const current = discipline.players[id];
    if (!current || current.regularFouls <= 0 || current.isRemoved) return;
    saveSnapshot();
    const regularFouls = current.regularFouls - 1;
    const next: GameDiscipline = {
      ...discipline,
      players: {
        ...discipline.players,
        [id]: { ...current, regularFouls, has30SecPenalty: regularFouls === 3 ? current.has30SecPenalty : false },
      },
    };
    setDiscipline(next);
    syncDisciplinePlayer(next, slot);
    showToast(`С игрока #${slot} снят фол`, "info");
  };

  const requestDisciplineConfirmation = (slot: number, action: PendingActionType) => {
    setActionPlayerSlot(null);
    setPendingDisciplineConfirmation({ slot, action });
  };

  const addRegularFoulFromMenu = (slot: number) => {
    const id = String(slot);
    const next = addRegularFoul(discipline, id);
    const pending = next.players[id]?.pendingAction;
    if (pending === 'removal_4th_foul') {
      requestDisciplineConfirmation(slot, pending);
      return;
    }
    if (next === discipline) return;
    saveSnapshot();
    setDiscipline(next);
    syncDisciplinePlayer(next, slot);
  };

  const addTechFoulFromMenu = (slot: number, kind: 'minor' | 'major') => {
    const id = String(slot);
    const next = kind === 'minor' ? addMinorTechFoul(discipline, id) : addMajorTechFoul(discipline, id);
    const pending = next.players[id]?.pendingAction;
    if (pending === 'minor_tech_causing_removal' || pending === 'major_tech_causing_removal') {
      requestDisciplineConfirmation(slot, pending);
      return;
    }
    if (next === discipline) return;
    saveSnapshot();
    setDiscipline(next);
    syncDisciplinePlayer(next, slot);
  };

  const removeTechFoulFromMenu = (slot: number, kind: 'minor' | 'major') => {
    const next = removeTechFoul(discipline, String(slot), kind);
    if (next === discipline) return;
    saveSnapshot();
    setDiscipline(next);
    syncDisciplinePlayer(next, slot);
    showToast(`С игрока #${slot} снят ${kind === 'minor' ? 'малый' : 'большой'} техфол`, 'info');
  };

  const directRemoveFromMenu = (slot: number) => {
    requestDisciplineConfirmation(slot, 'direct_removal');
  };

  const confirmPendingDisciplineAction = () => {
    const pending = pendingDisciplineConfirmation;
    if (!pending) return;
    const id = String(pending.slot);
    let next = discipline;

    if (pending.action === 'removal_4th_foul') next = addRegularFoul(next, id);
    else if (pending.action === 'minor_tech_causing_removal') next = addMinorTechFoul(next, id);
    else if (pending.action === 'major_tech_causing_removal') next = addMajorTechFoul(next, id);
    else if (pending.action === 'direct_removal') next = requestDirectRemoval(next, id);
    else if (pending.action === 'ppk') next = requestPpk(next, id);

    if (next.players[id]?.pendingAction !== pending.action) {
      setPendingDisciplineConfirmation(null);
      showToast('Действие уже недоступно — состояние игрока изменилось', 'warning');
      return;
    }

    saveSnapshot();
    // Somebody who already left the table (killed or voted out) may still be removed, but that cancels nothing.
    const wasAtTable = activePlayers.find((player) => player.slot_num === pending.slot)?.alive !== false;
    next = confirmAction(next, id, { suppressVotingCancellation: !wasAtTable });
    const removalApplied = pending.action !== 'ppk' && Boolean(next.players[id]?.isRemoved);
    // A removal cancels the voting in progress, unless a candidate is already voted out for certain: nobody else can reach
    // or share his votes (owner rule, 2026-10-04). Then the voting goes on, the removal only uses up the cancellation.
    const votingRound = votingRounds[activeVotingRoundIndex];
    // Decide from the ballots that survive the removal: a removed voter's ballot is no longer counted for anybody,
    // neither as a cast vote nor as one still to be cast.
    const survivingVoters = activePlayers.filter((player) => player.alive && player.slot_num !== pending.slot).map((player) => player.slot_num);
    const decidedLeader = findDecidedVoteLeader(votingRound && votingStage !== 'round_result'
      ? { ...votingRound, vote_counts: getExplicitVoteCounts(votingRound.nominated_seats, votesByPlayer, survivingVoters), eligible_voters: survivingVoters.length }
      : votingRound);
    const votingAlreadyDecided = decidedLeader !== null && decidedLeader !== pending.slot;
    // After the result (stage «resolved», the farewell speeches) there is no voting left to cancel.
    const votingInProgress = phase === 'day_voting' && votingStage !== 'resolved';
    const currentVotingIsCancelled = removalApplied && wasAtTable && votingInProgress && !votingAlreadyDecided;
    const committedDiscipline = removalApplied && phase === 'day_voting' ? resetNextVotingCancelled(next) : next;
    setDiscipline(committedDiscipline);
    syncDisciplinePlayer(committedDiscipline, pending.slot);
    setPendingDisciplineConfirmation(null);

    if (pending.action === 'ppk') {
      const winner = next.ppkWinnerTeam === 'red' ? 'Красные' : 'Чёрные';
      handleEndGameWithWinner(winner, 'ppk', pending.slot);
      return;
    }

    if (currentVotingIsCancelled) {
      setNightLogs((previous) => [...previous, {
        round: roundNumber,
        log: `Д${roundNumber}: текущее голосование отменено из-за удаления игрока #${pending.slot}.`,
      }]);
      showToast(`Голосование отменено: игрок #${pending.slot} удалён`, 'warning');
      startNightPhase();
    } else if (removalApplied && wasAtTable && votingInProgress && votingAlreadyDecided) {
      // The removed voter no longer votes: the round counts the ballots that are left.
      setVotingRounds((previous) => previous.map((round, index) => index === activeVotingRoundIndex ? { ...round, eligible_voters: survivingVoters.length } : round));
      showToast(`Игрок #${pending.slot} удалён. Голосование продолжается: #${decidedLeader} уже заголосован`, 'info');
    }
  };

  const handleFoulChange = (slot: number, direction: "up" | "down") => {
    if (direction === 'up') addRegularFoulFromMenu(slot);
    else removeRegularFoul(slot);
  };

  const getCurrentSpeechExtensionAvailability = () => {
    const current = activeSpeakerSlot === null ? null : discipline.players[String(activeSpeakerSlot)];
    return getSpeechExtensionAvailability({
      phase,
      roundNumber,
      votingStage,
      postNightStage,
      activeSpeakerSlot,
      votingFarewellActive: votingFarewellQueue.length > 0,
      regularFouls: current?.regularFouls ?? 99,
      isRemoved: Boolean(current?.isRemoved),
      hasPendingDisciplineAction: Boolean(current?.pendingAction),
    });
  };

  const handleExchangeFoulsForSpeech = () => {
    if (activeSpeakerSlot === null) return;
    const availability = getCurrentSpeechExtensionAvailability();
    if (!availability.allowed) return showToast(availability.reason, 'warning');

    const next = exchangeTwoFoulsForSpeech(discipline, String(activeSpeakerSlot));
    if (next === discipline) return showToast('Обмен сейчас недоступен', 'warning');

    saveSnapshot();
    setDiscipline(next);
    syncDisciplinePlayer(next, activeSpeakerSlot);
    setSpeechExtendedSlot(activeSpeakerSlot);
    setTimerMax((value) => value + 30);
    setTimeLeft((value) => value + 30);
    setIsTimerRunning(true);
    showToast(`#${activeSpeakerSlot}: +30 секунд за 2 обычных фола`, 'success');
  };

  const eliminatePlayer = (slot: number, reason: string, exitReason: NonNullable<ActivePlayerState['exit_reason']>) => {
    const player = activePlayers.find((p) => p.slot_num === slot);
    if (!player?.alive) return;
    setActivePlayers((previous) => previous.map((p) => p.slot_num === slot
      ? { ...p, alive: false, eliminated_phase: reason, exit_reason: exitReason }
      : p));
  };

  const restorePlayer = (slot: number) => {
    saveSnapshot();
    const id = String(slot);
    const next = restoreRemovedPlayer(discipline, id);
    const restored = next.players[id];
    if (next !== discipline) setDiscipline(next);
    setActivePlayers((previous) => previous.map((p) => p.slot_num === slot
      ? {
          ...p,
          alive: true,
          kick: false,
          removal_reason: null,
          eliminated_phase: '',
          exit_reason: 'alive',
          is_pu: false,
          best_move_guesses: [],
          fouls: restored?.regularFouls ?? p.fouls,
          minor_tech_fouls: restored?.minorTechFouls ?? p.minor_tech_fouls,
          major_tech_fouls: restored?.majorTechFouls ?? p.major_tech_fouls,
          has_foul_penalty: restored?.has30SecPenalty ?? false,
        }
      : p));
    setProtocolMarkers((previous) => clearBestMove(previous, slot));
    if (activeBestMoveSlot === slot) {
      setActiveBestMoveSource(null);
      setActiveBestMoveSlot(null);
      setPendingBestMoveSeats([]);
      setBestMoveDeadlineMs(null);
    }
    setActionPlayerSlot(null);
  };

  const sameVoteAssignments = (left: Record<number, number>, right: Record<number, number>) => {
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    return Array.from(keys).every((key) => left[Number(key)] === right[Number(key)]);
  };

  const findLastVoteHistoryIndex = () => {
    const currentRound = votingRounds[activeVotingRoundIndex];
    if (phase !== 'day_voting' || votingStage !== 'collecting' || !currentRound) return -1;

    for (let index = historyStack.length - 1; index >= 0; index -= 1) {
      const snapshot = normalizeLiveSnapshotForRestore(historyStack[index]);
      const snapshotRound = snapshot.votingRounds[snapshot.activeVotingRoundIndex];
      const sameRound = snapshot.phase === 'day_voting'
        && snapshot.votingStage === 'collecting'
        && snapshot.roundNumber === roundNumber
        && snapshot.activeVotingRoundIndex === activeVotingRoundIndex
        && snapshotRound?.round_number === currentRound.round_number
        && snapshotRound?.nominated_seats.join(',') === currentRound.nominated_seats.join(',');
      if (!sameRound) continue;
      if (!sameVoteAssignments(snapshot.votesByPlayer, votesByPlayer)) return index;
    }
    return -1;
  };

  const updateCurrentRoundVotes = (assignments: Record<number, number>) => {
    const current = votingRounds[activeVotingRoundIndex];
    if (!current) return;
    const eligibleSeats = activePlayers.filter((p) => p.alive).map((p) => p.slot_num);
    const explicitCounts = getExplicitVoteCounts(current.nominated_seats, assignments, eligibleSeats);
    setVotes(explicitCounts);
    setVotingRounds((previous) => previous.map((round, index) => index === activeVotingRoundIndex
      ? { ...round, vote_counts: explicitCounts }
      : round));
  };

  const handleUndoLastVote = () => {
    const historyIndex = findLastVoteHistoryIndex();
    if (historyIndex < 0) return showToast('Нет голосов для отмены', 'warning');

    const sourceSnapshot = normalizeLiveSnapshotForRestore(historyStack[historyIndex]);
    const restoredAssignments = { ...sourceSnapshot.votesByPlayer };
    setVotesByPlayer(restoredAssignments);
    updateCurrentRoundVotes(restoredAssignments);

    setHistoryStack((previous) => previous.reduce<LiveSnapshot[]>((next, item, index) => {
      if (index === historyIndex) return next;
      if (index < historyIndex) {
        next.push(item);
        return next;
      }

      const snapshot = normalizeLiveSnapshotForRestore(item);
      const snapshotRound = snapshot.votingRounds[snapshot.activeVotingRoundIndex];
      const currentRound = votingRounds[activeVotingRoundIndex];
      const sameRound = snapshot.phase === 'day_voting'
        && snapshot.roundNumber === roundNumber
        && snapshot.activeVotingRoundIndex === activeVotingRoundIndex
        && snapshotRound?.round_number === currentRound?.round_number
        && snapshotRound?.nominated_seats.join(',') === currentRound?.nominated_seats.join(',');
      if (!sameRound || !snapshotRound) {
        next.push(item);
        return next;
      }

      const eligibleSeats = snapshot.activePlayers.filter((player) => player.alive).map((player) => player.slot_num);
      const restoredCounts = getExplicitVoteCounts(snapshotRound.nominated_seats, restoredAssignments, eligibleSeats);
      next.push(cloneLiveSnapshot({
        ...snapshot,
        votesByPlayer: { ...restoredAssignments },
        votes: restoredCounts,
        votingRounds: snapshot.votingRounds.map((round, roundIndex) => roundIndex === activeVotingRoundIndex
          ? { ...round, vote_counts: restoredCounts }
          : round),
      }));
      return next;
    }, []));
    showToast('Последний голос отменён', 'info');
  };

  const canUndoLastVote = findLastVoteHistoryIndex() >= 0;

  const handleFinalizeVote = () => {
    const current = votingRounds[activeVotingRoundIndex];
    if (phase !== 'day_voting' || votingStage !== 'collecting' || !current) return;
    const lastNominee = current.nominated_seats[current.nominated_seats.length - 1];
    if (!lastNominee) return;
    const eligibleSeats = activePlayers.filter((p) => p.alive).map((p) => p.slot_num);
    const next = { ...votesByPlayer };
    eligibleSeats.forEach((slot) => { if (next[slot] === undefined) next[slot] = lastNominee; });
    const finalCounts = calculateVoteRemainder(current.nominated_seats, current.eligible_voters ?? eligibleSeats.length,
      getExplicitVoteCounts(current.nominated_seats, next, eligibleSeats));
    const result = determineVotingResult({ ...current, vote_counts: finalCounts });
    if (result.outcome === 'pending') return showToast(result.description, 'warning');
    saveSnapshot();
    setVotesByPlayer(next);
    setVotes(finalCounts);
    setVotingRounds((rounds) => rounds.map((round, index) => index === activeVotingRoundIndex
      ? { ...round, vote_counts: finalCounts }
      : round));
    setVotingStage('round_result');
  };

  const selectVotingNomineeIndex = (index: number) => {
    const current = votingRounds[activeVotingRoundIndex];
    if (!current) return;
    setCurrentVotingNomineeIndex(Math.max(0, Math.min(index, current.nominated_seats.length - 1)));
  };

  const handleInteractiveVoteToggle = (voterSlot: number) => {
    const current = votingRounds[activeVotingRoundIndex];
    const voter = activePlayers.find((p) => p.slot_num === voterSlot);
    if (!current || !voter?.alive) return;
    const nominee = current.nominated_seats[currentVotingNomineeIndex];
    if (!nominee) return;
    // Misclick protection (owner, 2026-10-31): a hand already given to another candidate is not silently moved.
    if (votesByPlayer[voterSlot] !== undefined && votesByPlayer[voterSlot] !== nominee) {
      showToast(`#${voterSlot} уже проголосовал за #${votesByPlayer[voterSlot]}`, 'info');
      return;
    }
    saveSnapshot();
    setVotesByPlayer((previous) => {
      const next = { ...previous };
      if (next[voterSlot] === nominee) delete next[voterSlot];
      else next[voterSlot] = nominee;
      updateCurrentRoundVotes(next);
      return next;
    });
  };

  /** Backspace in a voting (owner, 2026-10-31): takes back the last vote. Returns false when there is nothing to erase. */
  const eraseLastVote = (): boolean => {
    if (!canUndoLastVote) return false;
    handleUndoLastVote();
    return true;
  };

  /** One button for the zero-round «попил»: the judge names the two split players, the hands follow the club scheme. */
  const quickSplitAvailable = phase === 'day_voting' && votingStage === 'collecting' && roundNumber === 1
    && activeVotingRoundIndex === 0 && votingRounds[0]?.is_revote === false
    && (votingRounds[0]?.nominated_seats.length ?? 0) >= 2
    && quickSplitAssignments([1, 2], activePlayers.filter((p) => p.alive).map((p) => p.slot_num)) !== null;

  const handleQuickSplit = (pair: [number, number]) => {
    const current = votingRounds[activeVotingRoundIndex];
    if (!current || !quickSplitAvailable) return;
    if (!pair.every((seat) => current.nominated_seats.includes(seat))) {
      showToast(`Попил только между выставленными: ${current.nominated_seats.map((seat) => `#${seat}`).join(', ')}`, 'warning');
      return;
    }
    const assignments = quickSplitAssignments(pair, activePlayers.filter((p) => p.alive).map((p) => p.slot_num));
    if (!assignments) return;
    setToast(null);
    setVotesByPlayer(assignments);
    updateCurrentRoundVotes(assignments);
    setCurrentVotingNomineeIndex(current.nominated_seats.length - 1);
    // Owner, 2026-11-15: no separate result step — the split players go straight to their 30-second speeches.
    const winners = current.nominated_seats.filter((seat) => pair.includes(seat));
    setVotingRounds((previous) => previous.map((round, index) => index === activeVotingRoundIndex
      ? { ...round, outcome: 'tie_revote' }
      : round));
    setVotingStage('revote_speeches');
    setRevoteSpeakerIndex(0);
    handleStartTimer(winners[0], 30);
    // The revote speech and candidate cards already confirm the split; the redundant toast covered seat actions on phones.
  };

  /**
   * «Поделилось также» (owner, 2026-10-27): on a revote where nobody changed a vote, one tap repeats the previous round. Only
   * offered when every player at the table voted for one of the revote's candidates, so the same hands give the same split.
   */
  const sameSplitAvailable = (() => {
    const current = votingRounds[activeVotingRoundIndex];
    if (phase !== 'day_voting' || votingStage !== 'collecting' || !current?.is_revote) return false;
    if (!previousRoundVotes || previousRoundVotes.roundIndex !== activeVotingRoundIndex) return false;
    const voters = activePlayers.filter((p) => p.alive).map((p) => p.slot_num);
    return voters.length > 0 && voters.every((slot) => current.nominated_seats.includes(Number(previousRoundVotes.votes[slot])));
  })();

  const handleSameSplit = () => {
    const current = votingRounds[activeVotingRoundIndex];
    if (!current || !sameSplitAvailable || !previousRoundVotes) return;
    const assignments = Object.fromEntries(activePlayers.filter((p) => p.alive)
      .map((p) => [p.slot_num, Number(previousRoundVotes.votes[p.slot_num])])) as Record<number, number>;
    saveSnapshot();
    setVotesByPlayer(assignments);
    updateCurrentRoundVotes(assignments);
    setCurrentVotingNomineeIndex(current.nominated_seats.length - 1);
    showToast('Поделилось также: голоса как в прошлом круге', 'info');
  };

  const handleAllocateVotes = (nominee: number, desiredCount: number) => {
    const current = votingRounds[activeVotingRoundIndex];
    if (!current || !current.nominated_seats.includes(nominee)) return;
    const eligible = activePlayers.filter((p) => p.alive).map((p) => p.slot_num);
    saveSnapshot();
    setVotesByPlayer((previous) => {
      const next = { ...previous };
      const assigned = eligible.filter((slot) => next[slot] === nominee);
      const desired = Math.max(0, Math.min(desiredCount, eligible.length));
      if (desired < assigned.length) assigned.slice(desired).forEach((slot) => delete next[slot]);
      else if (desired > assigned.length) {
        const free = eligible.filter((slot) => next[slot] === undefined);
        free.slice(0, desired - assigned.length).forEach((slot) => { next[slot] = nominee; });
      }
      updateCurrentRoundVotes(next);
      return next;
    });
  };

  function finishZeroRoundWithSingleNominee(onlyNominee: number) {
    setNightLogs((previous) => [...previous, {
      round: roundNumber,
      log: `Д1: в нулевом круге выставлена только одна кандидатура #${onlyNominee}; голосование не проводится, наступает ночь.`,
    }]);
    showToast(`Нулевой круг: одна кандидатура #${onlyNominee} — сразу ночь`, "info");
    startNightPhase();
  }

  /** «К ночи» on the announcement step of a zero round with a single nominee. */
  const handleZeroRoundSingleToNight = () => {
    const onlyNominee = nominations.find((slot) => activePlayers.some((player) => player.slot_num === slot && player.alive));
    if (onlyNominee === undefined) return;
    saveSnapshot();
    finishZeroRoundWithSingleNominee(onlyNominee);
  };

  /** «Начать голосование» on the announcement step that precedes every voting and revote. */
  const handleStartVoting = () => {
    if (phase !== 'day_voting' || votingStage !== 'setup') return;
    saveSnapshot();
    setVotingStage('collecting');
  };

  const handleTransitionToVoting = () => {
    saveSnapshot();
    if (discipline.isNextVotingCancelled) {
      setDiscipline(resetNextVotingCancelled(discipline));
      setNightLogs((previous) => [...previous, { round: roundNumber, log: `Д${roundNumber}: голосование отменено из-за удаления игрока.` }]);
      showToast("Ближайшее голосование отменено из-за удаления", "warning");
      startNightPhase();
      return;
    }
    // A nominee who left the game (removed, 4th foul) is not on the ballot (engine audit, 2026-10-04).
    const liveNominations = nominations.filter((slot) => activePlayers.some((player) => player.slot_num === slot && player.alive));
    if (liveNominations.length === 0) return startNightPhase();
    if (roundNumber === 1 && liveNominations.length === 1) {
      if (trainingRoles) return finishZeroRoundWithSingleNominee(liveNominations[0]);
      // No voting happens, but the judge still announces it: the announcement step says so and leads to the night.
      setVotingRounds([]);
      setActiveVotingRoundIndex(0);
      setVotes({});
      setVotesByPlayer({});
      setCurrentVotingNomineeIndex(0);
      setTableLeaveVotesInput(null);
      setVotingStage('setup');
      setPhase('day_voting');
      return;
    }
    const eligibleSeats = activePlayers.filter((p) => p.alive).map((p) => p.slot_num);
    const eligible = eligibleSeats.length;
    const explicit = getExplicitVoteCounts(liveNominations, {}, eligibleSeats);
    const initialRound: VotingRound = {
      round_number: 1,
      is_revote: false,
      nominated_seats: [...liveNominations],
      vote_counts: explicit,
      day_number: liveRoundToTournamentDay(roundNumber),
      eligible_voters: eligible,
      parent_round_number: null,
      outcome: 'pending',
      eliminated_seats: [],
      table_leave_votes: null,
    };
    setVotingRounds([initialRound]);
    setActiveVotingRoundIndex(0);
    setVotes(explicit);
    setVotesByPlayer({});
    setCurrentVotingNomineeIndex(0);
    setVotingStage(trainingRoles ? 'collecting' : 'setup');
    setTableLeaveVotesInput(null);
    setPhase('day_voting');
  };

  const handleResolveVoting = () => {
    const current = votingRounds[activeVotingRoundIndex];
    if (!current) return;
    const result = determineVotingResult(current);
    if (result.outcome === 'pending') return showToast(result.description, 'warning');
    saveSnapshot();
    setVotingStage('round_result');
  };

  const openBestMoveProtocol = (source: BestMoveSource, slot: number, initialSeats: number[] = []) => {
    setActiveBestMoveSource(source);
    setActiveBestMoveSlot(slot);
    setPendingBestMoveSeats([...initialSeats]);
  };

  const beginVotingFarewell = (queue: number[], index = 0) => {
    if (!queue.length || index >= queue.length) {
      setVotingFarewellQueue([]);
      setVotingFarewellIndex(0);
      setActiveSpeakerSlot(null);
      setCustomTimerLabel(null);
      setIsTimerRunning(false);
      startNightPhase();
      return;
    }
    const slot = queue[index];
    setVotingFarewellQueue(queue);
    setVotingFarewellIndex(index);
    setVotingStage('resolved');
    setActiveSpeakerSlot(slot);
    setCustomTimerLabel(`Прощальная речь #${slot}`);
    setTimerMax(60);
    setTimeLeft(60);
    setIsTimerRunning(true);
  };

  const advanceVotingFarewell = () => {
    const willSlot = votingFarewellQueue[votingFarewellIndex];
    if (votingWillEnabled && willSlot !== undefined && votingWill === null) {
      setVotingWill({ slot: willSlot, value: readStoredDeathProtocols()[willSlot] || emptyDeathProtocolSelection() });
      return;
    }
    proceedVotingFarewell();
  };
  const confirmVotingWill = () => {
    if (!votingWill) return;
    storeDeathProtocol(votingWill.slot, normalizeDeathProtocolSelection(votingWill.value));
    setVotingWill(null);
    proceedVotingFarewell();
  };
  const proceedVotingFarewell = () => {
    saveSnapshot();
    const nextIndex = votingFarewellIndex + 1;
    if (nextIndex < votingFarewellQueue.length) {
      beginVotingFarewell(votingFarewellQueue, nextIndex);
      return;
    }
    setVotingFarewellQueue([]);
    setVotingFarewellIndex(0);
    setActiveSpeakerSlot(null);
    setCustomTimerLabel(null);
    setIsTimerRunning(false);
    startNightPhase();
  };

  const handleConfirmSingleElimination = (slot: number) => {
    const current = votingRounds[activeVotingRoundIndex];
    if (!current) return;
    saveSnapshot();
    const exitReason: NonNullable<ActivePlayerState['exit_reason']> = votedOutExitReason(current.day_number);
    eliminatePlayer(slot, `Голосование (${circleNameByTableSize(roundNumber - 1, activePlayers.filter((p) => p.alive).length)})`, exitReason);
    setVotingRounds((previous) => previous.map((round, index) => index === activeVotingRoundIndex
      ? { ...round, outcome: 'single_eliminated', eliminated_seats: [slot] }
      : round));

    const farewellQueue = buildVotingFarewellQueue([slot], current.nominated_seats);
    const zeroRoundSlot = getSingularZeroRoundElimination(current.day_number ?? -1, [slot]);
    if (zeroRoundSlot !== null && protocolMarkers.zeroRoundVotedSlot === null) {
      const next = registerZeroRoundVoted(protocolMarkers, zeroRoundSlot);
      setProtocolMarkers(next);
      setVotingFarewellQueue(farewellQueue);
      setVotingFarewellIndex(0);
      setActiveSpeakerSlot(null);
      setCustomTimerLabel(null);
      setIsTimerRunning(false);
      openBestMoveProtocol('zero_round_voted', zeroRoundSlot);
    } else {
      beginVotingFarewell(farewellQueue);
    }

    setNightLogs((previous) => [...previous, { round: roundNumber, log: `Д${roundNumber}: заголосован игрок #${slot}; перед ночью — прощальная минута.` }]);
    setVotingStage('resolved');
  };

  /** Club rule: the split was broken in the zero round. The player stays, speaks 30 more seconds, then the night. */
  const handleClubZeroRoundBreak = (slot: number) => {
    const current = votingRounds[activeVotingRoundIndex];
    if (!current) return;
    saveSnapshot();
    setVotingRounds((previous) => previous.map((round, index) => index === activeVotingRoundIndex
      ? { ...round, outcome: 'no_elimination', eliminated_seats: [] }
      : round));
    setNightLogs((previous) => [...previous, { round: roundNumber, log: `Д${roundNumber}: попил сломан в #${slot}; клубная настройка — остаётся за столом, доп. речь ${CLUB_ZERO_ROUND_BREAK_SPEECH_SECONDS} сек, без ЛХ.` }]);
    setVotingStage('resolved');
    setBreakSpeechSlot(slot);
    setActiveSpeakerSlot(slot);
    setCustomTimerLabel(`Доп. речь #${slot}`);
    setTimerMax(CLUB_ZERO_ROUND_BREAK_SPEECH_SECONDS);
    setTimeLeft(CLUB_ZERO_ROUND_BREAK_SPEECH_SECONDS);
    setIsTimerRunning(true);
  };

  const handleSetZeroRoundBreaker = (slot: number | null) => {
    if ((protocolMarkers.zeroRoundBreakerSlot ?? null) === slot) return;
    saveSnapshot();
    setProtocolMarkers((previous) => setZeroRoundBreaker(previous, slot));
  };

  // «Сломал попил красным» (owner, 2026-11-01): a tag for a red who broke a split on this circle; −20 Elo in the club blank.
  const handleSetSplitBreakTag = (slot: number | null) => {
    if ((protocolMarkers.splitBreakTags?.[String(roundNumber)] ?? null) === slot) return;
    saveSnapshot();
    setProtocolMarkers((previous) => setSplitBreakTag(previous, roundNumber, slot));
  };

  const finishBreakSpeech = () => {
    saveSnapshot();
    setBreakSpeechSlot(null);
    setCustomTimerLabel(null);
    startNightPhase();
  };

  const handleGoToRevoteSpeeches = (winners: number[]) => {
    if (!winners.length) return;
    setVotingRounds((previous) => previous.map((round, index) => index === activeVotingRoundIndex ? { ...round, outcome: 'tie_revote' } : round));
    setVotingStage('revote_speeches');
    setRevoteSpeakerIndex(0);
    handleStartTimer(winners[0], 30);
  };

  const handleLaunchNextRevote = (winners: number[]) => {
    const current = votingRounds[activeVotingRoundIndex];
    if (!current || !winners.length) return;
    saveSnapshot();
    const child = createNextRevoteRound({ ...current, outcome: 'tie_revote' }, winners);
    child.round_number = votingRounds.length + 1;
    const eligibleSeats = activePlayers.filter((p) => p.alive).map((p) => p.slot_num);
    child.vote_counts = getExplicitVoteCounts(child.nominated_seats, {}, eligibleSeats);
    setPreviousRoundVotes({ roundIndex: votingRounds.length, votes: { ...votesByPlayer } });
    setVotingRounds((previous) => [...previous, child]);
    setActiveVotingRoundIndex(votingRounds.length);
    setVotes(child.vote_counts);
    setVotesByPlayer({});
    setCurrentVotingNomineeIndex(0);
    setRevoteSpeakerIndex(0);
    setTableLeaveVotesInput(null);
    setVotingStage(trainingRoles ? 'collecting' : 'setup');
    setActiveSpeakerSlot(null);
    setIsTimerRunning(false);
  };

  const handleConfirmAutoNoElimination = () => {
    saveSnapshot();
    setVotingStage('resolved');
    setNightLogs((previous) => [...previous, { round: roundNumber, log: `Д${roundNumber}: повторная ничья более половины стола — никто не покидает стол.` }]);
    startNightPhase();
  };

  const handleConfirmTableDecision = (tableVotes: number, winners: number[]) => {
    const current = votingRounds[activeVotingRoundIndex];
    if (!current) return;
    const eligible = current.eligible_voters ?? activePlayers.filter((p) => p.alive).length;
    const votesCount = Math.max(0, Math.min(eligible, tableVotes));
    const updated: VotingRound = { ...current, table_leave_votes: votesCount };
    const result = determineVotingResult(updated);
    if (result.outcome !== 'requires_table_decision' || !result.resolvedOutcome) return showToast('Не удалось определить решение стола', 'error');
    saveSnapshot();
    setVotingRounds((previous) => previous.map((round, index) => index === activeVotingRoundIndex ? {
      ...updated,
      outcome: result.resolvedOutcome,
      eliminated_seats: [...result.eliminatedSeats],
    } : round));

    if (result.resolvedOutcome === 'all_tied_eliminated') {
      const exitReason: NonNullable<ActivePlayerState['exit_reason']> = votedOutExitReason(current.day_number);
      result.eliminatedSeats.forEach((slot) => eliminatePlayer(slot, `Решение стола (${circleNameByTableSize(roundNumber - 1, activePlayers.filter((p) => p.alive).length)})`, exitReason));
      const farewellQueue = buildVotingFarewellQueue(result.eliminatedSeats, current.nominated_seats);
      setNightLogs((previous) => [...previous, { round: roundNumber, log: `Д${roundNumber}: ${votesCount}/${eligible} за уход; спорные ${winners.map((s) => `#${s}`).join(', ')} заголосованы. Прощальные минуты: ${farewellQueue.map((s) => `#${s}`).join(', ')}.` }]);
      setVotingStage('resolved');
      beginVotingFarewell(farewellQueue);
      return;
    }

    setNightLogs((previous) => [...previous, { round: roundNumber, log: `Д${roundNumber}: ${votesCount}/${eligible} за уход; большинство не набрано, все остаются.` }]);
    setVotingStage('resolved');
    startNightPhase();
  };

  const startNightPhase = () => {
    setBreakSpeechSlot(null);
    // A farewell queue left over from a voting that ended early must not keep blocking the winner check.
    setVotingFarewellQueue([]);
    setVotingFarewellIndex(0);
    setNominations([]);
    setNominationsMap({});
    setVotingRounds([]);
    setVotes({});
    setVotesByPlayer({});
    setVotingStage('setup');
    setCurrentVotingNomineeIndex(0);
    setActiveSpeakerSlot(null);
    setActionPlayerSlot(null);
    setIsTimerRunning(false);
    setActivePlayers((previous) => previous.map((p) => ({ ...p, nominated_this_round: false, has_spoken_this_round: false, mute_this_round: false })));
    setPhase('night');
    setNightMusicState('pending');
    setNightSubPhase('intro');
    setPostNightStage('none');
    setBestMoveDeadlineMs(null);
    setShotPlayerSlot(null);
    setNightMiss(null);
    setDonCheckSlot(null);
    setDonCheckResult(null);
    setSheriffCheckSlot(null);
    setSheriffCheckResult(null);
    setCustomTimerLabel('Запуск ночи');
    setTimerMax(NIGHT_PHASE_SECONDS);
    setTimeLeft(NIGHT_PHASE_SECONDS);
  };

  const getNightTarget = () => findNightTarget(activePlayers, shotPlayerSlot);

  const targetCanGiveFirstKilledBestMove = () => canNightTargetGiveFirstKilledBestMove(
    getNightTarget(),
    protocolMarkers.firstKilledSlot,
    roundNumber,
  );

  const withPrivateScreenCleared=(action:()=>void)=>{
    if(!tableDisplay?.paired||phase!=='night'||(nightSubPhase!=='don'&&nightSubPhase!=='sheriff')){action();return;}
    if(tableTransition.current)return;tableTransition.current=true;
    void tableDisplay.ensureBlank().then(action).finally(()=>{tableTransition.current=false;});
  };
  const handleStartFirstKilledBestMove = () => withPrivateScreenCleared(() => {
    const target = getNightTarget();
    if (!target || !targetCanGiveFirstKilledBestMove()) {
      setBestMoveDeadlineMs(null);
      setNightSubPhase('morning');
      setCustomTimerLabel(null);
      setIsTimerRunning(false);
      return;
    }

    saveSnapshot();
    let nextMarkers = protocolMarkers;
    if (nextMarkers.firstKilledSlot === null) {
      nextMarkers = registerFirstKilled(nextMarkers, target.slot_num);
      setProtocolMarkers(nextMarkers);
    }

    setActivePlayers((previous) => previous.map((p) => p.slot_num === target.slot_num ? { ...p, is_pu: true } : p));
    setBestMoveDeadlineMs(null);
    setNightSubPhase('best_move');
    setCustomTimerLabel(null);
    setIsTimerRunning(false);
    const savedSeats = savedBestMoveSeats(nextMarkers, 'first_killed', target.slot_num);
    openBestMoveProtocol('first_killed', target.slot_num, savedSeats);
  });

  const handleAdvanceNightSubPhase = (sub: NightSubPhase) => withPrivateScreenCleared(() => {
    saveSnapshot();
    setNightSubPhase(sub);
    if (sub !== 'best_move') setBestMoveDeadlineMs(null);
    const labels: Partial<Record<NightSubPhase, string>> = {
      intro: 'Запуск ночи', shooting: 'Стрельба мафии', don: 'Проверка Дона', sheriff: 'Проверка Шерифа', morning: 'Итоги ночи',
    };
    if (sub === 'morning' || sub === 'best_move') {
      setCustomTimerLabel(null);
      setIsTimerRunning(false);
      return;
    }
    setCustomTimerLabel(labels[sub] || null);
    setTimerMax(NIGHT_PHASE_SECONDS);
    setTimeLeft(NIGHT_PHASE_SECONDS);
    setIsTimerRunning(true);
  });

  const applyNightToDayTransition = () => {
    const nextStarter = getNextDayStarterSlot(activePlayers, dayStarterSlot);
    if (nextStarter !== null) setDayStarterSlot(nextStarter);
    setRoundNumber((value) => value + 1);
    setPhase('day_speeches');
    setNightSubPhase('intro');
    setPostNightStage('none');
    setBestMoveDeadlineMs(null);
    setCustomTimerLabel(null);
    setActiveSpeakerSlot(null);
    setActionPlayerSlot(null);
    setIsTimerRunning(false);
    setShotPlayerSlot(null);
    setNightMiss(null);
    setDonCheckSlot(null);
    setDonCheckResult(null);
    setSheriffCheckSlot(null);
    setSheriffCheckResult(null);
  };

  const finishNightToDay = () => {
    saveSnapshot();
    applyNightToDayTransition();
  };

  const startFarewellSpeech = (slot: number) => {
    setBestMoveDeadlineMs(null);
    setPostNightStage('farewell');
    setActiveSpeakerSlot(slot);
    setCustomTimerLabel(`Прощальная речь #${slot}`);
    setTimerMax(60);
    setTimeLeft(60);
    setIsTimerRunning(true);
  };

  const startDeathProtocol = () => {
    if (shotPlayerSlot === null) return finishNightToDay();
    saveSnapshot();
    setPostNightStage('death_protocol');
    setActiveSpeakerSlot(shotPlayerSlot);
    setCustomTimerLabel(`Протокол убитого #${shotPlayerSlot}`);
    setTimerMax(15);
    setTimeLeft(15);
    setIsTimerRunning(true);
  };

  const handleResolveNight = () => {
    saveSnapshot();
    const logs: string[] = [];
    let killedSlot: number | null = null;

    if (shotPlayerSlot) {
      const target = getNightTarget();
      if (target?.alive) {
        killedSlot = shotPlayerSlot;
        eliminatePlayer(shotPlayerSlot, `Убит ночью (Ночь ${roundNumber})`, 'killed');
        logs.push(`Н${roundNumber}: выстрел в #${shotPlayerSlot} — убит.`);
        if (protocolMarkers.firstKilledSlot === null && canRegisterFirstKilled(roundNumber, target.role, true)) {
          const nextMarkers = registerFirstKilled(protocolMarkers, shotPlayerSlot);
          setProtocolMarkers(nextMarkers);
          setActivePlayers((previous) => previous.map((p) => p.slot_num === shotPlayerSlot ? { ...p, is_pu: true } : p));
        }
      } else logs.push(`Н${roundNumber}: выстрел в #${shotPlayerSlot} — промах.`);
    } else logs.push(`Н${roundNumber}: промах мафии.`);

    if (donCheckSlot) logs.push(`Дон: #${donCheckSlot} — ${donCheckResult ? 'Шериф' : 'не Шериф'}.`);
    if (sheriffCheckSlot) logs.push(`Шериф: #${sheriffCheckSlot} — ${sheriffCheckResult || '—'}.`);
    setNightLogs((previous) => [...previous, { round: roundNumber, log: logs.join(' ') }]);

    if (killedSlot !== null) {
      if(tableDisplay?.paired)void tableDisplay.send({kind:'cue',cue:'killed',seat:killedSlot});
      startFarewellSpeech(killedSlot);
      return;
    }
    if(tableDisplay?.paired)void tableDisplay.send({kind:'cue',cue:'miss'});
    applyNightToDayTransition();
  };

  const isFarewellSpeechActive = () => activeSpeakerSlot !== null && (
    (phase === 'night' && postNightStage === 'farewell') ||
    (phase === 'day_voting' && (votingFarewellQueue.length > 0 || breakSpeechSlot !== null))
  );

  const handleSeatClick = (slot: number) => {
    const player = activePlayers.find((p) => p.slot_num === slot);
    if (!player) return;
    if (isFarewellSpeechActive()) {
      setActionPlayerSlot(slot);
      return;
    }
    // «Поднять / оставить»: a tap — or its digit on the keyboard — marks the player voting «поднять» (owner, 2026-11-15).
    if (phase === 'day_voting' && getTableDecisionSelectionSnapshot().key !== null && tableDecisionSelectionLive.active) {
      if (player.alive) { saveSnapshot(); toggleTableDecisionVoter(slot); }
      return;
    }
    if (phase === 'night') {
      if (postNightStage !== 'none') return;
      // Only the shot needs a living player: the Don and the Sheriff may check a player who has already left the table (owner, 2026-11-07).
      if (nightSubPhase === 'shooting') {
        if (!player.alive) return;
        saveSnapshot();
        setNightMiss(null);
        setShotPlayerSlot((value) => toggleNightShotTarget(value, slot));
        return;
      }
      if (nightSubPhase === 'don') {
        if (!donAtTable(activePlayers) || donCheckSlot === slot) return;
        saveSnapshot();
        setDonCheckSlot(slot);
        const result=getDonCheckResult(player);setDonCheckResult(result);
        if(tableDisplay?.paired&&timeLeft>0)void tableDisplay.send({kind:'check',checker:'don',seat:slot,positive:result,seconds:Math.min(NIGHT_PHASE_SECONDS,timeLeft)});
        return;
      }
      if (nightSubPhase === 'sheriff') {
        if (!sheriffAtTable(activePlayers) || sheriffCheckSlot === slot) return;
        saveSnapshot();
        setSheriffCheckSlot(slot);
        const result=getSheriffCheckResult(player);setSheriffCheckResult(result);
        if(tableDisplay?.paired&&timeLeft>0)void tableDisplay.send({kind:'check',checker:'sheriff',seat:slot,positive:result==='ЧЁРНЫЙ!',seconds:Math.min(NIGHT_PHASE_SECONDS,timeLeft)});
        return;
      }
      return;
    }
    if (phase === 'day_voting' && votingStage === 'collecting') {
      handleInteractiveVoteToggle(slot);
      return;
    }
    setActionPlayerSlot(slot);
  };

  const getNextStepInfo = () => {
    if (phase === 'setup') return { label: 'Запустить игру', onClick: validateSetupAndStart };
    if (phase === 'zero_night') {
      if (!zeroNightSubPhase) return { label: 'Договорка · 75с', onClick: () => handleStartZeroNightTimer('agreement') };
      if (zeroNightSubPhase === 'agreement') return { label: 'Вызов шерифа · 10с', onClick: () => handleStartZeroNightTimer('sheriff') };
      if (zeroNightSubPhase === 'sheriff') return { label: 'Посадка · 40с', onClick: () => handleStartZeroNightTimer('seating') };
      return { label: 'Разбудить город', onClick: () => { if(tableDisplay?.paired)void tableDisplay.send({kind:'cue',cue:'morning'}); saveSnapshot(); setZeroNightMusicState('pending'); setPhase('day_speeches'); setCustomTimerLabel(null); setIsTimerRunning(false); } };
    }
    if (phase === 'day_speeches') {
      if (activeSpeakerSlot) return { label: `Завершить речь #${activeSpeakerSlot}`, onClick: () => markPlayerSpoken(activeSpeakerSlot) };
      if (nextSpeaker) return { label: `Речь #${nextSpeaker.slot_num}`, onClick: handleStartNextSpeaker };
      return { label: 'К голосованию', onClick: handleTransitionToVoting };
    }
    if (phase === 'day_voting') {
      if (breakSpeechSlot !== null) return { label: 'К ночи', onClick: finishBreakSpeech };
      if (votingFarewellQueue.length > 0 && activeSpeakerSlot !== null) {
        const hasNext = votingFarewellIndex + 1 < votingFarewellQueue.length;
        const nextSlot = votingFarewellQueue[votingFarewellIndex + 1];
        return {
          label: hasNext ? `Прощальная #${nextSlot}` : 'Завершить прощальные',
          onClick: advanceVotingFarewell,
        };
      }
      return null;
    }
    if (phase === 'night') {
      if (postNightStage === 'farewell') return { label: 'Протокол убитого · 15с', onClick: startDeathProtocol };
      if (postNightStage === 'death_protocol') {
        const winnerAfterNight = determineLiveWinner(activePlayers);
        if (winnerAfterNight) {
          return { label: 'Завершить игру', onClick: () => handleEndGameWithWinner(winnerAfterNight) };
        }
        return { label: 'К дневным речам', onClick: finishNightToDay };
      }
      if (nightSubPhase === 'intro') return { label: 'Стрельба мафии', onClick: () => handleAdvanceNightSubPhase('shooting') };
      if (nightSubPhase === 'shooting') return { label: 'Проверка Дона', onClick: () => (shotPlayerSlot ? handleAdvanceNightSubPhase('don') : setNightPrompt('miss')) };
      if (nightSubPhase === 'don') return { label: 'Проверка Шерифа', onClick: () => (donAtTable(activePlayers) && !donCheckSlot && !donFoundSheriffEarlier(nightLogs) ? setNightPrompt('don') : handleAdvanceNightSubPhase('sheriff')) };
      if (nightSubPhase === 'sheriff') {
        const askSheriff = sheriffAtTable(activePlayers) && !sheriffCheckSlot;
        if (targetCanGiveFirstKilledBestMove()) return { label: 'ЛХ первого убитого', onClick: () => (askSheriff ? setNightPrompt('sheriff') : handleStartFirstKilledBestMove()) };
        return { label: 'Итоги ночи', onClick: () => (askSheriff ? setNightPrompt('sheriff') : handleAdvanceNightSubPhase('morning')) };
      }
      if (nightSubPhase === 'best_move') return null;
      if (nightSubPhase === 'morning') return { label: 'Зафиксировать ночь', onClick: handleResolveNight };
    }
    return null;
  };

  // The death-protocol overlay (a separate screen over the engine) confirms the protocol and then has to move the
  // engine on. It normally presses the engine's own button; when it cannot find that button it asks the engine
  // directly, so a lone black player who shot himself can never leave the game stuck on the protocol screen.
  const advanceAfterDeathProtocolRef = useRef<() => void>(() => undefined);
  advanceAfterDeathProtocolRef.current = () => {
    if (phase !== 'night' || postNightStage !== 'death_protocol') return;
    const winnerAfterNight = determineLiveWinner(activePlayers);
    if (winnerAfterNight) handleEndGameWithWinner(winnerAfterNight);
    else finishNightToDay();
  };
  useEffect(() => {
    const handler = () => advanceAfterDeathProtocolRef.current();
    window.addEventListener('live-engine:advance-after-death-protocol', handler);
    return () => window.removeEventListener('live-engine:advance-after-death-protocol', handler);
  }, []);

  /** Return to the last completed day speech, not just the previous vote click.
   * The vote-entry snapshot contains the full nomination order and speaker progress. */
  const handleBackToDaySpeeches = () => {
    let fallbackIndex = -1;
    for (let index = historyStack.length - 1; index >= 0; index -= 1) {
      const snapshot = normalizeLiveSnapshotForRestore(historyStack[index]);
      if (snapshot.phase !== 'day_speeches' || snapshot.roundNumber !== roundNumber) continue;
      if (fallbackIndex < 0) fallbackIndex = index;
      // The latest *active speech*, not the "all speeches finished" screen:
      // restoring that frame lets the judge correct a missed nomination.
      if (snapshot.activeSpeakerSlot !== null) {
        restoreSnapshot(snapshot);
        setHistoryStack((current) => current.slice(0, index));
        showToast('Вернулись к последней речи перед голосованием', 'info');
        return;
      }
    }
    if (fallbackIndex >= 0) {
      restoreSnapshot(normalizeLiveSnapshotForRestore(historyStack[fallbackIndex]));
      setHistoryStack((current) => current.slice(0, fallbackIndex));
      showToast('Вернулись к речам перед голосованием', 'info');
      return;
    }
    showToast('Невозможно восстановить речи: история недоступна', 'warning');
  };

  const getPrevStepAction = () => {
    if (gameFinishedRef.current || !historyStack.length || historyStack[historyStack.length - 1].phase === 'setup') return null;
    return { label: 'Назад', onClick: handleUndoAction };
  };

  const getSeatColor = (slot: number) => {
    const colors: Record<number, string> = {
      1: 'bg-blue-600 text-white border-blue-500', 2: 'bg-amber-600 text-white border-amber-500',
      3: 'bg-yellow-500 text-slate-950 border-yellow-400', 4: 'bg-rose-600 text-white border-rose-500',
      5: 'bg-teal-600 text-white border-teal-500', 6: 'bg-cyan-600 text-white border-cyan-500',
      7: 'bg-pink-600 text-white border-pink-500', 8: 'bg-purple-600 text-white border-purple-500',
      9: 'bg-amber-800 text-white border-amber-700', 10: 'bg-lime-600 text-slate-950 border-lime-500',
    };
    return colors[slot] || 'bg-slate-700 text-white border-slate-600';
  };

  const winTeam = determineLiveWinner(activePlayers);

  const handleEndGameWithWinner = (winner: "Красные" | "Чёрные", endReason: 'normal' | 'ppk' = 'normal', ppkSlot: number | null = null) => {
    if (gameFinishedRef.current) return;
    gameFinishedRef.current = true;
    const slots: GameSlot[] = activePlayers.map((p) => ({
      slot_num: p.slot_num,
      user_id: p.user_id,
      nickname: p.nickname,
      role: GAME_ROLES[p.role].label,
      team: ENGINE_TEAM_NAMES[p.team],
      bonus_points: p.bonus_points,
      lh_points: p.lh_points,
      will_protocol_points: p.will_protocol_points,
      will_opinion_points: p.will_opinion_points,
      dc_points: p.dc_points,
      kick: p.kick,
      ppk: p.ppk || p.slot_num === ppkSlot,
      fouls: p.fouls,
      pu: p.is_pu,
      alive: p.alive,
      status_reason: p.alive ? 'Жив' : p.eliminated_phase || (p.exit_reason === 'killed' ? 'Убит' : p.exit_reason === 'removed' ? 'Удалён' : p.exit_reason?.startsWith('voted') ? 'Заголосован' : 'Вне игры'),
      base_points: 0,
      elo_change: 0,
      exit_reason: p.exit_reason,
      minor_tech_fouls: p.minor_tech_fouls || 0,
      major_tech_fouls: p.major_tech_fouls || 0,
      removal_reason: p.removal_reason || null,
    } as any));
    if (nativeJournalEnabledRef.current) {
      journalRef.current = advanceLiveEngineJournal(journalRef.current, {
        ...takeSnapshot(), activePlayers: activePlayers.map(p => ({ ...p, ppk: p.ppk || p.slot_num === ppkSlot })),
      });
    }
    removeLiveSession();
    onGameFinished({
      ...(nativeJournalEnabledRef.current && journalRef.current ? {
        protocol_evidence: journalRef.current.evidence,
        protocol_snapshot: journalRef.current.snapshot,
      } : {}),
      winning_team: winner,
      protocol_text: `Спортивная игра ФСМ. Победили ${winner}.${protocolNotes.trim() ? ` Примечания: ${protocolNotes.trim()}` : ''}`,
      slots,
      judge_id: judgeId,
      protocol_markers: protocolMarkers,
      zero_round_rule: zeroRoundRule,
      end_reason: endReason,
    } as any);
  };

  useEffect(() => {
    if (phase === 'setup' || gameFinishedRef.current) return;
    // A CRM update is committed before evaluating a winner from the corrected deal.
    if (roleAuthorityRef.current && liveRoleCorrectionEvents(activePlayers, roleAuthorityRef.current,
      { nextSeq: 1, at: '', round: roundNumber, phase }).length) return;
    const winner = determineLiveWinner(activePlayers);
    if (!winner) return;

    const requiredFinalActionInProgress =
      activeBestMoveSource !== null ||
      votingFarewellQueue.length > 0 ||
      postNightStage !== 'none';
    if (requiredFinalActionInProgress) return;

    // Ask first: a misclick that made a win condition true can still be taken back.
    setPendingWinner(winner);
  }, [activePlayers, phase, activeBestMoveSource, votingFarewellQueue.length, postNightStage]);

  // The win condition may stop being true (undo, a restored player): the question goes away with it.
  useEffect(() => {
    if (pendingWinner && !determineLiveWinner(activePlayers)) setPendingWinner(null);
  }, [pendingWinner, activePlayers]);

  const handlePpkFromMenu = (slot: number) => {
    requestDisciplineConfirmation(slot, 'ppk');
  };

  const handleEditPlayerNote = (player: ActivePlayerState, note: string) => {
    if ((player.note || '') === note.trim()) return;
    saveSnapshot();
    setActivePlayers((previous) => previous.map((item) => item.slot_num === player.slot_num ? { ...item, note: note.trim() } : item));
  };

  const handleToggleBestMoveSeat = (slot: number) => {
    setPendingBestMoveSeats((previous) => previous.includes(slot)
      ? previous.filter((value) => value !== slot)
      : previous.length < 3 ? [...previous, slot] : previous);
  };

  const handleConfirmBestMoveProtocol = () => {
    if (!activeBestMoveSource || activeBestMoveSlot === null) return;
    saveSnapshot();
    const source = activeBestMoveSource;
    const slot = activeBestMoveSlot;
    const next = setBestMove(protocolMarkers, source, pendingBestMoveSeats);
    setProtocolMarkers(next);
    setActivePlayers((previous) => previous.map((p) => p.slot_num === slot ? { ...p, best_move_guesses: [...pendingBestMoveSeats] } : p));
    setActiveBestMoveSource(null);
    setActiveBestMoveSlot(null);
    setPendingBestMoveSeats([]);
    if (source === 'zero_round_voted' && votingFarewellQueue.length > 0) {
      beginVotingFarewell(votingFarewellQueue, 0);
    } else if (phase === 'night' && nightSubPhase === 'best_move' && source === 'first_killed') {
      setBestMoveDeadlineMs(null);
      setNightSubPhase('morning');
      setCustomTimerLabel(null);
      setIsTimerRunning(false);
    }
  };

  const legacyBestMoveGuesses: number[] = [];

  const renderTable = () => (
    <div className="grid grid-cols-2 md:grid-cols-5 gap-2 md:gap-4 max-w-7xl mx-auto w-full px-1 py-1">
      {activePlayers.map((player) => player.slot_num).map((slot) => (
        <SeatCard
          key={slot}
          slotNum={slot}
          activePlayers={activePlayers}
          setActivePlayers={setActivePlayers}
          activeSpeakerSlot={activeSpeakerSlot}
          setActiveSpeakerSlot={setActiveSpeakerSlot}
          nominations={currentVotingNominees()}
          phase={phase}
          postNightStage={postNightStage}
          shotPlayerSlot={shotPlayerSlot}
          donCheckSlot={donCheckSlot}
          sheriffCheckSlot={sheriffCheckSlot}
          bestMoveGuesses={legacyBestMoveGuesses}
          hideBestMoveGlow={false}
          nominationsMap={nominationsMap}
          setNominationsMap={setNominationsMap}
          showToast={(message, type) => showToast(message, type || 'info')}
          playBeep={playBeep}
          votes={votes}
          handleAllocateVotes={handleAllocateVotes}
          showRolesOnTable={rolesAreVisible}
          shootoutNominees={[]}
          isTimerRunning={isTimerRunning}
          setIsTimerRunning={setIsTimerRunning}
          timeLeft={timeLeft}
          handleStartTimer={handleStartTimer}
          handleNominateCandidate={handleNominateCandidate}
          handleSeatClick={handleSeatClick}
          onOpenPlayerActions={setActionPlayerSlot}
          handleFoulChange={handleFoulChange}
          onRequestDirectRemoval={directRemoveFromMenu}
          markPlayerSpoken={markPlayerSpoken}
          nightSubPhase={nightSubPhase}
          roundNumber={roundNumber}
          getSeatColor={getSeatColor}
          votesByPlayer={votesByPlayer}
          currentVotingNomineeIndex={currentVotingNomineeIndex}
          isInteractiveVoting={phase === 'day_voting' && votingStage === 'collecting'}
          votingSubPhase={votingStage}
          shootoutSubPhase="disabled"
          bothLeaveVotes={[]}
        />
      ))}
      <CenterPanel {...centerPanelProps()} />
    </div>
  );

  function currentVotingNominees() {
    return phase === 'day_voting' ? (votingRounds[activeVotingRoundIndex]?.nominated_seats || nominations) : nominations;
  }

  function centerPanelProps() {
    return {
      speechExtensionAvailability: getCurrentSpeechExtensionAvailability(),
      onSpeechExtension: handleExchangeFoulsForSpeech,
      speechExtended: speechExtendedSlot !== null && speechExtendedSlot === activeSpeakerSlot,
      phase,
      roundNumber,
      nominations: currentVotingNominees(),
      activePlayers,
      nextSpeaker,
      activeSpeakerSlot,
      setActiveSpeakerSlot,
      timeLeft,
      setTimeLeft,
      zeroNightSubPhase,
      zeroNightMusicState,
      setZeroNightMusicState: (state: ZeroNightMusicState) => { if (state !== zeroNightMusicState) { saveSnapshot(); setZeroNightMusicState(state); } },
      nightMusicState,
      onNightMusicState: (state: ZeroNightMusicState) => { if (state !== nightMusicState) { saveSnapshot(); setNightMusicState(state); } },
      undoRevision,
      customTimerLabel,
      isTimerRunning,
      setIsTimerRunning,
      timerMax,
      handleAdjustTime,
      handleStartZeroNightTimer,
      donCheckSlot,
      donCheckResult,
      sheriffCheckSlot,
      sheriffCheckResult,
      votes,
      votesByPlayer,
      currentVotingNomineeIndex,
      selectVotingNomineeIndex,
      handleInteractiveAutoRemainder: handleFinalizeVote,
      canUndoLastVote,
      handleUndoLastVote,
      handleAllocateVotes,
      quickSplitAvailable,
      handleQuickSplit,
      sameSplitAvailable,
      handleSameSplit,
      handleVoteToggle: handleInteractiveVoteToggle,
      handleResolveVoting,
      nightSubPhase,
      stageView,
      shotPlayerSlot,
      bestMoveDeadlineMs,
      setBestMoveDeadlineMs,
      getPrevStepAction,
      getNextStepInfo,
      onCancel,
      handleAdvanceNightSubPhase,
      handleResolveNight,
      isMuted,
      setIsMuted,
      votingRounds,
      activeVotingRoundIndex,
      votingStage,
      setVotingStage,
      revoteSpeakerIndex,
      setRevoteSpeakerIndex,
      tableLeaveVotesInput,
      setTableLeaveVotesInput,
      handleConfirmSingleElimination,
      handleClubZeroRoundBreak,
      zeroRoundRule,
      breakSpeechSlot,
      zeroRoundBreakerSlot: protocolMarkers.zeroRoundBreakerSlot ?? null,
      onSetZeroRoundBreaker: handleSetZeroRoundBreaker,
      splitBreakTagSlot: protocolMarkers.splitBreakTags?.[String(roundNumber)] ?? null,
      onSetSplitBreakTag: handleSetSplitBreakTag,
      handleGoToRevoteSpeeches,
      handleAdvanceRevoteSpeaker,
      onBackToDaySpeeches: trainingRoles ? handleBackToDaySpeeches : undefined,
      onStartVoting: handleStartVoting,
      postNightStage,
      onZeroRoundSingleToNight: handleZeroRoundSingleToNight,
      handleLaunchNextRevote,
      handleConfirmAutoNoElimination,
      handleConfirmTableDecision,
      onToggleTableDecisionVoter: handleSeatClick,
      handleStartNextSpeaker,
    };
  }

  // Desktop keyboard control (owner, 2026-10-17). Off in the guided training, whose steps are gated one by one.
  const nightTapPhase = phase === 'night' && postNightStage === 'none'
    && (nightSubPhase === 'shooting' || nightSubPhase === 'don' || nightSubPhase === 'sheriff');
  const hotkeys = useLiveGameHotkeys({
    enabled: !trainingRoles && phase !== 'setup',
    blocked: actionPlayerSlot !== null || pendingDisciplineConfirmation !== null || pendingWinner !== null || endRevealsWinner !== null
      || activeBestMoveSource !== null || postNightStage === 'death_protocol' || revealPanelOpen || votingWill !== null,
    seats: activePlayers.map((player) => player.slot_num),
    aliveSeats: activePlayers.filter((player) => player.alive).map((player) => player.slot_num),
    tapPhase: (phase === 'day_voting' && (votingStage === 'collecting' || tableDecisionSelectionLive.active)) || nightTapPhase,
    quickSplitAvailable,
  }, {
    tapSeat: handleSeatClick,
    openPanel: setActionPlayerSlot,
    expose: handleNominateCandidate,
    foul: addRegularFoulFromMenu,
    removeFoul: removeRegularFoul,
    techFoul: addTechFoulFromMenu,
    reveal: handleRevealFromMenu,
    openReveals: () => setRevealPanelOpen(true),
    undo: handleUndoAction,
    eraseLastVote,
    quickSplit: handleQuickSplit,
    toast: (message) => showToast(message, 'info'),
  });

  const actionPlayer = actionPlayerSlot === null ? null : activePlayers.find((p) => p.slot_num === actionPlayerSlot) || null;
  const farewellActionOpen = isFarewellSpeechActive() && actionPlayerSlot !== null;
  const actionDiscipline = actionPlayerSlot === null ? null : discipline.players[String(actionPlayerSlot)] || null;
  const nominationBlockedBySpeaker = Boolean(
    actionPlayerSlot !== null &&
    activeSpeakerSlot &&
    !nominations.includes(actionPlayerSlot) &&
    Object.values(nominationsMap).includes(activeSpeakerSlot)
  );
  const pendingConfirmationPlayer = pendingDisciplineConfirmation === null
    ? null
    : activePlayers.find((player) => player.slot_num === pendingDisciplineConfirmation.slot) || null;
  const bestMovePlayerNickname = activeBestMoveSlot === null
    ? ''
    : activePlayers.find((player) => player.slot_num === activeBestMoveSlot)?.nickname || 'Игрок';
  return (
    <div ref={liveWorkSurfaceRef} data-phase={phase} className="space-y-4 sm:space-y-6 max-w-7xl mx-auto px-2 sm:px-4 pb-32 sm:pb-24 select-none">
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{undoRevision > 0 ? <span key={undoRevision}>Последнее действие отменено</span> : null}</span>
      <LiveGameHotkeyLayer
        cursor={hotkeys.cursor}
        cursorName={hotkeys.cursor === null ? '' : activePlayers.find((player) => player.slot_num === hotkeys.cursor)?.nickname || ''}
        split={hotkeys.split}
        helpOpen={hotkeys.helpOpen}
        onCloseHelp={hotkeys.closeHelp}
      />
      {votingWill ? (
        <EveningDeathProtocolOverlay
          killedSlot={votingWill.slot}
          killedName={activePlayers.find((player) => player.slot_num === votingWill.slot)?.nickname || `Игрок ${votingWill.slot}`}
          heading="Завещание"
          value={votingWill.value}
          onChange={(value) => setVotingWill((current) => (current ? { ...current, value } : current))}
          onConfirm={confirmVotingWill}
          onBack={() => setVotingWill(null)}
          confirmLabel="Сохранить → дальше"
          backLabel="← Прощальная речь"
          tableSize={activePlayers.length}
        />
      ) : null}
      <WinnerConfirmationOverlay
        winner={pendingWinner}
        canUndo={historyStack.length > 0}
        onUndo={() => { setPendingWinner(null); handleUndoAction(); }}
        onConfirm={() => { const winner = pendingWinner; setPendingWinner(null); if (winner) { if (trainingRoles) handleEndGameWithWinner(winner); else setEndRevealsWinner(winner); } }}
      />
      {endRevealsWinner ? (
        <EndGameRevealsOverlay
          blacks={activePlayers.filter((player) => player.role === 'don' || player.role === 'mafia').map((player) => player.slot_num)}
          nicknameOf={(seat) => activePlayers.find((player) => player.slot_num === seat)?.nickname || ''}
          roleLabelOf={(seat) => (activePlayers.find((player) => player.slot_num === seat)?.role === 'don' ? 'Дон' : 'Мафия')}
          seats={activePlayers.map((player) => player.slot_num)}
          reveals={reveals}
          onReveal={handleAddReveal}
          onRemoveReveal={handleRemoveReveal}
          onSetCheck={handleSetAnnouncedCheck}
          onRemoveCheck={handleRemoveAnnouncedCheck}
          onDone={() => { const winner = endRevealsWinner; setEndRevealsWinner(null); if (winner) handleEndGameWithWinner(winner); }}
        />
      ) : null}
      <DisciplineConfirmationOverlay
        pending={pendingDisciplineConfirmation}
        player={pendingConfirmationPlayer}
        onCancel={() => setPendingDisciplineConfirmation(null)}
        onConfirm={confirmPendingDisciplineAction}
      />
      {nightPrompt ? (
        <NightPrompt
          kind={nightPrompt}
          blacks={blacksAtTable(activePlayers)}
          onChoose={() => setNightPrompt(null)}
          onMiss={(reason, seats) => { setNightMiss({ reason, seats }); setNightPrompt(null); handleAdvanceNightSubPhase('don'); }}
          onContinue={() => {
            const next = nightPrompt;
            setNightPrompt(null);
            if (next === 'don') handleAdvanceNightSubPhase('sheriff');
            else if (targetCanGiveFirstKilledBestMove()) handleStartFirstKilledBestMove();
            else handleAdvanceNightSubPhase('morning');
          }}
        />
      ) : null}
      <PlayerActionOverlay
        player={actionPlayer}
        mode={farewellActionOpen && actionPlayer?.alive === false ? 'farewell' : 'standard'}
        disciplinePlayer={actionDiscipline}
        activeSpeakerSlot={activeSpeakerSlot}
        nominations={phase === 'day_speeches' ? nominations : []}
        nominationBlockedBySpeaker={phase !== 'day_speeches' || nominationBlockedBySpeaker}
        onClose={() => setActionPlayerSlot(null)}
        onAddRegularFoul={addRegularFoulFromMenu}
        onRemoveRegularFoul={removeRegularFoul}
        onAddTechFoul={addTechFoulFromMenu}
        onRemoveTechFoul={removeTechFoulFromMenu}
        onToggleNomination={handleNominateCandidate}
        onDirectRemove={directRemoveFromMenu}
        onPpk={handlePpkFromMenu}
        onEditNote={handleEditPlayerNote}
        onRestorePlayer={restorePlayer}
        reveal={actionPlayerSlot === null ? null : reveals.find((item) => item.seat === actionPlayerSlot) ?? null}
        seats={activePlayers.map((player) => player.slot_num)}
        eloTags={actionPlayerSlot === null ? [] : (protocolMarkers.eloTags || []).filter((item) => item.seat === actionPlayerSlot && (item.tag === 'killed_sheriff_zero' ? item.round === 1 : item.round === roundNumber)).map((item) => item.tag)}
        onToggleEloTag={(slot, tag) => { saveSnapshot(); setProtocolMarkers((previous) => toggleEloTag(previous, tag, tag === 'killed_sheriff_zero' ? 1 : roundNumber, slot)); }}
        onReveal={handleAddReveal}
        onRemoveReveal={handleRemoveReveal}
        onSetAnnouncedCheck={handleSetAnnouncedCheck}
        onRemoveAnnouncedCheck={handleRemoveAnnouncedCheck}
        showRole={rolesAreVisible}
      />
      <BestMoveProtocolOverlay
        source={activeBestMoveSource}
        slot={activeBestMoveSlot}
        nickname={bestMovePlayerNickname}
        tableSize={activePlayers.length}
        pendingSeats={pendingBestMoveSeats}
        training={Boolean(trainingRoles)}
        onToggleSeat={handleToggleBestMoveSeat}
        onReset={() => setPendingBestMoveSeats([])}
        onBack={handleUndoAction}
        onConfirm={handleConfirmBestMoveProtocol}
      />
      <LiveGameToast toast={toast} />
      <RestorableSessionBanner
        visible={phase === 'setup' && Boolean(restorableSession)}
        savedAt={restorableSession?.savedAt}
        onRestore={handleRestoreSession}
        onDiscard={handleDiscardSavedSession}
      />

      {phase === 'setup' ? (
        <SetupPhase
          players={players}
          judgeId={judgeId}
          setJudgeId={setJudgeId}
          activePlayers={activePlayers}
          handleAutoFillSetupPlayers={handleAutoFillSetupPlayers}
          handleAutoFillSetupRoles={handleAutoFillSetupRoles}
          handleSelectSetupPlayer={handleSelectSetupPlayer}
          handleSelectSetupRole={handleSelectSetupRole}
          validateSetupAndStart={validateSetupAndStart}
          trainingRoles={trainingRoles}
          onCancel={onCancel}
          zeroRoundRule={zeroRoundRule}
          onZeroRoundRuleChange={setZeroRoundRule}
        />
      ) : (
        <div className="space-y-4">
          {revealPanelOpen ? (
            <RevealPanel
              players={activePlayers}
              reveals={reveals}
              rolesVisible={rolesAreVisible}
              onAddReveal={handleAddReveal}
              onRemoveReveal={handleRemoveReveal}
              onSetCheck={handleSetAnnouncedCheck}
              onRemoveCheck={handleRemoveAnnouncedCheck}
              onClose={() => setRevealPanelOpen(false)}
            />
          ) : null}

          {stageView ? <NightStageStrip view={stageView} /> : null}

          {renderTable()}

          <EventsPanel
            phase={phase}
            nightLogs={nightLogs}
            protocolNotes={protocolNotes}
            setProtocolNotes={setProtocolNotes}
            activePlayers={activePlayers}
            winTeam={winTeam}
            handleEndGameWithWinner={handleEndGameWithWinner}
            onUndoLastLog={() => setNightLogs((previous) => previous.slice(0, -1))}
          />
        </div>
      )}
    </div>
  );
}
