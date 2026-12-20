import { openEveningSql } from '../../lib/eveningStatus.ts';
import { loadPriceSettings } from './eveningPriceSettingsService.ts';
import { isEveningPublishingPaused } from './eveningPublishingPause.ts';
import { randomUUID } from 'node:crypto';
import { weeklyAnnouncementDueMs } from '../../lib/weeklyAnnouncementDue.ts';
import { runOneTimeEveningPlans } from './oneTimeEveningPlans.ts';
import type { DatabaseWrapper } from '../../db/index.ts';
import { ensureWeeklyEveningAutomationSchema } from '../../db/ensureWeeklyEveningAutomationSchema.ts';
import { skipDec25ClubRecreation } from '../../db/applyDec18EveningRepair.ts';
import { ensureTelegramPublishingSchema } from '../../db/ensureTelegramPublishingSchema.ts';
import { ensureVkIntegrationSchema } from '../../db/ensureVkIntegrationSchema.ts';
import { ensureSlotsForEvening } from './eveningSlotPlanningService.ts';
import { updateEveningSlotSettings } from './eveningSlotWritesService.ts';
import { loadGameSchedule, scheduleTimes, type GameSchedule } from './gameScheduleSettingsService.ts';
import { ensureEveningCloseoutTask } from './eveningCloseoutService.ts';
import { needsEveningStartConfirmation } from './eveningStartConfirmationStore.ts';
import { assignDefaultEveningStaff } from './eveningStaffService.ts';
import {
  drainTelegramSyncOutbox,
  enqueueTelegramAnnouncement,
  enqueueTelegramEveningSync,
} from './telegramSyncOutboxService.ts';
import { syncDirectVkEveningPublications } from './vkDirectJoinPublishingService.ts';
import { hydrateVkOAuthAccessToken } from './vkOAuthService.ts';
import { getVkDestinations } from './vkPublishingService.ts';
import { getPublicAppBaseUrl } from '../runtimeConfig.ts';
import { normalizeEveningFormat } from '../../lib/eveningFormat.ts';
import { timeBackgroundJob } from '../../lib/performanceProbe.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const HORIZON_DAYS = 35;
const WORKER_INTERVAL_MS = 30 * 60 * 1000;
const workerTimers = new WeakMap<object, ReturnType<typeof setInterval>>();

const MONTHS_RU = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];

type DeliveryAdapters = {
  enqueueTelegramChannel: (db: DatabaseWrapper, eveningId: string) => Promise<void>;
  enqueueTelegramDm: (db: DatabaseWrapper, eveningId: string) => Promise<void>;
  drainTelegram: (db: DatabaseWrapper) => Promise<unknown>;
  syncVk: (db: DatabaseWrapper, eveningId: string, baseUrl: string) => Promise<unknown>;
};

const defaultDelivery: DeliveryAdapters = {
  enqueueTelegramChannel: enqueueTelegramEveningSync,
  enqueueTelegramDm: enqueueTelegramAnnouncement,
  drainTelegram: (db) => drainTelegramSyncOutbox(db, { limit: 50 }),
  syncVk: async (db, eveningId, baseUrl) => {
    await ensureVkIntegrationSchema(db);
    await hydrateVkOAuthAccessToken(db);
    // A club without VK groups set up has nothing to post there; that is not a failed announcement.
    if (!getVkDestinations().some((item) => item.active && item.supported && item.groupId)) return { results: [] };
    const result = await syncDirectVkEveningPublications(db, eveningId, baseUrl);
    const failures = result.results.filter((item) => !item.success && !item.skipped);
    if (failures.length) {
      throw new Error(failures.map((item) => item.error || item.destination).join('; '));
    }
    return result;
  },
};


const civilDate = (now: Date) => {
  const shifted = new Date(now.getTime() + 3 * 60 * 60 * 1000);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()));
};

const dateKey = (date: Date) => [
  date.getUTCFullYear(),
  String(date.getUTCMonth() + 1).padStart(2, '0'),
  String(date.getUTCDate()).padStart(2, '0'),
].join('-');

