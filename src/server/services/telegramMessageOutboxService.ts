import { mayRetryTelegramCancellation, telegramAcknowledgedMessageIds, telegramDeliveryCertainty } from './messageDeliveryCertainty.ts';
import { PERSONAL_MESSAGE_MAX_RETRIES as MAX_RETRIES, personalMessageRetryDelayMs as retryDelayMs } from './personalMessageRetryPolicy.ts';
import { isEveningPublishingPaused } from './eveningPublishingPause.ts';
import type { DatabaseWrapper } from '../../db/index.ts';
import { ensureTelegramDirectMessageSchema } from '../../db/ensureTelegramDirectMessageSchema.ts';
import { timeBackgroundJob } from '../../lib/performanceProbe.ts';

export type TelegramMessageStatus = 'pending' | 'sent' | 'failed';

export interface TelegramMessageInput {
  messageKey: string;
  category: 'betting' | 'personal' | 'organizer';
  eventType: string;
  entityId?: string | number | null;
  playerId?: string | null;
  chatId: string | number;
  text: string;
  replyMarkup?: Record<string, unknown> | null;
  /** A picture sent with the text as its caption (the text must fit Telegram's 1024 characters). */
  photoPng?: Buffer | null;
}

export interface TelegramDeliveryDiagnostics {
  configured_recipient_count?: number;
  queue_size: number;
  latest_success: { message_key: string; sent_at: string; category: string; event_type: string } | null;
  latest_failure: { message_key: string; last_attempt_at: string | null; last_error: string; category: string; event_type: string } | null;
}

// 17 attempts with a 2 s base doubling up to a 15 minute cap keep a message alive for about two hours, so a Telegram
// outage or a redeploy of a few minutes does not lose it (owner, 2026-10-05). A row is final when `next_attempt_at` is NULL.
const STALE_EVENING_NOTICE_MS = 6 * 60 * 60 * 1000;
const DEFAULT_CONCURRENCY = 4;
const WORKER_INTERVAL_MS = 5_000;
let workerTimer: ReturnType<typeof setInterval> | null = null;
let drainInFlight = false;
const messageKeysInFlight = new Set<string>();

const nowIso = () => new Date().toISOString();


export async function enqueueTelegramMessage(db: DatabaseWrapper, input: TelegramMessageInput) {
  await ensureTelegramDirectMessageSchema(db);
  const key = String(input.messageKey || '').trim();
  const chatId = String(input.chatId || '').trim();
  const text = String(input.text || '').trim();
  if (!key || !chatId || !text) throw new Error('Telegram outbox messageKey, chatId and text are required');
  const now = nowIso();
  await db.run(`
    INSERT INTO telegram_message_outbox
      (message_key, category, event_type, entity_id, player_id, chat_id, text, reply_markup_json, photo_png,
       status, retry_count, next_attempt_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?)
    ON CONFLICT(message_key) DO UPDATE SET
      category = excluded.category,
      event_type = excluded.event_type,
      entity_id = excluded.entity_id,
      player_id = excluded.player_id,
      chat_id = excluded.chat_id,
      text = excluded.text,
      reply_markup_json = CASE WHEN ? THEN excluded.reply_markup_json ELSE telegram_message_outbox.reply_markup_json END,
      photo_png = CASE WHEN telegram_message_outbox.status = 'sent' THEN NULL WHEN ? THEN excluded.photo_png ELSE telegram_message_outbox.photo_png END,
      updated_at = excluded.updated_at
  `, [
    key,
    input.category,
    input.eventType,
    input.entityId == null ? null : String(input.entityId),
    input.playerId || null,
    chatId,
    text,
    input.replyMarkup ? JSON.stringify(input.replyMarkup) : null,
    input.photoPng && input.photoPng.length ? input.photoPng : null,
    now,
    now,
    now,
    input.replyMarkup !== undefined ? 1 : 0,
    input.photoPng !== undefined ? 1 : 0,
  ]);
  return db.get('SELECT * FROM telegram_message_outbox WHERE message_key = ?', [key]);
}

interface TelegramSendResult {
  ok: boolean;
  temporary?: boolean;
  error?: string;
  retryAfterSeconds?: number | null;
  /** The request may have reached Telegram (a thrown network error): a resend could duplicate the message. */
  ambiguous?: boolean;
}

const REQUEST_TIMEOUT_MS = 15_000;

