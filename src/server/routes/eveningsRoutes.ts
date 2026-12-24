import { ensurePrimaryEveningTable } from '../services/primaryEveningTableService.ts';
import { loadEveningPrices, loadPriceSettings } from '../services/eveningPriceSettingsService.ts';
import { openEveningSql } from '../../lib/eveningStatus.ts';
import { loadEveningPeople } from '../services/eveningPeopleService.ts';
import { Router, type Response } from 'express';
import { notifyEveningCancelled, recordEveningCancellation, restoreCancelledEvening } from '../services/eveningShortfallService.ts';
import crypto from 'crypto';
import { getDb, type DatabaseWrapper } from '../../db/index.ts';
import { ensureEveningSlotsSchema } from '../../db/ensureEveningSlotsSchema.ts';
import { normalizeEveningFormat } from '../../lib/eveningFormat.ts';
import { canUseEventHostRoute, requireOrganizerAuth, type AuthenticatedRequest } from '../auth.ts';
import { ensureClubOperationsSchema } from '../../db/ensureClubOperationsSchema.ts';
import {
  addSingleParticipantSchema,
  bulkAddParticipantsSchema,
  createEveningSchema,
  updateEveningSchema,
} from '../validation.ts';
import { ensureGuestPlayerPlaceholderSchema } from '../../db/ensureGuestPlayerPlaceholderSchema.ts';
import { runCrmAutomationsAfterWrite } from '../services/crmAutomationService.ts';
import { assignParticipantToTable } from '../services/tableAssignmentService.ts';
import { loadAnnouncementOverview } from '../services/eveningAnnouncementTrackingService.ts';
import {
  legacyAttendancePatchToFact, parseAttendanceFact, parseResponseStatus,
  loadParticipantResponseHistory, serializeEveningParticipant, setParticipantAttendance, setParticipantResponse,
} from '../services/eveningParticipantState.ts';
import {
  createGuestPlaceholder,
  updateGuestPlaceholder,
} from '../services/guestPlayerService.ts';
import { settleEveningFromCloseout } from '../services/eveningCloseoutService.ts';
import baseRouter from './eveningsRoutesBase.ts';
import { eveningSlotRoutes } from './eveningSlotRoutes.ts';
import { assignDefaultEveningStaff, autoAssignEveningOrganizer, eveningOrganizerAssigned, eveningPublishProblem } from '../services/eveningStaffService.ts';

const router = Router();
const expectedSql = "response_status IN ('going','late')";
const participantSelect = `SELECT ep.* FROM (
  SELECT raw.*, p.nickname, p.phone, p.telegram_username, p.lifecycle_status, p.elo
    FROM evening_participants raw
    JOIN players p ON raw.player_id = p.id
   WHERE NOT EXISTS (
     SELECT 1 FROM guest_player_placeholders gp WHERE gp.legacy_participant_id = raw.id
   )
) ep`;
const withCanonicalFormat = <T extends { format?: unknown }>(evening: T): T & { format: ReturnType<typeof normalizeEveningFormat> } => ({
  ...evening,
  format: normalizeEveningFormat(evening.format),
});
const isRegularEvening = (format: unknown) => normalizeEveningFormat(format) === 'CASUAL';

const ensureEditable = async (db: DatabaseWrapper, id: string) => {
  const evening = await db.get<any>('SELECT * FROM game_evenings WHERE id = ?', [id]);
  if (!evening) { const error: any = new Error('Игровой вечер не найден'); error.status = 404; throw error; }
  if (evening.status === 'cancelled') { const error: any = new Error('Отменённый вечер доступен только для чтения'); error.status = 409; throw error; }
  if (evening.status === 'completed' || evening.settled_at) { const error: any = new Error('Завершённый вечер доступен только для чтения'); error.status = 400; throw error; }
  return evening;
};

const insertRegularSlotSettings = async (db: DatabaseWrapper, eveningId: string, now: string) => {
  await db.run(
    `INSERT INTO evening_slot_settings
      (evening_id, planned_slots, slot_duration_minutes, price_per_game, ready_slots_required, ready_players_per_slot, created_at, updated_at)
     VALUES (?, 6, 60, ?, 4, 11, ?, ?)
     ON CONFLICT(evening_id) DO UPDATE SET price_per_game = excluded.price_per_game, updated_at = excluded.updated_at`,
    [eveningId, (await loadEveningPrices(db, eveningId)).casual_game, now, now],
  );
};

