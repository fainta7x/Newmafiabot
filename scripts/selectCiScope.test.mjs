import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyCi, selectFocusedTests } from './selectCiScope.mjs';
import { mergeTestFiles, repositoryTestPath } from './focusedCiPlan.mjs';
import { resolve } from 'node:path';
const analytics = 'src/components/crm/AnalyticsCRM.tsx';
const tournament = 'src/components/crm/tournaments/TournamentParticipantsPanel.tsx';
const smoke = 'src/tests/botHealth.test.ts';
const suite = [
  smoke, 'src/tests/analytics.test.ts', 'tests/tournamentEvening.test.ts',
  'src/tests/TournamentMoneyInputs.test.tsx', 'src/tests/visualCopy.test.ts',
  'src/tests/poker.test.ts', 'src/tests/botPublishing.test.ts',
];
test('mapped CRM edit uses domain tests and static source readers, not unrelated modules', () => {
  const scope = classifyCi([analytics, 'docs/PROJECT_STATE.md']);
  assert.equal(scope.mode, 'fast');
  assert.equal(scope.buildNeeded, true);
  assert.equal(scope.codeChecks, true);
  assert.equal(scope.botNeeded, false);
  assert.deepEqual(selectFocusedTests(scope, suite, file => file.includes('visualCopy') ? 'AnalyticsCRM' : ''), [smoke, 'src/tests/analytics.test.ts', 'src/tests/visualCopy.test.ts']);
});
test('multi-area edits combine affected tests including integration tests outside src', () => {
  const scope = classifyCi([analytics, tournament]);
  assert.equal(scope.mode, 'fast');
  assert.deepEqual(selectFocusedTests(scope, suite), suite.slice(0, 4));
});
test('test-only edits keep smoke and the edited test, skip production build', () => {
  const scope = classifyCi(['src/tests/poker.test.ts', 'docs/PROJECT_STATE.md']);
  assert.equal(scope.mode, 'fast');
  assert.equal(scope.buildNeeded, false);
  assert.equal(scope.codeChecks, true);
  assert.deepEqual(selectFocusedTests(scope, suite), [smoke, 'src/tests/poker.test.ts']);
});
test('docs and browser-only changes do not rebuild production', () => {
  for (const file of ['docs/PROJECT_STATE.md', 'e2e/tests/tournament-initial-seating.spec.mjs']) {
    const scope = classifyCi([file]);
    assert.equal(scope.mode, 'fast');
    assert.equal(scope.buildNeeded, false);
    assert.equal(scope.codeChecks, false);
  }
});
test('game, payments, API, database, shared code and config always run full CI', () => {
  for (const file of [
    'src/components/LiveGameEngine.tsx', 'src/components/ui/Button.tsx', 'src/lib/api.ts',
    'src/server/services/tournamentEveningService.ts', 'src/db/index.ts', 'package-lock.json',
    '.github/workflows/ci.yml', 'src/components/crm/NewUnmappedPanel.tsx', 'e2e/tests/support/layoutAudit.mjs',
    'tests/helper.ts', 'main.py',
  ]) {
    const scope = classifyCi([analytics, file]);
    assert.equal(scope.mode, 'full', file);
    assert.equal(scope.buildNeeded, true);
  }
});
test('manual scheduled and unresolvable diff runs fail closed', () => {
  for (const scope of [classifyCi([], { fullRun: true }), classifyCi([]), classifyCi([analytics], { missing: [analytics] })]) {
    assert.equal(scope.mode, 'full');
    assert.equal(scope.buildNeeded, true);
  }
  assert.equal(classifyCi([analytics], { fullRun: true }).botNeeded, true);
});

test('reviewed debt and publication UI keep domain, smoke and source checks, but backend changes stay full', () => {
  const debt = 'src/components/crm/OrganizerDebtsPanel.tsx';
  const publication = 'src/components/crm/PublicationRecoveryQueue.tsx';
  const cases = [smoke, 'src/tests/debtActions.test.ts', 'src/tests/playerDebtConsistency.integration.test.ts', 'src/tests/publicationRecoveryRoutes.test.ts', 'src/tests/poker.test.ts'];
  for (const [file, expected] of [[debt, cases.slice(0, 3)], [publication, [smoke, cases[3]]]]) {
    const scope = classifyCi([file]);
    assert.equal(scope.mode, 'fast');
    assert.equal(scope.buildNeeded, true);
    assert.equal(scope.codeChecks, true);
    assert.deepEqual(selectFocusedTests(scope, cases), expected);
  }
  assert.equal(classifyCi([debt, 'src/server/services/paymentService.ts']).mode, 'full');
  assert.equal(classifyCi([publication, 'src/server/services/publicationRecoveryService.ts']).mode, 'full');
});

test('focused plan union retains explicit-only, graph-only and shared test files once', () => {
  const explicit = ['src/tests/a.test.ts', 'src/tests/shared.test.ts'];
  const related = ['src/tests/shared.test.ts', 'tests/b.test.ts', 'src/tests/shared.test.ts'];
  assert.deepEqual(mergeTestFiles(explicit, related), ['src/tests/a.test.ts', 'src/tests/shared.test.ts', 'tests/b.test.ts']);
  assert.deepEqual(mergeTestFiles(explicit, []), explicit);
});

test('Vitest module IDs are normalized without allowing outside-repository paths', () => {
  const root = resolve('repo');
  assert.equal(repositoryTestPath(resolve(root, 'src/tests/a.test.ts'), root), 'src/tests/a.test.ts');
  assert.equal(repositoryTestPath('tests/b.test.ts', root), 'tests/b.test.ts');
  assert.throws(() => repositoryTestPath('../other.test.ts', root));
});
