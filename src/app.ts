import { runCrmAutomationsAfterWrite } from './server/services/crmAutomationService.ts';
import { getWelcomeSiteUrl } from './server/runtimeConfig.ts';
import { ensurePublicationDeliverySchema, importLegacyPublicationHolds } from './server/services/publicationDeliveryService.ts';
import express from 'express';
import { productionStatic } from './server/http/productionStatic.ts';
import cookieParser from 'cookie-parser';
import { cookieCsrfProtection } from './server/middleware/cookieCsrfProtection.ts';
import helmet from 'helmet';
import path from 'path';
import { DatabaseWrapper, getDb, getIsolatedTestDb } from './db/index.ts';
import { ensureAdminDataSchema } from './db/ensureAdminDataSchema.ts';
import { ensureEveningAnnouncementTrackingSchema } from './server/services/eveningAnnouncementTrackingService.ts';
import { ensureUiUsageSchema } from './server/services/uiUsageService.ts';
import { ensureClubOperationsSchema } from './db/ensureClubOperationsSchema.ts';
import { ensureCanonicalEveningParticipantState } from './db/ensureCanonicalEveningParticipantState.ts';
import { ensureCommerceSchema } from './db/ensureCommerceSchema.ts';
import { ensureCustomEventsSchema } from './db/ensureCustomEventsSchema.ts';
import { ensureEloSeedSchema } from './db/ensureEloSeedSchema.ts';
import { ensureEveningSlotsSchema } from './db/ensureEveningSlotsSchema.ts';
import { applyDec18EveningRepair } from './db/applyDec18EveningRepair.ts';
import { ensureInviteAudienceSchema } from './db/ensureInviteAudienceSchema.ts';
import { ensureJudgeAuthoritySchema } from './db/ensureJudgeAuthoritySchema.ts';
import { ensureLegacyRegularWaiverProtection } from './db/ensureLegacyRegularWaiverProtection.ts';
import { ensureJudgeMusicSchema } from './db/ensureJudgeMusicSchema.ts';
import { ensureGameRoleDealSchema } from './db/ensureGameRoleDealSchema.ts';
import { ensurePlayerBettingSchema } from './db/ensurePlayerBettingSchema.ts';
import { ensurePlayerConnectionsSchema } from './db/ensurePlayerConnectionsSchema.ts';
import { ensurePlayerShopSchema } from './db/ensurePlayerShopSchema.ts';
import { ensureRatingPeriodsSchema } from './db/ensureRatingPeriodsSchema.ts';
import { ensureTelegramDirectMessageSchema } from './db/ensureTelegramDirectMessageSchema.ts';
import { ensureTelegramPublishingSchema } from './db/ensureTelegramPublishingSchema.ts';
import { ensureTournamentDistanceSchema } from './db/ensureTournamentDistanceSchema.ts';
import { ensureTournamentGameTokenSchema } from './db/ensureTournamentGameTokenSchema.ts';
import { ensureVkIntegrationSchema } from './db/ensureVkIntegrationSchema.ts';
import { ensureVkJoinSchema } from './db/ensureVkJoinSchema.ts';
import { ensureVkPersonalMessageSchema } from './db/ensureVkPersonalMessageSchema.ts';
import { ensureNoviceSystemSchema } from './db/ensureNoviceSystemSchema.ts';
import { ensureObsRemoteSchema } from './db/ensureObsRemoteSchema.ts';
import { ensurePokerRuntimeSchema } from './db/ensurePokerRuntimeSchema.ts';
import { ensurePokerInviteSchema } from './db/ensurePokerInviteSchema.ts';
import { ensurePokerTournamentSchema } from './db/ensurePokerTournamentSchema.ts';
import { ensurePokerChatSchema } from './db/ensurePokerChatSchema.ts';
import { applyBogdanaFinalCorrection } from './db/applyBogdanaFinalCorrection.ts';
import { applyGunTownCupRename } from './db/applyGunTownCupRename.ts';
import { applyBogdanaTournamentStaff, applyUnifiedTournamentFlowMigration } from './db/applyUnifiedTournamentFlowMigration.ts';
import { isTestEnvironmentRequest, parseUserSession, requireOrganizerAuth } from './server/auth.ts';
import { slowQueriesSnapshot } from './lib/performanceProbe.ts';
import { captureCpuProfile } from './server/services/cpuProfileService.ts';

