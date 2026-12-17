# 2LA Noire — Work / Verification / Deploy Runbook

This file defines **procedure only**. Current feature/deploy facts belong in `docs/PROJECT_STATE.md`; architecture ownership belongs in `docs/ARCHITECTURE.md`.

## 1. Start of work

1. Fetch latest remote `main`.
2. Read `AGENTS.md`.
3. Read `docs/PROJECT_STATE.md`.
4. Review the last 5–10 merged `main` commits.
5. Use `FEATURE_MAP` or `ERROR_PLAYBOOK` for targeted discovery.
6. Read `BUSINESS_RULES` for game/product behavior.
7. Run `npm run project:status` when a local checkout exists.

Do not re-audit the whole repository by default.

### Planning / backlog hygiene

When the user asks what remains or what to build next:

1. start from current `PROJECT_STATE` and latest `main`;
2. treat open PRs and old roadmap/chat items as **candidates only**;
3. verify that the behavior is actually missing before presenting it as backlog;
4. remove/reclassify items already implemented;
5. respect explicit user deferrals even when an old PR says “next pass”.

A stale open PR is not a product requirement. In particular, old stacked UI PRs and historical CRM roadmap PRs may remain visible after their functionality has been superseded.

## 2. Hard PR budget (GPT/Codex only)

**Scope (owner decision 2026-10-04):** this budget applies to the GPT/Codex assistant only. It does **not** apply to Claude — the owner lifted it for Claude. Claude still keeps PRs coherent, runs each to green CI and does not loop on screenshot/fix/CI cycles.

For one user message/request:

- maximum **3 PRs**;
- after PR #3, stop repository writes and CI polling;
- provide a short handoff and wait for the user's next message;
- prefer 1 coherent PR where possible;
- never bypass the limit with parallel branches.

## 3. Default Git workflow

Preferred sequence:

`fresh green main -> focused branch -> targeted discovery -> focused checks -> coherent PR -> required CI -> merge -> verify main`

Single-writer rule:

- one active writer per branch;
- if ChatGPT/AI Studio/user moves the branch unexpectedly, stop and reconcile before continuing;
- never overwrite newer valid work with an older local/chat state.

## 4. Verification levels

### Level A — focused

Use the smallest relevant test while iterating.

Examples:

```bash
npx vitest run src/tests/closedEveningPaymentCompatibility.test.ts
npx vitest run src/tests/example.test.ts -t "specific behavior"
npm run project:affected -- <changed files>
```

### Level B — cheap project safety

After a coherent batch:

```bash
npm run project:verify:fast
```

This is release audit + dependency guard + TypeScript + ESLint without full Vitest/build/Playwright.

`npm run project:deps` fails on a new runtime import cycle or a new import against the layer direction (`lib/shared → db → services → routes`; UI never imports server/db code). Fix it by moving the shared code down a layer. When a PR removes cycles or violations, run `npx tsx src/scripts/checkDependencyCycles.ts --update` and commit the smaller `config/dependency-cycles-baseline.json`; never grow the baseline to make CI pass without the owner's agreement.

### Level C — release verification

When the change is coherent and a full local release gate is useful:

```bash
npm run project:verify
```

The ordinary PR merge gate is authoritative for non-browser checks.

### Playwright policy

Playwright is separate from the ordinary merge gate.

Run `.github/workflows/playwright-manual.yml` only when:

- the user explicitly asks for browser verification;
- a visual/live-game/browser-specific change needs it;
- a release verification request requires browser evidence.

Use the smallest relevant suite: `smoke`, `crm`, `live-game`, or `all`.

Green Playwright execution is not visual approval; inspect screenshots for clipping, overlap, hierarchy, player identity and mobile safe-area problems.

## 4a. Focused debugging / anti-stall loop

Use this for all bug reports, especially Telegram Live Game training, UI overlaps, unresponsive controls and browser tests. The assistant-level stop rules are in `AGENTS.md`.

### A. Reproduce one defect and identify the owning layer

Before editing, write a compact *bug card* (in your working notes or PR):

```text
Symptom / user action:
Expected → observed:
Reproduction (viewport / phase / exact control):
Evidence (error, log, screenshot, failing assertion):
Suspected owner / files:
One focused acceptance test:
Production behavior that must NOT change:
```

For **"button does nothing"** inspect, in order:

`rendered + enabled → actual hit target (overlay/pointer events) → capture/bubble guard → onClick → state transition → API/local persistence → parent completion callback`.

A click observed by Playwright is not proof of successful completion. Assert the final state and side effect (including no unintended CRM write for synthetic games). If the UI uses a modal, also test that its overlay does not block setup/recovery or confirmation controls.

For **a failing E2E** classify the failure *before changing code*:

- **Product defect:** correct fixture and real action expose broken UI/game behavior → fix its source and add a regression.
- **Fixture/test defect:** stale locator, wrong label, incomplete snapshot, storage/session-key mismatch, auth/sandbox cleanup, impossible game state → repair only the test harness, using the real production lifecycle as the reference.
- **Infrastructure failure:** runner unavailable, test never executed, browser install/network outage → report the blocker; don't change product behavior or soften assertions.

In Mafia training specifically, distinguish `LiveGameEngine` canonical production behavior from the training-only `JudgeConductCoach`, scripted input gate and synthetic fixtures. Don't redefine real nomination/voting/discipline rules or table geometry to make a lesson/test pass. Read `docs/BUSINESS_RULES.md` for rule questions.

