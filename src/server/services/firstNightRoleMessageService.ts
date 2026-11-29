import type { DatabaseWrapper } from '../../db/index.ts';
import { OPEN_EVENING_STATUSES } from '../../lib/eveningStatus.ts';
import { parseBroadcastTimeline } from '../../lib/liveBroadcast.ts';
import { roleCountsMatchTable, allowedTableSizes } from '../../lib/tableComposition.ts';
import { normalizeGameRole, type GameRole } from '../../shared/gameRoles.ts';
import type { Game } from '../../shared/game.ts';
import { queuePersonalNotification } from './personalNotificationRouterService.ts';

/** One private reveal, after the first night and only once the first living daytime speaker's timer runs. */
export async function queueFirstNightRoleMessage(db: DatabaseWrapper, game: Game, session: string): Promise<void> {
  let snapshot: any;
  try { snapshot = JSON.parse(session); } catch { return; }
  if (!snapshot || snapshot.phase !== 'day_speeches' || snapshot.roundNumber !== 2 || snapshot.isTimerRunning !== true || !Array.isArray(snapshot.activePlayers)) return;
  const eventOpen = game.eventKind === 'evening' ? OPEN_EVENING_STATUSES.some(status => status === game.eventStatus) : game.eventStatus === 'active';
  if (!game.eventId || !eventOpen || !['planned','running'].includes(game.status)) return;
  const players: any[] = snapshot.activePlayers;
  if (!allowedTableSizes(game.format).includes(game.seats.length) || players.length !== game.seats.length) return;
  if (new Set(game.seats.map(s => s.seat)).size !== game.seats.length || game.seats.some(s => !Number.isInteger(s.seat) || s.seat < 1 || s.seat > game.seats.length)) return;
  const bySeat = new Map<number, any>(players.map(p => [p?.slot_num, p]));
  if (bySeat.size !== game.seats.length || game.seats.some(s => !bySeat.has(s.seat))) return;
  const speaker = bySeat.get(snapshot.activeSpeakerSlot);
  if (!speaker || speaker.alive !== true || players.some(p => p.alive !== false && p.has_spoken_this_round !== false)) return;
  const victimSeat = snapshot.protocolMarkers?.firstKilledSlot;
  const victim = bySeat.get(victimSeat);
  if (!victim || victim.alive !== false || victimSeat === snapshot.activeSpeakerSlot) return;
  const firstNight = parseBroadcastTimeline(snapshot.nightLogs).find(entry => entry.kind === 'night' && entry.round === 1);
  if (!firstNight || firstNight.kind !== 'night' || !firstNight.killed || firstNight.shotSeat !== victimSeat) return;
  // The accepted judge session owns live roles; the canonical game owns every identity and nickname.
  // In club games live roles are not necessarily written to the final protocol yet.
  const counts = {citizen:0, sheriff:0, mafia:0, don:0};
  const roles = new Map<number, GameRole>();
  for (const seat of game.seats) {
    const role = normalizeGameRole(bySeat.get(seat.seat)?.role);
    if (!role) return;
    roles.set(seat.seat, role); counts[role] += 1;
  }
  if (!roleCountsMatchTable(counts, game.seats.length)) return;
  const recipient = game.seats.find(s => s.seat === victimSeat)?.playerId;
  if (!recipient) return; // A guest with no profile has no private delivery destination.
  const lines = [
    `Игра №${game.number ?? game.id}${game.eventTitle ? ` · ${game.eventTitle}` : ''}`,
    'После первой ночи началась речь первого живого игрока. Роли этой игры:',
  ];
  for (const role of ['don','mafia','sheriff'] as const) {
    const label = role === 'don' ? 'Дон' : role === 'mafia' ? 'Мафия' : 'Шериф';
    for (const seat of game.seats.filter(s => roles.get(s.seat) === role).sort((a,b) => a.seat-b.seat)) {
      lines.push(`${label}: #${seat.seat} ${seat.nickname}`);
    }
  }
  await queuePersonalNotification(db, {
    notificationKey: `first-night-roles:${game.key}`,
    playerId: recipient,
    eventType: 'first_night_roles',
    entityId: game.key,
    text: lines.join('\n'),
  });
}
