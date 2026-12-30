import { validatedClubFlatFee } from '../../db/ensurePersonalClubPriceSchema.ts';
import { Router } from 'express';
import { getDb, type DatabaseWrapper } from '../../db/index.ts';
import { ensureClubOperationsSchema } from '../../db/ensureClubOperationsSchema.ts';
import { normalizeEveningFormat } from '../../lib/eveningFormat.ts';
import { canHostEveningFormat } from '../../lib/hostFormats.ts';
import { requireOrganizerAuth } from '../auth.ts';
import { JudgeAssignmentError, resolveJudgeAssignment } from '../services/judgeAssignmentService.ts';
import { paymentStatusForAmount, setClosedEveningParticipantPaid, setClosedEveningParticipantPaidAmount } from '../services/closedEveningPaymentService.ts';
import { countCompletedEveningGames, isRegularFeeFreeByStaffRule, reconcileOtherFormatExtensions, reconcileRegularEveningPayments } from '../services/eveningPaymentPricingService.ts';
import { EXTENSION_MAX_AMOUNT, EXTENSION_MAX_GAMES } from '../services/eveningExtensionService.ts';
import { reconcileNoviceEveningCharges } from '../services/eveningSlotPlanningService.ts';
import { manualReminderSlot, sendEveningPaymentReminders } from '../services/eveningPaymentReminderService.ts';
import { enqueueTelegramEveningSync } from '../services/telegramSyncOutboxService.ts';
import { kickVkLiveEveningSync } from '../services/vkLiveEveningSyncWorker.ts';

const router = Router();

async function loadStaff(db: DatabaseWrapper, eveningId: string) {
  await ensureClubOperationsSchema(db);
  const evening = await db.get<any>('SELECT id, title, status, format FROM game_evenings WHERE id = ? LIMIT 1', [eveningId]);
  if (!evening) return null;

  const assignment = await db.get<any>(`
    SELECT s.evening_id, s.organizer_player_id, s.judge_player_id, s.judge_guest_name, s.assigned_at, s.updated_at,
           p.nickname AS organizer_nickname, j.nickname AS judge_nickname
      FROM evening_staff_assignments s
      LEFT JOIN players p ON p.id = s.organizer_player_id
      LEFT JOIN players j ON j.id = s.judge_player_id
     WHERE s.evening_id = ?
     LIMIT 1
  `, [eveningId]);

  // «Организатор вечера» can be any player (owner decision 2026-09-28): club organizers first,
  // then the players of this evening, so the list stays short on a phone.
  const organizers = await db.all<any>(`
    SELECT p.id, p.nickname, p.club_role, p.judge_level,
           CASE WHEN COALESCE(p.club_role, 'member') = 'organizer' THEN 1 ELSE 0 END AS is_club_organizer
      FROM players p
     WHERE COALESCE(p.contact_status, 'normal') != 'blocked'
       AND COALESCE(p.source, '') != 'legacy_guest_migrated'
       AND (
         COALESCE(p.club_role, 'member') = 'organizer'
         OR p.id IN (
           SELECT ep.player_id FROM evening_participants ep
            WHERE ep.evening_id = ?
              AND (ep.attendance_status = 'attended' OR ep.response_status IN ('going', 'late') OR ep.registration_status IN ('going', 'late'))
         )
         OR p.id = (SELECT organizer_player_id FROM evening_staff_assignments WHERE evening_id = ?)
       )
     ORDER BY is_club_organizer DESC, p.nickname COLLATE NOCASE
  `, [eveningId, eveningId]);

  // «Судья вечера» choices: players who may host this kind of evening («Может вести»).
  const judges = (await db.all<any>(`
    SELECT id, nickname, club_role, judge_level, host_formats
      FROM players
     WHERE COALESCE(contact_status, 'normal') != 'blocked'
       AND COALESCE(source, '') != 'legacy_guest_migrated'
     ORDER BY nickname COLLATE NOCASE
  `)).filter((player: any) => canHostEveningFormat(player, evening.format))
    .map(({ host_formats: _hostFormats, ...player }: any) => player);

  const gameJudges = await db.all<any>(`
    SELECT g.id AS game_id, g.global_game_number, g.judge_player_id, g.judge_name,
           p.nickname AS linked_judge_nickname
      FROM games g
      LEFT JOIN players p ON p.id = g.judge_player_id
     WHERE g.evening_id = ? AND g.archived_at IS NULL
     ORDER BY g.global_game_number ASC
  `, [eveningId]);

  return {
    evening,
    organizer: assignment?.organizer_player_id ? {
      player_id: assignment.organizer_player_id,
      nickname: assignment.organizer_nickname || null,
      assigned_at: assignment.assigned_at,
      updated_at: assignment.updated_at,
    } : null,
    judge: assignment?.judge_player_id ? {
      player_id: assignment.judge_player_id,
      nickname: assignment.judge_nickname || null,
    } : assignment?.judge_guest_name ? { player_id: null, nickname: assignment.judge_guest_name } : null,
    organizers,
    judges,
    game_judges: gameJudges.map((game: any) => ({
      game_id: game.game_id,
      game_number: game.global_game_number,
      player_id: game.judge_player_id || null,
      nickname: game.linked_judge_nickname || game.judge_name || null,
      linked: Boolean(game.judge_player_id),
    })),
  };
}