export async function sendTelegramMessage(
  row: any,
  fetchImpl: typeof fetch = fetch,
): Promise<TelegramSendResult> {
  const token = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) return { ok: false, temporary: true, error: 'TELEGRAM_BOT_TOKEN is not configured' };
  try {
    // A message with a picture goes as one photo with the text as its caption; a refused photo falls back to the text alone.
    const photo = row.photo_png ? Buffer.from(row.photo_png) : null;
    if (photo && photo.length && String(row.text).length <= 1000) {
      const form = new FormData();
      form.set('chat_id', String(row.chat_id));
      form.set('caption', String(row.text));
      form.set('parse_mode', 'HTML');
      if (row.reply_markup_json) form.set('reply_markup', String(row.reply_markup_json));
      form.set('photo', new Blob([new Uint8Array(photo)], { type: 'image/png' }), 'card.png');
      const photoResponse = await fetchImpl(`https://api.telegram.org/bot${token}/sendPhoto`, { method: 'POST', body: form, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      const photoPayload: any = await photoResponse.json().catch(() => null);
      if (photoResponse.ok && telegramAcknowledgedMessageIds(photoPayload)) return { ok: true };
      if (photoResponse.ok && photoPayload?.ok !== false) return { ok: false, temporary: true, ambiguous: true, error: 'Telegram не подтвердил доставку фото' };
      const retryable = photoResponse.status === 429 || photoResponse.status >= 500 || photoResponse.status === 408;
      if (retryable) {
        return { ok: false, temporary: true, error: String(photoPayload?.description || `Telegram HTTP ${photoResponse.status}`), retryAfterSeconds: Number(photoPayload?.parameters?.retry_after || 0) || null, ambiguous: telegramDeliveryCertainty({ ok: false, status: photoResponse.status }) === 'uncertain' };
      }
    }
    const response = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: String(row.chat_id),
        text: String(row.text),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        ...(row.reply_markup_json ? { reply_markup: JSON.parse(String(row.reply_markup_json)) } : {}),
      }),
    });
    const payload: any = await response.json().catch(() => null);
    if (response.ok && telegramAcknowledgedMessageIds(payload)) return { ok: true };
    if (response.ok && payload?.ok !== false) return { ok: false, temporary: true, ambiguous: true, error: 'Telegram не подтвердил доставку сообщения' };
    const error = String(payload?.description || `Telegram HTTP ${response.status}`);
    const retryAfterSeconds = Number(payload?.parameters?.retry_after || 0) || null;
    const temporary = response.status === 429 || response.status >= 500 || response.status === 408;
    // A 5xx may come after Telegram already accepted the message; only a 429 / 408 is a clean refusal.
    return { ok: false, temporary, error, retryAfterSeconds, ambiguous: telegramDeliveryCertainty({ ok: false, status: response.status }) === 'uncertain' };
  } catch (error: any) {
    return { ok: false, temporary: true, ambiguous: telegramDeliveryCertainty({ ok: false, threw: true }) === 'uncertain', error: error?.message || String(error) };
  }
}

const refreshLegacyBettingNotificationState = async (db: DatabaseWrapper, poolId: string) => {
  const summary = await db.get<any>(`
    SELECT COUNT(*) AS sent_count, MAX(sent_at) AS latest_sent_at
      FROM telegram_message_outbox
     WHERE category = 'betting' AND entity_id = ? AND status = 'sent'
  `, [poolId]);
  const sentCount = Number(summary?.sent_count || 0);
  if (sentCount <= 0) return;
  const sentAt = String(summary?.latest_sent_at || nowIso());
  await db.run(`
    UPDATE betting_pools
       SET notification_count = ?, notified_at = COALESCE(notified_at, ?), updated_at = ?
     WHERE id = ?
  `, [sentCount, sentAt, sentAt, poolId]);
};

