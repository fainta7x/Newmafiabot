import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { selectUiPreviewScope } from './selectUiPreviewScope.mjs';

const doc = file => /^docs\/.*\.md$|^README\.md$/.test(file);
const testFile = file => /^(src\/tests|tests)\/[^/]+\.(test|spec)\.[cm]?[jt]sx?$/.test(file);
const browserSpec = file => /^e2e\/tests\/[^/]+\.spec\.mjs$/.test(file);
const reviewedUi = file => {
  if (!/^src\/components\/(crm|player)\//.test(file)) return false;
  if (!/\.(tsx|css)$/.test(file)) return false;
  const scope = selectUiPreviewScope([file]);
  return scope.mode === 'targeted' && !scope.auditSkip;
};
const domainPatterns = [
  [/\/OrganizerDebtsPanel\.tsx$/, /debt|payment|organizer|crmPay/i],
  [/\/PublicationRecoveryQueue\.tsx$/, /publication|organizer|agenda/i],
  [/\/tournaments\//, /tournament|nomination|resultExport|seating|judgeIdentity|officialResults/i],
  [/\/(Evening|EveningsList|OwnerEvening|PlayerEvening|PlayerEventSlot)/, /evening|organizer|seating|registration|payment|participant/i],
  [/\/(Players|PlayerAccess|PlayerAccount|PlayerActivity|PlayerAwards|PlayerProfile|PlayerService|PlayerToken|Leads)/, /player|leads|organizer/i],
  [/\/(AnalyticsCRM|analyticsShared)/, /analytics|metrics|stats/i],
  [/\/(ProjectBoardCRM)/, /projectBoard|projectContext|projectNavigate/i],
  [/\/(GiftCollectionCRM|ActiveGiftCollectionsHome)/, /gift|birthday/i],
  [/\/(CRMOverview|OrganizerAgenda|WeekEventsPanel|MonthBirthdaysHome|TodayPostSheet|crmOverviewCanonical)/, /crm|organizer|weekEvents|birthday|agenda|eventDisplay|debt|publication|followup/i],
  [/\/PlayerDailyWord/, /dailyWord/i],
  [/\/(PlayerDailySudoku|dailySudoku)/, /sudoku/i],
  [/\/(PlayerDrawingTelephone|drawingTelephone)/, /drawingTelephone/i],
];

export function classifyCi(changed, { fullRun = false, missing = [] } = {}) {
  const full = fullRun || !changed.length || missing.length > 0 ||
    changed.some(file => !doc(file) && !testFile(file) && !browserSpec(file) && !reviewedUi(file));
  const sources = changed.filter(reviewedUi);
  const domainTests = domainPatterns.filter(([pattern]) => sources.some(file => pattern.test(file))).map(([, pattern]) => pattern);
  // A mapped UI file with no matching domain rule is not safe to narrow.
  const unowned = sources.some(file => !domainPatterns.some(([pattern]) => pattern.test(file)));
  const mode = full || unowned ? 'full' : 'fast';
  const buildNeeded = mode === 'full' || sources.length > 0;
  const codeChecks = buildNeeded || changed.some(testFile);
  const botNeeded = mode === 'full' && (fullRun || !changed.length || changed.some(file =>
    !doc(file) && !testFile(file) && !browserSpec(file) && !/^src\/components\//.test(file)));
  return { mode, sources, domainTests, buildNeeded, codeChecks, botNeeded, changedTests: changed.filter(testFile) };
}

export function selectFocusedTests(scope, tracked, readText = () => '') {
  const tests = tracked.filter(testFile);
  const sourceNames = scope.sources.map(file => file.split('/').at(-1).replace(/\.[^.]+$/, ''));
  const smoke = /\/(botHealth|organizerRouting|playerCabinetNavigation|liveGameSetupMode)\.test\./i;
  // Include source-text assertions too: some repository regression tests use
  // readFileSync rather than importing a component (Vitest related cannot see those).
  return tests.filter(file => scope.changedTests.includes(file) || smoke.test(file) ||
    scope.domainTests.some(pattern => pattern.test(file)) ||
    sourceNames.some(name => file.toLowerCase().includes(name.toLowerCase()) ||
      readText(file).includes(name)));
}

export function changedFiles(base) {
  if (!/^[a-f0-9]{40}$/.test(base || '') || /^0+$/.test(base)) return null;
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', base, 'HEAD'], { stdio: 'ignore' });
    return execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', base, 'HEAD'], { encoding: 'utf8' }).split('\0').filter(Boolean);
  } catch {
    return null;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = changedFiles(process.env.BASE_SHA);
  const scope = classifyCi(files || [], { fullRun: !files, missing: (files || []).filter(file => !existsSync(file)) });
  console.log(JSON.stringify({ ...scope, domainTests: scope.domainTests.map(String), changed: files }));
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `mode=${scope.mode}\nbot_needed=${scope.botNeeded}\nbuild_needed=${scope.buildNeeded}\ncode_checks=${scope.codeChecks}\n`);
  }
}