async function loadPayments(db: DatabaseWrapper, eveningId: string) {
  const evening = await db.get<any>(
    'SELECT id, title, status, settled_at, default_price, format, starts_at FROM game_evenings WHERE id = ? LIMIT 1',
    [eveningId],
  );
  if (!evening) return null;

  const participants = await db.all<any>(`
    SELECT ep.id, ep.player_id, p.nickname, ep.attendance_status,
           ep.payment_status, ep.amount_due, ep.extension_due, ep.amount_paid, ep.club_flat_fee,
           p.club_role, p.judge_level, p.game_level,
           CASE WHEN EXISTS (
             SELECT 1 FROM evening_fee_waivers w
              WHERE w.participant_id = ep.id AND w.evening_id = ep.evening_id
           ) THEN 1 ELSE 0 END AS fee_waived,
           CASE WHEN EXISTS (
             SELECT 1 FROM evening_fee_waiver_migration_diagnostics d
              WHERE d.participant_id = ep.id AND d.evening_id = ep.evening_id
                AND d.status = 'needs_review'
           ) THEN 1 ELSE 0 END AS fee_review_required,
           (
             SELECT d.status FROM evening_fee_waiver_migration_diagnostics d
              WHERE d.participant_id = ep.id AND d.evening_id = ep.evening_id
              LIMIT 1
           ) AS fee_review_status,
           (
             SELECT d.reason FROM evening_fee_waiver_migration_diagnostics d
              WHERE d.participant_id = ep.id AND d.evening_id = ep.evening_id
              LIMIT 1
           ) AS fee_review_reason
      FROM evening_participants ep
      JOIN players p ON p.id = ep.player_id
     WHERE ep.evening_id = ?
       AND ep.attendance_status = 'attended'
     ORDER BY p.nickname COLLATE NOCASE
  `, [eveningId]);
  // Same source as reconcileRegularEveningPayments: the evening's organizer is not charged.
  const staffTable = await db.get<any>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'evening_staff_assignments' LIMIT 1");
  const staff = staffTable
    ? await db.get<any>('SELECT organizer_player_id FROM evening_staff_assignments WHERE evening_id = ? LIMIT 1', [eveningId])
    : null;
  const staffPlayerId = staff?.organizer_player_id ? String(staff.organizer_player_id) : null;

  const extensions = (await db.all<any>('SELECT id, games_count, amount, note, created_at FROM evening_extensions WHERE evening_id = ? ORDER BY created_at ASC, id ASC', [eveningId]))
    .map((row: any) => ({ id: String(row.id), games_count: Number(row.games_count), amount: Number(row.amount), note: row.note || null, created_at: String(row.created_at) }));

  return {
    evening: {
      id: evening.id,
      title: evening.title,
      status: evening.status,
      settled_at: evening.settled_at || null,
      closed: evening.status === 'completed' || Boolean(evening.settled_at),
      format: normalizeEveningFormat(evening.format),
    },
    participants: await Promise.all(participants.map(async (participant: any) => ({
      ...participant,
      novice_free: false,
      fee_waived: Boolean(participant.fee_waived),
      // CASUAL follows the owner's 2026-10-06 rule (only the owner, and the assigned organizer on older evenings); other formats keep the organizer free.
      staff_exempt: normalizeEveningFormat(evening.format) === 'CASUAL'
        ? isRegularFeeFreeByStaffRule(evening.starts_at, String(participant.player_id), staffPlayerId)
        : Boolean(staffPlayerId && String(participant.player_id) === staffPlayerId),
      fee_review_required: Boolean(participant.fee_review_required),
      fee_review_status: participant.fee_review_status || null,
      fee_review_reason: participant.fee_review_reason || null,
      amount_due: Number(participant.amount_due || 0),
      extension_due: Number(participant.extension_due || 0),
      amount_paid: Number(participant.amount_paid || 0),
    }))),
    extensions,
  };
}

