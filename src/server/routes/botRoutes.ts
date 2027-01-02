import { LeadError, createWelcomeLead, detectLeadContactKind } from '../services/newcomerFunnelService.ts';
import { leadReadyMessage } from '../services/agendaMessageService.ts';
import { isOrganizerTelegramUser } from '../services/leadNotificationService.ts';
import { getPublicAppBaseUrl as getBaseUrlForLeads, welcomeSiteLink } from '../runtimeConfig.ts';
import { isOpenEvening, openEveningSql } from '../../lib/eveningStatus.ts';
import { ensureGuestPlayerPlaceholderSchema } from '../../db/ensureGuestPlayerPlaceholderSchema.ts';
import { listBotFaq } from '../services/botFaqService.ts';
import { appUrl } from '../services/gameResultCardService.ts';
import { createTelegramLinkRequest } from '../services/telegramLinkRequestService.ts';
import { decideEveningMvp } from '../services/eveningMvpService.ts';
import { castEveningVote } from '../services/eveningVotingService.ts';
import { randomUUID } from 'node:crypto';
import { GiftCollectionError, giftPledgeConfirmation, setPlayerGiftChoice } from '../services/giftCollectionService.ts';
import { Router } from 'express';
import { answerDateChoice } from '../services/eveningDateChoiceService.ts';
import { botServiceAuth } from '../botServiceAuth.ts';
import { loadPlayerAchievementProfile } from '../services/playerAchievementsService.ts';
import { normalizeEveningFormat } from '../../lib/eveningFormat.ts';
import { assertPlayerSelfRegistration, isParticipantResponseLockedAfterAttendance } from '../services/eveningParticipantState.ts';
import { RSVP_FOLLOWUP_OPTIONS, ensureEveningRsvpFollowupSchema, rsvpFollowupAt, type RsvpFollowupOption } from '../services/eveningRsvpNudgeService.ts';
import { loadEveningSlotPlan } from '../services/eveningSlotPlanningService.ts';
import { replacePlayerSlotSelection } from '../services/eveningSlotWritesService.ts';
import { redeemPlayerClaimLink } from '../services/playerClaimLinkService.ts';
import { recordInviteLinkReferral } from '../services/premiumPlayerConnectionsService.ts';
import { isNicknameClaimable, isNicknameVkOnlyProfile, requestTelegramProfileLinkByNickname } from '../services/playerOnboardingService.ts';
import {
  findPlayersByNickname,
  getPlayerByTelegramId,
  playerIdByTelegramId,
  PlayerRegistrationError,
  registerNewPlayer,
} from '../services/playerRegistrationService.ts';

const router = Router();
router.use(botServiceAuth);

const EVENING_RESPONSE_STATUSES = new Set(['going', 'late', 'thinking', 'declined']);

// A Telegram callback can change only its linked player's preliminary date choice.
router.post('/evening-date-choices/:id/answer', async(req,res)=>{
  try { return res.json(await answerDateChoice(req.db,String(req.params.id),req.body?.telegram_user_id,req.body?.answer,req.body?.chat_id,req.body?.message_id)); }
  catch(e:any){return res.status(Number(e.statusCode||500)).json({error:e.message||'Не удалось сохранить ответ',code:e.code});}
});

router.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'mafia-webapp', api_version: '1' });
});

// The bot's «Частые вопросы» as the organizer wrote them in the CRM (switched-on ones, in order).
router.get('/faq', async (req, res) => {
  try {
    const entries = await listBotFaq(req.db, true);
    res.json({ entries: entries.map(({ id, button, title, answer }) => ({ id, button, title, answer })) });
  } catch (error) {
    console.error('[BOT FAQ]', error);
    res.status(500).json({ error: 'Не удалось загрузить вопросы' });
  }
});

