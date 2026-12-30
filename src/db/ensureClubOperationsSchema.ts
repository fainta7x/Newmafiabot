import { ensurePersonalClubPriceSchema } from './ensurePersonalClubPriceSchema.ts';
import type { DatabaseWrapper } from './index.ts';
import { normalizeEveningFormat } from '../lib/eveningFormat.ts';
import { canHostEveningFormat } from '../lib/hostFormats.ts';
import { ensureOrganizerPlayerAccessSchema, PRIMARY_ORGANIZER_PLAYER_ID } from './ensureOrganizerPlayerAccessSchema.ts';
import { ensureEveningFeeWaiverTables } from './ensureLegacyRegularWaiverProtection.ts';

const ensuredDatabases = new WeakSet<object>();
export const CRM_PAY_003_HISTORICAL_MIGRATION = 'crm_pay_003_historical_casual_pricing_v1';
export const CRM_PAY_003_R2_HISTORICAL_MIGRATION = 'crm_pay_003_r2_evening_specific_fee_exemptions_v1';
// R2 was deployed before every historical pricing correction was present. A database
// that already completed that marker must receive one fresh canonical pass instead
// of keeping legacy 500/600 ₽ participant rows forever.
export const CRM_PAY_003_STALE_DEBT_REPAIR_MIGRATION = 'crm_pay_003_stale_regular_debt_repair_v1';

async function ensurePlayerAccessColumns(db: DatabaseWrapper) {
  const columns = await db.all<{ name: string }>('PRAGMA table_info(players)');
  if (!columns.some((column) => column.name === 'game_level')) {
    await db.run("ALTER TABLE players ADD COLUMN game_level TEXT NOT NULL DEFAULT 'club'");
  }
  if (!columns.some((column) => column.name === 'club_role')) {
    await db.run("ALTER TABLE players ADD COLUMN club_role TEXT NOT NULL DEFAULT 'member'");
  }
}

async function normalizeRegularEveningDefaults(db: DatabaseWrapper, now: string) {
  const rows = await db.all<any>('SELECT id, format, default_price FROM game_evenings');
  for (const row of rows) {
    if (normalizeEveningFormat(row.format) !== 'CASUAL' || Number(row.default_price || 0) === 100) continue;
    await db.run(
      'UPDATE game_evenings SET default_price = 100, updated_at = ? WHERE id = ?',
      [now, String(row.id)],
    );
  }
}

async function clearRegularPlannedCharges(db: DatabaseWrapper, now: string) {
  const rows = await db.all<any>(`
    SELECT ep.id, ep.amount_due, ep.amount_paid, ep.payment_status, e.format
      FROM evening_participants ep
      JOIN game_evenings e ON e.id = ep.evening_id
     WHERE COALESCE(ep.attendance_status, 'pending') = 'pending'
       AND e.status != 'completed'
       AND e.settled_at IS NULL
  `);
  for (const row of rows) {
    if (normalizeEveningFormat(row.format) !== 'CASUAL') continue;
    const recordedPaid = Math.max(0, Number(row.amount_paid || 0));
    const nextStatus = recordedPaid > 0 ? 'paid' : 'waived';
    if (Number(row.amount_due || 0) === 0 && String(row.payment_status || '') === nextStatus) continue;
    await db.run(
      'UPDATE evening_participants SET amount_due = 0, payment_status = ?, updated_at = ? WHERE id = ?',
      [nextStatus, now, String(row.id)],
    );
  }
}

async function ensureApplicationMigrationHistory(db: DatabaseWrapper) {
  await db.run(`
    CREATE TABLE IF NOT EXISTS application_migration_history (
      migration_key TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      total_count INTEGER NOT NULL DEFAULT 0,
      processed_count INTEGER NOT NULL DEFAULT 0,
      last_evening_id TEXT,
      failed_evening_id TEXT,
      error_message TEXT,
      updated_at TEXT NOT NULL
    )
  `);
}

async function ensureEveningFeeEvidenceSchema(db: DatabaseWrapper) {
  // «Продление вечера» (owner, 2026-10-12): what the club paid the venue for extra time, split between the players of the
  // last `games_count` games. Only the organizer's input is stored; the shares are always recalculated from the games.
  await db.run(`
    CREATE TABLE IF NOT EXISTS evening_extensions (
      id TEXT PRIMARY KEY,
      evening_id TEXT NOT NULL REFERENCES game_evenings(id) ON DELETE CASCADE,
      games_count INTEGER NOT NULL CHECK (games_count > 0),
      amount INTEGER NOT NULL CHECK (amount > 0),
      note TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL
    )
  `);
  await db.run(`
    CREATE INDEX IF NOT EXISTS idx_evening_extensions_evening
      ON evening_extensions(evening_id)
  `);
  await ensureEveningFeeWaiverTables(db);
  await db.run(`
    CREATE INDEX IF NOT EXISTS idx_evening_fee_waivers_evening
      ON evening_fee_waivers(evening_id)
  `);
  await db.run(`
    CREATE INDEX IF NOT EXISTS idx_evening_fee_waiver_diag_evening
      ON evening_fee_waiver_migration_diagnostics(evening_id, status)
  `);
}

