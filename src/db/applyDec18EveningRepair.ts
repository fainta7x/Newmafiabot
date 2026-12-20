import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { DatabaseWrapper } from './index.ts';

export const DEC18_REPAIR = 'historical_club_evening_dec18_2026_v1';
const EVENING = '0ae1bbde-9145-4817-9e68-6d261dac8eea';
const CANCELLED_EVENING = '855bbd7d-380f-4f10-b99c-bae487af05dd';
const OLD_START = Date.parse('2026-12-25T21:00:00+03:00');
const START = '2026-12-18T17:00:00.000Z';
const DELTA = Date.parse(START) - OLD_START;

const moveTime = (value: string | null): string | null =>
  value === null ? null : new Date(Date.parse(value) + DELTA).toISOString();

async function inspect(db: DatabaseWrapper) {
  const evening = await db.get('SELECT * FROM game_evenings WHERE id=?', [EVENING]);
  if (!evening) return null;
  const cancelled = await db.get('SELECT id,status,starts_at FROM game_evenings WHERE id=?', [CANCELLED_EVENING]);
  const games = await db.all('SELECT global_game_number FROM games WHERE evening_id=? AND archived_at IS NULL ORDER BY global_game_number', [EVENING]);
  if (evening.title !== 'Игровой вечер — 25 декабря' || evening.status !== 'active'
      || evening.settled_at || Date.parse(evening.starts_at) !== OLD_START
      || !['CASUAL', 'STANDARD'].includes(evening.format)
      || cancelled?.status !== 'cancelled' || Date.parse(cancelled.starts_at) !== Date.parse(START)
      || games.map(g => Number(g.global_game_number)).join(',') !== '57,58,59') {
    throw new Error('Dec 18 repair: club evening preconditions changed; no data was written');
  }
  const slots = await db.all('SELECT id,starts_at,ends_at,updated_at FROM evening_game_slots WHERE evening_id=?', [EVENING]);
  const tables = await db.all('SELECT id,starts_at,updated_at FROM evening_tables WHERE evening_id=? AND starts_at IS NOT NULL', [EVENING]);
  const candidates = (await db.all('SELECT id,title,date,venue,status,game_count,updated_at FROM tournaments WHERE title=?', ['fanki']))
    .filter(t => Math.floor(Date.parse(t.date) / 60000) === Date.parse('2026-12-18T17:09:00Z') / 60000 && t.venue === 'Суп с Котом');
  if (candidates.length !== 1 || candidates[0].status !== 'active' || Number(candidates[0].game_count) !== 10) {
    throw new Error('Dec 18 repair: fanki not uniquely confirmed; no data was written');
  }
  const tournament = candidates[0];
  const tournamentGames = await db.all('SELECT * FROM tournament_games WHERE tournament_id=? ORDER BY game_number', [tournament.id]);
  if (tournamentGames.length !== 10 || tournamentGames.some((g, index) => Number(g.game_number) !== index + 1
      || g.status !== 'planned' || g.started_at || g.completed_at || g.winner_team || g.draft_protocol_json || g.protocol_import_id)) {
    throw new Error('Dec 18 repair: fanki games no longer match their verified unstarted state');
  }
  const first = tournamentGames[0];
  const relatedTables = await db.all(
    "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('tournament_game_protocols','tournament_game_player_results','tournament_game_best_moves','tournament_game_token_settlements')",
  );
  for (const { name } of relatedTables) {
    const row = await db.get('SELECT 1 AS found FROM ' + name + ' WHERE game_id=? LIMIT 1', [first.id]);
    if (row) throw new Error('Dec 18 repair: fanki #1 has a protocol, result or token settlement');
  }
  const seats = await db.all('SELECT * FROM tournament_game_seats WHERE game_id=?', [first.id]);
  return { evening, slots, tables, tournament, tournamentGames, seats };
}

