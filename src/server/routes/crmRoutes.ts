import { publicationRecoveryQueue, resolvePublication } from '../services/publicationRecoveryService.ts';
import { ensureInviteAudienceSchema } from '../../db/ensureInviteAudienceSchema.ts';
import { noviceLevelSql } from '../../lib/noviceRule.ts';
import { loadClubHygiene } from '../services/clubHygieneService.ts';
import { DebtActionError, listDebtors, markPlayerDebtPaid, markPlayerDebtPartiallyPaid, remindDebtors } from '../services/debtActionsService.ts';
import { loadMonthBirthdays } from '../services/monthBirthdaysService.ts';
import { listPendingVkManualPhotos, loadVkManualPhotoImage, markVkManualPhotoDone } from '../services/vkManualPhotoService.ts';
import { issueVkPhotoDownload, readVkPhotoDownload, vkPhotoFilename } from '../services/vkManualPhotoDownloadService.ts';
import { Router, Response } from 'express';
import { getDb, type DatabaseWrapper } from '../../db/index.ts';
import { requireOrganizerAuth, AuthenticatedRequest } from '../auth.ts';
import { countEveningResponses, getEveningResponse } from '../../lib/eveningResponse.ts';
import { loadAnnouncementOverview } from '../services/eveningAnnouncementTrackingService.ts';
import { CRM_READ_CACHE_CONTROL, crmReadFreshnessMiddleware } from '../middleware/crmReadFreshness.ts';
import { ensureNoviceSystemSchema } from '../../db/ensureNoviceSystemSchema.ts';
import { ensureVkIntegrationSchema } from '../../db/ensureVkIntegrationSchema.ts';
import { listLevelDecisionQueue } from '../services/noviceService.ts';
import {
  listPendingPlayerOnboardingLinks,
  resolvePendingPlayerOnboardingLink,
} from '../services/playerOnboardingOrganizerService.ts';
import { dismissClubOrderItem, loadClubOrder } from '../services/clubOrderService.ts';
import { closeTasksOfEndedEvenings } from '../services/eveningCloseoutService.ts';
import { isPaymentExpected } from '../../lib/eveningPaymentScope.ts';
import { loadAgenda, recordAgendaContact, snoozeAgendaItem } from '../services/organizerAgendaService.ts';
import { LeadError, bookLead, createWelcomeLead, detectLeadContactKind, listLeads, markLeadWritten, noviceEveningsForLeads, removeLead, setLeadStatus } from '../services/newcomerFunnelService.ts';
import { leadReadyMessage } from '../services/agendaMessageService.ts';
import { issueGuestBookingToken } from '../services/guestBookingService.ts';
import { getWelcomeSiteUrl } from '../runtimeConfig.ts';
import { cachedScreen, registerScreen } from '../services/screenPrecomputeService.ts';

const router = Router();

// Public posting decisions require a full club organizer, never a delegated evening host.
router.get('/publications/held', requireOrganizerAuth, async (req: AuthenticatedRequest,res:Response) => {
  if(req.userRole !== 'ORGANIZER' || req.delegatedOrganizerAccess)return res.status(403).json({error:'Нужен доступ организатора клуба'});
  res.setHeader('Cache-Control',CRM_READ_CACHE_CONTROL);
  try{return res.json({items:await publicationRecoveryQueue(req.db || await getDb())});}
  catch(error:any){return res.status(500).json({error:error?.message || 'Не удалось загрузить публикации'});}
});
router.post('/publications/reconcile',requireOrganizerAuth,async(req:AuthenticatedRequest,res:Response)=>{
  if(req.userRole !== 'ORGANIZER' || req.delegatedOrganizerAccess)return res.status(403).json({error:'Нужен доступ организатора клуба'});
  try{return res.json(await resolvePublication(req.db || await getDb(),{
    key:String(req.body?.key||''),attemptId:String(req.body?.attempt_id||''),decision:String(req.body?.decision||''),
    actor:String(req.organizerPlayerId || req.organizerActorId || ''),evidence:String(req.body?.evidence||''),confirmed:req.body?.confirmed===true,
  }));}catch(error:any){return res.status(error?.statusCode||500).json({error:error?.message || 'Не удалось сохранить сверку'});}
});