async function ensureCanonicalRegularTablePricing(db: DatabaseWrapper, now: string) {
  // Normalize historical regular table rows immediately. This makes every mounted
  // public/organizer read canonical even if an old row still contains 400/500/600.
  await db.run(`
    UPDATE evening_tables
       SET default_price = 100,
           updated_at = ?
     WHERE COALESCE(default_price, 0) != 100
       AND evening_id IN (
         SELECT id FROM game_evenings
          WHERE upper(COALESCE(format, 'CASUAL')) IN ('CASUAL', 'STANDARD', '')
       )
  `, [now]);

  // The legacy mounted table routes still accept arbitrary default_price. Enforce
  // canonical persistence at the DB boundary so their post-write SELECT can only
  // return 100 for a table owned by a regular evening.
  await db.run('DROP TRIGGER IF EXISTS trg_regular_table_price_insert');
  await db.run('DROP TRIGGER IF EXISTS trg_regular_table_price_update');
  await db.run('DROP TRIGGER IF EXISTS trg_regular_evening_table_price_conversion');
  await db.run(`
    CREATE TRIGGER trg_regular_table_price_insert
    AFTER INSERT ON evening_tables
    WHEN EXISTS (
      SELECT 1 FROM game_evenings e
       WHERE e.id = NEW.evening_id
         AND upper(COALESCE(e.format, 'CASUAL')) IN ('CASUAL', 'STANDARD', '')
    )
      AND COALESCE(NEW.default_price, 0) != 100
    BEGIN
      UPDATE evening_tables SET default_price = 100 WHERE id = NEW.id;
    END
  `);
  await db.run(`
    CREATE TRIGGER trg_regular_table_price_update
    AFTER UPDATE OF default_price, evening_id ON evening_tables
    WHEN EXISTS (
      SELECT 1 FROM game_evenings e
       WHERE e.id = NEW.evening_id
         AND upper(COALESCE(e.format, 'CASUAL')) IN ('CASUAL', 'STANDARD', '')
    )
      AND COALESCE(NEW.default_price, 0) != 100
    BEGIN
      UPDATE evening_tables SET default_price = 100 WHERE id = NEW.id;
    END
  `);
  await db.run(`
    CREATE TRIGGER trg_regular_evening_table_price_conversion
    AFTER UPDATE OF format ON game_evenings
    WHEN upper(COALESCE(NEW.format, 'CASUAL')) IN ('CASUAL', 'STANDARD', '')
    BEGIN
      UPDATE game_evenings SET default_price = 100 WHERE id = NEW.id AND COALESCE(default_price, 0) != 100;
      UPDATE evening_tables SET default_price = 100, updated_at = NEW.updated_at WHERE evening_id = NEW.id AND COALESCE(default_price, 0) != 100;
    END
  `);
}

const hasExplicitLegacyWaiverNote = (value: unknown): boolean => {
  const note = String(value || '').trim().toLowerCase();
  if (!note) return false;
  return ['waiv', 'free', 'бесплат', 'освобожд', 'льгот'].some((marker) => note.includes(marker));
};

