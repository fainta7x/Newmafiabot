import { isOpenEvening } from '../../lib/eveningStatus.ts';
import { Router } from 'express';
import { isDeepStrictEqual } from 'node:util';
import { isCompletedClubGame } from '../services/completedClubGame.ts';
import { randomUUID } from 'node:crypto';
import { ensureEveningSeatingSchema } from '../services/eveningSeatBookingService.ts';
import { getDb, type DatabaseWrapper } from '../../db/index.ts';
import { normalizeEveningFormat } from '../../lib/eveningFormat.ts';
import { allowedTableSizes, isSupportedTableSize } from '../../lib/tableComposition.ts';
import { reconcileNoviceEveningCharges } from '../services/eveningSlotPlanningService.ts';
import { autoAssignEveningOrganizer, eveningJudgeIdentity, eveningOrganizerAssigned } from '../services/eveningStaffService.ts';
import { requireOrganizerAuth, type AuthenticatedRequest } from '../auth.ts';
import baseRouter from './gamesRoutesBase.ts';
import virtualRoleDealRouter from './virtualRoleDealRoutes.ts';
import { JudgeAssignmentError, resolveJudgeAssignment } from '../services/judgeAssignmentService.ts';
import { getEveningAttendanceFact, getEveningResponse } from '../../lib/eveningResponse.ts';
import { setParticipantAttendance } from '../services/eveningParticipantState.ts';
import { canonicalizeClubGameSave } from '../services/clubGameProtocolService.ts';
import { saveGameReplayFrames } from '../services/gameReplayFramesStore.ts';
import { reconcileClubGameTokenSettlement } from '../services/clubGameTokenSettlementService.ts';
import { runClubGamePostSaveTasks } from '../services/clubGamePostSaveService.ts';
import { refreshCorrectedGameStatsExclusion } from '../services/gameStatsExclusion.ts';
import { replaceGuestWithRegisteredPlayer, replaceSeatWithGuest, setGuestAttendance, swapSeatsInClubGame } from '../services/guestPlayerService.ts';
import { ENGINE_TEAM_NAMES, gameTeamOfRole } from '../../shared/gameRoles.ts';
import { clearLiveGameCheckpoint } from '../services/liveGameCheckpointService.ts';

const router = Router();

const safeJsonParse = <T = any>(value: unknown, fallback: T): T => {
  if (typeof value !== 'string' || !value.trim()) return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
};

const normalizeGame = (row: any) => {
  const clubProtocol = safeJsonParse<any>(row.protocol_text, null);
  const isClubProtocol = Boolean(clubProtocol && clubProtocol.version === 1 && clubProtocol.kind === 'club_evening_protocol');
  // The recorded broadcast frames are ~97% of a protocol (1.4 MB a game) and only the replay reads them, from the database.
  // Sending them with every list and every autosave made the protocol window hang on a phone (2026-10-26): leave them out
  // here, and the raw text that duplicates club_protocol too. A save without frames keeps the stored ones.
  if (isClubProtocol && clubProtocol.protocol) delete clubProtocol.protocol.replay_frames;
  const { protocol_text: _protocolText, ...rest } = row;
  return {
    ...(isClubProtocol ? rest : row),
    slots: safeJsonParse(row.slots_json, []),
    table_name: row.table_name ?? null,
    club_protocol: isClubProtocol ? clubProtocol : null,
    status: isClubProtocol ? (clubProtocol.protocol?.status || 'draft') : row.winner_team === 'draft' ? 'draft' : 'completed',
  };
};