const addCivilDays = (date: Date, days: number) => new Date(date.getTime() + days * DAY_MS);

// Club evenings start at 21:00 after the novice evening (owner decision 2026-09-28).
const fridayStartsAt = (date: Date, clubStart = '21:00') => `${dateKey(date)}T${clubStart}:00+03:00`;
const fridayEndsAt = (date: Date) => `${dateKey(addCivilDays(date, 1))}T02:00:00+03:00`;
const titleForFriday = (date: Date) => `Игровой вечер — ${date.getUTCDate()} ${MONTHS_RU[date.getUTCMonth()]}`;

const findEveningForCivilDate = (db: DatabaseWrapper, key: string) => db.get<any>(
  `SELECT * FROM game_evenings
    WHERE substr(starts_at, 1, 10) = ? AND UPPER(COALESCE(format, '')) <> 'NOVICE'
    ORDER BY CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END, created_at ASC
    LIMIT 1`,
  [key],
);

async function createPublishedFridayEvening(db: DatabaseWrapper, date: Date, schedule: GameSchedule) {
  const key = dateKey(date);
  const existing = await findEveningForCivilDate(db, key);
  if (existing) {
    // A cancellation reserves this civil date: never create a replacement automatically.
    if (String(existing.status) === 'cancelled') return { evening: null, created: false };
    if (String(existing.status) === 'draft') {
      const updatedAt = new Date().toISOString();
      await db.transaction(async (tx) => {
        await tx.run(
          `UPDATE game_evenings
              SET status='published', updated_at=?
            WHERE id=? AND status='draft'`,
          [updatedAt, existing.id],
        );
        await tx.run('DELETE FROM telegram_sync_outbox WHERE sync_key = ?', [`evening:${existing.id}`]);
      });
    }
    await ensureSlotsForEvening(db, String(existing.id));
    // The owner is the default organizer and «Судья вечера» (owner decision 2026-09-30); empty places only.
    await assignDefaultEveningStaff(db, String(existing.id));
    return {
      evening: await db.get<any>('SELECT * FROM game_evenings WHERE id = ?', [existing.id]),
      created: false,
    };
  }

  if (await skipDec25ClubRecreation(db, key)) return { evening: null, created: false };

  const template = await db.get<any>(`
    SELECT venue, capacity, timezone
      FROM game_evenings
     WHERE status != 'cancelled'
     ORDER BY starts_at DESC
     LIMIT 1
  `);
  const now = new Date().toISOString();
  const id = randomUUID();

  await db.transaction(async (tx) => {
    await tx.run(
      `INSERT INTO game_evenings (
         id, title, starts_at, ends_at, timezone, venue, format, status,
         capacity, default_price, notes, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'CASUAL', 'published', ?, ?, NULL, ?, ?)`,
      [
        id,
        titleForFriday(date),
        fridayStartsAt(date, scheduleTimes(schedule).club_start),
        fridayEndsAt(date),
        template?.timezone || 'Europe/Moscow',
        template?.venue || 'Суп с Котом',
        Number(template?.capacity || 20),
        (await loadPriceSettings(db)).casual_game,
        now,
        now,
      ],
    );
    await tx.run('DELETE FROM telegram_sync_outbox WHERE sync_key = ?', [`evening:${id}`]);
  });

  await ensureSlotsForEvening(db, id);
  await assignDefaultEveningStaff(db, id);
  return { evening: await db.get<any>('SELECT * FROM game_evenings WHERE id = ?', [id]), created: true };
}


/** How many upcoming Fridays get their novice evening ahead of time: what the club's site offers for sign-up (owner, 2026-11-12). */
const NOVICE_FRIDAYS_AHEAD = 3;

// Novice recruitment is temporarily paused by the owner (2026-11-30).
// Enable explicitly to resume automatic creation and weekly announcements.
const noviceWeeklyAutomationEnabled = () => process.env.NOVICE_WEEKLY_AUTOMATION_ENABLED === 'true';