router.get('/players/by-telegram/:telegramUserId/profile', async (req, res) => {
  try {
    const db = req.db;
    const player = await getPlayerByTelegramId(db, String(req.params.telegramUserId));
    if (!player) return res.status(404).json({ error: 'Игрок не найден' });
    return res.json({ success: true, player });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось загрузить профиль игрока' });
  }
});

/** «Новый лид» from the organizer's bot: «Иван @ivan_tg» becomes a lead at once and the bot answers with the ready message. */
router.post('/leads', async (req, res) => {
  try {
    const telegramUserId = String(req.body?.telegram_user_id || '').trim();
    if (!telegramUserId || !(await isOrganizerTelegramUser(req.db, telegramUserId))) return res.status(403).json({ error: 'Только для организатора', code: 'forbidden' });
    const contactRaw = String(req.body?.contact || '').trim();
    const kind = detectLeadContactKind(contactRaw);
    if (!kind) return res.status(400).json({ error: 'Не понял контакт: пришлите ник в Telegram (@ник), ссылку на ВК или телефон', code: 'bad_contact' });
    const source = ['vk', 'telegram', 'friend', 'other'].includes(String(req.body?.source)) ? String(req.body.source) : 'other';
    const lead = await createWelcomeLead(req.db, { name: req.body?.name, contactKind: kind, contactValue: contactRaw, source, addedBy: 'bot' });
    const player = await req.db.get<{ nickname: string }>('SELECT nickname FROM players WHERE id = ?', [lead.playerId]);
    const row = await req.db.get<{ contact_value: string; contact_kind: string }>('SELECT contact_value, contact_kind FROM newcomer_leads WHERE player_id = ?', [lead.playerId]);
    const base = getBaseUrlForLeads().replace(/\/+$/, '');
    return res.status(lead.created ? 201 : 200).json({
      success: true, created: lead.created, nickname: player?.nickname, contact: row?.contact_value, contact_kind: row?.contact_kind,
      message: await leadReadyMessage(req.db, String(player?.nickname || '')), welcome_url: welcomeSiteLink(source === 'other' ? 'friend' : source) ?? `${base}/welcome?src=${source === 'other' ? 'friend' : source}`,
    });
  } catch (error: any) {
    if (error instanceof LeadError) return res.status(error.statusCode).json({ error: error.message, code: 'invalid' });
    return res.status(500).json({ error: 'Не удалось добавить лида' });
  }
});

router.post('/players/register', async (req, res) => {
  try {
    const db = req.db;
    const result = await registerNewPlayer(db, {
      telegramUserId: String(req.body?.telegram_user_id ?? '').trim(),
      telegramUsername: String(req.body?.telegram_username ?? '').trim(),
      fullName: String(req.body?.full_name ?? '').trim(),
      nickname: String(req.body?.nickname ?? '').trim(),
      source: 'telegram_bot_registration',
    });
    if (result.created && req.body?.invited_by) {
      await recordInviteLinkReferral(db, String(result.player.id), req.body.invited_by)
        .catch((error) => console.error('[INVITE LINK] referral failed:', error));
    }
    return res.status(result.created ? 201 : 200).json({
      success: true,
      created: result.created,
      player: result.player,
    });
  } catch (error: any) {
    if (error instanceof PlayerRegistrationError) {
      // A taken nickname of a profile with its own account is simply taken: the bot asks for another one.
      const claimable = error.code === 'nickname_taken'
        ? await isNicknameClaimable(req.db, req.body?.nickname).catch(() => false)
        : undefined;
      const vkOnly = error.code === 'nickname_taken' && claimable === false
        ? await isNicknameVkOnlyProfile(req.db, req.body?.nickname).catch(() => false)
        : false;
      return res.status(error.status).json({ error: error.message, code: error.code, ...(claimable === undefined ? {} : { claimable }), ...(vkOnly ? { vk_only: true } : {}) });
    }
    return res.status(500).json({ error: error?.message || 'Не удалось зарегистрировать игрока' });
  }
});

