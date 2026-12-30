import { loadEveningPeople } from './eveningPeopleService.ts';
import { eveningJudgeId, eveningJudgeIdentity } from './eveningStaffService.ts';
import { eveningGatheringSize } from '../../lib/eveningGathering.ts';
import { randomUUID } from 'node:crypto';
import type { DatabaseWrapper } from '../../db/index.ts';
import { ensureEveningSlotsSchema } from '../../db/ensureEveningSlotsSchema.ts';
import { isOpenEvening } from '../../lib/eveningStatus.ts';
import { normalizeEveningFormat } from '../../lib/eveningFormat.ts';
import { loadEveningPrices } from './eveningPriceSettingsService.ts';
import { clubPriceTiers } from './clubPriceTierService.ts';
import { DEFAULT_EVENING_PRICES, clubPriceTierOf, clubTierPrice, eveningSelectionPrice, type EveningPrices } from '../../lib/eveningPrices.ts';

export const SLOT_PRICE = DEFAULT_EVENING_PRICES.casual_game;
export const CLUB_EVENING_MAX_PRICE = DEFAULT_EVENING_PRICES.casual_cap;
export const TABLE_MIN_PLAYERS = 11;
export const TABLE_MIN_READY_SLOTS = 4;
export const NOVICE_READY_SLOTS = 2;
export const NOVICE_PAID_GAME_PRICE = DEFAULT_EVENING_PRICES.novice_game;

/** Free games are an explicit CRM gift; visit count never changes the tariff. */
export const novicePriceForPlayer = async (db: DatabaseWrapper, _playerId: string, eveningId: string): Promise<number> =>
  (await loadEveningPrices(db, eveningId)).novice_game;

// A recorded payment stays «paid» even if the evening becomes free, so settlement
// still books it as income (as the regular-evening reconciler does).
const novicePaymentStatus = (due: number, paid: number) =>
  due <= 0 ? (paid > 0 ? 'paid' : 'waived') : paid >= due ? 'paid' : paid > 0 ? 'partial' : 'unpaid';

/**
 * Re-prices every participant of an open NOVICE evening from the facts known
 * now (earlier attended NOVICE evenings × selected games). A registration made
 * in advance is estimated before the earlier evenings happen, so it must be
 * corrected before settlement. Explicit organizer fee waivers are kept.
 */
/**
 * `seatedParticipantIds`: players being seated at a new game right now. They are at the club even
 * if they never answered, so they owe for (at least) this game before the prepayment check.
 */
