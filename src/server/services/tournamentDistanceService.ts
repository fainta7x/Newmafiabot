import crypto from 'crypto';
import type { DatabaseWrapper } from '../../db/index.ts';
import { seatParticipantsAroundFixedGames, seatParticipantsByMode, type SeatingMode } from './tournamentSeatingPlan.ts';
import { recordTournamentGameEdit } from './tournamentGameEditPolicy.ts';

export class PlannedTournamentSeatingError extends Error {}

/** The active tournament keeps game/seat identities, judge assignments and all started-game data. */
export async function regeneratePlannedTournamentSeating(db: DatabaseWrapper, tournamentId: string, mode: SeatingMode, actorId: string | null) {
  return db.transaction(async tx => {
    const tournament = await tx.get<any>('SELECT status FROM tournaments WHERE id=?', [tournamentId]);
    if (tournament?.status !== 'active') throw new PlannedTournamentSeatingError('Перегенерация оставшихся игр доступна только в идущем турнире');
    const participants = await tx.all<{ id: string }>('SELECT id FROM tournament_participants WHERE tournament_id=? ORDER BY participant_number', [tournamentId]);
    if (participants.length !== 10) throw new PlannedTournamentSeatingError('Для рассадки требуется ровно 10 участников');
    const games = await tx.all<any>('SELECT * FROM tournament_games WHERE tournament_id=? ORDER BY game_number', [tournamentId]);
    if (games.some((g, i) => Number(g.game_number) !== i + 1)) throw new PlannedTournamentSeatingError('Нарушен порядок игр турнира');
    const canRedraw = (g: any) => g.status === 'planned' && !g.started_at && !g.completed_at;
    const planned = games.filter(canRedraw);
    if (!planned.length) throw new PlannedTournamentSeatingError('Нет не начатых игр для перегенерации');
    const seatsByGame = new Map<string, any[]>();
    for (const game of games) {
      const seats = await tx.all<any>('SELECT * FROM tournament_game_seats WHERE game_id=? ORDER BY seat_number', [game.id]);
      if (seats.length !== 10 || seats.some((s, i) => Number(s.seat_number) !== i + 1) || new Set(seats.map(s => s.participant_id)).size !== 10 || seats.some(s => !participants.some(p => p.id === s.participant_id))) throw new PlannedTournamentSeatingError('Некорректная рассадка игры');
      seatsByGame.set(game.id, seats);
      if (canRedraw(game)) {
        const saved = await tx.get('SELECT 1 FROM tournament_game_protocols WHERE game_id=? UNION ALL SELECT 1 FROM tournament_game_player_results WHERE game_id=? LIMIT 1', [game.id, game.id]);
        const deal = await tx.get('SELECT 1 FROM game_role_deals WHERE game_key=?', [`tournament:${game.id}`]);
        if (saved || deal || game.draft_protocol_json) throw new PlannedTournamentSeatingError(`В игре №${game.game_number} уже сохранён протокол или раздача. Перегенерация отменена`);
      }
    }
    let plan: Array<Array<{ id: string }>>;
    try {
      plan = seatParticipantsAroundFixedGames(participants, games.map(g => canRedraw(g) ? null : seatsByGame.get(g.id)!.map(s => ({ id: s.participant_id }))), mode);
    } catch (error) {
      throw new PlannedTournamentSeatingError(error instanceof Error ? error.message : 'Не удалось построить рассадку');
    }
    for (let i = 0; i < games.length; i += 1) {
      const game = games[i];
      if (!canRedraw(game)) continue;
      // Two phases preserve row IDs and both UNIQUE constraints while moving participants between seats.
      await tx.run('UPDATE tournament_game_seats SET seat_number=-seat_number WHERE game_id=?', [game.id]);
      for (let seat = 0; seat < plan[i].length; seat += 1) {
        await tx.run('UPDATE tournament_game_seats SET seat_number=?,role=NULL WHERE game_id=? AND participant_id=?', [seat + 1, game.id, plan[i][seat].id]);
      }
      await recordTournamentGameEdit(tx as DatabaseWrapper, { tournamentId, gameId: game.id, actorId, action: 'regenerate_seating', payload: { mode, before: seatsByGame.get(game.id)!.map(s => ({ participant_id: s.participant_id, seat_number: s.seat_number })), after: plan[i].map((p, seat) => ({ participant_id: p.id, seat_number: seat + 1 })) } });
    }
    await tx.run('UPDATE tournaments SET updated_at=? WHERE id=?', [new Date().toISOString(), tournamentId]);
    return { ready: true, participants_count: 10, games_count: games.length, seats_count: games.length * 10, regenerated_games_count: planned.length, already_prepared: false };
  });
}

export const normalizeTournamentGameCount = (value: unknown, fallback = 10): number => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return parsed;
};

