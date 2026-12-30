import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync('src/components/LiveGameEngine.tsx', 'utf8');
const centerSource = readFileSync('src/components/LiveGameEngine/CenterPanel.tsx', 'utf8');

const sliceFunction = (startMarker: string, endMarker: string) => {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
};

describe('live-game undo boundaries', () => {
  it('snapshots the exact zero-night state before opening the zero round', () => {
    const block = sliceFunction("if (phase === 'zero_night')", "if (phase === 'day_speeches')");
    const wakeCity = block.indexOf("label: 'Разбудить город'");
    const snapshot = block.indexOf('saveSnapshot();', wakeCity);
    const phaseChange = block.indexOf("setPhase('day_speeches')", wakeCity);

    expect(wakeCity).toBeGreaterThanOrEqual(0);
    expect(snapshot).toBeGreaterThan(wakeCity);
    expect(snapshot).toBeLessThan(phaseChange);
  });

  it('creates only one history boundary when entering revote speeches', () => {
    const block = sliceFunction(
      'const handleGoToRevoteSpeeches = (winners: number[]) => {',
      'const handleLaunchNextRevote = (winners: number[]) => {'
    );

    expect(block).toContain('handleStartTimer(winners[0], 30);');
    expect(block).not.toContain('saveSnapshot();');
  });

  it('lets the shared speech timer own the revote snapshot', () => {
    const block = sliceFunction(
      'const handleStartTimer = (slot: number, duration = 60) => {',
      'const handleStartZeroNightTimer = (sub:'
    );

    expect(block).toContain('saveSnapshot();');
  });

  it('uses only the most recent snapshot; no search across newer real actions', () => {
    const block = sliceFunction('const handleUndoAction = () => {', 'const handleAdvanceRevoteSpeaker =');
    expect(block).toContain('historyStack[historyStack.length - 1]');
    expect(block).toContain('restoreSnapshot(snapshot);');
    expect(block).toContain('previous.slice(0, -1)');
    expect(block).not.toContain('for (');
    expect(block).toContain('if (gameFinishedRef.current) return;');
    expect(block).toContain("if (snapshot?.phase === 'setup') return;");
  });

  it('creates a dedicated history boundary before advancing to each later revote speaker', () => {
    const block = sliceFunction('const handleAdvanceRevoteSpeaker =', '  useEffect(() => {');
    expect(block).toContain('saveSnapshot();');
    expect(block).toContain('setRevoteSpeakerIndex(nextIndex);');
    expect(block).toContain('setActiveSpeakerSlot(slot);');
    expect(block).toContain('setTimerMax(30);');
    expect(block).toContain('setTimeLeft(30);');
    expect(block).toContain('setIsTimerRunning(true);');
  });

  it('connects each voting stage and overlay to the same actual snapshot handler', () => {
    expect(centerSource).toContain("const backInVotingHeader = phase === 'day_voting' && votingStage !== 'resolved' && Boolean(prevStep)");
    expect(centerSource).toContain('data-testid="live-game-step-back" onClick={prevStep.onClick}');
    expect(centerSource).toContain('onUndo={getPrevStepAction()?.onClick}');
    expect(centerSource).not.toContain('const handleVotingBack =');
    expect(centerSource).toContain('handleAdvanceRevoteSpeaker(next, revoteSpeakerIndex + 1);');
    expect(centerSource).toContain('aria-label="Предыдущий кандидат"');
  });

  it('uses a single undo boundary when a missed night goes straight to the next day', () => {
    const transitionBlock = sliceFunction(
      'const applyNightToDayTransition = () => {',
      'const finishNightToDay = () => {'
    );
    expect(transitionBlock).not.toContain('saveSnapshot();');

    const finishBlock = sliceFunction(
      'const finishNightToDay = () => {',
      'const startFarewellSpeech = (slot: number) => {'
    );
    expect(finishBlock).toContain('saveSnapshot();');
    expect(finishBlock).toContain('applyNightToDayTransition();');

    const resolveBlock = sliceFunction(
      'const handleResolveNight = () => {',
      'const isFarewellSpeechActive = () =>'
    );
    expect(resolveBlock).toContain('saveSnapshot();');
    expect(resolveBlock).toContain('applyNightToDayTransition();');
    expect(resolveBlock).not.toContain('finishNightToDay();');
  });

  it('does not pollute undo history when night seats are clicked outside target selection', () => {
    const block = sliceFunction(
      'const handleSeatClick = (slot: number) => {',
      'const getNextStepInfo = () => {'
    );
    const shootingStart = block.indexOf("if (nightSubPhase === 'shooting') {");

    expect(shootingStart).toBeGreaterThanOrEqual(0);
    const nightStart = block.indexOf("if (phase === 'night') {");
    expect(block.slice(nightStart, shootingStart)).not.toContain('saveSnapshot();');
    // The shot refuses a player who has left before the undo step is saved (checks may target him, owner 2026-11-07).
    expect(block).toContain("if (nightSubPhase === 'shooting') {\n        if (!player.alive) return;\n        saveSnapshot();");
    expect(block).toContain("if (nightSubPhase === 'don') {\n        if (!donAtTable(activePlayers) || donCheckSlot === slot) return;\n        saveSnapshot();");
    expect(block).toContain("if (nightSubPhase === 'sheriff') {\n        if (!sheriffAtTable(activePlayers) || sheriffCheckSlot === slot) return;\n        saveSnapshot();");
  });
});