const loadEveningGameSeatRows = async (db: DatabaseWrapper, eveningId: string, seats: any[]) => {
  // Table size (user-approved 2026-09-24): 10 players; a novice evening may seat 8 or 9.
  const evening = await db.get<any>('SELECT format FROM game_evenings WHERE id = ?', [eveningId]);
  const sizes = allowedTableSizes(evening?.format);
  const size = Array.isArray(seats) ? seats.length : 0;
  if (!sizes.includes(size)) {
    throw new Error(sizes.length > 1
      ? `Для игры новичков нужно от ${sizes[0]} до ${sizes[sizes.length - 1]} игроков`
      : 'Для игры необходимо выбрать ровно 10 игроков');
  }
  const seatNumbers = seats.map((seat) => Number(seat.seat_number));
  const ids = seats.map((seat) => String(seat.participant_id || ''));
  if (new Set(seatNumbers).size !== size || seatNumbers.some((seat) => !Number.isInteger(seat) || seat < 1 || seat > size)) throw new Error(`Места должны быть уникальными числами от 1 до ${size}`);
  if (ids.some((id) => !id) || new Set(ids).size !== size) throw new Error('Один участник не может занимать несколько мест');

  const placeholders = ids.map(() => '?').join(',');
  const registered = await db.all<any>(
    `SELECT ep.id AS participant_id, ep.player_id, NULL AS guest_placeholder_id, ep.evening_id, ep.response_status, ep.registration_status,
            ep.attendance_status, ep.arrival_status, p.nickname, p.full_name
       FROM evening_participants ep
       JOIN players p ON p.id = ep.player_id
      WHERE ep.id IN (${placeholders})
        AND NOT EXISTS (SELECT 1 FROM guest_player_placeholders gp WHERE gp.legacy_participant_id = ep.id)`,
    ids,
  );
  const guests = await db.all<any>(
    `SELECT gp.id AS participant_id, NULL AS player_id, gp.id AS guest_placeholder_id, gp.evening_id, gp.response_status, gp.registration_status,
            gp.attendance_status, gp.arrival_status, gp.display_name AS nickname, NULL AS full_name
       FROM guest_player_placeholders gp
      WHERE gp.id IN (${placeholders})`,
    ids,
  );
  const rows = [...registered, ...guests];
  if (rows.length !== size || rows.some((row: any) => String(row.evening_id) !== eveningId)) throw new Error('Все выбранные участники должны относиться к этому вечеру');
  return rows;
};

const validateEveningGameSeats = async (db: DatabaseWrapper, eveningId: string, seats: any[]) => {
  const rows = await loadEveningGameSeatRows(db, eveningId, seats);
  const absent = rows.filter((row: any) => !['attended_on_time', 'attended_late'].includes(getEveningAttendanceFact(row)));
  if (absent.length) throw new Error(`В игру можно посадить только фактически пришедших участников: ${absent.map((row: any) => row.nickname || row.full_name || row.participant_id).join(', ')}`);
  const byId = new Map(rows.map((row: any) => [String(row.participant_id), row]));
  return seats.map((seat) => {
    const source: any = byId.get(String(seat.participant_id));
    return {
      participant_id: String(seat.participant_id),
      player_id: source.player_id || null,
      guest_placeholder_id: source.guest_placeholder_id || null,
      seat_number: Number(seat.seat_number),
      display_name: source.nickname || source.full_name || 'Гость без профиля',
      role: seat.role ?? null,
    };
  }).sort((a, b) => a.seat_number - b.seat_number);
};

const markJudgeSelectedPlayersPresent = async (db: DatabaseWrapper, eveningId: string, seats: any[]) => {
  const rows = await loadEveningGameSeatRows(db, eveningId, seats);
  for (const row of rows) {
    if (['attended_on_time', 'attended_late'].includes(getEveningAttendanceFact(row))) continue;
    const fact = getEveningResponse(row) === 'late' ? 'attended_late' : 'attended_on_time';
    if (row.guest_placeholder_id) await setGuestAttendance(db, String(row.guest_placeholder_id), fact);
    else await setParticipantAttendance(db, String(row.participant_id), fact);
  }
};

const buildInitialClubProtocol = (seats: any[]) => ({
  version: 1,
  kind: 'club_evening_protocol',
  protocol: {
    game_id: '', status: 'draft', winner_team: null, end_reason: 'normal',
    ppk_culprit_participant_id: null, first_killed_participant_id: null,
    zero_round_voted_participant_id: null, best_move_participant_id: null,
    best_move_source: null, best_move_seats: [], best_moves: [], votes: [], shots: [],
    replacement: null, judge_notes: null, best_move_score: 0,
  },
  player_results: seats.map((seat) => ({
    participant_id: seat.participant_id, player_id: seat.player_id, guest_placeholder_id: seat.guest_placeholder_id,
    seat_number: seat.seat_number, display_name: seat.display_name, role: seat.role, exit_type: 'alive', exit_order: null,
    regular_fouls: 0, minor_technical_fouls: 0, major_technical_fouls: 0, technical_fouls: 0,
    judge_bonus: 0, protocol_bonus: 0, penalty_points: 0, disciplinary_penalty_points: 0,
    removal_reason: null, ci_points: 0, color_protocol: [], notes: null,
  })),
});

