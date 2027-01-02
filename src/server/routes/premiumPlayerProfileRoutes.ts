import { curseUntil } from '../services/playerCurseService.ts';
import { loadDirectContacts } from '../services/playerInvitePreferencesService.ts';
import { ensureAdminDataSchema } from '../../db/ensureAdminDataSchema.ts';
import { STORY_PATHS, STORY_IDS } from '../../lib/achievementStories.ts';
import { loadPlayerAchievementProfile } from '../services/playerAchievementsService.ts';
import { Router } from 'express';
import { loadPlayerStaffStats } from '../services/playerStaffStatsService.ts';
import { getPlayerSessionId, requireOrganizerAuth } from '../auth.ts';
import {
  loadPremiumProfileElo,
  loadPremiumProfileGames,
  loadPremiumProfileRoles,
  loadPremiumProfileSummary,
  loadPremiumVoteEvidence,
  type PremiumProfileRange,
} from '../services/premiumPlayerProfileService.ts';
import {
  createVerifiedClubMilestone,
  loadPremiumProfileAwardsLight,
  loadPremiumProfileShowcase,
  setPinnedVerifiedAwards,
} from '../services/premiumPlayerProfileShowcaseService.ts';
import {
  listIncomingEveningInvitations,
  respondToEveningInvitation,
  setHistoricalPlayerReferrer,
} from '../services/premiumPlayerConnectionsService.ts';
import { loadEnrichedProfileConnections } from '../services/premiumPlayerConnectionProfileService.ts';
import { createHardenedEveningInvitation, getHardenedEveningInvitationContext } from '../services/playerInvitationEligibilityService.ts';
import { loadSmartFriendInviteSuggestions } from '../services/smartFriendInviteSuggestionService.ts';
import { ensurePlayerProfileVisibilitySchema, parsePlayerProfileVisibility } from '../services/playerProfileVisibilityService.ts';

const router = Router();

type ViewerContext = { viewerId: string; organizer: boolean };

const requireViewer = (req: any, res: any): ViewerContext | null => {
  const playerId = getPlayerSessionId(req);
  if (playerId) return { viewerId: String(playerId), organizer: req.userRole === 'ORGANIZER' };
  if (req.userRole === 'ORGANIZER') return { viewerId: '__organizer__', organizer: true };
  res.status(401).json({ error: 'Player authentication required.' });
  return null;
};

const requirePlayerViewer = (req: any, res: any): string | null => {
  const playerId = getPlayerSessionId(req);
  if (playerId) return String(playerId);
  res.status(401).json({ error: 'Player authentication required.' });
  return null;
};

const canViewPlayer = async (db: any, playerId: string) => {
  await ensurePlayerProfileVisibilitySchema(db);
  const row = await db.get(`
    SELECT id, COALESCE(contact_status,lifecycle_status,'normal') AS status, profile_visibility_json
      FROM players WHERE id=? AND COALESCE(source,'')<>'legacy_guest_migrated' LIMIT 1
  `, [playerId]);
  // Archived rows of migrated guests are not players and have no profile (GUEST-PLAYER-001).
  if (!row) return { ok: false as const, status: 404, error: 'Игрок не найден' };
  return { ok: true as const, row };
};

const featureVisible = (row: any, viewer: ViewerContext, playerId: string, feature: 'game_statistics' | 'connections') => {
  if (viewer.organizer || viewer.viewerId === playerId) return true;
  const visibility = parsePlayerProfileVisibility(row?.profile_visibility_json);
  return visibility[feature] !== false;
};

const scopeFilter = (req: any) => ({
  period: typeof req.query.period === 'string' ? req.query.period : undefined,
  format: typeof req.query.format === 'string' ? req.query.format : undefined,
});

router.get('/profiles/:playerId/summary', async (req, res) => {
  const viewer = requireViewer(req, res);
  if (!viewer) return;
  try {
    const playerId = String(req.params.playerId);
    const access = await canViewPlayer(req.db, playerId);
    if (!access.ok) return res.status(access.status).json({ error: access.error });
    const summary = await loadPremiumProfileSummary(req.db, playerId, viewer.viewerId, viewer.organizer, {
      period: typeof req.query.period === 'string' ? req.query.period : undefined,
      format: typeof req.query.format === 'string' ? req.query.format : undefined,
    });
    if (!featureVisible(access.row, viewer, playerId, 'game_statistics')) {
      summary.player.elo = null as any;
      summary.player.rating_position = null as any;
      summary.player.rating_movement_30d = null as any;
    }
    // Staff work: judging only for those who judged, organizing only on organizers' profiles.
    const staff = await loadPlayerStaffStats(req.db, playerId).catch(() => null);
    const curse_until = await curseUntil(req.db, playerId).catch(() => null);
    return res.json({ ...summary, staff, player: { ...summary.player, curse_until } });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось загрузить профиль' });
  }
});