/**
 * Every Friday has a novice evening: rules at 18:30, two games 19:00–21:00, then the club evening at 21:00 (owner, 2026-11-12: «каждую пятницу как
 * есть сейчас, с 18:30 до 21:00»). One that is already there (made by hand, in any state, even cancelled) is left alone. The weekly announcement
 * then treats it like any open evening; «пауза публикаций» stops it.
 */
async function ensureNoviceFridayEvening(db: DatabaseWrapper, date: Date, schedule: GameSchedule) {
  const key = dateKey(date);
  const present = await db.get<any>(
    `SELECT id FROM game_evenings WHERE substr(starts_at, 1, 10) = ? AND UPPER(COALESCE(format, '')) = 'NOVICE' LIMIT 1`, [key]);
  if (present) return null;
  const prices = await loadPriceSettings(db);
  if (await skipDec25ClubRecreation(db, key)) return { evening: null, created: false };

  const template = await db.get<any>(`SELECT venue, capacity FROM game_evenings WHERE status != 'cancelled' ORDER BY starts_at DESC LIMIT 1`);
  const id = randomUUID();
  const stamp = new Date().toISOString();
  const times = scheduleTimes(schedule);
  const startsAt = `${key}T${times.first_game}:00+03:00`;
  await db.run(
    `INSERT INTO game_evenings (id, title, starts_at, ends_at, timezone, venue, format, status, capacity, default_price, notes, created_at, updated_at)
     VALUES (?, 'Вечер для новичков', ?, ?, 'Europe/Moscow', ?, 'NOVICE', 'published', ?, ?, NULL, ?, ?)`,
    [id, startsAt, `${key}T${times.novice_end}:00+03:00`, template?.venue || 'Суп с Котом', Number(template?.capacity || 20), prices.novice_game, stamp, stamp],
  );
  await db.run('DELETE FROM telegram_sync_outbox WHERE sync_key = ?', [`evening:${id}`]);
  await updateEveningSlotSettings(db, id, { planned_slots: 2, slot_duration_minutes: 60, price_per_game: prices.novice_game, starts_at: startsAt });
  await assignDefaultEveningStaff(db, id);
  await ensureEveningCloseoutTask(db, id);
  return id;
}

export async function ensureRollingFridayCalendar(db: DatabaseWrapper, now: Date = new Date(), options: { noviceFridays?: boolean } = {}) {
  // Test databases run this with the real clock; the novice Fridays are for the club's own data unless a test asks for them.
  const noviceFridays = noviceWeeklyAutomationEnabled() && (options.noviceFridays ?? process.env.NODE_ENV !== 'test');
  await ensureTelegramPublishingSchema(db);
  const schedule = await loadGameSchedule(db);
  const start = civilDate(now);
  const created: string[] = [];
  const existing: string[] = [];

  for (let offset = 0; offset <= HORIZON_DAYS; offset += 1) {
    const date = addCivilDays(start, offset);
    if (date.getUTCDay() !== schedule.weekday) continue;
    const result = await createPublishedFridayEvening(db, date, schedule);
    // A cancelled Friday stays cancelled: no novice evening is made for it either.
    if (!result.evening) continue;
    if (noviceFridays && offset < NOVICE_FRIDAYS_AHEAD * 7 + 1) await ensureNoviceFridayEvening(db, date, schedule).catch((error) => console.warn('[NOVICE FRIDAY] not created:', error instanceof Error ? error.message : error));
    const eveningId = String(result.evening.id);
    await ensureEveningCloseoutTask(db, eveningId);
    (result.created ? created : existing).push(eveningId);
  }

  return { created, existing, horizon_days: HORIZON_DAYS };
}

// A run that failed is tried again on a later tick (the worker runs every 30 minutes) until the evening starts.
const RUN_RETRY_AFTER_MS = 25 * 60 * 1000;

