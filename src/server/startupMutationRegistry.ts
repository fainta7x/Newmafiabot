export type StartupMutationKind =
  | 'schema'
  | 'compatibility'
  | 'data_migration'
  | 'historical_correction'
  | 'continuous_reconciliation'
  | 'worker';

export type StartupMutationEntry = {
  order: number;
  name: string;
  kind: StartupMutationKind;
  idempotency: string;
  notes?: string;
};

export const STARTUP_MUTATION_REGISTRY: StartupMutationEntry[] = [
  { order: 10, name: 'ensureInviteAudienceSchema', kind: 'schema', idempotency: 'CREATE/ALTER IF needed' },
  { order: 20, name: 'ensureJudgeAuthoritySchema', kind: 'schema', idempotency: 'CREATE/ALTER IF needed', notes: 'one-time app_data_migrations marker adds the «Турниры» mark to old «Рейтинг и турниры» holders' },
  { order: 30, name: 'ensureEveningSlotsSchema', kind: 'schema', idempotency: 'CREATE/ALTER IF needed' },
  { order: 32, name: 'ensureEveningAnnouncementTrackingSchema', kind: 'compatibility', idempotency: 'CREATE/ALTER + INSERT OR IGNORE legacy delivery backfill', notes: 'initialized before analytics reads, never from the analytics GET path' },
  { order: 34, name: 'ensureUiUsageSchema', kind: 'schema', idempotency: 'CREATE/ALTER IF needed', notes: 'initialized before summary reads; retention stays on ingestion' },
  { order: 40, name: 'ensureLegacyRegularWaiverProtection', kind: 'compatibility', idempotency: 'guarded compatibility repair', notes: 'must precede club operations migration' },
  { order: 50, name: 'ensureClubOperationsSchema', kind: 'data_migration', idempotency: 'application migration markers + schema guards' },
  { order: 60, name: 'ensureCanonicalEveningParticipantState', kind: 'compatibility', idempotency: 'state reconciliation' },
  { order: 70, name: 'ensureJudgeMusicSchema', kind: 'schema', idempotency: 'CREATE/ALTER IF needed' },
  { order: 75, name: 'ensureGameRoleDealSchema', kind: 'data_migration', idempotency: 'CREATE TABLE/TRIGGER IF NOT EXISTS; the copy of club deals takes only a row newer than the key row', notes: 'game_role_deals by game key + copy of game_virtual_role_deals; the old table is kept (no longer written since stage D)' },
  { order: 80, name: 'ensureEloSeedSchema', kind: 'schema', idempotency: 'CREATE/ALTER IF needed' },
  { order: 90, name: 'ensurePlayerShopSchema', kind: 'schema', idempotency: 'CREATE/ALTER IF needed' },
  { order: 100, name: 'ensureCommerceSchema', kind: 'schema', idempotency: 'CREATE/ALTER IF needed' },
  { order: 110, name: 'ensurePlayerBettingSchema', kind: 'schema', idempotency: 'CREATE/ALTER IF needed' },
  { order: 120, name: 'ensurePlayerConnectionsSchema', kind: 'schema', idempotency: 'CREATE/ALTER IF needed' },
  { order: 130, name: 'ensureRatingPeriodsSchema', kind: 'schema', idempotency: 'CREATE/ALTER IF needed' },
  { order: 140, name: 'ensureTournamentDistanceSchema', kind: 'schema', idempotency: 'CREATE/ALTER IF needed' },
  { order: 150, name: 'ensureTournamentGameTokenSchema', kind: 'schema', idempotency: 'CREATE/ALTER IF needed' },
  { order: 160, name: 'ensureAdminDataSchema', kind: 'schema', idempotency: 'CREATE/ALTER IF needed' },
  { order: 170, name: 'ensureTelegramPublishingSchema', kind: 'schema', idempotency: 'CREATE/ALTER + trigger guards' },
  { order: 180, name: 'ensureTelegramDirectMessageSchema', kind: 'schema', idempotency: 'CREATE/ALTER IF needed' },
  { order: 190, name: 'ensureVkIntegrationSchema', kind: 'schema', idempotency: 'CREATE/ALTER IF needed' },
  { order: 200, name: 'ensureVkJoinSchema', kind: 'schema', idempotency: 'CREATE/ALTER IF needed' },
  { order: 210, name: 'ensureVkPersonalMessageSchema', kind: 'schema', idempotency: 'CREATE/ALTER IF needed' },
  { order: 215, name: 'ensureNoviceSystemSchema', kind: 'data_migration', idempotency: 'additive schema + one-time established-roster club-stage backfill' },
  { order: 217, name: 'ensureCustomEventsSchema', kind: 'schema', idempotency: 'CREATE TABLE/INDEX IF NOT EXISTS' },
  { order: 218, name: 'ensureObsRemoteSchema', kind: 'schema', idempotency: 'CREATE TABLE IF NOT EXISTS + singleton row' },
  { order: 219, name: 'importLegacyPublicationHolds', kind: 'compatibility', idempotency: 'additive attempts + once-per-source cutover marker', notes: 'holds old nonterminal public sends before workers; preserves sent/terminal club history and personal queues' },
  { order: 220, name: 'applyBogdanaFinalCorrection', kind: 'historical_correction', idempotency: 'migration_history durable completion marker + exact target lookup', notes: 'eligible for later removal after production marker verification' },
  { order: 222, name: 'applyUnifiedTournamentFlowMigration', kind: 'data_migration', idempotency: 'migration_history marker tournament_unified_flow_v1; file snapshot first; revert function keeps old values', notes: 'old-format tournaments become tournament evenings; skipped for in-memory databases' },
  { order: 224, name: 'applyBogdanaTournamentStaff', kind: 'historical_correction', idempotency: 'migration_history marker bogdana_tournament_staff_v1; exact nickname lookup, nothing changed when ambiguous', notes: 'judge Чагин, organizer Богданчик in tournaments of Bogdan; runs before token/achievement reconciliation' },
  { order: 226, name: 'applyGunTownCupRename', kind: 'historical_correction', idempotency: 'migration_history marker gun_town_cup_rename_v1; exact id + old title match, a title changed by hand is left alone; old titles kept for revertGunTownCupRename', notes: 'tournaments 2, 3, 4 of the Gun Town Cup (owner, 2026-11-13); eligible for later removal after production marker verification' },
  { order: 228, name: 'applyDec18EveningRepair', kind: 'historical_correction', idempotency: 'exact evening/game guards, verified backup and durable migration marker', notes: 'production only; preserves club game records, payments and corporate event' },
  { order: 230, name: 'startTelegramSyncOutboxWorker', kind: 'worker', idempotency: 'singleton in-process timer' },
  { order: 240, name: 'startWeeklyEveningAutomationWorker', kind: 'worker', idempotency: 'singleton in-process timer' },
  { order: 250, name: 'startTelegramMessageOutboxWorker', kind: 'worker', idempotency: 'singleton in-process timer' },
  { order: 260, name: 'startPersonalTelegramNotificationWorker', kind: 'worker', idempotency: 'singleton in-process timer' },
  { order: 265, name: 'startVkMessageOutboxWorker', kind: 'worker', idempotency: 'singleton in-process timer' },
  { order: 266, name: 'startPokerTournamentWorker', kind: 'worker', idempotency: 'singleton in-process timer; start/cancel guarded by status = registration' },
  { order: 267, name: 'runCrmAutomationsAfterWrite', kind: 'continuous_reconciliation', idempotency: 'task automation keys / INSERT OR IGNORE; failed projection retries' },
  { order: 270, name: 'reconcileTokenOpeningBalances', kind: 'continuous_reconciliation', idempotency: 'ledger uniqueness / source markers' },
  { order: 275, name: 'applyPlayerStarterTokenGrant', kind: 'data_migration', idempotency: 'migration_history marker + per-player token-ledger idempotency key', notes: 'adds 1,000 tokens once to every non-merged player after opening balances are reconciled' },
  { order: 280, name: 'reconcileAllTournamentGameTokenSettlements', kind: 'continuous_reconciliation', idempotency: 'settlement uniqueness' },
  { order: 290, name: 'reconcileAllBettingPools', kind: 'continuous_reconciliation', idempotency: 'pool/settlement state guards' },
  { order: 300, name: 'reconcileAllPlayerAchievements', kind: 'continuous_reconciliation', idempotency: 'achievement uniqueness/state guards' },
];

export function startupMutationSummary() {
  return STARTUP_MUTATION_REGISTRY.map(({ order, name, kind, idempotency, notes }) => ({
    order,
    name,
    kind,
    idempotency,
    ...(notes ? { notes } : {}),
  }));
}

export function logStartupMutationRegistry() {
  const summary = startupMutationSummary();
  console.info('[STARTUP MUTATIONS]', JSON.stringify({
    count: summary.length,
    operations: summary,
  }));
}