// «Ссылка для привязки» opened in Telegram: /start claim_<code> links this Telegram to the organizer's profile.
router.post('/players/claim', async (req, res) => {
  try {
    const result = await redeemPlayerClaimLink(req.db, {
      code: req.body?.code, platform: 'telegram', externalUserId: String(req.body?.telegram_user_id ?? '').trim(),
    });
    return res.json({ success: true, player: { id: result.playerId, nickname: result.nickname } });
  } catch (error: any) {
    return res.status(Number(error?.statusCode || 500)).json({ success: false, error: error?.message || 'Не удалось привязать профиль', code: error?.code || 'claim_failed' });
  }
});

// «Это мой профиль» after a taken nickname: an organizer request, like «Я уже играл в клубе» in the app.
router.post('/players/link-request', async (req, res) => {
  try {
    const result = await requestTelegramProfileLinkByNickname(req.db, {
      telegramUserId: req.body?.telegram_user_id, nickname: req.body?.nickname,
    });
    return res.json({ success: true, ...result });
  } catch (error: any) {
    return res.status(Number(error?.statusCode || 500)).json({ success: false, error: error?.message || 'Не удалось отправить запрос', code: error?.code || 'link_request_failed' });
  }
});

router.post('/players/link-telegram', async (req, res) => {
  try {
    const db = req.db;
    const telegramUserId = String(req.body?.telegram_user_id ?? '').trim();
    const telegramUsernameRaw = String(req.body?.telegram_username ?? '').trim().replace(/^@/, '');
    const nickname = String(req.body?.nickname ?? '').trim();

    if (!telegramUserId || !/^\d+$/.test(telegramUserId)) {
      return res.status(400).json({ error: 'Некорректный telegram_user_id' });
    }
    if (!nickname) return res.status(400).json({ error: 'Игровой ник обязателен' });

    const alreadyLinked = await getPlayerByTelegramId(db, telegramUserId);
    if (alreadyLinked) {
      return res.json({
        success: true,
        already_linked: true,
        player: { id: alreadyLinked.id, nickname: alreadyLinked.nickname },
      });
    }

    const matches = await findPlayersByNickname(db, nickname);
    if (matches.length === 0) {
      return res.status(404).json({ error: 'Профиль с таким игровым ником не найден', code: 'profile_not_found' });
    }
    if (matches.length !== 1) {
      return res.status(409).json({ error: 'Найдено несколько профилей с таким ником', code: 'ambiguous_profile' });
    }

    const player = matches[0];
    const existingTelegramId = String(player.telegram_user_id ?? '').trim();
    if (existingTelegramId && existingTelegramId !== telegramUserId) {
      return res.status(409).json({ error: 'Этот профиль уже привязан к другому Telegram', code: 'already_claimed' });
    }

    const now = new Date().toISOString();
    await db.run(
      `UPDATE players
          SET telegram_user_id = ?,
              telegram_username = CASE WHEN ? <> '' THEN ? ELSE telegram_username END,
              updated_at = ?
        WHERE id = ?`,
      [telegramUserId, telegramUsernameRaw, telegramUsernameRaw, now, player.id],
    );

    return res.json({
      success: true,
      already_linked: false,
      player: { id: player.id, nickname: player.nickname },
    });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось привязать Telegram к профилю' });
  }
});

router.get('/evenings/open', async (req, res) => {
  try {
    const db = req.db;
    await ensureGuestPlayerPlaceholderSchema(db);
    const evenings = await db.all(
      `SELECT
         e.id, e.title, e.starts_at, e.ends_at, e.timezone, e.venue,
         e.format, e.status, e.capacity, e.default_price, e.notes,
         ((SELECT COUNT(*) FROM evening_participants ep
           WHERE ep.evening_id = e.id AND ep.response_status IN ('going', 'late'))
          + (SELECT COUNT(*) FROM guest_player_placeholders gp
           WHERE gp.evening_id = e.id AND gp.replaced_at IS NULL AND gp.response_status IN ('going', 'late'))) AS attending_count,
         (SELECT COUNT(*) FROM evening_participants ep
           WHERE ep.evening_id = e.id AND ep.response_status = 'thinking') AS thinking_count,
         (SELECT COUNT(*) FROM evening_participants ep
           WHERE ep.evening_id = e.id AND ep.response_status = 'declined') AS declined_count
       FROM game_evenings e
       WHERE ${openEveningSql('e')}
       ORDER BY e.starts_at ASC`,
    );
    res.json(evenings);
  } catch (error: any) {
    res.status(500).json({ error: error?.message || 'Не удалось загрузить открытые вечера' });
  }
});