const clubSlotsFromResults = (results: any[]) => results.slice().sort((a, b) => Number(a.seat_number) - Number(b.seat_number)).map((result) => ({
  slot_num: Number(result.seat_number), participant_id: result.participant_id, player_id: result.player_id || null,
  guest_placeholder_id: result.guest_placeholder_id || null, nickname: result.display_name, role: result.role,
  team: result.role ? ENGINE_TEAM_NAMES[gameTeamOfRole(result.role) ?? 'red'] : null,
  exit_reason: result.exit_type || 'alive', fouls: result.regular_fouls || 0,
  minor_technical_fouls: result.minor_technical_fouls || 0, major_technical_fouls: result.major_technical_fouls || 0,
}));

router.post('/evening/:eveningId', requireOrganizerAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const eveningId = String(req.params.eveningId);
    const db = req.db || (await getDb());
    const evening = await db.get<any>('SELECT * FROM game_evenings WHERE id = ?', [eveningId]);
    if (!evening) return res.status(404).json({ error: 'Вечер не найден' });
    if (evening.settled_at || evening.status === 'completed') return res.status(409).json({ error: 'Завершённый вечер доступен только для чтения' });
    if (!['published', 'active'].includes(String(evening.status || ''))) return res.status(409).json({ error: 'Перед созданием игры опубликуйте вечер' });
    // Creating the first game starts a published evening, so it needs the evening's organizer too.
    if (String(evening.status) === 'published'
      && !(await eveningOrganizerAssigned(db, eveningId))
      && !(await autoAssignEveningOrganizer(db, eveningId, req.organizerPlayerId || null))) {
      return res.status(409).json({ error: 'Назначьте организатора вечера — без него вечер не начать.', code: 'organizer_required' });
    }
    const tableId = req.body?.evening_table_id ? String(req.body.evening_table_id) : null;
    if (tableId && !await db.get('SELECT id FROM evening_tables WHERE id = ? AND evening_id = ?', [tableId, eveningId])) return res.status(400).json({ error: 'Выбранный стол не относится к этому вечеру' });
    const delegatedJudgeId = req.delegatedPlayerId ? String(req.delegatedPlayerId) : null;
    // No judge chosen for this game: the «Судья вечера» runs it (owner decision 2026-09-30).
    const fallbackJudge = !req.body?.judge_player_id && !req.body?.judge_guest && !req.body?.judge_name ? await eveningJudgeIdentity(db, eveningId) : null;
    const requestedJudgeId = delegatedJudgeId || (req.body?.judge_player_id ? String(req.body.judge_player_id) : fallbackJudge?.id ?? null);
    const judge = await resolveJudgeAssignment(db, {
      judge_player_id: requestedJudgeId,
      judge_name: delegatedJudgeId ? null : (req.body?.judge_name ?? fallbackJudge?.nickname ?? null),
      required_format: requestedJudgeId ? String(evening.format || 'CASUAL') : undefined,
    });
    // Every game has a judge (user-approved 2026-09-24): a club player, or a named guest marked as such.
    if (!judge.judge_player_id && !((req.body?.judge_guest === true || (fallbackJudge && fallbackJudge.id === null)) && judge.judge_name)) {
      return res.status(400).json({ error: 'Выберите судью игры из клуба (или укажите судью-гостя).', code: 'judge_required' });
    }

    // Prepayment at the table (user-approved 2026-09-24): on NOVICE and RATING evenings a game
    // cannot start while a seated player still owes for the evening. Guests without a club
    // profile have no payment row and never block. The share of an evening extension is not a prepayment: it never blocks a game.
    if (['NOVICE', 'RATING'].includes(normalizeEveningFormat(evening.format))) {
      // Novice dues are estimates made at booking time; bring them to the canonical price
      // (free visits, level, selected games) before judging who still owes.
      const seatIds: string[] = (Array.isArray(req.body?.seats) ? req.body.seats : []).map((seat: any) => String(seat?.participant_id || '')).filter(Boolean);
      await reconcileNoviceEveningCharges(db, eveningId, seatIds);
      const unpaid = seatIds.length ? await db.all<any>(
        `SELECT ep.id AS participant_id, p.nickname, ep.amount_due, ep.amount_paid
           FROM evening_participants ep JOIN players p ON p.id = ep.player_id
          WHERE ep.evening_id = ? AND ep.id IN (${seatIds.map(() => '?').join(',')})
            AND COALESCE(ep.payment_status, '') <> 'waived' AND (ep.amount_due - COALESCE(ep.extension_due, 0)) > ep.amount_paid
          ORDER BY p.nickname COLLATE NOCASE`,
        [eveningId, ...seatIds],
      ) : [];
      if (unpaid.length) {
        return res.status(409).json({
          error: `Сначала отметьте предоплату: ${unpaid.map((row: any) => row.nickname).join(', ')}`,
          code: 'prepayment_required',
          unpaid: unpaid.map((row: any) => ({
            participant_id: String(row.participant_id), nickname: String(row.nickname || 'Игрок'),
            amount_due: Number(row.amount_due || 0), amount_paid: Number(row.amount_paid || 0),
          })),
        });
      }
    }

    // The chosen future game slot is explicit: a global_game_number is NOT
    // the same as an evening slot number. Do not guess a mapping.
    const plannedSlotId = req.body?.planned_slot_id ? String(req.body.planned_slot_id) : null;
    if (plannedSlotId) {
      const slot = await db.get<any>('SELECT id FROM evening_game_slots WHERE id=? AND evening_id=?', [plannedSlotId, eveningId]);
      if (!slot || !tableId) return res.status(400).json({ error: 'Укажите игру из плана и её стол' });
      await ensureEveningSeatingSchema(db);
    }
    const createdId = await db.transaction(async (tx: DatabaseWrapper) => {
      const currentEvening = await tx.get<any>('SELECT status, settled_at FROM game_evenings WHERE id=?', [eveningId]);
      if (!isOpenEvening(currentEvening)) {
        throw Object.assign(new Error('Вечер закрыт или отменён — создать игру нельзя'), { status: 409 });
      }
      await markJudgeSelectedPlayersPresent(tx, eveningId, req.body?.seats || []);
      const seats = await validateEveningGameSeats(tx, eveningId, req.body?.seats || []);
      if (judge.judge_player_id && seats.some((seat: any) => seat.player_id && String(seat.player_id) === String(judge.judge_player_id))) throw new Error('Судья этой игры не может одновременно быть игроком');
      const reusedDraft = await findOpenDraftWithSameSeats(tx, eveningId, tableId, seats);
      if (reusedDraft) return -reusedDraft;
      if (plannedSlotId && tableId) {
        const started = await tx.get('SELECT 1 AS started FROM evening_seat_plans WHERE evening_id=? AND slot_id=? AND table_id=? AND started=1 LIMIT 1', [eveningId, plannedSlotId, tableId]);
        if (started) throw Object.assign(new Error('Для выбранной игры и стола уже зафиксирована фактическая рассадка'), { status: 409 });
      }
      const now = new Date().toISOString();
      if (plannedSlotId && tableId) {
        // The actual judge-approved roster becomes the seated historical fact.
        // Remove only still-pending positions for this specific game/table;
        // other tables and other games keep their reservations.
        await tx.run('DELETE FROM evening_seat_plans WHERE evening_id=? AND slot_id=? AND table_id=? AND started=0', [eveningId, plannedSlotId, tableId]);
        for (const seat of seats) {
          if (!seat.player_id) continue;
          await tx.run(`INSERT INTO evening_seat_plans
            (id,evening_id,slot_id,table_id,seat_number,player_id,locked,started,created_at,updated_at)
            VALUES (?,?,?,?,?,?,1,1,?,?)`, [
              randomUUID(), eveningId, plannedSlotId, tableId, seat.seat_number, seat.player_id, now, now,
            ]);
        }
      }
      const next = await tx.get<any>('SELECT COALESCE(MAX(global_game_number), 0) + 1 AS next_number FROM games');
      const protocol = buildInitialClubProtocol(seats);
      const insert = await tx.run(
        `INSERT INTO games (evening_id, evening_table_id, global_game_number, game_date, winner_team, winner_label, judge_name, judge_player_id, protocol_text, slots_json, created_at)
         VALUES (?, ?, ?, ?, 'draft', 'Черновик', ?, ?, ?, ?, ?)`,
        [eveningId, tableId, Number(next?.next_number || 1), evening.starts_at || now, judge.judge_name, judge.judge_player_id, JSON.stringify(protocol), JSON.stringify(clubSlotsFromResults(protocol.player_results)), now],
      );
      const id = Number(insert.lastID); protocol.protocol.game_id = String(id);
      await tx.run('UPDATE games SET protocol_text = ? WHERE id = ?', [JSON.stringify(protocol), id]);
      if (evening.status === 'published') await tx.run('UPDATE game_evenings SET status = ?, updated_at = ? WHERE id = ? AND status = ?', ['active', now, eveningId, 'published']);
      return id;
    });
    // A negative id is an existing draft reused by `findOpenDraftWithSameSeats`.
    const reused = createdId < 0;
    const gameRowId = Math.abs(createdId);
    const row = await db.get(`SELECT g.*, et.name AS table_name, (SELECT ge.format FROM game_evenings ge WHERE ge.id = g.evening_id) AS evening_format FROM games g LEFT JOIN evening_tables et ON et.id = g.evening_table_id WHERE g.id = ?`, [gameRowId]);
    return res.status(reused ? 200 : 201).json(normalizeGame(row));
  } catch (err: any) { return res.status(err.status || 400).json({ error: err instanceof JudgeAssignmentError ? err.message : (err.message || 'Не удалось создать игру') }); }
});