const loadEveningPricePerGame = async (db: DatabaseWrapper, eveningId: string) => {
  const row = await db.get<any>('SELECT price_per_game FROM evening_slot_settings WHERE evening_id = ? LIMIT 1', [eveningId]);
  return row ? Number(row.price_per_game) : undefined;
};

const loadEveningParticipants = loadEveningPeople;

// Canonical quick action. This shadows the pre-cutover STANDARD implementation in baseRouter.
router.post('/create-next-friday', requireOrganizerAuth, async (req, res) => {
  try {
    const db = req.db || (await getDb());
    const policy = await loadPriceSettings(db);
    await ensureEveningSlotsSchema(db);
    // Weekday, hour and date are Moscow wall-clock values (UTC+3, no DST),
    // independent of the server's time zone.
    const now = new Date(Date.now() + 3 * 60 * 60 * 1000);
    let dayOffset = (5 - now.getUTCDay() + 7) % 7;
    if (dayOffset === 0 && now.getUTCHours() >= 20) dayOffset = 7;
    const nextFriday = new Date(now.getTime() + dayOffset * 24 * 60 * 60 * 1000);
    const day = nextFriday.getUTCDate();
    const monthsRu = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
    const yearStr = nextFriday.getUTCFullYear();
    const monthStr = String(nextFriday.getUTCMonth() + 1).padStart(2, '0');
    const dayStr = String(day).padStart(2, '0');
    const startsAtIso = `${yearStr}-${monthStr}-${dayStr}T21:00:00+03:00`;
    const title = `Игровой вечер — ${day} ${monthsRu[nextFriday.getUTCMonth()]}`;
    const eveningId = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    await db.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO game_evenings (id, title, starts_at, timezone, venue, format, status, capacity, default_price, created_at, updated_at)
         VALUES (?, ?, ?, 'Europe/Moscow', 'Суп с Котом', 'CASUAL', 'draft', 20, ?, ?, ?)`,
        [eveningId, title, startsAtIso, policy.casual_game, nowIso, nowIso],
      );
      await insertRegularSlotSettings(tx, eveningId, nowIso);
      await ensurePrimaryEveningTable(tx, eveningId);
    });
    await assignDefaultEveningStaff(db, eveningId);
    const evening = await db.get<any>('SELECT * FROM game_evenings WHERE id = ?', [eveningId]);
    return res.status(201).json({ ...withCanonicalFormat(evening), price_per_game: policy.casual_game, tables: await db.all<any>('SELECT * FROM evening_tables WHERE evening_id=?', [eveningId]) });
  } catch (err: any) {
    return res.status(500).json({ error: 'Database error', message: err.message });
  }
});

// Canonical create path. Regular CASUAL/legacy STANDARD pricing is normalized before either write.
router.post('/', requireOrganizerAuth, async (req, res) => {
  try {
    const data = createEveningSchema.parse(req.body);
    const db = req.db || (await getDb());
    const policy = await loadPriceSettings(db);
    const regular = isRegularEvening(data.format);
    if (regular) await ensureEveningSlotsSchema(db);
    if ((req as AuthenticatedRequest).eventHostPlayerId) await ensureClubOperationsSchema(db);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const defaultPrice = regular ? policy.casual_game : normalizeEveningFormat(data.format) === 'NOVICE' ? policy.novice_game : normalizeEveningFormat(data.format) === 'RATING' ? policy.rating_entry : data.default_price;

    await db.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO game_evenings (id, title, starts_at, ends_at, timezone, venue, format, status, capacity, default_price, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, data.title, data.starts_at, data.ends_at || null, data.timezone, data.venue || null, data.format, data.status, data.capacity, defaultPrice, data.notes || null, now, now],
      );
      if (regular) await insertRegularSlotSettings(tx, id, now);
      await ensurePrimaryEveningTable(tx, id);
      // «Проводит вечера»: the player who creates the evening in his limited cabinet runs it.
      const hostId = (req as AuthenticatedRequest).eventHostPlayerId;
      if (hostId) {
        await tx.run(
          `INSERT INTO evening_staff_assignments (evening_id, organizer_player_id, assigned_at, updated_at)
           VALUES (?, ?, ?, ?) ON CONFLICT(evening_id) DO UPDATE SET organizer_player_id = excluded.organizer_player_id, updated_at = excluded.updated_at`,
          [id, hostId, now, now],
        );
      }
    });

    await assignDefaultEveningStaff(db, id);
    const created = await db.get<any>('SELECT * FROM game_evenings WHERE id = ?', [id]);
    return res.status(201).json({
      ...withCanonicalFormat(created),
      ...(regular ? { price_per_game: policy.casual_game } : {}),
    });
  } catch (err: any) {
    return res.status(400).json({ error: 'Validation error', details: err.errors || err.message });
  }
});

// Canonical duplicate path. A regular evening may never inherit a historical/non-regular price.
router.post('/duplicate-last', requireOrganizerAuth, async (req, res) => {
  try {
    const db = req.db || (await getDb());
    const policy = await loadPriceSettings(db);
    const lastEvening = await db.get<any>('SELECT * FROM game_evenings ORDER BY starts_at DESC LIMIT 1');
    if (!lastEvening) return res.status(404).json({ error: 'Предыдущий вечер не найден' });
    const lastTables = await db.all<any>('SELECT * FROM evening_tables WHERE evening_id = ? ORDER BY sort_order ASC', [lastEvening.id]);
    const regular = isRegularEvening(lastEvening.format);
    if (regular) await ensureEveningSlotsSchema(db);
    const newEveningId = crypto.randomUUID();
    const now = new Date().toISOString();
    const newTables: any[] = [];

    await db.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO game_evenings (id, title, starts_at, timezone, venue, format, status, capacity, default_price, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)`,
        [
          newEveningId,
          `${lastEvening.title} (копия)`,
          lastEvening.starts_at,
          lastEvening.timezone || 'Europe/Moscow',
          lastEvening.venue || 'Суп с Котом',
          lastEvening.format || 'STANDARD',
          lastEvening.capacity || 20,
          regular ? policy.casual_game : (lastEvening.default_price || 500),
          lastEvening.notes || null,
          now,
          now,
        ],
      );
      if (regular) await insertRegularSlotSettings(tx, newEveningId, now);
      for (const table of lastTables) {
        const tableId = `tbl_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
        await tx.run(
          `INSERT INTO evening_tables (id, evening_id, name, format, capacity, host_name, default_price, notes, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [tableId, newEveningId, table.name, table.format, table.capacity, table.host_name, regular ? policy.casual_game : table.default_price, table.notes, table.sort_order, now, now],
        );
        newTables.push({ ...table, id: tableId, evening_id: newEveningId, default_price: regular ? policy.casual_game : table.default_price, created_at: now, updated_at: now });
      }
      if (!lastTables.length) {
        const primary = await ensurePrimaryEveningTable(tx, newEveningId);
        newTables.push(await tx.get<any>('SELECT * FROM evening_tables WHERE id=?', [primary.id]));
      }
    });

    await assignDefaultEveningStaff(db, newEveningId);
    const evening = await db.get<any>('SELECT * FROM game_evenings WHERE id = ?', [newEveningId]);
    return res.status(201).json({
      ...withCanonicalFormat(evening),
      ...(regular ? { price_per_game: policy.casual_game } : {}),
      tables: newTables,
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'Database error', message: err.message });
  }
});

