import type { DatabaseWrapper } from '../../db/index.ts';
import { clubPriceTierOf, type ClubPriceTier } from '../../lib/eveningPrices.ts';
import { PLAYER_VISITS_SQL } from './playerVisitsService.ts';

/** The regular cap ends after three completed club evenings missed since the last actual visit. */
export const PRICE_MISSED_CLUB_EVENINGS = 3;
export const PRICE_STOPPED_MISSED_CLUB_EVENINGS = 8;
// Keep the old 21-day calculation only for the already-authorized 13 November repair.
export const PRICE_REGULAR_DAYS = 21;
export const PRICE_STOPPED_DAYS = 60;
const DAY_MS = 86_400_000;
type Person = { id: string; club_role?: unknown; attends_sometimes?: unknown; stopped_attending?: unknown; from_other_city?: unknown };

export const tierFromLastVisit = (lastVisit: string | null, eveningStart: string): ClubPriceTier | null => {
  if (!lastVisit) return null;
  const days = (Date.parse(eveningStart) - Date.parse(lastVisit)) / DAY_MS;
  return days <= PRICE_REGULAR_DAYS ? 'regular' : days <= PRICE_STOPPED_DAYS ? 'sometimes' : 'stopped';
};

async function resolveClubPriceTiers(db: DatabaseWrapper, people: Person[], eveningStart: string, eveningId: string | null | undefined, historical = false): Promise<Map<string, ClubPriceTier>> {
  const result = new Map<string, ClubPriceTier>();
  if (!people.length) return result;
  const ids = people.map((person) => String(person.id));
  // Preserve the original calendar-day calculation for the one-off historical
  // repair only. Compare current visits and evenings in SQLite's normalized UTC
  // time scale; MAX(raw ISO text) is wrong when offsets differ.
  const instant = historical ? 'starts_at' : 'julianday(starts_at)';
  const compareInstant = historical ? 'datetime' : 'julianday';
  const rows = await db.all<{ player_id: string; last_visit: string | number }>(
    `SELECT player_id, MAX(${instant}) AS last_visit FROM (${PLAYER_VISITS_SQL})
      WHERE player_id IN (${ids.map(() => '?').join(',')}) AND ${compareInstant}(starts_at) < ${compareInstant}(?) AND evening_id <> ?
      GROUP BY player_id`, [...ids, eveningStart, eveningId || '']).catch(() => []);
  const last = new Map(rows.map((row) => [String(row.player_id), row.last_visit]));
  // Read only the latest eight completed club evenings. After an actual visit, all later
  // completed club evenings before the priced evening are consecutive misses.
  // 'completed' is the organizer's explicit confirmation of a held evening,
  // including closeout without recorded games. STANDARD is the legacy club format.
  const latest = !historical && last.size ? await db.all<{ started: number }>(
    `SELECT julianday(starts_at) AS started FROM game_evenings
      WHERE UPPER(TRIM(COALESCE(format, ''))) IN ('CASUAL', 'STANDARD')
        AND status = 'completed' AND id <> ?
        AND julianday(starts_at) < julianday(?) AND julianday(starts_at) <= julianday('now')
      ORDER BY started DESC, id DESC
      LIMIT ?`, [eveningId || '', eveningStart, PRICE_STOPPED_MISSED_CLUB_EVENINGS]) : [];
  const latestStarts = latest.map((row) => Number(row.started));
  for (const person of people) {
    const id = String(person.id);
    const lastVisit = last.get(id);
    const missed = !historical && lastVisit != null ? latestStarts.filter((start) => start > Number(lastVisit)).length : 0;
    const tier = historical
      ? tierFromLastVisit(lastVisit == null ? null : String(lastVisit), eveningStart) ?? clubPriceTierOf(person)
      : lastVisit == null ? clubPriceTierOf(person)
        : missed >= PRICE_STOPPED_MISSED_CLUB_EVENINGS ? 'stopped'
          : missed >= PRICE_MISSED_CLUB_EVENINGS ? 'sometimes' : 'regular';
    // The historical one-off repair must keep its original other-city exception.
    result.set(id, Number(person.from_other_city || 0) === 1 ? (historical ? 'sometimes' : 'regular') : tier);
  }
  return result;
}

export function clubPriceTiers(db: DatabaseWrapper, people: Person[], eveningStart: string, eveningId?: string | null): Promise<Map<string, ClubPriceTier>> {
  return resolveClubPriceTiers(db, people, eveningStart, eveningId);
}

/**
 * Owner, 2026-11-16: the closed club evening of 13.11 is repriced by the new rule («Да, исправить на 400+27»). Only the
 * participants priced «иногда» whom the last-visit rule makes regular are changed; the closed-ledger reconciliation then
 * moves their debt. Once per database; a database without this evening does nothing.
 */
export const REPRICE_EVENING_ID = '3ce7717d-8607-48aa-8dda-13f9d96ffeb4';
export async function repriceEvening20261113Once(db: DatabaseWrapper): Promise<number> {
  await db.run('CREATE TABLE IF NOT EXISTS app_data_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const key = '2026-11-16-reprice-evening-2026-11-13';
  if (await db.get('SELECT id FROM app_data_migrations WHERE id = ?', [key])) return 0;
  const evening = await db.get<{ starts_at: string; format: string }>('SELECT starts_at, format FROM game_evenings WHERE id = ?', [REPRICE_EVENING_ID]);
  let changed = 0;
  if (evening && String(evening.format).toUpperCase() === 'CASUAL') {
    const { ensurePriceTierColumn } = await import('./eveningPaymentPricingService.ts');
    await ensurePriceTierColumn(db);
    const rows = await db.all<any>(`SELECT ep.id AS participant_id, p.id, p.club_role, p.attends_sometimes, p.stopped_attending, p.from_other_city
      FROM evening_participants ep JOIN players p ON p.id = ep.player_id WHERE ep.evening_id = ? AND ep.price_tier = 'sometimes'`, [REPRICE_EVENING_ID]);
    const tiers = await resolveClubPriceTiers(db, rows, String(evening.starts_at), REPRICE_EVENING_ID, true);
    for (const row of rows) {
      if (tiers.get(String(row.id)) !== 'regular') continue;
      await db.run(`UPDATE evening_participants SET price_tier = 'regular' WHERE id = ? AND price_tier = 'sometimes'`, [row.participant_id]);
      changed += 1;
    }
    if (changed) {
      const { reconcileRegularEveningPayments } = await import('./eveningPaymentPricingService.ts');
      await reconcileRegularEveningPayments(db, REPRICE_EVENING_ID);
    }
  }
  await db.run('INSERT OR IGNORE INTO app_data_migrations (id, applied_at) VALUES (?, ?)', [key, new Date().toISOString()]);
  return changed;
}
