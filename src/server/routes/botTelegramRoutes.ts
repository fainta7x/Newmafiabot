import { eveningJudgeIdentity } from '../services/eveningStaffService.ts';
import { isOpenEvening, openEveningSql } from '../../lib/eveningStatus.ts';
import { Router } from 'express';
import { isTelegramDestinationId } from '../../db/ensureTelegramPublishingSchema.ts';
import { normalizeEveningFormat } from '../../lib/eveningFormat.ts';
import { botServiceAuth } from '../botServiceAuth.ts';
import { loadEveningSlotPlan } from '../services/eveningSlotPlanningService.ts';
import { reconcileWeeklyEveningAutomation } from '../services/weeklyEveningAutomationService.ts';
import { announcementCoverUrl } from '../services/announcementPhotoService.ts';
import { getPublicAppBaseUrl } from '../runtimeConfig.ts';
import { adoptClubPost, getClubPostAdoption } from '../services/clubTelegramPostAdoption.ts';

const router = Router();
router.use(botServiceAuth);

const destinationOrder = ['public', 'novice', 'club', 'rating'];

const listDestinations = async (db: any) => {
  const rows = await db.all(
    `SELECT id, name, description, chat_id, topic_id, invite_url, active, router_message_id, updated_at
       FROM telegram_destinations`,
  );
  rows.sort((a: any, b: any) => destinationOrder.indexOf(String(a.id)) - destinationOrder.indexOf(String(b.id)));
  return rows.map((row: any) => ({ ...row, active: Boolean(row.active) }));
};

const desiredDestinationIds = (formatRaw: unknown, statusRaw: unknown, settledAt: unknown): string[] => {
  const status = String(statusRaw || '');
  if (!isOpenEvening({ status, settled_at: settledAt })) return [];
  const format = normalizeEveningFormat(formatRaw);
  if (format === 'NOVICE') return ['public', 'novice'];
  if (format === 'CASUAL') return ['public', 'club'];
  return ['rating'];
};

router.get('/telegram/settings', async (req, res) => {
  try {
    res.json({ destinations: await listDestinations(req.db) });
  } catch (error: any) {
    res.status(500).json({ error: error?.message || 'Не удалось загрузить Telegram-направления' });
  }
});

router.get('/evenings/:eveningId/telegram-plan', async (req, res) => {
  try {
    const db = req.db;
    const evening = await db.get(
      `SELECT id, title, starts_at, ends_at, timezone, venue, format, status,
              capacity, default_price, notes, settled_at, updated_at,
              (SELECT s.judge_player_id FROM evening_staff_assignments s
                WHERE s.evening_id = game_evenings.id LIMIT 1) AS judge_player_id,
              NULL AS judge_nickname
         FROM game_evenings WHERE id = ?`,
      [req.params.eveningId],
    );
    if (!evening) return res.status(404).json({ error: 'Вечер не найден' });

    evening.judge_nickname = (await eveningJudgeIdentity(req.db, String(req.params.eveningId)))?.nickname ?? null;
    const readExisting = req.query.edit_existing_only === 'true';
    const slotPlan = await loadEveningSlotPlan(db, req.params.eveningId, null, { readExisting });
    const canonicalFormat = normalizeEveningFormat(evening.format);
    const participants = await db.all(
      `SELECT ep.player_id, ep.response_status, ep.registration_status,
              ep.attendance_status, ep.arrival_status, p.nickname,
              (SELECT COUNT(*) FROM evening_slot_registrations r WHERE r.participant_id = ep.id) AS selected_games
         FROM evening_participants ep
         JOIN players p ON p.id = ep.player_id
        WHERE ep.evening_id = ?
        ORDER BY ep.created_at ASC`,
      [req.params.eveningId],
    );
    const destinations = await listDestinations(db);
    const publications = await db.all(
      `SELECT evening_id, destination_id, chat_id, topic_id, message_id, sent_at, updated_at
         FROM evening_telegram_publications
        WHERE evening_id = ?`,
      [req.params.eveningId],
    );

    res.json({
      evening: {
        ...evening,
        canonical_format: canonicalFormat,
        price_per_game: Number(slotPlan.event.price_per_game || slotPlan.slots[0]?.price || 0),
        max_price: slotPlan.event.max_evening_price,
        cover_url: await announcementCoverUrl(db, getPublicAppBaseUrl(), evening.id, evening.format),
      },
      slots: slotPlan.slots,
      participants,
      destinations,
      desired_destination_ids: desiredDestinationIds(evening.format, evening.status, evening.settled_at),
      publications,
      club_post_adoption: await getClubPostAdoption(db, req.params.eveningId),
    });
  } catch (error: any) {
    res.status(error?.statusCode === 409 ? 409 : 500).json({ error: error?.message || 'Не удалось собрать план Telegram-публикации' });
  }
});