function getMoscowDateStr(value: string | null | undefined): string | null {
  if (!value || value.trim() === '') return null;
  const date = new Date(value);
  if (isNaN(date.getTime())) return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.substring(0, 10) : null;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  return `${parts.find((p) => p.type === 'year')?.value}-${parts.find((p) => p.type === 'month')?.value}-${parts.find((p) => p.type === 'day')?.value}`;
}

// «Порядок в клубе»: automatic hygiene list for the home screen (user-approved 2026-09-24).
router.get('/club-order', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  // A fixed item must disappear on the next refresh, so the list is never cached.
  res.setHeader('Cache-Control', CRM_READ_CACHE_CONTROL);
  try {
    const db: DatabaseWrapper = req.db || (await getDb());
    return res.json(await loadClubOrder(db));
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось собрать список «Порядок в клубе»' });
  }
});

router.post('/club-order/dismiss', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const db: DatabaseWrapper = req.db || (await getDb());
    await dismissClubOrderItem(db, req.body?.id);
    return res.json({ ok: true });
  } catch (error: any) {
    return res.status(error?.statusCode || 500).json({ error: error?.message || 'Не удалось скрыть пункт' });
  }
});

// «Дела»: one list of what needs the organizer (owner, 2026-09-30); replaces «Задачи» + «Порядок в клубе» on screen.
router.get('/birthdays', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  res.set('Cache-Control', 'no-store');
  try { res.json(await loadMonthBirthdays(req.db || (await getDb()))); } catch (error: any) { res.status(500).json({ error: error?.message || 'Не удалось загрузить дни рождения' }); }
});

// «Фото для постов ВК»: pictures of wall posts that went out as text; the organizer attaches them by hand (owner, 2026-11-11).
router.get('/vk-manual-photos', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  res.set('Cache-Control', 'no-store');
  try { res.json({ items: await listPendingVkManualPhotos(req.db || (await getDb())) }); } catch (error: any) { res.status(500).json({ error: error?.message || 'Не удалось загрузить фото для постов ВК' }); }
});
router.get('/vk-manual-photos/:id/image', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const image = await loadVkManualPhotoImage(req.db || (await getDb()), String(req.params.id));
    if (!image) return res.status(404).json({ error: 'Картинка не найдена' });
    res.set('Cache-Control', 'private, no-store');
    res.type(image.mime === 'image/png' ? 'image/png' : 'image/jpeg');
    return res.send(image.bytes);
  } catch (error: any) { return res.status(500).json({ error: error?.message || 'Не удалось загрузить картинку' }); }
});
// Issue a capability only with the same organizer permission as the original image.
// Relative paths prevent trusting a forwarded Host header; the client uses its own HTTPS origin.
router.post('/vk-manual-photos/:id/download-link', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const id = String(req.params.id);
    const image = await loadVkManualPhotoImage(req.db || await getDb(), id);
    if (!image) return res.status(404).json({ error: 'Картинка не найдена' });
    const token = issueVkPhotoDownload(id);
    return res.json({ path: `/api/crm/vk-manual-photo-file/${token}`, file_name: vkPhotoFilename(id, image.mime) });
  } catch { return res.status(500).json({ error: 'Не удалось подготовить ссылку на картинку' }); }
});
// No cookie is required by Telegram's native downloader; the short-lived token is the credential.
// No lookup by an untrusted image id, no queue or publication mutation.
router.get('/vk-manual-photo-file/:token', async (req: AuthenticatedRequest, res: Response) => {
  res.set('Cache-Control', 'private, no-store');
  res.set('Referrer-Policy', 'no-referrer');
  res.set('X-Content-Type-Options', 'nosniff');
  const id = readVkPhotoDownload(String(req.params.token));
  if (!id) return res.status(404).json({ error: 'Ссылка устарела. Откройте картинку в CRM снова.' });
  try {
    const image = await loadVkManualPhotoImage(req.db || await getDb(), id);
    if (!image) return res.status(404).json({ error: 'Картинка не найдена' });
    res.set('Access-Control-Allow-Origin', 'https://web.telegram.org');
    res.set('Content-Disposition', `${req.query.inline === '1' ? 'inline' : 'attachment'}; filename="${vkPhotoFilename(id, image.mime)}"`);
    res.type(image.mime === 'image/png' ? 'image/png' : 'image/jpeg');
    return res.send(image.bytes);
  } catch { return res.status(500).json({ error: 'Не удалось загрузить картинку' }); }
});
router.post('/vk-manual-photos/:id/done', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const ok = await markVkManualPhotoDone(req.db || (await getDb()), String(req.params.id));
    return ok ? res.json({ ok: true }) : res.status(404).json({ error: 'Картинка не найдена' });
  } catch (error: any) { return res.status(500).json({ error: error?.message || 'Не удалось отметить' }); }
});