async function deliverOne(db: DatabaseWrapper, row: any, fetchImpl: typeof fetch) {
  const key = String(row.message_key);
  if (messageKeysInFlight.has(key)) return { sent: 0, failed: 0 };
  messageKeysInFlight.add(key);
  try {
    // A batch may have been selected before another drain scheduled a retry.
    // Re-check the due predicate under the per-message in-flight guard.
    const current = await db.get<any>(`SELECT status, retry_count FROM telegram_message_outbox WHERE message_key = ?
      AND status IN ('pending', 'failed') AND retry_count < ?
      AND next_attempt_at IS NOT NULL AND datetime(next_attempt_at) <= datetime('now')`, [key, MAX_RETRIES]);
    if (!current || current.status === 'sent' || Number(current.retry_count || 0) >= MAX_RETRIES) return { sent: 0, failed: 0 };
    const attemptAt = nowIso();
    const cancellation = row.event_type === 'evening_cancelled' || row.event_type === 'evening_shortfall';
    if (cancellation) {
      // Telegram sendMessage has no idempotency key. Claim before the external call,
      // so a successful send followed by a lost acknowledgement cannot resend.
      const claim = await db.run(`UPDATE telegram_message_outbox
        SET retry_count=?, last_attempt_at=?, next_attempt_at=NULL, updated_at=?
        WHERE message_key=? AND status <> 'sent' AND retry_count < ?`,
      [MAX_RETRIES, attemptAt, attemptAt, key, MAX_RETRIES]);
      if (!claim.changes) return { sent: 0, failed: 0 };
    }
    const result = await sendTelegramMessage(row, fetchImpl);
    if (result.ok) {
      await db.run(`
        UPDATE telegram_message_outbox
           SET status = 'sent', last_attempt_at = ?, next_attempt_at = NULL,
               last_error = NULL, sent_at = ?, updated_at = ?, photo_png = NULL
         WHERE message_key = ? AND status <> 'sent'
      `, [attemptAt, attemptAt, attemptAt, key]);
      if (row.category === 'betting' && row.entity_id) {
        await refreshLegacyBettingNotificationState(db, String(row.entity_id));
      }
      return { sent: 1, failed: 0 };
    }

    const failedAttempts = Number(current.retry_count || 0) + 1;
    // A cancellation notice is claimed before sending, so only an ambiguous failure (the request may have gone out) is
    // final; a clean refusal (429, 5xx, no token) never reached the chat and is retried like any other message.
    const canRetry = Boolean(result.temporary) && (!cancellation || mayRetryTelegramCancellation(result.ambiguous ? 'uncertain' : 'rejected', true)) && failedAttempts < MAX_RETRIES;
    const storedRetryCount = canRetry ? failedAttempts : MAX_RETRIES;
    const nextAttemptAt = canRetry
      ? new Date(Date.now() + retryDelayMs(failedAttempts, result.retryAfterSeconds)).toISOString()
      : null;
    await db.run(`
      UPDATE telegram_message_outbox
         SET status = 'failed', retry_count = ?, last_attempt_at = ?, next_attempt_at = ?, last_error = ?, updated_at = ?
       WHERE message_key = ? AND status <> 'sent'
    `, [storedRetryCount, attemptAt, nextAttemptAt, String(result.error || 'Telegram delivery failed').slice(0, 1000), attemptAt, key]);
    return { sent: 0, failed: 1 };
  } finally {
    messageKeysInFlight.delete(key);
  }
}

/**
 * Cancellation and shortfall notices held back during the publishing pause are news only for a
 * few hours. After that they are closed without sending, so lifting the pause never floods players
 * with stale «вечер отменён» messages.
 */
export async function expireStaleEveningNotices(db: DatabaseWrapper, table: 'telegram_message_outbox' | 'vk_message_outbox', maxRetries: number) {
  const cutoff = new Date(Date.now() - STALE_EVENING_NOTICE_MS).toISOString();
  const now = new Date().toISOString();
  // A read first: an UPDATE takes the write lock even when nothing matches, and this runs every few seconds.
  const stale = await db.get(
    `SELECT 1 FROM ${table} WHERE status IN ('pending', 'failed') AND retry_count < ? AND event_type IN ('evening_cancelled', 'evening_shortfall') AND created_at < ? LIMIT 1`,
    [maxRetries, cutoff],
  );
  if (!stale) return;
  await db.run(
    `UPDATE ${table}
        SET status = 'failed', retry_count = ?, last_error = 'Устарело: не отправлено после паузы публикаций', updated_at = ?
      WHERE status IN ('pending', 'failed') AND retry_count < ? AND event_type IN ('evening_cancelled', 'evening_shortfall') AND created_at < ?`,
    [maxRetries, now, maxRetries, cutoff],
  );
}