async function telegramSlotPlayer(db: any, telegramUserId: string) {
  const player = await db.get(
    'SELECT id, game_level, club_stage FROM players WHERE telegram_user_id = ?', [telegramUserId],
  );
  if (!player) throw Object.assign(new Error('Игрок не найден. Открой /start.'), { statusCode: 404, code: 'player_not_found' });
  return player;
}

router.get('/evenings/:eveningId/slots', async (req, res) => {
  try {
    const db = req.db;
    const evening = await db.get(
      "SELECT id, status, settled_at, format FROM game_evenings WHERE id = ?",
      [req.params.eveningId],
    );
    if (!evening || !isOpenEvening(evening)) {
      return res.status(404).json({ error: 'Вечер недоступен', code: 'closed' });
    }
    const telegramUserId = String(req.query.telegram_user_id ?? '').trim();
    const player = telegramUserId ? await telegramSlotPlayer(db, telegramUserId) : null;
    if (player) assertPlayerSelfRegistration(player, evening.format);
    const plan = await loadEveningSlotPlan(db, String(evening.id), player?.id);
    return res.json({ success: true, slots: plan.slots.filter((slot) => slot.status === 'open').map((slot) => ({
      id: String(slot.id), slot_number: slot.slot_number, starts_at: slot.starts_at,
      ...(player ? { selected: slot.selected } : {}),
    })) });
  } catch (error: any) {
    return res.status(Number(error?.statusCode || error?.status || 500)).json({ error: error?.message || 'Не удалось загрузить игры', code: error?.code });
  }
});

router.put('/evenings/:eveningId/slots', async (req, res) => {
  try {
    const telegramUserId = String(req.body?.telegram_user_id ?? '').trim();
    if (!telegramUserId || !Array.isArray(req.body?.slot_ids)
      || req.body.slot_ids.some((id: unknown) => typeof id !== 'string' || !id.trim())) {
      return res.status(400).json({ error: 'Укажите игрока и список игр' });
    }
    const db = req.db;
    const player = await telegramSlotPlayer(db, telegramUserId);
    const evening = await db.get('SELECT id, status, settled_at, format FROM game_evenings WHERE id = ?', [req.params.eveningId]);
    if (!evening || !isOpenEvening(evening)) {
      return res.status(409).json({ error: 'Запись на этот вечер закрыта', code: 'closed' });
    }
    assertPlayerSelfRegistration(player, evening.format);
    await replacePlayerSlotSelection(db, String(evening.id), String(player.id), req.body.slot_ids, { source: 'telegram_slots' });
    return res.json({ success: true });
  } catch (error: any) {
    return res.status(Number(error?.statusCode || error?.status || 500)).json({ error: error?.message || 'Не удалось сохранить выбор игр', code: error?.code });
  }
});

