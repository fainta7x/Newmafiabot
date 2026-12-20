import { newYearProgramSeed } from '../shared/newYearProgram.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { publishCustomEvent } from '../server/services/customEventPublishingService.ts';
import request from 'supertest';
import { createApp } from '../app.ts';
import { createDatabaseConnection, type DatabaseWrapper } from '../db/index.ts';
import { generatePlayerSessionToken } from '../server/auth.ts';

const opened: DatabaseWrapper[] = [];
afterEach(() => { while (opened.length) opened.pop()?.sqlite.close(); });
const cookie = (id: string) => `player_token=${generatePlayerSessionToken(id)}`;

async function setup() {
  const db = createDatabaseConnection(':memory:'); opened.push(db);
  const app = await createApp(db), now = new Date().toISOString();
  for (const [id, stage, formats] of [['host','CLUB_PLAYER','CUSTOM'],['member','CLUB_PLAYER',null],['newbie','NOVICE_ACTIVE',null],['guest','CLUB_PLAYER',null]] as const) {
    await db.run(`INSERT INTO players (id,nickname,telegram_user_id,lifecycle_status,source,game_level,club_role,judge_level,organize_formats,club_stage,created_at,updated_at)
      VALUES (?,?,?,?,?,'club','member','none',?,?,?,?)`, [id,id,`${id}-tg`,'normal','telegram',formats,stage,now,now]);
  }
  return { db, app };
}

const eventBody = (visibility='everyone') => ({
  title:'Киновечер',description:'Смотрим и обсуждаем',starts_at:new Date(Date.now()+86400000).toISOString(),ends_at:new Date(Date.now()+90000000).toISOString(),
  signup_deadline:new Date(Date.now()+82800000).toISOString(),venue:'Клуб',participant_limit:2,price_rub:300,visibility,allow_guest:true,registration_open:true,
});

// Events are tomorrow; on the last day of a month that is next month's calendar page.
const eventMonth = () => new Date(Date.now() + 86400000).toISOString().slice(0, 7);