export async function reconcileNoviceEveningCharges(db: DatabaseWrapper, eveningId: string, seatedParticipantIds: string[] = []): Promise<number> {
  const evening = await db.get<any>('SELECT id, format, status, settled_at FROM game_evenings WHERE id = ? LIMIT 1', [eveningId]);
  if (!evening || evening.status === 'completed' || evening.settled_at) return 0;
  const format = normalizeEveningFormat(evening.format);
  const policy = await loadEveningPrices(db, eveningId);
  const seated = new Set(seatedParticipantIds.map(String));
  if (format === 'RATING') return reconcileRatingEveningCharges(db, eveningId, seated, policy);
  if (format !== 'NOVICE') return 0;
  const waiverTable = await db.get<any>("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'evening_fee_waivers'");
  const waived = new Set((waiverTable
    ? await db.all<any>('SELECT participant_id FROM evening_fee_waivers WHERE evening_id = ?', [eveningId])
    : []).map((row: any) => String(row.participant_id)));
  const participants = await db.all<any>(
    `SELECT ep.id, ep.player_id, ep.amount_due, ep.extension_due, ep.amount_paid, ep.payment_status, ep.response_status,
            (SELECT COUNT(*) FROM evening_slot_registrations r
               JOIN evening_game_slots s ON s.id = r.slot_id
              WHERE r.participant_id = ep.id AND s.evening_id = ep.evening_id) AS games
       FROM evening_participants ep
      WHERE ep.evening_id = ? AND ep.player_id IS NOT NULL`,
    [eveningId],
  );
  // A coarse «иду» (Telegram/VK/cabinet) without an exact plan means the whole
  // evening, exactly as the slot plan counts it.
  const openSlots = await db.get<any>("SELECT COUNT(*) AS count FROM evening_game_slots WHERE evening_id = ? AND status = 'open'", [eveningId]);
  const wholeEveningGames = Number(openSlots?.count || 0);
  let changed = 0;
  const now = new Date().toISOString();
  // The evening's organizer never pays on a novice evening (user-approved 2026-09-24).
  const staffTable = await db.get<any>("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'evening_staff_assignments'");
  const organizerId = staffTable
    ? String((await db.get<any>('SELECT organizer_player_id FROM evening_staff_assignments WHERE evening_id = ? LIMIT 1', [eveningId]))?.organizer_player_id || '')
    : '';
  for (const participant of participants) {
    if (waived.has(String(participant.id))) continue;
    const price = organizerId && String(participant.player_id) === organizerId
      ? 0
      : await novicePriceForPlayer(db, String(participant.player_id), eveningId);
    const selected = Number(participant.games || 0);
    const planned = selected > 0 ? selected : ['going', 'late'].includes(String(participant.response_status || '')) ? wholeEveningGames : 0;
    const games = seated.has(String(participant.id)) ? Math.max(planned, 1) : planned;
    const due = eveningSelectionPrice('NOVICE', Array.from({ length: games }, () => price), policy)
      + Math.max(0, Number(participant.extension_due || 0));
    const paid = Math.max(0, Number(participant.amount_paid || 0));
    const status = novicePaymentStatus(due, paid);
    if (Number(participant.amount_due || 0) === due && String(participant.payment_status || '') === status) continue;
    await db.run('UPDATE evening_participants SET amount_due = ?, extension_total_due = CASE WHEN COALESCE(extension_due,0) > 0 THEN ? ELSE extension_total_due END, payment_status = ?, updated_at = ? WHERE id = ?', [due, due, status, now, participant.id]);
    changed += 1;
  }
  return changed;
}

/**
 * Rating evening: one 500 ₽ entry fee for everyone who comes to play (answered «иду»/«позже», picked
 * games, was marked present or is seated). The organizer and judges pay only if they actually play.
 * Explicit fee waivers are kept; a recorded payment is never lost.
 */
async function reconcileRatingEveningCharges(db: DatabaseWrapper, eveningId: string, seated: Set<string>, policy: EveningPrices): Promise<number> {
  const waiverTable = await db.get<any>("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'evening_fee_waivers'");
  const waived = new Set((waiverTable
    ? await db.all<any>('SELECT participant_id FROM evening_fee_waivers WHERE evening_id = ?', [eveningId])
    : []).map((row: any) => String(row.participant_id)));
  const participants = await db.all<any>(
    `SELECT ep.id, ep.player_id, ep.amount_due, ep.extension_due, ep.amount_paid, ep.payment_status, ep.response_status, ep.attendance_status,
            (SELECT COUNT(*) FROM evening_slot_registrations r
               JOIN evening_game_slots s ON s.id = r.slot_id
              WHERE r.participant_id = ep.id AND s.evening_id = ep.evening_id) AS games
       FROM evening_participants ep
      WHERE ep.evening_id = ? AND ep.player_id IS NOT NULL`,
    [eveningId],
  );
  // Staff (the evening's organizer and the judges of its games) pay only when they sit at a table
  // as a player (user-approved 2026-09-24); organizing or judging alone is free.
  const staffTable = await db.get<any>("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'evening_staff_assignments'");
  const organizer = staffTable
    ? await db.get<any>('SELECT organizer_player_id FROM evening_staff_assignments WHERE evening_id = ? LIMIT 1', [eveningId])
    : null;
  const games = await db.all<any>('SELECT judge_player_id, slots_json FROM games WHERE evening_id = ? AND archived_at IS NULL', [eveningId]);
  const staffIds = new Set([organizer?.organizer_player_id, ...games.map((game: any) => game.judge_player_id)].filter(Boolean).map(String));
  const playedIds = new Set<string>(seated);
  for (const game of games) {
    let slots: any[] = [];
    try { slots = JSON.parse(String(game.slots_json || '[]')); } catch { slots = []; }
    if (Array.isArray(slots)) for (const slot of slots) if (slot?.participant_id) playedIds.add(String(slot.participant_id));
  }
  let changed = 0;
  const now = new Date().toISOString();
  for (const participant of participants) {
    if (waived.has(String(participant.id))) continue;
    const plays = playedIds.has(String(participant.id));
    const comes = staffIds.has(String(participant.player_id))
      ? plays
      : plays
        || Number(participant.games || 0) > 0
        || ['going', 'late'].includes(String(participant.response_status || ''))
        || String(participant.attendance_status || '') === 'attended';
    // Every player at a rating table pays, a playing organizer included (a full table is 5000 ₽).
    const due = (comes ? policy.rating_entry : 0) + Math.max(0, Number(participant.extension_due || 0));
    const status = novicePaymentStatus(due, Math.max(0, Number(participant.amount_paid || 0)));
    if (Number(participant.amount_due || 0) === due && String(participant.payment_status || '') === status) continue;
    await db.run('UPDATE evening_participants SET amount_due = ?, extension_total_due = CASE WHEN COALESCE(extension_due,0) > 0 THEN ? ELSE extension_total_due END, payment_status = ?, updated_at = ? WHERE id = ?', [due, due, status, now, participant.id]);
    changed += 1;
  }
  return changed;
}

