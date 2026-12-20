import crypto from 'crypto';
import { Router } from 'express';
import { canOrganizeCustomEvents } from '../../lib/organizeFormats.ts';
import { getPlayerSessionId, type AuthenticatedRequest } from '../auth.ts';
import { PRIMARY_ORGANIZER_PLAYER_ID } from '../../db/ensureOrganizerPlayerAccessSchema.ts';
import { publishCustomEvent } from '../services/customEventPublishingService.ts';

import { readEventProgram, type ProgramActivity, type ProgramRole } from '../../shared/newYearProgram.ts';
import { loadSantaForOrganizer } from '../services/secretSantaService.ts';

const router = Router();
// Only this corporate event opts into sharing its signup list in the player app.
const CORPORATE_ROSTER_EVENT_ID = '9a460692-7852-4c88-8505-1ca18ff85eda';
const bool = (value: unknown) => value === true || value === 1 || value === '1';
const clean = (value: unknown, max: number) => String(value ?? '').trim().slice(0, max);
const iso = (value: unknown, required = true) => {
  const text = clean(value, 64);
  if (!text && !required) return null;
  const date = new Date(text);
  if (!text || Number.isNaN(date.getTime())) throw Object.assign(new Error('Проверьте дату и время'), { statusCode: 400 });
  return date.toISOString();
};

async function manager(req: AuthenticatedRequest) {
  if (req.userRole === 'ORGANIZER' && !req.delegatedOrganizerAccess) {
    return { root: true, playerId: req.organizerPlayerId || null };
  }
  const playerId = getPlayerSessionId(req);
  if (!playerId) return null;
  const player = await req.db.get<any>('SELECT id, organize_formats, contact_status FROM players WHERE id=? LIMIT 1', [playerId]);
  if (!player || player.contact_status === 'blocked' || !canOrganizeCustomEvents(player)) return null;
  return { root: false, playerId };
}

async function eventWithCounts(db: any, id: string) {
  return db.get(`SELECT e.*,
    COALESCE(SUM(CASE WHEN r.status='registered' THEN 1+r.guest_count ELSE 0 END),0) AS participant_count,
    COALESCE(SUM(CASE WHEN r.status='registered' THEN 1 ELSE 0 END),0) AS registration_count
    FROM custom_events e LEFT JOIN custom_event_registrations r ON r.event_id=e.id
    WHERE e.id=? GROUP BY e.id`, [id]);
}

function canSee(event: any, player: any, invited: boolean, playerId: string) {
  if (String(event.organizer_player_id) === playerId) return true;
  if (event.visibility === 'everyone') return true;
  if (event.visibility === 'club') return player?.club_stage === 'CLUB_PLAYER';
  return invited;
}

function normalizedInput(body: any, current?: any) {
  const startsAt = iso(body.starts_at ?? current?.starts_at);
  const endsAt = iso(body.ends_at ?? current?.ends_at);
  const deadline = iso(body.signup_deadline ?? current?.signup_deadline, false);
  if (new Date(endsAt!).getTime() <= new Date(startsAt!).getTime()) throw Object.assign(new Error('Окончание должно быть позже начала'), { statusCode: 400 });
  if (deadline && new Date(deadline).getTime() > new Date(startsAt!).getTime()) throw Object.assign(new Error('Запись должна закрываться не позже начала'), { statusCode: 400 });
  const title = clean(body.title ?? current?.title, 120);
  if (!title) throw Object.assign(new Error('Укажите название'), { statusCode: 400 });
  const limit = Math.round(Number(body.participant_limit ?? current?.participant_limit ?? 20));
  const price = Math.round(Number(body.price_rub ?? current?.price_rub ?? 0));
  if (!Number.isFinite(limit) || limit < 1 || limit > 1000) throw Object.assign(new Error('Лимит участников должен быть от 1 до 1000'), { statusCode: 400 });
  if (!Number.isFinite(price) || price < 0 || price > 10_000_000) throw Object.assign(new Error('Проверьте цену'), { statusCode: 400 });
  const visibility = ['everyone', 'club', 'invite'].includes(String(body.visibility ?? current?.visibility)) ? String(body.visibility ?? current?.visibility) : 'everyone';
  const cover = body.cover_image_data_url === undefined ? current?.cover_image_data_url ?? null : clean(body.cover_image_data_url, 1_500_000) || null;
  if (cover && !/^data:image\/(?:jpeg|png|webp);base64,/i.test(cover)) throw Object.assign(new Error('Обложка должна быть JPG, PNG или WebP'), { statusCode: 400 });
  return { title, description: clean(body.description ?? current?.description, 4000), cover, startsAt, endsAt, deadline,
    venue: clean(body.venue ?? current?.venue, 300), limit, price, visibility,
    registrationOpen: body.registration_open === undefined ? Number(current?.registration_open ?? 1) : Number(bool(body.registration_open)),
    allowGuest: body.allow_guest === undefined ? Number(current?.allow_guest ?? 0) : Number(bool(body.allow_guest)),
    tgChannel: body.announce_telegram_channel === undefined ? Number(current?.announce_telegram_channel ?? 0) : Number(bool(body.announce_telegram_channel)),
    clubGroup: body.announce_club_group === undefined ? Number(current?.announce_club_group ?? 0) : Number(bool(body.announce_club_group)),
    vk: body.announce_vk === undefined ? Number(current?.announce_vk ?? 0) : Number(bool(body.announce_vk)),
    botDm: body.announce_bot_dm === undefined ? Number(current?.announce_bot_dm ?? 0) : Number(bool(body.announce_bot_dm)) };
}