// Canonical update path. The target format determines pricing before the UPDATE is issued.
router.patch('/:id', requireOrganizerAuth, async (req, res) => {
  try {
    const data = updateEveningSchema.parse(req.body);
    const db = req.db || (await getDb());
    const eveningId = String(req.params.id);
    const evening = await db.get<any>('SELECT * FROM game_evenings WHERE id = ?', [eveningId]);
    if (!evening) return res.status(404).json({ error: 'Игровой вечер не найден' });
    if (evening.status === 'completed' || evening.settled_at) return res.status(400).json({ error: 'Завершённый вечер доступен только для чтения' });

    if (evening.status === 'cancelled' && data.status === 'published') {
      if (!await restoreCancelledEvening(db, eveningId)) return res.status(409).json({ error: 'Этот вечер нельзя восстановить' });
      return res.json(withCanonicalFormat(await db.get<any>('SELECT * FROM game_evenings WHERE id=?', [eveningId])));
    }
    if (evening.status === 'cancelled') return res.status(409).json({ error: 'Сначала восстановите вечер' });

    // Taking back a mistaken «Начать вечер» (owner, 2026-10-22): only while the evening has no game yet.
    if (evening.status === 'active' && data.status && data.status !== 'active') {
      if (!['published', 'draft'].includes(String(data.status))) return res.status(400).json({ error: 'Из «Идёт» можно вернуть только в «Запись открыта»' });
      const game = await db.get<any>('SELECT 1 AS present FROM games WHERE evening_id = ? AND archived_at IS NULL LIMIT 1', [eveningId]);
      if (game) return res.status(409).json({ error: 'По вечеру уже есть игры — вернуть статус нельзя', code: 'evening_has_games' });
    }

    // Every evening has an organizer (user-approved 2026-09-24): starting needs one. The signed-in
    // organizer is assigned automatically when their CRM login is linked to an «Организатор» profile.
    if (data.status === 'active' && evening.status !== 'active') {
      const organizerMissing = !(await eveningOrganizerAssigned(db, eveningId))
        && !(await autoAssignEveningOrganizer(db, eveningId, (req as AuthenticatedRequest).organizerPlayerId || null));
      if (organizerMissing) {
        return res.status(409).json({ error: 'Назначьте организатора вечера — без него вечер не начать.', code: 'organizer_required' });
      }
    }

    // Owner decision 2026-09-30: a draft may be incomplete, but publishing needs an organizer and a
    // «Судья вечера» who may run this kind of evening. Novice and club evenings get the owner by default.
    if (data.status === 'published' && evening.status === 'draft') {
      await assignDefaultEveningStaff(db, eveningId);
      const problem = await eveningPublishProblem(db, eveningId);
      if (problem) return res.status(409).json({ error: problem, code: 'evening_staff_required' });
    }

    const nextFormat = data.format ?? evening.format;
    const regular = isRegularEvening(nextFormat);
    if (regular) await ensureEveningSlotsSchema(db);
    const fields: string[] = [];
    const values: any[] = [];
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined || key === 'default_price') continue;
      fields.push(`${key} = ?`);
      values.push(value);
    }
    if (data.default_price !== undefined || regular) {
      fields.push('default_price = ?');
      values.push(regular ? (await loadEveningPrices(db, eveningId)).casual_game : data.default_price);
    }
    const now = new Date().toISOString();

    await db.transaction(async (tx) => {
      if (fields.length) {
        fields.push('updated_at = ?');
        values.push(now, eveningId);
        await tx.run(`UPDATE game_evenings SET ${fields.join(', ')} WHERE id = ?`, values);
      }
      if (regular) await insertRegularSlotSettings(tx, eveningId, now);
    });

    const updated = await db.get<any>('SELECT * FROM game_evenings WHERE id = ?', [eveningId]);
    // Cancelling tells everyone who was coming or still deciding (user-approved 2026-09-24).
    if (String(updated?.status || '') === 'cancelled' && String(evening.status || '') !== 'cancelled') {
      const reason = typeof req.body?.cancel_reason === 'string' ? req.body.cancel_reason : null;
      try {
        // Recorded first: if queuing fails now, the notification worker re-sends the missing notices.
        await recordEveningCancellation(db, eveningId, reason);
        await notifyEveningCancelled(db, eveningId, reason);
      } catch (error) {
        console.warn('[EVENING UPDATE] cancellation notices failed:', error instanceof Error ? error.message : String(error));
      }
    }
    if (String(updated?.status || '') === 'cancelled' && String(evening.status || '') !== 'cancelled') {
      // Old announcements stay untouched; the group and VK get a new message about the cancellation (owner, 2026-10-02).
      try {
        const { publishCancelPost } = await import('../services/eveningCancelService.ts');
        await publishCancelPost(db, eveningId, { reason: typeof req.body?.cancel_reason === 'string' ? req.body.cancel_reason : null });
      } catch (error) {
        console.warn('[EVENING UPDATE] cancellation post failed:', error instanceof Error ? error.message : String(error));
      }
    }
    const pricePerGame = regular ? (await loadEveningPrices(db, eveningId)).casual_game : await loadEveningPricePerGame(db, eveningId);
    return res.json({
      ...withCanonicalFormat(updated),
      ...(pricePerGame !== undefined ? { price_per_game: pricePerGame } : {}),
    });
  } catch (err: any) {
    return res.status(400).json({ error: 'Validation error', details: err.errors || err.message });
  }
});

