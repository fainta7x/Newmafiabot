import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// A mapping is deliberately opt-in. Unknown changes always run the whole suite.
// Components shared across multiple screens must NEVER be added to a narrow mapping.
const targeted = [
  // Reviewed CRM sections. Shared controls, engine code and unclassified modules fall back to full.
  { match: /^src\/components\/crm\/(AnalyticsCRM|analyticsShared)\.tsx$/, pages: ['crm-analytics'], specs: ['crm-analytics-preview.spec.mjs'] },
  { match: /^src\/components\/crm\/(ProjectBoardCRM)\.tsx$/, pages: ['project-board'], specs: ['project-board-preview.spec.mjs'] },
  { match: /^src\/components\/crm\/(CRMOverview|OrganizerAgenda|WeekEventsPanel|MonthBirthdaysHome|TodayPostSheet|ActiveGiftCollectionsHome)\.tsx$|^src\/components\/crm\/crmOverviewCanonical\.css$/, pages: ['crm-overview', 'organizer-crm', 'organizer-crm-active'], specs: ['crm-visual-audit.spec.mjs', 'desktop-workspaces.spec.mjs'] },
  { match: /^src\/components\/crm\/(PlayersCRM|PlayersHubCRM|LeadsPanel|PlayerAccessBulkCRM|PlayerAccessSettings|PlayerAccountLinks|PlayerActivityCard|PlayerAwardsPanel|PlayerProfileIntegrityPanel|PlayerServiceTools|PlayerTokenLedgerCard)\.tsx$/, pages: ['crm-players', 'organizer-crm', 'organizer-crm-active'], specs: ['crm-visual-audit.spec.mjs', 'crm-player-role-save.spec.mjs', 'leads-tab-audit.spec.mjs', 'player-avatar-quality.spec.mjs'] },
  { match: /^src\/components\/crm\/(EveningsList|EveningListControls|EveningManagementView|EveningWorkspace|EveningHeaderBar|EveningParticipantsView|EveningActiveRosterView|EveningPaymentsPanel|EveningTablesView|EveningSeatingEditor|EveningSeatSwapPanel|EveningGameCreateSheet|EveningGameRegistrationDashboard|EveningGamesView|EveningCloseoutPanel|EveningPriceSettingsCard|EveningStartTimeEditor|EveningOrganizerTasksPanel)\.tsx$/, pages: ['crm-evenings', 'crm-evening-cached', 'crm-evening-roster', 'crm-closeout', 'owner-evenings-', 'owner-evenings', 'evening-prices', 'organizer-crm', 'organizer-crm-active', 'cabinet-evening'], specs: ['app-read-cache.spec.mjs', 'crm-visual-audit.spec.mjs', 'crm-evening-roster.spec.mjs', 'evening-game-create-audit.spec.mjs', 'evening-games-audit.spec.mjs', 'evening-seating-audit.spec.mjs', 'evening-prices-preview.spec.mjs', 'owner-evenings-preview.spec.mjs', 'current-booking-preview.spec.mjs'] },
  { match: /^src\/components\/crm\/tournaments\/(CreateTournamentEveningModal|TournamentParticipantsPanel|TournamentEveningSettingsPanel|TournamentSeatMessagesCard|SeatingExportModal|TournamentTableVisibilityCard|TournamentCardHeader|TournamentsList|TournamentOrganizationTab|TournamentStandingsView|TournamentNominationsView|TournamentOfficialResults|ResultsImageExportModal|TournamentDetailView|TournamentDetailViewBase|TournamentGamesTab|TournamentGameSetup|CorrectParticipantModal|SwapSeatsModal|ActiveGameRolesModal|ConfirmStartTournamentModal|ConfirmCompleteTournamentModal|ConfirmReopenTournamentModal|EditTournamentDataModal|useTournamentActions|useTournamentDetail|tournamentGameEditRights)\.(tsx|ts)$/, pages: ['player-tournament-', 'tournament-live-game', 'protocol-window-tournament', 'cabinet-rating-tournaments', 'cabinet-conduct', 'organizer-crm', 'organizer-crm-active'], specs: ['tournament-initial-seating.spec.mjs', 'tournament-active-seating.spec.mjs', 'tournament-public-link.spec.mjs', 'tournament-virtual-deal.spec.mjs', 'tournament-results-publication.spec.mjs', 'protocol-window-preview.spec.mjs', 'crm-visual-audit.spec.mjs'] },
  { match: /^src\/lib\/(tournamentResultsExport|saveTournamentResultImages)\.ts$/, pages: ['player-tournament-', 'cabinet-rating-tournaments'], specs: ['tournament-public-link.spec.mjs', 'tournament-results-publication.spec.mjs'] },
  { match: /^src\/server\/(routes\/(tournamentEveningRoutes|tournamentEveningAdminRoutes|tournamentTelegramRoutes|tournamentsRoutes)|services\/(tournamentEveningService|tournamentStandingsService|tournamentDistanceService))\.ts$/, pages: ['player-tournament-', 'cabinet-rating-tournaments', 'cabinet-events', 'cabinet-conduct', 'tournament-live-game'], specs: ['tournament-initial-seating.spec.mjs', 'tournament-active-seating.spec.mjs', 'tournament-public-link.spec.mjs', 'tournament-virtual-deal.spec.mjs'] },

  { match: /^src\/components\/crm\/GiftCollectionCRM\.tsx$|^src\/server\/(services\/birthdayPostService|routes\/giftCollectionRoutes)\.ts$/, pages: ['crm-more'], specs: ['crm-visual-audit.spec.mjs'] },
  { match: /^src\/components\/player\/(PlayerEventSlotDetail|PlayerEveningSeatBooking)\.tsx$|^src\/server\/services\/eveningSeatBookingService\.ts$/, pages: ['cabinet-evening', 'cabinet-events'], specs: ['current-booking-preview.spec.mjs', 'mobile-usability.spec.mjs'] },
  { match: /^src\/components\/player\/PlayerDailyWord[^/]*\.tsx$|^src\/server\/services\/dailyWordService\.ts$/, pages: ['daily-word-'], specs: ['ui-preview.spec.mjs'] },
  { match: /^src\/components\/player\/(PlayerDailySudoku\.tsx|dailySudoku\.css)$|^src\/server\/services\/(dailySudokuService|sudokuGenerator)\.ts$/, pages: ['daily-sudoku-'], specs: ['ui-preview.spec.mjs'] },
  { match: /^src\/components\/player\/(PlayerDrawingTelephone\.tsx|drawingTelephone\.css)$|^src\/server\/services\/drawingTelephone(Service|NotifyService)\.ts$/, pages: ['telephone-'], specs: ['ui-preview.spec.mjs'] },
];
// Reviewed backend-only paths have no rendered preview dependencies. Keep this
// allowlist narrow: an unfamiliar file still triggers the complete visual audit.
const backendOnly = new Set([
  'src/server/routes/eveningsRoutes.ts',
  'src/server/services/eveningSeatingGenerationService.ts',
  'src/server/services/primaryEveningTableService.ts',
  'src/tests/primaryEveningTable.test.ts',
]);
// Documentation and ordinary automated tests do not alter the rendered preview.
// The CI workflow still runs its normal functional tests. Browser fixtures and
// support code are not neutral, and must fall back to the full visual suite.
const neutral = file => /^docs\/|^src\/tests\/|^tests\/|^README(?:\.md)?$/.test(file);

