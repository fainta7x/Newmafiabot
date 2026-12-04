import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app';
import { createDatabaseConnection, type DatabaseWrapper } from '../db/index';
import { generatePlayerSessionToken } from '../server/auth';
import { registerGoingParticipantsForAllGames } from '../server/services/eveningParticipantState';

const now = '2026-09-09T15:00:00.000Z';

describe('player evening slot route hotfix', () => {
  let db: DatabaseWrapper;
  let app: Awaited<ReturnType<typeof createApp>>;

  beforeEach(async () => {
    db = createDatabaseConnection(':memory:');
    app = await createApp(db);

    await db.run(
      `INSERT INTO players
       (id,nickname,lifecycle_status,source,elo,tokens,game_level,club_stage,created_at,updated_at)
       VALUES ('slot-player','Slot Player','normal','test',1000,0,'club','CLUB_PLAYER',?,?)`,
      [now, now],
    );
    await db.run(
      `INSERT INTO game_evenings
       (id,title,starts_at,timezone,format,status,capacity,default_price,created_at,updated_at)
       VALUES ('slot-evening','Slot evening','2026-09-11T20:00:00+03:00','Europe/Moscow','CASUAL','published',20,100,?,?)`,
      [now, now],
    );
  });

  afterEach(() => {
    try { db.sqlite.close(); } catch {}
  });

  const auth = () => ({ Cookie: `player_token=${generatePlayerSessionToken('slot-player')}` });

  it('mounts the exact player GET/PUT endpoint used by PlayerEventSlotDetail and persists a selection', async () => {
    const loaded = await request(app)
      .get('/api/player/evenings/slot-evening/slots')
      .set(auth());

    expect(loaded.status, JSON.stringify(loaded.body)).toBe(200);
    expect(loaded.body.event).toMatchObject({ id: 'slot-evening', format: 'CASUAL' });
    expect(loaded.body.slots.length).toBeGreaterThan(0);
    expect(loaded.body.selection.slot_ids).toEqual([]);
    expect(loaded.body.pricing).toMatchObject({ casual_game: 100, casual_cap: 400, rating_entry: 500 });

    const selectedId = loaded.body.slots[0].id;
    const saved = await request(app)
      .put('/api/player/evenings/slot-evening/slots')
      .set(auth())
      .send({ slot_ids: [selectedId] });

    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.selection.slot_ids).toEqual([selectedId]);
    expect(saved.body.selection.games).toBe(1);
    expect(saved.body.selection.total).toBe(100);
    expect(saved.body.pricing).toEqual(loaded.body.pricing);

    const participant = await db.get<any>(
      `SELECT response_status, amount_due
         FROM evening_participants
        WHERE evening_id = 'slot-evening' AND player_id = 'slot-player'`,
    );
    expect(participant?.response_status).toBe('going');
    expect(Number(participant?.amount_due || 0)).toBe(0);

    const cancelled = await request(app)
      .put('/api/player/evenings/slot-evening/slots')
      .set(auth())
      .send({ slot_ids: [] });

    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(cancelled.body.selection.slot_ids).toEqual([]);
    expect(cancelled.body.selection.games).toBe(0);

    const reselected = await request(app)
      .put('/api/player/evenings/slot-evening/slots')
      .set(auth())
      .send({ slot_ids: [selectedId] });

    expect(reselected.status, JSON.stringify(reselected.body)).toBe(200);
    expect(reselected.body.selection.slot_ids).toEqual([selectedId]);
    expect(reselected.body.selection.games).toBe(1);
  });

  it('allows an approved out-of-town club player to edit a regular evening plan without changing recorded attendance or RSVP', async () => {
    await db.run("UPDATE players SET from_other_city=1, club_role='guest' WHERE id='slot-player'");
    const loaded = await request(app).get('/api/player/evenings/slot-evening/slots').set(auth());
    expect(loaded.status).toBe(200);
    const ids = loaded.body.slots.map((slot: any) => slot.id);
    expect(ids.length).toBeGreaterThan(1);
    const first = await request(app).put('/api/player/evenings/slot-evening/slots').set(auth()).send({ slot_ids: ids });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    await db.run("UPDATE evening_participants SET attendance_status='attended',arrival_status='on_time' WHERE evening_id='slot-evening' AND player_id='slot-player'");
    const changed = await request(app).put('/api/player/evenings/slot-evening/slots').set(auth()).send({ slot_ids: [ids[1]] });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(changed.body.selection.slot_ids).toEqual([ids[1]]);
    expect(await db.get("SELECT attendance_status,arrival_status,response_status,amount_due FROM evening_participants WHERE evening_id='slot-evening' AND player_id='slot-player'")).toMatchObject({ attendance_status: 'attended', arrival_status: 'on_time', response_status: 'going', amount_due: 0 });
    // Simulate an already reconciled factual bill before another forecast edit.
    await db.run("UPDATE evening_participants SET amount_due=200,amount_paid=100,payment_status='partial' WHERE evening_id='slot-evening' AND player_id='slot-player'");
    const cleared = await request(app).put('/api/player/evenings/slot-evening/slots').set(auth()).send({ slot_ids: [] });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    await registerGoingParticipantsForAllGames(db);
    const refreshed = await request(app).get('/api/player/evenings/slot-evening/slots').set(auth());
    expect(refreshed.body.selection.slot_ids).toEqual([]);
    expect(refreshed.body.slots.every((slot: any) => !slot.participants.some((p: any) => p.id === 'slot-player'))).toBe(true);
    expect(await db.get<any>("SELECT response_status,amount_due,amount_paid,payment_status FROM evening_participants WHERE evening_id='slot-evening' AND player_id='slot-player'")).toMatchObject({ response_status:'going', amount_due:200, amount_paid:100, payment_status:'partial' });
  });

  it('returns player-auth errors from the mounted route instead of the API catch-all 404', async () => {
    const response = await request(app).get('/api/player/evenings/slot-evening/slots');
    expect(response.status).toBe(401);
    expect(response.body.error).toBe('Player authentication required.');
    expect(response.body.error).not.toBe('API endpoint not found');
  });
});