/**
 * A second «create the game» for the same table and the same ten people while the first is still an unfinished draft returns that
 * draft instead of a new empty one (owner, 2026-10-31: «протокол задвоился»; game 28 was an empty draft made a minute before game 29).
 * Seats are compared by participant, the draft must be this evening's, this table's, not archived and not completed.
 */
export const findOpenDraftWithSameSeats = async (db: DatabaseWrapper, eveningId: string, tableId: string | null, seats: Array<{ participant_id: string }>): Promise<number | null> => {
  const wanted = seats.map((seat) => String(seat.participant_id)).sort().join('|');
  if (!wanted) return null;
  const drafts = await db.all<any>(
    `SELECT id, protocol_text FROM games WHERE evening_id = ? AND COALESCE(evening_table_id, '') = COALESCE(?, '') AND archived_at IS NULL AND winner_team = 'draft' ORDER BY id DESC`,
    [eveningId, tableId],
  );
  for (const draft of drafts) {
    const parsed = safeJsonParse<any>(draft.protocol_text, null);
    if (!parsed || parsed.kind !== 'club_evening_protocol' || isCompletedClubGame(parsed)) continue;
    const have = (parsed.player_results || []).map((item: any) => String(item.participant_id || '')).sort().join('|');
    if (have === wanted) return Number(draft.id);
  }
  return null;
};

