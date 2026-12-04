import type { DatabaseWrapper } from '../../db/index.ts';
import { getEveningAttendanceFact, getEveningResponse } from '../../lib/eveningResponse.ts';
import { normalizeEveningFormat } from '../../lib/eveningFormat.ts';
import { mutateTokenBalance } from './tokenLedgerService.ts';

/**
 * Tokens for coming to an evening (user-approved 2026-09-26):
 * - 500 for a player who signed up in advance («Иду» or «Приду позже») and arrived at the start;
 * - 400 for a player who arrived late or came without signing up.
 * The reward follows the organizer's attendance mark: marking pays, unmarking takes it back, and a
 * change between «вовремя» and «опоздал» settles the difference. Guests without a profile get
 * nothing. Evenings before the cutover are never paid.
 */
export const ATTENDANCE_REWARD_ON_TIME = 500;
export const ATTENDANCE_REWARD_LATE_OR_WALK_IN = 400;
export const ATTENDANCE_REWARD_CUTOVER = Date.parse('2026-09-26T00:00:00+03:00');

export const attendanceRewardFor = (participant: Record<string, any>): number => {
  const fact = getEveningAttendanceFact(participant);
  if (fact !== 'attended_on_time' && fact !== 'attended_late') return 0;
  const signedUp = participant.signed_up_at_arrival == null
    ? ['going', 'late'].includes(getEveningResponse(participant))
    : Number(participant.signed_up_at_arrival) === 1;
  return fact === 'attended_on_time' && signedUp ? ATTENDANCE_REWARD_ON_TIME : ATTENDANCE_REWARD_LATE_OR_WALK_IN;
};

async function ensureAttendanceRewardSchema(db: DatabaseWrapper) {
  await db.exec(`CREATE TABLE IF NOT EXISTS evening_attendance_rewards (
    evening_id TEXT NOT NULL,
    player_id TEXT NOT NULL,
    target_amount INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL DEFAULT 0,
    signed_up_at_arrival INTEGER,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (evening_id, player_id)
  )`);
  const columns = await db.all<any>('PRAGMA table_info(evening_attendance_rewards)');
  if (!columns.some(column => column.name === 'signed_up_at_arrival')) {
    try { await db.run('ALTER TABLE evening_attendance_rewards ADD COLUMN signed_up_at_arrival INTEGER'); }
    catch (error) {
      if (!(await db.all<any>('PRAGMA table_info(evening_attendance_rewards)')).some(column => column.name === 'signed_up_at_arrival')) throw error;
    }
  }
}