router.get('/evenings/:eveningId/participants', async (req, res) => {
  try {
    const db = req.db;
    const evening = await db.get(
      `SELECT id, title, starts_at, venue, format, status, settled_at
       FROM game_evenings WHERE id = ?`,
      [req.params.eveningId],
    );
    if (!evening) return res.status(404).json({ error: 'Вечер не найден' });

    const participants = await db.all(
      `SELECT
         ep.id, ep.player_id, p.nickname, p.telegram_user_id,
         ep.response_status, ep.registration_status,
         ep.attendance_status, ep.arrival_status,
         ep.payment_status, ep.amount_due, ep.amount_paid,
         ep.registered_at, ep.confirmed_at, ep.updated_at
       FROM evening_participants ep
       JOIN players p ON p.id = ep.player_id
       WHERE ep.evening_id = ?
       ORDER BY ep.created_at ASC`,
      [req.params.eveningId],
    );
    // Guests without a profile (leads) are in the lineup too, (the people they bring are rows of their own, «Иван +1»).
    await ensureGuestPlayerPlaceholderSchema(db);
    const guests = await db.all<any>(
      `SELECT id, display_name AS nickname, response_status, registration_status, attendance_status, arrival_status,
              payment_status, amount_due, amount_paid, registered_at, confirmed_at, updated_at
         FROM guest_player_placeholders
        WHERE evening_id = ? AND replaced_at IS NULL
        ORDER BY created_at ASC`,
      [req.params.eveningId],
    );
    const lineup = [...participants, ...guests.map((guest: any) => ({ ...guest, player_id: null, telegram_user_id: null, is_guest: true }))];

    res.json({ evening, participants: lineup });
  } catch (error: any) {
    res.status(500).json({ error: error?.message || 'Не удалось загрузить состав вечера' });
  }
});

// «Пока думаю» players choose when the bot should ask again (see eveningRsvpNudgeService).
router.post('/evenings/:eveningId/followup', async (req, res) => {
  try {
    const db = req.db;
    const telegramUserId = String(req.body?.telegram_user_id ?? '').trim();
    const option = String(req.body?.when ?? '').trim() as RsvpFollowupOption;
    if (!telegramUserId || !RSVP_FOLLOWUP_OPTIONS.includes(option)) return res.status(400).json({ error: 'Некорректный запрос' });
    const player = await playerIdByTelegramId(db, telegramUserId);
    if (!player) return res.status(404).json({ error: 'Игрок не найден' });
    const evening = await db.get('SELECT id, status, settled_at, starts_at FROM game_evenings WHERE id = ?', [req.params.eveningId]);
    if (!evening) return res.status(404).json({ error: 'Вечер не найден' });
    if (!isOpenEvening(evening)) {
      return res.status(409).json({ error: 'Вечер уже закрыт', code: 'closed' });
    }
    await ensureEveningRsvpFollowupSchema(db);
    const followupAt = rsvpFollowupAt(String(evening.starts_at), option);
    if (!followupAt) return res.status(409).json({ error: 'Вечер уже начинается', code: 'too_late' });
    const updated = await db.run(
      `UPDATE evening_participants SET rsvp_followup_at = ?, updated_at = ?
        WHERE evening_id = ? AND player_id = ? AND response_status = 'thinking'`,
      [followupAt, new Date().toISOString(), evening.id, player.id],
    );
    if (!updated.changes) return res.status(409).json({ error: 'Ответ уже изменён', code: 'not_thinking' });
    return res.json({ success: true, followup_at: followupAt });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось сохранить' });
  }
});

// «MVP вечера» from the buttons under the bot's voting message (same rules as the app: eveningVotingService).
// `nominee` is the beginning of a player id: Telegram callback data is limited to 64 bytes.
router.post('/evenings/:eveningId/vote', async (req, res) => {
  try {
    const db = req.db;
    const telegramUserId = String(req.body?.telegram_user_id ?? '').trim();
    const nominee = String(req.body?.nominee ?? '').trim();
    if (!telegramUserId || !nominee) return res.status(400).json({ error: 'Некорректный запрос' });
    const player = await playerIdByTelegramId(db, telegramUserId);
    if (!player) return res.status(404).json({ error: 'Игрок не найден', code: 'not_found' });
    const result = await castEveningVote(db, String(req.params.eveningId), String(player.id), nominee, { allowPrefix: true,round:Number(req.body?.round||0) });
    if (!result.ok) {
      const status = result.code === 'not_attended' ? 403 : result.code === 'bad_nominee' || result.code === 'ambiguous_nominee' ? 400 : 409;
      return res.status(status).json({ error: 'Голос не принят', code: result.code });
    }
    return res.json({ success: true, nominee: result.nominee.nickname, deadline: result.deadlineMs ? new Date(result.deadlineMs).toISOString() : null });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось сохранить голос' });
  }
});