const programError = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const programLimit = (value: unknown) => {
  if (value === null || value === undefined || value === '') return null;
  if (!Number.isInteger(value) || Number(value) < 1 || Number(value) > 1000) throw programError('Укажите лимит от 1 до 1000 или оставьте поле пустым');
  return Number(value);
};
function parseProgram(value: unknown): ProgramActivity[] {
  if (!Array.isArray(value) || value.length > 30) throw programError('В программе может быть до 30 активностей');
  const ids = new Set<string>();
  let santa = false;
  return value.map((item) => {
    const id = clean(item?.id, 80), name = clean(item?.name, 120);
    if (!/^[a-zA-Z0-9_-]+$/.test(id) || ids.has(id) || !name) throw programError('У каждой активности должно быть название и отдельный идентификатор');
    ids.add(id);
    const description = clean(item.description, 2000);
    if (item.link === 'santa') {
      if (santa) throw programError('Тайный Санта может быть в программе только один раз');
      santa = true;
      return {id, name, description, playerLimit: null, spectatorLimit: null, link: 'santa'};
    }
    if (item.link === 'shmurdik') return {id,name,description,playerLimit:null,spectatorLimit:null,link:'shmurdik'};
    return {id, name, description, playerLimit: programLimit(item.playerLimit), spectatorLimit: programLimit(item.spectatorLimit)};
  });
}
const activityChoices = (db: AuthenticatedRequest['db'], id: string) => db.all<{
  activity_id: string; player_id: string; nickname: string; role: ProgramRole;
}>(`SELECT c.activity_id,c.player_id,c.role,p.nickname FROM custom_event_activity_choices c
  JOIN custom_event_registrations r ON r.event_id=c.event_id AND r.player_id=c.player_id AND r.status='registered'
  JOIN players p ON p.id=c.player_id WHERE c.event_id=? ORDER BY p.nickname COLLATE NOCASE`, [id]);

router.get('/community-feature', async (req: AuthenticatedRequest, res) => {
  const playerId = getPlayerSessionId(req);
  if (!playerId) return res.status(401).json({error: 'Нужно войти как игрок'});
  const player = await req.db.get('SELECT club_stage FROM players WHERE id=?', [playerId]);
  const rows = await req.db.all<{id: string; title: string; organizer_player_id: string; visibility: string}>(
    "SELECT id,title,organizer_player_id,visibility FROM custom_events WHERE status='published' AND program_json IS NOT NULL AND ends_at > ? ORDER BY starts_at LIMIT 10",
    [new Date().toISOString()]);
  for (const event of rows) {
    const invited = event.visibility === 'invite' && Boolean(await req.db.get('SELECT 1 FROM custom_event_invitations WHERE event_id=? AND player_id=?', [event.id, playerId]));
    if (canSee(event, player, invited, playerId)) return res.json({id: event.id, title: event.title});
  }
  return res.json(null);
});