router.get('/', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const db = req.db || (await getDb());
    await ensureGuestPlayerPlaceholderSchema(db);
    const guestCount = `(SELECT COUNT(*) FROM guest_player_placeholders gp WHERE gp.evening_id=e.id AND gp.replaced_at IS NULL AND gp.${expectedSql})`;
    const regularCount = `(SELECT COUNT(*) FROM evening_participants p WHERE p.evening_id=e.id AND ${expectedSql} AND NOT EXISTS (SELECT 1 FROM guest_player_placeholders gp WHERE gp.legacy_participant_id=p.id))`;
    const pricePerGame = `(SELECT price_per_game FROM evening_slot_settings s WHERE s.evening_id=e.id LIMIT 1)`;
    // «Проводит вечера» sees every evening like an organizer, without the money totals.
    const eventHost = req.userRole !== 'ORGANIZER' && await canUseEventHostRoute(req);
    if (req.userRole !== 'ORGANIZER' && !eventHost) {
      const rows = await db.all<any>(`SELECT e.*, ${pricePerGame} AS price_per_game, (${regularCount} + ${guestCount}) AS registered_count FROM game_evenings e WHERE ${openEveningSql('e')} ORDER BY e.starts_at ASC`);
      return res.json(rows.map((e) => ({ id:e.id,title:e.title,starts_at:e.starts_at,ends_at:e.ends_at,venue:e.venue,format:normalizeEveningFormat(e.format),status:e.status,capacity:e.capacity,default_price:e.default_price,price_per_game:e.price_per_game,registered_count:e.registered_count,available_spots:Math.max(0,Number(e.capacity||0)-Number(e.registered_count||0)) })));
    }
    const rows = await db.all<any>(`SELECT e.*,
      ${pricePerGame} AS price_per_game,
      (${regularCount} + ${guestCount}) AS registered_count,
      ${guestCount} AS guests_count,
      (CASE WHEN EXISTS (SELECT 1 FROM evening_staff_assignments s JOIN players j ON j.id=s.judge_player_id
        WHERE s.evening_id=e.id AND NOT EXISTS (SELECT 1 FROM evening_participants ep WHERE ep.evening_id=e.id AND ep.player_id=j.id)) THEN 1 ELSE 0 END) AS assigned_judge_extra_count,
      ((SELECT COUNT(*) FROM evening_participants p WHERE p.evening_id=e.id AND p.response_status='late' AND NOT EXISTS (SELECT 1 FROM guest_player_placeholders gp WHERE gp.legacy_participant_id=p.id)) + (SELECT COUNT(*) FROM guest_player_placeholders gp WHERE gp.evening_id=e.id AND gp.response_status='late' AND gp.replaced_at IS NULL)) AS late_count,
      ((SELECT COUNT(*) FROM evening_participants p WHERE p.evening_id=e.id AND p.response_status='thinking' AND NOT EXISTS (SELECT 1 FROM guest_player_placeholders gp WHERE gp.legacy_participant_id=p.id)) + (SELECT COUNT(*) FROM guest_player_placeholders gp WHERE gp.evening_id=e.id AND gp.response_status='thinking' AND gp.replaced_at IS NULL)) AS thinking_count,
      ((SELECT COUNT(*) FROM evening_participants p WHERE p.evening_id=e.id AND p.response_status='going' AND NOT EXISTS (SELECT 1 FROM guest_player_placeholders gp WHERE gp.legacy_participant_id=p.id)) + (SELECT COUNT(*) FROM guest_player_placeholders gp WHERE gp.evening_id=e.id AND gp.response_status='going' AND gp.replaced_at IS NULL)) AS confirmed_count,
      ((SELECT COUNT(*) FROM evening_participants p WHERE p.evening_id=e.id AND p.attendance_status='attended' AND NOT EXISTS (SELECT 1 FROM guest_player_placeholders gp WHERE gp.legacy_participant_id=p.id)) + (SELECT COUNT(*) FROM guest_player_placeholders gp WHERE gp.evening_id=e.id AND gp.attendance_status='attended' AND gp.replaced_at IS NULL)) AS attended_count,
      ((SELECT COUNT(*) FROM evening_participants p WHERE p.evening_id=e.id AND p.attendance_status='no_show' AND NOT EXISTS (SELECT 1 FROM guest_player_placeholders gp WHERE gp.legacy_participant_id=p.id)) + (SELECT COUNT(*) FROM guest_player_placeholders gp WHERE gp.evening_id=e.id AND gp.attendance_status='no_show' AND gp.replaced_at IS NULL)) AS no_show_count,
      ((SELECT COALESCE(SUM(amount_paid),0) FROM evening_participants p WHERE p.evening_id=e.id AND NOT EXISTS (SELECT 1 FROM guest_player_placeholders gp WHERE gp.legacy_participant_id=p.id)) + (SELECT COALESCE(SUM(amount_paid),0) FROM guest_player_placeholders gp WHERE gp.evening_id=e.id AND gp.replaced_at IS NULL)) AS total_revenue
      ,(SELECT s.organizer_player_id FROM evening_staff_assignments s WHERE s.evening_id=e.id) AS organizer_player_id
      ,(SELECT p.nickname FROM evening_staff_assignments s JOIN players p ON p.id=s.organizer_player_id WHERE s.evening_id=e.id) AS organizer_nickname
      FROM game_evenings e ORDER BY e.starts_at DESC`);
    return res.json(rows.map((row) => {
      const evening = { ...withCanonicalFormat(row), gathering_count: Number(row.registered_count || 0) + Number(row.assigned_judge_extra_count || 0) };
      if (eventHost) delete (evening as any).total_revenue;
      return evening;
    }));
  } catch (err:any) { return res.status(500).json({error:'Database error',message:err.message}); }
});