/** Brings one participant's attendance reward in line with their current attendance mark. */
export async function reconcileParticipantAttendanceReward(db: DatabaseWrapper, participantId: string) {
  const participant = await db.get<any>(
    `SELECT ep.*, e.title AS evening_title, e.starts_at AS evening_starts_at, e.format AS evening_format
       FROM evening_participants ep JOIN game_evenings e ON e.id = ep.evening_id
      WHERE ep.id = ? LIMIT 1`,
    [participantId],
  );
  if (!participant?.player_id) return { changed: false, delta: 0 };
  if (!(Date.parse(String(participant.evening_starts_at || '')) >= ATTENDANCE_REWARD_CUTOVER)) return { changed: false, delta: 0 };
  await ensureAttendanceRewardSchema(db);

  const eveningId = String(participant.evening_id);
  const playerId = String(participant.player_id);
  const previous = await db.get<any>('SELECT target_amount, revision, signed_up_at_arrival FROM evening_attendance_rewards WHERE evening_id = ? AND player_id = ?', [eveningId, playerId]);
  const previousAmount = Number(previous?.target_amount || 0);
  const regular = normalizeEveningFormat(participant.evening_format) === 'CASUAL';
  const attended = participant.attendance_status === 'attended';
  // Snapshot the answer at the first factual arrival, not at a later RSVP edit.
  // For a pre-existing on-time award, its recorded amount is better evidence
  // than the mutable current answer. No retroactive bulk migration is needed.
  const signedUp = regular && attended ? (previous?.signed_up_at_arrival ??
    (previousAmount === ATTENDANCE_REWARD_ON_TIME ? 1 : previousAmount === ATTENDANCE_REWARD_LATE_OR_WALK_IN && getEveningAttendanceFact(participant) === 'attended_on_time' ? 0 : Number(['going', 'late'].includes(getEveningResponse(participant))))) : null;
  const nextAmount = attendanceRewardFor({ ...participant, signed_up_at_arrival: signedUp });
  const delta = nextAmount - previousAmount;
  if (delta === 0) {
    if (previous && (previous.signed_up_at_arrival ?? null) !== signedUp) await db.run('UPDATE evening_attendance_rewards SET signed_up_at_arrival=?, updated_at=? WHERE evening_id=? AND player_id=?', [signedUp, new Date().toISOString(), eveningId, playerId]);
    return { changed: false, delta: 0 };
  }

  const revision = Number(previous?.revision || 0) + 1;
  const title = String(participant.evening_title || 'Игровой вечер');
  await mutateTokenBalance(db, {
    playerId,
    delta,
    reasonType: 'evening_attendance',
    description: delta > 0 ? `Вечер «${title}»: жетоны за приход` : `Вечер «${title}»: корректировка жетонов за приход`,
    sourceType: 'evening_attendance',
    sourceId: eveningId,
    idempotencyKey: `evening-attendance:${eveningId}:${playerId}:rev:${revision}`,
    debitPolicy: 'allow_negative',
    actorType: 'system',
    actorId: null,
    metadata: { evening_id: eveningId, previous_target: previousAmount, target: nextAmount, delta, revision },
  });
  await db.run(
    `INSERT INTO evening_attendance_rewards (evening_id, player_id, target_amount, revision, signed_up_at_arrival, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(evening_id, player_id) DO UPDATE SET target_amount = excluded.target_amount, revision = excluded.revision, signed_up_at_arrival=excluded.signed_up_at_arrival, updated_at = excluded.updated_at`,
    [eveningId, playerId, nextAmount, revision, signedUp, new Date().toISOString()],
  );
  return { changed: true, delta };
}

/**
 * Takes back attendance tokens before the participant (or the whole evening) is deleted, so a
 * removed check-in never leaves tokens behind. When a single participant is removed the tracking
 * row stays at zero: re-adding the player later continues with the next revision instead of
 * reusing an already spent idempotency key.
 */
export async function withdrawAttendanceRewards(db: DatabaseWrapper, input: { eveningId: string; playerId?: string | null }) {
  await ensureAttendanceRewardSchema(db);
  const rows = await db.all<any>(
    `SELECT r.evening_id, r.player_id, r.target_amount, r.revision, e.title AS evening_title
       FROM evening_attendance_rewards r LEFT JOIN game_evenings e ON e.id = r.evening_id
      WHERE r.evening_id = ? AND (? IS NULL OR r.player_id = ?) AND r.target_amount <> 0`,
    [input.eveningId, input.playerId ?? null, input.playerId ?? null],
  );
  for (const row of rows) {
    const eveningId = String(row.evening_id);
    const playerId = String(row.player_id);
    const previousAmount = Number(row.target_amount || 0);
    const revision = Number(row.revision || 0) + 1;
    await mutateTokenBalance(db, {
      playerId,
      delta: -previousAmount,
      reasonType: 'evening_attendance',
      description: `Вечер «${String(row.evening_title || 'Игровой вечер')}»: корректировка жетонов за приход`,
      sourceType: 'evening_attendance',
      sourceId: eveningId,
      idempotencyKey: `evening-attendance:${eveningId}:${playerId}:rev:${revision}`,
      debitPolicy: 'allow_negative',
      actorType: 'system',
      actorId: null,
      metadata: { evening_id: eveningId, previous_target: previousAmount, target: 0, delta: -previousAmount, revision, reason: 'removed' },
    });
    await db.run(
      'UPDATE evening_attendance_rewards SET target_amount = 0, revision = ?, signed_up_at_arrival = NULL, updated_at = ? WHERE evening_id = ? AND player_id = ?',
      [revision, new Date().toISOString(), eveningId, playerId],
    );
  }
  return rows.length;
}
