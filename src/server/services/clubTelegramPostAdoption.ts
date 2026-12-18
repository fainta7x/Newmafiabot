import type { DatabaseWrapper } from '../../db/index.ts';
import { ensureWeeklyEveningAutomationSchema } from '../../db/ensureWeeklyEveningAutomationSchema.ts';
import { isOpenEvening } from '../../lib/eveningStatus.ts';
import { normalizeEveningFormat } from '../../lib/eveningFormat.ts';
import { applyEarlierClubFirstGame, planEarlierClubFirstGame, validMoscowGameTime } from './prependClubFirstGame.ts';

type ClubPost = { chat_id: string; topic_id: number; message_id: number };
type Adoption = ClubPost & { evening_id: string; completed_at: string | null; first_game_time: string | null; prepended_slot_id: string | null };
type Result = { ok: true; post: ClubPost; completed: boolean; first_game_time?: string } | { ok: false; status: number; error: string };

export function parseClubPostLink(raw: unknown): ClubPost | null {
  if (typeof raw !== 'string') return null;
  const match = /^https:\/\/t\.me\/c\/([1-9]\d{0,14})\/([1-9]\d{0,9})\/([1-9]\d{0,9})$/.exec(raw.trim());
  if (!match) return null;
  const [, chat, topic, message] = match;
  const topicId = Number(topic);
  const messageId = Number(message);
  if (topicId > 2_147_483_647 || messageId > 2_147_483_647 || topicId === messageId) return null;
  return { chat_id: `-100${chat}`, topic_id: topicId, message_id: messageId };
}

const samePost = (a: ClubPost, b: ClubPost) =>
  a.chat_id === b.chat_id && a.topic_id === b.topic_id && a.message_id === b.message_id;

export async function getClubPostAdoption(db: DatabaseWrapper, eveningId: string): Promise<Adoption | null> {
  const row = await db.get<Adoption>(
    'SELECT evening_id, chat_id, topic_id, message_id, completed_at, first_game_time, prepended_slot_id FROM club_telegram_post_adoptions WHERE evening_id = ?',
    [eveningId],
  );
  return row || null;
}