/** A refusal of a protocol save, with the HTTP status the route answers. */
export class ProtocolSaveError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/**
 * One save of a club game's protocol (the protocol window, the end of a live game, a guarded data correction): the same
 * checks, settlement and follow-up tasks whoever saves. Returns the saved row.
 */
export async function saveClubEveningProtocol(db: DatabaseWrapper, gameId: number, body: any) {
  if (!Number.isInteger(gameId) || gameId <= 0) throw new ProtocolSaveError(400, 'Игра не найдена');
  const existing = await db.get<any>('SELECT * FROM games WHERE id = ?', [gameId]);
  if (!existing) throw new ProtocolSaveError(404, 'Игра не найдена');
  if (!existing.evening_id) throw new ProtocolSaveError(400, 'Это не игра обычного вечера');
  if (existing.archived_at) throw new ProtocolSaveError(409, 'Игра находится в архиве. Сначала восстановите её.');
  const incomingProtocol = body?.protocol; const rawResults = body?.player_results;
  if (!incomingProtocol || !Array.isArray(rawResults) || !isSupportedTableSize(rawResults.length)) throw new ProtocolSaveError(400, 'В протоколе нет результатов всех игроков стола');
  const previous = safeJsonParse<any>(existing.protocol_text, null);
  if (!previous || previous.kind !== 'club_evening_protocol' || previous.version !== 1) throw new ProtocolSaveError(400, 'У игры отсутствует структурированный клубный протокол');
  const previousStatus: 'draft' | 'completed' = previous.protocol?.status === 'completed' ? 'completed' : 'draft';
  const status: 'draft' | 'completed' = incomingProtocol.status === 'completed' ? 'completed' : 'draft';
  const canonical = canonicalizeClubGameSave(previous, incomingProtocol, rawResults, status);
  const winner = canonical.protocol.winner_team === 'red' ? 'Красные' : canonical.protocol.winner_team === 'black' ? 'Чёрные' : null;
  const hasJudgePatch = Object.prototype.hasOwnProperty.call(body || {}, 'judge_player_id') || Object.prototype.hasOwnProperty.call(body || {}, 'judge_name');
  const judge = hasJudgePatch ? await resolveJudgeAssignment(db, { judge_player_id: body?.judge_player_id ?? null, judge_name: body?.judge_name ?? null }) : { judge_player_id: existing.judge_player_id || null, judge_name: existing.judge_name || null };
  if (judge.judge_player_id && canonical.playerResults.some((item: any) => item.player_id && String(item.player_id) === String(judge.judge_player_id))) throw new ProtocolSaveError(400, 'Судья этой игры не может одновременно быть игроком');
  const now = new Date().toISOString();
  const completedAt = status === 'completed' ? (previousStatus === 'completed' ? previous.protocol?.completed_at || now : now) : null;
  const nextProtocol = { version: 1, kind: 'club_evening_protocol', protocol: { ...canonical.protocol, game_id: String(gameId), status, updated_at: now, completed_at: completedAt }, player_results: canonical.playerResults };
  const settlementContext = status === 'completed' ? (previousStatus === 'completed' ? 'correction' : 'completion') : (previousStatus === 'completed' ? 'reopen' : 'correction');
  // Identical retries do not decide whether a historical player was a novice again.
  // Only gameplay/protocol edits and status transitions invalidate that decision.
  const comparableProtocol = ({ updated_at: _updated, completed_at: _completed, replay_frames: _frames, ...facts }: any) => facts;
  const corrected = previousStatus !== status
    || !isDeepStrictEqual(comparableProtocol(previous.protocol), comparableProtocol(nextProtocol.protocol))
    || !isDeepStrictEqual(previous.player_results, nextProtocol.player_results);
  await db.transaction(async (tx: any) => {
    await tx.run(`UPDATE games SET winner_team = ?, winner_label = ?, judge_name = ?, judge_player_id = ?, protocol_text = ?, slots_json = ? WHERE id = ?`, [winner || 'draft', winner ? `Победа ${winner}` : 'Черновик', judge.judge_name, judge.judge_player_id, JSON.stringify(nextProtocol), JSON.stringify(clubSlotsFromResults(canonical.playerResults)), gameId]);
    if (corrected) await refreshCorrectedGameStatsExclusion(tx, gameId);
    if (canonical.replayFrames !== undefined) await saveGameReplayFrames(tx, gameId, canonical.replayFrames);
    await reconcileClubGameTokenSettlement(tx, gameId, { activateIfUntracked: previousStatus !== 'completed' && status === 'completed', context: settlementContext });
  });
  const row = await db.get(`SELECT g.*, et.name AS table_name, (SELECT ge.format FROM game_evenings ge WHERE ge.id = g.evening_id) AS evening_format FROM games g LEFT JOIN evening_tables et ON et.id = g.evening_table_id WHERE g.id = ?`, [gameId]);
  if (!row) throw new Error('Сохранённая игра не найдена после фиксации протокола');
  await runClubGamePostSaveTasks(db, { gameId, previousStatus, status, playerIds: canonical.playerResults.map((item: any) => String(item.player_id || '')).filter(Boolean), judgePlayerId: judge.judge_player_id || null });
  return row;
}