router.get('/:id/staff', requireOrganizerAuth, async (req, res) => {
  try {
    const db = req.db || (await getDb());
    const staff = await loadStaff(db, String(req.params.id));
    if (!staff) return res.status(404).json({ error: 'Вечер не найден' });
    return res.json(staff);
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось загрузить команду вечера' });
  }
});

router.patch('/:id/staff', requireOrganizerAuth, async (req, res) => {
  try {
    const db = req.db || (await getDb());
    await ensureClubOperationsSchema(db);
    const eveningId = String(req.params.id);
    const evening = await db.get<any>('SELECT id, format, status FROM game_evenings WHERE id = ? LIMIT 1', [eveningId]);
    if (!evening) return res.status(404).json({ error: 'Вечер не найден' });

    // «Судья вечера» (owner decision 2026-09-30): set or change at any time before a game; null clears it.
    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'judge_player_id') || Object.prototype.hasOwnProperty.call(req.body || {}, 'judge_guest_name')) {
      const requestedJudge = req.body.judge_player_id === null ? '' : String(req.body.judge_player_id || '').trim();
      const rawGuest = req.body?.judge_guest_name;
      if (rawGuest != null && (typeof rawGuest !== 'string' || Array.from(rawGuest).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) || rawGuest.trim().length > 80 || !rawGuest.trim())) return res.status(400).json({ error: 'Введите имя внешнего судьи (1–80 символов)' });
      const guestName = typeof rawGuest === 'string' ? rawGuest.trim() : null;
      if (requestedJudge && guestName) return res.status(400).json({ error: 'Выберите судью из клуба или укажите внешнего судью' });
      let judgeId: string | null = null;
      if (requestedJudge) {
        try {
          judgeId = (await resolveJudgeAssignment(db, { judge_player_id: requestedJudge, required_format: String(evening.format || 'CASUAL') })).judge_player_id;
        } catch (error) {
          if (error instanceof JudgeAssignmentError) return res.status(400).json({ error: error.message });
          throw error;
        }
      }
      const oldJudge = await db.get<{ judge_player_id: string | null; judge_guest_name: string | null }>('SELECT judge_player_id, judge_guest_name FROM evening_staff_assignments WHERE evening_id = ?', [eveningId]);
      const stamp = new Date().toISOString();
      await db.run(`
        INSERT INTO evening_staff_assignments (evening_id, organizer_player_id, judge_player_id, judge_guest_name, assigned_at, updated_at)
        VALUES (?, NULL, ?, ?, ?, ?)
        ON CONFLICT(evening_id) DO UPDATE SET judge_player_id = excluded.judge_player_id, judge_guest_name = excluded.judge_guest_name, updated_at = excluded.updated_at
      `, [eveningId, judgeId, guestName, stamp, stamp]);
      if (evening.status === 'published' && (String(oldJudge?.judge_player_id || '') !== String(judgeId || '') || String(oldJudge?.judge_guest_name || '') !== String(guestName || ''))) {
        await enqueueTelegramEveningSync(db, eveningId).catch((error) => console.warn('[EVENING STAFF] Telegram sync failed:', error));
        kickVkLiveEveningSync(db);
      }
      if (req.body?.organizer_player_id === undefined) return res.json(await loadStaff(db, eveningId));
    }

    const requestedOrganizer = req.body?.organizer_player_id;
    if (requestedOrganizer === null) {
      // Only the organizer is removed; the evening judge stays.
      await db.run('UPDATE evening_staff_assignments SET organizer_player_id = NULL, updated_at = ? WHERE evening_id = ?', [new Date().toISOString(), eveningId]);
      if (normalizeEveningFormat(evening.format) === 'CASUAL') {
        await reconcileRegularEveningPayments(db, eveningId);
        await reconcileOtherFormatExtensions(db, eveningId);
      }
      return res.json(await loadStaff(db, eveningId));
    }

    const organizerPlayerId = String(requestedOrganizer || '').trim();
    if (!organizerPlayerId) return res.status(400).json({ error: 'Выбери организатора вечера или передай null для снятия назначения' });

    const organizer = await db.get<any>(`
      SELECT id, nickname, club_role
        FROM players
       WHERE id = ?
         AND COALESCE(contact_status, 'normal') != 'blocked'
         AND COALESCE(source, '') != 'legacy_guest_migrated'
         AND (
           COALESCE(club_role, 'member') = 'organizer'
           OR id IN (
             SELECT ep.player_id FROM evening_participants ep
              WHERE ep.evening_id = ?
                AND (ep.attendance_status = 'attended' OR ep.response_status IN ('going', 'late') OR ep.registration_status IN ('going', 'late'))
           )
         )
       LIMIT 1
    `, [organizerPlayerId, eveningId]);
    // Same set as the picker: club organizers and the players of this evening.
    if (!organizer) return res.status(400).json({ error: 'Организатором вечера можно назначить организатора клуба или игрока, который идёт на этот вечер' });

    const now = new Date().toISOString();
    await db.run(`
      INSERT INTO evening_staff_assignments (evening_id, organizer_player_id, assigned_at, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(evening_id) DO UPDATE SET
        organizer_player_id = excluded.organizer_player_id,
        updated_at = excluded.updated_at
    `, [eveningId, organizerPlayerId, now, now]);

    if (normalizeEveningFormat(evening.format) === 'CASUAL') {
      await reconcileRegularEveningPayments(db, eveningId);
      await reconcileOtherFormatExtensions(db, eveningId);
    }

    return res.json(await loadStaff(db, eveningId));
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось назначить организатора вечера' });
  }
});

