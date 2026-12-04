import { loadEveningPrices } from './eveningPriceSettingsService.ts';
import { randomUUID } from 'node:crypto';
import type { DatabaseWrapper } from '../../db/index.ts';
import { normalizeEveningFormat } from '../../lib/eveningFormat.ts';
import {
  calculateEveningSelectionTotal,
  ensureSlotsForEvening,
  loadEveningSlotPlan,
} from './eveningSlotPlanningService.ts';
import { releaseUnselectedEveningSeats, setParticipantResponse } from './eveningParticipantState.ts';
import { isEditableEvening } from '../../lib/eveningStatus.ts';

export async function replaceOrganizerPlayerSlotSelection(
  db: DatabaseWrapper,
  eveningId: string,
  playerId: string,
  rawSlotIds: unknown,
) {
  const { evening } = await ensureSlotsForEvening(db, eveningId);
  if (!isEditableEvening(evening)) {
    throw Object.assign(new Error('Закрытый или отменённый вечер менять нельзя'), { statusCode: 409 });
  }

  const player = await db.get<any>('SELECT id FROM players WHERE id = ? LIMIT 1', [playerId]);
  if (!player) throw Object.assign(new Error('Игрок не найден'), { statusCode: 404 });

  const available = await db.all<any>(
    "SELECT id, price_rub FROM evening_game_slots WHERE evening_id = ? AND status = 'open' ORDER BY slot_number",
    [eveningId],
  );
  const byId = new Map(available.map((slot) => [String(slot.id), slot]));
  const slotIds = Array.isArray(rawSlotIds)
    ? Array.from(new Set(rawSlotIds.map((value) => String(value || '').trim()).filter(Boolean)))
    : [];

  if (slotIds.some((slotId) => !byId.has(slotId))) {
    throw Object.assign(new Error('В выборе есть недоступная игра'), { statusCode: 400 });
  }

  const policy = await loadEveningPrices(db, eveningId);
  const estimate = calculateEveningSelectionTotal(
    evening.format,
    slotIds.map((slotId) => Number(byId.get(slotId)?.price_rub || 0)),
    policy,
  );
  const isCasual = normalizeEveningFormat(evening.format) === 'CASUAL';
  const now = new Date().toISOString();

  await db.transaction(async (tx) => {
    const current = await tx.get<any>('SELECT status,settled_at,starts_at FROM game_evenings WHERE id=?', [eveningId]);
    if (!isEditableEvening(current)) throw Object.assign(new Error('Вечер закрыт или отменён'), { statusCode: 409 });
    if (new Date(current.starts_at).getTime() !== new Date(evening.starts_at).getTime()) throw Object.assign(new Error('Расписание изменилось. Обновите игры и повторите выбор.'),{statusCode:409});
    let participant = await tx.get<any>(
      'SELECT id, response_status, attendance_status, amount_due, amount_paid, payment_status FROM evening_participants WHERE evening_id = ? AND player_id = ? LIMIT 1',
      [eveningId, playerId],
    );

    if (!participant) {
      const participantId = randomUUID();
      await tx.run(
        `INSERT INTO evening_participants
          (id, evening_id, player_id, response_status, registration_status,
           attendance_status, arrival_status, payment_status, amount_due, amount_paid,
           registered_at, created_at, updated_at)
         VALUES (?, ?, ?, 'unanswered', 'unanswered', 'pending', 'unknown', 'waived', 0, 0, ?, ?, ?)`,
        [participantId, eveningId, playerId, now, now, now],
      );
      participant = { id: participantId, amount_due: 0, amount_paid: 0, payment_status: 'waived' };
    }

    await tx.run(
      `DELETE FROM evening_slot_registrations
        WHERE participant_id = ?
          AND slot_id IN (SELECT id FROM evening_game_slots WHERE evening_id = ?)`,
      [participant.id, eveningId],
    );

    for (const slotId of slotIds) {
      await tx.run(
        `INSERT INTO evening_slot_registrations
          (id, slot_id, participant_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
        [randomUUID(), slotId, participant.id, now, now],
      );
    }

    // For a regular evening selected slots are only an estimate. The factual charge
    // is written later from completed protocols by reconcileRegularEveningPayments.
    if (!isCasual) {
      const paid = Number(participant.amount_paid || 0);
      const paymentStatus = estimate === 0
        ? 'waived'
        : paid >= estimate
          ? 'paid'
          : paid > 0
            ? 'partial'
            : 'unpaid';

      await tx.run(
        'UPDATE evening_participants SET amount_due = ?, payment_status = ?, updated_at = ? WHERE id = ?',
        [estimate, paymentStatus, now, participant.id],
      );
    }
    if (isCasual && participant.attendance_status && participant.attendance_status !== 'pending') {
      await releaseUnselectedEveningSeats(tx, eveningId, playerId);
    } else {
      const answer = slotIds.length ? (participant.response_status === 'late' ? 'late' : 'going') : (isCasual && participant.response_status !== 'declined' ? 'unanswered' : 'declined');
      await setParticipantResponse(tx, String(participant.id), answer, { source: 'organizer_slots', preserveSlotSelection: slotIds.length > 0 });
    }
  });

  return loadEveningSlotPlan(db, eveningId, playerId);
}