router.get('/:id', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const db=req.db || (await getDb());
    const evening=await db.get<any>('SELECT e.*, (SELECT price_per_game FROM evening_slot_settings s WHERE s.evening_id=e.id LIMIT 1) AS price_per_game FROM game_evenings e WHERE e.id=?',[String(req.params.id)]);
    if(!evening) return res.status(404).json({error:'Игровой вечер не найден'});
    const staffView = req.userRole === 'ORGANIZER' || await canUseEventHostRoute(req);
    const participants = staffView ? await loadEveningParticipants(db, String(req.params.id)) : [];
    const registered_count = staffView
      ? participants.filter((p:any) => ['going','late'].includes(String(p.response_status))).length
      : Number((await db.get<any>(`
          SELECT (
            (SELECT COUNT(*) FROM evening_participants p
              WHERE p.evening_id=? AND p.response_status IN ('going','late')
                AND NOT EXISTS (SELECT 1 FROM guest_player_placeholders gp WHERE gp.legacy_participant_id=p.id))
            +
            (SELECT COUNT(*) FROM guest_player_placeholders gp
              WHERE gp.evening_id=? AND gp.response_status IN ('going','late') AND gp.replaced_at IS NULL)
          ) AS cnt
        `,[String(req.params.id),String(req.params.id)]))?.cnt||0);
    if(!staffView) return res.json({id:evening.id,title:evening.title,starts_at:evening.starts_at,ends_at:evening.ends_at,venue:evening.venue,format:normalizeEveningFormat(evening.format),status:evening.status,capacity:evening.capacity,default_price:evening.default_price,price_per_game:evening.price_per_game,registered_count,available_spots:Math.max(0,Number(evening.capacity||0)-registered_count)});
    const [tables, games, announcement] = await Promise.all([
      db.all<any>('SELECT * FROM evening_tables WHERE evening_id=? ORDER BY sort_order ASC,created_at ASC',[String(req.params.id)]),
      db.all<any>('SELECT * FROM games WHERE evening_id=? ORDER BY global_game_number ASC',[String(req.params.id)]),
      loadAnnouncementOverview(db, String(req.params.id)).catch((error) => {
        console.warn('[CRM] Could not load announcement state for evening:', String(req.params.id), error);
        return null;
      }),
    ]);
    return res.json({...withCanonicalFormat(evening),registered_count,available_spots:Math.max(0,Number(evening.capacity||0)-registered_count),tables,participants,games,announcement});
  } catch(err:any){return res.status(500).json({error:'Database error',message:err.message});}
});