// The Elo part of the result blank for the organizer's protocol window (owner, 2026-10-27).
router.get('/:gameId/elo-blank', requireOrganizerAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { loadGameEloBlank } = await import('../services/clubResultData.ts');
    const blank = await loadGameEloBlank(req.db || (await getDb()), String(req.params.gameId));
    if (!blank) return res.status(404).json({ error: 'Игра не завершена или не найдена' });
    return res.json(blank);
  } catch (error: any) {
    console.error('[GAMES] Elo blank failed:', error);
    return res.status(500).json({ error: 'Не удалось загрузить Эло за игру' });
  }
});

router.put('/:gameId/evening-protocol', requireOrganizerAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const db = req.db || (await getDb());
    const row = await saveClubEveningProtocol(db, Number(req.params.gameId), req.body);
    // A finished game needs no server copy of its live session («Продолжить игру», AR04).
    if (req.body?.protocol?.status === 'completed') await clearLiveGameCheckpoint(db, `club:${Number(req.params.gameId)}`).catch(() => {});
    return res.json(normalizeGame(row));
  } catch (err: any) {
    const message = err instanceof JudgeAssignmentError ? err.message : (err.message || 'Не удалось сохранить протокол');
    // A refused save is how a finished live game loses data (game #20, 2026-10-23: the reason was nowhere to be found);
    // the reason goes to the log with the game and the kind of save.
    console.warn(`[PROTOCOL] save of game ${req.params.gameId} refused (${req.body?.protocol?.status === 'completed' ? 'completion' : 'draft'}): ${message}`);
    return res.status(err instanceof ProtocolSaveError ? err.status : 400).json({ error: message });
  }
});