router.get('/:id/program/manage', async (req: AuthenticatedRequest, res) => {
  const access = await manager(req), current = await eventWithCounts(req.db, String(req.params.id));
  if (!access || !current || (!access.root && current.organizer_player_id !== access.playerId)) return res.status(403).json({error:'Можно смотреть только свои ивенты'});
  const program = readEventProgram(current.program_json);
  const eventRoster = await req.db.all<{id: string; nickname: string; guest_count: number}>(`SELECT p.id,p.nickname,r.guest_count
    FROM custom_event_registrations r JOIN players p ON p.id=r.player_id WHERE r.event_id=? AND r.status='registered' ORDER BY p.nickname COLLATE NOCASE`, [current.id]);
  // Santa pair assignments are private; this only compares existing membership with people actually registered for this event.
  const santa = access.root && program.some((item) => item.link === 'santa') ? (await loadSantaForOrganizer(req.db)).event : null;
  const santaIds = new Set(santa?.participants.map((person) => person.id));
  return res.json({program, eventRoster, choices: await activityChoices(req.db, current.id),
    santa: santa ? {participants: santa.participants.map(({id,nickname}) => ({id,nickname})), notParticipating: eventRoster.filter((person) => !santaIds.has(person.id))} : null});
});

router.put('/:id/program', async (req: AuthenticatedRequest, res) => {
  try {
    const access = await manager(req);
    return await req.db.transaction(async (tx) => {
      const current = await eventWithCounts(tx, String(req.params.id));
      if (!access || !current || (!access.root && current.organizer_player_id !== access.playerId)) return res.status(403).json({error:'Можно менять только свои ивенты'});
      const program = parseProgram(req.body?.program);
      const choices = await activityChoices(tx, current.id);
      for (const choice of choices) {
        const activity = program.find((item) => item.id === choice.activity_id);
        const limit = choice.role === 'player' ? activity?.playerLimit : activity?.spectatorLimit;
        if (!limit || choices.filter((other) => other.activity_id === choice.activity_id && other.role === choice.role).length > limit) {
          throw programError('Нельзя удалить активность или уменьшить лимит ниже числа записавшихся', 409);
        }
      }
      await tx.run('UPDATE custom_events SET program_json=?,updated_at=? WHERE id=?', [program.length ? JSON.stringify(program) : null,new Date().toISOString(),current.id]);
      return res.json({program});
    });
  } catch (error: any) { return res.status(Number(error.statusCode || 500)).json({error:error.message}); }
});

router.put('/:id/program/:activityId/choice', async (req: AuthenticatedRequest, res) => {
  try {
    const playerId = getPlayerSessionId(req);
    if (!playerId) return res.status(401).json({error:'Нужно войти как игрок'});
    const role: unknown = req.body?.role;
    if (role !== null && role !== 'player' && role !== 'spectator') return res.status(400).json({error:'Выберите игрока или зрителя'});
    return await req.db.transaction(async (tx) => {
      const current = await eventWithCounts(tx, String(req.params.id));
      if (!current || current.status !== 'published' || !(await tx.get("SELECT 1 FROM custom_event_registrations WHERE event_id=? AND player_id=? AND status='registered'", [current.id, playerId]))) {
        throw programError('Сначала запишитесь на событие', 403);
      }
      const player = await tx.get('SELECT club_stage FROM players WHERE id=?', [playerId]);
      const invited = current.visibility === 'invite' && Boolean(await tx.get('SELECT 1 FROM custom_event_invitations WHERE event_id=? AND player_id=?', [current.id,playerId]));
      if (!canSee(current, player, invited, playerId)) throw programError('Событие недоступно', 403);
      const activity = readEventProgram(current.program_json).find((item) => item.id === String(req.params.activityId));
      if (!activity || activity.link) throw programError('Активность не найдена', 404);
      if (role === null) {
        await tx.run('DELETE FROM custom_event_activity_choices WHERE event_id=? AND activity_id=? AND player_id=?', [current.id, activity.id, playerId]);
        return res.json({ok:true});
      }
      if (!current.registration_open || Date.now() >= new Date(current.starts_at).getTime() || (current.signup_deadline && Date.now() >= new Date(current.signup_deadline).getTime())) throw programError('Запись закрыта', 409);
      const limit = role === 'player' ? activity.playerLimit : activity.spectatorLimit;
      const used = await tx.get<{count: number}>('SELECT COUNT(*) AS count FROM custom_event_activity_choices WHERE event_id=? AND activity_id=? AND role=? AND player_id<>?', [current.id, activity.id,role,playerId]);
      if (!limit || (used?.count ?? 0) >= limit) throw programError('Свободных мест уже нет', 409);
      await tx.run(`INSERT INTO custom_event_activity_choices(event_id,activity_id,player_id,role) VALUES (?,?,?,?)
        ON CONFLICT(event_id,activity_id,player_id) DO UPDATE SET role=excluded.role`, [current.id,activity.id,playerId,role]);
      return res.json({ok:true});
    });
  } catch (error: any) { return res.status(Number(error.statusCode || 500)).json({error:error.message}); }
});