// Individual votes are private even when the aggregate is public.
router.get('/profiles/:playerId/vote-evidence', async (req, res) => {
  const viewer = requireViewer(req, res);
  if (!viewer) return;
  const playerId = String(req.params.playerId);
  if (!viewer.organizer && viewer.viewerId !== playerId) return res.status(403).json({ error: 'Детали голосований доступны только игроку и организатору' });
  try {
    const access = await canViewPlayer(req.db, playerId);
    if (!access.ok) return res.status(access.status).json({ error: access.error });
    res.set('Cache-Control', 'private, no-store');
    return res.json(await loadPremiumVoteEvidence(req.db, playerId, scopeFilter(req)));
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось загрузить детали голосований' });
  }
});

router.get('/profiles/:playerId/games', async (req, res) => {
  const viewer = requireViewer(req, res);
  if (!viewer) return;
  try {
    const playerId = String(req.params.playerId);
    const access = await canViewPlayer(req.db, playerId);
    if (!access.ok) return res.status(access.status).json({ error: access.error });
    if (!featureVisible(access.row, viewer, playerId, 'game_statistics')) return res.status(403).json({ error: 'Игровая статистика скрыта игроком' });
    const result = await loadPremiumProfileGames(req.db, playerId, {
      role: typeof req.query.role === 'string' ? req.query.role : undefined,
      team: typeof req.query.team === 'string' ? req.query.team : undefined,
      result: typeof req.query.result === 'string' ? req.query.result : undefined,
      from: typeof req.query.from === 'string' ? req.query.from : undefined,
      to: typeof req.query.to === 'string' ? req.query.to : undefined,
      period: typeof req.query.period === 'string' ? req.query.period : undefined,
      format: typeof req.query.format === 'string' ? req.query.format : undefined,
      limit: Number(req.query.limit || 15),
      offset: Number(req.query.offset || 0),
    });
    return res.json(result);
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось загрузить историю игр' });
  }
});

router.get('/profiles/:playerId/roles', async (req, res) => {
  const viewer = requireViewer(req, res);
  if (!viewer) return;
  try {
    const playerId = String(req.params.playerId);
    const access = await canViewPlayer(req.db, playerId);
    if (!access.ok) return res.status(access.status).json({ error: access.error });
    if (!featureVisible(access.row, viewer, playerId, 'game_statistics')) return res.status(403).json({ error: 'Игровая статистика скрыта игроком' });
    return res.json(await loadPremiumProfileRoles(req.db, playerId, scopeFilter(req)));
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось загрузить статистику ролей' });
  }
});

router.get('/profiles/:playerId/elo', async (req, res) => {
  const viewer = requireViewer(req, res);
  if (!viewer) return;
  try {
    const playerId = String(req.params.playerId);
    const access = await canViewPlayer(req.db, playerId);
    if (!access.ok) return res.status(access.status).json({ error: access.error });
    if (!featureVisible(access.row, viewer, playerId, 'game_statistics')) return res.status(403).json({ error: 'Игровая статистика скрыта игроком' });
    const requested = String(req.query.range || 'all');
    const range: PremiumProfileRange = requested === 'month' || requested === 'season' ? requested : 'all';
    return res.json(await loadPremiumProfileElo(req.db, playerId, range, scopeFilter(req)));
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось загрузить историю Elo' });
  }
});

router.patch('/achievement-preferences', async (req, res) => {
  const playerId = requirePlayerViewer(req, res);
  if (!playerId) return;
  const path = req.body?.path_id;
  const pins = req.body?.pins;
  if (!STORY_PATHS.some(p => p.id === path) || !Array.isArray(pins) || pins.length > 3 || new Set(pins).size !== pins.length || pins.some(p => typeof p !== 'string' || !STORY_IDS.has(p)))
    return res.status(400).json({ error: 'Выберите путь и до трёх полученных достижений.' });
  try {
    await ensureAdminDataSchema(req.db);
    const profile = await loadPlayerAchievementProfile(req.db, playerId);
    const earned = new Set(profile.categories.flatMap(c => c.achievements).filter(a => a.earned).map(a => a.id));
    if (pins.some(p => !earned.has(p))) return res.status(400).json({ error: 'Можно закрепить только свои полученные достижения.' });
    await req.db.run(`INSERT INTO player_achievement_preferences (player_id,path_id,pins_json) VALUES (?,?,?)
      ON CONFLICT(player_id) DO UPDATE SET path_id=excluded.path_id,pins_json=excluded.pins_json`, [playerId,path,JSON.stringify(pins)]);
    return res.json({ path_id: path, pins });
  } catch { return res.status(500).json({ error: 'Не удалось сохранить путь достижений.' }); }
});

router.get('/profiles/:playerId/showcase', async (req, res) => {
  const viewer = requireViewer(req, res);
  if (!viewer) return;
  try {
    const playerId = String(req.params.playerId);
    const access = await canViewPlayer(req.db, playerId);
    if (!access.ok) return res.status(access.status).json({ error: access.error });
    if (String(req.query.light || '') === '1') return res.json(await loadPremiumProfileAwardsLight(req.db, playerId));
    return res.json(await loadPremiumProfileShowcase(req.db, playerId, viewer.organizer || viewer.viewerId === playerId));
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось загрузить награды и историю клуба' });
  }
});

