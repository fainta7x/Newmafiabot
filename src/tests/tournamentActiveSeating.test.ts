import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.ts';
import { createDatabaseConnection, type DatabaseWrapper } from '../db/index.ts';
import { generateOrganizerToken } from '../server/auth.ts';
import { regenerateTournamentGames, regeneratePlannedTournamentSeating } from '../server/services/tournamentDistanceService.ts';

const opened: DatabaseWrapper[] = [];
afterEach(() => { while (opened.length) opened.pop()!.sqlite.close(); });

async function setup(managed = true) {
  const db = createDatabaseConnection(':memory:'); opened.push(db);
  const app = await createApp(db);
  const now = new Date().toISOString();
  await db.run("INSERT INTO tournaments(id,title,date,status,tournament_evening_flow,created_at,updated_at) VALUES ('t','Кубок',?,'draft',?,?,?)", [now, managed ? 1 : 0, now, now]);
  const participants = [];
  for (let i = 1; i <= 10; i += 1) {
    await db.run('INSERT INTO players(id,nickname,created_at,updated_at) VALUES (?,?,?,?)', [`p${i}`, `Игрок ${i}`, now, now]);
    await db.run("INSERT INTO tournament_participants(id,tournament_id,player_id,display_name,participant_number) VALUES (?,'t',?,?,?)", [`tp${i}`, `p${i}`, `Игрок ${i}`, i]);
    if (managed) await db.run("INSERT INTO tournament_registrations(id,tournament_id,player_id,status,slot_number,registered_at,updated_at) VALUES (?,'t',?,'confirmed',?,?,?)", [`r${i}`, `p${i}`, i, now, now]);
    participants.push({ id: `tp${i}` });
  }
  await regenerateTournamentGames(db, 't', 'Судья', participants, 10);
  await db.run("UPDATE tournaments SET status='active' WHERE id='t'");
  const games = await db.all<any>('SELECT * FROM tournament_games WHERE tournament_id=? ORDER BY game_number', ['t']);
  await db.run("UPDATE tournament_games SET status='completed',started_at=?,completed_at=?,winner_team='red' WHERE id=?", [now, now, games[0].id]);
  await db.run("UPDATE tournament_games SET status='active',started_at=? WHERE id=?", [now, games[1].id]);
  await db.run("UPDATE tournament_game_seats SET role='citizen'");
  await db.run("INSERT INTO tournament_game_protocols(id,game_id,status,winner_team,created_at,updated_at,completed_at) VALUES ('protocol',?,'completed','red',?,?,?)", [games[0].id, now, now, now]);
  await db.run("INSERT INTO tournament_game_player_results(id,game_id,participant_id,judge_bonus) VALUES ('result',?,'tp1',0.5)", [games[0].id]);
  return { db, app, games, cookie: `organizer_token=${generateOrganizerToken()}` };
}
const seats = (db: DatabaseWrapper) => db.all<any>('SELECT * FROM tournament_game_seats ORDER BY id');