router.get('/:id/participants', requireOrganizerAuth, async (req,res)=>{
  try { const db=req.db||(await getDb()); return res.json(await loadEveningParticipants(db,String(req.params.id))); }
  catch(err:any){return res.status(500).json({error:'Database error',message:err.message});}
});

router.post('/:id/participants/bulk', requireOrganizerAuth, async (req,res)=>{
  try {
    const data=bulkAddParticipantsSchema.parse(req.body); const db=req.db||(await getDb()); const evening=await ensureEditable(db,String(req.params.id));
    if(data.table_id&&!await db.get<any>('SELECT id FROM evening_tables WHERE id=? AND evening_id=?',[data.table_id,String(req.params.id)]))return res.status(404).json({error:'Игровой стол не найден на этом вечере'});
    const response=data.response_status ? parseResponseStatus(data.response_status) : 'unanswered'; const now=new Date().toISOString(); let addedCount=0,skippedCount=0;
    await db.transaction(async(tx)=>{for(const playerId of data.player_ids){const exists=await tx.get<any>('SELECT id FROM evening_participants WHERE evening_id=? AND player_id=?',[String(req.params.id),playerId]); if(exists){skippedCount++;continue;} addedCount++; await tx.run(`INSERT INTO evening_participants (id,evening_id,player_id,table_id,response_status,registration_status,attendance_status,arrival_status,payment_status,amount_due,amount_paid,registered_at,confirmed_at,created_at,updated_at) VALUES (?,?,?,?,?,?,'pending','unknown',?,?,0,?,?,?,?)`,[crypto.randomUUID(),String(req.params.id),playerId,data.table_id||null,response,response,(data.amount_due??evening.default_price)===0?'waived':'unpaid',data.amount_due??evening.default_price,now,response==='going'||response==='late'?now:null,now,now]);}});
    await runCrmAutomationsAfterWrite(db); return res.json({success:true,addedCount,waitlistCount:0,skippedCount,participants:await loadEveningParticipants(db,String(req.params.id))});
  }catch(err:any){return res.status(err.status||400).json({error:err.message||'Validation or DB error'});}
});

