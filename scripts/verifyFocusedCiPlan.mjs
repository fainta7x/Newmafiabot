import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mergeTestFiles, planFocusedTests, repositoryTestPath, runVitest } from './focusedCiPlan.mjs';

// Compare actual reports from the two legacy commands to the new single run.
// Exercise direct imports, an explicit-only file, an overlapping file, and a
// graph-only file. Run this expensive comparison only when the planner or
// Vitest configuration/dependencies change, not on normal focused PRs.
const debt = 'src/tests/OrganizerDebtsPanel.test.tsx';
const agenda = 'src/tests/OrganizerAgenda.test.tsx';
const explicitOnly = 'src/tests/analyticsDefinitions.test.ts';
const filters = [debt, explicitOnly];
const sources = ['src/components/crm/OrganizerDebtsPanel.tsx', 'src/components/crm/OrganizerAgenda.tsx'];
const temp = mkdtempSync(join(tmpdir(), 'focused-ci-verification-'));
function report(args, name) {
  const output = join(temp, name + '.json');
  runVitest([...args, '--reporter=json', '--outputFile=' + output]);
  const result = JSON.parse(readFileSync(output, 'utf8'));
  assert.equal(result.success, true, name + ' test run failed');
  const files = result.testResults.map(file => repositoryTestPath(file.name));
  assert.equal(new Set(files).size, files.length, name + ' ran a file twice');
  const cases = result.testResults.flatMap(file => file.assertionResults.map(test =>
    JSON.stringify([repositoryTestPath(file.name), test.fullName, test.status])));
  return { files: files.sort(), cases: cases.sort() };
}
try {
  const plan = await planFocusedTests(filters, sources);
  assert.ok(plan.explicit.includes(debt) && plan.explicit.includes(explicitOnly));
  assert.ok(plan.related.includes(debt) && plan.related.includes(agenda));
  assert.ok(!plan.explicit.includes(agenda), 'Graph-only fixture is no longer distinct');
  assert.ok(!plan.related.includes(explicitOnly), 'Explicit-only fixture is no longer distinct');
  const oldExplicit = report(['run', ...filters], 'explicit');
  const oldRelated = report(['related', ...sources, '--run', '--passWithNoTests'], 'related');
  assert.deepEqual(plan.explicit, oldExplicit.files, 'Explicit discovery differs from legacy CLI');
  assert.deepEqual(plan.related, oldRelated.files, 'Related discovery differs from legacy CLI');
  const combined = report(['run', ...plan.files], 'combined');
  assert.deepEqual(combined.files, mergeTestFiles(oldExplicit.files, oldRelated.files));
  assert.deepEqual(combined.cases, mergeTestFiles(oldExplicit.cases, oldRelated.cases));
  assert.ok(plan.duplicates > 0, 'No overlap exercised');
  console.log(JSON.stringify({ verifiedFocusedPlan: {
    explicit: oldExplicit.files.length, related: oldRelated.files.length,
    combined: combined.files.length, duplicateFilesRemoved: plan.duplicates,
    assertions: combined.cases.length,
  }}));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
