import { isOpenEvening, openEveningSql } from '../../lib/eveningStatus.ts';
import { escapeTelegramHtml } from './personalNotificationText.ts';
import { isEveningPublishingPaused } from './eveningPublishingPause.ts';
import type { DatabaseWrapper } from '../../db/index.ts';
import { normalizeEveningFormat } from '../../lib/eveningFormat.ts';
import { loadEveningRecruitmentState } from './eveningRecruitmentService.ts';
import { loadEveningPeople } from './eveningPeopleService.ts';
import { getEveningResponse } from '../../lib/eveningResponse.ts';
import { requestBotEveningRecruitment } from './botTelegramSyncService.ts';
import { enqueueOrganizerNotification } from './organizerNotificationService.ts';
import { queuePersonalNotification } from './personalNotificationRouterService.ts';
import { ensureGuestPlayerPlaceholderSchema } from '../../db/ensureGuestPlayerPlaceholderSchema.ts';

/**
 * Shortfall (user-approved 2026-09-24):
 * - 3 hours before, if games are short of players, the app itself posts the call in the group of the
 *   main announcement;
 * - 1 hour before, an undecided evening with fewer than the table minimum can be cancelled automatically.
 *   An explicit decision to play or restoration must take precedence over the pre-start cancellation.
 */
const HOUR = 3_600_000;
export const CALL_HOURS = 3;
export const CANCEL_PROMPT_HOURS = 1;

export const eveningMinimumPlayers = (format: unknown) => (normalizeEveningFormat(format) === 'NOVICE' ? 8 : 10);

/**
 * The one way an evening becomes «cancelled» (organizer or shortfall): the status changes only from the status the caller
 * saw and only while the evening is not settled, then the cancellation is recorded and the players and the organizer
 * are told. `false` means somebody else changed the evening first, nothing was recorded or sent. The announcement post
 * is published by the caller, because it differs (the organizer waits for it, the automatic path only logs a failure).
 */
export async function commitEveningCancellation(db: DatabaseWrapper, eveningId: string, reason: string, fromStatus: string, at = new Date().toISOString(), automatic = false): Promise<boolean> {
  await ensureEveningShortfallSchema(db);
  return db.transaction(async tx => {
    if (automatic && await isAutomaticCancellationProtected(tx, eveningId, Date.parse(at))) return false;
    const changed = await tx.run("UPDATE game_evenings SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = ? AND settled_at IS NULL", [at, eveningId, fromStatus]);
    if (!changed.changes) return false;
    await recordEveningCancellation(tx, eveningId, reason);
    if (reason !== 'organizer_silent') await notifyEveningCancelled(tx, eveningId, reason);
    return true;
  });
}

export async function cancelEveningForShortfall(db: DatabaseWrapper, eveningId: string, now = Date.now(), automatic = false) {
  await ensureGuestPlayerPlaceholderSchema(db);
  const evening = await db.get<any>('SELECT id, format, status, starts_at, settled_at FROM game_evenings WHERE id = ?', [eveningId]);
  if (!evening) throw Object.assign(new Error('Вечер не найден'), { statusCode: 404 });
  if (evening.status === 'cancelled') return false;
  if (!isOpenEvening(evening) || normalizeEveningFormat(evening.format) === 'TOURNAMENT')
    throw Object.assign(new Error('Этот вечер нельзя отменить из-за недобора'), { statusCode: 409 });
  const games = await db.get<any>('SELECT 1 AS present FROM games WHERE evening_id = ? AND archived_at IS NULL LIMIT 1', [eveningId]);
  if (games) throw Object.assign(new Error('По вечеру уже есть игры; сначала проверьте их результаты'), { statusCode: 409 });
  const guestTable = await db.get<any>("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'guest_player_placeholders'");
  const attended = Number((await db.get<any>("SELECT COUNT(*) AS count FROM evening_participants WHERE evening_id = ? AND attendance_status = 'attended' AND NOT EXISTS (SELECT 1 FROM guest_player_placeholders g WHERE g.legacy_participant_id = evening_participants.id AND g.replaced_at IS NULL)", [eveningId]))?.count || 0)
    + (guestTable ? Number((await db.get<any>("SELECT COUNT(*) AS count FROM guest_player_placeholders WHERE evening_id = ? AND attendance_status = 'attended' AND replaced_at IS NULL", [eveningId]))?.count || 0) : 0);
  if (attended >= eveningMinimumPlayers(evening.format))
    throw Object.assign(new Error('На вечер пришло достаточно игроков'), { statusCode: 409 });
  if (automatic && !['published', 'active'].includes(evening.status)) return false;
  if (!await commitEveningCancellation(db, eveningId, 'shortfall', evening.status, new Date(now).toISOString(), automatic)) return false;
  // The old announcements stay as they were; the group and VK get a new message about it (owner, 2026-10-02).
  const { publishCancelPost } = await import('./eveningCancelService.ts');
  await publishCancelPost(db, eveningId, { reason: 'shortfall' }).catch((error) => console.warn('[SHORTFALL] cancellation post failed:', error));
  return true;
}