/** 'new' — first attempt; 'retry' — an earlier attempt failed; null — done or already running. */
async function acquireRun(
  db: DatabaseWrapper,
  key: string,
  eveningId: string,
  dueAt: string,
  now: Date,
): Promise<'new' | 'retry' | null> {
  const nowIso = now.toISOString();
  const result = await db.run(`
    INSERT INTO club_weekly_automation_runs (
      automation_key, evening_id, kind, status, first_due_at, completed_at,
      last_error, created_at, updated_at
    ) SELECT ?, ?, 'weekly_announcement', 'running', ?, NULL, NULL, ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM club_telegram_post_adoptions WHERE evening_id = ?)
    ON CONFLICT(automation_key) DO NOTHING
  `, [key, eveningId, dueAt, nowIso, nowIso, eveningId]);
  if (result.changes > 0) return 'new';
  const retried = await db.run(
    `UPDATE club_weekly_automation_runs
        SET status='running', updated_at=?
      WHERE automation_key=? AND status='error' AND updated_at <= ?
        AND NOT EXISTS (SELECT 1 FROM club_telegram_post_adoptions WHERE evening_id = ?)`,
    [nowIso, key, new Date(now.getTime() - RUN_RETRY_AFTER_MS).toISOString(), eveningId],
  );
  return retried.changes > 0 ? 'retry' : null;
}

/** The Telegram channels an evening is posted to: its own channel, and for novices also the public entry channel. */
const channelDestinationsForFormat = (format: unknown): Array<'public' | 'novice' | 'club' | 'rating'> => {
  const normalized = normalizeEveningFormat(format);
  if (normalized === 'NOVICE') return ['novice', 'public'];
  if (normalized === 'CASUAL') return ['club'];
  return ['rating'];
};

/** Channels that are set up (active with a chat) but have no post of this evening yet. */
async function missingTelegramChannelPosts(db: DatabaseWrapper, evening: any): Promise<string[]> {
  const missing: string[] = [];
  for (const destinationId of channelDestinationsForFormat(evening.format)) {
    const destination = await db.get<any>(
      'SELECT chat_id, active FROM telegram_destinations WHERE id = ? LIMIT 1',
      [destinationId],
    );
    const ready = Boolean(Number(destination?.active || 0) === 1 && String(destination?.chat_id || '').trim());
    if (!ready) continue;
    const publication = await db.get(
      'SELECT 1 AS ok FROM evening_telegram_publications WHERE evening_id = ? AND destination_id = ? LIMIT 1',
      [String(evening.id), destinationId],
    );
    if (!publication) missing.push(destinationId);
  }
  return missing;
}

async function finishRun(db: DatabaseWrapper, key: string, now: Date, error?: unknown) {
  const nowIso = now.toISOString();
  if (error) {
    await db.run(
      `UPDATE club_weekly_automation_runs
          SET status='error', last_error=?, updated_at=?
        WHERE automation_key=?`,
      [error instanceof Error ? error.message.slice(0, 1000) : String(error).slice(0, 1000), nowIso, key],
    );
    return;
  }
  await db.run(
    `UPDATE club_weekly_automation_runs
        SET status='done', completed_at=?, last_error=NULL, updated_at=?
      WHERE automation_key=?`,
    [nowIso, nowIso, key],
  );
}

