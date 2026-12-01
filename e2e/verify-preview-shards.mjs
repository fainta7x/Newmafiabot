import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Enumerate real Playwright tests, not just filenames. The combined CI plan
// must contain exactly the old full suite, once each, including every viewport.
const cwd = fileURLToPath(new URL('.', import.meta.url));
const cli = fileURLToPath(new URL('./node_modules/@playwright/test/cli.js', import.meta.url));
const temp = mkdtempSync(join(tmpdir(), 'preview-shards-'));
const env = { ...process.env };
for (const key of ['UI_PREVIEW_SPECS', 'UI_PREVIEW_MODE', 'UI_PREVIEW_SPLIT_LIVE_AUDIT', 'PLAYWRIGHT_JSON_OUTPUT_NAME', 'PLAYWRIGHT_JSON_OUTPUT_DIR', 'PLAYWRIGHT_JSON_OUTPUT_FILE']) delete env[key];
let sequence = 0;
const liveFile = 'live-game-text-audit.spec.mjs';
function list(config, extraEnv = {}, args = []) {
  const reportPath = join(temp, String(++sequence) + '.json');
  execFileSync(process.execPath, [cli, 'test', '--config', config, '--list', '--reporter=json', ...args], {
    cwd, env: { ...env, ...extraEnv, PLAYWRIGHT_JSON_OUTPUT_FILE: reportPath },
    stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 8 * 1024 * 1024,
  });
  const result = [];
  function visit(suite, parents = []) {
    const titles = [...parents, suite.title];
    for (const spec of suite.specs || []) {
      for (const test of spec.tests || []) {
        result.push(JSON.stringify([spec.file, spec.line, spec.column, ...titles, spec.title, test.projectName]));
      }
    }
    for (const child of suite.suites || []) visit(child, titles);
  }
  for (const suite of JSON.parse(readFileSync(reportPath, 'utf8')).suites) visit(suite);
  assert.ok(result.length, 'Empty test list: ' + config + ' ' + args.join(' '));
  return result;
}
try {
  const baseConfig = 'playwright-preview.config.mjs';
  const original = list(baseConfig);
  const split = { UI_PREVIEW_MODE: 'full', UI_PREVIEW_SPLIT_LIVE_AUDIT: 'true' };
  const expectedLive = original.filter(key => key.includes(liveFile));
  assert.ok(expectedLive.length > 3, 'Expected independent live audit viewports');
  const ordinary = [];
  const live = [];
  const counts = [];
  for (let shard = 1; shard <= 3; shard++) {
    ordinary.push(...list(baseConfig, split, ['--shard=' + shard + '/3']));
    const cases = list('playwright-live-audit.config.mjs', {}, ['--shard=' + shard + '/3']);
    assert.ok(cases.every(key => key.includes(liveFile)), 'Unexpected test in live audit shard');
    counts.push(cases.length);
    live.push(...cases);
  }
  assert.ok(ordinary.every(key => !key.includes(liveFile)), 'Live audit duplicated in ordinary suite');
  assert.deepEqual([...live].sort(), [...expectedLive].sort(), 'Live audit sharding lost or duplicated tests');
  assert.deepEqual([...ordinary, ...live].sort(), [...original].sort(), 'CI sharding changed full test coverage');
  assert.deepEqual(list(baseConfig, { ...split, UI_PREVIEW_MODE: 'targeted', UI_PREVIEW_SPECS: liveFile }).sort(),
    [...expectedLive].sort(), 'Focused live audit no longer runs all cases');
  console.log('Verified exact coverage: ' + original.length + ' tests; ordinary: ' + ordinary.length + '; live: ' + counts.join(' + '));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
