import {runEveningMvpRunoffs} from './eveningVoteMessageService.ts';
import { round2 } from '../../shared/numbers.ts';
import { runTodayPostSchedule } from './eveningTodayPostService.ts';
import type { DatabaseWrapper } from '../../db/index.ts';
import { loadPlayerEloHistory } from './playerEloHistoryService.ts';
import { queuePersonalNotification } from './personalNotificationRouterService.ts';
import { queueEveningRsvpNudges } from './eveningRsvpNudgeService.ts';
import { enforceTournamentPaymentDeadlines } from './tournamentEveningService.ts';
import { runEveningShortfallChecks } from './eveningShortfallService.ts';
import { runAutomaticUnansweredReminders } from './eveningAutoReminderService.ts';
import { runClubResultPosts } from './clubResultPostService.ts';
import { runOrganizerReminders } from './organizerReminderService.ts';
import { runEveningStartQuestions } from './eveningStartConfirmationService.ts';
import { timeBackgroundJob } from '../../lib/performanceProbe.ts';
import { ensurePersonalNotificationRoutingSchema } from '../../db/ensurePersonalNotificationRoutingSchema.ts';
import { ensureTelegramDirectMessageSchema } from '../../db/ensureTelegramDirectMessageSchema.ts';
import { ensureVkPersonalMessageSchema } from '../../db/ensureVkPersonalMessageSchema.ts';

const SCAN_INTERVAL_MS = 60_000;
let timer: ReturnType<typeof setInterval> | null = null;
let scanInFlight = false;

const signed = (value: number) => `${value > 0 ? '+' : ''}${round2(value)}`;

// Evening messages depend on the player's answer; see eveningRsvpNudgeService.
// Tournament payment deadlines ride the same worker: reminders, releasing unpaid places, calling in the next.
// «Напомнить неответившим» goes out by itself two days before (eveningAutoReminderService).
// Each step is isolated: a failure in an earlier one must not stop the later ones (the tournament results and
// seat messages ride the club-results step).
const isolated = (name: string, step: Promise<number>) => step.catch((error) => { console.error(`[${name}] failed:`, error); return 0; });
// Each step is timed on its own (personal_notifications/<step> in /api/health/performance) to find what stalls the minute scan.
const step = (name: string, run: () => Promise<number>) => timeBackgroundJob(`personal_notifications/${name}`, run, 100);
const queueEveningNotifications = async (db: DatabaseWrapper) => (await isolated('RSVP NUDGES', step('rsvp_nudges', () => queueEveningRsvpNudges(db)))) + (await isolated('TOURNAMENT PAYMENTS', step('tournament_payments', () => enforceTournamentPaymentDeadlines(db))))
  + (await isolated('SHORTFALL', step('shortfall', () => runEveningShortfallChecks(db)))) + (await step('auto_reminders', () => runAutomaticUnansweredReminders(db)).catch((error) => { console.error('[AUTO REMINDER] failed:', error); return 0; }))
  + (await isolated('MVP RUNOFFS',step('mvp_runoffs',()=>runEveningMvpRunoffs(db))))
  // The game blank and the evening summary for the club chat (clubResultPostService).
  + (await step('club_results', () => runClubResultPosts(db)).catch((error) => { console.error('[CLUB RESULTS] failed:', error); return 0; }))
  // «Новости»: the daily-word invitation and the digest of bot changes (botNewsPostService).
  + (await step('bot_news', async () => (await import('./botNewsPostService.ts')).runBotNewsPosts(db)).catch((error) => { console.error('[BOT NEWS] failed:', error); return 0; }))
  // «Испорченный телефон с рисунками»: reminders, returned turns and the «Новости» post of finished chains.
  + (await step('drawing_telephone', async () => (await import('./drawingTelephoneNotifyService.ts')).runDrawingTelephone(db)).catch((error) => { console.error('[TELEPHONE] failed:', error); return 0; }))
  // «Проклятье на понос»: the «Новости» post of the marks of an evening (playerCurseService).
  + (await step('player_curse_posts', async () => (await import('./playerCurseService.ts')).runCursePosts(db)).catch((error) => { console.error('[CURSE] failed:', error); return 0; }))
  // A cancellation post Telegram or VK did not answer is sent again (owner, 2026-11-19: every 15 minutes, all posts).
  + (await step('cancel_post_retry', async () => (await import('./eveningCancelService.ts')).retryCancelPosts(db)).catch((error) => { console.error('[CANCEL POST] failed:', error); return 0; }))
  // «Тайный Санта»: the «Новости» post when the organizer opens the registration, and the reminders (secretSantaService).
  + (await step('secret_santa', async () => (await import('./secretSantaService.ts')).runSecretSanta(db)).catch((error) => { console.error('[SANTA] failed:', error); return 0; }))
  // «Как часто ходит» from the real visits, once a day (playerActivityAutoService).
  + (await step('player_activity_auto', async () => { const service = await import('./playerActivityAutoService.ts'); return (await service.runAutoPlayerActivity(db)).length + (await service.stopBotBlockedPlayers(db)).length; }).catch((error) => { console.error('[ACTIVITY AUTO] failed:', error); return 0; }))
  // «Сегодня играем» at 17:00 Moscow time, or the organizer's decision when the evening is short (eveningTodayPostService).
  + (await step('today_post', () => runTodayPostSchedule(db)).catch((error) => { console.error('[TODAY POST] failed:', error); return 0; }))
  // The organizer's own reminders: the evening route, an unclosed evening, debts, overdue tasks (organizerReminderService).
  + (await isolated('ORGANIZER REMINDERS', step('organizer_reminders', () => runOrganizerReminders(db))))
  + (await isolated('EVENING START QUESTIONS', step('evening_start_questions', () => runEveningStartQuestions(db))));