router.get('/manage', async (req: AuthenticatedRequest, res) => {
  const access = await manager(req);
  if (!access) return res.status(403).json({ error: 'Нет права проводить свои ивенты' });
  const where = access.root ? '' : 'WHERE e.organizer_player_id = ?';
  const rows = await req.db.all<any>(`SELECT e.*,p.nickname AS organizer_nickname,
    COALESCE(SUM(CASE WHEN r.status='registered' THEN 1+r.guest_count ELSE 0 END),0) AS participant_count
    FROM custom_events e JOIN players p ON p.id=e.organizer_player_id
    LEFT JOIN custom_event_registrations r ON r.event_id=e.id ${where}
    GROUP BY e.id ORDER BY e.starts_at`, access.root ? [] : [access.playerId]);
  return res.json(rows);
});

router.post('/', async (req: AuthenticatedRequest, res) => {
  try {
    const access = await manager(req);
    if (!access) return res.status(403).json({ error: 'Нет права проводить свои ивенты' });
    const organizerId = access.playerId || clean(req.body?.organizer_player_id, 100) || PRIMARY_ORGANIZER_PLAYER_ID;
    if (!organizerId || !(await req.db.get('SELECT id FROM players WHERE id=?', [organizerId]))) return res.status(400).json({ error: 'Выберите организатора с профилем игрока' });
    const x = normalizedInput(req.body || {});
    const id = crypto.randomUUID(), now = new Date().toISOString();
    await req.db.run(`INSERT INTO custom_events (id,organizer_player_id,title,description,cover_image_data_url,starts_at,ends_at,signup_deadline,venue,participant_limit,price_rub,registration_open,visibility,allow_guest,announce_telegram_channel,announce_club_group,announce_vk,announce_bot_dm,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [id, organizerId, x.title, x.description, x.cover, x.startsAt, x.endsAt, x.deadline, x.venue, x.limit, x.price, x.registrationOpen, x.visibility, x.allowGuest, x.tgChannel, x.clubGroup, x.vk, x.botDm, now, now]);
    return res.status(201).json(await eventWithCounts(req.db, id));
  } catch (error: any) { return res.status(Number(error.statusCode || 500)).json({ error: error.message || 'Не удалось создать событие' }); }
});

router.patch('/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const access = await manager(req), current = await eventWithCounts(req.db, String(req.params.id));
    if (!access || !current || (!access.root && current.organizer_player_id !== access.playerId)) return res.status(403).json({ error: 'Можно менять только свои ивенты' });
    const x = normalizedInput(req.body || {}, current);
    await req.db.run(`UPDATE custom_events SET title=?,description=?,cover_image_data_url=?,starts_at=?,ends_at=?,signup_deadline=?,venue=?,participant_limit=?,price_rub=?,registration_open=?,visibility=?,allow_guest=?,announce_telegram_channel=?,announce_club_group=?,announce_vk=?,announce_bot_dm=?,updated_at=? WHERE id=?`,
      [x.title,x.description,x.cover,x.startsAt,x.endsAt,x.deadline,x.venue,x.limit,x.price,x.registrationOpen,x.visibility,x.allowGuest,x.tgChannel,x.clubGroup,x.vk,x.botDm,new Date().toISOString(),current.id]);
    return res.json(await eventWithCounts(req.db, current.id));
  } catch (error: any) { return res.status(Number(error.statusCode || 500)).json({ error: error.message || 'Не удалось сохранить событие' }); }
});

router.post('/:id/status', async (req: AuthenticatedRequest, res) => {
  const access = await manager(req), current = await eventWithCounts(req.db, String(req.params.id));
  if (!access || !current || (!access.root && current.organizer_player_id !== access.playerId)) return res.status(403).json({ error: 'Можно менять только свои ивенты' });
  const status = String(req.body?.status || '');
  if (!['draft','published','cancelled','completed'].includes(status)) return res.status(400).json({ error: 'Неизвестный статус' });
  const now = new Date().toISOString();
  await req.db.run('UPDATE custom_events SET status=?, published_at=CASE WHEN ?=\'published\' THEN COALESCE(published_at,?) ELSE published_at END, updated_at=? WHERE id=?', [status,status,now,now,current.id]);
  return res.json(await eventWithCounts(req.db, current.id));
});

// A draft that was never published has no players or posts yet, so it may be removed outright
// (owner, 2026-09-29: an event made by mistake could not be removed). Published events are cancelled instead.
router.delete('/:id', async (req: AuthenticatedRequest, res) => {
  const access = await manager(req), current = await eventWithCounts(req.db, String(req.params.id));
  if (!access || !current || (!access.root && current.organizer_player_id !== access.playerId)) return res.status(403).json({ error: 'Можно удалять только свои ивенты' });
  if (current.status !== 'draft' || current.published_at || Number(current.registration_count || 0) > 0) {
    return res.status(409).json({ error: 'Опубликованный ивент нельзя удалить — его можно отменить' });
  }
  for (const table of ['custom_event_invitations', 'custom_event_registrations', 'custom_event_publications']) {
    await req.db.run(`DELETE FROM ${table} WHERE event_id = ?`, [current.id]);
  }
  await req.db.run('DELETE FROM custom_events WHERE id = ?', [current.id]);
  return res.json({ ok: true });
});

router.put('/:id/invitations', async (req: AuthenticatedRequest, res) => {
  const access = await manager(req), current = await eventWithCounts(req.db, String(req.params.id));
  if (!access || !current || (!access.root && current.organizer_player_id !== access.playerId)) return res.status(403).json({ error: 'Можно менять только свои ивенты' });
  const ids = [...new Set((Array.isArray(req.body?.player_ids) ? req.body.player_ids : []).map((id: unknown) => clean(id, 100)).filter(Boolean))];
  const now = new Date().toISOString();
  await req.db.transaction(async (tx) => {
    await tx.run('DELETE FROM custom_event_invitations WHERE event_id=?', [current.id]);
    for (const playerId of ids) await tx.run('INSERT OR IGNORE INTO custom_event_invitations(event_id,player_id,created_at) SELECT ?,id,? FROM players WHERE id=?', [current.id,now,playerId]);
  });
  return res.json({ success: true, player_ids: ids });
});

router.post('/:id/announce', async (req: AuthenticatedRequest, res) => {
  try {
    const access = await manager(req), current = await eventWithCounts(req.db, String(req.params.id));
    if (!access || !current || (!access.root && current.organizer_player_id !== access.playerId)) return res.status(403).json({ error: 'Можно анонсировать только свои ивенты' });
    return res.json(await publishCustomEvent(req.db, current.id));
  } catch (error: any) { return res.status(Number(error.statusCode || 500)).json({ error: error.message || 'Не удалось отправить анонс' }); }
});

router.get('/:id/announcement-status', async (req: AuthenticatedRequest, res) => {
  const access = await manager(req), current = await eventWithCounts(req.db, String(req.params.id));
  if (!access || !current || (!access.root && current.organizer_player_id !== access.playerId)) return res.status(403).json({ error: 'Можно смотреть только свои ивенты' });
  return res.json(await req.db.all('SELECT channel,target_key,status,external_id,last_error,attempted_at,sent_at FROM custom_event_publications WHERE event_id=? ORDER BY channel,target_key',[current.id]));
});

router.get('/:id', async (req: AuthenticatedRequest, res) => {
  const playerId = getPlayerSessionId(req);
  if (!playerId) return res.status(401).json({ error: 'Нужно войти как игрок' });
  const event = await eventWithCounts(req.db, String(req.params.id));
  if (!event || !['published','completed'].includes(event.status)) return res.status(404).json({ error: 'Событие не найдено' });
  const player = await req.db.get<any>('SELECT club_stage FROM players WHERE id=?', [playerId]);
  const invited = Boolean(await req.db.get('SELECT 1 FROM custom_event_invitations WHERE event_id=? AND player_id=?', [event.id,playerId]));
  if (!canSee(event, player, invited, playerId)) return res.status(404).json({ error: 'Событие не найдено' });
  const mine = await req.db.get<any>('SELECT status,guest_count FROM custom_event_registrations WHERE event_id=? AND player_id=?', [event.id,playerId]);
  let registration_roster: { nickname: string; guest_count: number }[] | undefined;
  if (player && event.id === CORPORATE_ROSTER_EVENT_ID && event.status === 'published') {
    // Reuse the same authenticated event visibility check above. Return no player IDs,
    // legal names, contacts, guest identities or cancelled registrations.
    registration_roster = await req.db.all(
      `SELECT p.nickname, r.guest_count
       FROM custom_event_registrations r JOIN players p ON p.id=r.player_id
       WHERE r.event_id=? AND r.status='registered'
       ORDER BY r.created_at, p.nickname COLLATE NOCASE, p.id`, [event.id]);
    res.set('Cache-Control', 'private, no-store');
  }
  const {program_json, ...publicEvent} = event;
  const choices = program_json ? await activityChoices(req.db, event.id) : [];
  const program = readEventProgram(program_json).map((activity) => ({...activity, playerCount: choices.filter((c) => c.activity_id === activity.id && c.role === 'player').length,
    spectatorCount: choices.filter((c) => c.activity_id === activity.id && c.role === 'spectator').length,
    myRole: choices.find((c) => c.activity_id === activity.id && c.player_id === playerId)?.role ?? null}));
  return res.json({ ...publicEvent, registration_roster, program: program_json ? program : null, registration_status: mine?.status === 'registered' ? 'registered' : null, guest_count: mine?.status === 'registered' ? Number(mine.guest_count || 0) : 0 });
});

router.post('/:id/register', async (req: AuthenticatedRequest, res) => {
  try {
    const playerId = getPlayerSessionId(req);
    if (!playerId) return res.status(401).json({ error: 'Нужно войти как игрок' });
    return await req.db.transaction(async (tx) => {
      const event = await eventWithCounts(tx, String(req.params.id));
      if (!event || event.status !== 'published') return res.status(404).json({ error: 'Событие не найдено' });
      const player = await tx.get<any>('SELECT club_stage FROM players WHERE id=?', [playerId]);
      const invited = Boolean(await tx.get('SELECT 1 FROM custom_event_invitations WHERE event_id=? AND player_id=?', [event.id,playerId]));
      if (!canSee(event, player, invited, playerId)) return res.status(403).json({ error: 'Событие доступно только приглашённым' });
      if (!Number(event.registration_open)) return res.status(409).json({ error: 'Запись закрыта' });
      if (event.signup_deadline && new Date(event.signup_deadline).getTime() < Date.now()) return res.status(409).json({ error: 'Срок записи закончился' });
      const guests = bool(req.body?.with_guest) ? 1 : 0;
      if (guests && !Number(event.allow_guest)) return res.status(400).json({ error: 'На это событие нельзя взять гостя' });
      const previous = await tx.get<any>('SELECT status,guest_count FROM custom_event_registrations WHERE event_id=? AND player_id=?', [event.id,playerId]);
      const occupiedWithoutMine = Number(event.participant_count || 0) - (previous?.status === 'registered' ? 1 + Number(previous.guest_count || 0) : 0);
      if (occupiedWithoutMine + 1 + guests > Number(event.participant_limit)) return res.status(409).json({ error: 'Свободных мест уже нет' });
      const now = new Date().toISOString();
      await tx.run(`INSERT INTO custom_event_registrations(event_id,player_id,guest_count,status,created_at,updated_at) VALUES (?,?,?,'registered',?,?)
        ON CONFLICT(event_id,player_id) DO UPDATE SET guest_count=excluded.guest_count,status='registered',updated_at=excluded.updated_at`, [event.id,playerId,guests,now,now]);
      return res.json({ success: true, event: await eventWithCounts(tx,event.id) });
    });
  } catch (error: any) { return res.status(500).json({ error: error.message || 'Не удалось записаться' }); }
});

router.delete('/:id/register', async (req: AuthenticatedRequest, res) => {
  const playerId = getPlayerSessionId(req);
  if (!playerId) return res.status(401).json({ error: 'Нужно войти как игрок' });
  await req.db.transaction(async (tx) => {
    await tx.run("UPDATE custom_event_registrations SET status='cancelled',updated_at=? WHERE event_id=? AND player_id=?", [new Date().toISOString(),String(req.params.id),playerId]);
    await tx.run('DELETE FROM custom_event_activity_choices WHERE event_id=? AND player_id=?', [String(req.params.id),playerId]);
  });
  return res.json({ success: true });
});

export { canSee as canSeeCustomEvent };
export default router;