router.post('/:id/participants', requireOrganizerAuth, async (req,res)=>{
  try {
    const data=addSingleParticipantSchema.parse(req.body); const db=req.db||(await getDb()); const evening=await ensureEditable(db,String(req.params.id));
    if(!data.player_id && data.nickname) {
      const guest = await createGuestPlaceholder(db, { eveningId:String(req.params.id), displayName:data.nickname, tableId:data.table_id||null, responseStatus:data.response_status, amountDue:data.amount_due??evening.default_price, amountPaid:data.amount_paid, notes:data.notes, contactKind:data.contact_kind, contactValue:data.contact_value, plusCount:data.plus_count });
      await runCrmAutomationsAfterWrite(db); return res.status(201).json(guest);
    }
    const playerId=data.player_id;
    if(!playerId)return res.status(400).json({error:'Укажите зарегистрированного игрока или имя гостя'});
    if(!await db.get<any>("SELECT id FROM players WHERE id=? AND COALESCE(source,'') NOT IN ('quick_guest','legacy_guest_migrated') AND COALESCE(lifecycle_status,'normal') NOT IN ('archived','merged')",[playerId]))return res.status(400).json({error:'Зарегистрированный игрок не найден'});
    if(await db.get('SELECT id FROM evening_participants WHERE evening_id=? AND player_id=?',[String(req.params.id),playerId]))return res.status(400).json({error:'Игрок уже добавлен на этот вечер'});
    if(data.table_id&&!await db.get('SELECT id FROM evening_tables WHERE id=? AND evening_id=?',[data.table_id,String(req.params.id)]))return res.status(404).json({error:'Игровой стол не найден на этом вечере'});
    const response=data.response_status?parseResponseStatus(data.response_status):'unanswered'; const due=data.amount_due??evening.default_price; const paid=data.amount_paid??0; const payment=due===0?'waived':paid>=due&&due>0?'paid':paid>0?'partial':'unpaid'; const id=crypto.randomUUID(); const now=new Date().toISOString();
    await db.run(`INSERT INTO evening_participants (id,evening_id,player_id,table_id,response_status,registration_status,attendance_status,arrival_status,payment_status,amount_due,amount_paid,notes,registered_at,confirmed_at,created_at,updated_at) VALUES (?,?,?,?,?,?,'pending','unknown',?,?,?,?,?,?,?,?)`,[id,String(req.params.id),playerId,data.table_id||null,response,response,payment,due,paid,data.notes||null,now,response==='going'||response==='late'?now:null,now,now]);
    await runCrmAutomationsAfterWrite(db); const row=await db.get<any>(`${participantSelect} WHERE ep.id=?`,[id]); return res.status(201).json(serializeEveningParticipant(row));
  }catch(err:any){return res.status(err.status||400).json({error:err.message||'Validation error'});}
});