import authRoutes from './server/routes/authRoutes.ts';
import playerClaimRoutes from './server/routes/playerClaimRoutes.ts';
import testEnvironmentRoutes from './server/routes/testEnvironmentRoutes.ts';
import playerJudgingRoutes from './server/routes/playerJudgingRoutes.ts';
import playerJudgeMusicRoutes from './server/routes/playerJudgeMusicRoutes.ts';
import musicLibraryRoutes from './server/routes/musicLibraryRoutes.ts';
import dailyWordRoutes from './server/routes/dailyWordRoutes.ts';
import dailySudokuRoutes from './server/routes/dailySudokuRoutes.ts';
import drawingTelephoneRoutes from './server/routes/drawingTelephoneRoutes.ts';
import { organizerSantaRouter, playerSantaRouter } from './server/routes/secretSantaRoutes.ts';
import playerCurseRoutes from './server/routes/playerCurseRoutes.ts';
import { birthdayPostRouter, organizerGiftRouter, playerGiftRouter } from './server/routes/giftCollectionRoutes.ts';
import pokerRoutes from './server/routes/pokerRoutes.ts';
import clocktowerRoutes from './server/routes/clocktowerRoutes.ts';
import { ensureClocktowerSchema } from './db/ensureClocktowerSchema.ts';
import pokerTournamentRoutes from './server/routes/pokerTournamentRoutes.ts';
import playerSelfRoutes from './server/routes/playerSelfRoutes.ts';
import playerLiveRoutes from './server/routes/playerLiveRoutes.ts';
import playerPulseRoutes from './server/routes/playerPulseRoutes.ts';
import playerStoriesRoutes from './server/routes/playerStoriesRoutes.ts';
import playerEveningVotingRoutes from './server/routes/playerEveningVotingRoutes.ts';
import playerProgressionRoutes from './server/routes/playerProgressionRoutes.ts';
import playerProfileSettingsRoutes from './server/routes/playerProfileSettingsRoutes.ts';
import playerGameDetailRoutes from './server/routes/playerGameDetailRoutes.ts';
import playerRatingPeriodRoutes from './server/routes/playerRatingPeriodRoutes.ts';
import playerEconomyRoutes from './server/routes/playerEconomyRoutes.ts';
import playerBettingRoutes from './server/routes/playerBettingRoutes.ts';
import playerPaymentRoutes from './server/routes/playerPaymentRoutes.ts';
import { createRobokassaTestRoutes } from './server/routes/robokassaTestRoutes.ts';
import playerExperienceRoutes from './server/routes/playerExperienceRoutes.ts';
import playerInsightsRoutes from './server/routes/playerInsightsRoutes.ts';
import playerSplitVoteProgressRoutes from './server/routes/playerSplitVoteProgressRoutes.ts';
import learningProgressRoutes from './server/routes/learningProgressRoutes.ts';
import playerLearningActivityRoutes from './server/routes/playerLearningActivityRoutes.ts';
import anonymousTestamentRoutes from './server/routes/anonymousTestamentRoutes.ts';
import playerReplayRoutes from './server/routes/playerReplayRoutes.ts';
import playerSpeechRecordingRoutes from './server/routes/playerSpeechRecordingRoutes.ts';
import playerEveningJourneyRoutes from './server/routes/playerEveningJourneyRoutes.ts';
import { playerRolePurchaseRoutes, adminRolePurchaseRoutes } from './server/routes/preGameRolePurchaseRoutes.ts';
import adminDataRoutes from './server/routes/adminDataRoutes.ts';
import projectBoardRoutes from './server/routes/projectBoardRoutes.ts';
import commerceAdminRoutes from './server/routes/commerceAdminRoutes.ts';
import organizerBettingRoutes from './server/routes/organizerBettingRoutes.ts';
import eveningsRoutes from './server/routes/eveningsRoutes.ts';
import eveningAnnouncementRoutes from './server/routes/eveningAnnouncementRoutes.ts';
import eveningStaffRoutes from './server/routes/eveningStaffRoutes.ts';
import participantRoutes from './server/routes/participantRoutes.ts';
import eloSeedAdminRoutes from './server/routes/eloSeedAdminRoutes.ts';
import playersRoutes from './server/routes/playersRoutes.ts';
import playerTokensRoutes from './server/routes/playerTokensRoutes.ts';
import ratingRoutes from './server/routes/ratingRoutes.ts';
import ratingPeriodRoutes from './server/routes/ratingPeriodRoutes.ts';
import ratingPeriodStandingsRoutes from './server/routes/ratingPeriodStandingsRoutes.ts';
import tasksRoutes from './server/routes/tasksRoutes.ts';
import analyticsRoutes from './server/routes/analyticsRoutes.ts';
import uiUsageRoutes from './server/routes/uiUsageRoutes.ts';
import whatsNewRoutes from './server/routes/whatsNewRoutes.ts';
import botFaqRoutes from './server/routes/botFaqRoutes.ts';
import { curatorTaskOrganizerRoutes, curatorTaskPlayerRoutes } from './server/routes/curatorTaskRoutes.ts';
import presenceRoutes from './server/routes/presenceRoutes.ts';
import gamesRoutes from './server/routes/gamesRoutes.ts';
import crmRoutes from './server/routes/crmRoutes.ts';
import developerTestModeRoutes from './server/routes/developerTestModeRoutes.ts';
import developerReadRoutes from './server/routes/developerReadRoutes.ts';
import clubDigestRoutes from './server/routes/clubDigestRoutes.ts';
import developerOpsRoutes from './server/routes/developerOpsRoutes.ts';
import tableScoutingRoutes from './server/routes/tableScoutingRoutes.ts';
import { screenInvalidationMiddleware, startScreenPrecomputeWorker } from './server/services/screenPrecomputeService.ts';
import publicRoutes from './server/routes/publicRoutes.ts';
import welcomeRoutes from './server/routes/welcomeRoutes.ts';
import { resolveEveningShortCode } from './server/services/announcementShortLinks.ts';
import { loadAnnouncementPhoto } from './server/services/announcementPhotoService.ts';
import announcementPhotoRoutes from './server/routes/announcementPhotoRoutes.ts';
import eveningPriceSettingsRoutes from './server/routes/eveningPriceSettingsRoutes.ts';
import vipProbabilityRulesRoutes from './server/routes/vipProbabilityRulesRoutes.ts';
import postTemplateRoutes from './server/routes/postTemplateRoutes.ts';
import siteContentRoutes from './server/routes/siteContentRoutes.ts';
import gameScheduleRoutes from './server/routes/gameScheduleRoutes.ts';
import publicLiveRoutes from './server/routes/publicLiveRoutes.ts';
import { liveBroadcastGameRoutes, liveBroadcastPublicRoutes } from './server/routes/liveBroadcastRoutes.ts';
import { tableDisplayGameRoutes, tableDisplayPublicRoutes } from './server/routes/tableDisplayRoutes.ts';
import liveGameCheckpointRoutes from './server/routes/liveGameCheckpointRoutes.ts';
import { obsRemoteBridgeRoutes, obsRemoteOrganizerRoutes } from './server/routes/obsRemoteRoutes.ts';
import flexibleTournamentResultsRoutes from './server/routes/flexibleTournamentResultsRoutes.ts';
import judgeAuthorityAdminRoutes from './server/routes/judgeAuthorityAdminRoutes.ts';
import tournamentTelegramRoutes from './server/routes/tournamentTelegramRoutes.ts';
import tournamentSeatingShareRoutes, { tournamentSeatingPublicRoutes } from './server/routes/tournamentSeatingShareRoutes.ts';
import tournamentsRoutes from './server/routes/tournamentsRoutes.ts';
import protocolImportsRoutes from './server/routes/protocolImportsRoutes.ts';
import tournamentProtocolRoutes from './server/routes/tournamentProtocolRoutes.ts';
import tournamentAwardsRoutes from './server/routes/tournamentAwardsRoutes.ts';
import botRoutes from './server/routes/botRoutes.ts';
import botAnnouncementRoutes from './server/routes/botAnnouncementRoutes.ts';
import botTelegramRoutes from './server/routes/botTelegramRoutes.ts';
import botOrganizerAlertsRoutes from './server/routes/botOrganizerAlertsRoutes.ts';
import telegramSettingsRoutes from './server/routes/telegramSettingsRoutes.ts';
import systemStatusRoutes from './server/routes/systemStatusRoutes.ts';
import customEventRoutes from './server/routes/customEventRoutes.ts';
import { noviceOrganizerRoutes, novicePlayerRoutes } from './server/routes/noviceRoutes.ts';
import { performanceMiddleware, startPerformanceWatchdog } from './server/services/performanceWatchdog.ts';
import runtimeHealthRoutes from './server/routes/runtimeHealthRoutes.ts';
import integrationRoutes from './server/routes/integrationRoutes.ts';
import vkPlayerStartRouter from './server/services/vkPlayerStartRouter.ts';
import vkJoinStartRouter from './server/services/vkJoinStartRouter.ts';
import vkJoinRegistrationCallbackRouter from './server/services/vkJoinRegistrationCallbackRouter.ts';
import vkJoinRespondRouter from './server/services/vkJoinRespondRouter.ts';
import vkJoinStateRouter from './server/services/vkJoinStateRouter.ts';
import vkDirectIntegrationRouter from './server/services/vkDirectIntegrationRouter.ts';
import { reconcileAllPlayerAchievements } from './server/services/playerAchievementsService.ts';
import { reconcileAllBettingPools } from './server/services/bettingPoolService.ts';
import { startPersonalTelegramNotificationWorker } from './server/services/personalTelegramNotificationService.ts';
import { startPokerTournamentWorker } from './server/services/pokerTournamentService.ts';
import { startTelegramMessageOutboxWorker } from './server/services/telegramMessageOutboxService.ts';
import { reconcileTokenOpeningBalances } from './server/services/tokenLedgerService.ts';
import { reconcileAllTournamentGameTokenSettlements } from './server/services/tournamentGameTokenSettlementService.ts';
import { startTelegramSyncOutboxWorker } from './server/services/telegramSyncOutboxService.ts';
import { startWeeklyEveningAutomationWorker } from './server/services/weeklyEveningAutomationService.ts';
import { logStartupMutationRegistry } from './server/startupMutationRegistry.ts';
import { startVkMessageOutboxWorker } from './server/services/vkMessageOutboxService.ts';
import { ensurePlayerProfileMergeSchema } from './db/ensurePlayerProfileMergeSchema.ts';
import { applyEloScaleMigration } from './server/dataMigrations/applyEloScaleMigration.ts';
import { applyEloTableLevelMigration } from './server/dataMigrations/applyEloTableLevelMigration.ts';
import { applyGuestGamesStatsExclusion } from './server/dataMigrations/applyGuestGamesStatsExclusion.ts';
import { applyOwnerNoScoringTags } from './server/dataMigrations/applyOwnerNoScoringTags.ts';
import { moveReplayFramesOutOfProtocols } from './server/dataMigrations/moveReplayFramesOutOfProtocols.ts';
import { completeGame20AfterOwnerFix } from './server/dataMigrations/completeGame20AfterOwnerFix.ts';
import { completeGame17Draft } from './server/dataMigrations/completeGame17Draft.ts';
import { applyPlayerStarterTokenGrant } from './server/dataMigrations/applyPlayerStarterTokenGrant.ts';