export async function ensureEveningShortfallSchema(db: DatabaseWrapper) {
  await db.exec(`CREATE TABLE IF NOT EXISTS evening_shortfall_actions (
    evening_id TEXT PRIMARY KEY,
    call_sent_at TEXT,
    cancel_prompt_at TEXT
  )`);
  const columns = await db.all<any>('PRAGMA table_info(evening_shortfall_actions)');
  // The reason is kept so cancellation notices can be re-sent after a failed delivery.
  if (!columns.some((column: any) => column.name === 'cancel_reason')) await db.run('ALTER TABLE evening_shortfall_actions ADD COLUMN cancel_reason TEXT');
  if (!columns.some((column: any) => column.name === 'cancelled_at')) await db.run('ALTER TABLE evening_shortfall_actions ADD COLUMN cancelled_at TEXT');
  if (!columns.some((column: any) => column.name === 'restored_at')) await db.run('ALTER TABLE evening_shortfall_actions ADD COLUMN restored_at TEXT');
}

/** Explicit organizer restoration protects this evening from subsequent automatic cancellations.
 * A decision to play (today post published/skipped) also protects the pre-start checks. */
export async function isAutomaticCancellationProtected(db: DatabaseWrapper, eveningId: string, now = Date.now()) {
  await ensureEveningShortfallSchema(db);
  const marker = await db.get<{ restored_at: string | null }>('SELECT restored_at FROM evening_shortfall_actions WHERE evening_id = ?', [eveningId]);
  if (marker?.restored_at) return true;
  const evening = await db.get<{ starts_at: string }>('SELECT starts_at FROM game_evenings WHERE id = ?', [eveningId]);
  if (!evening || Date.parse(evening.starts_at) <= now) return false;
  if (!await db.get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='evening_today_posts'")) return false;
  return Boolean(await db.get("SELECT 1 FROM evening_today_posts WHERE evening_id=? AND (skipped_at IS NOT NULL OR telegram_status='published' OR vk_status='published')", [eveningId]));
}

/** Restore the same unsettled evening, without recreating participants, slots, payments or posts. */
export async function restoreCancelledEvening(db: DatabaseWrapper, eveningId: string) {
  await ensureEveningShortfallSchema(db);
  const now = new Date().toISOString();
  return db.transaction(async tx => {
    const changed = await tx.run("UPDATE game_evenings SET status='published', updated_at=? WHERE id=? AND status='cancelled' AND settled_at IS NULL AND UPPER(COALESCE(format,'')) <> 'TOURNAMENT' AND NOT EXISTS (SELECT 1 FROM games WHERE evening_id=? AND archived_at IS NULL)", [now, eveningId, eveningId]);
    if (!changed.changes) return false;
    await tx.run(`INSERT INTO evening_shortfall_actions (evening_id, restored_at) VALUES (?, ?)
      ON CONFLICT(evening_id) DO UPDATE SET restored_at=excluded.restored_at, cancel_reason=NULL, cancelled_at=NULL`, [eveningId, now]);
    // Do not resend a pending cancellation after the owner has taken it back. Sent rows stay intact.
    for (const table of ['telegram_message_outbox', 'vk_message_outbox']) {
      if (await tx.get("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", [table])) {
        await tx.run(`UPDATE ${table} SET retry_count=100, next_attempt_at=NULL, updated_at=? WHERE entity_id=? AND event_type IN ('evening_cancelled','evening_shortfall') AND status IN ('pending','failed')`, [now, eveningId]);
      }
    }
    return true;
  });
}

/** Players who said they come (the same count the recruitment state uses) against the table minimum. */
export async function loadEveningShortfall(db: DatabaseWrapper, eveningId: string) {
  const state = await loadEveningRecruitmentState(db, eveningId);
  if (!state) return null;
  const minimum = eveningMinimumPlayers(state.evening.format);
  const confirmed = Number(state.confirmed_players || 0);
  return { state, minimum, confirmed, short: confirmed < minimum };
}

export async function runEveningShortfallChecks(
  db: DatabaseWrapper,
  now = Date.now(),
  recruit: (eveningId: string) => Promise<{ success: boolean }> = requestBotEveningRecruitment,
) {
  // The emergency publishing pause must also stop the one-hour auto-cancellation.
  // Otherwise a newly created Friday could be cancelled in the same minute.
  if (isEveningPublishingPaused()) return 0;
  await ensureEveningShortfallSchema(db);
  await ensureGuestPlayerPlaceholderSchema(db);
  const evenings = await db.all<any>(
    `SELECT e.id, e.title, e.format, e.starts_at, a.call_sent_at, a.cancel_prompt_at
       FROM game_evenings e LEFT JOIN evening_shortfall_actions a ON a.evening_id = e.id
      WHERE e.status = 'published' AND e.settled_at IS NULL AND UPPER(COALESCE(e.format, '')) <> 'TOURNAMENT'
        AND datetime(e.starts_at) > datetime(?) AND datetime(e.starts_at) <= datetime(?)`,
    [new Date(now).toISOString(), new Date(now + CALL_HOURS * HOUR).toISOString()],
  );
  let actions = 0;
  for (const evening of evenings) {
    const id = String(evening.id);
    const start = new Date(String(evening.starts_at)).getTime();
    const shortfall = await loadEveningShortfall(db, id);
    if (!shortfall || await isAutomaticCancellationProtected(db, id, now)) continue;

    // The call goes out only for a real shortfall against the approved table size (10, novice 8).
    if (!evening.call_sent_at && shortfall.short && start - now > CANCEL_PROMPT_HOURS * HOUR) {
      // The call is posted at most once. It is recorded before sending: a timeout or a
      // partial delivery may still have reached a group, and repeating it would spam it.
      const claimed = await db.run(
        `INSERT INTO evening_shortfall_actions (evening_id, call_sent_at) VALUES (?, ?)
         ON CONFLICT(evening_id) DO UPDATE SET call_sent_at = excluded.call_sent_at
         WHERE evening_shortfall_actions.call_sent_at IS NULL`,
        [id, new Date(now).toISOString()],
      );
      if (claimed.changes > 0) {
        actions += 1;
        const delivery = await recruit(id).catch(() => ({ success: false }));
        if (!delivery.success) {
          await enqueueOrganizerNotification(db, {
            messageKey: `evening-shortfall-call:${id}`,
            eventType: 'evening_shortfall',
            entityId: id,
            text: `⚠️ «${escapeTelegramHtml(String(evening.title || 'Игровой вечер'))}»: не хватает игроков, а позвать в общий чат автоматически не получилось. Проверь группу и при необходимости нажми «Позвать в общий чат» в карточке вечера.`,
          });
        }
      }
    }

    if (start - now <= CANCEL_PROMPT_HOURS * HOUR && shortfall.short) {
      try {
        if (await cancelEveningForShortfall(db, id, now, true)) { actions += 1; continue; }
      } catch (error) {
        console.warn('[SHORTFALL] Automatic cancellation needs organizer review:', error);
      }
    }
    if (!evening.cancel_prompt_at && start - now <= CANCEL_PROMPT_HOURS * HOUR && shortfall.short) {
      await enqueueOrganizerNotification(db, {
        messageKey: `evening-shortfall:${id}`,
        eventType: 'evening_shortfall',
        entityId: id,
        text: `⚠️ Недобор на «${escapeTelegramHtml(String(evening.title || 'Игровой вечер'))}»: записались ${shortfall.confirmed} из ${shortfall.minimum}. Отменить вечер? Кнопка — на главной кабинета организатора, в «Порядке в клубе».`,
      });
      await db.run(
        `INSERT INTO evening_shortfall_actions (evening_id, cancel_prompt_at) VALUES (?, ?)
         ON CONFLICT(evening_id) DO UPDATE SET cancel_prompt_at = excluded.cancel_prompt_at`,
        [id, new Date(now).toISOString()],
      );
      actions += 1;
    }
  }
  // After the start, act on attendance only once the organizer has checked every expected
  // player. Unmarked attendance is unknown, not evidence that nobody came.
  for (const evening of await db.all<any>(
    `SELECT id, format FROM game_evenings WHERE ${openEveningSql()}
       AND UPPER(COALESCE(format, '')) <> 'TOURNAMENT' AND datetime(starts_at) <= datetime(?)
       AND datetime(starts_at) > datetime(?)`,
    [new Date(now).toISOString(), new Date(now - 14 * 24 * HOUR).toISOString()],
  )) {
    const id = String(evening.id);
    if (await isAutomaticCancellationProtected(db, id, now)) continue;
    const people = await loadEveningPeople(db, id);
    const count = (key: 'attended' | 'pending' | 'checked') => people.filter(person =>
      key === 'attended' ? person.attendance_status === 'attended'
        : key === 'checked' ? ['attended', 'no_show'].includes(person.attendance_status)
        : ['going', 'late'].includes(getEveningResponse(person)) && person.attendance_status === 'pending'
    ).length;
    if (count('checked') === 0 || count('pending') > 0 || count('attended') >= eveningMinimumPlayers(evening.format)) continue;
    try { if (await cancelEveningForShortfall(db, id, now, true)) actions += 1; }
    catch (error) { console.warn('[SHORTFALL] Attendance cancellation needs organizer review:', error); }
  }
  // Re-send cancellation notices that did not get queued (idempotent per player), for cancelled
  // evenings that have not happened yet.
  for (const row of await db.all<any>(
    `SELECT e.id, a.cancel_reason FROM game_evenings e JOIN evening_shortfall_actions a ON a.evening_id = e.id
      WHERE e.status = 'cancelled' AND a.cancelled_at IS NOT NULL AND datetime(e.starts_at) > datetime(?) AND datetime(e.starts_at) <= datetime(?)`,
    [new Date(now).toISOString(), new Date(now + 14 * 24 * HOUR).toISOString()],
  )) {
    actions += await notifyEveningCancelled(db, String(row.id), row.cancel_reason || null).catch(() => 0);
  }
  return actions;
}

/** Remember why an evening was cancelled, so the notices can be re-sent with the same reason. */
export async function recordEveningCancellation(db: DatabaseWrapper, eveningId: string, reason?: string | null) {
  await ensureEveningShortfallSchema(db);
  const previous = await db.get<{ restored_at: string | null; cancelled_at: string | null }>('SELECT restored_at, cancelled_at FROM evening_shortfall_actions WHERE evening_id=?', [eveningId]);
  if (previous?.restored_at && !previous.cancelled_at && await db.get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='evening_cancel_posts'")) {
    // The publication ledger retains past deliveries; begin a new cancellation cycle.
    await db.run('DELETE FROM evening_cancel_posts WHERE evening_id=?', [eveningId]);
  }
  await db.run(
    `INSERT INTO evening_shortfall_actions (evening_id, cancel_reason, cancelled_at) VALUES (?, ?, ?)
     ON CONFLICT(evening_id) DO UPDATE SET cancel_reason = excluded.cancel_reason, cancelled_at = excluded.cancelled_at`,
    [eveningId, reason || null, new Date().toISOString()],
  );
}

/** Tell everyone who was coming or still deciding that the evening is cancelled. */
export async function notifyEveningCancelled(db: DatabaseWrapper, eveningId: string, reason?: string | null) {
  await ensureEveningShortfallSchema(db);
  const cancellation = await db.get<{ cancel_reason: string; restored_at: string | null; cancelled_at: string | null }>('SELECT cancel_reason, restored_at, cancelled_at FROM evening_shortfall_actions WHERE evening_id = ?', [eveningId]);
  if (cancellation?.cancel_reason === 'organizer_silent') return 0;
  const evening = await db.get<any>('SELECT id, title, starts_at FROM game_evenings WHERE id = ? AND status = 'cancelled' LIMIT 1', [eveningId]);
  if (!evening) return 0;
  const when = Number.isFinite(new Date(String(evening.starts_at)).getTime())
    ? ` (${new Date(String(evening.starts_at)).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' })})`
    : '';
  const why = reason === 'shortfall' ? ': не набралось игроков' : '';
  const rows = await db.all<any>(
    `SELECT player_id FROM evening_participants
      WHERE evening_id = ? AND player_id IS NOT NULL AND COALESCE(response_status, 'unanswered') IN ('going', 'late', 'thinking')`,
    [eveningId],
  );
  let sent = 0;
  for (const row of rows) {
    const result = await queuePersonalNotification(db, {
      notificationKey: `evening-cancelled:${eveningId}:${row.player_id}${cancellation?.restored_at ? ':' + cancellation.cancelled_at : ''}`,
      playerId: String(row.player_id),
      eventType: 'evening_cancelled',
      entityId: eveningId,
      text: `😔 Вечер «${String(evening.title || 'Игровой вечер')}»${when} отменён${why}. Ждём вас на следующем — анонс придёт, как обычно.`,
      actionPath: '/player/events',
    });
    if (result?.created) sent += 1;
  }
  return sent;
}
