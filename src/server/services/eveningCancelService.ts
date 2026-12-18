import { importLegacyPublicationHolds } from './publicationDeliveryService.ts';
import { isOpenEvening } from '../../lib/eveningStatus.ts';
import type { DatabaseWrapper } from '../../db/index.ts';
import { ensureGuestPlayerPlaceholderSchema } from '../../db/ensureGuestPlayerPlaceholderSchema.ts';
import { normalizeEveningFormat } from '../../lib/eveningFormat.ts';
import { telegramBotUsername } from './playerClaimLinkService.ts';
import { commitEveningCancellation, ensureEveningShortfallSchema } from './eveningShortfallService.ts';
import { sendTelegram, sendVk } from './eveningTodayPostService.ts';

/**
 * Cancelling an evening from «Сбор» (owner, 2026-10-02): e.g. the novice evening did not gather while the
 * main one did. One action cancels the evening, tells every player who was coming or deciding, and posts
 * the cancellation to the evening's own Telegram group and to VK, so the other evening is untouched.
 * The automatic shortfall cancellation posts the same message.
 */
export async function ensureEveningCancelPostSchema(db: DatabaseWrapper) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS evening_cancel_posts (
      evening_id TEXT PRIMARY KEY REFERENCES game_evenings(id) ON DELETE CASCADE,
      text TEXT,
      telegram_status TEXT,
      telegram_error TEXT,
      vk_status TEXT,
      vk_error TEXT,
      published_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
}

const whenText = (value: unknown) => {
  const ms = new Date(String(value)).getTime();
  return Number.isFinite(ms)
    ? new Date(ms).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' })
    : '';
};

/** The default text; the organizer may edit it before cancelling. */
export async function buildCancelPostDraft(db: DatabaseWrapper, eveningId: string, reason?: string | null) {
  const evening = await db.get<any>('SELECT id, title, starts_at, format FROM game_evenings WHERE id = ? LIMIT 1', [eveningId]);
  if (!evening) throw Object.assign(new Error('Вечер не найден'), { statusCode: 404 });
  const novice = normalizeEveningFormat(evening.format) === 'NOVICE';
  const when = whenText(evening.starts_at);
  const why = reason === 'shortfall' ? 'К сожалению, не набралось игроков' : 'К сожалению, сегодня не получится собраться';
  const bot = await telegramBotUsername().catch(() => null);
  const lines = [
    `😔 ${novice ? 'Вечер для новичков' : 'Вечер'} «${String(evening.title || 'Игровой вечер')}»${when ? ` (${when})` : ''} отменяется.`,
    '',
    `${why}. Всем, кто записался, — спасибо и до встречи на следующем вечере! 🖤`,
    '',
    bot ? `Следи за анонсами и записывайся: https://t.me/${bot}` : 'Следи за анонсами в приложении клуба.',
  ];
  return { evening_id: eveningId, text: lines.join('\n') };
}

export async function loadCancelPost(db: DatabaseWrapper, eveningId: string) {
  await ensureEveningCancelPostSchema(db);
  await ensureEveningShortfallSchema(db);
  const cancellation = await db.get<{ cancel_reason: string }>('SELECT cancel_reason FROM evening_shortfall_actions WHERE evening_id = ?', [eveningId]);
  if (cancellation?.cancel_reason === 'organizer_silent') return { evening_id: eveningId, state: 'skipped' as const };
  await importLegacyPublicationHolds(db);
  const row = await db.get<any>('SELECT * FROM evening_cancel_posts WHERE evening_id = ? LIMIT 1', [eveningId]);
  if (!row) return { evening_id: eveningId, state: 'none' as const };
  const legs = [row.telegram_status, row.vk_status];
  const state = legs.every((leg) => leg === 'published') ? 'published' as const : legs.some((leg) => leg === 'published') ? 'partial' as const : 'failed' as const;
  return { evening_id: eveningId, state, text: row.text, telegram_status: row.telegram_status, telegram_error: row.telegram_error, vk_status: row.vk_status, vk_error: row.vk_error, published_at: row.published_at };
}

