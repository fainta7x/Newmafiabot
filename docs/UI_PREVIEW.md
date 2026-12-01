# UI preview and mobile evidence

The preview uses real application components and in-memory E2E fixtures. It never starts Node API/Python workers or opens Turso/SQLite. It is a visual and interaction workbench, not a production integration check.

## Build

Run from the repository root:

    node scripts/buildUiPreview.mjs

Output: temp/ui-preview. The allowlisted pages include evening roster/payments, Organizer CRM, Live Game, Player Cabinet and the canonical player profile. Player Cabinet uses its actual shell with fixture-backed home/history. The canonical profile fixture covers tabs, enumerated game filters, Elo history, owner award suggestions, Connections and invitation states. Organizer CRM and Live Game also expose representative real modal/overlay surfaces so Telegram safe-area geometry is exercised on production components rather than decorative stand-ins. The pre-vote Live Game entry seeds a recovery-engine state: press Restore to continue. Reload resets the page fixtures. revision.json records the source commit and dirty state. CSP restricts requests to the preview's own origin. Runtime uploads, database checkpoints and production avatars are not copied.

## Automatic checks

.github/workflows/ui-preview.yml runs for relevant pull_request opened/synchronize/reopened/ready_for_review events, including drafts. It uses read-only repository permission, no production secrets and a static Vite server. It builds the preview, then runs:

    cd e2e
    npx playwright test --config playwright-preview.config.mjs

### Scope by changed files

PR runs select checks automatically from the exact diff. Recognized CRM areas (analytics, dashboard, players, events, tournaments and project board) run the layout audit for their affected pages and the associated browser scenarios, not the unrelated club live-game text audit. Debt and publication recovery UI have dedicated mappings and the organizer agenda retains their scenarios. The publication recovery interaction spec is also in the full preview. Changes across multiple areas combine their checks. A missing/unresolvable base or deleted non-neutral source falls back to full coverage. Dependency install uses the existing npm download cache with `npm ci --prefer-offline`; lockfile integrity, install scripts and the explicit production security audit are unchanged. Documentation and ordinary unit/integration test files do not broaden a visual audit. Shared source, global styles, engine code, browser fixtures, detector changes and unknown modules still trigger full coverage. Manual runs and the existing Sunday schedule always run the full suite. Functional CI, CodeQL, Gitleaks and the UI preview merge gate stay mandatory as before.

The selector is covered by `node --test scripts/selectUiPreviewScope.test.mjs`, which runs before browser setup. A focused PR uses one browser job; the full run keeps the three existing shards, but each runner executes its ordinary preview shard and an independent live-game audit shard. The latter uses `fullyParallel` only for isolated viewport tests. `verify-preview-shards.mjs` enumerates the real Playwright test lists and checks exact coverage (including duplicates and focused mode); no test assertions or real-time waits are removed. The same layout rules and target viewports apply. A newly affected or shared component needs a reviewed mapping rather than a blanket exclusion.

Artifacts (14 days):
- ui-preview-site: exact built pages and source revision.
- ui-preview-evidence-1 through ui-preview-evidence-3: ordinary mobile screenshots and failure traces.
- live-audit-evidence-1 through live-audit-evidence-3: full-run live-game layout screenshots and failure traces from the independently sharded spec.

The Telegram viewport matrix covers representative Android narrow portrait, iOS portrait and Telegram landscape content-safe-area combinations plus a browser fallback. It checks Player Cabinet, Organizer CRM, the canonical player profile and its tabs/filters/invitations, real modal/overlay screens and Live Game. Automated assertions include horizontal overflow, fixed navigation inside horizontal content-safe insets, reachable modal content/actions and duplicate CRM primary-heading regressions. These checks complement, rather than replace, the broader CRM/Live Game interaction suites.

Before claiming visual approval, download the artifact for the intended PR run, check its source SHA, and inspect the actual images. Follow BINARY_ARTIFACT_SAFETY for ZIP downloads.

### Analytics checks

`crm-analytics-preview.spec.mjs` opens the real organizer shell at `/e2e/crm-analytics.html`, with fixture-only fetches. At 360 and 390 px it switches all four analytics tabs, checks overflow, 44 px targets, minimum 12 px panel text and a width-bounded help dialog, and saves fresh screenshots for inspection. No production/API workers or real player data are used.

## Private hosted copy and agent access

The owner-private Sites copy is a snapshot built from this repository; generated bundles must never be edited by hand. Rebuild here and copy temp/ui-preview into the same Sites checkout's dist directory, preserving its .openai/hosting.json identity. Follow Sites hosting to commit, push, package and update that Site. GitHub automatically builds artifacts/screenshots; publishing the private Site is a separate agent action, not an unattended GitHub deployment.

For agent-side interactive checks, use Sites' supervised preview and the control-browser skill. Do not open loopback URLs in the cloud browser; use only the address prescribed by the Sites environment instructions. The deployed private URL is for the user; it is not reachable from the agent browser.

Do not add production credentials, user sessions or real database copies to this preview.