router.put('/:gameId/seat-identity', requireOrganizerAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const gameId = Number(req.params.gameId); const seatNumber = Number(req.body?.seat_number);
    if (!Number.isInteger(gameId) || gameId <= 0) return res.status(400).json({ error: 'Игра не найдена' });
    if (!Number.isInteger(seatNumber) || seatNumber < 1 || seatNumber > 10) return res.status(400).json({ error: 'Укажите место от 1 до 10' });
    const replacementPlayerId = String(req.body?.replacement_player_id || '').trim();
    const guestNickname = String(req.body?.guest?.nickname || '').trim();
    const swapWithSeat = req.body?.swap_with_seat === undefined ? null : Number(req.body.swap_with_seat);
    if (swapWithSeat !== null && (!Number.isInteger(swapWithSeat) || swapWithSeat < 1 || swapWithSeat > 10)) return res.status(400).json({ error: 'Укажите второе место от 1 до 10' });
    if (!replacementPlayerId && !guestNickname && swapWithSeat === null) return res.status(400).json({ error: 'Выберите игрока или укажите имя гостя' });
    const db = req.db || (await getDb());
    const existing = await db.get<any>('SELECT * FROM games WHERE id=?', [gameId]);
    if (!existing) return res.status(404).json({ error: 'Игра не найдена' });
    if (!existing.evening_id) return res.status(400).json({ error: 'Это не игра обычного вечера' });
    if (existing.archived_at) return res.status(409).json({ error: 'Сначала восстановите игру из архива' });
    const previous = safeJsonParse<any>(existing.protocol_text, null);
    const previousStatus: 'draft' | 'completed' = previous?.protocol?.status === 'completed' ? 'completed' : 'draft';
    const replacement = swapWithSeat !== null
      ? await swapSeatsInClubGame(db, { gameId, seatA: seatNumber, seatB: swapWithSeat })
      : guestNickname && !replacementPlayerId
      ? await replaceSeatWithGuest(db, { gameId, seatNumber, nickname: guestNickname })
      : await replaceGuestWithRegisteredPlayer(db, { gameId, seatNumber, replacementPlayerId });
    if ((replacement.changed || replacement.idempotent) && previousStatus === 'completed') {
      await db.transaction(async (tx) => reconcileClubGameTokenSettlement(tx, gameId, { activateIfUntracked: false, context: 'correction' }));
      // The player who left the seat gets their statistics recounted too.
      const playerIds = [...new Set([...replacement.envelope.player_results.map((item: any) => String(item.player_id || '')), String((replacement as any).oldPlayerId || '')].filter(Boolean))];
      await runClubGamePostSaveTasks(db, { gameId, eveningId: String(existing.evening_id), previousStatus: 'completed', status: 'completed', playerIds, judgePlayerId: existing.judge_player_id || null });
    }
    const row = await db.get(`SELECT g.*, et.name AS table_name, (SELECT ge.format FROM game_evenings ge WHERE ge.id = g.evening_id) AS evening_format FROM games g LEFT JOIN evening_tables et ON et.id=g.evening_table_id WHERE g.id=?`, [gameId]);
    return res.json(normalizeGame(row));
  } catch (err: any) { return res.status(400).json({ error: err.message || 'Не удалось заменить гостя' }); }
});

router.use('/:gameId/virtual-deal', virtualRoleDealRouter);
router.use(baseRouter);
export default router;
