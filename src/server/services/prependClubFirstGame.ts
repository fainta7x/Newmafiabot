import { randomUUID } from 'node:crypto';
import type { DatabaseWrapper } from '../../db/index.ts';
import { openEveningSql } from '../../lib/eveningStatus.ts';

type Evening = { status: string; starts_at: string; ends_at: string | null; timezone: string | null; venue: string | null };
type Slot = { id: string; slot_number: number; starts_at: string; ends_at: string; status: string; price_rub: number; target_players: number };
const timeMs = (value: string) => new Date(value).getTime();
const moscowDay = (value: string) => new Date(value).toLocaleDateString('sv-SE', { timeZone: 'Europe/Moscow' });
const fail = (details: string): never => { throw Object.assign(new Error(details), { statusCode: 409 }); };
export const validMoscowGameTime = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);

async function hasTable(db: DatabaseWrapper, name: string) {
  return Boolean(await db.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", [name]));
}

/** Prepare everything before reserving or writing; this path does not generate a reschedule notice. */
export async function planEarlierClubFirstGame(
  db: DatabaseWrapper, eveningId: string, evening: Evening, clock: string, now: Date,
) {
  if (evening.status !== 'published' || (evening.timezone && evening.timezone !== 'Europe/Moscow')) {
    fail('Первую игру можно вернуть только у опубликованного клубного вечера до начала.');
  }
  const settings = await db.get<{ planned_slots: number; slot_duration_minutes: number }>(
    'SELECT planned_slots, slot_duration_minutes FROM evening_slot_settings WHERE evening_id = ?', [eveningId],
  );
  const slots = await db.all<Slot>(
    'SELECT id, slot_number, starts_at, ends_at, status, price_rub, target_players FROM evening_game_slots WHERE evening_id = ? ORDER BY slot_number',
    [eveningId],
  );
  if (!settings || !slots.length || slots.length >= 12 || settings.planned_slots !== slots.length
    || !Number.isInteger(settings.slot_duration_minutes) || settings.slot_duration_minutes < 15 || settings.slot_duration_minutes > 180) {
    fail('Сначала проверьте существующее расписание игр. Оно не изменено.');
  }
  const durationMs = settings!.slot_duration_minutes * 60_000;
  const start = timeMs(evening.starts_at);
  const oldFirst = slots[0];
  const startsAt = `${moscowDay(evening.starts_at)}T${clock}:00+03:00`;
  if (timeMs(startsAt) !== start - durationMs || timeMs(startsAt) <= now.getTime()) {
    fail('Можно вернуть только одну игру той же длительности непосредственно перед первой игрой в тот же день.');
  }
  if (slots.some((slot, i) => slot.slot_number !== i + 1 || slot.status !== 'open'
    || timeMs(slot.starts_at) !== start + i * durationMs || timeMs(slot.ends_at) !== start + (i + 1) * durationMs)
    || (evening.ends_at && timeMs(evening.ends_at) !== timeMs(slots.at(-1)!.ends_at))) {
    fail('Текущее расписание не является последовательностью открытых игр. Ничего не изменено.');
  }

  if (evening.venue?.trim()) {
    const overlap = await db.get<{ title: string }>(
      `SELECT e.title FROM game_evenings e
        WHERE e.id <> ? AND ${openEveningSql('e')}
          AND trim(e.venue) = trim(?) AND datetime(e.starts_at) < datetime(?)
          AND COALESCE(
            (SELECT MAX(datetime(s.ends_at)) FROM evening_game_slots s WHERE s.evening_id = e.id),
            datetime(e.ends_at), datetime(e.starts_at, '+2 hours')
          ) > datetime(?)
        LIMIT 1`,
      [eveningId, evening.venue, oldFirst.starts_at, startsAt],
    );
    if (overlap) fail(`В это время на той же площадке открыт другой вечер («${overlap.title}»). Расписание не изменено.`);
  }

  const played = await db.get('SELECT 1 FROM games WHERE evening_id = ? AND archived_at IS NULL LIMIT 1', [eveningId]);
  const startedSeat = await hasTable(db, 'evening_seat_plans')
    && await db.get('SELECT 1 FROM evening_seat_plans WHERE evening_id = ? AND started <> 0 LIMIT 1', [eveningId]);
  if (played || startedSeat) fail('Есть начавшиеся игры или места. Расписание не изменено.');

  const guestTable = await hasTable(db, 'guest_player_placeholders');
  if (guestTable && await db.get(
    "SELECT 1 FROM guest_player_placeholders WHERE evening_id = ? AND replaced_at IS NULL AND response_status IN ('going','late') LIMIT 1",
    [eveningId],
  )) fail('Есть гости с записью без выбора игр. Уточните их время, прежде чем добавлять первую игру.');

  const wholeEvening = await db.all<{ id: string; created_at: string }>(
    `SELECT ep.id, ep.created_at
       FROM evening_participants ep JOIN players p ON p.id = ep.player_id
      WHERE ep.evening_id = ? AND ep.response_status = 'going' AND COALESCE(ep.attendance_status,'pending') = 'pending'
        AND NOT EXISTS (SELECT 1 FROM evening_slot_registrations r WHERE r.participant_id = ep.id)
        ${guestTable ? 'AND NOT EXISTS (SELECT 1 FROM guest_player_placeholders g WHERE g.legacy_participant_id = ep.id)' : ''}`,
    [eveningId],
  );
  return { startsAt, oldFirst, slots, wholeEvening, newSlotId: randomUUID() };
}

export async function applyEarlierClubFirstGame(
  tx: DatabaseWrapper, eveningId: string, plan: Awaited<ReturnType<typeof planEarlierClubFirstGame>>, stamp: string,
) {
  // Renumber in reverse to preserve the unique (evening_id, slot_number) range at every write.
  // Existing slots retain their IDs, times, prices, targets and all seat/registration references.
  for (const slot of [...plan.slots].reverse()) {
    await tx.run('UPDATE evening_game_slots SET slot_number = ? WHERE id = ?', [slot.slot_number + 1, slot.id]);
  }
  await tx.run(
    `INSERT INTO evening_game_slots (id, evening_id, slot_number, starts_at, ends_at, price_rub, target_players, status, created_at, updated_at)
     VALUES (?, ?, 1, ?, ?, ?, ?, 'open', ?, ?)`,
    [plan.newSlotId, eveningId, plan.startsAt, plan.oldFirst.starts_at, plan.oldFirst.price_rub, plan.oldFirst.target_players, stamp, stamp],
  );
  // A legacy «Иду» meant all games that existed when the answer was given, not the newly added one.
  for (const person of plan.wholeEvening) {
    for (const slot of plan.slots) {
      await tx.run(
        `INSERT INTO evening_slot_registrations (id, slot_id, participant_id, requested_times_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [randomUUID(), slot.id, person.id, JSON.stringify([new Date(slot.starts_at).toISOString()]), person.created_at || stamp, stamp],
      );
    }
  }
  await tx.run('UPDATE evening_slot_settings SET planned_slots = ?, updated_at = ? WHERE evening_id = ?', [plan.slots.length + 1, stamp, eveningId]);
  await tx.run('UPDATE game_evenings SET starts_at = ?, updated_at = ? WHERE id = ?', [plan.startsAt, stamp, eveningId]);
}