// The club owner's answer to «кого объявить MVP» when the vote and the tie-breaks left a tie (eveningMvpService).
router.post('/evenings/:eveningId/mvp-decision', async (req, res) => {
  try {
    const db = req.db;
    const telegramUserId = String(req.body?.telegram_user_id ?? '').trim();
    const nominee = String(req.body?.nominee ?? '').trim();
    if (!telegramUserId || !nominee) return res.status(400).json({ error: 'Некорректный запрос' });
    const player = await playerIdByTelegramId(db, telegramUserId);
    if (!player) return res.status(404).json({ error: 'Игрок не найден', code: 'not_found' });
    const result = await decideEveningMvp(db, String(req.params.eveningId), String(player.id), nominee);
    if (!result.ok) {
      const status = result.code === 'forbidden' ? 403 : result.code === 'bad_nominee' ? 400 : result.code === 'not_found' ? 404 : 409;
      return res.status(status).json({ error: 'Решение не принято', code: result.code });
    }
    return res.json({ success: true, nominee: result.winner.nickname });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось сохранить решение' });
  }
});

// Birthday gift collection: a button in the invitation message (amount or «Не участвую»).
router.post('/gift-collections/:id/choice', async (req, res) => {
  try {
    const telegramUserId = String(req.body?.telegram_user_id ?? '').trim();
    if (!telegramUserId) return res.status(400).json({ error: 'Некорректный запрос' });
    const player = await playerIdByTelegramId(req.db, telegramUserId);
    if (!player) return res.status(404).json({ error: 'Игрок не найден', code: 'not_found' });
    const result = await setPlayerGiftChoice(req.db, String(req.params.id), String(player.id), { amount: req.body?.amount, decline: req.body?.decline === true });
    return res.json({ success: true, status: result.status, amount: result.amount, text: result.status === 'declined' ? 'Хорошо, не участвуешь в этом сборе.' : giftPledgeConfirmation(result.amount, result.payee) });
  } catch (error: any) {
    if (error instanceof GiftCollectionError) return res.status(error.status).json({ error: error.message, code: error.code });
    return res.status(500).json({ error: error?.message || 'Не удалось сохранить выбор' });
  }
});

// «Подтвердить через ВК»: a one-time link for the Telegram account that is typing the nickname of a VK-only profile.
router.post('/telegram-link-request', async (req, res) => {
  try {
    const link = await createTelegramLinkRequest(req.db, { telegramUserId: req.body?.telegram_user_id, baseUrl: appUrl('') || `${req.protocol}://${req.get('host') || ''}` });
    return res.json({ success: true, url: link.url, expires_at: link.expires_at });
  } catch (error: any) {
    return res.status(Number(error?.statusCode || 500)).json({ error: error?.message || 'Не удалось создать ссылку', code: error?.code });
  }
});