async function migrateLegacyRegularWaiversForR2(db: DatabaseWrapper): Promise<void> {
  await ensureEveningFeeEvidenceSchema(db);
  const rows = await db.all<any>(`
    SELECT ep.id AS participant_id, ep.evening_id, ep.player_id, ep.notes,
           ep.amount_due, ep.amount_paid, ep.payment_status, ep.attendance_status,
           p.club_role, p.judge_level,
           s.organizer_player_id,
           CASE WHEN w.participant_id IS NULL THEN 0 ELSE 1 END AS already_migrated,
           CASE WHEN d.participant_id IS NULL THEN 0 ELSE 1 END AS already_diagnostic
      FROM evening_participants ep
      JOIN game_evenings e ON e.id = ep.evening_id
      JOIN players p ON p.id = ep.player_id
      LEFT JOIN evening_staff_assignments s ON s.evening_id = ep.evening_id
      LEFT JOIN evening_fee_waivers w ON w.participant_id = ep.id
      LEFT JOIN evening_fee_waiver_migration_diagnostics d ON d.participant_id = ep.id
     WHERE (e.status = 'completed' OR e.settled_at IS NOT NULL)
       AND upper(COALESCE(e.format, 'CASUAL')) IN ('CASUAL', 'STANDARD', '')
       AND ep.payment_status = 'waived'
       AND COALESCE(ep.amount_due, 0) = 0
       AND COALESCE(ep.attendance_status, '') = 'attended'
     ORDER BY e.starts_at ASC, ep.id ASC
  `);

  for (const row of rows) {
    if (Number(row.already_migrated || 0) === 1 || Number(row.already_diagnostic || 0) === 1) continue;
    if (row.organizer_player_id && String(row.organizer_player_id) === String(row.player_id)) {
      // Already protected by factual evening-specific staff evidence.
      continue;
    }

    const timestamp = new Date().toISOString();
    if (hasExplicitLegacyWaiverNote(row.notes)) {
      await db.run(`
        INSERT INTO evening_fee_waivers (participant_id, evening_id, reason, waived_at, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(participant_id) DO NOTHING
      `, [
        String(row.participant_id),
        String(row.evening_id),
        `Migrated legacy explicit waiver: ${String(row.notes).trim()}`,
        timestamp,
        timestamp,
      ]);
      continue;
    }

    const oldGlobalExemptionPossible = String(row.club_role || '') === 'organizer'
      || ['host', 'judge'].includes(String(row.judge_level || ''));
    const reason = oldGlobalExemptionPossible
      ? 'Legacy waived participation may have been produced by the former global organizer/judge exemption; organizer review required before charging.'
      : 'Legacy waived participation has no durable explicit-waiver evidence; organizer review required before charging.';
    await db.run(`
      INSERT INTO evening_fee_waiver_migration_diagnostics
        (participant_id, evening_id, reason, status, detected_at, updated_at)
      VALUES (?, ?, ?, 'needs_review', ?, ?)
      ON CONFLICT(participant_id) DO NOTHING
    `, [String(row.participant_id), String(row.evening_id), reason, timestamp, timestamp]);
  }
}