router.get('/:id/payments', requireOrganizerAuth, async (req, res) => {
  try {
    const db = req.db || (await getDb());
    const eveningId = String(req.params.id);
    await ensureClubOperationsSchema(db);
    await reconcileRegularEveningPayments(db, eveningId);
    await reconcileNoviceEveningCharges(db, eveningId);
    await reconcileOtherFormatExtensions(db, eveningId);
    const payments = await loadPayments(db, eveningId);
    if (!payments) return res.status(404).json({ error: 'Вечер не найден' });
    return res.json(payments);
  } catch (error: any) {
    return res.status(error?.statusCode || 500).json({ error: error?.message || 'Не удалось загрузить оплаты вечера' });
  }
});

// «Продлить вечер» (owner, 2026-10-12): the organizer enters how many games the extension covered and the amount the club paid;
// it is split between the players of those last games (not the organizer and the judge) and charged at once (owner, 2026-10-19).
router.post('/:id/extensions', requireOrganizerAuth, async (req, res) => {
  try {
    const db = req.db || (await getDb());
    await ensureClubOperationsSchema(db);
    const eveningId = String(req.params.id);
    const evening = await db.get<any>('SELECT id FROM game_evenings WHERE id = ? LIMIT 1', [eveningId]);
    if (!evening) return res.status(404).json({ error: 'Вечер не найден' });
    const gamesCount = Number(req.body?.games_count);
    const amount = Number(req.body?.amount);
    if (!Number.isInteger(gamesCount) || gamesCount < 1 || gamesCount > EXTENSION_MAX_GAMES) {
      return res.status(400).json({ error: `Укажите, сколько игр было в продлении: от 1 до ${EXTENSION_MAX_GAMES}` });
    }
    if (!Number.isInteger(amount) || amount < 1 || amount > EXTENSION_MAX_AMOUNT) {
      return res.status(400).json({ error: 'Укажите сумму продления целым числом рублей' });
    }
    const note = String(req.body?.note || '').trim().slice(0, 200) || null;
    // The extension is tied to the games played so far (owner, 2026-10-19), so games played later do not move it.
    const gamesNow = await countCompletedEveningGames(db, eveningId);
    await db.run(
      'INSERT INTO evening_extensions (id, evening_id, games_count, amount, note, created_by, created_at, games_total_at_entry) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [crypto.randomUUID(), eveningId, gamesCount, amount, note, null, new Date().toISOString(), gamesNow],
    );
    await reconcileRegularEveningPayments(db, eveningId);
    await reconcileOtherFormatExtensions(db, eveningId);
    return res.status(201).json(await loadPayments(db, eveningId));
  } catch (error: any) {
    return res.status(error?.statusCode || 500).json({ error: error?.message || 'Не удалось добавить продление' });
  }
});

