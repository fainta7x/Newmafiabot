import { TableDisplayProvider } from '../src/components/game/TableDisplayContext.tsx';
import { TableDisplayControls } from '../src/components/game/TableDisplayControls.tsx';
import { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import JudgeGameMusicController from '../src/components/JudgeGameMusicController.tsx';
import LiveGameEngine from '../src/components/LiveGameEngine.tsx';
import { EveningDeathProtocolBridge } from '../src/components/crm/EveningDeathProtocolOverlay.tsx';
import JudgeTestGameModal, { buildTestGame } from '../src/components/player/JudgeTestGameModal.tsx';
import FreeGameCRM from '../src/components/crm/FreeGameCRM.tsx';
import { EveningLiveGameModal } from '../src/components/crm/EveningLiveGameModal.tsx';
import { TEST_GAME_ID } from '../src/lib/testGameSandbox.ts';
import { TRAINING_PEOPLE } from '../src/lib/judgeTrainingSetup.ts';
import AppErrorBoundary from '../src/components/ui/AppErrorBoundary.tsx';
import { createInitialGameDiscipline } from '../src/lib/gameDiscipline.ts';
import { createEmptyLiveProtocolMarkers } from '../src/lib/gameProtocolCore.ts';
import './appStyles.ts';

const AUDIT_MODE = new URLSearchParams(window.location.search).get('mode') === 'audit';
const REMOTE_NIGHT_MODE = new URLSearchParams(window.location.search).get('mode') === 'remote-night';
const RECOVERY_MODE = new URLSearchParams(window.location.search).get('mode') === 'recovery';
/** «Игра без вечера» in the CRM (owner, 2026-11-18). */
const FREE_MODE = new URLSearchParams(window.location.search).get('mode') === 'free';
// ?parked=1: a free game left unfinished, for the layout audit of «Продолжить игру».
if (FREE_MODE && new URLSearchParams(window.location.search).get('parked') === '1') {
  try {
    localStorage.setItem('free-game:parked:v1', JSON.stringify({ judge: 'Ведущий с очень длинным ником', parkedAt: new Date().toISOString(),
      lineup: ['Очень длинный никнейм игрока клуба', 'Боря', 'Вика', 'Гена', 'Даша', 'Егор', 'Жора', 'Зоя', 'Илья', 'Катя'], keys: { '': '{"phase":"night"}' } }));
  } catch { /* preview only */ }
}
const TRAINING_MODE = new URLSearchParams(window.location.search).get('mode') === 'training';
const TRAINING_FINISH_MODE = new URLSearchParams(window.location.search).get('mode') === 'training-finish';
/** A zero-round vote where the split was broken into #2 (six against four); `zeroRule` picks the game setting. */
const ZERO_ROUND_RULE = new URLSearchParams(window.location.search).get('zeroRule');

const buildRecoveryPlayers = () => {
  const roles = ['Мирный', 'Мафия', 'Мирный', 'Шериф', 'Мирный', 'Мафия', 'Мирный', 'Дон', 'Мирный', 'Мирный'] as const;
  return roles.map((role, index) => {
    const slot = index + 1;
    const black = role === 'Мафия' || role === 'Дон';
    return {
      slot_num: slot,
      user_id: slot,
      nickname: `Игрок ${slot}`,
      role,
      team: black ? 'Чёрные' as const : 'Красные' as const,
      fouls: 0,
      minor_tech_fouls: 0,
      major_tech_fouls: 0,
      removal_reason: null,
      alive: true,
      nominated_this_round: false,
      has_spoken_this_round: AUDIT_MODE || slot === 2,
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
      exit_reason: 'alive' as const,
    };
  });
};

const seedRecoverySession = () => {
  const activePlayers = buildRecoveryPlayers();
  const discipline = createInitialGameDiscipline(activePlayers.map((player) => ({
    id: String(player.slot_num),
    team: player.team === 'Чёрные' ? 'black' as const : 'red' as const,
  })));
  localStorage.setItem('mafia_live_session', JSON.stringify({
    activePlayers,
    nominations: AUDIT_MODE ? [3, 4] : [],
    nominationsMap: AUDIT_MODE ? { 1: 3, 2: 4 } : {},
    phase: REMOTE_NIGHT_MODE?'night':'day_speeches',
    roundNumber: 2,
    nightSubPhase: REMOTE_NIGHT_MODE?'don':'intro',
    postNightStage: 'none',
    protocolMarkers: createEmptyLiveProtocolMarkers(),
    activeBestMoveSource: null,
    activeBestMoveSlot: null,
    pendingBestMoveSeats: [],
    votingRounds: [],
    activeVotingRoundIndex: 0,
    votesByPlayer: {},
    votes: {},
    votingStage: 'setup',
    revoteSpeakerIndex: 0,
    tableLeaveVotesInput: null,
    currentVotingNomineeIndex: 0,
    activeSpeakerSlot: null,
    customTimerLabel: REMOTE_NIGHT_MODE?'Проверка Дона':null,
    timeLeft: REMOTE_NIGHT_MODE?15:60,
    timerMax: REMOTE_NIGHT_MODE?15:60,
    isTimerRunning: false,
    zeroNightSubPhase: null,
    shotPlayerSlot: null,
    donCheckSlot: null,
    donCheckResult: null,
    sheriffCheckSlot: null,
    sheriffCheckResult: null,
    nightLogs: [{ round: 1, log: 'E2E: сохранённая игра перед восстановлением.' }],
    votingFarewellQueue: [],
    votingFarewellIndex: 0,
    discipline,
    savedAt: '18:00',
  }));
};

if (RECOVERY_MODE || AUDIT_MODE || REMOTE_NIGHT_MODE) seedRecoverySession();

const seedZeroRoundBreak = () => {
  const activePlayers = buildRecoveryPlayers().map((p) => ({ ...p, has_spoken_this_round: true }));
  const discipline = createInitialGameDiscipline(activePlayers.map((player) => ({
    id: String(player.slot_num),
    team: player.team === 'Чёрные' ? 'black' as const : 'red' as const,
  })));
  localStorage.setItem('mafia_live_session', JSON.stringify({
    activePlayers, nominations: [2, 5], nominationsMap: { 1: 2, 3: 5 },
    phase: 'day_voting', roundNumber: 1, dayStarterSlot: 1, nightSubPhase: 'intro', postNightStage: 'none',
    protocolMarkers: createEmptyLiveProtocolMarkers(),
    activeBestMoveSource: null, activeBestMoveSlot: null, pendingBestMoveSeats: [], bestMoveDeadlineMs: null,
    votingRounds: [{
      round_number: 1, is_revote: false, nominated_seats: [2, 5], vote_counts: { 2: 6, 5: 4 }, eligible_voters: 10, day_number: 0,
      outcome: 'pending', eliminated_seats: [], table_leave_votes: null,
    }],
    activeVotingRoundIndex: 0,
    votesByPlayer: { 1: 2, 3: 2, 4: 2, 6: 2, 7: 2, 8: 2, 2: 5, 5: 5, 9: 5, 10: 5 },
    votes: { 2: 6, 5: 4 }, votingStage: 'round_result', revoteSpeakerIndex: 0,
    tableLeaveVotesInput: null, currentVotingNomineeIndex: 1,
    activeSpeakerSlot: null, customTimerLabel: null, timeLeft: 60, timerMax: 60, isTimerRunning: false,
    zeroNightSubPhase: null, zeroNightMusicState: 'stopped',
    shotPlayerSlot: null, donCheckSlot: null, donCheckResult: null, sheriffCheckSlot: null, sheriffCheckResult: null,
    nightLogs: [], votingFarewellQueue: [], votingFarewellIndex: 0,
    zeroRoundRule: ZERO_ROUND_RULE === 'club' ? 'club' : 'tournament',
    discipline, savedAt: '18:00',
  }));
};

if (ZERO_ROUND_RULE) seedZeroRoundBreak();

function RecoveryShell({ onResult }: { onResult: (result: 'completed' | 'cancelled') => void }) {
  const [controls,setControls]=useState(false);
  const body=(

    <div className="fixed inset-0 z-[95] flex flex-col overflow-hidden bg-[#090a0d] text-white">
      <div className="flex h-[34px] shrink-0 items-center border-b border-white/[0.07] bg-[#0b0c10]/95 px-2 text-[10px] font-semibold text-white/55">
        Восстановленная игра
        {REMOTE_NIGHT_MODE&&<button type="button" className="ml-4" onClick={()=>setControls(v=>!v)}>Экран стола · тест</button>}
      </div>
      {REMOTE_NIGHT_MODE&&controls&&<div className="absolute top-10 left-4 z-[130] w-96 bg-black p-3"><TableDisplayControls/><button type="button" onClick={()=>setControls(false)}>Закрыть панель</button></div>}
      <div className="evening-live-engine-shell min-h-0 flex-1">
        <LiveGameEngine
          players={[]}
          initialJudgeId="e2e-judge"
          onGameFinished={() => onResult('completed')}
          onCancel={() => onResult('cancelled')}
        />
      </div>
    </div>
  );
  return REMOTE_NIGHT_MODE?<TableDisplayProvider gameId={TEST_GAME_ID}>{body}</TableDisplayProvider>:body;
}

/** A real saved synthetic winner state, used only by browser regression tests.
 * No game-engine internals are mocked: restore, winner confirmation,
 * onGameFinished, local completion, and sandbox cleanup all execute. */
function TrainingFinishShell({ onResult }: { onResult: (result: 'completed' | 'cancelled') => void }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // This is an isolated Playwright browser context, not an actual test game
    // opened inside the user's cabinet. Do not set the recovery sandbox marker:
    // app initialization intentionally removes interrupted sandbox snapshots.
    const players = buildRecoveryPlayers().map((p) => ({
      ...p,
      alive: p.team === 'Красные',
      eliminated_phase: p.team === 'Чёрные' ? 'Убит' : '',
      exit_reason: (p.team === 'Чёрные' ? 'killed' : 'alive') as 'killed' | 'alive',
    }));
    const discipline = createInitialGameDiscipline(players.map((p) => ({
      id: String(p.slot_num),
      team: p.team === 'Чёрные' ? 'black' as const : 'red' as const,
    })));
    const winnerSession = JSON.stringify({
      activePlayers: players,
      nominations: [], nominationsMap: {},
      phase: 'day_speeches', roundNumber: 4, dayStarterSlot: 1,
      sessionKey: 'club:' + TEST_GAME_ID,
      nightSubPhase: 'intro', postNightStage: 'none',
      protocolMarkers: createEmptyLiveProtocolMarkers(),
      activeBestMoveSource: null, activeBestMoveSlot: null, pendingBestMoveSeats: [],
      votingRounds: [], activeVotingRoundIndex: 0, votesByPlayer: {}, votes: {},
      votingStage: 'setup', revoteSpeakerIndex: 0,
      tableLeaveVotesInput: null, currentVotingNomineeIndex: 0,
      activeSpeakerSlot: null, customTimerLabel: null,
      timeLeft: 60, timerMax: 60, isTimerRunning: false,
      zeroNightSubPhase: null, zeroNightMusicState: 'stopped',
      shotPlayerSlot: null, donCheckSlot: null, donCheckResult: null,
      sheriffCheckSlot: null, sheriffCheckResult: null,
      nightLogs: [], votingFarewellQueue: [], votingFarewellIndex: 0,
      discipline, savedAt: '17:00',
    });
    // The club recorder mounts before the judge engine's restore handler.
    // Seed BOTH keys: it reads the scoped copy on mount and the engine reads
    // the shared copy when constructing its recoverable session banner.
    localStorage.setItem('mafia_live_session', winnerSession);
    localStorage.setItem('mafia_live_session:club:' + TEST_GAME_ID, winnerSession);
    setReady(true);
    return () => {
      localStorage.removeItem('mafia_live_session');
      localStorage.removeItem('mafia_live_session:club:' + TEST_GAME_ID);
    };
  }, []);

  return ready ? (
    <EveningLiveGameModal
      game={buildTestGame({ id: 'e2e-judge', nickname: 'E2E Judge' }, TRAINING_PEOPLE)}
      trainingMode
      onClose={() => onResult('cancelled')}
      onUpdated={() => onResult('completed')}
    />
  ) : null;
}