async function reconcileHistoricalRegularEveningsWithMarker(
  db: DatabaseWrapper,
  migrationKey: string,
  options: { resumeInterrupted?: boolean } = {},
): Promise<void> {
  await ensureApplicationMigrationHistory(db);

  const existing = await db.get<any>(
    'SELECT * FROM application_migration_history WHERE migration_key = ? LIMIT 1',
    [migrationKey],
  );
  if (existing?.status === 'completed') return;
  if ((existing?.status === 'failed' || existing?.status === 'running') && !options.resumeInterrupted) {
    const context = [
      `status=${String(existing.status)}`,
      `processed=${Number(existing.processed_count || 0)}/${Number(existing.total_count || 0)}`,
      existing.last_evening_id ? `last=${String(existing.last_evening_id)}` : null,
      existing.failed_evening_id ? `failed=${String(existing.failed_evening_id)}` : null,
      existing.error_message ? `error=${String(existing.error_message)}` : null,
    ].filter(Boolean).join(', ');
    throw new Error(
      `Historical CASUAL pricing migration ${migrationKey} requires investigation (${context}). Full rescan is intentionally blocked.`,
    );
  }

  const rows = await db.all<any>(`
    SELECT id, format
      FROM game_evenings
     WHERE status = 'completed' OR settled_at IS NOT NULL
     ORDER BY starts_at ASC, id ASC
  `);
  const casualIds = rows
    .filter((row) => normalizeEveningFormat(row.format) === 'CASUAL')
    .map((row) => String(row.id));
  const startedAt = new Date().toISOString();

  let processed = 0;
  let lastEveningId: string | null = null;
  let remainingIds = casualIds;

  if (existing && (existing.status === 'failed' || existing.status === 'running') && options.resumeInterrupted) {
    const recordedLastId = existing.last_evening_id ? String(existing.last_evening_id) : null;
    const recordedProcessed = Math.max(0, Number(existing.processed_count || 0));
    const lastIndex = recordedLastId ? casualIds.indexOf(recordedLastId) : -1;
    processed = lastIndex >= 0 ? lastIndex + 1 : Math.min(recordedProcessed, casualIds.length);
    lastEveningId = processed > 0 ? casualIds[processed - 1] : null;
    remainingIds = casualIds.slice(processed);
    await db.run(`
      UPDATE application_migration_history
         SET status = 'running', total_count = ?, processed_count = ?, last_evening_id = ?,
             failed_evening_id = NULL, error_message = NULL, completed_at = NULL, updated_at = ?
       WHERE migration_key = ?
    `, [casualIds.length, processed, lastEveningId, startedAt, migrationKey]);
  } else {
    await db.run(`
      INSERT INTO application_migration_history (
        migration_key, status, started_at, total_count, processed_count, updated_at
      ) VALUES (?, 'running', ?, ?, 0, ?)
    `, [migrationKey, startedAt, casualIds.length, startedAt]);
  }

  const { reconcileRegularEveningPayments } = await import('../server/services/eveningPaymentPricingService.ts');
  for (const eveningId of remainingIds) {
    try {
      await reconcileRegularEveningPayments(db, eveningId);
      processed += 1;
      lastEveningId = eveningId;
      await db.run(`
        UPDATE application_migration_history
           SET processed_count = ?, last_evening_id = ?, updated_at = ?
         WHERE migration_key = ?
      `, [processed, lastEveningId, new Date().toISOString(), migrationKey]);
    } catch (error: any) {
      const message = String(error?.message || error || 'Unknown reconciliation error').slice(0, 2000);
      const failedAt = new Date().toISOString();
      await db.run(`
        UPDATE application_migration_history
           SET status = 'failed', processed_count = ?, last_evening_id = ?,
               failed_evening_id = ?, error_message = ?, updated_at = ?
         WHERE migration_key = ?
      `, [processed, lastEveningId, eveningId, message, failedAt, migrationKey]);
      console.error(
        `[CRM-PAY-003] Historical CASUAL reconciliation ${migrationKey} failed at evening ${eveningId} after ${processed}/${casualIds.length}: ${message}`,
      );
      const retryHint = options.resumeInterrupted
        ? 'The durable marker preserves progress and the next startup/retry will resume from the failed evening.'
        : 'Automatic full rescan is blocked.';
      throw new Error(
        `CRM-PAY-003 historical reconciliation ${migrationKey} failed at evening ${eveningId}; durable diagnostics were recorded. ${retryHint} Cause: ${message}`,
      );
    }
  }

  const completedAt = new Date().toISOString();
  await db.run(`
    UPDATE application_migration_history
       SET status = 'completed', processed_count = ?, last_evening_id = ?,
           failed_evening_id = NULL, error_message = NULL, completed_at = ?, updated_at = ?
     WHERE migration_key = ?
  `, [processed, lastEveningId, completedAt, completedAt, migrationKey]);
}

export async function reconcileHistoricalRegularEveningsOnce(db: DatabaseWrapper): Promise<void> {
  return reconcileHistoricalRegularEveningsWithMarker(db, CRM_PAY_003_HISTORICAL_MIGRATION);
}

export async function reconcileHistoricalRegularEveningsR2Once(db: DatabaseWrapper): Promise<void> {
  await migrateLegacyRegularWaiversForR2(db);
  return reconcileHistoricalRegularEveningsWithMarker(
    db,
    CRM_PAY_003_R2_HISTORICAL_MIGRATION,
    { resumeInterrupted: true },
  );
}

export async function reconcileStaleHistoricalRegularDebtsOnce(db: DatabaseWrapper): Promise<void> {
  return reconcileHistoricalRegularEveningsWithMarker(
    db,
    CRM_PAY_003_STALE_DEBT_REPAIR_MIGRATION,
    { resumeInterrupted: true },
  );
}

/**
 * A historical migration can only see evenings that were closed at the moment it
 * ran.  The legacy `/:id/settle` route could close a later evening with a stale
 * table price, so a completed migration marker was not sufficient protection.
 *
 * This is deliberately an integrity audit, not another one-time blanket
 * migration: each closed CASUAL evening is checked once per pricing revision and
 * checked again only after its own record changes.  It persists no payment
 * override; reconciliation remains the sole writer of factual amounts.
 */
