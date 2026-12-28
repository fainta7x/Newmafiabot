import { randomUUID } from 'node:crypto';
import type { DatabaseWrapper } from '../../db/index.ts';
import { serializeTournamentRosterMutation } from './tournamentRosterMutationSerializer.ts';

type DeletionResult = { ok: true } | { ok: false; status: 404 | 409; error: string };
const conflict = (error: string): DeletionResult => ({ ok: false, status: 409, error });

/** Only mistaken/unplayed tournaments may be permanently removed. Preconditions and deletion share
 * one transaction; actual games, financial/award history and external communications are never erased.
 * Audit remains in tournament_evening_audit after deletion. Planned games/seats are normal FK children.
 */
export async function deleteUnplayedTournament(db: DatabaseWrapper, tournamentId: string, actorId: string | null): Promise<DeletionResult> {
  return serializeTournamentRosterMutation(db, () => db.transaction(async (tx) => {
    const tournament = await tx.get<any>('SELECT * FROM tournaments WHERE id = ?', [tournamentId]);
    if (!tournament) return { ok: false, status: 404, error: 'Турнир не найден' };
    if (!['draft', 'active', 'cancelled'].includes(String(tournament.status))) return conflict('Завершённый турнир или турнир на корректировке нельзя удалить.');
    const has = async (sql: string) => Boolean(await tx.get(sql, [tournamentId]));
    const exists = async (name: string) => Boolean(await tx.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", [name]));
    const hasPersonalDeliveries = await exists('personal_notification_deliveries');
    const hasClubPosts = await exists('club_result_posts');
    const hasPublicationDeliveries = await exists('publication_deliveries');
    const hasLiveCheckpoints = (await tx.all<{ name: string }>('PRAGMA table_info(live_game_checkpoints)')).some((column) => column.name === 'game_key');
    const gameIds = 'SELECT id FROM tournament_games WHERE tournament_id = ?';
    const gameKeys = "SELECT 'tournament:' || id FROM tournament_games WHERE tournament_id = ?";
    if (await has(`SELECT 1 FROM tournament_games WHERE tournament_id = ? AND (status <> 'planned' OR started_at IS NOT NULL OR completed_at IS NOT NULL OR winner_team IS NOT NULL OR draft_protocol_json IS NOT NULL OR protocol_import_id IS NOT NULL) LIMIT 1`)
      || await has(`SELECT 1 FROM tournament_game_protocols WHERE game_id IN (${gameIds}) LIMIT 1`)
      || await has(`SELECT 1 FROM tournament_game_player_results WHERE game_id IN (${gameIds}) LIMIT 1`)
      || await has(`SELECT 1 FROM tournament_game_best_moves WHERE game_id IN (${gameIds}) LIMIT 1`)
      || await has(`SELECT 1 FROM tournament_protocol_imports WHERE tournament_id = ? LIMIT 1`)
      || (hasLiveCheckpoints && await has(`SELECT 1 FROM live_game_checkpoints WHERE game_key IN (SELECT 'tournament:' || id FROM tournament_games WHERE tournament_id = ?) LIMIT 1`))) {
      return conflict('В турнире уже есть начатые игры, протоколы или результаты. Удаление недоступно.');
    }
    if (await has(`SELECT 1 FROM tournament_payment_claims WHERE tournament_id = ? AND (state <> 'unpaid' OR COALESCE(reported_amount_rub, 0) <> 0 OR COALESCE(confirmed_amount_rub, 0) <> 0 OR reported_at IS NOT NULL OR reviewed_at IS NOT NULL) LIMIT 1`)
      || await has(`SELECT 1 FROM tournament_game_token_settlements WHERE game_id IN (${gameIds}) LIMIT 1`)
      || await has(`SELECT 1 FROM payment_intents WHERE participant_id IN (SELECT id FROM tournament_participants WHERE tournament_id = ?) LIMIT 1`)
      || await has(`SELECT 1 FROM payment_intents WHERE participant_id IN (SELECT id FROM tournament_registrations WHERE tournament_id = ?) LIMIT 1`)
      || await has('SELECT 1 FROM player_verified_awards WHERE tournament_id = ? LIMIT 1')
      || await has('SELECT 1 FROM tournament_final_resolutions WHERE tournament_id = ? LIMIT 1')
      || await has('SELECT 1 FROM tournament_award_overrides WHERE tournament_id = ? LIMIT 1')) {
      return conflict('У турнира есть история оплат, жетонов, итогов или наград. Удаление недоступно.');
    }
    if (await has("SELECT 1 FROM telegram_dispatch_outbox WHERE kind = 'tournament' AND entity_id = ? LIMIT 1")) {
      return conflict('Идёт синхронизация турнира с Telegram. Дождитесь её завершения и повторите удаление.');
    }
    if (tournament.published_at || tournament.results_published_at
      || await has('SELECT 1 FROM tournament_telegram_publications WHERE tournament_id = ? LIMIT 1')
      || (hasClubPosts && await has("SELECT 1 FROM club_result_posts WHERE post_key = 'tournament-announce:' || ? LIMIT 1"))
      || (hasClubPosts && await has(`SELECT 1 FROM club_result_posts WHERE game_id IN (${gameIds}) LIMIT 1`))
      || (hasPublicationDeliveries && await has("SELECT 1 FROM publication_deliveries WHERE delivery_key = 'club:tournament-announce:' || ? LIMIT 1"))
      || (hasPublicationDeliveries && await has(`SELECT 1 FROM publication_deliveries WHERE delivery_key IN (SELECT 'club:tournament-game:' || id FROM tournament_games WHERE tournament_id = ?) LIMIT 1`))
      || await has("SELECT 1 FROM external_publications WHERE source_id = ? AND content_type LIKE '%tournament%' LIMIT 1")
      || (hasPersonalDeliveries && await has("SELECT 1 FROM personal_notification_deliveries WHERE entity_id = ? AND event_type LIKE 'tournament%' AND status IN ('queued','pending_channel') LIMIT 1"))
      || await has("SELECT 1 FROM telegram_message_outbox WHERE entity_id = ? AND event_type LIKE 'tournament%' LIMIT 1")
      || await has("SELECT 1 FROM vk_message_outbox WHERE entity_id = ? AND event_type LIKE 'tournament%' LIMIT 1")
      || (hasPersonalDeliveries && await has(`SELECT 1 FROM personal_notification_deliveries WHERE entity_id IN (${gameIds}) AND event_type LIKE 'tournament%' AND status IN ('queued','pending_channel') LIMIT 1`))
      || await has(`SELECT 1 FROM telegram_message_outbox WHERE entity_id IN (${gameIds}) AND event_type LIKE 'tournament%' LIMIT 1`)
      || await has(`SELECT 1 FROM vk_message_outbox WHERE entity_id IN (${gameIds}) AND event_type LIKE 'tournament%' LIMIT 1`)
      || (hasPersonalDeliveries && await has(`SELECT 1 FROM personal_notification_deliveries WHERE entity_id IN (${gameKeys}) AND status IN ('queued','pending_channel') LIMIT 1`))
      || await has(`SELECT 1 FROM telegram_message_outbox WHERE entity_id IN (${gameKeys}) LIMIT 1`)
      || await has(`SELECT 1 FROM vk_message_outbox WHERE entity_id IN (${gameKeys}) LIMIT 1`)) {
      return conflict('Турнир опубликован или по нему уже есть рассылка. Удаление недоступно: используйте отмену турнира.');
    }
    const counts = await tx.get<any>(`SELECT (SELECT COUNT(*) FROM tournament_registrations WHERE tournament_id = t.id) AS registrations, (SELECT COUNT(*) FROM tournament_participants WHERE tournament_id = t.id) AS participants, (SELECT COUNT(*) FROM tournament_games WHERE tournament_id = t.id) AS games FROM tournaments t WHERE t.id = ?`, [tournamentId]);
    // These two legacy/additive tables are not FK children; the audit has intentionally no FK.
    await tx.run('DELETE FROM tournament_payment_claims WHERE tournament_id = ?', [tournamentId]);
    await tx.run('DELETE FROM tournament_registrations WHERE tournament_id = ?', [tournamentId]);
    await tx.run('DELETE FROM tournaments WHERE id = ?', [tournamentId]);
    await tx.run(`INSERT INTO tournament_evening_audit (id,tournament_id,action,actor_type,actor_id,reason,payload_json,created_at)
      VALUES (?,?,'delete','organizer',?,NULL,?,?)`, [randomUUID(), tournamentId, actorId, JSON.stringify({ title: tournament.title, date: tournament.date, status: tournament.status, ...counts }), new Date().toISOString()]);
    return { ok: true };
  }));
}