/** Correct dates and one abandoned tournament slot; do not recreate or replay any club game. */
export async function applyDec18EveningRepair(db: DatabaseWrapper, options: { backupDir?: string } = {}) {
  if (!db.dbPath || db.dbPath === ':memory:' || db.dbPath.startsWith('file:')) return 'not-applicable';
  const marker = await db.get('SELECT status FROM migration_history WHERE migration_name=?', [DEC18_REPAIR]);
  if (marker) return marker.status === 'completed' ? 'already-applied' : 'skipped';
  if (!(await inspect(db))) return 'not-applicable';

  const now = new Date().toISOString();
  const backupDir = options.backupDir || process.env.SQLITE_BACKUP_DIR || path.join(path.dirname(db.dbPath), 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const backup = path.join(backupDir, `pre-dec18-evening-repair-${now.replace(/[:.]/g, '-')}.sqlite`);
  await db.sqlite.backup(backup);
  const copy = new DatabaseSync(backup, { readOnly: true });
  try {
    if (copy.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') throw new Error('Dec 18 repair: backup verification failed');
  } finally { copy.close(); }

  return db.transaction(async tx => {
    if (await tx.get('SELECT 1 FROM migration_history WHERE migration_name=?', [DEC18_REPAIR])) return 'already-applied';
    const state = await inspect(tx);
    if (!state) throw new Error('Dec 18 repair: target evening disappeared');
    const { evening, slots, tables, tournament, tournamentGames, seats } = state;
    await tx.run('UPDATE game_evenings SET title=?, starts_at=?, ends_at=?, updated_at=? WHERE id=?',
      ['Игровой вечер — 18 декабря', START, moveTime(evening.ends_at), now, EVENING]);
    for (const slot of slots) await tx.run('UPDATE evening_game_slots SET starts_at=?,ends_at=?,updated_at=? WHERE id=? AND evening_id=?',
      [moveTime(slot.starts_at), moveTime(slot.ends_at), now, slot.id, EVENING]);
    for (const table of tables) await tx.run('UPDATE evening_tables SET starts_at=?,updated_at=? WHERE id=? AND evening_id=?',
      [moveTime(table.starts_at), now, table.id, EVENING]);

    const first = tournamentGames[0];
    await tx.run('DELETE FROM tournament_game_seats WHERE game_id=?', [first.id]);
    await tx.run('DELETE FROM tournament_games WHERE id=? AND tournament_id=? AND game_number=1', [first.id, tournament.id]);
    // Shift only the numbers of the nine untouched, never-started slots; keep their ids and seating.
    for (const game of tournamentGames.slice(1)) await tx.run('UPDATE tournament_games SET game_number=? WHERE id=? AND tournament_id=?',
      [Number(game.game_number) - 1, game.id, tournament.id]);
    await tx.run('UPDATE tournaments SET game_count=9,updated_at=? WHERE id=?', [now, tournament.id]);
    await tx.run('INSERT INTO migration_history (id,migration_name,status,details_json,executed_at) VALUES (?,?,?,?,?)',
      [DEC18_REPAIR, DEC18_REPAIR, 'completed', JSON.stringify({
        backup, evening: { title: evening.title, starts_at: evening.starts_at, ends_at: evening.ends_at, updated_at: evening.updated_at },
        slots, tables, tournament, removedGame: first, removedSeats: seats, renumbered: tournamentGames.slice(1).map(g => g.id),
      }), now]);
    return 'applied';
  });
}

// The Friday calendar normally recreates any missing weekly club evening.
// Skip only the now-vacant 25th while the owner's separate corporate event is published.
export async function skipDec25ClubRecreation(db: DatabaseWrapper, day: string): Promise<boolean> {
  if (day !== '2026-12-25') return false;
  const row = await db.get(
    `SELECT 1 FROM migration_history m
       JOIN custom_events e ON e.id=? AND e.status='published' AND substr(e.starts_at,1,10)=?
      WHERE m.migration_name=? AND m.status='completed'`,
    ['9a460692-7852-4c88-8505-1ca18ff85eda', day, DEC18_REPAIR],
  );
  return Boolean(row);
}