async function verifyRegularEveningPaymentIntegrity(db: DatabaseWrapper): Promise<void> {
  const pricingRevision = 'casual_factual_price_v1';
  await db.run(`
    CREATE TABLE IF NOT EXISTS regular_evening_payment_integrity_checks (
      evening_id TEXT NOT NULL REFERENCES game_evenings(id) ON DELETE CASCADE,
      pricing_revision TEXT NOT NULL,
      checked_at TEXT NOT NULL,
      PRIMARY KEY (evening_id, pricing_revision)
    )
  `);

  const rows = await db.all<any>(`
    SELECT e.id
      FROM game_evenings e
      LEFT JOIN regular_evening_payment_integrity_checks audit
        ON audit.evening_id = e.id AND audit.pricing_revision = ?
     WHERE (e.status = 'completed' OR e.settled_at IS NOT NULL)
       AND upper(COALESCE(e.format, 'CASUAL')) IN ('CASUAL', 'STANDARD', '')
       AND (
         audit.evening_id IS NULL
         OR COALESCE(e.updated_at, e.settled_at, e.starts_at) > audit.checked_at
         OR EXISTS (
           SELECT 1 FROM evening_participants ep
            WHERE ep.evening_id = e.id
              AND COALESCE(ep.amount_due, 0) > 400
         )
       )
     ORDER BY e.starts_at ASC, e.id ASC
  `, [pricingRevision]);

  const { reconcileRegularEveningPayments } = await import('../server/services/eveningPaymentPricingService.ts');
  for (const row of rows) {
    const eveningId = String(row.id);
    await reconcileRegularEveningPayments(db, eveningId);
    await db.run(`
      INSERT INTO regular_evening_payment_integrity_checks (evening_id, pricing_revision, checked_at)
      VALUES (?, ?, ?)
      ON CONFLICT(evening_id, pricing_revision) DO UPDATE SET checked_at = excluded.checked_at
    `, [eveningId, pricingRevision, new Date().toISOString()]);
  }
}

/**
 * Owner decision 2026-09-30: novice and club evenings have the owner as organizer and «Судья вечера»
 * by default. Upcoming open evenings made before this rule get the owner in empty places, once.
 */