### B. Cheap feedback before costly CI

Owner turnaround correction (2026-10-16): keep one requested block as one candidate. Do not mix completing an old PR with a new small fix unless it is a dependency. Before pushing, run all *connected* fixtures (including direct-service/minimal-schema readers after shared-service changes), then submit one coherent CI candidate. During external checks do the next independently authorized block; give a concrete result or blocker within60 seconds, rather than narrating waiting. Separate infrastructure failures from source defects. Do not add unrequested refinements after a candidate is green. Keep before/after capture in the same focused visual harness, using frozen baseline components and identical fixtures.


1. Read the exact source and the *first failing assertion*, along with screenshot/error context when interaction or layout is involved.
2. Make **one cause-based minimal fix**; where useful, add or update a focused regression.
3. Run the smallest relevant check: `npx vitest run src/tests/<relevant>.test.ts`, a targeted `--testNamePattern`, `npm run project:affected -- <changed files>`, or the single Playwright spec. On screenshots, inspect 360/390 px output.
4. When the focused case is green, run `npm run project:verify:fast` for a coherent batch; let the required PR CI run once the candidate is ready. Use broader Playwright only if the failure spans a whole journey, or for explicit release/visual verification.
5. If a focused regression fails **twice after attempted fixes**, pause patching. Check fixture setup order, storage/sandbox lifetime, real button labels, overlay interception, and the state after the click. State what new evidence would change the hypothesis before another edit.

An E2E of an end-of-game callback **must not** simulate hours of unrelated speeches if a saved, valid, isolated winner snapshot tests that callback. Conversely, a test of the whole night should cover the real night flow and proper transition, not just the existence of controls. Avoid one giant E2E combining otherwise independent, expensive scenarios; split into independent tests with explicit assertions.

**Never** make a red build green by reducing coverage, replacing genuine actions with arbitrary mocked state, increasing timeouts without evidence, `force: true` clicking through overlays, or altering a live-game rule for a fixture. A wrong expected label can be corrected once the actual UI is verified.

### C. CI / status checks without busy-waiting

- Use the **exact PR head SHA** as the identity of the tested code. An earlier green commit does not validate a later edit.
- Read the failing job log once, identify cause and do a targeted fix; don't run the same failed job repeatedly without change.
- CI may run asynchronously. Record workflow URL and status, and check only after a meaningful interval or after useful work has been done. Do **not** poll the same workflow dozens of times in a row.
- If no new work is available and CI is still pending, **end with a truthful handoff** rather than keeping the user waiting or claiming background execution. A future follow-up can retrieve the persisted PR/check status.
- Keep updates proportional to progress. Provide a real outcome, changed finding or exact blocker—not repeated "testing..." updates.
- Merge only when the required checks for the exact head pass and any required interactive/visual evidence is inspected; verify merged `main`. Distinguish merged, deployed and live-verified.

### D. Compact handoff template

```text
Change: [one-line behavior change]
Branch / PR / exact head SHA: ...
Focused check: passed/failed (exact spec)
Full CI: passed/failed/pending (exact workflow)
Unresolved: [one concrete symptom + evidence, or none]
Next single action: ...
main merged?: yes/no     Amvera deployed?: confirmed/unconfirmed
```

## CI scope and full verification (owner approved 2026-11-30)

PR and push-to-main CI classify the actual diff via `scripts/selectCiScope.mjs`. For reviewed local CRM/player UI changes, run smoke, domain, source-reference and Vitest related tests, plus typecheck, lint, dependency/data-safety checks and production build. Docs/browser-spec-only changes retain smoke and handoff/data-safety checks but do not rebuild production. Unknown or shared code, game engine, server/API, DB, dependency/config changes, removals or unresolved diff fall back to full CI; the container startup check stays mandatory there. The Python bot runs when its scope may be affected. No product tests are removed. Focused UI CI resolves explicit and related test files using Vitest, runs the exact union once, and logs overlap. If the graph cannot be resolved safely it retains both original CLI commands; actual failed tests never trigger a retry/fallback. A verification step compares the legacy CLI reports to the combined run when the planner, its selector or Vitest dependencies/config change (and on manual/scheduled runs).

The full functional suite also runs every day at 02:17 UTC and via manual dispatch. The separate UI preview workflow retains required affected-screen checks and full scheduled/manual audits. Independent live-game viewport cases can be distributed across the existing Playwright shards; the real card timer and all assertions remain unchanged. CodeQL and Gitleaks are unchanged.

The two selector unit suites use Node's test runner and execute explicitly in the CI scope job. They are excluded from Vitest discovery only to avoid collecting Node tests as empty Vitest suites. A failed selector test or a required job failure blocks merge. Check the CI scope JSON and exact run times for a real small PR before claiming a speedup.

## 5. CI failure handling

The Dockerfile's `NODE_BASE_IMAGE` defaults to the public ECR mirror for Amvera. GitHub CI selects the same official Node 24 Bookworm slim image from Docker Hub with a build argument, avoiding ECR's public data-limit429. Both build stages share that argument. Keep the container startup check; a successful web build alone is insufficient.


When a required job fails:

1. inspect the exact failed job/log;
2. identify the smallest failing layer;
3. fix/test that layer first;
4. batch related repair commits;
5. trigger full CI again only when the head is coherent.