describe('regenerate only unstarted tournament games', () => {
  it('redraws all games after tournament launch but before the first game, without cancellation', async () => {
    const { db, app, cookie, games } = await setup();
    await db.run('DELETE FROM tournament_game_player_results');
    await db.run('DELETE FROM tournament_game_protocols');
    await db.run("UPDATE tournament_games SET status='planned',started_at=NULL,completed_at=NULL,winner_team=NULL");
    const response = await request(app).post('/api/tournaments/t/generate-seating').set('Cookie', cookie).send({mode:'unique'});
    expect(response.status).toBe(200);
    expect(response.body.regenerated_games_count).toBe(10);
    expect((await db.get<any>("SELECT status FROM tournaments WHERE id='t'"))?.status).toBe('active');
    expect((await db.all<any>('SELECT id FROM tournament_games ORDER BY game_number')).map(g=>g.id)).toEqual(games.map(g=>g.id));
  });
  for (const managed of [true, false]) for (const mode of ['unique', 'random']) {
    it(`endpoint mode=${mode}, managed=${managed}: preserves identities and started data`, async () => {
      const { db, app, games, cookie } = await setup(managed);
      const beforeGames = await db.all('SELECT * FROM tournament_games ORDER BY id');
      const before = await seats(db);
      const protocol = await db.all('SELECT * FROM tournament_game_protocols');
      const results = await db.all('SELECT * FROM tournament_game_player_results');
      const response = await request(app).post('/api/tournaments/t/generate-seating').set('Cookie', cookie).send({ mode });
      expect(response.status).toBe(200);
      expect(response.body.regenerated_games_count).toBe(8);
      expect(await db.all('SELECT * FROM tournament_games ORDER BY id')).toEqual(beforeGames);
      expect(await db.all('SELECT * FROM tournament_game_protocols')).toEqual(protocol);
      expect(await db.all('SELECT * FROM tournament_game_player_results')).toEqual(results);
      const after = await seats(db);
      const protectedIds = new Set([games[0].id, games[1].id]);
      expect(after.filter(s => protectedIds.has(s.game_id))).toEqual(before.filter(s => protectedIds.has(s.game_id)));
      expect(after.map(s => s.id)).toEqual(before.map(s => s.id));
      expect(after.filter(s => !protectedIds.has(s.game_id)).every(s => s.role === null)).toBe(true);
      for (const game of games) expect(new Set(after.filter(s => s.game_id === game.id).map(s => s.participant_id)).size).toBe(10);
      if (mode === 'unique') for (let i = 1; i <= 10; i += 1) expect(new Set(after.filter(s => s.participant_id === `tp${i}`).map(s => s.seat_number)).size).toBe(10);
      expect(await db.all("SELECT * FROM tournament_evening_audit WHERE action='regenerate_seating'")).toHaveLength(8);
    });
  }

  it('reserves a game started out of order when generating the earlier unstarted rows', async () => {
    const { db, games } = await setup();
    await db.run("UPDATE tournament_games SET status='active',started_at=? WHERE id=?", [new Date().toISOString(), games[8].id]);
    const before = await db.all('SELECT * FROM tournament_game_seats WHERE game_id=? ORDER BY id', [games[8].id]);
    await regeneratePlannedTournamentSeating(db, 't', 'unique', 'organizer');
    expect(await db.all('SELECT * FROM tournament_game_seats WHERE game_id=? ORDER BY id', [games[8].id])).toEqual(before);
    for (let i = 1; i <= 10; i += 1) expect(new Set((await seats(db)).filter(s => s.participant_id === `tp${i}`).map(s => s.seat_number)).size).toBe(10);
  });

  it('does not erase a saved planned-game protocol; rejection changes no seats', async () => {
    const { db, games } = await setup();
    await db.run('UPDATE tournament_games SET draft_protocol_json=? WHERE id=?', ['{"notes":"saved"}', games[4].id]);
    const before = await seats(db);
    await expect(regeneratePlannedTournamentSeating(db, 't', 'random', 'organizer')).rejects.toThrow('протокол');
    expect(await seats(db)).toEqual(before);
  });

  it('rolls every seat change back if a later game write fails', async () => {
    const { db, games } = await setup();
    const before = await seats(db);
    await db.exec(`CREATE TRIGGER fail_later_seat BEFORE UPDATE ON tournament_game_seats WHEN NEW.game_id='${games[4].id}' BEGIN SELECT RAISE(ABORT,'test seat failure'); END`);
    await expect(regeneratePlannedTournamentSeating(db, 't', 'random', 'organizer')).rejects.toThrow('test seat failure');
    expect(await seats(db)).toEqual(before);
  });

  it('refuses completed/correction tournaments and no remaining games; endpoint requires organizer', async () => {
    const { db, app, cookie } = await setup();
    expect((await request(app).post('/api/tournaments/t/generate-seating').send({ mode: 'random' })).status).toBe(401);
    for (const status of ['completed','correction','cancelled']) {
      await db.run('UPDATE tournaments SET status=?', [status]);
      await expect(regeneratePlannedTournamentSeating(db, 't', 'random', 'organizer')).rejects.toThrow('идущем');
    }
    await db.run("UPDATE tournaments SET status='active'");
    await db.run("UPDATE tournament_games SET status='completed'");
    expect((await request(app).post('/api/tournaments/t/generate-seating').set('Cookie', cookie).send({ mode: 'random' })).status).toBeGreaterThanOrEqual(400);
  });

  it('refuses impossible unique history atomically while random keeps the fixed rows', async () => {
    const { db, games } = await setup();
    const first = await db.all<any>('SELECT participant_id,seat_number FROM tournament_game_seats WHERE game_id=?', [games[0].id]);
    await db.run('UPDATE tournament_game_seats SET seat_number=-seat_number WHERE game_id=?', [games[1].id]);
    for (const seat of first) await db.run('UPDATE tournament_game_seats SET seat_number=? WHERE game_id=? AND participant_id=?', [seat.seat_number,games[1].id,seat.participant_id]);
    const before = await seats(db);
    await expect(regeneratePlannedTournamentSeating(db, 't', 'unique', 'organizer')).rejects.toThrow('повтор мест');
    expect(await seats(db)).toEqual(before);
    await regeneratePlannedTournamentSeating(db, 't', 'random', 'organizer');
    expect((await seats(db)).filter(s => s.game_id === games[1].id)).toEqual(before.filter(s => s.game_id === games[1].id));
  });

  it.each([true,false])('game start and regeneration are atomic, managed=%s', async managed => {
    const { db, app, games, cookie } = await setup(managed);
    await db.run("UPDATE tournament_games SET status='completed',completed_at=? WHERE id=?", [new Date().toISOString(),games[1].id]);
    const roles=['citizen','citizen','citizen','citizen','citizen','citizen','sheriff','mafia','mafia','don'];
    for (let seat=1;seat<=10;seat+=1) await db.run('UPDATE tournament_game_seats SET role=? WHERE game_id=? AND seat_number=?',[roles[seat-1],games[2].id,seat]);
    const before = await db.all('SELECT * FROM tournament_game_seats WHERE game_id=? ORDER BY id',[games[2].id]);
    const [start,regenerate] = await Promise.all([
      request(app).post(`/api/tournaments/t/games/${games[2].id}/start`).set('Cookie',cookie),
      request(app).post('/api/tournaments/t/generate-seating').set('Cookie',cookie).send({mode:'random'}),
    ]);
    expect(regenerate.status).toBe(200);
    expect([200,400]).toContain(start.status);
    if(start.status===200) expect(await db.all('SELECT * FROM tournament_game_seats WHERE game_id=? ORDER BY id',[games[2].id])).toEqual(before);
    else expect((await db.get<any>('SELECT status FROM tournament_games WHERE id=?',[games[2].id]))?.status).toBe('planned');
  });
});