export async function runDueWeeklyAnnouncements(
  db: DatabaseWrapper,
  options: { now?: Date; baseUrl?: string; delivery?: Partial<DeliveryAdapters> } = {},
) {
  await ensureWeeklyEveningAutomationSchema(db);
  await ensureTelegramPublishingSchema(db);

  const now = options.now || new Date();
  const nowMs = now.getTime();
  const baseUrl = String(options.baseUrl || getPublicAppBaseUrl()).replace(/\/+$/, '');
  const delivery: DeliveryAdapters = { ...defaultDelivery, ...(options.delivery || {}) };
  const rows = await db.all<any>(`
    SELECT id, title, starts_at, format, status, settled_at
      FROM game_evenings
     WHERE ${openEveningSql()}
     ORDER BY starts_at ASC
  `);

  const results: Array<{ evening_id: string; status: 'done' | 'skipped' | 'error'; error?: string }> = [];
  for (const evening of rows) {
    if (!noviceWeeklyAutomationEnabled() && normalizeEveningFormat(evening.format) === 'NOVICE') continue;
    const startMs = new Date(String(evening.starts_at)).getTime();
    if (!Number.isFinite(startMs) || startMs <= nowMs) continue;
    // Monday 19:00 Moscow of the evening's week, whatever time the evening starts (a Friday moved to 21:00 too).
    const dueMs = weeklyAnnouncementDueMs(startMs);
    if (nowMs < dueMs) continue;
    // An ordinary evening waits for the organizer's first-game time (owner, 2026-10-23); the bot asks for it.
    if (await needsEveningStartConfirmation(db, evening)) {
      results.push({ evening_id: String(evening.id), status: 'skipped' });
      continue;
    }

    const key = `weekly-announcement:${String(evening.id)}`;
    const attempt = await acquireRun(
      db,
      key,
      String(evening.id),
      new Date(dueMs).toISOString(),
      now,
    );
    if (!attempt) {
      results.push({ evening_id: String(evening.id), status: 'skipped' });
      continue;
    }

    // Each part is delivered on its own: a player who blocked the bot must not stop the channel post or VK.
    const errors: string[] = [];
    try {
      await delivery.enqueueTelegramChannel(db, String(evening.id));
      // Personal invitations go once; a retry must not message the same players again.
      if (attempt === 'new') await delivery.enqueueTelegramDm(db, String(evening.id));
      const telegramDrain: any = await delivery.drainTelegram(db);
      if (Number(telegramDrain?.failed || 0) > 0) {
        errors.push(`Telegram delivery failed for ${telegramDrain.failed} queued job(s)`);
      }
      const missing = await missingTelegramChannelPosts(db, evening);
      if (missing.length) errors.push(`Telegram publication missing for destination ${missing.join(', ')}`);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
    try {
      await delivery.syncVk(db, String(evening.id), baseUrl);
    } catch (error) {
      errors.push(`VK: ${error instanceof Error ? error.message : String(error)}`);
    }

    if (errors.length) {
      const message = errors.join('; ');
      await finishRun(db, key, now, new Error(message));
      console.warn('[WEEKLY ANNOUNCEMENT] Will retry', String(evening.id), message);
      results.push({ evening_id: String(evening.id), status: 'error', error: message });
    } else {
      await finishRun(db, key, now);
      results.push({ evening_id: String(evening.id), status: 'done' });
    }
  }

  return results;
}

export async function reconcileWeeklyEveningAutomation(
  db: DatabaseWrapper,
  options: { now?: Date; baseUrl?: string; delivery?: Partial<DeliveryAdapters> } = {},
) {
  // Emergency opt-in: no background or heartbeat publishing until explicitly enabled.
  if (isEveningPublishingPaused()) {
    return { success: true, paused: true, calendar: null, announcements: [] as Awaited<ReturnType<typeof runDueWeeklyAnnouncements>> };
  }
  const now = options.now || new Date();
  const calendar = await ensureRollingFridayCalendar(db, now);
  try {
    await runOneTimeEveningPlans(db, now);
  } catch (error) {
    console.error('[ONE-TIME PLAN] failed:', error instanceof Error ? error.message : String(error));
  }
  const announcements = await runDueWeeklyAnnouncements(db, { ...options, now });
  return { success: announcements.every((item) => item.status !== 'error'), calendar, announcements };
}

// Publishing must recover even when nobody opens the Telegram bot menu.
export function startWeeklyEveningAutomationWorker(db: DatabaseWrapper): void {
  if (workerTimers.has(db as object)) return;
  const run = () => {
    void timeBackgroundJob('weekly_evening_automation', () => reconcileWeeklyEveningAutomation(db)).catch((error) => {
      console.error('[WEEKLY EVENING AUTOMATION] Background reconcile failed:', error);
    });
  };
  run();
  const timer = setInterval(run, WORKER_INTERVAL_MS);
  (timer as any).unref?.();
  workerTimers.set(db as object, timer);
}

export function stopWeeklyEveningAutomationWorker(db: DatabaseWrapper): void {
  const timer = workerTimers.get(db as object);
  if (!timer) return;
  clearInterval(timer);
  workerTimers.delete(db as object);
}
