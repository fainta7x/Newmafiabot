import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.ts';
import { createDatabaseConnection, type DatabaseWrapper } from '../db/index.ts';
import { generateOrganizerToken } from '../server/auth.ts';
import { ensureClubResultPostSchema } from '../server/services/clubResultPostService.ts';
import { ensureLiveGameCheckpointSchema } from '../server/services/liveGameCheckpointService.ts';

let db: DatabaseWrapper;
afterEach(() => { db?.sqlite.close(); });
async function setup() {
  db = createDatabaseConnection(':memory:');
  const app = await createApp(db);
  const cookie = `organizer_token=${generateOrganizerToken()}`;
  const now = new Date().toISOString();
  await db.run(`INSERT INTO tournaments (id,title,date,status,created_at,updated_at) VALUES ('mistake-demo','mistake-demo',?,'active',?,?),('keep','Keep',?,'active',?,?)`, [now,now,now,now,now,now]);
  await db.run(`INSERT INTO players (id,nickname,created_at,updated_at) VALUES ('p','Player',?,?)`, [now,now]);
  for (const id of ['mistake-demo','keep']) {
    await db.run(`INSERT INTO tournament_participants (id,tournament_id,player_id,display_name,participant_number) VALUES (?,?, 'p','Player',1)`, [`part-${id}`,id]);
    await db.run(`INSERT INTO tournament_games (id,tournament_id,game_number,status) VALUES (?,?,1,'planned')`, [`game-${id}`,id]);
    await db.run(`INSERT INTO tournament_game_seats (id,game_id,participant_id,seat_number) VALUES (?,?,?,1)`, [`seat-${id}`,`game-${id}`,`part-${id}`]);
    await db.run(`INSERT INTO tournament_registrations (id,tournament_id,player_id,status,registered_at,updated_at) VALUES (?,?, 'p','confirmed',?,?)`, [`reg-${id}`,id,now,now]);
    await db.run(`INSERT INTO tournament_payment_claims (id,tournament_id,player_id,state,updated_at) VALUES (?,?,'p','unpaid',?)`, [`pay-${id}`,id,now]);
  }
  // The actual target is an old unpublished event with no outstanding dispatch.
  await db.run("DELETE FROM telegram_dispatch_outbox WHERE entity_id='mistake-demo'");
  return { app, cookie, now, remove: () => request(app).delete('/api/tournaments/mistake-demo').set('Cookie',cookie) };
}

describe('deletion of mistaken/unplayed tournaments', () => {
  it('deletes exactly the active, all-planned tournament with FK and non-FK children; records the action', async () => {
    const { app, cookie, remove } = await setup();
    expect((await remove()).status).toBe(200);
    expect((await request(app).get('/api/tournaments/mistake-demo').set('Cookie',cookie)).status).toBe(404);
    for (const table of ['tournaments','tournament_participants','tournament_games','tournament_registrations','tournament_payment_claims']) {
      const field = table === 'tournaments' ? 'id' : 'tournament_id';
      expect(await db.get(`SELECT * FROM ${table} WHERE ${field}='mistake-demo'`)).toBeNull();
      expect(await db.get(`SELECT * FROM ${table} WHERE ${field}='keep'`)).toBeTruthy();
    }
    expect(await db.get("SELECT * FROM tournament_game_seats WHERE id='seat-mistake-demo'")).toBeNull();
    expect(await db.get("SELECT * FROM tournament_game_seats WHERE id='seat-keep'")).toBeTruthy();
    expect(await db.get("SELECT * FROM players WHERE id='p'")).toBeTruthy();
    expect(await db.get("SELECT * FROM telegram_dispatch_outbox WHERE entity_id='mistake-demo'")).toBeNull();
    expect(await db.get("SELECT * FROM telegram_dispatch_outbox WHERE entity_id='keep'")).toBeTruthy();
    expect(await db.get("SELECT * FROM tournament_evening_audit WHERE tournament_id='mistake-demo' AND action='delete'")).toBeTruthy();
    expect((await remove()).status).toBe(404);
  });
  it('blocks anonymous deletion', async () => {
    const { app } = await setup();
    expect((await request(app).delete('/api/tournaments/mistake-demo')).status).toBe(401);
  });
  it.each(['active','completed'])('blocks tournament with a %s game', async (status) => {
    const { remove } = await setup();
    await db.run('UPDATE tournament_games SET status=? WHERE id=?',[status,'game-mistake-demo']);
    expect((await remove()).status).toBe(409);
    expect(await db.get("SELECT * FROM tournaments WHERE id='mistake-demo'")).toBeTruthy();
  });
  it('blocks a paid registration and keeps all records untouched', async () => {
    const { remove } = await setup();
    await db.run("UPDATE tournament_payment_claims SET state='confirmed',confirmed_amount_rub=100 WHERE id='pay-mistake-demo'");
    expect((await remove()).status).toBe(409);
    expect(await db.get("SELECT * FROM tournament_registrations WHERE id='reg-mistake-demo'")).toBeTruthy();
  });
  it('blocks a published tournament', async () => {
    const { remove, now } = await setup();
    await db.run("UPDATE tournaments SET published_at=? WHERE id='mistake-demo'",[now]);
    expect((await remove()).status).toBe(409);
  });
  it('blocks while a tournament sync may be in flight', async () => {
    const { remove, now } = await setup();
    await db.run("INSERT INTO telegram_dispatch_outbox (dispatch_key,kind,entity_id,requested_at) VALUES ('tournament:mistake-demo','tournament','mistake-demo',?)", [now]);
    expect((await remove()).status).toBe(409);
    expect(await db.get("SELECT * FROM tournaments WHERE id='mistake-demo'")).toBeTruthy();
  });
  it('blocks archived Telegram announcement evidence even if registration was not published', async () => {
    const { remove, now } = await setup();
    await ensureClubResultPostSchema(db);
    await db.run("INSERT INTO club_result_posts (post_key,kind,status,created_at,updated_at) VALUES ('tournament-announce:mistake-demo','tournament-announce','sent',?,?)", [now,now]);
    expect((await remove()).status).toBe(409);
  });
  it('blocks a saved live checkpoint in an otherwise planned game', async () => {
    const { remove, now } = await setup();
    await ensureLiveGameCheckpointSchema(db);
    await db.run("INSERT INTO live_game_checkpoints (game_key,payload,saved_at) VALUES ('tournament:game-mistake-demo','{}',?)",[now]);
    expect((await remove()).status).toBe(409);
  });
  it('blocks a planned game that already has a protocol', async () => {
    const { remove, now } = await setup();
    await db.run("INSERT INTO tournament_game_protocols (id,game_id,status,created_at,updated_at) VALUES ('pr','game-mistake-demo','draft',?,?)", [now,now]);
    expect((await remove()).status).toBe(409);
  });
});