export const calculateEveningSelectionTotal = eveningSelectionPrice;

export const plusMinutes = (value: string, minutes: number) => new Date(new Date(value).getTime() + minutes * 60000).toISOString();
const plannedCount = (evening: any) => {
  const a = new Date(evening.starts_at).getTime();
  const b = evening.ends_at ? new Date(evening.ends_at).getTime() : 0;
  const hours = b > a ? Math.round((b - a) / 3600000) : 0;
  return hours >= 1 && hours <= 12 ? hours : normalizeEveningFormat(evening.format) === 'NOVICE' ? NOVICE_READY_SLOTS : 6;
};

export const normalizeStartsAt = (value: unknown, fallback: string) => {
  const raw = String(value ?? fallback).trim();
  const time = new Date(raw).getTime();
  if (!raw || !Number.isFinite(time)) {
    throw Object.assign(new Error('Некорректное время первой игры'), { statusCode: 400 });
  }
  return raw;
};

export async function ensureSlotsForEvening(db: DatabaseWrapper, eveningId: string) {
  await ensureEveningSlotsSchema(db);
  const evening = await db.get<any>('SELECT * FROM game_evenings WHERE id = ? LIMIT 1', [eveningId]);
  if (!evening) throw Object.assign(new Error('Вечер не найден'), { statusCode: 404 });

  const policy = await loadEveningPrices(db, eveningId);
  const isCasual = normalizeEveningFormat(evening.format) === 'CASUAL';
  const isNovice = normalizeEveningFormat(evening.format) === 'NOVICE';
  const now = new Date().toISOString();
  if (isCasual && Number(evening.default_price || 0) !== policy.casual_game) {
    await db.run('UPDATE game_evenings SET default_price = ?, updated_at = ? WHERE id = ?', [policy.casual_game, now, eveningId]);
    evening.default_price = policy.casual_game;
  }

  let settings = await db.get<any>('SELECT * FROM evening_slot_settings WHERE evening_id = ? LIMIT 1', [eveningId]);
  const noviceRequired = isNovice ? NOVICE_READY_SLOTS : TABLE_MIN_READY_SLOTS;
  if (!settings) {
    await db.run(
      'INSERT OR IGNORE INTO evening_slot_settings (evening_id, planned_slots, slot_duration_minutes, price_per_game, ready_slots_required, ready_players_per_slot, created_at, updated_at) VALUES (?, ?, 60, ?, ?, ?, ?, ?)',
      [eveningId, plannedCount(evening), isNovice ? policy.novice_game : policy.casual_game, noviceRequired, eveningGatheringSize(evening.format), now, now],
    );
    settings = await db.get<any>('SELECT * FROM evening_slot_settings WHERE evening_id = ? LIMIT 1', [eveningId]);
  }
  // Repair historical NOVICE default of four required games; do not change the actual timetable.
  if (isNovice && Number(settings.ready_slots_required) === TABLE_MIN_READY_SLOTS) {
    await db.run('UPDATE evening_slot_settings SET ready_slots_required = ?, updated_at = ? WHERE evening_id = ?', [NOVICE_READY_SLOTS, now, eveningId]);
    settings = { ...settings, ready_slots_required: NOVICE_READY_SLOTS };
  }
  const gatheringSize = eveningGatheringSize(evening.format);
  const currentTarget = Number(settings.ready_players_per_slot || TABLE_MIN_PLAYERS);
  // Repair only the historical format defaults; explicit reservation capacities are not defaults.
  const defaultChanged = (currentTarget === 11 && gatheringSize === 9) || (currentTarget === 9 && gatheringSize === 11);
  if (defaultChanged) {
    await db.run('UPDATE evening_slot_settings SET ready_players_per_slot = ?, updated_at = ? WHERE evening_id = ?', [gatheringSize, now, eveningId]);
    await db.run('UPDATE evening_game_slots SET target_players = ? WHERE evening_id = ? AND target_players = ?', [gatheringSize, eveningId, currentTarget]);
    settings = { ...settings, ready_players_per_slot: gatheringSize };
  }
  if (isCasual && Number(settings?.price_per_game || 0) !== policy.casual_game) {
    await db.run('UPDATE evening_slot_settings SET price_per_game = ?, updated_at = ? WHERE evening_id = ?', [policy.casual_game, now, eveningId]);
    settings = { ...settings, price_per_game: policy.casual_game };
  }

  let slots = await db.all<any>('SELECT * FROM evening_game_slots WHERE evening_id = ? ORDER BY slot_number', [eveningId]);
  if (isCasual && slots.some((slot) => Number(slot.price_rub || 0) !== policy.casual_game)) {
    await db.run('UPDATE evening_game_slots SET price_rub = ?, updated_at = ? WHERE evening_id = ?', [policy.casual_game, now, eveningId]);
    slots = slots.map((slot) => ({ ...slot, price_rub: policy.casual_game }));
  }
  if (!slots.length) {
    const duration = Number(settings.slot_duration_minutes || 60);
    const count = Number(settings.planned_slots || 6);
    const price = isCasual ? policy.casual_game : Number(settings.price_per_game ?? policy.casual_game);
    const targetPlayers = Number(settings.ready_players_per_slot || TABLE_MIN_PLAYERS);

    await db.transaction(async (tx: DatabaseWrapper) => {
      for (let i = 0; i < count; i += 1) {
        await tx.run(
          'INSERT OR IGNORE INTO evening_game_slots (id, evening_id, slot_number, starts_at, ends_at, price_rub, target_players, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [randomUUID(), eveningId, i + 1, plusMinutes(evening.starts_at, i * duration), plusMinutes(evening.starts_at, (i + 1) * duration), price, targetPlayers, 'open', now, now],
        );
      }
    });

    slots = await db.all<any>('SELECT * FROM evening_game_slots WHERE evening_id = ? ORDER BY slot_number', [eveningId]);

    // Legacy going/late meant "whole evening". This migration is only needed the
    // first time slots are created. Keep the familiar write shape so local/test DB
    // adapters and Turso follow the same path, while the normal read path stays lean.
    const legacy = await db.all<any>(
      "SELECT id FROM evening_participants WHERE evening_id = ? AND response_status IN ('going','late')",
      [eveningId],
    );
    if (legacy.length && slots.length) {
      await db.transaction(async (tx: DatabaseWrapper) => {
        for (const participant of legacy) {
          for (const slot of slots) {
            await tx.run(
              'INSERT OR IGNORE INTO evening_slot_registrations (id, slot_id, participant_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
              [randomUUID(), slot.id, participant.id, now, now],
            );
          }
        }
      });
    }
  }

  return { evening, settings, slots };
}

