import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { selectUiPreviewScope } from './selectUiPreviewScope.mjs';

const select = (...files) => selectUiPreviewScope(files);
const crm = name => 'src/components/crm/' + name + '.tsx';

test('analytics changes plus handoff notes run only analytics checks', () => {
  const scope = select(crm('AnalyticsCRM'), 'docs/PROJECT_STATE.md', 'src/tests/analytics.test.ts');
  assert.equal(scope.mode, 'targeted');
  assert.deepEqual(scope.pages, ['crm-analytics']);
  assert.deepEqual(scope.specs, ['crm-analytics-preview.spec.mjs']);
});

test('manual tournament roster changes do not run the club live-game text audit', () => {
  const scope = select(crm('tournaments/TournamentParticipantsPanel'), 'src/tests/TournamentMoneyInputs.test.tsx', 'docs/AUDIT_LOG.md');
  assert.equal(scope.mode, 'targeted');
  assert.ok(scope.pages.includes('player-tournament-'));
  assert.ok(scope.specs.includes('tournament-initial-seating.spec.mjs'));
  assert.ok(!scope.specs.includes('live-game-text-audit.spec.mjs'));
});

test('changes spanning sections combine their checks without duplicates', () => {
  const scope = select(crm('AnalyticsCRM'), crm('ProjectBoardCRM'), crm('analyticsShared'));
  assert.equal(scope.mode, 'targeted');
  assert.deepEqual(scope.pages, ['crm-analytics', 'project-board']);
  assert.deepEqual(scope.specs, ['crm-analytics-preview.spec.mjs', 'project-board-preview.spec.mjs']);
});

test('shared, engine, unknown and browser infrastructure changes retain full checks', () => {
  for (const file of ['src/lib/api.ts', 'src/components/LiveGameEngine.tsx', crm('UnknownModule'), 'e2e/tests/support/layoutAudit.mjs', 'e2e/tests/app-text-audit.spec.mjs']) {
    const scope = select(crm('AnalyticsCRM'), file);
    assert.equal(scope.mode, 'full', file);
    assert.equal(scope.previewSkip, false);
    assert.equal(scope.auditSkip, false);
  }
});

test('documentation and ordinary tests alone do not start a browser', () => {
  const scope = select('docs/PROJECT_STATE.md', 'src/tests/example.test.ts', 'tests/example.test.ts');
  assert.equal(scope.previewSkip, true);
  assert.equal(scope.auditSkip, true);
});

test('scheduled and manual audits retain full coverage', () => {
  const scope = selectUiPreviewScope([], { fullRun: true });
  assert.equal(scope.mode, 'full');
  assert.equal(scope.previewSkip, false);
  assert.equal(scope.auditSkip, false);
});

test('mapped browser specs exist for reviewed areas', () => {
  for (const name of ['AnalyticsCRM', 'ProjectBoardCRM', 'CRMOverview', 'PlayersCRM', 'EveningsList', 'tournaments/TournamentParticipantsPanel']) {
    for (const spec of select(crm(name)).specs) assert.ok(existsSync(new URL('../e2e/tests/' + spec, import.meta.url)), spec);
  }
});

test('evening navigation includes the shared-cache interaction regression', () => {
  for (const name of ['EveningWorkspace', 'EveningParticipantsView', 'EveningGameRegistrationDashboard']) {
    const scope = select(crm(name));
    assert.ok(scope.pages.includes('crm-evening-cached'));
    assert.ok(scope.specs.includes('app-read-cache.spec.mjs'));
  }
});

test('tournament result UI and export changes retain publication regression', () => {
  for (const file of [crm('tournaments/TournamentOfficialResults'), crm('tournaments/ResultsImageExportModal'), 'src/lib/tournamentResultsExport.ts', 'src/lib/saveTournamentResultImages.ts']) {
    const scope = select(file);
    assert.equal(scope.mode, 'targeted', file);
    assert.ok(scope.specs.includes('tournament-results-publication.spec.mjs'), file);
  }
  assert.ok(existsSync(new URL('../e2e/tests/tournament-results-publication.spec.mjs', import.meta.url)));
});

test('debt and publication UI use their dedicated scenarios, while agenda retains both', () => {
  for (const [component, page, spec] of [
    ['OrganizerDebtsPanel', 'organizer-crm', 'organizer-debts-hygiene.spec.mjs'],
    ['PublicationRecoveryQueue', 'publication-recovery', 'publication-recovery.spec.mjs'],
    ['OrganizerAgenda', 'organizer-crm', 'publication-recovery.spec.mjs'],
  ]) {
    const scope = select(crm(component));
    assert.equal(scope.mode, 'targeted', component);
    assert.ok(scope.pages.includes(page), component);
    assert.ok(scope.specs.includes(spec), component);
    assert.ok(existsSync(new URL('../e2e/tests/' + spec, import.meta.url)), spec);
  }
  assert.ok(select(crm('OrganizerAgenda')).specs.includes('organizer-debts-hygiene.spec.mjs'));
});

test('removed or renamed browser/production source falls back to full rather than empty targeted coverage', () => {
  for (const file of [crm('AnalyticsCRM'), 'e2e/tests/publication-recovery.spec.mjs']) {
    const scope = selectUiPreviewScope([file], { missing: [file] });
    assert.equal(scope.mode, 'full');
    assert.equal(scope.auditSkip, false);
    assert.equal(scope.previewSkip, false);
  }
});


test('reschedule scenarios are included in both full and affected evening previews', () => {
  const spec = 'crm-evenings.spec.mjs';
  const scope = select(crm('EveningStartTimeEditor'));
  assert.equal(scope.mode, 'targeted');
  assert.ok(scope.specs.includes(spec));
  assert.ok(existsSync(new URL('../e2e/tests/' + spec, import.meta.url)));
  const config = readFileSync(new URL('../e2e/playwright-preview.config.mjs', import.meta.url), 'utf8');
  const fullMatch = config.match(/testMatch:\s*\[([^\]]+)\]/);
  assert.ok(fullMatch?.[1].includes("'" + spec + "'"), 'full preview must include the reschedule spec');
});
