import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.ts';
import { createDatabaseConnection, type DatabaseWrapper } from '../db/index.ts';
import { generateOrganizerToken, generatePlayerSessionToken } from '../server/auth.ts';

const opened: DatabaseWrapper[] = [];
const savedEnv = {
  bot: process.env.BOT_API_SECRET,
  organizer: process.env.ORGANIZER_NOTIFICATION_IDS,
  telegram: process.env.TELEGRAM_BOT_TOKEN,
};
afterEach(() => {
  while (opened.length) {
    try { opened.pop()?.sqlite.close(); } catch { /* closed */ }
  }
  for (const [name, value] of [
    ['BOT_API_SECRET', savedEnv.bot],
    ['ORGANIZER_NOTIFICATION_IDS', savedEnv.organizer],
    ['TELEGRAM_BOT_TOKEN', savedEnv.telegram],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

async function setup() {
  process.env.BOT_API_SECRET = 'test-rsvp-cross-channel-secret';
  process.env.ORGANIZER_NOTIFICATION_IDS = '777';
  delete process.env.TELEGRAM_BOT_TOKEN;

  const db = createDatabaseConnection(':memory:');
  opened.push(db);
  const app = await createApp(db);
  const now = new Date().toISOString();
  await db.run(
    `INSERT INTO players (id,nickname,telegram_user_id,contact_status,lifecycle_status,game_level,club_stage,created_at,updated_at)
     VALUES ('cross-player','Сквозной игрок','750001','normal','normal','club','CLUB_PLAYER',?,?)`,
    [now, now],
  );
  await db.run(
    `INSERT INTO game_evenings (id,title,starts_at,timezone,format,status,capacity,default_price,created_at,updated_at)
     VALUES ('cross-evening','Проверка регистраций',?,'Europe/Moscow','CASUAL','published',20,100,?,?)`,
    [new Date(Date.now() + 2 * 86400_000).toISOString(), now, now],
  );
  const bot = () => request(app).post('/api/bot/evenings/cross-evening/respond')
    .set('X-Bot-Token', 'test-rsvp-cross-channel-secret');
  const participant = () => db.get<any>(
    "SELECT id,response_status,registration_status,attendance_status,arrival_status FROM evening_participants WHERE evening_id='cross-evening' AND player_id='cross-player'",
  );
  const bookedSlots = async () => (await db.all<any>(
    `SELECT s.id FROM evening_slot_registrations r
     JOIN evening_game_slots s ON s.id=r.slot_id
     JOIN evening_participants ep ON ep.id=r.participant_id
     WHERE ep.evening_id='cross-evening' AND ep.player_id='cross-player' ORDER BY s.slot_number`,
  )).map(row => String(row.id));
  const alerts = async () => (await db.all<any>(
    "SELECT event_type FROM telegram_message_outbox WHERE category='organizer' AND event_type IN ('evening_signed_up','evening_cancelled_by_player') ORDER BY rowid",
  )).map(row => row.event_type);
  return { app, db, bot, participant, bookedSlots, alerts };
}

describe('canonical participant mutation across Telegram and organizer CRM', () => {
  it('loads and saves exact Telegram game selections in the canonical player plan', async () => {
    const { app, db, participant, bookedSlots } = await setup();
    const url = '/api/bot/evenings/cross-evening/slots';
    const token = 'test-rsvp-cross-channel-secret';
    const read = () => request(app).get(url).query({ telegram_user_id: '750001' }).set('X-Bot-Token', token);
    const save = (ids: string[]) => request(app).put(url).set('X-Bot-Token', token)
      .send({ telegram_user_id: '750001', slot_ids: ids });
    const first = await read();
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.slots.length).toBeGreaterThanOrEqual(3);
    const ids = first.body.slots.map((slot: { id: string }) => slot.id);
    expect(first.body.slots.every((slot: { selected: boolean }) => !slot.selected)).toBe(true);
    expect((await request(app).put(url).send({ telegram_user_id: '750001', slot_ids: [ids[0]] })).status).toBe(401);
    const saved = await save([ids[0], ids[2]]);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(await bookedSlots()).toEqual([ids[0], ids[2]]);
    expect(await participant()).toMatchObject({ response_status: 'going', attendance_status: 'pending' });
    expect((await read()).body.slots.filter((slot: { selected: boolean }) => slot.selected)
      .map((slot: { id: string }) => slot.id)).toEqual([ids[0], ids[2]]);
    expect((await save(['different-evening-slot'])).status).toBe(400);
    expect(await bookedSlots()).toEqual([ids[0], ids[2]]);
    expect((await save([ids[1]])).status).toBe(200);
    expect(await bookedSlots()).toEqual([ids[1]]);
    expect((await save([])).status).toBe(200);
    expect(await bookedSlots()).toEqual([]);
    await db.run("UPDATE game_evenings SET status='cancelled' WHERE id='cross-evening'");
    expect((await save([ids[0]])).status).toBe(409);
  });

  it('keeps RSVP and slots consistent as Telegram changes its quick answer', async () => {
    const { app, db, bot, participant, bookedSlots, alerts } = await setup();
    const slotsResponse = await request(app).get('/api/bot/evenings/cross-evening/slots')
      .set('X-Bot-Token', 'test-rsvp-cross-channel-secret');
    expect(slotsResponse.status, JSON.stringify(slotsResponse.body)).toBe(200);
    const ids = slotsResponse.body.slots.map((slot: any) => String(slot.id));
    expect(ids.length).toBeGreaterThanOrEqual(3);

    const send = async (status: string, starting?: string) => {
      const response = await bot().send({
        telegram_user_id: '750001',
        response_status: status,
        ...(starting ? { starting_slot_id: starting } : {}),
      });
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      const row = await participant();
      expect(row.response_status).toBe(status);
      expect(row.registration_status).toBe(status);
      expect(row.attendance_status).toBe('pending');
      return row;
    };

    await send('going');
    expect(await bookedSlots()).toEqual(ids);
    expect(await alerts()).toEqual(['evening_signed_up']);

    // Repeated confirmation and a switch between two positive answers must
    // not generate duplicate organizer sign-up notices.
    await send('going');
    await send('late', ids[1]);
    expect(await bookedSlots()).toEqual(ids.slice(1));
    expect(await alerts()).toEqual(['evening_signed_up']);

    await send('thinking');
    expect(await bookedSlots()).toEqual([]);
    expect(await alerts()).toEqual(['evening_signed_up']);

    await send('going');
    expect(await bookedSlots()).toEqual(ids);
    expect(await alerts()).toEqual(['evening_signed_up', 'evening_signed_up']);

    await send('declined');
    expect(await bookedSlots()).toEqual([]);
    expect(await alerts()).toEqual(['evening_signed_up', 'evening_signed_up', 'evening_cancelled_by_player']);

    const rows = await db.all<any>("SELECT id FROM evening_participants WHERE evening_id='cross-evening' AND player_id='cross-player'");
    expect(rows).toHaveLength(1);
  });

  it('allows CRM, Telegram and cabinet corrections after factual arrival without rewriting attendance or bonuses', async () => {
    const { app, db, bot, participant, bookedSlots, alerts } = await setup();
    const sent = await bot().send({ telegram_user_id: '750001', response_status: 'going' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect((await bookedSlots()).length).toBeGreaterThan(0);
    const participantId = String((await participant()).id);
    const cookie = `organizer_token=${generateOrganizerToken()}`;

    const corrected = await request(app).patch(`/api/evening-participants/${participantId}`)
      .set('Cookie', cookie).send({ response_status: 'declined' });
    expect(corrected.status, JSON.stringify(corrected.body)).toBe(200);
    expect((await participant()).response_status).toBe('declined');
    expect((await participant()).registration_status).toBe('declined');
    expect(await bookedSlots()).toEqual([]);
    // Organizer corrections do not masquerade as a self-service Telegram refusal.
    expect(await alerts()).toEqual(['evening_signed_up']);

    const resumed = await bot().send({ telegram_user_id: '750001', response_status: 'going' });
    expect(resumed.status, JSON.stringify(resumed.body)).toBe(200);
    expect(await alerts()).toEqual(['evening_signed_up', 'evening_signed_up']);

    const checkedIn = await request(app).patch(`/api/evening-participants/${participantId}`)
      .set('Cookie', cookie).send({ attendance_fact: 'attended_on_time' });
    expect(checkedIn.status, JSON.stringify(checkedIn.body)).toBe(200);
    expect((await participant()).attendance_status).toBe('attended');

    const before = await db.get<any>('SELECT tokens FROM players WHERE id=?', ['cross-player']);
    const changed = await bot().send({ telegram_user_id: '750001', response_status: 'declined' });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(await participant()).toMatchObject({ id: participantId, response_status: 'declined', attendance_status: 'attended' });
    expect(await bookedSlots()).toEqual([]);
    const resumedAfterArrival = await bot().send({ telegram_user_id: '750001', response_status: 'going' });
    expect(resumedAfterArrival.status, JSON.stringify(resumedAfterArrival.body)).toBe(200);
    expect((await bookedSlots()).length).toBeGreaterThan(0);
    expect(await participant()).toMatchObject({ id: participantId, response_status: 'going', attendance_status: 'attended' });
    const playerCookie = `player_token=${generatePlayerSessionToken('cross-player')}`;
    const changedByPlayer = await request(app).post('/api/player/evenings/cross-evening/respond').set('Cookie', playerCookie).send({ response_status:'thinking' });
    expect(changedByPlayer.status, JSON.stringify(changedByPlayer.body)).toBe(200);
    expect(await participant()).toMatchObject({ id: participantId, response_status:'thinking', attendance_status:'attended' });
    const correction = await request(app).patch(`/api/evening-participants/${participantId}`).set('Cookie', cookie).send({ response_status:'going' });
    expect(correction.status, JSON.stringify(correction.body)).toBe(200);
    expect(await participant()).toMatchObject({ id: participantId, response_status:'going', attendance_status:'attended' });
    expect(await db.get<any>('SELECT tokens FROM players WHERE id=?', ['cross-player'])).toEqual(before);
  });
  it('allows a manually arrived approved visitor from another city to answer from CRM and cabinet without increasing the walk-in reward', async () => {
    const { app, db, participant } = await setup();
    await db.run("UPDATE players SET from_other_city=1, club_role='guest' WHERE id='cross-player'");
    const now = new Date().toISOString();
    await db.run("INSERT INTO evening_participants (id,evening_id,player_id,response_status,registration_status,attendance_status,arrival_status,payment_status,amount_due,amount_paid,created_at,updated_at) VALUES ('manual-visitor','cross-evening','cross-player','unanswered','invited','pending','unknown','waived',0,0,?,?)",[now,now]);
    const organizer = `organizer_token=${generateOrganizerToken()}`;
    const player = `player_token=${generatePlayerSessionToken('cross-player')}`;
    const arrived = await request(app).patch('/api/evening-participants/manual-visitor').set('Cookie',organizer).send({attendance_fact:'attended_on_time'});
    expect(arrived.status,JSON.stringify(arrived.body)).toBe(200);
    const before = await db.get<any>("SELECT target_amount FROM evening_attendance_rewards WHERE evening_id='cross-evening' AND player_id='cross-player'");
    expect(before?.target_amount).toBe(400);
    const crm = await request(app).patch('/api/evening-participants/manual-visitor').set('Cookie',organizer).send({response_status:'going'});
    expect(crm.status,JSON.stringify(crm.body)).toBe(200);
    expect(await participant()).toMatchObject({id:'manual-visitor',response_status:'going',attendance_status:'attended'});
    const self = await request(app).post('/api/player/evenings/cross-evening/respond').set('Cookie',player).send({response_status:'declined'});
    expect(self.status,JSON.stringify(self.body)).toBe(200);
    expect(await participant()).toMatchObject({id:'manual-visitor',response_status:'declined',attendance_status:'attended'});
    expect(await db.get<any>("SELECT target_amount FROM evening_attendance_rewards WHERE evening_id='cross-evening' AND player_id='cross-player'")).toEqual(before);
  });

  it('keeps the same participant identity when the Player Cabinet edits exact games after Telegram and CRM', async () => {
    const { app, db, bot, participant, bookedSlots } = await setup();
    await db.run("UPDATE players SET game_level='club', club_stage='CLUB_PLAYER' WHERE id='cross-player'");
    const first = await bot().send({ telegram_user_id: '750001', response_status: 'going' });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const original = await participant();
    const cookie = `player_token=${generatePlayerSessionToken('cross-player')}`;

    const plan = await request(app).get('/api/player/evenings/cross-evening/slots').set('Cookie', cookie);
    expect(plan.status, JSON.stringify(plan.body)).toBe(200);
    const slotIds = plan.body.slots.map((slot: any) => String(slot.id));
    expect(slotIds.length).toBeGreaterThanOrEqual(3);

    const changedByPlayer = await request(app).put('/api/player/evenings/cross-evening/slots')
      .set('Cookie', cookie).send({ slot_ids: slotIds.slice(0, 2) });
    expect(changedByPlayer.status, JSON.stringify(changedByPlayer.body)).toBe(200);
    expect(await bookedSlots()).toEqual(slotIds.slice(0, 2));
    expect(await participant()).toMatchObject({
      id: original.id, response_status: 'going', registration_status: 'going',
    });

    const correctedByOrganizer = await request(app).patch(`/api/evening-participants/${original.id}`)
      .set('Cookie', `organizer_token=${generateOrganizerToken()}`)
      .send({ response_status: 'declined' });
    expect(correctedByOrganizer.status, JSON.stringify(correctedByOrganizer.body)).toBe(200);
    expect(await bookedSlots()).toEqual([]);

    const rejoinedByPlayer = await request(app).put('/api/player/evenings/cross-evening/slots')
      .set('Cookie', cookie).send({ slot_ids: [slotIds[0]] });
    expect(rejoinedByPlayer.status, JSON.stringify(rejoinedByPlayer.body)).toBe(200);
    expect(await participant()).toMatchObject({
      id: original.id, response_status: 'going', registration_status: 'going',
    });
    expect(await bookedSlots()).toEqual([slotIds[0]]);
    const rows = await db.all<any>(
      "SELECT id FROM evening_participants WHERE evening_id='cross-evening' AND player_id='cross-player'",
    );
    expect(rows).toHaveLength(1);
  });

});