The Vitest suite runs as five parallel `Tests (shard N/5)` jobs (each `--pool=forks --maxWorkers=1 --shard=N/5`); together they cover every test file. A failing shard names the failing file. Reproduce locally with the same shard command or run that file directly. `Release gate` requires `web`, all test shards, `bot-syntax` and `combined-container`.

Do not repeatedly rerun red jobs hoping they become green.

## 6. Database safety

### Opt-in read-only RSVP drift census

The cross-surface participant semantics audit (see `docs/AUDIT_LOG.md`, P2/P3) has an **offline, explicit, aggregate-only** inspector:

```bash
npx tsx src/scripts/auditEveningRsvpDrift.ts --db /path/to/authorized/existing.sqlite
```

Run **only** from an authorized environment that can already read the exact database file and has the project dependencies. The app does not invoke this tool on startup. There is no default DB path. The tool fails if the path is absent; opens with SQLite `readonly` and `fileMustExist`, plus `query_only`, and only selects grouped status/attendance counts. It never selects player IDs, nicknames, phones or evening identifiers and does not change migrations, data, check-pointing, financial records, bot delivery, or scheduling. **Do not copy the production DB into a repository or use a repository checkpoint as a substitute for current runtime data.**

The output separates open, completed and other evening scopes and compares *existing* raw SQL interpretations (agenda, bot, shortfall, analytics) with canonical RSVP normalization. The named count fields are evidence of possible drift, not permission to rewrite cancellation or payment behavior. Do not claim production occurrence based on synthetic test fixtures. If authorized runtime access is unavailable, record the inspection as **not performed**; no request for user identities or raw participant rows is necessary.

### Backend selection

For canonical Amvera production, `deploy/start-web.sh` is the runtime contract:

- `DATABASE_PATH=/data/mafia_crm.sqlite`;
- `DATABASE_BOOTSTRAP_FROM_CHECKPOINT=true`;
- Turso is retired; stale `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` variables are unset and rejected.

For the in-app manual sandbox:

- keep the existing single Amvera application;
- set `TEST_ACCESS_PASSWORD` as an Amvera secret with at least 12 characters;
- `deploy/start-web.sh` pins `TEST_DATABASE_PATH=/data/mafia_crm.test.sqlite`;
- open `/test-login` to enter as the test player or organizer;
- the signed test cookie selects the sandbox database per request;
- never initialize the sandbox from the production checkpoint or point `TEST_DATABASE_PATH` at `DATABASE_PATH`.

Never infer production persistence from an old env screenshot, `render.yaml` or stale docs; confirm the deployed start script and the persistent `/data` mount.

### Runtime precedence

A non-empty runtime database always wins over repository checkpoint data.

Never overwrite, reset, clean, restore or replace an existing non-empty `/data/mafia_crm.sqlite` during ordinary Git/deploy/bug-fix work.

### Repository checkpoint

Canonical recovery/bootstrap files:

- `mafia_crm.checkpoint.sqlite.gz.b64`
- `mafia_crm.checkpoint.meta.json`

Use guarded commands only:

```bash
npm run checkpoint:git-export
npm run checkpoint:git-import
```

The checkpoint is not production synchronization.

### Tournament format migration: snapshot and revert

`applyUnifiedTournamentFlowMigration` and `applyBogdanaTournamentStaff` (`src/db/applyUnifiedTournamentFlowMigration.ts`, run at start, skipped for in-memory databases) take a verified copy of the database first (SQLite backup API plus `integrity_check`, file `pre-tournament-unify-<time>.sqlite` in `SQLITE_BACKUP_DIR`, default `<database folder>/backups`, `/data/backups` in production; the regular 6-hourly backup cleanup does not touch it). If the snapshot fails, nothing is migrated and the next start tries again. Each migration writes a completed marker to `migration_history` with every changed value, and the matching `revertUnifiedTournamentFlowMigration` / `revertBogdanaTournamentStaff` put the registrations, flag, judge, organizer and per-game judge back (the marker becomes `reverted` and the migration does not run again). Revert by a function call or, for a full rollback, by restoring the snapshot as the owner decides (never during ordinary deploys). `bogdana_tournament_staff_v1` is not recorded when the nicknames «Чагин» / «Богданчик» are not unique; it is tried again at the next start.

### Canonical SQLite backups

The product DB is backed up by `deploy/backup-sqlite.cjs` into `/data/backups/` using SQLite's backup API. A backup is considered successful only after the standalone file passes `integrity_check`.

Restore drill (read-only with respect to production):

```bash
npm run backup:verify
# or
npm run backup:verify -- /data/backups/mafia_crm-<timestamp>.sqlite
```

The command copies the selected backup to an isolated temporary path, opens only the copy, runs `integrity_check` and verifies core tables. It never replaces the live DB.

The Python bot's legacy `mafia_crm.db` backup is not a product-data recovery source. Production does not start the old Telegram daily-backup task; canonical backups belong to the Node SQLite worker.

Before destructive data work, establish target DB, reason, backup/recovery path and explicit user approval.

## 7. Financial/payment incident procedure

Functional-audit regression checks: `npx vitest run src/tests/functionalAuditRegression.test.ts src/tests/useLiveGameCheckpointSync.test.tsx src/tests/closedEveningPaymentCompatibility.test.ts src/tests/liveGameCheckpoint.test.ts`. Financial checks use synthetic in-memory data; they are not authorization to reconcile or repair real payment history.