export async function createApp(customDb?: DatabaseWrapper) {
  const app = express();
  app.set('trust proxy', 1);

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(express.json({ limit: '2mb' }));
  app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err && (err.status === 413 || err.type === 'entity.too.large' || err.code === 'LIMIT_FILE_SIZE')) {
      return res.status(413).json({ error: 'Размер резервной копии превышает допустимый лимит (2 MB)' });
    }
    next(err);
  });
  app.use(cookieParser());
  app.use(cookieCsrfProtection);
  app.use(performanceMiddleware);
  startPerformanceWatchdog();

  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));

  const db = customDb || (await getDb());
  // ResultURL is public and cookie-independent, but always writes to the isolated test DB.
  app.use('/api/payments/robokassa', createRobokassaTestRoutes(async () => {
    const testDb = await getIsolatedTestDb();
    if (testDb.dbPath === db.dbPath) throw new Error('Payment test database must be isolated');
    return testDb;
  }));
  logStartupMutationRegistry();
  await ensureInviteAudienceSchema(db);
  await ensureJudgeAuthoritySchema(db);
  // Mounted evening routes read evening_slot_settings directly. Ensure the slot
  // schema during startup so a fresh/legacy DB can serve CRM GETs immediately and
  // a PATCH can never mutate successfully only to fail while reading price_per_game.
  await ensureEveningSlotsSchema(db);
  await ensureEveningAnnouncementTrackingSchema(db);
  await ensureUiUsageSchema(db);
  // Protect historical waived rows before the original CRM-PAY-003 migration can
  // recalculate them. This must precede ensureClubOperationsSchema, which runs v1.
  await ensureLegacyRegularWaiverProtection(db);
  await ensureClubOperationsSchema(db);
  await ensureCanonicalEveningParticipantState(db);
  await ensureJudgeMusicSchema(db);
  await ensureGameRoleDealSchema(db);
  await ensureEloSeedSchema(db);
  await ensurePlayerShopSchema(db);
  await ensureCommerceSchema(db);
  await ensurePlayerBettingSchema(db);
  await ensurePlayerConnectionsSchema(db);
  await ensureRatingPeriodsSchema(db);
  await ensureTournamentDistanceSchema(db);
  await ensureTournamentGameTokenSchema(db);
  await ensureAdminDataSchema(db);
  await ensureTelegramPublishingSchema(db);
  await ensureTelegramDirectMessageSchema(db);
  await ensureVkIntegrationSchema(db);
  await ensureVkJoinSchema(db);
  await ensureVkPersonalMessageSchema(db);
  await ensureNoviceSystemSchema(db);
  await ensureCustomEventsSchema(db);
  await ensureObsRemoteSchema(db);
  await ensurePokerRuntimeSchema(db);
  await ensurePokerInviteSchema(db);
  await ensureClocktowerSchema(db);
  await ensurePokerTournamentSchema(db);
  await ensurePokerChatSchema(db);
  await ensurePublicationDeliverySchema(db);
  await importLegacyPublicationHolds(db);
  await ensurePlayerProfileMergeSchema(db);
  // One-time ×5 Elo scale switch; in-memory test databases keep the ratings their tests insert.
  if (db.dbPath !== ':memory:') {
    try { await applyEloScaleMigration(db); } catch (error) { console.error('[ELO] ×5 scale switch failed:', error); }
    // The replay frames leave the protocols for their own table (owner, 2026-10-27), so the rebuilds below read light protocols.
    try { await moveReplayFramesOutOfProtocols(db); } catch (error) { console.error('[REPLAY] Moving replay frames out of protocols failed:', error); }
    // The owner's «без оценок» tags first, so the one-time Elo rebuild below already uses them.
    try { await applyOwnerNoScoringTags(db); } catch (error) { console.error('[ELO] Owner no-scoring tags failed:', error); }
    try { await applyEloTableLevelMigration(db); } catch (error) { console.error('[ELO] Table-level rebuild failed:', error); }
    // Games with a guest or a novice count for nobody from 20 November on (owner, 2026-11-22).
    try { console.info('[STATS] guest games:', JSON.stringify(await applyGuestGamesStatsExclusion(db))); } catch (error) { console.error('[STATS] guest games exclusion failed:', error); }
    // Game №20: the misses, the stale note and the completion the owner asked for after fixing the split (2026-10-27).
    try { console.info('[DATA CORRECTION] game №20:', JSON.stringify(await completeGame20AfterOwnerFix(db))); } catch (error) { console.error('[DATA CORRECTION] game №20 failed (nothing changed):', error); }
    // Game №17: a reopened draft left unfinished; the owner: «Завершить как есть» (2026-10-27).
    try { console.info('[DATA CORRECTION] game №17:', JSON.stringify(await completeGame17Draft(db))); } catch (error) { console.error('[DATA CORRECTION] game №17 failed (nothing changed):', error); }
  }
  try { await applyBogdanaFinalCorrection(db); } catch (error) { console.error('[DATA CORRECTION] Bogdana final result correction failed:', error); }
  // One tournament format for everybody and the forced judge/organizer of Bogdan's tournaments (owner, 2026-10-06): a file snapshot
  // is taken first and every changed value is kept in migration_history; both run before the token and achievement reconciliation below.
  if (db.dbPath !== ':memory:') {
    try { await applyUnifiedTournamentFlowMigration(db); } catch (error) { console.error('[TOURNAMENTS] Unified format migration failed (nothing changed):', error); }
    try { await applyBogdanaTournamentStaff(db); } catch (error) { console.error('[TOURNAMENTS] Bogdan judge/organizer update failed (nothing changed):', error); }
    try { await applyGunTownCupRename(db); } catch (error) { console.error('[TOURNAMENTS] Gun Town Cup titles failed (nothing changed):', error); }
  }
  const isTest = Boolean(process.env.VITEST) || process.env.NODE_ENV === 'test';
  const isBrowserE2E = process.env.PLAYWRIGHT_E2E === '1';

  if (!isTest && !isBrowserE2E && db.dbPath === '/data/mafia_crm.sqlite') {
    try {
      console.info('[DATA CORRECTION] Dec 18 evening:', await applyDec18EveningRepair(db));
    } catch (error) {
      console.error('[DATA CORRECTION] Dec 18 evening failed (nothing changed):', error);
    }
  }
  if (!isTest) {
    startTelegramSyncOutboxWorker(db);
    startWeeklyEveningAutomationWorker(db);
    startTelegramMessageOutboxWorker(db);
    startPersonalTelegramNotificationWorker(db);
    startVkMessageOutboxWorker(db);
    startPokerTournamentWorker(db);
    startScreenPrecomputeWorker(db);
    // Rebuild missed task projections after a restart; failures retry without blocking startup.
    void runCrmAutomationsAfterWrite(db);
  }
  try { await reconcileTokenOpeningBalances(db); } catch (error) { console.error('[TOKENS] Opening-balance reconciliation failed:', error); }
  if (!isTest && db.dbPath !== ':memory:') {
    try { await applyPlayerStarterTokenGrant(db); } catch (error) { console.error('[TOKENS] Starter grant migration failed:', error); }
  }
  try { await reconcileAllTournamentGameTokenSettlements(db); } catch (error) { console.error('[TOKENS] Tournament settlement backfill failed:', error); }
  try { await reconcileAllBettingPools(db); } catch (error) { console.error('[BETS] Betting reconciliation failed:', error); }
  try { await reconcileAllPlayerAchievements(db); } catch (error) { console.error('[ACHIEVEMENTS] Backfill reconciliation failed:', error); }
  app.use(async (req, _res, next) => {
    try {
      req.db = isTestEnvironmentRequest(req) ? await getIsolatedTestDb() : db;
      next();
    } catch (error) {
      next(error);
    }
  });
  app.use('/api', screenInvalidationMiddleware);

  app.use('/api/health', runtimeHealthRoutes);

  // Short evening link from announcement posts: /e/<first characters of the evening id>.
  app.get('/e/:code', async (req, res) => {
    try {
      const eveningId = await resolveEveningShortCode(req.db, String(req.params.code || ''));
      res.redirect(302, eveningId ? `/join/${encodeURIComponent(eveningId)}?source=vk_entry` : '/');
    } catch {
      res.redirect(302, '/');
    }
  });

  // The welcome page lives on the club's site (owner, 2026-11-11): old links and the bot send people there, with where they came from.
  app.get('/welcome', (req, res, next) => {
    const site = getWelcomeSiteUrl();
    if (!site) return next();
    const src = ['vk', 'telegram', 'friend'].includes(String(req.query.src || '')) ? String(req.query.src) : '';
    const ref = String(req.query.ref || '').slice(0, 60);
    const query = new URLSearchParams({ ...(src ? { src } : {}), ...(ref ? { ref } : {}) }).toString();
    return res.redirect(302, `${site}${query ? `?${query}` : ''}#join`);
  });

  // Club photos above announcements: public, because Telegram fetches them for the post preview.
  app.get('/announce-photo/:file', async (req, res) => {
    try {
      const id = String(req.params.file || '').replace(/\.jpg$/, '');
      const photo = /^[0-9a-f-]{36}$/.test(id) ? await loadAnnouncementPhoto(req.db, id) : null;
      if (!photo) return res.status(404).end();
      res.setHeader('Content-Type', photo.mime);
      // The club's site shows these photos at the top of its page (helmet would otherwise keep them to this address).
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.send(Buffer.from(photo.bytes));
    } catch {
      return res.status(404).end();
    }
  });

  app.use(parseUserSession);
  // Slow SQLite statements by text: organizers only, the open /api/health/performance keeps aggregates without SQL.
  app.get('/api/health/performance/queries', requireOrganizerAuth, (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ checked_at: new Date().toISOString(), slow_queries: slowQueriesSnapshot() });
  });
  // A CPU profile of the next N seconds (5–90), summarised: what holds the event loop during the stalls. Organizers only.
  app.get('/api/health/performance/profile', requireOrganizerAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const seconds = Math.max(5, Math.min(90, Number(req.query.seconds) || 65));
    try {
      res.json({ checked_at: new Date().toISOString(), seconds, profile: await captureCpuProfile(seconds) });
    } catch (error: any) {
      res.status(error?.message === 'profile_running' ? 409 : 500).json({ error: error?.message === 'profile_running' ? 'Профиль уже снимается' : 'Не удалось снять профиль' });
    }
  });

  app.use('/api/test-environment', testEnvironmentRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/auth', playerClaimRoutes);
  app.use('/api/player/curator-tasks', curatorTaskPlayerRoutes);
  app.use('/api/player', playerJudgingRoutes);
  app.use('/api/player', playerJudgeMusicRoutes);
  app.use('/api/player', musicLibraryRoutes);
  app.use('/api/player', dailyWordRoutes);
  app.use('/api/player', dailySudokuRoutes);
  app.use('/api/player', drawingTelephoneRoutes);
  app.use('/api/player', playerSantaRouter);
  app.use('/api/crm', organizerSantaRouter);
  app.use('/api/crm', playerCurseRoutes);
  app.use('/api/player/gift-collections', playerGiftRouter);
  app.use('/api/gift-collections', organizerGiftRouter);
  app.use('/api/birthday-posts', birthdayPostRouter);
  app.use('/api/player', pokerRoutes);
  app.use('/api/player', clocktowerRoutes);
  app.use('/api/player', pokerTournamentRoutes);
  app.use('/api/player', playerSelfRoutes);
  app.use('/api/player', playerLiveRoutes);
  app.use('/api/player', playerPulseRoutes);
  app.use('/api/player', playerStoriesRoutes);
  app.use('/api/player', playerEveningVotingRoutes);
  app.use('/api/player', playerProgressionRoutes);
  app.use('/api/player', playerProfileSettingsRoutes);
  app.use('/api/player', playerGameDetailRoutes);
  app.use('/api/player', playerRatingPeriodRoutes);
  app.use('/api/player', playerEconomyRoutes);
  app.use('/api/player', playerBettingRoutes);
  app.use('/api/player', playerPaymentRoutes);
  app.use('/api/player', playerExperienceRoutes);
  app.use('/api/player', playerInsightsRoutes);
  app.use('/api/player', playerSplitVoteProgressRoutes);
  app.use('/api/player', playerLearningActivityRoutes);
  // The public practice goes first: learningProgressRoutes answers everything under /api/learning for the organizer only.
  app.use('/api/learning', anonymousTestamentRoutes);
  app.use('/api/learning', learningProgressRoutes);
  app.use('/api/player', playerReplayRoutes);
  app.use('/api/player/speech-recordings', playerSpeechRecordingRoutes);
  app.use('/api/player', playerEveningJourneyRoutes);
  app.use('/api/player', playerRolePurchaseRoutes);
  app.use('/api/admin', adminRolePurchaseRoutes);
  app.use('/api/player', novicePlayerRoutes);
  app.use('/api/admin-data', adminDataRoutes);
  app.use('/api/project-board', projectBoardRoutes);
  app.use('/api/commerce', commerceAdminRoutes);
  app.use('/api/telegram-settings', telegramSettingsRoutes);
  app.use('/api/announcement-photos', announcementPhotoRoutes);
  app.use('/api/post-templates', postTemplateRoutes);
  app.use('/api/site-content', siteContentRoutes);
  app.use('/api/game-schedule', gameScheduleRoutes);
  app.use('/api/evening-prices', eveningPriceSettingsRoutes);
  app.use('/api/admin/vip-probability-rules', vipProbabilityRulesRoutes);
  app.use('/api/club-digest', clubDigestRoutes);
  app.use('/api/system-status', systemStatusRoutes);
  app.use('/api/obs-remote', obsRemoteOrganizerRoutes);
  app.use('/api/custom-events', customEventRoutes);
  app.use('/api/integrations', vkPlayerStartRouter);
  app.use('/api/integrations', vkJoinRegistrationCallbackRouter);
  app.use('/api/integrations', vkDirectIntegrationRouter);
  app.use('/api/integrations', integrationRoutes);
  app.use('/api/rating', ratingRoutes);
  app.use('/api/rating-periods', ratingPeriodStandingsRoutes);
  app.use('/api/rating-periods', ratingPeriodRoutes);
  app.use('/api/crm/test-mode', developerTestModeRoutes);
  app.use('/api/crm', crmRoutes);
  app.use('/api/crm', tableScoutingRoutes);
  app.use('/api/novice', noviceOrganizerRoutes);
  app.use('/api/public', welcomeRoutes);
  app.use('/api/public', vkJoinStartRouter);
  app.use('/api/public', vkJoinRespondRouter);
  app.use('/api/public', vkJoinStateRouter);
  app.use('/api/public', liveBroadcastPublicRoutes);
  app.use('/api/public', tableDisplayPublicRoutes);
  app.use('/api/public', tournamentSeatingPublicRoutes);
  app.use('/api/public/obs-bridge', obsRemoteBridgeRoutes);
  app.use('/api/public', publicLiveRoutes);
  app.use('/api/public', publicRoutes);
  app.use('/api/evenings', eveningAnnouncementRoutes);
  app.use('/api/evenings', eveningStaffRoutes);
  app.use('/api/evenings', eveningsRoutes);
  app.use('/api/participant', participantRoutes);
  app.use('/api/evening-participants', participantRoutes);
  app.use('/api/players', eloSeedAdminRoutes);
  app.use('/api/players', playerTokensRoutes);
  app.use('/api/players', playersRoutes);
  app.use('/api/tasks', tasksRoutes);
  app.use('/api/analytics', analyticsRoutes);
  app.use('/api/ui-events', uiUsageRoutes);
  app.use('/api/whats-new', whatsNewRoutes);
  app.use('/api/bot-faq', botFaqRoutes);
  app.use('/api/curator-tasks', curatorTaskOrganizerRoutes);
  app.use('/api/presence', presenceRoutes);
  app.post('/api/games', requireOrganizerAuth, (_req, res) => {
    res.status(410).json({ error: 'Legacy game creation route retired; use the evening/tournament protocol workflow' });
  });
  app.use('/api/games', organizerBettingRoutes);
  app.use('/api/games', liveBroadcastGameRoutes);
  app.use('/api/games', tableDisplayGameRoutes);
  app.use('/api/live-checkpoints', liveGameCheckpointRoutes);
  app.use('/api/games', gamesRoutes);
  app.use('/api/tournaments', tournamentSeatingShareRoutes);
  app.use('/api/tournaments', tournamentTelegramRoutes);
  app.use('/api/tournaments', judgeAuthorityAdminRoutes);
  app.use('/api/tournaments', flexibleTournamentResultsRoutes);
  app.use('/api/tournaments', tournamentsRoutes);
  app.use('/api/tournaments', protocolImportsRoutes);
  app.use('/api/tournaments', tournamentProtocolRoutes);
  app.use('/api/tournaments', tournamentAwardsRoutes);
  app.use('/api/bot', botRoutes);
  app.use('/api/bot', botAnnouncementRoutes);
  app.use('/api/bot', botTelegramRoutes);
  app.use('/api/bot', botOrganizerAlertsRoutes);

  // These routes are intentionally outside /api: read-only diagnostics and
  // narrowly scoped developer actions, protected by separate environment keys.
  app.use('/__developer-read', developerReadRoutes);
  app.use('/__developer', developerOpsRoutes);

  app.use('/api/{*splat}', (_req, res) => res.status(404).json({ error: 'API endpoint not found' }));
  app.use('/api/{*splat}', (err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[API] Unhandled error:', err);
    if (res.headersSent) return;
    res.status(err?.status || 500).json({ error: err?.message || 'Internal server error' });
  });

  const isProduction = process.env.NODE_ENV === 'production';
  const distPath = path.resolve(process.cwd(), 'dist');
  if (isProduction) {
    app.use(productionStatic(distPath));
    app.get('/{*splat}', (_req, res) => res.sendFile(path.join(distPath, 'index.html')));
  } else if (!isTest || isBrowserE2E) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  }
  return app;
}