// A tournament Elo note is news only shortly after the game; older games never get one.
const ELO_NOTE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

// A tournament Elo note is only for games of the last week, so the minute scan reads nothing when there are none.
// The timeline itself is kept until its inputs change (playerEloHistoryService); the scan still runs every minute
// so that an `unroutable` note is routed as soon as the player links Telegram or VK.
async function hasRecentTournamentGames(db: DatabaseWrapper, now: number): Promise<boolean> {
  try {
    const recent = await db.get<{ count: number }>(`
      SELECT COUNT(*) AS count
        FROM tournament_games g JOIN tournaments t ON t.id = g.tournament_id
       WHERE g.status = 'completed' AND COALESCE(g.completed_at, t.date, t.created_at) >= ?`, [new Date(now - ELO_NOTE_MAX_AGE_MS).toISOString()]);
    return Number(recent?.count || 0) > 0;
  } catch {
    return true;
  }
}

/** No-channel notes are checked in this one bulk read; linking a channel makes them eligible next scan.
 * Keys of the Elo notes that need no work: routed to an outbox row that exists, disabled, or sent under an old suffixed key. */
export async function loadSettledEloNoteKeys(db: DatabaseWrapper): Promise<Set<string>> {
  const settled = new Set<string>();
  try {
    const rows = await db.all<{ notification_key: string; settled: number }>(`
      SELECT d.notification_key,
             (d.status = 'disabled'
              OR (d.status = 'unroutable' AND (
                   EXISTS (SELECT 1 FROM player_notification_preferences pref WHERE pref.player_id = d.player_id AND pref.personal_enabled = 0)
                   OR (NOT EXISTS (SELECT 1 FROM players p WHERE p.id = d.player_id AND COALESCE(p.telegram_user_id, '') <> '')
                       AND NOT EXISTS (SELECT 1 FROM player_external_identities i WHERE i.player_id = d.player_id AND i.platform = 'vk' AND i.external_user_id <> ''))))
              OR (d.status = 'queued' AND d.selected_channel = 'telegram'
                  AND EXISTS (SELECT 1 FROM telegram_message_outbox o WHERE o.message_key = d.notification_key))
              OR (d.status = 'pending_channel' AND d.selected_channel = 'vk'
                  AND EXISTS (SELECT 1 FROM vk_message_outbox v WHERE v.message_key = 'personal:' || d.notification_key || ':vk'))) AS settled
        FROM personal_notification_deliveries d
       WHERE d.notification_key LIKE 'elo:%'`);
    for (const row of rows) {
      const parts = String(row.notification_key).split(':');
      // elo:<source>:<sourceId>:<player> is the stable key; a fifth part (the new Elo) is the old suffixed form.
      if (parts.length > 4) settled.add(parts.slice(0, 4).join(':'));
      else if (Number(row.settled) === 1) settled.add(String(row.notification_key));
    }
  } catch { /* the tables may not exist yet: nothing is settled */ }
  return settled;
}

async function queueEloNotifications(db: DatabaseWrapper, now = Date.now()) {
  let queued = 0;
  if (!(await hasRecentTournamentGames(db, now))) return 0;
  // Club games: one personal message per evening after closing (clubResultPostService), not one per game.
  const eloTimeline = await loadPlayerEloHistory(db);
  // Notes already delivered or routed (and the old suffixed keys) are read ONCE per scan, not once per player and game: with a
  // tournament of the last week the scan made ~4 queries for each of ~100 notes every minute (4.7 s of SQLite, measured
  // 2026-11-09 on /api/health/performance).
  const settled = await loadSettledEloNoteKeys(db);
  for (const event of eloTimeline.slice(-100)) {
    // The club game's Elo rides in the evening's personal message; tournaments keep their own note.
    if (event.source === 'club') continue;
    const playedAt = new Date(String(event.sortAt || '')).getTime();
    if (!Number.isFinite(playedAt) || now - playedAt > ELO_NOTE_MAX_AGE_MS) continue;
    for (const player of event.players || []) {
      const playerId = String(player.playerId || '');
      const delta = Number(player.totalDelta || 0);
      if (!playerId || Math.abs(delta) < 0.01) continue;
      // One note per player and game. A recalculation (the ×5 scale, a corrected protocol) changes the
      // numbers but must not send the same game again; older keys carried the new Elo as a suffix.
      const notificationKey = `elo:${event.source}:${event.sourceId}:${playerId}`;
      // A note under the old suffixed key was already sent; a note already routed and sitting in its outbox needs nothing.
      // A note that still needs routing, or whose outbox row is missing, goes through queuePersonalNotification, which is
      // idempotent and repairs a missing outbox row after a crash.
      if (settled.has(notificationKey)) continue;
      await queuePersonalNotification(db, {
        notificationKey,
        playerId, eventType: 'elo_change', entityId: `${event.source}:${event.sourceId}`,
        text: `📊 Рейтинг Elo изменился\n${signed(delta)} · ${Math.round(Number(player.eloBefore || 0))} → ${Math.round(Number(player.eloAfter || 0))}.`,
        actionPath: '/player/elo',
      });
      queued++;
    }
  }
  return queued;
}