router.patch('/:id/participants/bulk', requireOrganizerAuth, async(req,res)=>{
  try {
    const updates=req.body?.updates;if(!Array.isArray(updates)||!updates.length)return res.status(400).json({error:'Список обновлений участников пуст или некорректен'});const db=req.db||(await getDb());await ensureEditable(db,String(req.params.id));
    await db.transaction(async(tx)=>{
      for(const item of updates){
        if(!item?.id)continue;
        const guest=await tx.get<any>('SELECT * FROM guest_player_placeholders WHERE id=? AND evening_id=?',[item.id,String(req.params.id)]);
        if(guest){const explicit=item.response_status??(['going','late','thinking','declined','unanswered'].includes(String(item.registration_status))?item.registration_status:undefined);const fact=item.attendance_fact!==undefined?parseAttendanceFact(item.attendance_fact):legacyAttendancePatchToFact(guest,item.attendance_status,item.arrival_status);await updateGuestPlaceholder(tx,String(item.id),{...item,response_status:explicit,attendance_fact:fact||undefined});continue;}
        const current=await tx.get<any>('SELECT * FROM evening_participants WHERE id=? AND evening_id=?',[item.id,String(req.params.id)]);if(!current)continue;if('table_id' in item)await assignParticipantToTable(tx,item.id,item.table_id,undefined,String(req.params.id));const explicit=item.response_status??(['going','late','thinking','declined','unanswered'].includes(String(item.registration_status))?item.registration_status:undefined);if(explicit!==undefined)await setParticipantResponse(tx,item.id,parseResponseStatus(explicit));const fact=item.attendance_fact!==undefined?parseAttendanceFact(item.attendance_fact):legacyAttendancePatchToFact(current,item.attendance_status,item.arrival_status);if(fact)await setParticipantAttendance(tx,item.id,fact);const fields:string[]=[];const values:any[]=[];for(const key of ['payment_status','amount_due','amount_paid','notes'])if(item[key]!==undefined){fields.push(`${key}=?`);values.push(item[key]);}if(fields.length){fields.push('updated_at=?');values.push(new Date().toISOString(),item.id);await tx.run(`UPDATE evening_participants SET ${fields.join(',')} WHERE id=?`,values);}
      }
    });
    await runCrmAutomationsAfterWrite(db);return res.json({success:true,participants:await loadEveningParticipants(db,String(req.params.id))});
  }catch(err:any){return res.status(err.status||400).json({error:err.message||'Database transaction error'});}
});

router.post('/:id/settle', requireOrganizerAuth, async(req,res)=>{
  try {
    const db=req.db||(await getDb());
    return res.json(await settleEveningFromCloseout(db, String(req.params.id), {
      allow_missing_game_stats: Boolean(req.body?.allow_missing_game_stats),
    }));
  } catch (err:any) {
    // Keep the legacy endpoint's error contract while delegating its writes to
    // the canonical closeout service. Existing mobile CRM clients still use it.
    if (err?.code === 'attendance_required') {
      return res.status(409).json({
        error: 'Не отмечена фактическая явка ожидаемых игроков',
        pendingParticipants: err.details,
        message: 'Перед закрытием отметьте фактическую явку игроков, которые ответили «Иду» или «Приду позже».',
      });
    }
    if (err?.code === 'game_stats_confirmation_required') {
      return res.status(409).json({
        error: 'Сначала завершите все игры вечера',
        unfinishedGames: err.details?.unfinished || [],
        message: err?.message,
      });
    }
    return res.status(Number(err?.statusCode || 500)).json({
      error: err?.message || 'Не удалось закрыть игровой вечер',
      code: err?.code,
      details: err?.details,
    });
  }
});

router.patch('/participants/:participantId/move-table', requireOrganizerAuth, async(req,res)=>{
  try {
    const db=req.db||(await getDb());const guest=await db.get<any>('SELECT * FROM guest_player_placeholders WHERE id=?',[String(req.params.participantId)]);
    if(guest){const updated=await updateGuestPlaceholder(db,String(req.params.participantId),{table_id:req.body?.table_id});await runCrmAutomationsAfterWrite(db);return res.json(updated);}
    await assignParticipantToTable(db,String(req.params.participantId),req.body?.table_id);await runCrmAutomationsAfterWrite(db);const row=await db.get<any>(`${participantSelect} WHERE ep.id=?`,[String(req.params.participantId)]);return res.json(serializeEveningParticipant(row));
  }catch(err:any){return res.status(err.status||500).json({error:err.message||'Database error'});}
});

// Where each answer of a participant came from (owner, 2026-10-12): the answer to «why does it say Не иду».
router.get('/participants/:participantId/response-history', requireOrganizerAuth, async (req, res) => {
  try {
    const db = req.db || (await getDb());
    return res.json({ history: await loadParticipantResponseHistory(db, String(req.params.participantId)) });
  } catch (err: any) { return res.status(err.status || 500).json({ error: err.message || 'Database error' }); }
});

router.use(eveningSlotRoutes);
router.use(baseRouter);
export default router;