registerScreen('crm-agenda', loadAgenda);
router.get('/agenda', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', CRM_READ_CACHE_CONTROL);
  try {
    const db: DatabaseWrapper = req.db || (await getDb());
    return res.json(await cachedScreen(db, 'crm-agenda', loadAgenda));
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось собрать дела' });
  }
});

// «Гигиена клуба»: the roster checked by category (owner, 2026-10-29).
router.get('/hygiene', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', CRM_READ_CACHE_CONTROL);
  try {
    const db: DatabaseWrapper = req.db || (await getDb());
    return res.json(await loadClubHygiene(db));
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось проверить клуб' });
  }
});

router.post('/agenda/snooze', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const db: DatabaseWrapper = req.db || (await getDb());
    return res.json(await snoozeAgendaItem(db, req.body?.item_id, req.body?.days));
  } catch (error: any) {
    return res.status(error?.statusCode || 500).json({ error: error?.message || 'Не удалось отложить' });
  }
});

router.post('/agenda/contacted', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const db: DatabaseWrapper = req.db || (await getDb());
    return res.json(await recordAgendaContact(db, { playerId: req.body?.player_id, reason: req.body?.reason }));
  } catch (error: any) {
    return res.status(error?.statusCode || 500).json({ error: error?.message || 'Не удалось отметить' });
  }
});