export async function drainTelegramMessageOutbox(
  db: DatabaseWrapper,
  options: { limit?: number; concurrency?: number; category?: string; entityId?: string | number; fetchImpl?: typeof fetch } = {},
) {
  await ensureTelegramDirectMessageSchema(db);
  // Never send rows that an open transaction has written but not committed: they may still be rolled back.
  if (db.sqlite?.inTransaction) return { processed: 0, sent: 0, failed: 0 };
  const limit = Math.max(1, Math.min(100, Number(options.limit || 40)));
  const concurrency = Math.max(1, Math.min(10, Number(options.concurrency || process.env.TELEGRAM_OUTBOX_CONCURRENCY || DEFAULT_CONCURRENCY)));
  // The table only knows pending / sent / failed (CHECK); naming the open states lets SQLite use the due index
  // instead of scanning every sent message with its picture (owner question 2026-10-22: ~2 s stalls every minute).
  const clauses = [`status IN ('pending', 'failed')`, `next_attempt_at IS NOT NULL AND datetime(next_attempt_at) <= datetime('now')`, `retry_count < ?`];
  const params: any[] = [MAX_RETRIES];
  if (options.category) { clauses.push('category = ?'); params.push(options.category); }
  if (options.entityId != null) { clauses.push('entity_id = ?'); params.push(String(options.entityId)); }
  if (isEveningPublishingPaused()) {
    clauses.push("event_type NOT IN ('evening_cancelled', 'evening_shortfall')");
  } else {
    await expireStaleEveningNotices(db, 'telegram_message_outbox', MAX_RETRIES);
  }
  params.push(limit);
  const rows = await db.all<any>(`
    SELECT * FROM telegram_message_outbox
     WHERE ${clauses.join(' AND ')}
     ORDER BY created_at ASC
     LIMIT ?
  `, params);

  let sent = 0;
  let failed = 0;
  const fetchImpl = options.fetchImpl || fetch;
  for (let offset = 0; offset < rows.length; offset += concurrency) {
    const batch = rows.slice(offset, offset + concurrency);
    const results = await Promise.all(batch.map((row: any) => deliverOne(db, row, fetchImpl)));
    for (const result of results) { sent += result.sent; failed += result.failed; }
  }
  return { processed: rows.length, sent, failed };
}

export async function getTelegramMessageDiagnostics(db: DatabaseWrapper): Promise<TelegramDeliveryDiagnostics> {
  await ensureTelegramDirectMessageSchema(db);
  const queue = await db.get<any>(`SELECT COUNT(*) AS count FROM telegram_message_outbox WHERE status IN ('pending', 'failed') AND retry_count < ? AND next_attempt_at IS NOT NULL`, [MAX_RETRIES]);
  const latestSuccess = await db.get<any>(`
    SELECT message_key, sent_at, category, event_type FROM telegram_message_outbox
     WHERE status = 'sent' AND sent_at IS NOT NULL ORDER BY sent_at DESC LIMIT 1
  `);
  const latestFailure = await db.get<any>(`
    SELECT message_key, last_attempt_at, last_error, category, event_type FROM telegram_message_outbox
     WHERE status = 'failed' AND last_error IS NOT NULL ORDER BY last_attempt_at DESC LIMIT 1
  `);
  return {
    queue_size: Number(queue?.count || 0),
    latest_success: latestSuccess || null,
    latest_failure: latestFailure || null,
  };
}

export async function getTelegramEntityDeliverySummary(db: DatabaseWrapper, category: string, entityId: string | number) {
  await ensureTelegramDirectMessageSchema(db);
  const rows = await db.all<any>(`
    SELECT status, retry_count, last_error, sent_at, player_id, chat_id
      FROM telegram_message_outbox WHERE category = ? AND entity_id = ?
  `, [category, String(entityId)]);
  return {
    eligible: rows.length,
    pending: rows.filter((row: any) => row.status === 'pending').length,
    sent: rows.filter((row: any) => row.status === 'sent').length,
    failed: rows.filter((row: any) => row.status === 'failed').length,
    errors: rows.filter((row: any) => row.last_error).map((row: any) => ({ player_id: row.player_id, chat_id: row.chat_id, error: row.last_error })),
  };
}

export function kickTelegramMessageOutbox(db: DatabaseWrapper) {
  if (db.sqlite && db.sqlite.open === false) return;
  if (db.sqlite?.inTransaction) {
    // Queued inside a transaction: send only after it has committed (or leave it to the worker if it rolled back).
    const timer = setTimeout(() => kickTelegramMessageOutbox(db), 100);
    timer.unref?.();
    return;
  }
  if (drainInFlight) return;
  drainInFlight = true;
  void timeBackgroundJob('telegram_message_outbox', () => drainTelegramMessageOutbox(db))
    .catch((error) => console.error('[TELEGRAM OUTBOX] Immediate drain failed:', error))
    .finally(() => { drainInFlight = false; });
}

export function startTelegramMessageOutboxWorker(db: DatabaseWrapper) {
  if (workerTimer) return;
  kickTelegramMessageOutbox(db);
  workerTimer = setInterval(() => kickTelegramMessageOutbox(db), WORKER_INTERVAL_MS);
  workerTimer.unref?.();
}