router.delete('/:id/extensions/:extensionId', requireOrganizerAuth, async (req, res) => {
  try {
    const db = req.db || (await getDb());
    await ensureClubOperationsSchema(db);
    const eveningId = String(req.params.id);
    const removed = await db.run('DELETE FROM evening_extensions WHERE id = ? AND evening_id = ?', [String(req.params.extensionId), eveningId]);
    if (!removed?.changes) return res.status(404).json({ error: 'Продление не найдено' });
    await reconcileRegularEveningPayments(db, eveningId);
    await reconcileOtherFormatExtensions(db, eveningId);
    return res.json(await loadPayments(db, eveningId));
  } catch (error: any) {
    return res.status(error?.statusCode || 500).json({ error: error?.message || 'Не удалось убрать продление' });
  }
});

// «Напомнить должникам» (owner, 2026-10-05): a personal message to everybody who still owes for the evening, at most one a day each.
router.post('/:id/payment-reminders', requireOrganizerAuth, async (req, res) => {
  try {
    const db = req.db || (await getDb());
    const evening = await db.get<any>('SELECT id FROM game_evenings WHERE id = ? LIMIT 1', [String(req.params.id)]);
    if (!evening) return res.status(404).json({ error: 'Вечер не найден' });
    const result = await sendEveningPaymentReminders(db, String(req.params.id), manualReminderSlot());
    return res.json({ success: true, ...result });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось отправить напоминания' });
  }
});

// Explicit correction of the base charge on one closed club evening, never a new receipt.
router.patch('/:id/payments/:participantId/club-flat-fee', requireOrganizerAuth, async (req, res) => {
  try {
    const db = req.db || (await getDb());
    await ensureClubOperationsSchema(db);
    const eveningId = String(req.params.id);
    const participantId = String(req.params.participantId);
    const fee = validatedClubFlatFee(req.body?.club_flat_fee);
    await db.transaction(async tx => {
      const evening = await tx.get<any>('SELECT format, status, settled_at FROM game_evenings WHERE id=?', [eveningId]);
      if (!evening) throw Object.assign(new Error('Вечер не найден'), { statusCode: 404 });
      if (normalizeEveningFormat(evening.format) !== 'CASUAL' || evening.status === 'cancelled' || !(evening.status === 'completed' || evening.settled_at))
        throw Object.assign(new Error('Коррекция доступна только для закрытого клубного вечера'), { statusCode: 409 });
      const participant = await tx.get<any>('SELECT id, attendance_status FROM evening_participants WHERE id=? AND evening_id=?', [participantId, eveningId]);
      if (!participant) throw Object.assign(new Error('Игрок не найден в вечере'), { statusCode: 404 });
      if (participant.attendance_status !== 'attended') throw Object.assign(new Error('Игрок не присутствовал'), { statusCode: 409 });
      await tx.run('UPDATE evening_participants SET club_flat_fee=? WHERE id=? AND evening_id=?', [fee, participantId, eveningId]);
      await reconcileRegularEveningPayments(tx, eveningId, participantId);
    });
    return res.json(await loadPayments(db, eveningId));
  } catch (error: any) { return res.status(error?.statusCode || 500).json({ error: error?.message || 'Не удалось исправить начисление' }); }
});

