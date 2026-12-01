import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { changedFiles, classifyCi, selectFocusedTests } from './selectCiScope.mjs';
import { runFocusedTests } from './focusedCiPlan.mjs';

const changed = changedFiles(process.env.BASE_SHA);
const scope = classifyCi(changed || [], { fullRun: !changed, missing: (changed || []).filter(file => !existsSync(file)) });
if (scope.mode !== 'fast') throw new Error('Focused CI cannot run for a full-risk change');
const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const read = file => readFileSync(file, 'utf8');
const tests = selectFocusedTests(scope, tracked, read);
if (!tests.length) throw new Error('No focused tests selected; smoke tests must always be present');
console.log(JSON.stringify({ sources: scope.sources, tests }));
await runFocusedTests(tests, scope.sources);
