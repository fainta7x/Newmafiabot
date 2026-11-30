import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { changedFiles, classifyCi, selectFocusedTests } from './selectCiScope.mjs';

const changed = changedFiles(process.env.BASE_SHA);
const scope = classifyCi(changed || [], { fullRun: !changed, missing: (changed || []).filter(file => !existsSync(file)) });
if (scope.mode !== 'fast') throw new Error('Focused CI cannot run for a full-risk change');
const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const read = file => readFileSync(file, 'utf8');
const tests = selectFocusedTests(scope, tracked, read);
if (!tests.length) throw new Error('No focused tests selected; smoke tests must always be present');
console.log(JSON.stringify({ sources: scope.sources, tests }));
const run = args => {
  const result = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', args, { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
};
run(['vitest', 'run', ...tests, '--pool=forks', '--maxWorkers=1']);
if (scope.sources.length) {
  run(['vitest', 'related', ...scope.sources, '--run', '--passWithNoTests', '--pool=forks', '--maxWorkers=1']);
}