After the checkpoint revision release, refresh old open browser clients. An older/unversioned writer cannot overwrite an existing server copy. If the warning appears, the judge chooses the server copy (replaces this device's state and reloads) or explicitly keeps this device's current game (rechecks the latest server revision before writing). A subsequent competing save still conflicts; ordinary Undo does not. Failed server backups never block local gameplay. Check both an assigned judge's player session and a full organizer session when verifying access.

Payment bugs are ledger/data-safety work.

If the UI says “nothing happened” or SQLite reports a unique constraint on `financial_transactions`:

1. inspect the server response/error before changing optimistic UI;
2. trace the exact payment/reconciliation service;
3. inspect `source_type`, `source_id`, `type` and the unique-key contract;
4. make retries idempotent with the intended UPSERT/accumulation semantics;
5. add a regression test with an already-existing ledger adjustment;
6. **never delete ledger rows, reset the product DB or import a checkpoint to clear the conflict**.

Canonical closed-evening paths are documented in `ARCHITECTURE` / `FEATURE_MAP`, especially:

- `closedEveningPaymentService.ts`;
- `eveningPaymentPricingService.ts`.

After a payment fix, verify both the dedicated payments surface and the ordinary participant/workboard action path if both can trigger the same server behavior.

## 8. Pending game-save recovery procedure

If a conducted game exists but final save/retry reports a roster conflict:

1. do not disable server roster-protection globally;
2. compare current server roster with stale local pending-save identities;
3. preserve server `player_id` / `participant_id` as canonical;
4. rebase unsent gameplay/protocol detail by seat when safe;
5. keep the pending game editable in correction mode;
6. clear local outbox state only after successful server confirmation.

Do not mutate production game identity by guessing from an old browser payload.

### SQLite connection settings

Every WAL connection opens with `synchronous = NORMAL` (owner decision 2026-10-22: faster writes on the network disk; an app crash loses nothing and the file never corrupts, but a power loss or host crash may drop the last committed seconds) and a ~32 MB page cache (`cache_size = -32000`). Schema guards that workers call on every tick run once per connection (`src/db/oncePerDatabase.ts`), never remembered inside a transaction. Slow statements are listed for organizers at `/api/health/performance/queries`. To name what blocks the event loop, an organizer can take a summarised CPU profile of the next 5–90 seconds with `GET /api/health/performance/profile?seconds=65`; it returns top functions by self time and the longest busy stretches with stacks. One profile runs at a time, and it is read-only.

## 9. Combined Amvera deployment

Cookie-authenticated browser writes pass `cookieCsrfProtection` after `cookieParser` in both app entry points. An explicit trusted application Origin (or same-origin Fetch Metadata / trusted Referer fallback) is required; an explicit double-submit `csrf_token` / `X-CSRF-Token` pair is also accepted. Non-browser API clients without browser metadata retain their existing credential path. Public welcome signup/booking never authorizes by cookie and retains its separate bearer/CORS contract. Regression tests: `cookieCsrfProtection.test.ts`, `guestBooking.test.ts` (untrusted sibling Origin). Do not remove this guard to fix an integration; check the actual Origin and configured app aliases.

**Amvera sometimes misses a merge** (seen after #1000 and #1006, 2026-10-22/23). Its mirror commit (`getCommitHistory`, author «amvera», «Merge branch 'main'») stays on the previous SHA, and `/api/health/runtime` keeps the old `build.sha`. `rebuildProject` rebuilds the mirror as it is; it does not fetch GitHub. The next merge to `main` brings every missed commit with it. Check `build.sha` after each merge and never report a merge as deployed until it changes.

Canonical target: one Docker application from `fainta7x/Newmafiabot` `main` running nginx + Node + Python bot.

Required runtime contract includes:

- `NODE_ENV=production`;
- persistent Amvera mount `/data`;
- `deploy/start-web.sh` hard-pinning `DATABASE_PATH=/data/mafia_crm.sqlite` and unsetting Turso variables;
- `DATABASE_BOOTSTRAP_FROM_CHECKPOINT=true` only as a first-bootstrap guard; a non-empty product DB always wins;
- `SEED_DEMO_DATA=false`;
- `ORGANIZER_PASSWORD`, `JWT_SECRET`, `BOT_API_SECRET`;
- `TELEGRAM_BOT_TOKEN`;
- `USE_WEBHOOK=true`;
- `WEBHOOK_URL=https://<amvera-domain>`;
- `BOT_API_BASE_URL=https://<amvera-domain>`;
- `PLAYER_APP_URL=https://<amvera-domain>`;
- optional `LIVE_BROADCAST_SECRET=<stable-random-secret>` for an OBS URL that survives `JWT_SECRET` rotation; without it the OBS token is derived from `JWT_SECRET`;
- `BOT_SERVICE_URL=http://127.0.0.1:8081`;
- configured Telegram destination/admin and VK/Gemini secrets where used.

Do not configure Turso variables: Turso is no longer a supported runtime database. Do not import a checkpoint during an ordinary deploy.

**Bot outage alerts (Python `runtime_alerts.py`).** The bot probes `/api/health/runtime` every `RUNTIME_ALERT_INTERVAL_SECONDS` (30) and tells the recipients in `RUNTIME_ALERT_RECIPIENT_IDS` about an outage only after `RUNTIME_ALERT_FAILURE_THRESHOLD` (2) consecutive failures that last at least `RUNTIME_ALERT_MIN_OUTAGE_SECONDS` (420, so a restart after a new build stays silent); a «recovered» message is sent only after such an alert.

### After every meaningful deploy

1. identify the exact intended `main` SHA;
2. verify Amvera deployment logs show web/bot/nginx running;
3. verify `/api/health` -> HTTP 200 / `status=ok`;
4. verify `/api/health/runtime` -> HTTP 200 and deep dependencies healthy;
   - `build.sha` in the same response must equal the `main` SHA you meant to deploy (`build.source: unknown` means the image was built without `.git/HEAD`/refs; see `.dockerignore`);
5. verify Telegram webhook points to `<amvera-domain>/webhook` when Telegram changed or deployment identity is uncertain;
6. open the Mini App and confirm current player/evening data when relevant;
7. verify one or two recent SQLite-backed data markers and, for storage-related releases, the latest `/data/backups` snapshot;
8. run a **targeted behavior check for the bug just fixed** (for example payment mark/unmark after a payment release), not a generic destructive smoke test.

For an OBS broadcast release, additionally:

1. open an active draft game as the organizer/assigned judge and copy the OBS URL from the monitor button;
2. keep the URL private because it exposes spectator roles and state;
3. configure OBS Browser Source once at `1920×1080` with the transparent page background;
4. verify nominations appear in order, partial ballot collection stays hidden and the complete voter map appears only after the judge fixes the result;
5. briefly interrupt the phone network and confirm Live Game continues locally, the overlay keeps its last frame and catches up after reconnection;
6. remember that one main relay channel supports one streamed table at a time.

For the OBS Studio remote bridge, additionally:

1. on the laptop, use OBS Studio 28 or newer and open `Tools -> WebSocket Server Settings`;
2. enable the WebSocket server on the default port `4455` and set a password;
3. open the active game in the organizer cabinet, press the monitor button, create a ten-minute connection code and open `/obs-bridge` on that laptop;
4. enter the code and then the OBS WebSocket password on the laptop page; the password must never be entered on the phone or stored in server configuration;
5. keep `/obs-bridge` open while using the integration and verify that the phone shows the OBS version, current scene and current stream/recording state;
6. if the laptop is lost or replaced, use `Отвязать ноутбук` before pairing another one.

Only after these checks may a release be called **runtime verified**.

### Freezes and slowness

When the owner reports a freeze («лагает 5–10 секунд»), read `GET /api/health/performance` first, before changing anything and ideally within five minutes of the freeze (it keeps five minutes): the longest event-loop stall, the slowest requests (the route template, never the real URL), the slowest database transactions with the code location that opened them, and what is running right now. A stall of a second or more is also written to the application log as `[PERF]`. Do not guess a cause from the symptom alone; name the route or the transaction first (`docs/ERROR_PLAYBOOK.md`).

### Amvera probes

Use shallow startup/liveness only:

```yaml
startupProbe:
  httpGet:
    path: /api/health
    port: 8080
  periodSeconds: 10
  timeoutSeconds: 5
  failureThreshold: 30
livenessProbe:
  httpGet:
    path: /api/health
    port: 8080
  periodSeconds: 30
  timeoutSeconds: 5
  failureThreshold: 3
```

Do not point Kubernetes liveness/readiness at `/api/health/runtime`; database/Telegram degradation must remain observable without forcing the web app into a restart loop.

Enable Amvera failure email as a secondary alert channel.

### Independent GitHub → Telegram monitor

Actions secrets:

- `TELEGRAM_MONITOR_BOT_TOKEN`;
- `TELEGRAM_MONITOR_CHAT_IDS`.

Optional variable if the public origin changes:

- `RUNTIME_MONITOR_BASE_URL`.

Use the manual test-notification input after configuration and leave the scheduled monitor enabled. The workflow also probes production on every push to `main` so a merge gets an immediate non-destructive health check even when GitHub's scheduled Actions are delayed. A push-triggered green probe proves only that the **current deployed production** is healthy at that moment; it does **not** prove that Amvera has already deployed the pushed SHA. It uses the same incident/recovery state as the scheduled monitor rather than a second alert path. Scheduled Actions are best-effort and their five-minute cron must not be treated as a five-minute availability SLA. See `docs/telegram-runtime-health.md`.

## 10. Live Game betting runtime verification

Betting is enabled by default. `LIVE_BETTING_ENABLED=false` is an emergency kill switch and must not be used as the normal configured state.

After deployment:

1. confirm the deployed SHA;
2. start a disposable/test club game with a canonical judge and ten seats;
3. confirm the judge leaves role dealing immediately, without waiting for notifications;
4. confirm exactly one eight-minute pool appears and a repeated start does not change its ID or deadline;
5. confirm one eligible spectator can place an idempotent token bet while seated players and the judge are rejected;
6. confirm Telegram/VK notification diagnostics are queued/sent without duplicate delivery;
7. close/settle or refund the test pool and verify ledger balances once.

If betting fails during a real evening, set `LIVE_BETTING_ENABLED=false` and redeploy/restart only if necessary. Continue conducting games; do not alter or delete existing pool, bet or ledger rows. Re-enable by setting the variable to `true` (or removing it) only after the underlying runtime fault is understood.

## 11. Telegram runtime verification

Preferred order:

1. intended `main` deployed;
2. public deep runtime health;
3. organizer Telegram health;
4. token/API/webhook/internal bot-service state;
5. one known target if send testing is necessary;
6. verify app/outbox/response state.

Do not use a club-wide announcement as a smoke test.

When testing RSVP behavior, verify coarse response and exact game-slot plan separately.

When closing an evening, verify the old Telegram announcement/history remains useful and is not overwritten by only “registration closed”.

## 12. VK runtime verification

Preferred order:

1. intended `main` deployed;
2. organizer VK health;
3. API identity/callback/OAuth state;
4. minimal targeted sync if needed;
5. join/respond/reconcile path.

See `docs/vk-runtime-health.md`.

## 13. Legacy Render

Render configuration remains historical/fallback. It is not the canonical combined runtime.

If rollback to legacy hosting is ever required, treat hosting rollback and product-data rollback as separate operations. Do not replace the canonical SQLite file implicitly.

## 13a. Read-only production diagnostics (owner, 2026-10-22)

Rule owner: `AGENTS.md` §4d. Use before asking the owner for data.

```bash
BASE=https://2la-noire-chagina7x.waw0.amvera.tech          # the deployed app
JAR="$SCRATCHPAD/prod.jar"                                  # cookie jar in the scratchpad, never in the repo
curl -sS -c "$JAR" -H 'Content-Type: application/json' \
  -d "{\"password\":\"$ORGANIZER_PASSWORD\"}" "$BASE/api/auth/login" -o /dev/null -w '%{http_code}\n'   # 200
curl -sS -b "$JAR" "$BASE/api/evenings"                                   # list, then pick an id
curl -sS -b "$JAR" "$BASE/api/evenings/<id>"                              # evening, participants, games (protocol_text)
curl -sS -b "$JAR" "$BASE/api/evenings/<id>/route"                        # route steps and what is open
curl -sS -b "$JAR" "$BASE/api/evenings/<id>/payments"                     # money by player
```

- GET only; never print the password or the cookie; do not commit the output (it holds personal data) — quote only the numbers needed.
- In the cloud session the permission mode must be «Accept edits» (the «Auto» classifier refuses production reads and edits of the instruction files).
- Find other read routes in `docs/FEATURE_MAP.md` and `src/server/routes/`. The login is rate-limited; log in once per session.
- No write calls, no database file access, no checkpoint commands: those stay under §7 of `AGENTS.md`. A data fix the owner asked for goes through the app's own route and is confirmed with the owner first.

## 14. Dependency/security work

Use read-only diagnostics first:

```bash
npm audit --json
npm ls <package>
```

- distinguish production vs development findings;
- prefer compatible patched updates;
- never use `npm audit fix --force` blindly;
- do not merge Dependabot merely because it is open; run project CI and inspect breaking-risk packages.

## 15. Legacy/stale PR cleanup

Before using an old open PR as work:

1. read its original base/head intent;
2. compare the intended behavior with current `main`;
3. if current main already implements/supersedes it, mark it historical rather than adding it to backlog;
4. only revive/rebase it when a concrete missing behavior remains.

Before deleting legacy-looking source files, also confirm imports, route mounts and build transforms. Names are not proof of dead code.

## 16. Documentation responsibility

- `PROJECT_STATE` — current product/deploy state and queue.
- `ARCHITECTURE` — subsystem/runtime ownership.
- `FEATURE_MAP` — first-hop routing.
- `BUSINESS_RULES` — approved game/product behavior.
- `ERROR_PLAYBOOK` — symptom-first diagnostics.
- `DESIGN_SYSTEM` — durable visual contract.
- this file — procedure.
- `AGENTS.md` — assistant work contract/precedence.

When a planned feature is completed, update/remove its stale backlog state. Do not leave old instructions that tell future sessions to rebuild an already-existing subsystem.

## 17. End-of-task handoff

Report:

- PR/merge/main SHA;
- CI result;
- what changed;
- unresolved work;
- runtime verification still needed;
- one caution if applicable.

Always distinguish:

- **green main**;
- **deployed main**;
- **runtime verified**.

## Stress walks (manual)

Random-walk taps over everything tappable, with the layout audit after each tap and a failure on any page error (owner, 2026-11-02). Not in CI (minutes long); run when a screen is rebuilt or before a release:

```bash
cd e2e && STRESS=1 STRESS_REPORT=1 npx playwright test -c playwright.config.mjs tests/live-game-stress.spec.mjs
cd e2e && STRESS=1 STRESS_WIDTHS=390 STRESS_STEPS=25 npx playwright test -c playwright.config.mjs tests/app-stress.spec.mjs
```

`STRESS_SEED`, `STRESS_STEPS`, `STRESS_PAGES` narrow the run. One playwright at a time (port 4173) and no edits of `src/` during a run. A finding is fixed at its cause; the first screenshot of each kind is in the test output folder.

## Layout and text audit

The gate itself is in `AGENTS.md` (Layout and text gate). The detector (`auditScreen` in `e2e/tests/support/layoutAudit.mjs`, used by `e2e/tests/live-game-text-audit.spec.mjs`) runs in the page on every screen of the route and reports: text runs that share pixels with nothing opaque between them; labels shortened by `text-overflow` or a line clamp; text sticking out of a box that hides overflow or out of the window; text with a button, badge, icon or card drawn over part of it (three points across the visible text); buttons with something drawn (a background, a blur, text — also `pointer-events: none` badges) over their centre or an inner corner; buttons with neither a visible caption nor an icon. What lies under an open window (a large fixed layer), passing notices (`role="status"`), page content scrolled under the bottom menu, items half-shown in a strip that scrolls sideways and a layer marked `data-layout-cover="intended"` (an approved design that covers on purpose, e.g. the OBS «Убит» ribbon; a new one needs the owner's «да») are left alone. The whole-app route is `e2e/tests/app-text-audit.spec.mjs`.

Run it locally (vite on 5199, the pre-installed Chromium):

```
npx vite --port 5199 &
cd e2e && FONTCONFIG_FILE=$PWD/fonts-ci.conf LIVE_TEXT_AUDIT_REPORT=1 PLAYWRIGHT_BASE_URL=http://127.0.0.1:5199 npx playwright test tests/live-game-text-audit.spec.mjs
```

`e2e/fonts-ci.conf` hides the locally installed Inter so the page renders in the fonts CI has (DejaVu Sans, wider); without it a local run passes labels that CI cuts. Phones run twice, the second time in a wider font (DejaVu Sans with a little letter spacing): CI's Chrome on Ubuntu renders wider than a local Chromium with Inter, and real phones differ too, so a label that only just fits fails. A one-line label that may meet a long nickname or a wide font uses `FitText` (`src/components/ui/FitText.tsx`), which shrinks its font until it fits. `LIVE_TEXT_AUDIT_REPORT=1` prints every finding per screen and viewport; each screen's screenshot is in the test output folder. After changing the detector run its self-test first, `e2e/tests/layout-audit-detector.spec.mjs` (small pages with one known defect each, plus clean ones); add a case for every defect class it learns. The self-test runs in the UI preview CI too.

## Automatic UI preview

The user-approved UI preview workflow automatically builds isolated pages and mobile evidence for relevant PR updates, including drafts. Follow [UI_PREVIEW](UI_PREVIEW.md) for artifacts, private publishing and the supported agent-browser path. It needs no manual workflow dispatch. Broad manual Playwright suites retain their separate release role.
# Emergency weekly publishing pause

Publishing runs by default. Setting `WEEKLY_EVENING_AUTOMATION_ENABLED=false` on Amvera pauses it (the flag was opt-in until 2026-09-26; after the repeated-publication incident of 2026-09-25 the safeguards below were added and the default became on). While paused:

- the weekly calendar reconciler does not create evenings or publish Monday announcements;
- the Telegram sync outbox keeps queued jobs without sending them;
- the periodic VK evening worker does not refresh posts;
- automatic shortfall calls and cancellations stop, and queued personal Telegram/VK cancellation notices and organizer shortfall prompts are held.

Other personal and organizer notifications continue. The evening's «Приглашения и анонсы» panel shows that publishing is paused. The flag affects this application instance only and does not revoke Telegram or VK tokens used by another instance, so a second running bot with the same token is still a duplicate source.

Duplicate safeguards (so the pause is not needed for normal work):

- Bot (`handlers/crm_telegram_publishing.py`, `crm_evening_announcement.py`, `crm_recruitment_publishing.py`): one publication run at a time per evening, one router run at a time; a post whose record could not be saved is deleted so a retry publishes exactly one; the pinned public router is recreated only when Telegram says the old message is gone, never after a temporary error.
- Web outbox (`telegramSyncOutboxService.ts`): invitation/reminder jobs for an evening that has started, closed or been cancelled are dropped; final bot answers (4xx, `partial_delivery`) are not retried; every job stops after 12 attempts.
- Shortfall group call (`eveningShortfallService.ts`): recorded before sending and posted at most once; a failed call notifies the organizer instead of repeating.
- VK (`vkDirectJoinPublishingService.ts`): a definite VK refusal may be retried; an unknown outcome (network error, VK codes 1 and 10) keeps the claim, and the evening's VK card asks the organizer to check the group and offers «Поста нет — опубликовать».
- Cancellation and shortfall notices older than 6 hours are closed without sending when the pause ends.
- A cancelled Friday reserves its date: the rolling calendar never creates a replacement.

### Weekly development snapshot

Use [DEVELOPMENT_SNAPSHOT.md](DEVELOPMENT_SNAPSHOT.md) for the reviewed data projection, scoped credentials, encrypted Actions artifact, first-run verification and local-only decryption. Never restore this projection into production or the shared sandbox.

## GitHub PR updates in the existing club bot

The Python bot runs `github_pr_notifications.github_pr_notification_task` from `main.py`, parallel to existing organizer notices. It polls the **public** GitHub PR list every 30 seconds (`GITHUB_PR_POLL_SECONDS`, minimum 15) with a conditional `If-None-Match` request: an unchanged answer is HTTP 304 and does not count against the unauthenticated rate limit. No API tokens, webhooks, GitHub Actions secrets or second bot. Messages go to the existing `ORGANIZER_NOTIFICATION_IDS` recipient list; if none is configured the task logs that it is disabled. It never sends to club player channels.

The owner gets a message **at once when a PR is opened, merged or closed** (owner request 2026-10-12). Check results are **not** pushed; the command `/prs` (organizers and bot admins only) shows what is open right now and how far its checks are («в проверке», «проверки пройдены», «тесты не прошли», Release gate + Secret scan + both CodeQL jobs) plus the three latest merges. Colours and authorship (owner request 2026-10-12): every PR line carries one colour — 🟢 merged, 🟡 in work or checks running, 🔵 checks passed but **not merged yet**, 🔴 tests failed, ⚪ closed — and the author, 🤖 Claude (branch `claude/…` or the Claude Code footer in the body) or 💬 GPT (everything else); `/prs` is deliberately compact (owner, 2026-10-12): one line per PR — colour, number, short title, author — open ones under «PR клуба», the last three merges under «Недавно слито», one-line legend at the bottom. A PR opened and merged between two polls is still announced when it closed within the last 10 minutes. Every message links to the PR; merged-to-main is explicitly not claimed to be deployed on Amvera.

A state file `/data/github_pr_notifications.json` on persistent Amvera storage prevents replaying old PRs or duplicating notifications after restarts. The first successful poll only records baseline status; it deliberately does not spam historical PRs. The monitor acquires a cross-process file lock for rolling-deploy overlap. The file is notification-only metadata and never touches the production SQLite database. Do not delete it unless deliberately resetting notification history.

Verification: `python -m unittest tests.test_github_pr_notifications` and the required Python release-gate job. After code merges to GitHub, **deploy to Amvera** and confirm that the existing organizer private recipient gets a message when the next PR is opened or merged, and that `/prs` answers. No user-provided token/chat ID or GitHub secret setup is required.


## CRM «Проект» screen (owner request 2026-10-12)

Read-only, organizer only. The cards are parsed at request time from `docs/PROJECT_STATE.md` that ships in the image (so a merge to `main` shows after the next deploy); the direction is a keyword guess and the status comes from the file's own structure («Waiting on the owner», «ACTIVE», the queue), so keep new entries in those sections. The «PR» tab reads the public GitHub API (cached for a minute, same colours and authorship rule as the bot's `/prs`); set `GITHUB_TOKEN` in the environment only if the unauthenticated rate limit is hit. If GitHub is unreachable the tab says so and the cards still work.

## Public post with unknown outcome

Open «Дела → Проверить публикации» and inspect the displayed channel/topic and original text. Check the actual channel. If the post exists, choose «Пост вышел», optionally record its URL/ID, and confirm. If it is absent, choose «Проверил: поста нет» and confirm the second step; this records the actor/current attempt and permits one replay of the saved request to its original target. A stale decision returns409 and requires refreshing. A request still in flight is not manually recoverable until its15-minute lease expires.

Old imported attempts may have no saved request. The UI identifies these; absence releases the original publisher only, rather than inventing an old image/request or reopening completed history. If the original evening/tournament is no longer eligible, leave it closed. Never delete publication rows or clear uncertainty through ad-hoc SQL. Published rows, prior announcements and player records are not deleted.

`publication_delivery_decisions` retains actor, attempt, decision and evidence; `publication_deliveries` retains frozen requests and remote IDs. Normal GETs expose readable metadata, never photo bytes. A crash between absence confirmation and replay leaves a visible ready entry; use its permitted-repeat action. Startup cutover is additive and independently marked in each selected SQLite database; no manual production migration is needed for a normal deployment.


### Static delivery verification

Production nginx compresses HTML and eligible CSS/JS/SVG above 1024 bytes with gzip, varying by Accept-Encoding. `productionStatic` sets one-year immutable caching only for hashed Vite files directly inside dist/assets; HTML, sw.js and ordinary files retain default revalidation. Both Node entry points use the helper. After deployment verify Content-Encoding/Vary on a JS request advertising gzip, Cache-Control on a hashed file, and fresh HTML/worker loading; do not infer production speed from bundle sizes.

Local reproduction after npm run build, with Docker available: `python docs/audit/2026-11-15/static-delivery-probe.py`. It creates a temporary nginx container, applies the production gzip settings to static test delivery, verifies the decompressed body and cleans up. The production proxy configuration itself is checked separately with nginx -t; the local probe does not validate deployed upstreams or client CPU.

### Repair a club announcement already present in Telegram

In the open club evening's «Анонс в Telegram и ВК» panel, the club owner can use
«Обновить существующий пост» with the link copied from the original **message**
in the configured club signup topic (not the topic link alone). Check that the
message is the intended announcement, then confirm. The bot edits only that
message using the evening's current text and buttons, binds the message after
Telegram acknowledges the edit, and does not send anything to Telegram, VK,
or private chats. Do not select «Синхронизировать основной анонс» as a fallback:
that command can publish a duplicate. If the result is uncertain, repeat with
the same link; the outstanding adoption blocks weekly delivery for that
evening. If Telegram definitively cannot find the message, stop and investigate
its identity rather than sending a replacement.

If the first game is also missing from the CRM schedule, optionally select
«Вернуть пропавшую первую игру» and enter the original Moscow time. This adds
exactly one same-day game immediately before the current first game, with the
same duration. Existing games, reservations, and seats keep their times and
IDs. The action stops if another open evening overlaps at the same venue.
The schedule is written before the bot edits Telegram; if Telegram does not
confirm the edit, retry the same link with the same time. It does not add a
second game. If the original message is missing, verify it before retrying.