router.post('/evenings/:eveningId/respond', async (req, res) => {
  try {
    const db = req.db;
    const telegramUserId = String(req.body?.telegram_user_id ?? '').trim();
    const responseStatus = String(req.body?.response_status ?? '').trim();

    if (!telegramUserId) return res.status(400).json({ error: 'telegram_user_id обязателен' });
    if (!EVENING_RESPONSE_STATUSES.has(responseStatus)) {
      return res.status(400).json({ error: 'Недопустимый response_status' });
    }

    const player = await db.get(
      'SELECT id, nickname, telegram_user_id, game_level, club_stage FROM players WHERE telegram_user_id = ?',
      [telegramUserId],
    );
    if (!player) return res.status(404).json({ error: 'Игрок не найден', code: 'player_not_found' });

    const evening = await db.get(
      'SELECT id, status, settled_at, default_price, format FROM game_evenings WHERE id = ?',
      [req.params.eveningId],
    );
    if (!evening) return res.status(404).json({ error: 'Вечер не найден', code: 'closed' });
    if (!isOpenEvening(evening)) {
      return res.status(409).json({ error: 'Ответы на этот вечер уже недоступны', code: 'closed' });
    }

    if (responseStatus === 'going' || responseStatus === 'late') assertPlayerSelfRegistration(player, evening.format);

    const existingParticipant = await db.get(
      'SELECT id, attendance_status, response_status FROM evening_participants WHERE evening_id = ? AND player_id = ?',
      [evening.id, player.id],
    );
    if (isParticipantResponseLockedAfterAttendance(existingParticipant, evening.format)) {
      return res.status(409).json({
        error: 'Явка уже отмечена. Изменить ответ после этого может только организатор.',
        code: 'attendance_locked',
      });
    }

    const startingSlotId = String(req.body?.starting_slot_id ?? '').trim();
    if (responseStatus === 'late' && !startingSlotId) {
      return res.status(400).json({ error: 'Укажите игру, с которой придёте', code: 'starting_slot_required' });
    }
    if (startingSlotId && responseStatus !== 'late') {
      return res.status(400).json({ error: 'Стартовая игра доступна только для ответа «Приду позже»' });
    }
    let lateSlotIds: string[] = [];
    if (responseStatus === 'late') {
      const plan = await loadEveningSlotPlan(db, String(evening.id), String(player.id));
      const availableSlots = plan.slots.filter((slot) => slot.status === 'open');
      const index = availableSlots.findIndex((slot) => String(slot.id) === startingSlotId);
      if (index < 0) return res.status(400).json({ error: 'Эта игра больше недоступна', code: 'invalid_starting_slot' });
      lateSlotIds = availableSlots.slice(index).map((slot) => String(slot.id));
    }

    const now = new Date().toISOString();
    const defaultPrice = normalizeEveningFormat(evening.format) === 'CASUAL' ? 0 : Math.max(0, Number(evening.default_price || 0));
    const participantId = randomUUID();

    await db.run(
      `INSERT OR IGNORE INTO evening_participants (
        id, evening_id, player_id, response_status, registration_status,
        attendance_status, arrival_status, payment_status, amount_due, amount_paid,
        registered_at, created_at, updated_at
      ) VALUES (?, ?, ?, 'unanswered', 'unanswered', 'pending', 'unknown', ?, ?, 0, ?, ?, ?)`,
      [
        participantId,
        evening.id,
        player.id,
        defaultPrice === 0 ? 'waived' : 'unpaid',
        defaultPrice,
        now,
        now,
        now,
      ],
    );

    const participant = existingParticipant || await db.get(
      'SELECT id, attendance_status FROM evening_participants WHERE evening_id = ? AND player_id = ?',
      [evening.id, player.id],
    );
    if (!participant) return res.status(500).json({ error: 'Не удалось создать участника вечера' });

    // Persist the explicit answer and its slots through one transaction. Even
    // after arrival a regular evening's mutable answer is not the arrival fact.
    const slotIds = responseStatus === 'going'
      ? (await loadEveningSlotPlan(db, String(evening.id), String(player.id))).slots.filter(slot => slot.status === 'open').map(slot => String(slot.id))
      : responseStatus === 'late' ? lateSlotIds : [];
    await replacePlayerSlotSelection(db, String(evening.id), String(player.id), slotIds, {
      source: 'telegram_quick_rsvp', explicitResponse: responseStatus as 'going' | 'late' | 'thinking' | 'declined',
    });

    res.json({
      success: true,
      evening_id: evening.id,
      player: { id: player.id, nickname: player.nickname, telegram_user_id: player.telegram_user_id },
      response_status: responseStatus,
      registration_status: responseStatus,
    });
  } catch (error: any) {
    res.status(Number(error?.statusCode || error?.status || 500)).json({ error: error?.message || 'Не удалось сохранить ответ на вечер', code: error?.code });
  }
});