// «Лиды» in «Игроки» (owner, 2026-11-16): the list, the quick form, and the card buttons.
const leadError = (res: Response, error: any, fallback: string) => res.status(error instanceof LeadError ? error.statusCode : error?.statusCode || 500).json({ error: error?.message || fallback });
router.get('/leads', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const db: DatabaseWrapper = req.db || (await getDb());
    const leads = await listLeads(db);
    const messages = new Map<string, string>();
    for (const lead of leads.filter((item) => item.status === 'active' || item.status === 'recall')) {
      messages.set(lead.player_id, await leadReadyMessage(db, lead.nickname, lead.evening?.id ?? null).catch(() => ''));
    }
    res.set('Cache-Control', 'no-store');
    return res.json({ leads: leads.map((lead) => ({ ...lead, message: messages.get(lead.player_id) || null })), evenings: await noviceEveningsForLeads(db) });
  } catch (error: any) { return leadError(res, error, 'Не удалось загрузить лидов'); }
});
router.post('/leads', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const db: DatabaseWrapper = req.db || (await getDb());
    const contact = String(req.body?.contact || '').trim();
    const kind = detectLeadContactKind(contact);
    if (!kind) throw new LeadError('Вставьте ссылку ВК, @ник в Telegram или телефон');
    if (!String(req.body?.evening_id || '').trim() && req.body?.no_evening !== true) throw new LeadError('Выберите вечер новичков или «Пока никуда»');
    let referredBy: string | null = null;
    if (req.body?.referred_by_player_id) {
      const inviter = await db.get<{ nickname: string }>('SELECT nickname FROM players WHERE id = ?', [String(req.body.referred_by_player_id)]);
      referredBy = inviter?.nickname || null;
    }
    const lead = await createWelcomeLead(db, { name: req.body?.name, contactKind: kind, contactValue: contact, source: req.body?.source || (kind === 'vk' ? 'vk' : null), referredBy, eveningId: req.body?.no_evening === true ? null : req.body?.evening_id, addedBy: 'crm' });
    return res.status(lead.created ? 201 : 200).json(lead);
  } catch (error: any) { return leadError(res, error, 'Не удалось добавить лида'); }
});
router.post('/leads/:playerId/status', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  try { return res.json(await setLeadStatus(req.db || (await getDb()), req.params.playerId, req.body?.status)); }
  catch (error: any) { return leadError(res, error, 'Не удалось изменить статус'); }
});
router.post('/leads/:playerId/book', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  try { return res.json(await bookLead(req.db || (await getDb()), req.params.playerId, req.body?.evening_id)); }
  catch (error: any) { return leadError(res, error, 'Не удалось записать'); }
});
router.post('/leads/:playerId/written', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  try { return res.json(await markLeadWritten(req.db || (await getDb()), req.params.playerId)); }
  catch (error: any) { return leadError(res, error, 'Не удалось отметить'); }
});
router.post('/leads/:playerId/booking-link', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  res.set('Cache-Control', 'no-store');
  if (req.userRole !== 'ORGANIZER' || req.delegatedOrganizerAccess) return res.status(403).json({ error: 'Нужен доступ организатора клуба' });
  try {
    const token = await issueGuestBookingToken(req.db || await getDb(), String(req.params.playerId));
    const url = new URL('/igry/', getWelcomeSiteUrl() || 'https://2lamafia.ru');
    url.hash = 'booking=' + token;
    return res.json({ url: url.href });
  } catch (error: any) { return leadError(res, error, 'Не удалось создать ссылку'); }
});

router.post('/agenda/lead-remove', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const db: DatabaseWrapper = req.db || (await getDb());
    return res.json(await removeLead(db, req.body?.player_id));
  } catch (error: any) {
    return res.status(error?.statusCode || 500).json({ error: error?.message || 'Не удалось удалить' });
  }
});

// Debts of closed evenings, one row per player with every evening behind the total (owner, 2026-10-29).
router.get('/debts', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', CRM_READ_CACHE_CONTROL);
  try {
    const db: DatabaseWrapper = req.db || (await getDb());
    const debtors = await listDebtors(db);
    return res.json({ debtors, total: debtors.reduce((sum, debtor) => sum + debtor.owed, 0) });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось собрать долги' });
  }
});

router.post('/debts/remind', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const db: DatabaseWrapper = req.db || (await getDb());
    return res.json(await remindDebtors(db));
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось отправить напоминания' });
  }
});

router.post('/debts/:playerId/paid', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const db: DatabaseWrapper = req.db || (await getDb());
    if (req.body?.amount !== undefined && req.body?.amount !== null) {
      if (!req.body?.evening_id) return res.status(400).json({ error: 'Частичная оплата отмечается по конкретному вечеру', code: 'bad_request' });
      return res.json(await markPlayerDebtPartiallyPaid(db, String(req.params.playerId), String(req.body.evening_id), Number(req.body.amount)));
    }
    return res.json(await markPlayerDebtPaid(db, String(req.params.playerId), req.body?.evening_id ? String(req.body.evening_id) : null));
  } catch (error: any) {
    if (error instanceof DebtActionError) return res.status(error.status).json({ error: error.message, code: error.code });
    return res.status(error?.statusCode || 500).json({ error: error?.message || 'Не удалось отметить оплату' });
  }
});