function Harness() {
  const [result, setResult] = useState<'running' | 'completed' | 'cancelled'>('running');

  return (
    <AppErrorBoundary>
      {result === 'running' ? (
        FREE_MODE ? (
          <div className="min-h-screen bg-[#090a0d] p-4"><FreeGameCRM /></div>
        ) : TRAINING_FINISH_MODE ? (
          <TrainingFinishShell onResult={setResult} />
        ) : RECOVERY_MODE || AUDIT_MODE || REMOTE_NIGHT_MODE || ZERO_ROUND_RULE ? (
          <RecoveryShell onResult={setResult} />
        ) : (
          <JudgeTestGameModal
            judge={{ id: 'e2e-judge', nickname: 'E2E Judge' }}
            training={TRAINING_MODE}
            onClose={(completed) => setResult(completed ? 'completed' : 'cancelled')}
          />
        )
      ) : (
        <main className="flex min-h-screen items-center justify-center bg-[#090a0d] p-6 text-white">
          <div data-testid="e2e-live-game-result" className="rounded-3xl border border-white/10 bg-white/[0.05] p-6 text-center text-lg font-black">
            {result === 'completed' ? 'E2E LIVE GAME COMPLETED' : 'E2E LIVE GAME CANCELLED'}
          </div>
        </main>
      )}
      <JudgeGameMusicController />
      <EveningDeathProtocolBridge />
    </AppErrorBoundary>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(<Harness />);