export async function regenerateTournamentGames(
  db: DatabaseWrapper,
  tournamentId: string,
  chiefJudgeName: string | null,
  participants: Array<{ id: string }>,
  gameCount: number,
  mode: SeatingMode = 'unique',
): Promise<void> {
  const distance = normalizeTournamentGameCount(gameCount);
  if (participants.length !== 10) throw new Error('Для рассадки требуется ровно 10 участников');

  const existingGames = await db.all<any>('SELECT id FROM tournament_games WHERE tournament_id = ?', [tournamentId]);
  for (const game of existingGames) {
    await db.run('DELETE FROM tournament_game_seats WHERE game_id = ?', [game.id]);
  }
  await db.run('DELETE FROM tournament_games WHERE tournament_id = ?', [tournamentId]);

  // «Уникальная»: every block of ten games is a Latin square, nobody sits on one seat again before all ten were used;
  // «Полностью случайная» (owner, 2026-11-18): every game shuffled on its own.
  const seatingByGame = seatParticipantsByMode(participants, distance, mode);
  for (let gameNumber = 1; gameNumber <= distance; gameNumber += 1) {
    const gameId = crypto.randomUUID();
    await db.run(
      `INSERT INTO tournament_games (id, tournament_id, game_number, judge_name, status)
       VALUES (?, ?, ?, ?, 'planned')`,
      [gameId, tournamentId, gameNumber, chiefJudgeName || null],
    );

    const shuffled = seatingByGame[gameNumber - 1];
    for (let seatIndex = 0; seatIndex < 10; seatIndex += 1) {
      await db.run(
        `INSERT INTO tournament_game_seats (id, game_id, participant_id, seat_number, role)
         VALUES (?, ?, ?, ?, NULL)`,
        [crypto.randomUUID(), gameId, shuffled[seatIndex].id, seatIndex + 1],
      );
    }
  }
}

export function computeFlexibleStartReadiness(
  participants: any[],
  games: any[],
  gameCount: number,
) {
  const distance = normalizeTournamentGameCount(gameCount);
  const errors: string[] = [];
  let totalSeatsCount = 0;

  if (participants.length !== 10) {
    errors.push(`Необходимо ровно 10 участников (текущее: ${participants.length})`);
  } else if (new Set(participants.map((participant: any) => participant.player_id)).size !== 10) {
    errors.push('Все 10 участников турнира должны быть уникальными');
  }

  if (games.length !== distance) {
    errors.push(`Необходимо ${distance} игр (найдено: ${games.length})`);
  } else {
    const numbers = new Set(games.map((game: any) => Number(game.game_number)));
    for (let gameNumber = 1; gameNumber <= distance; gameNumber += 1) {
      if (!numbers.has(gameNumber)) errors.push(`Отсутствует игра №${gameNumber}`);
    }
  }

  for (const game of games) {
    const seats = game.seats || [];
    totalSeatsCount += seats.length;
    if (seats.length !== 10) {
      errors.push(`В игре №${game.game_number} должно быть ровно 10 мест (найдено: ${seats.length})`);
      continue;
    }
    if (new Set(seats.map((seat: any) => seat.participant_id)).size !== 10) {
      errors.push(`В игре №${game.game_number} есть дубликаты участников`);
    }
    const seatNumbers = seats.map((seat: any) => Number(seat.seat_number));
    if (new Set(seatNumbers).size !== 10 || Math.min(...seatNumbers) !== 1 || Math.max(...seatNumbers) !== 10) {
      errors.push(`В игре №${game.game_number} номера мест должны быть от 1 до 10 без дубликатов`);
    }
  }

  const expectedSeats = distance * 10;
  if (totalSeatsCount !== expectedSeats && !errors.some((error) => error.includes('мест'))) {
    errors.push(`Общее количество мест составляет ${totalSeatsCount} вместо ${expectedSeats}`);
  }

  return {
    ready: errors.length === 0,
    participants_count: participants.length,
    games_count: games.length,
    expected_games_count: distance,
    seats_count: totalSeatsCount,
    expected_seats_count: expectedSeats,
    errors,
  };
}

export async function computeFlexibleCompleteReadiness(
  db: DatabaseWrapper,
  tournamentId: string,
  gameCount: number,
) {
  const distance = normalizeTournamentGameCount(gameCount);
  const errors: string[] = [];
  const games = await db.all<any>(
    'SELECT * FROM tournament_games WHERE tournament_id = ? ORDER BY game_number ASC',
    [tournamentId],
  );

  if (games.length === 0) {
    errors.push('В турнире ещё нет запланированных игр');
  } else if (games.length !== distance) {
    errors.push(`Необходимо ${distance} игр (найдено: ${games.length})`);
  }

  const active = games.find((game: any) => game.status === 'active');
  if (active) errors.push(`В турнире есть активная игра №${active.game_number}. Сначала завершите её.`);

  const completedCount = games.filter((game: any) => game.status === 'completed').length;
  if (completedCount !== distance) {
    const remaining = Math.max(0, distance - completedCount);
    errors.push(`Ещё не сыграно или не завершено игр: ${remaining} (${completedCount} из ${distance} завершено)`);
  }

  for (const game of games) {
    const protocol = await db.get<any>('SELECT * FROM tournament_game_protocols WHERE game_id = ?', [game.id]);
    if (!protocol || protocol.status !== 'completed') {
      errors.push(`Игра №${game.game_number}: протокол не завершён`);
    } else if (!protocol.winner_team) {
      errors.push(`Игра №${game.game_number}: не указана победившая команда`);
    }

    const result = await db.get<any>('SELECT COUNT(*) AS count FROM tournament_game_player_results WHERE game_id = ?', [game.id]);
    if (Number(result?.count || 0) !== 10) {
      errors.push(`Игра №${game.game_number}: не найдены 10 результатов игроков`);
    }
  }

  return { isReady: errors.length === 0, errors, expected_games_count: distance, completed_games_count: completedCount };
}