router.get('/players/:playerId/achievements', async (req, res) => {
  try {
    const db = req.db;
    const player = await db.get('SELECT id, nickname, telegram_user_id FROM players WHERE id = ?', [req.params.playerId]);
    if (!player) return res.status(404).json({ error: 'Игрок не найден' });
    const achievements = await loadPlayerAchievementProfile(db, String(player.id));
    res.json({ player, achievements });
  } catch (error: any) {
    res.status(500).json({ error: error?.message || 'Не удалось загрузить ачивки' });
  }
});

router.get('/players/by-telegram/:telegramUserId/achievements', async (req, res) => {
  try {
    const db = req.db;
    const player = await db.get(
      'SELECT id, nickname, telegram_user_id FROM players WHERE telegram_user_id = ?',
      [String(req.params.telegramUserId)]
    );
    if (!player) return res.status(404).json({ error: 'Игрок не найден' });
    const achievements = await loadPlayerAchievementProfile(db, String(player.id));
    res.json({ player, achievements });
  } catch (error: any) {
    res.status(500).json({ error: error?.message || 'Не удалось загрузить ачивки' });
  }
});

// The bot's «Мои записи» card: the player's answers for open evenings and the token balance.
router.get('/players/by-telegram/:telegramUserId/home', async (req, res) => {
  try {
    const db = req.db;
    const player = await db.get<any>(
      "SELECT id, nickname, tokens, COALESCE(game_level, 'unrated') AS game_level FROM players WHERE telegram_user_id = ? LIMIT 1",
      [String(req.params.telegramUserId)],
    );
    if (!player) return res.status(404).json({ error: 'Игрок не найден' });
    const evenings = await db.all<any>(
      `SELECT e.id, e.title, e.starts_at, e.format, e.venue, ep.response_status,
              (SELECT COUNT(*) FROM evening_slot_registrations r
                 JOIN evening_game_slots s ON s.id = r.slot_id
                WHERE r.participant_id = ep.id AND s.evening_id = e.id) AS games,
              (SELECT MIN(s.slot_number) FROM evening_slot_registrations r
                 JOIN evening_game_slots s ON s.id = r.slot_id
                WHERE r.participant_id = ep.id AND s.evening_id = e.id) AS first_game
         FROM evening_participants ep
         JOIN game_evenings e ON e.id = ep.evening_id
        WHERE ep.player_id = ?
          AND ${openEveningSql('e')}
          AND ep.response_status IN ('going', 'late', 'thinking')
        ORDER BY e.starts_at ASC
        LIMIT 10`,
      [player.id],
    );
    return res.json({
      success: true,
      player: {
        id: String(player.id),
        nickname: String(player.nickname || ''),
        tokens: Number(player.tokens || 0),
        game_level: String(player.game_level || 'unrated'),
      },
      evenings: evenings.map((row) => ({ ...row, games: Number(row.games || 0), first_game: row.first_game == null ? null : Number(row.first_game) })),
    });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось загрузить записи игрока' });
  }
});

router.get('/players/by-telegram/:telegramUserId/tokens', async (req, res) => {
  try {
    const db = req.db;
    const player = await db.get(
      'SELECT id, nickname, telegram_user_id, tokens FROM players WHERE telegram_user_id = ?',
      [String(req.params.telegramUserId)],
    );
    if (!player) return res.status(404).json({ error: 'Игрок не найден' });
    res.json({
      player: { id: player.id, nickname: player.nickname, telegram_user_id: player.telegram_user_id },
      balance: player.tokens,
    });
  } catch (error: any) {
    res.status(500).json({ error: error?.message || 'Не удалось загрузить баланс жетонов' });
  }
});

export default router;