/** Durable reservation shared with weekly publishing; uncertain edits can only retry the same message. */
export async function adoptClubPost(
  db: DatabaseWrapper, eveningId: string, input: { link: unknown; actor?: unknown; firstGameTime?: unknown; phase: 'reserve' | 'finish' }, now = new Date(),
): Promise<Result> {
  const post = parseClubPostLink(input.link);
  if (!post) return { ok: false, status: 400, error: 'Нужна ссылка на сообщение в теме записи основного клуба.' };
  const firstGameTime = input.firstGameTime ?? null;
  if (firstGameTime !== null && !validMoscowGameTime(firstGameTime)) return { ok: false, status: 400, error: 'Укажите время первой игры в формате ЧЧ:ММ по Москве.' };
  const timeResult = firstGameTime === null ? {} : { first_game_time: firstGameTime };
  const actor = typeof input.actor === 'string' ? input.actor.trim() : '';
  if (input.phase === 'reserve' && !actor) return { ok: false, status: 400, error: 'Не определён организатор.' };
  // The weekly worker intentionally does not bootstrap this schema while publishing is paused.
  await ensureWeeklyEveningAutomationSchema(db);
  return db.transaction(async (tx) => {
    const evening = await tx.get('SELECT format, status, settled_at, starts_at, ends_at, timezone, venue FROM game_evenings WHERE id = ?', [eveningId]);
    if (!evening) return { ok: false, status: 404, error: 'Вечер не найден.' };
    if (!isOpenEvening(evening) || normalizeEveningFormat(evening.format) !== 'CASUAL'
      || !(new Date(String(evening.starts_at)).getTime() > now.getTime())) {
      return { ok: false, status: 409, error: 'Можно обновить только предстоящий открытый клубный вечер.' };
    }
    const club = await tx.get('SELECT chat_id, topic_id, active FROM telegram_destinations WHERE id = ?', ['club']);
    if (!club || !club.active || club.chat_id !== post.chat_id || club.topic_id !== post.topic_id) {
      return { ok: false, status: 400, error: 'Ссылка должна вести в настроенную тему записи основного клуба.' };
    }
    const existing = await getClubPostAdoption(tx, eveningId);
    if (existing && !samePost(existing, post)) {
      return { ok: false, status: 409, error: 'Для этого вечера уже выбрано другое сообщение Telegram.' };
    }
    if (existing && existing.first_game_time !== firstGameTime) {
      return { ok: false, status: 409, error: 'Повторите с тем же вариантом времени первой игры, который подтвердили в первый раз.' };
    }
    if (existing?.prepended_slot_id) {
      const first = await tx.get<{ id: string; starts_at: string }>(
        'SELECT id, starts_at FROM evening_game_slots WHERE evening_id = ? AND slot_number = 1', [eveningId],
      );
      if (!first || first.id !== existing.prepended_slot_id || first.starts_at !== evening.starts_at) {
        return { ok: false, status: 409, error: 'Расписание изменилось после восстановления первой игры. Анонс не изменён.' };
      }
    }
    const publications = await tx.all<ClubPost & { evening_id: string; destination_id: string }>(
      `SELECT evening_id, destination_id, chat_id, topic_id, message_id
         FROM evening_telegram_publications
        WHERE (evening_id = ? AND destination_id = 'club') OR (chat_id = ? AND message_id = ?)`,
      [eveningId, post.chat_id, post.message_id],
    );
    if (publications.some(row => row.evening_id !== eveningId || row.destination_id !== 'club' || !samePost(row, post))) {
      return { ok: false, status: 409, error: 'Вечер или сообщение уже связаны с другой публикацией.' };
    }
    const claimedByAnother = await tx.get(
      'SELECT 1 FROM club_telegram_post_adoptions WHERE chat_id = ? AND message_id = ? AND evening_id <> ?',
      [post.chat_id, post.message_id, eveningId],
    );
    if (claimedByAnother) return { ok: false, status: 409, error: 'Сообщение уже выбрано для другого вечера.' };
    if (existing?.completed_at) {
      return publications.length
        ? { ok: true, post, completed: true, ...timeResult }
        : { ok: false, status: 409, error: 'Запись о привязке изменилась. Публикация не обновлена.' };
    }

    const stamp = now.toISOString();
    if (input.phase === 'reserve') {
      if (!existing) {
        const weeklyOrDmRunning = await tx.get(
          `SELECT 1 FROM club_weekly_automation_runs WHERE automation_key = ? AND status = 'running'
           UNION ALL SELECT 1 FROM telegram_dispatch_outbox WHERE kind = 'announcement' AND entity_id = ? LIMIT 1`,
          [`weekly-announcement:${eveningId}`, eveningId],
        );
        if (weeklyOrDmRunning) return { ok: false, status: 409, error: 'Уже идёт рассылка этого вечера. Сообщение не изменено.' };
        const schedule = firstGameTime ? await planEarlierClubFirstGame(tx, eveningId, evening, firstGameTime, now) : null;
        await tx.run(
          `INSERT INTO club_telegram_post_adoptions
             (evening_id, chat_id, topic_id, message_id, requested_by, requested_at, first_game_time, prepended_slot_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [eveningId, post.chat_id, post.topic_id, post.message_id, actor, stamp, firstGameTime, schedule?.newSlotId ?? null],
        );
        if (schedule) await applyEarlierClubFirstGame(tx, eveningId, schedule, stamp);
      }
      return { ok: true, post, completed: false, ...timeResult };
    }

    if (!existing) return { ok: false, status: 409, error: 'Сначала нужно выбрать существующее сообщение.' };
    if (!publications.length) {
      await tx.run(
        `INSERT INTO evening_telegram_publications (evening_id, destination_id, chat_id, topic_id, message_id, sent_at, updated_at)
         VALUES (?, 'club', ?, ?, ?, ?, ?)`,
        [eveningId, post.chat_id, post.topic_id, post.message_id, stamp, stamp],
      );
    }
    await tx.run('UPDATE club_telegram_post_adoptions SET completed_at = ? WHERE evening_id = ?', [stamp, eveningId]);
    return { ok: true, post, completed: true, ...timeResult };
  });
}