export async function queueBettingResults(db: DatabaseWrapper) {
  // The tables the skip below reads (each guard runs once per connection).
  await ensurePersonalNotificationRoutingSchema(db);
  await ensureTelegramDirectMessageSchema(db);
  await ensureVkPersonalMessageSchema(db);
  const rows = await db.all<any>(`
    SELECT bp.id AS pool_id, bp.game_id, bp.game_number, bp.status AS pool_status, bp.settlement_seq,
           bb.id AS bet_id, bb.player_id, bb.team, bb.amount, bb.status AS bet_status,
           bb.payout_amount, bb.final_coefficient
      FROM betting_bets bb
      JOIN betting_pools bp ON bp.id = bb.pool_id
      JOIN players p ON p.id = bb.player_id
     WHERE bp.status IN ('settled', 'refunded')
       AND COALESCE(p.contact_status, p.lifecycle_status, 'normal') NOT IN ('blocked', 'archived', 'inactive')
       -- A bet whose note is already routed and sitting in its channel outbox would only be rewritten with the same
       -- text every minute (each bet ever settled, one write each). Keep only notes that still need routing or a
       -- missing outbox row, which is what queuePersonalNotification heals.
       AND NOT EXISTS (
         SELECT 1 FROM personal_notification_deliveries d
          WHERE d.notification_key = 'bet-result:' || bp.id || ':' || bb.id || ':' || bp.status || ':' || bp.settlement_seq
            AND (
              d.status = 'disabled'
              OR (d.status = 'queued' AND d.selected_channel = 'telegram'
                  AND EXISTS (SELECT 1 FROM telegram_message_outbox o WHERE o.message_key = d.notification_key))
              OR (d.status = 'pending_channel' AND d.selected_channel = 'vk'
                  AND EXISTS (SELECT 1 FROM vk_message_outbox v WHERE v.message_key = 'personal:' || d.notification_key || ':vk'))
            )
       )
  `);
  let queued = 0;
  for (const row of rows) {
    const refunded = row.pool_status === 'refunded' || row.bet_status === 'refunded';
    const payout = Number(row.payout_amount || 0);
    const amount = Number(row.amount || 0);
    const coefficient = Number(row.final_coefficient || 0);
    const result = refunded
      ? `↩️ Ставка ${amount} жетонов возвращена.`
      : payout > 0
        ? `🏆 Выплата: ${payout} жетонов${coefficient > 0 ? ` · коэффициент ${coefficient.toFixed(2)}` : ''}.`
        : `Ставка ${amount} жетонов не сыграла.`;
    await queuePersonalNotification(db, {
      notificationKey: `bet-result:${row.pool_id}:${row.bet_id}:${row.pool_status}:${row.settlement_seq}`,
      playerId: String(row.player_id), eventType: refunded ? 'bet_refund' : 'bet_result', entityId: row.pool_id,
      text: `🎲 Итог ставки на игру №${row.game_number || row.game_id}\n${result}`,
      actionPath: '/player/wallet',
    });
    queued++;
  }
  return queued;
}

export async function reconcilePersonalNotifications(db: DatabaseWrapper) {
  const [evenings, gamesAndElo, betting] = await Promise.all([
    queueEveningNotifications(db), step('elo', () => queueEloNotifications(db)), step('betting', () => queueBettingResults(db)),
  ]);
  return { queued: evenings + gamesAndElo + betting, evenings, games_and_elo: gamesAndElo, betting };
}

// Compatibility exports while callers migrate; delivery itself is no longer Telegram-specific.
export const reconcilePersonalTelegramNotifications = reconcilePersonalNotifications;

export function startPersonalTelegramNotificationWorker(db: DatabaseWrapper) {
  if (timer) return;
  const run = () => {
    if (scanInFlight) return;
    scanInFlight = true;
    void timeBackgroundJob('personal_notifications', () => reconcilePersonalNotifications(db))
      .catch((error) => console.error('[PERSONAL NOTIFICATIONS] reconciliation failed:', error instanceof Error ? error.message : String(error)))
      .finally(() => { scanInFlight = false; });
  };
  setTimeout(run, 3_000).unref?.();
  timer = setInterval(run, SCAN_INTERVAL_MS);
  timer.unref?.();
}