/** «Обзор» CRM; computed in the background every minute (screenPrecomputeService) and on request when stale. */
export async function loadCrmOverview(db: DatabaseWrapper) {
    const nowIso = new Date().toISOString();
    const nextEvening = await db.get<any>(`SELECT e.* FROM game_evenings e WHERE e.status NOT IN ('cancelled','completed') AND e.starts_at >= ? ORDER BY e.starts_at ASC LIMIT 1`, [nowIso]);
    let tables: any[] = []; let participants: any[] = [];
    let counts = { going: 0, late: 0, thinking: 0, declined: 0, unanswered: 0, responded: 0, audience: 0 };
    let newcomersOnEvening: any[] = []; let expectedToPayAmount = 0; let expectedToPayCount = 0;
    let expectedPlayersCount = 0; let seatedExpectedCount = 0; let unseatedExpectedCount = 0;
    let gamesCount = 0; let completedGamesCount = 0;
    let announcementSummary = { audience: 0, sent: 0, answered: 0, unanswered: 0, failed: 0, not_sent: 0, reminded: 0 };
    if (nextEvening) {
      participants = await db.all<any>(`SELECT ep.*,p.nickname,p.telegram_username,p.phone,p.lifecycle_status,(SELECT COUNT(*) FROM evening_participants p2 WHERE p2.player_id=ep.player_id AND p2.attendance_status='attended') AS total_attended FROM evening_participants ep JOIN players p ON p.id=ep.player_id WHERE ep.evening_id=?`, [nextEvening.id]);
      tables = await db.all<any>('SELECT * FROM evening_tables WHERE evening_id=? ORDER BY sort_order ASC,created_at ASC', [nextEvening.id]);
      counts = countEveningResponses(participants);
      newcomersOnEvening = participants.filter((p: any) => p.total_attended <= 1);
      const expectedPlayers = participants.filter((p: any) => ['going', 'late'].includes(getEveningResponse(p)));
      expectedPlayersCount = expectedPlayers.length;
      seatedExpectedCount = expectedPlayers.filter((p: any) => Boolean(p.table_id)).length;
      unseatedExpectedCount = Math.max(0, expectedPlayersCount - seatedExpectedCount);
      const gameSummary = await db.get<any>(`
        SELECT COUNT(*) AS total,
               SUM(CASE WHEN json_valid(protocol_text) AND json_extract(protocol_text, '$.protocol.status') = 'completed' THEN 1 ELSE 0 END) AS completed
          FROM games
         WHERE evening_id=?
      `, [nextEvening.id]);
      gamesCount = Number(gameSummary?.total || 0);
      completedGamesCount = Number(gameSummary?.completed || 0);
      try {
        const announcement = await loadAnnouncementOverview(db, String(nextEvening.id));
        if (announcement?.summary) {
          announcementSummary = { ...announcementSummary, ...announcement.summary };
          counts = {
            ...counts,
            unanswered: Number(announcementSummary.unanswered || 0),
            responded: Number(announcementSummary.answered || 0),
            audience: Number(announcementSummary.audience || 0),
          };
        }
      } catch (error) {
        console.warn('[CRM] Could not load announcement readiness:', error);
      }
      const paymentExpected = participants.filter((p: any) => (
        isPaymentExpected(nextEvening.format, { attendance_status: p.attendance_status, response_status: getEveningResponse(p) })
      ));
      const unpaidNow = paymentExpected.filter((p: any) => (
        p.payment_status !== 'waived' && Number(p.amount_due || 0) > Number(p.amount_paid || 0)
      ));
      expectedToPayAmount = unpaidNow.reduce((sum: number, p: any) => sum + Number(p.amount_due || 0) - Number(p.amount_paid || 0), 0);
      expectedToPayCount = unpaidNow.length;
    }
    await closeTasksOfEndedEvenings(db);
    const activeTasks = await db.all<any>(`SELECT t.*,p.nickname AS player_nickname,p.telegram_username,p.phone FROM organizer_tasks t LEFT JOIN players p ON p.id=t.player_id WHERE t.status NOT IN ('done','cancelled') AND (t.automation_key IS NULL OR (t.automation_key NOT LIKE 'clarify-participation:%' AND t.automation_key NOT LIKE 'invite-followup:%' AND t.automation_key NOT LIKE 'reminder-confirmed:%' AND t.automation_key NOT LIKE 'reinvite-second-visit:%')) ORDER BY t.due_at ASC,t.created_at DESC`);
    const today = getMoscowDateStr(nowIso)!; const overdueTasks: any[] = []; const todayTasks: any[] = []; const noDeadlineTasks: any[] = [];
    for (const task of activeTasks) { const day = getMoscowDateStr(task.due_at); if (!day) noDeadlineTasks.push(task); else if (day < today) overdueTasks.push(task); else if (day === today) todayTasks.push(task); }
    await ensureInviteAudienceSchema(db);
    const newcomersAfterFirst = await db.all<any>(`SELECT p.*,(SELECT COUNT(*) FROM evening_participants ep WHERE ep.player_id=p.id AND ep.attendance_status='attended') AS attendance_count,(SELECT MAX(ge.starts_at) FROM evening_participants ep JOIN game_evenings ge ON ge.id=ep.evening_id WHERE ep.player_id=p.id AND ep.attendance_status='attended') AS last_visit FROM players p WHERE ${noviceLevelSql('p')} AND (SELECT COUNT(*) FROM evening_participants ep WHERE ep.player_id=p.id AND ep.attendance_status='attended')=1 AND NOT EXISTS (SELECT 1 FROM organizer_tasks ot WHERE ot.player_id=p.id AND ot.status NOT IN ('done','cancelled') AND (ot.type='feedback' OR ot.title LIKE '%первой игры%')) LIMIT 10`);
    // Skill assessment is independent from club visit count. A person may be new to 2LA Noire
    // and still be an experienced Mafia player, so every explicitly unassessed profile can surface here.
    const clubAccessReview = await db.all<any>(`
      SELECT p.*,
        (SELECT COUNT(*) FROM evening_participants ep JOIN game_evenings ge ON ge.id=ep.evening_id WHERE ep.player_id=p.id AND ep.attendance_status='attended' AND ge.status='completed') AS attendance_count,
        (SELECT MAX(ge.starts_at) FROM evening_participants ep JOIN game_evenings ge ON ge.id=ep.evening_id WHERE ep.player_id=p.id AND ep.attendance_status='attended' AND ge.status='completed') AS last_visit
      FROM players p
      WHERE COALESCE(p.game_level,'club')='unrated'
        AND COALESCE(p.contact_status,'normal')='normal'
      ORDER BY p.created_at DESC
      LIMIT 10
    `);
    const thirtyDaysAgoIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const lapsedPlayers = await db.all<any>(`SELECT p.*,MAX(ge.starts_at) AS last_visit,COUNT(CASE WHEN ep.attendance_status='attended' THEN 1 END) AS attendance_count FROM players p JOIN evening_participants ep ON ep.player_id=p.id AND ep.attendance_status='attended' JOIN game_evenings ge ON ge.id=ep.evening_id WHERE COALESCE(p.contact_status,'normal')='normal' GROUP BY p.id HAVING MAX(ge.starts_at) < ? AND NOT EXISTS (SELECT 1 FROM organizer_tasks ot WHERE ot.player_id=p.id AND ot.status NOT IN ('done','cancelled')) ORDER BY last_visit ASC LIMIT 10`, [thirtyDaysAgoIso]);
    const pendingOnboardingLinks = await listPendingPlayerOnboardingLinks(db);
    let levelDecisions: Awaited<ReturnType<typeof listLevelDecisionQueue>> = [];
    try {
      await ensureNoviceSystemSchema(db);
      await ensureVkIntegrationSchema(db);
      levelDecisions = await listLevelDecisionQueue(db);
    } catch (error) {
      // The overview must still render if the novice funnel storage is unavailable.
      console.error('[CRM OVERVIEW] level decision queue failed:', error instanceof Error ? error.message : String(error));
    }

    // Pricing reconciliation belongs to game/payment mutation paths. Keeping this
    // overview route read-only avoids replaying every historical debt calculation
    // whenever the organizer opens or resumes the CRM.
    const unpaidParticipants = await db.all<any>(`SELECT ep.*,p.nickname,p.phone,p.telegram_username,ge.title AS evening_title,ge.starts_at AS evening_date FROM evening_participants ep JOIN players p ON p.id=ep.player_id JOIN game_evenings ge ON ge.id=ep.evening_id WHERE (ge.status='completed' OR ge.settled_at IS NOT NULL) AND ep.attendance_status='attended' AND ep.payment_status!='waived' AND ep.amount_due>ep.amount_paid ORDER BY ge.starts_at DESC`);
    const totalUnpaidAmount = unpaidParticipants.reduce((sum: number, p: any) => sum + Number(p.amount_due || 0) - Number(p.amount_paid || 0), 0);
    return {
      nextEvening: nextEvening ? {
        ...nextEvening,
        tables,
        invitedCount: counts.unanswered,
        registeredCount: counts.going + counts.late,
        confirmedCount: 0,
        waitlistCount: 0,
        newcomersCount: newcomersOnEvening.length,
        expectedToPayAmount,
        expectedToPayCount,
        goingCount: counts.going,
        laterCount: counts.late,
        thinkingCount: counts.thinking,
        declinedCount: counts.declined,
        unansweredCount: counts.unanswered,
        respondedCount: counts.responded,
        audienceCount: counts.audience,
        announcementSummary,
        expectedPlayersCount,
        seatedExpectedCount,
        unseatedExpectedCount,
        gamesCount,
        completedGamesCount,
      } : null,
      actionLists: { unansweredInvites: [], unconfirmedRegistered: [], waitlistParticipants: [], newcomersAfterFirst, clubAccessReview, lapsedPlayers, overdueTasks, todayTasks, noDeadlineTasks, unpaidParticipants, pendingOnboardingLinks, levelDecisions },
      summary: { openTasksCount: activeTasks.length, overdueTasksCount: overdueTasks.length, todayTasksCount: todayTasks.length, noDeadlineTasksCount: noDeadlineTasks.length, newcomersWithoutFollowupCount: newcomersAfterFirst.length, clubAccessReviewCount: clubAccessReview.length, lapsedPlayersCount: lapsedPlayers.length, unpaidParticipantsCount: unpaidParticipants.length, totalUnpaidAmount, pendingOnboardingLinksCount: pendingOnboardingLinks.length, levelDecisionsCount: levelDecisions.length },
    };
}

router.get('/overview', crmReadFreshnessMiddleware, requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const db: DatabaseWrapper = req.db || (await getDb());
    // A copy: the freshness middleware adds payment scopes to the body, the stored screen stays as computed.
    return res.json(structuredClone(await cachedScreen(db, 'crm-overview', loadCrmOverview)));
  } catch (err: any) {
    console.error('[CRM] Overview database error:', err);
    return res.status(500).json({ error: 'Database error', message: err.message });
  }
});
registerScreen('crm-overview', loadCrmOverview);

router.post('/onboarding-links/:id/resolve', requireOrganizerAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const db: DatabaseWrapper = req.db || (await getDb());
    const result = await resolvePendingPlayerOnboardingLink(db, req.params.id, req.body?.decision);
    return res.json({ success: true, ...result });
  } catch (error: any) {
    return res.status(Number(error?.statusCode || 500)).json({
      error: error?.message || 'Не удалось обработать запрос привязки',
      code: error?.code || 'onboarding_link_resolution_failed',
    });
  }
});

export default router;