router.post('/evenings/:eveningId/club-post-adoption', async (req, res) => {
  const phase = req.body?.phase;
  if (phase !== 'reserve' && phase !== 'finish') return res.status(400).json({ error: 'Неизвестный шаг привязки.' });
  try {
    const result = await adoptClubPost(req.db, req.params.eveningId, { phase, link: req.body?.message_url, actor: req.body?.actor, firstGameTime: req.body?.first_game_time });
    return result.ok ? res.json(result) : res.status(result.status).json({ error: result.error });
  } catch (error) {
    if (error instanceof Error && (error as Error & { statusCode?: number }).statusCode === 409) {
      return res.status(409).json({ error: error.message });
    }
    console.error('[TELEGRAM] Club post adoption failed:', error);
    return res.status(500).json({ error: 'Не удалось сохранить привязку. Повторите с той же ссылкой.' });
  }
});

router.put('/evenings/:eveningId/telegram-publications/:destinationId', async (req, res) => {
  try {
    const db = req.db;
    const destinationId = String(req.params.destinationId || '');
    if (!isTelegramDestinationId(destinationId)) return res.status(404).json({ error: 'Неизвестное Telegram-направление' });

    const evening = await db.get('SELECT id FROM game_evenings WHERE id = ?', [req.params.eveningId]);
    const destination = await db.get('SELECT id FROM telegram_destinations WHERE id = ?', [destinationId]);
    if (!evening || !destination) return res.status(404).json({ error: 'Вечер или Telegram-направление не найдены' });

    const chatId = String(req.body?.chat_id ?? '').trim();
    const messageId = Number(req.body?.message_id || 0);
    const topicRaw = req.body?.topic_id;
    const topicId = topicRaw === null || topicRaw === '' || topicRaw === undefined ? null : Number(topicRaw);
    if (!chatId || !Number.isInteger(messageId) || messageId <= 0) {
      return res.status(400).json({ error: 'Некорректные данные Telegram-публикации' });
    }
    if (topicId !== null && (!Number.isInteger(topicId) || topicId <= 0)) {
      return res.status(400).json({ error: 'Неверный номер темы' });
    }

    const now = new Date().toISOString();
    const existing = await db.get(
      'SELECT sent_at FROM evening_telegram_publications WHERE evening_id = ? AND destination_id = ?',
      [req.params.eveningId, destinationId],
    );
    await db.run(
      `INSERT OR REPLACE INTO evening_telegram_publications
         (evening_id, destination_id, chat_id, topic_id, message_id, sent_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [req.params.eveningId, destinationId, chatId, topicId, messageId, existing?.sent_at || now, now],
    );

    res.json({ success: true, updated_at: now });
  } catch (error: any) {
    res.status(500).json({ error: error?.message || 'Не удалось сохранить Telegram-публикацию' });
  }
});

router.get('/tournaments/:tournamentId/telegram-plan', async (req, res) => {
  try {
    const db = req.db;
    const tournament = await db.get(
      `SELECT id, title, date, venue, stage, status, chief_judge_name, notes, game_count, updated_at
         FROM tournaments WHERE id = ?`,
      [req.params.tournamentId],
    );
    if (!tournament) return res.status(404).json({ error: 'Турнир не найден' });
    const participants = await db.all(
      `SELECT tp.player_id, tp.display_name, tp.participant_number, p.nickname
         FROM tournament_participants tp
         LEFT JOIN players p ON p.id = tp.player_id
        WHERE tp.tournament_id = ?
        ORDER BY tp.participant_number ASC`,
      [req.params.tournamentId],
    );
    const destinations = await listDestinations(db);
    const publications = await db.all(
      `SELECT tournament_id, destination_id, chat_id, message_id, cancel_notice_message_id, sent_at, updated_at
         FROM tournament_telegram_publications
        WHERE tournament_id = ?`,
      [req.params.tournamentId],
    );
    res.json({
      tournament,
      participants,
      destinations,
      // A completed or cancelled tournament is no longer announced; a cancelled one gets a separate notice instead.
      desired_destination_ids: ['completed', 'cancelled'].includes(String(tournament.status || '')) ? [] : ['rating'],
      publications,
    });
  } catch (error: any) {
    res.status(500).json({ error: error?.message || 'Не удалось собрать план Telegram-публикации турнира' });
  }
});

router.put('/tournaments/:tournamentId/telegram-publications/:destinationId', async (req, res) => {
  try {
    const db = req.db;
    const destinationId = String(req.params.destinationId || '');
    if (!isTelegramDestinationId(destinationId)) return res.status(404).json({ error: 'Неизвестное Telegram-направление' });
    const tournament = await db.get('SELECT id FROM tournaments WHERE id = ?', [req.params.tournamentId]);
    const destination = await db.get('SELECT id FROM telegram_destinations WHERE id = ?', [destinationId]);
    if (!tournament || !destination) return res.status(404).json({ error: 'Турнир или Telegram-направление не найдены' });

    const now = new Date().toISOString();
    if (req.body?.cancel_notice_message_id !== undefined) {
      const noticeId = Number(req.body.cancel_notice_message_id || 0);
      if (!Number.isInteger(noticeId) || noticeId <= 0) return res.status(400).json({ error: 'Некорректный номер сообщения об отмене' });
      const updated = await db.run(
        'UPDATE tournament_telegram_publications SET cancel_notice_message_id = ?, updated_at = ? WHERE tournament_id = ? AND destination_id = ?',
        [noticeId, now, req.params.tournamentId, destinationId],
      );
      if (!updated.changes) return res.status(404).json({ error: 'Публикация турнира не найдена' });
      return res.json({ success: true, updated_at: now });
    }
    const chatId = String(req.body?.chat_id ?? '').trim();
    const messageId = Number(req.body?.message_id || 0);
    if (!chatId || !Number.isInteger(messageId) || messageId <= 0) {
      return res.status(400).json({ error: 'Некорректные данные Telegram-публикации турнира' });
    }
    // An upsert, not a replace: the id of an already sent cancellation notice must survive.
    await db.run(
      `INSERT INTO tournament_telegram_publications
         (tournament_id, destination_id, chat_id, message_id, sent_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(tournament_id, destination_id) DO UPDATE SET
         chat_id = excluded.chat_id, message_id = excluded.message_id, updated_at = excluded.updated_at`,
      [req.params.tournamentId, destinationId, chatId, messageId, now, now],
    );
    res.json({ success: true, updated_at: now });
  } catch (error: any) {
    res.status(500).json({ error: error?.message || 'Не удалось сохранить Telegram-публикацию турнира' });
  }
});

router.get('/telegram/public-router', async (req, res) => {
  try {
    const db = req.db;
    // The Telegram bot already refreshes this endpoint every 30 minutes. Reuse that
    // existing heartbeat as the scheduler for Friday calendar + Monday announcements.
    // The reconciler is due-aware and idempotent, so delayed wake-ups catch up safely.
    try {
      await reconcileWeeklyEveningAutomation(db);
    } catch (error) {
      console.warn('[WEEKLY EVENING AUTOMATION] Bot refresh reconcile failed:', error);
    }

    const destinations = await listDestinations(db);
    const publicDestination = destinations.find((item: any) => item.id === 'public') || null;
    const noviceDestination = destinations.find((item: any) => item.id === 'novice') || null;
    const clubDestination = destinations.find((item: any) => item.id === 'club') || null;

    // An evening that is over but not closed yet stays open (owner rule 10), but a newcomer is sent to the next one.
    const novice = await db.get(
      `SELECT id, title, starts_at, venue, default_price, format
         FROM game_evenings
        WHERE ${openEveningSql()}
          AND format = 'NOVICE'
        ORDER BY datetime(starts_at) < datetime('now', '-6 hours'), datetime(starts_at) ASC LIMIT 1`,
    );
    const club = await db.get(
      `SELECT id, title, starts_at, venue, default_price, format
         FROM game_evenings
        WHERE ${openEveningSql()}
          AND format IN ('CASUAL', 'STANDARD')
        ORDER BY datetime(starts_at) < datetime('now', '-6 hours'), datetime(starts_at) ASC LIMIT 1`,
    );

    res.json({
      public_destination: publicDestination,
      novice_destination: noviceDestination,
      club_destination: clubDestination,
      novice_evening: novice || null,
      club_evening: club || null,
    });
  } catch (error: any) {
    res.status(500).json({ error: error?.message || 'Не удалось собрать публичный маршрутизатор' });
  }
});

router.patch('/telegram/public-router-state', async (req, res) => {
  try {
    const db = req.db;
    const raw = req.body?.router_message_id;
    const messageId = raw === null || raw === '' || raw === undefined ? null : Number(raw);
    if (messageId !== null && (!Number.isInteger(messageId) || messageId <= 0)) {
      return res.status(400).json({ error: 'router_message_id должен быть положительным числом или null' });
    }
    const now = new Date().toISOString();
    await db.run(
      'UPDATE telegram_destinations SET router_message_id = ?, updated_at = ? WHERE id = ?',
      [messageId, now, 'public'],
    );
    res.json({ success: true, router_message_id: messageId, updated_at: now });
  } catch (error: any) {
    res.status(500).json({ error: error?.message || 'Не удалось сохранить состояние публичного маршрутизатора' });
  }
});

export default router;