router.get('/profiles/:playerId/connections', async (req, res) => {
  const viewer = requireViewer(req, res);
  if (!viewer) return;
  try {
    const playerId = String(req.params.playerId);
    const access = await canViewPlayer(req.db, playerId);
    if (!access.ok) return res.status(access.status).json({ error: access.error });
    if (!featureVisible(access.row, viewer, playerId, 'connections')) return res.status(403).json({ error: 'Связи скрыты игроком' });
    return res.json(await loadEnrichedProfileConnections(req.db, playerId));
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось загрузить связи игрока' });
  }
});

router.get('/friend-invite-suggestions', async (req, res) => {
  const viewerId = requirePlayerViewer(req, res);
  if (!viewerId) return;
  try {
    const limit = Number(req.query.limit || 4);
    const found = await loadSmartFriendInviteSuggestions(req.db, viewerId, limit);
    const contacts = await loadDirectContacts(req.db, found.map((item: any) => String(item.player_id)));
    const suggestions = found.map((item: any) => ({ ...item, direct_contact: contacts.get(String(item.player_id)) || null }));
    return res.json({ suggestions });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось подобрать друзей для приглашения' });
  }
});

router.put('/profiles/:playerId/referrer', requireOrganizerAuth, async (req, res) => {
  try {
    const raw = req.body?.inviter_player_id;
    const inviterPlayerId = raw == null || String(raw).trim() === '' ? null : String(raw).trim();
    const referrer = await setHistoricalPlayerReferrer(req.db, String(req.params.playerId), inviterPlayerId);
    return res.json({ success: true, referrer });
  } catch (error: any) {
    return res.status(400).json({ error: error?.message || 'Не удалось сохранить клубную связь' });
  }
});

router.get('/profiles/:playerId/invitation-context', async (req, res) => {
  const viewerId = requirePlayerViewer(req, res);
  if (!viewerId) return;
  try {
    const recipientPlayerId = String(req.params.playerId);
    const context = await getHardenedEveningInvitationContext(req.db, viewerId, recipientPlayerId);
    const contacts = await loadDirectContacts(req.db, [recipientPlayerId]);
    return res.json({ ...context, direct_contact: contacts.get(recipientPlayerId) || null });
  } catch (error: any) {
    return res.status(400).json({ error: error?.message || 'Не удалось проверить приглашение' });
  }
});

router.post('/profiles/:playerId/invitations', async (req, res) => {
  const viewerId = requirePlayerViewer(req, res);
  if (!viewerId) return;
  try {
    const recipientPlayerId = String(req.params.playerId);
    const eveningId = String(req.body?.evening_id || '').trim();
    if (!eveningId) return res.status(400).json({ error: 'Выбери игровой вечер' });
    const result = await createHardenedEveningInvitation(req.db, viewerId, recipientPlayerId, eveningId);
    return res.status(result.created ? 201 : 200).json(result);
  } catch (error: any) {
    return res.status(400).json({ error: error?.message || 'Не удалось отправить приглашение' });
  }
});

router.get('/evening-invitations/inbox', async (req, res) => {
  const viewerId = requirePlayerViewer(req, res);
  if (!viewerId) return;
  try {
    return res.json({ invitations: await listIncomingEveningInvitations(req.db, viewerId) });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось загрузить приглашения' });
  }
});

router.post('/evening-invitations/:invitationId/respond', async (req, res) => {
  const viewerId = requirePlayerViewer(req, res);
  if (!viewerId) return;
  try {
    const action = String(req.body?.action || '') as 'open' | 'accept' | 'decline' | 'ignore';
    if (!['open', 'accept', 'decline', 'ignore'].includes(action)) return res.status(400).json({ error: 'Неизвестное действие' });
    return res.json(await respondToEveningInvitation(req.db, viewerId, String(req.params.invitationId), action));
  } catch (error: any) {
    return res.status(400).json({ error: error?.message || 'Не удалось обработать приглашение' });
  }
});

router.patch('/profiles/:playerId/awards/pins', async (req, res) => {
  const viewerId = requirePlayerViewer(req, res);
  if (!viewerId) return;
  const playerId = String(req.params.playerId);
  if (viewerId !== playerId) return res.status(403).json({ error: 'Закреплять награды можно только в своём профиле' });
  try {
    const awardIds = Array.isArray(req.body?.award_ids) ? req.body.award_ids.map(String) : [];
    const awards = await setPinnedVerifiedAwards(req.db, playerId, awardIds);
    return res.json({ success: true, awards });
  } catch (error: any) {
    return res.status(400).json({ error: error?.message || 'Не удалось закрепить награды' });
  }
});

router.post('/profiles/:playerId/milestones', requireOrganizerAuth, async (req, res) => {
  try {
    const milestone = await createVerifiedClubMilestone(req.db, String(req.params.playerId), req.body, 'organizer');
    return res.status(201).json({ milestone });
  } catch (error: any) {
    return res.status(400).json({ error: error?.message || 'Не удалось добавить этап клубной истории' });
  }
});

export default router;