describe('custom events', () => {
  it('sends a separate club event only to the bot info topic and does not duplicate it on retry', async () => {
    const { db, app } = await setup();
    const created = await request(app).post('/api/custom-events').set('Cookie',cookie('host'))
      .send({...eventBody(), announce_club_group:true, announce_telegram_channel:false}).expect(201);
    const id = created.body.id;
    await request(app).post(`/api/custom-events/${id}/status`).set('Cookie',cookie('host')).send({status:'published'}).expect(200);
    await db.run("UPDATE telegram_destinations SET chat_id='-1001234567890',topic_id=5912,active=1 WHERE id='club'");
    await db.run("UPDATE telegram_destinations SET chat_id='-1001234567890',topic_id=29081,active=1 WHERE id='club_mvp'");
    const calls: any[] = [];
    const fetchImpl: typeof fetch = async (_url, init) => {
      calls.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ok:true,result:{message_id:1234}}), {status:200});
    };
    vi.stubEnv('TELEGRAM_BOT_TOKEN','test-token');
    try {
      const first = await publishCustomEvent(db,id,{fetchImpl});
      expect(first.results).toEqual([{channel:'club_group',status:'sent'}]);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({chat_id:'-1001234567890',message_thread_id:29081});
      expect(first.publications).toEqual([expect.objectContaining({channel:'club_group',target_key:'club_mvp',status:'sent'})]);
      const retry = await publishCustomEvent(db,id,{fetchImpl});
      expect(retry.results).toEqual([{channel:'club_group',status:'skipped'}]);
      expect(calls).toHaveLength(1);
    } finally { vi.unstubAllEnvs(); }
  });

  it('requires the fourth mark and keeps the event outside Mafia tables', async () => {
    const { db, app } = await setup();
    expect((await request(app).post('/api/custom-events').set('Cookie',cookie('member')).send(eventBody())).status).toBe(403);
    const created = await request(app).post('/api/custom-events').set('Cookie',cookie('host')).send(eventBody());
    expect(created.status,JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({title:'Киновечер',status:'draft',organizer_player_id:'host'});
    expect(await db.get('SELECT id FROM game_evenings WHERE id=?',[created.body.id])).toBeNull();
    expect(await db.get('SELECT id FROM games WHERE evening_id=?',[created.body.id])).toBeNull();
    expect((await request(app).get(`/api/player/calendar?month=${eventMonth()}`).set('Cookie',cookie('member'))).body.events.some((x:any)=>x.id===created.body.id)).toBe(false);
    await request(app).post(`/api/custom-events/${created.body.id}/status`).set('Cookie',cookie('host')).send({status:'published'}).expect(200);
    const calendar = await request(app).get(`/api/player/calendar?month=${eventMonth()}`).set('Cookie',cookie('member'));
    expect(calendar.body.events.find((x:any)=>x.id===created.body.id)).toMatchObject({event_type:'custom',format:'CUSTOM',participant_count:0});
  });

  it('enforces visibility, invitations, guest permission and capacity', async () => {
    const { app } = await setup();
    const created = await request(app).post('/api/custom-events').set('Cookie',cookie('host')).send(eventBody('invite'));
    const id = created.body.id;
    await request(app).post(`/api/custom-events/${id}/status`).set('Cookie',cookie('host')).send({status:'published'}).expect(200);
    expect((await request(app).get(`/api/player/calendar?month=${eventMonth()}`).set('Cookie',cookie('member'))).body.events.some((x:any)=>x.id===id)).toBe(false);
    await request(app).put(`/api/custom-events/${id}/invitations`).set('Cookie',cookie('host')).send({player_ids:['member']}).expect(200);
    expect((await request(app).get(`/api/player/calendar?month=${eventMonth()}`).set('Cookie',cookie('member'))).body.events.some((x:any)=>x.id===id)).toBe(true);
    const registered = await request(app).post(`/api/custom-events/${id}/register`).set('Cookie',cookie('member')).send({with_guest:true});
    expect(registered.status,JSON.stringify(registered.body)).toBe(200);
    expect(registered.body.event.participant_count).toBe(2);
    expect((await request(app).post(`/api/custom-events/${id}/register`).set('Cookie',cookie('guest')).send({with_guest:false})).status).toBe(403);
    await request(app).delete(`/api/custom-events/${id}/register`).set('Cookie',cookie('member')).expect(200);
    expect((await request(app).get(`/api/custom-events/${id}`).set('Cookie',cookie('member'))).body.registration_status).toBeNull();
  });

  it('shows only confirmed game nicknames and guest counts to authorized viewers of the corporate event', async () => {
    const { db, app } = await setup();
    const id = '9a460692-7852-4c88-8505-1ca18ff85eda';
    const base = '/api/custom-events';
    const event = `${base}/${id}`;
    const host = cookie('host'), invited = cookie('member'), excluded = cookie('newbie');
    const created = await request(app).post(base).set('Cookie',host)
      .send({...eventBody('invite'),title:'Новогодний корпоратив',participant_limit:4}).expect(201);
    await db.run('UPDATE custom_events SET id=? WHERE id=?',[id,created.body.id]);
    await request(app).put(`${event}/invitations`).set('Cookie',host).send({player_ids:['member','guest']}).expect(200);
    await request(app).get(event).set('Cookie',invited).expect(404);
    await request(app).post(`${event}/status`).set('Cookie',host).send({status:'published'}).expect(200);
    await request(app).get(event).expect(401);
    await request(app).get(event).set('Cookie',excluded).expect(404);
    expect((await request(app).get(event).set('Cookie',invited).expect(200)).body.registration_roster).toEqual([]);

    await db.run("UPDATE players SET nickname='Филин' WHERE id='member'");
    await request(app).post(`${event}/register`).set('Cookie',invited).send({with_guest:true}).expect(200);
    await request(app).post(`${event}/register`).set('Cookie',cookie('guest')).send({}).expect(200);
    await request(app).delete(`${event}/register`).set('Cookie',cookie('guest')).expect(200);
    const detail = await request(app).get(event).set('Cookie',cookie('guest')).expect(200);
    expect(detail.headers['cache-control']).toBe('private, no-store');
    expect(detail.body.registration_roster).toEqual([{nickname:'Филин', guest_count:1}]);
    expect(detail.body.participant_count).toBe(2);

    const other = await request(app).post(base).set('Cookie',host).send(eventBody()).expect(201);
    const otherPath = `${base}/${other.body.id}`;
    await request(app).post(`${otherPath}/status`).set('Cookie',host).send({status:'published'}).expect(200);
    await request(app).post(`${otherPath}/register`).set('Cookie',invited).send({}).expect(200);
    expect((await request(app).get(otherPath).set('Cookie',invited).expect(200)).body).not.toHaveProperty('registration_roster');
  });

  it('shows the event program only after publication and reserves each role without overbooking', async () => {
    const {app} = await setup();
    const host = cookie('host'), one = cookie('member'), two = cookie('guest');
    const base = '/api/custom-events';
    const created = await request(app).post(base).set('Cookie',host).send({...eventBody(),title:'Новогодний корпоратив',participant_limit:3}).expect(201);
    const event = `${base}/${created.body.id}`;
    const program = [{id:'quiz',name:'Большой квиз',description:'',playerLimit:1,spectatorLimit:2},
      {id:'santa',name:'Тайный Санта',description:'',link:'santa'},
      {id:'sm',name:'Тайный Шмурдик',description:'',link:'shmurdik'}];
    await request(app).put(`${event}/program`).set('Cookie',one).send({program}).expect(403);
    await request(app).put(`${event}/program`).set('Cookie',host).send({program}).expect(200);
    expect((await request(app).get(`${base}/community-feature`).set('Cookie',one)).body).toBeNull();
    await request(app).get(event).set('Cookie',one).expect(404);
    await request(app).post(`${event}/status`).set('Cookie',host).send({status:'published'}).expect(200);
    expect((await request(app).get(`${base}/community-feature`).set('Cookie',one)).body.id).toBe(created.body.id);
    await request(app).put(`${event}/program/quiz/choice`).set('Cookie',one).send({role:'player'}).expect(403);
    for(const user of [one,two]) await request(app).post(`${event}/register`).set('Cookie',user).send({}).expect(200);
    await request(app).put(`${event}/program/santa/choice`).set('Cookie',one).send({role:'player'}).expect(404);
    const outcomes = await Promise.all([one,two].map((user)=>request(app).put(`${event}/program/quiz/choice`).set('Cookie',user).send({role:'player'})));
    expect(outcomes.map((item)=>item.status).sort()).toEqual([200,409]);
    const winner = outcomes[0].status === 200 ? one : two, other = winner === one ? two : one;
    await request(app).put(`${event}/program/quiz/choice`).set('Cookie',other).send({role:'spectator'}).expect(200);
    const before = await request(app).get(event).set('Cookie',winner).expect(200);
    expect(before.body.program[0]).toMatchObject({myRole:'player',playerCount:1,spectatorCount:1});
    await request(app).put(`${event}/program`).set('Cookie',host).send({program:[]}).expect(409);
    await request(app).delete(`${event}/register`).set('Cookie',winner).expect(200);
    expect((await request(app).get(event).set('Cookie',other)).body.program[0]).toMatchObject({myRole:'spectator',playerCount:0});
  });

  it('shows club-only events only to established club players', async () => {
    const { app } = await setup();
    const created = await request(app).post('/api/custom-events').set('Cookie',cookie('host')).send(eventBody('club'));
    await request(app).post(`/api/custom-events/${created.body.id}/status`).set('Cookie',cookie('host')).send({status:'published'}).expect(200);
    expect((await request(app).get(`/api/player/calendar?month=${eventMonth()}`).set('Cookie',cookie('member'))).body.events.some((x:any)=>x.id===created.body.id)).toBe(true);
    expect((await request(app).get(`/api/player/calendar?month=${eventMonth()}`).set('Cookie',cookie('newbie'))).body.events.some((x:any)=>x.id===created.body.id)).toBe(false);
  });

  it('lets the organizer edit and delete a draft made by mistake, but only cancel a published event', async () => {
    const { db, app } = await setup();
    const created = await request(app).post('/api/custom-events').set('Cookie',cookie('host')).send(eventBody());
    const id = created.body.id;
    const edited = await request(app).patch(`/api/custom-events/${id}`).set('Cookie',cookie('host')).send({title:'Квиз'});
    expect(edited.status).toBe(200);
    expect(edited.body.title).toBe('Квиз');
    expect((await request(app).delete(`/api/custom-events/${id}`).set('Cookie',cookie('member'))).status).toBe(403);
    await request(app).delete(`/api/custom-events/${id}`).set('Cookie',cookie('host')).expect(200);
    expect(await db.get('SELECT id FROM custom_events WHERE id=?',[id])).toBeFalsy();

    const published = await request(app).post('/api/custom-events').set('Cookie',cookie('host')).send(eventBody());
    await request(app).post(`/api/custom-events/${published.body.id}/status`).set('Cookie',cookie('host')).send({status:'published'}).expect(200);
    expect((await request(app).delete(`/api/custom-events/${published.body.id}`).set('Cookie',cookie('host'))).status).toBe(409);
  });
});

it('seeds nine corporate activities and the two separate gift-exchange entries', () => {
  const activities = newYearProgramSeed.filter((item) => !item.link);
  expect(activities).toHaveLength(9);
  expect(activities.at(-1)?.name).toBe('Слабое звено');
  expect(newYearProgramSeed.filter((item) => item.link).map((item) => item.link)).toEqual(['santa', 'shmurdik']);
});