async function fillUpcomingEveningStaffOnce(db: DatabaseWrapper) {
  await db.run('CREATE TABLE IF NOT EXISTS app_data_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const migrationId = '2026-09-default-evening-staff';
  if (await db.get('SELECT id FROM app_data_migrations WHERE id = ?', [migrationId])) return;
  const owner = await db.get<any>(
    "SELECT * FROM players WHERE id = ? AND COALESCE(contact_status, 'normal') != 'blocked' LIMIT 1",
    [PRIMARY_ORGANIZER_PLAYER_ID],
  );
  if (owner) {
    const evenings = await db.all<any>(`
      SELECT id, format FROM game_evenings
       WHERE status IN ('draft', 'published') AND settled_at IS NULL
         AND datetime(starts_at) > datetime('now')
    `);
    const now = new Date().toISOString();
    for (const evening of evenings) {
      const format = normalizeEveningFormat(evening.format);
      if (format !== 'NOVICE' && format !== 'CASUAL') continue;
      await db.run(
        `INSERT INTO evening_staff_assignments (evening_id, organizer_player_id, judge_player_id, assigned_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(evening_id) DO UPDATE SET
           organizer_player_id = COALESCE(evening_staff_assignments.organizer_player_id, excluded.organizer_player_id),
           judge_player_id = CASE WHEN evening_staff_assignments.judge_guest_name IS NOT NULL THEN NULL ELSE COALESCE(evening_staff_assignments.judge_player_id, excluded.judge_player_id) END`,
        [evening.id, owner.id, canHostEveningFormat(owner, format) ? owner.id : null, now, now],
      );
    }
  }
  await db.run('INSERT OR IGNORE INTO app_data_migrations (id, applied_at) VALUES (?, ?)', [migrationId, new Date().toISOString()]);
}

export async function ensureClubOperationsSchema(db: DatabaseWrapper): Promise<void> {
  if (ensuredDatabases.has(db as object)) return;

  await ensurePlayerAccessColumns(db);
  await ensurePersonalClubPriceSchema(db);

  // Keep every DDL statement separate. The Turso HTTP adapter cannot safely split
  // CREATE TRIGGER ... BEGIN ... END bodies when they are bundled into db.exec().
  await db.run(`
    CREATE TABLE IF NOT EXISTS evening_staff_assignments (
      evening_id TEXT PRIMARY KEY REFERENCES game_evenings(id) ON DELETE CASCADE,
      organizer_player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
      assigned_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  await db.run(`
    CREATE INDEX IF NOT EXISTS idx_evening_staff_organizer
      ON evening_staff_assignments(organizer_player_id)
  `);
  // «Судья вечера» (owner decision 2026-09-30): the judge who runs the evening; new games start with them.
  const staffColumns = await db.all<{ name: string }>('PRAGMA table_info(evening_staff_assignments)');
  if (!staffColumns.some((column) => column.name === 'judge_player_id')) {
    await db.run('ALTER TABLE evening_staff_assignments ADD COLUMN judge_player_id TEXT REFERENCES players(id) ON DELETE SET NULL');
  }
  if (!staffColumns.some((column) => column.name === 'judge_guest_name')) {
    await db.run('ALTER TABLE evening_staff_assignments ADD COLUMN judge_guest_name TEXT');
  }
  await fillUpcomingEveningStaffOnce(db);
  await ensureEveningFeeEvidenceSchema(db);
  // The part of `amount_due` that is the player's share of an evening extension (shown as a separate line).
  const participantColumns = await db.all<{ name: string }>('PRAGMA table_info(evening_participants)');
  if (!participantColumns.some((column) => column.name === 'extension_due')) {
    await db.run('ALTER TABLE evening_participants ADD COLUMN extension_due INTEGER NOT NULL DEFAULT 0');
  }
  // «Ушёл» (owner, 2026-10-31): a player who came, played and left drops out of the seating pickers but stays in the evening's history.
  if (!participantColumns.some((column) => column.name === 'left_at')) {
    try { await db.run('ALTER TABLE evening_participants ADD COLUMN left_at TEXT'); }
    catch (error: any) { if (!/duplicate column/i.test(String(error?.message || error))) throw error; }
  }
  // The extension covers the games played when it was entered (owner, 2026-10-19: «привязка к играм, а не к закрытию»): the number of
  // completed games at that moment. Rows without it (older extensions) keep covering the last games of the evening.
  const extensionColumns = await db.all<{ name: string }>('PRAGMA table_info(evening_extensions)');
  if (!extensionColumns.some((column) => column.name === 'games_total_at_entry')) {
    try { await db.run('ALTER TABLE evening_extensions ADD COLUMN games_total_at_entry INTEGER'); }
    catch (error: any) { if (!/duplicate column/i.test(String(error?.message || error))) throw error; }
  }
  // The `amount_due` we last wrote on a non-regular evening with the extension included: when another service recalculates
  // `amount_due` it no longer matches, and the extension is added again on top of the fresh price.
  if (!participantColumns.some((column) => column.name === 'extension_total_due')) {
    await db.run('ALTER TABLE evening_participants ADD COLUMN extension_total_due INTEGER NOT NULL DEFAULT 0');
  }

  // Legacy organizer-role triggers were global and could rewrite regular-evening
  // history merely because a player later received organizer permissions. Keep the
  // pre-existing exemption behavior only for non-regular formats; CASUAL/STANDARD
  // exemptions are now derived from evening-specific staff/waiver evidence.
  await db.run('DROP TRIGGER IF EXISTS trg_organizer_participant_fee_insert');
  await db.run('DROP TRIGGER IF EXISTS trg_organizer_participant_fee_update');
  await db.run(`
    CREATE TRIGGER trg_organizer_participant_fee_insert
    AFTER INSERT ON evening_participants
    WHEN EXISTS (
      SELECT 1 FROM players p
       WHERE p.id = NEW.player_id AND COALESCE(p.club_role, 'member') = 'organizer'
    )
      AND EXISTS (
        SELECT 1 FROM game_evenings e
         WHERE e.id = NEW.evening_id
           AND upper(COALESCE(e.format, '')) NOT IN ('CASUAL', 'STANDARD', '')
      )
    BEGIN
      UPDATE evening_participants
         SET amount_due = 0,
             amount_paid = 0,
             payment_status = 'waived'
       WHERE id = NEW.id;
    END
  `);
  await db.run(`
    CREATE TRIGGER trg_organizer_participant_fee_update
    AFTER UPDATE OF player_id, amount_due, amount_paid, payment_status ON evening_participants
    WHEN EXISTS (
      SELECT 1 FROM players p
       WHERE p.id = NEW.player_id AND COALESCE(p.club_role, 'member') = 'organizer'
    )
      AND EXISTS (
        SELECT 1 FROM game_evenings e
         WHERE e.id = NEW.evening_id
           AND upper(COALESCE(e.format, '')) NOT IN ('CASUAL', 'STANDARD', '')
      )
      AND (NEW.amount_due != 0 OR NEW.amount_paid != 0 OR NEW.payment_status != 'waived')
    BEGIN
      UPDATE evening_participants
         SET amount_due = 0,
             amount_paid = 0,
             payment_status = 'waived'
       WHERE id = NEW.id;
    END
  `);

  // Replace previous CRM-PAY-003 triggers so already-initialized databases receive
  // the corrected paid>0 status behavior as an application-managed schema migration.
  await db.run('DROP TRIGGER IF EXISTS trg_casual_planned_fee_insert');
  await db.run('DROP TRIGGER IF EXISTS trg_casual_planned_fee_update');

  // RSVP and slot selection are planning only. Until attendance is factual, CASUAL
  // participants must not persist a planned charge into the canonical debt fields.
  // A recorded prepayment remains factual money and therefore remains payment_status=paid.
  await db.run(`
    CREATE TRIGGER trg_casual_planned_fee_insert
    AFTER INSERT ON evening_participants
    WHEN COALESCE(NEW.attendance_status, 'pending') = 'pending'
      AND EXISTS (
        SELECT 1 FROM game_evenings e
         WHERE e.id = NEW.evening_id
           AND upper(COALESCE(e.format, 'CASUAL')) IN ('CASUAL', 'STANDARD', '')
      )
      AND (
        COALESCE(NEW.amount_due, 0) != 0
        OR COALESCE(NEW.payment_status, '') != CASE WHEN COALESCE(NEW.amount_paid, 0) > 0 THEN 'paid' ELSE 'waived' END
      )
    BEGIN
      UPDATE evening_participants
         SET amount_due = 0,
             payment_status = CASE WHEN COALESCE(amount_paid, 0) > 0 THEN 'paid' ELSE 'waived' END
       WHERE id = NEW.id;
    END
  `);

  await db.run(`
    CREATE TRIGGER trg_casual_planned_fee_update
    AFTER UPDATE OF amount_due, amount_paid, payment_status, attendance_status ON evening_participants
    WHEN COALESCE(NEW.attendance_status, 'pending') = 'pending'
      AND EXISTS (
        SELECT 1 FROM game_evenings e
         WHERE e.id = NEW.evening_id
           AND upper(COALESCE(e.format, 'CASUAL')) IN ('CASUAL', 'STANDARD', '')
      )
      AND (
        COALESCE(NEW.amount_due, 0) != 0
        OR COALESCE(NEW.payment_status, '') != CASE WHEN COALESCE(NEW.amount_paid, 0) > 0 THEN 'paid' ELSE 'waived' END
      )
    BEGIN
      UPDATE evening_participants
         SET amount_due = 0,
             payment_status = CASE WHEN COALESCE(amount_paid, 0) > 0 THEN 'paid' ELSE 'waived' END
       WHERE id = NEW.id;
    END
  `);

  await db.run('DROP TRIGGER IF EXISTS trg_player_becomes_organizer_fee_waiver');
  await db.run(`
    CREATE TRIGGER trg_player_becomes_organizer_fee_waiver
    AFTER UPDATE OF club_role ON players
    WHEN NEW.club_role = 'organizer' AND COALESCE(OLD.club_role, '') != 'organizer'
    BEGIN
      UPDATE evening_participants
         SET amount_due = 0,
             amount_paid = 0,
             payment_status = 'waived'
       WHERE player_id = NEW.id
         AND evening_id IN (
           SELECT id FROM game_evenings
            WHERE status != 'completed' AND settled_at IS NULL
              AND upper(COALESCE(format, '')) NOT IN ('CASUAL', 'STANDARD', '')
         );
    END
  `);

  const now = new Date().toISOString();

  // CASUAL/STANDARD is always 100 ₽ per factual game. Keep both evening and table
  // defaults canonical so legacy 600 ₽ cannot leak through any mounted API/UI path.
  await normalizeRegularEveningDefaults(db, now);
  await ensureCanonicalRegularTablePricing(db, now);
  await clearRegularPlannedCharges(db, now);

  // The club owner is always «Организатор клуба». Nobody else gets the role automatically
  // (owner decision 2026-09-28): only the owner gives it, and it opens the cabinet.
  await db.run(
    `UPDATE players
        SET club_role = 'organizer', updated_at = ?
      WHERE id = ?`,
    [now, PRIMARY_ORGANIZER_PLAYER_ID],
  );
  // One-time: «Матроскина» and «Гриня» were made organizers by nickname; they are ordinary players now.
  await db.run('CREATE TABLE IF NOT EXISTS app_data_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const nicknameOrganizers = await db.get<{ id: string }>('SELECT id FROM app_data_migrations WHERE id = ?', ['2026-09-nickname-organizers-to-players']);
  if (!nicknameOrganizers) {
    const hasAccessTable = await db.get<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'organizer_player_access'");
    await db.run(
      `UPDATE players
          SET club_role = 'member', updated_at = ?
        WHERE trim(nickname) IN ('Матроскина', 'матроскина', 'МАТРОСКИНА', 'Гриня', 'гриня', 'ГРИНЯ') -- SQLite lower() is ASCII-only
          AND id <> ?
          AND club_role = 'organizer'
          ${hasAccessTable ? 'AND id NOT IN (SELECT player_id FROM organizer_player_access)' : ''}`,
      [now, PRIMARY_ORGANIZER_PLAYER_ID],
    );
    await db.run('INSERT INTO app_data_migrations (id, applied_at) VALUES (?, ?)', ['2026-09-nickname-organizers-to-players', now]);
  }

  // «Организатор клуба» and the cabinet are one setting: the cabinet is the source of truth.
  // Earlier releases managed them separately, so bring every existing row in step on each start.
  await ensureOrganizerPlayerAccessSchema(db);
  await db.run(
    `UPDATE players SET club_role = 'organizer', updated_at = ?
      WHERE COALESCE(club_role, 'member') <> 'organizer'
        AND id IN (SELECT player_id FROM organizer_player_access)`,
    [now],
  );
  await db.run(
    `UPDATE players SET club_role = 'member', updated_at = ?
      WHERE club_role = 'organizer'
        AND id <> ?
        AND id NOT IN (SELECT player_id FROM organizer_player_access)`,
    [now, PRIMARY_ORGANIZER_PLAYER_ID],
  );

  // The canonical owner is also the club's full judge/host. Other organizers keep
  // their independently configured judge level until explicitly changed.
  await db.run(
    `UPDATE players
        SET judge_level = 'judge', updated_at = ?
      WHERE id = ?`,
    [now, PRIMARY_ORGANIZER_PLAYER_ID],
  );
  // «Может вести» marks: NULL means «derived from judge_level», i.e. every evening type for the owner.
  const ownerColumns = await db.all<{ name: string }>('PRAGMA table_info(players)');
  if (ownerColumns.some((column) => column.name === 'host_formats')) {
    await db.run('UPDATE players SET host_formats = NULL WHERE id = ? AND host_formats IS NOT NULL', [PRIMARY_ORGANIZER_PLAYER_ID]);
  }

  // Preserve the legacy organizer exemption for open non-regular events only.
  // Regular evenings use evening_staff_assignments / evening_fee_waivers and never
  // reduce a recorded amount_paid merely because the global role changed.
  await db.run(`
    UPDATE evening_participants
       SET amount_due = 0,
           amount_paid = 0,
           payment_status = 'waived',
           updated_at = ?
     WHERE player_id IN (
       SELECT id FROM players WHERE COALESCE(club_role, 'member') = 'organizer'
     )
       AND evening_id IN (
         SELECT id FROM game_evenings
          WHERE status != 'completed' AND settled_at IS NULL
            AND upper(COALESCE(format, '')) NOT IN ('CASUAL', 'STANDARD', '')
       )
  `, [now]);

  // For regular evenings a staff assignment is evidence, so do not manufacture one
  // from a global role. Historical and newly-created CASUAL evenings remain unassigned
  // until the organizer explicitly records who actually ran that evening.
  await db.run(`
    INSERT INTO evening_staff_assignments (evening_id, organizer_player_id, assigned_at, updated_at)
    SELECT e.id, ?, ?, ?
      FROM game_evenings e
     WHERE e.status != 'completed'
       AND upper(COALESCE(e.format, '')) NOT IN ('CASUAL', 'STANDARD', '')
       AND NOT EXISTS (SELECT 1 FROM evening_staff_assignments s WHERE s.evening_id = e.id)
       AND EXISTS (SELECT 1 FROM players p WHERE p.id = ?)
  `, [PRIMARY_ORGANIZER_PLAYER_ID, now, now, PRIMARY_ORGANIZER_PLAYER_ID]);

  // v1 keeps its durable marker semantics. R2 first protects/migrates legacy waived
  // rows, then uses a separate one-time marker so deployments where v1 already
  // completed are rescanned once using corrected evening-specific evidence. R2 may
  // resume safely from its last completed evening after an interrupted deployment.
  await reconcileHistoricalRegularEveningsOnce(db);
  await reconcileHistoricalRegularEveningsR2Once(db);
  await reconcileStaleHistoricalRegularDebtsOnce(db);
  await verifyRegularEveningPaymentIntegrity(db);

  ensuredDatabases.add(db as object);
  // Owner, 2026-11-16: the closed evening of 13.11 is repriced once by the «3 weeks» rule (clubPriceTierService).
  await (await import('../server/services/clubPriceTierService.ts')).repriceEvening20261113Once(db);
  // Owner, 2026-11-16: the judges of games 40 and 41 of 13.11 (gameJudgeFixes).
  await (await import('../server/services/gameJudgeFixes.ts')).fixGameJudges20261113Once(db);
}