/** Posts the cancellation once per channel; a failed channel is tried again on the next call. */
export async function publishCancelPost(db: DatabaseWrapper, eveningId: string, input: { text?: unknown; reason?: string | null } = {}, fetchImpl: typeof fetch = fetch) {
  const current = await loadCancelPost(db, eveningId);
  if (current.state === 'skipped') return current;
  const evening = await db.get<any>('SELECT * FROM game_evenings WHERE id = ? LIMIT 1', [eveningId]);
  if (!evening) throw Object.assign(new Error('Вечер не найден'), { statusCode: 404 });
  if (evening.status !== 'cancelled') return { evening_id: eveningId, state: 'skipped' as const };
  if (normalizeEveningFormat(evening.format) === 'CASUAL') {
    const [telegram, vk] = await Promise.all([
      db.get('SELECT 1 FROM evening_telegram_publications WHERE evening_id = ? LIMIT 1', [eveningId]),
      db.get("SELECT 1 FROM vk_evening_publications WHERE evening_id = ? AND status = 'published' LIMIT 1", [eveningId]),
    ]);
    if (!telegram && !vk) return loadCancelPost(db, eveningId);
  }
  const now = new Date().toISOString();
  await db.run('INSERT OR IGNORE INTO evening_cancel_posts (evening_id, created_at, updated_at) VALUES (?, ?, ?)', [eveningId, now, now]);
  const existing = await db.get<any>('SELECT * FROM evening_cancel_posts WHERE evening_id = ? LIMIT 1', [eveningId]);
  const proposed = String(input.text || '').trim().slice(0,3500) || String(existing?.text || '') || (await buildCancelPostDraft(db,eveningId,input.reason)).text;
  await db.run('UPDATE evening_cancel_posts SET text=COALESCE(text,?),updated_at=? WHERE evening_id=?',[proposed,now,eveningId]);
  const row = await db.get<any>('SELECT * FROM evening_cancel_posts WHERE evening_id=?',[eveningId]);
  const cycle = await db.get<{ restored_at: string | null; cancelled_at: string | null }>('SELECT restored_at, cancelled_at FROM evening_shortfall_actions WHERE evening_id=?', [eveningId]);
  await Promise.all((['telegram','vk'] as const).map(async channel => {
    if (row[channel+'_status'] === 'published') return;
    const context = {key:`cancel:${eveningId}:${channel}${cycle?.restored_at ? ':' + cycle.cancelled_at : ''}`,entityId:eveningId,kind:'cancel'};
    const result = channel === 'telegram' ? await sendTelegram(db,evening,row.text,fetchImpl,context) : await sendVk(row.text,{db,eveningId,format:evening.format,context,noPhoto:true});
    if ('inFlight' in result && result.inFlight) return;
    await db.run(`UPDATE evening_cancel_posts SET ${channel}_status=?,${channel}_error=?,published_at=COALESCE(published_at,?),updated_at=? WHERE evening_id=?`,
      [result.status,result.error,result.status === 'published' ? new Date().toISOString() : null,new Date().toISOString(),eveningId]);
  }));
  return loadCancelPost(db, eveningId);
}

/**
 * The minute scan: a cancellation post that Telegram or VK did not answer («retry») is sent again; the delivery keeps the
 * 15-minute pause between tries (owner, 2026-11-19: «каждые 15 минут… по всем постам»). Only cancellations of the last
 * two days, so an old one never surfaces.
 */
export async function retryCancelPosts(db: DatabaseWrapper, fetchImpl: typeof fetch = fetch) {
  await ensureEveningCancelPostSchema(db);
  const rows = await db.all<{ evening_id: string }>(`SELECT p.evening_id FROM evening_cancel_posts p JOIN game_evenings e ON e.id=p.evening_id WHERE e.status='cancelled' AND (telegram_status = 'retry' OR vk_status = 'retry') AND datetime(p.created_at) > datetime('now', '-2 days')`);
  let sent = 0;
  for (const row of rows) {
    try { if ((await publishCancelPost(db, String(row.evening_id), {}, fetchImpl)).state === 'published') sent += 1; }
    catch (error) { console.error('[CANCEL POST] repeat failed:', error); }
  }
  return sent;
}

/** The organizer's cancellation: status, player notices, VK announcement update, and the group posts. */
export async function cancelEveningByOrganizer(db: DatabaseWrapper, eveningId: string, input: { text?: unknown; reason?: string | null; silent?: boolean; automatic?: boolean } = {}, fetchImpl: typeof fetch = fetch) {
  await ensureGuestPlayerPlaceholderSchema(db);
  const evening = await db.get<any>('SELECT id, status, settled_at FROM game_evenings WHERE id = ? LIMIT 1', [eveningId]);
  if (!evening) throw Object.assign(new Error('Вечер не найден'), { statusCode: 404 });
  // An evening cancelled earlier (here or by the old PATCH) gets the post retried on the legs that are not published yet.
  if (evening.status === 'cancelled') {
    const current = await loadCancelPost(db, eveningId);
    if (current.state === 'published' || current.state === 'skipped') return current;
    const started = await db.get<any>('SELECT starts_at FROM game_evenings WHERE id = ? LIMIT 1', [eveningId]);
    if (Date.now() - new Date(String(started?.starts_at)).getTime() > 12 * 3_600_000) throw Object.assign(new Error('Вечер уже прошёл'), { statusCode: 409 });
    return publishCancelPost(db, eveningId, { text: input.text, reason: input.reason || 'organizer' }, fetchImpl);
  }
  if (!isOpenEvening(evening)) throw Object.assign(new Error('Отменить можно только открытый вечер: он опубликован или идёт и ещё не закрыт'), { statusCode: 409 });
  const games = await db.get<any>('SELECT 1 AS present FROM games WHERE evening_id = ? AND archived_at IS NULL LIMIT 1', [eveningId]);
  if (games) throw Object.assign(new Error('По вечеру уже есть игры'), { statusCode: 409 });
  const reason = input.silent === true ? 'organizer_silent' : input.reason || 'organizer';
  if (!await commitEveningCancellation(db, eveningId, reason, String(evening.status), new Date().toISOString(), input.automatic === true)) return loadCancelPost(db, eveningId);
  if (input.silent === true) return loadCancelPost(db, eveningId);
  // The old announcements stay as they were: the cancellation is a new message (owner, 2026-10-02).
  return publishCancelPost(db, eveningId, { text: input.text, reason }, fetchImpl);
}