export function selectUiPreviewScope(changed, { fullRun = false } = {}) {
  const relevant = changed.filter(file => !neutral(file));
  const selections = relevant.map(file => backendOnly.has(file)
    ? { pages: [], specs: [] }
    : /^e2e\/tests\/[a-zA-Z0-9_-]+\.spec\.mjs$/.test(file) && file !== 'e2e/tests/app-text-audit.spec.mjs'
    ? { pages: [], specs: [file.slice('e2e/tests/'.length)] }
    : targeted.find(item => item.match.test(file)));
  const full = fullRun || selections.some(item => !item);
  const pages = [...new Set(selections.filter(Boolean).flatMap(item => item.pages))];
  const specs = [...new Set(selections.filter(Boolean).flatMap(item => item.specs))];
  const grep = full ? '' : pages.map(name => name.endsWith('-') ? name + '[^ ]*' : name.replace(/[.*+?^\$\{\}()|[\]\\]/g, '\\$&')).join('|');
  return { mode: full ? 'full' : 'targeted', changed, pages, specs, auditGrep: grep,
    previewSpecs: full ? '' : specs.join(','), auditSkip: !full && pages.length === 0, previewSkip: !full && specs.length === 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const base = process.env.PR_BASE_SHA;
  if (base && !/^[a-f0-9]{40}$/.test(base)) throw new Error('Invalid PR_BASE_SHA');
  const changed = base ? execFileSync('git', ['diff', '--name-only', base, 'HEAD'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean) : [];
  const result = selectUiPreviewScope(changed, { fullRun: !base });
  console.log(JSON.stringify(result));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `mode=${result.mode}\naudit_grep=${result.auditGrep}\npreview_specs=${result.previewSpecs}\naudit_skip=${result.auditSkip}\npreview_skip=${result.previewSkip}\n`);
}