router.patch('/:id/payments/:participantId', requireOrganizerAuth, async (req, res) => {
  try {
    const db = req.db || (await getDb());
    await ensureClubOperationsSchema(db);
    const eveningId = String(req.params.id);
    const participantId = String(req.params.participantId);
    const paid = req.body?.paid;
    const waived = req.body?.waived;
    // «Получено» — the sum the player has paid so far (a part of the evening's price), set by hand.
    const amountPaid = req.body?.amount_paid;
    if (typeof paid !== 'boolean' && typeof waived !== 'boolean' && typeof amountPaid !== 'number') {
      return res.status(400).json({ error: 'Передай paid=true/false, waived=true/false или amount_paid' });
    }

    const evening = await db.get<any>(
      'SELECT id, title, format, status, settled_at FROM game_evenings WHERE id = ? LIMIT 1',
      [eveningId],
    );
    if (!evening) return res.status(404).json({ error: 'Вечер не найден' });

    const participant = await db.get<any>(`
      SELECT ep.*, p.nickname
        FROM evening_participants ep
        JOIN players p ON p.id = ep.player_id
       WHERE ep.id = ? AND ep.evening_id = ?
       LIMIT 1
    `, [participantId, eveningId]);
    if (!participant) return res.status(404).json({ error: 'Игрок не найден в этом вечере' });
    if (participant.attendance_status !== 'attended') return res.status(400).json({ error: 'Оплата отмечается только для фактически пришедших игроков' });

    if (typeof waived === 'boolean') {
      // «Подарить вечер» also works on a novice evening (owner, 2026-10-22: experienced players and guests there owe nothing).
      if (!['CASUAL', 'NOVICE'].includes(normalizeEveningFormat(evening.format))) {
        return res.status(400).json({ error: 'Явное освобождение этим действием доступно только для обычного клубного вечера и вечера новичков' });
      }
      const now = new Date().toISOString();
      if (waived) {
        await db.run(`
          INSERT INTO evening_fee_waivers (participant_id, evening_id, reason, waived_at, updated_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(participant_id) DO UPDATE SET
            evening_id = excluded.evening_id,
            reason = excluded.reason,
            updated_at = excluded.updated_at
        `, [participantId, eveningId, String(req.body?.reason || '').trim() || null, now, now]);
        await db.run('DELETE FROM evening_fee_waiver_migration_diagnostics WHERE participant_id = ? AND evening_id = ?', [participantId, eveningId]);
      } else {
        await db.run('DELETE FROM evening_fee_waivers WHERE participant_id = ? AND evening_id = ?', [participantId, eveningId]);
        await db.run(`
          UPDATE evening_fee_waiver_migration_diagnostics
             SET status = 'resolved_charge', updated_at = ?
           WHERE participant_id = ? AND evening_id = ?
        `, [now, participantId, eveningId]);
      }
      await reconcileRegularEveningPayments(db, eveningId);
      // Novice charges skip waived participants, so the gift itself zeroes the sum; taking it back recounts the evening.
      if (normalizeEveningFormat(evening.format) === 'NOVICE') {
        if (waived) await db.run("UPDATE evening_participants SET amount_due = 0, payment_status = CASE WHEN amount_paid > 0 THEN 'paid' ELSE 'waived' END, updated_at = ? WHERE id = ?", [now, participantId]);
        else await reconcileNoviceEveningCharges(db, eveningId);
      }
      await reconcileOtherFormatExtensions(db, eveningId);
      return res.json(await loadPayments(db, eveningId));
    }

    await reconcileRegularEveningPayments(db, eveningId);
    await reconcileOtherFormatExtensions(db, eveningId);
    const refreshed = await db.get<any>('SELECT amount_due, amount_paid, payment_status FROM evening_participants WHERE id = ?', [participantId]);
    const due = Math.max(0, Number(refreshed?.amount_due || 0));
    if (due === 0) return res.status(400).json({ error: 'Для этого игрока взнос за вечер не требуется' });

    const closed = evening.status === 'completed' || Boolean(evening.settled_at);
    const now = new Date().toISOString();
    if (typeof amountPaid === 'number') {
      if (!Number.isFinite(amountPaid) || amountPaid < 0 || amountPaid > due) return res.status(400).json({ error: `Сумма должна быть от 0 до ${due} ₽` });
      if (closed) {
        await setClosedEveningParticipantPaidAmount(db, participantId, amountPaid);
      } else {
        const target = Math.round(amountPaid * 100) / 100;
        await db.run('UPDATE evening_participants SET amount_paid = ?, payment_status = ?, updated_at = ? WHERE id = ?', [target, paymentStatusForAmount(target, due), now, participantId]);
      }
    } else if (closed) {
      await setClosedEveningParticipantPaid(db, participantId, paid);
    } else {
      await db.run(
        'UPDATE evening_participants SET amount_paid = ?, payment_status = ?, updated_at = ? WHERE id = ?',
        [paid ? due : 0, paid ? 'paid' : 'unpaid', now, participantId],
      );
    }

    const payments = await loadPayments(db, eveningId);
    return res.json(payments);
  } catch (error: any) {
    return res.status(error?.statusCode || 500).json({ error: error?.message || 'Не удалось изменить оплату игрока' });
  }
});

