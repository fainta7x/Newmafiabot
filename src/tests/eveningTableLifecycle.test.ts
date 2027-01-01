import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.ts';
import { createDatabaseConnection, type DatabaseWrapper } from '../db/index.ts';
import { generateOrganizerToken } from '../server/auth.ts';

const opened: DatabaseWrapper[] = [];
afterEach(() => opened.splice(0).forEach(db => db.sqlite.close()));
const setup = async () => {
  const db = createDatabaseConnection(':memory:'); opened.push(db);
  const app = await createApp(db);
  const cookie = `organizer_token=${generateOrganizerToken()}`;
  const now = new Date().toISOString();
  await db.run(`INSERT INTO game_evenings(id,title,starts_at,timezone,format,status,capacity,default_price,created_at,updated_at)
    VALUES('e','Тестовый вечер','2026-12-30T20:00:00+03:00','Europe/Moscow','CASUAL','published',20,100,?,?)`, [now, now]);
  await db.run(`INSERT INTO evening_tables(id,evening_id,name,format,capacity,sort_order,created_at,updated_at)
    VALUES('main','e','Основной стол','CASUAL',10,0,?,?),('second','e','Второй стол','CASUAL',10,1,?,?)`, [now, now, now, now]);
  await db.run(`INSERT INTO players (id,nickname,created_at,updated_at) VALUES ('p','Тест',?,?)`,[now,now]);
  await db.run(`INSERT INTO evening_participants(id,evening_id,player_id,response_status,registration_status,table_id,created_at,updated_at)
    VALUES('ep','e','p','going','going','second',?,?)`,[now,now]);
  return {db, app, cookie};
};

describe('evening table lifecycle',()=>{
  it.each([
    ...['create','rename','delete'].map(action=>({action,status:'cancelled',settled:false,code:409})),
    ...['create','rename','delete'].map(action=>({action,status:'completed',settled:false,code:400})),
    ...['create','rename','delete'].map(action=>({action,status:'active',settled:true,code:400})),
  ])('$status (settled=$settled) rejects $action without changing tables or assignments', async ({action,status,settled,code})=> {
    const {db,app,cookie}=await setup();
    await db.run("UPDATE game_evenings SET status=?,settled_at=? WHERE id='e'", [status,settled?new Date().toISOString():null]);
    const before = await db.all('SELECT * FROM evening_tables ORDER BY id');
    const response = action === 'create' ? await request(app).post('/api/evenings/e/tables').set('Cookie',cookie).send({name:'Третий стол'})
      : action === 'rename' ? await request(app).put('/api/evenings/tables/second').set('Cookie',cookie).send({name:'Переименованный стол'})
      : await request(app).delete('/api/evenings/tables/second').set('Cookie',cookie);
    expect(response.status).toBe(code);
    expect(await db.all('SELECT * FROM evening_tables ORDER BY id')).toEqual(before);
    expect(await db.get("SELECT table_id FROM evening_participants WHERE id='ep'")).toEqual({table_id:'second'});
    expect((await request(app).get('/api/evenings/e/tables').set('Cookie',cookie)).body).toHaveLength(2);
  });
  it('keeps intentional silent cancellation and reopening available', async () => {
    const {db,app,cookie}=await setup();
    expect((await request(app).post('/api/evenings/e/cancel').set('Cookie',cookie).send({silent:true})).status).toBe(200);
    expect(await db.get("SELECT status FROM game_evenings WHERE id='e'")).toEqual({status:'cancelled'});
    expect((await request(app).post('/api/evenings/e/tables').set('Cookie',cookie).send({name:'Новый стол'})).status).toBe(409);
    expect((await request(app).patch('/api/evenings/e').set('Cookie',cookie).send({status:'draft'})).status).toBe(200);
    expect((await request(app).post('/api/evenings/e/tables').set('Cookie',cookie).send({name:'Новый стол'})).status).toBe(201);
  });
  it('still supports a second table in an open evening and forbids deleting the primary one', async () => {
    const {db,app,cookie}=await setup();
    const created = await request(app).post('/api/evenings/e/tables').set('Cookie',cookie).send({name:'Третий стол',sort_order:2});
    expect(created.status).toBe(201);
    expect((await request(app).put('/api/evenings/tables/second').set('Cookie',cookie).send({name:'Переименованный стол'})).status).toBe(200);
    expect((await request(app).delete('/api/evenings/tables/main').set('Cookie',cookie)).status).toBe(400);
    expect((await request(app).delete('/api/evenings/tables/second').set('Cookie',cookie)).status).toBe(200);
    expect(await db.get("SELECT table_id FROM evening_participants WHERE id='ep'")).toEqual({table_id:null});
  });
});