async function readExistingEveningPlanSetup(db: DatabaseWrapper, eveningId: string) {
  const evening = await db.get('SELECT * FROM game_evenings WHERE id = ?', [eveningId]);
  const settings = await db.get('SELECT * FROM evening_slot_settings WHERE evening_id = ?', [eveningId]);
  const slot = await db.get('SELECT 1 FROM evening_game_slots WHERE evening_id = ? LIMIT 1', [eveningId]);
  if (!evening || !settings || !slot) {
    throw Object.assign(new Error('У вечера пока нет сохранённого расписания игр. Анонс не изменён.'), { statusCode: 409 });
  }
  return { evening, settings };
}

export async function loadEveningSlotPlan(
  db: DatabaseWrapper, eveningId: string, playerId?: string | null, options: { readExisting?: boolean } = {},
) {
  const { evening, settings } = options.readExisting
    ? await readExistingEveningPlanSetup(db, eveningId)
    : await ensureSlotsForEvening(db, eveningId);
  const eveningPeople = await loadEveningPeople(db, eveningId, true, options);
  const guests = eveningPeople.filter((person) => person.is_guest);
  const regularForecast = normalizeEveningFormat(evening.format) === 'CASUAL' && isOpenEvening(evening);
  // Historical registration remains visible. In the live forecast a confirmed absence or departure is not a playing seat.
  const activeForecastCondition = regularForecast ? "AND COALESCE(ep.attendance_status,'pending') <> 'no_show'" : '';
  // The canonical people loader tolerates legacy databases without left_at.
  const departedPlayerIds = new Set(regularForecast
    ? eveningPeople.filter(person => !person.is_guest && person.left_at).map(person => String(person.player_id))
    : []);
  const exactResponseCondition = regularForecast ? "(ep.response_status IN ('going','late') OR ep.attendance_status='attended')" : "ep.response_status IN ('going','late')";
  const own = playerId
    ? await db.get<any>('SELECT * FROM evening_participants WHERE evening_id = ? AND player_id = ? LIMIT 1', [eveningId, playerId])
    : null;

  const rows = await db.all<any>(
    `SELECT s.id, s.slot_number, s.starts_at, s.ends_at, s.price_rub, s.target_players, s.status,
            COUNT(r.id) AS registered_count
       FROM evening_game_slots s
       LEFT JOIN evening_slot_registrations r ON r.slot_id = s.id
      WHERE s.evening_id = ?
      GROUP BY s.id, s.slot_number, s.starts_at, s.ends_at, s.price_rub, s.target_players, s.status
      ORDER BY s.slot_number`,
    [eveningId],
  );

  const peopleRows = await db.all<any>(
    `SELECT r.slot_id, p.id, p.nickname
       FROM evening_slot_registrations r
       JOIN evening_game_slots s ON s.id = r.slot_id
       JOIN evening_participants ep ON ep.id = r.participant_id
       JOIN players p ON p.id = ep.player_id
      WHERE s.evening_id = ? AND ${exactResponseCondition}
        ${activeForecastCondition}
        AND NOT EXISTS (SELECT 1 FROM guest_player_placeholders gp WHERE gp.legacy_participant_id = ep.id)
      ORDER BY s.slot_number, p.nickname COLLATE NOCASE`,
    [eveningId],
  );

  // Legacy Telegram/VK answers such as «Буду» create an evening participant
  // without slot registrations. Treat those players as registered for every
  // game until they choose an exact slot plan, so public announcements do not
  // show 0 after a successful whole-evening registration.
  const legacyRows = await db.all<any>(
    `SELECT ep.id AS participant_id, p.id, p.nickname
       FROM evening_participants ep
       JOIN players p ON p.id = ep.player_id
      WHERE ep.evening_id = ?
        AND ep.response_status IN ('going', 'late')
        ${regularForecast ? "AND ep.response_status='going' AND COALESCE(ep.attendance_status,'pending')='pending'" : ''}
        ${activeForecastCondition}
        AND NOT EXISTS (SELECT 1 FROM guest_player_placeholders gp WHERE gp.legacy_participant_id = ep.id)
        AND NOT EXISTS (
          SELECT 1
            FROM evening_slot_registrations existing
            JOIN evening_game_slots existing_slot ON existing_slot.id = existing.slot_id
           WHERE existing.participant_id = ep.id
             AND existing_slot.evening_id = ?
        )
      ORDER BY p.nickname COLLATE NOCASE`,
    [eveningId, eveningId],
  );
  const legacyWholeEveningRows = legacyRows.filter(person => !departedPlayerIds.has(String(person.id)));
  const peopleBySlot = new Map<string, Array<{ id: string; nickname: string; whole_evening?: boolean; is_guest?: boolean; is_judge?: boolean }>>();
  for (const person of peopleRows) {
    if (departedPlayerIds.has(String(person.id))) continue;
    const slotId = String(person.slot_id);
    const group = peopleBySlot.get(slotId) || [];
    group.push({ id: String(person.id), nickname: String(person.nickname || 'Игрок') });
    peopleBySlot.set(slotId, group);
  }
  for (const slot of rows) slot.registered_count = (peopleBySlot.get(String(slot.id)) || []).length;
  if (legacyWholeEveningRows.length) {
    for (const slot of rows) {
      const slotId = String(slot.id);
      const group = peopleBySlot.get(slotId) || [];
      for (const person of legacyWholeEveningRows) {
        // Counted for every game, but flagged so screens can tell «whole evening, no exact plan» from a real choice.
        group.push({ id: String(person.id), nickname: String(person.nickname || 'Игрок'), whole_evening: true });
      }
      peopleBySlot.set(slotId, group);
      slot.registered_count = Number(slot.registered_count || 0) + legacyWholeEveningRows.length;
    }
  }

  // Guests (leads) and the people they bring are signed up by the organizer for «Иду»: every game, like the players'
  // «Иду» (owner, 2026-10-14: guests must show in the sign-ups and in the posts after the announcement, not only in the roster).
  const guestRows = guests.filter((guest) => ['going', 'late'].includes(guest.response_status) && (!regularForecast || (guest.attendance_status !== 'no_show' && !guest.left_at)));
  if (guestRows.length) {
    for (const slot of rows) {
      const slotId = String(slot.id);
      const group = peopleBySlot.get(slotId) || [];
      for (const guest of guestRows) group.push({ id: String(guest.id), nickname: String(guest.display_name || 'Гость без профиля'), whole_evening: true, is_guest: true });
      peopleBySlot.set(slotId, group);
      slot.registered_count = Number(slot.registered_count || 0) + guestRows.length;
    }
  }

  // The evening judge is staff, not an extra player: whatever he answered, he never fills a playing seat. The judge is
  // the one assigned to the evening (owner, 2026-11-16: every registration shows «1 ведущий» and his nickname), not
  // only one who also answered «Иду» — that made the needed number jump between 10 and 11.
  const judgeId = (await eveningJudgeId(db, eveningId).catch(() => null)) ?? eveningPeople.find((person) => person.is_assigned_judge)?.player_id ?? null;
  const judge = await eveningJudgeIdentity(db, eveningId).catch(() => null) ?? (judgeId ? await db.get<{ id: string; nickname: string }>('SELECT id, nickname FROM players WHERE id = ?', [judgeId]).catch(() => null) : null);
  if (judgeId) {
    for (const slot of rows) {
      const slotId = String(slot.id);
      const group = (peopleBySlot.get(slotId) || []).filter((person) => person.id !== String(judgeId));
      peopleBySlot.set(slotId, group);
      slot.registered_count = group.length;
    }
  }

  const selectedSlotIds = new Set<string>();
  if (own) {
    const selectedRows = await db.all<any>(
      `SELECT r.slot_id
         FROM evening_slot_registrations r
         JOIN evening_game_slots s ON s.id = r.slot_id
        WHERE s.evening_id = ? AND r.participant_id = ?`,
      [eveningId, own.id],
    );
    for (const row of selectedRows) selectedSlotIds.add(String(row.slot_id));
  }

  const basePolicy = await loadEveningPrices(db, eveningId);
  // A club evening is priced by «как ходит» of the player who looks at it (owner, 2026-11-11): the plan carries his own price and cap.
  let personalClub: { tier: string; game: number; cap: number; flat?: number } | null = null;
  if (playerId && normalizeEveningFormat(evening.format) === 'CASUAL') {
    // A players table without the access columns (an old or minimal database) simply means the base price.
    const person = await db.get<any>('SELECT id, club_role, attends_sometimes, stopped_attending, from_other_city, club_flat_fee FROM players WHERE id = ?', [playerId]).catch(() => db.get<any>('SELECT id, club_role, attends_sometimes, stopped_attending, from_other_city FROM players WHERE id = ?', [playerId]).catch(() => null));
    if (person) { const tier = (await clubPriceTiers(db, [person], String(evening.starts_at || new Date().toISOString()), String(evening.id))).get(String(person.id)) ?? clubPriceTierOf(person); const flat = evening.status === 'completed' || evening.settled_at ? own?.club_flat_fee : person.club_flat_fee; personalClub = flat == null ? { tier, ...clubTierPrice(basePolicy, tier) } : { tier, game: Number(flat), cap: Number(flat), flat: Number(flat) }; }
  }
  const policy = personalClub ? { ...basePolicy, casual_game: personalClub.game, casual_cap: personalClub.cap } : basePolicy;
  const personalNovicePrice = playerId && normalizeEveningFormat(evening.format) === 'NOVICE'
    ? await novicePriceForPlayer(db, playerId, eveningId)
    : null;
  const slots = rows.map((row) => ({
    id: String(row.id),
    slot_number: Number(row.slot_number),
    status: String(row.status || 'open'),
    starts_at: row.starts_at,
    ends_at: row.ends_at,
    price: personalNovicePrice == null ? (personalClub ? personalClub.game : Number(row.price_rub ?? SLOT_PRICE)) : personalNovicePrice,
    // Players needed for this game, the judge not counted (the stored target includes him).
    target_players: Math.max(1, Number(row.target_players || TABLE_MIN_PLAYERS) - 1),
    registered_count: Number(row.registered_count || 0),
    selected: selectedSlotIds.has(String(row.id)),
    participants: peopleBySlot.get(String(row.id)) || [],
  }));

  // Every game needs 1 judge and the players (owner, 2026-11-16: 10, novices 8). The gathering size includes the judge,
  // so the players are always one less — whether the judge is already assigned or not.
  const requiredPlayers = Math.max(1, Number(settings.ready_players_per_slot || TABLE_MIN_PLAYERS) - 1);
  const requiredSlots = Number(settings.ready_slots_required || TABLE_MIN_READY_SLOTS);
  // A game is gathered with its judge and all its players (owner, 2026-11-16: «минимум 1 ведущий, 10 игроков»). Without an
  // assigned judge one more person is needed to judge (11 people, novices 9), as the gathering rule of 2026-10-16 says,
  // so the 17:00 decision and the auto-cancel keep working when the organizer has not assigned the judge yet.
  const ready = slots.filter((slot) => slot.registered_count >= requiredPlayers + (judge ? 0 : 1)).length;
  const selected = slots.filter((slot) => slot.selected);
  return {
    pricing: policy,
    // For the hint at the price: the player's own tariff and the others, so he sees what the price depends on.
    personal_price: personalClub ? { flat: personalClub.flat, tier: personalClub.tier, game: personalClub.game, cap: personalClub.cap, regular_cap: basePolicy.casual_cap, sometimes_cap: basePolicy.sometimes_cap, stopped_game: basePolicy.stopped_game, stopped_cap: basePolicy.stopped_cap } : null,
    event: {
      id: evening.id,
      title: evening.title,
      starts_at: evening.starts_at,
      ends_at: evening.ends_at,
      timezone: evening.timezone,
      venue: evening.venue,
      format: evening.format || 'CASUAL',
      status: evening.status,
      event_type: 'evening',
      price_per_game: normalizeEveningFormat(evening.format) === 'NOVICE' ? policy.novice_game : normalizeEveningFormat(evening.format) === 'RATING' ? policy.rating_entry : Number(personalClub ? personalClub.game : (settings.price_per_game ?? policy.casual_game)),
      max_evening_price: normalizeEveningFormat(evening.format) === 'CASUAL' ? policy.casual_cap : normalizeEveningFormat(evening.format) === 'NOVICE' ? policy.novice_cap : null,
      slot_duration_minutes: Number(settings.slot_duration_minutes || 60),
      slot_count: slots.length,
      assembled_slots: ready,
      required_slots: requiredSlots,
      required_players_per_slot: requiredPlayers,
      // «1 ведущий»: who judges the evening, shown in every registration (owner, 2026-11-16).
      judge: judge ? { id: judge.id == null ? null : String(judge.id), nickname: String(judge.nickname || 'Ведущий') } : null,
      assembled: ready >= requiredSlots,
    },
    slots,
    selection: {
      slot_ids: selected.map((slot) => slot.id),
      games: selected.length,
      total: calculateEveningSelectionTotal(evening.format, selected.map((slot) => slot.price), policy),
    },
  };
}