router.post('/:id/participants', requireOrganizerAuth, async (req, res, next) => {
  try {
    const db = req.db || (await getDb());
    const evening = await db.get<any>('SELECT format FROM game_evenings WHERE id = ? LIMIT 1', [String(req.params.id)]);
    if (evening && normalizeEveningFormat(evening.format) === 'CASUAL') {
      req.body = { ...(req.body || {}), amount_due: 0, amount_paid: 0 };
    }
    return next();
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось проверить тариф вечера' });
  }
});

router.post('/:id/participants/bulk', requireOrganizerAuth, async (req, res, next) => {
  try {
    const db = req.db || (await getDb());
    const evening = await db.get<any>('SELECT format FROM game_evenings WHERE id = ? LIMIT 1', [String(req.params.id)]);
    if (evening && normalizeEveningFormat(evening.format) === 'CASUAL') {
      req.body = { ...(req.body || {}), amount_due: 0 };
    }
    return next();
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось проверить тариф вечера' });
  }
});

router.patch('/:id/participants/bulk', requireOrganizerAuth, async (req, res, next) => {
  try {
    const db = req.db || (await getDb());
    const evening = await db.get<any>('SELECT format FROM game_evenings WHERE id = ? LIMIT 1', [String(req.params.id)]);
    if (evening && normalizeEveningFormat(evening.format) === 'CASUAL' && Array.isArray(req.body?.updates)) {
      req.body = {
        ...req.body,
        updates: req.body.updates.map((update: any) => {
          const { amount_due: _ignoredLegacyAmountDue, ...rest } = update || {};
          return rest;
        }),
      };
    }
    return next();
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Не удалось проверить тариф вечера' });
  }
});

router.post('/:id/settle', requireOrganizerAuth, async (req, res, next) => {
  try {
    const db = req.db || (await getDb());
    await reconcileRegularEveningPayments(db, String(req.params.id));
    await reconcileNoviceEveningCharges(db, String(req.params.id));
    return next();
  } catch (error: any) {
    return res.status(error?.statusCode || 500).json({ error: error?.message || 'Не удалось пересчитать стоимость вечера' });
  }
});

export default router;
