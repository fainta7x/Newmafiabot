import {describe,it,expect} from 'vitest';
import request from 'supertest';
import {createApp} from '../app.ts';
import {createDatabaseConnection} from '../db/index.ts';
import {generateOrganizerToken, generatePlayerSessionToken} from '../server/auth.ts';

describe('table display access',()=>{
 it('keeps the paired display capability read-only, scoped to a single ordinary game and database',async()=>{
  const db=createDatabaseConnection(':memory:');const app=await createApp(db);const agentCookie=`organizer_token=${generateOrganizerToken()}`;const now='2026-12-30T16:00:00Z';
  try{
   await db.run(`INSERT INTO game_evenings (id,title,starts_at,timezone,format,status,capacity,default_price,created_at,updated_at) VALUES ('table-pilot-evening','Test',?,'Europe/Moscow','CASUAL','active',10,0,?,?)`,[now,now,now]);
   const records=Array.from({length:10},(_,i)=>({participant_id:`synthetic-${i+1}`,player_id:null,seat_number:i+1,display_name:`Игрок ${i+1}`,role:null,exit_type:'alive'}));
   const game=await db.run(`INSERT INTO games (evening_id,global_game_number,game_date,winner_team,winner_label,protocol_text,slots_json,created_at) VALUES ('table-pilot-evening',12,?,'draft','Черновик',?,'[]',?)`,[now,JSON.stringify({version:1,kind:'club_evening_protocol',protocol:{status:'draft'},player_results:records}),now]);const path=`/api/games/${game.lastID}/table-display`;
   expect((await request(app).post(`${path}/pair`)).status).toBe(401);
   expect((await request(app).post(`${path}/pair`).set('Cookie',`player_token=${generatePlayerSessionToken('unassigned')}`)).status).toBe(401);
   const pair=await request(app).post(`${path}/pair`).set('Cookie',agentCookie);expect(pair.status,pair.text).toBe(200);
   const d=pair.body.displayKey,c=pair.body.controllerKey;
   expect((await request(app).get('/api/public/table-display')).status).toBe(404);
   expect((await request(app).get('/api/public/table-display').set('X-Table-Display-Key',c)).status).toBe(404);
   const read=()=>request(app).get('/api/public/table-display').set('X-Table-Display-Key',d);
   const first=await read();expect(first.body.signal).toEqual({kind:'blank'});expect(first.headers['cache-control']).toBe('no-store');
   expect((await request(app).put(path).set('X-Table-Controller-Key',d).send({seq:1,signal:{kind:'card',role:'mafia',seconds:10}})).status).toBe(401);
   const sent=await request(app).put(path).set('Cookie',agentCookie).set('X-Table-Controller-Key',c).send({seq:1,signal:{kind:'check',checker:'sheriff',seat:7,positive:true,seconds:15}});expect(sent.status,sent.text).toBe(200);
   expect((await read()).body.signal).toEqual({kind:'check',checker:'sheriff',seat:7,positive:true,seconds:15});
   const obs=await request(app).get(`/api/public/broadcast/${d}`);expect(obs.status).toBe(404);
   const other=await request(app).get('/api/public/table-display').set('X-Table-Display-Key','a'.repeat(43));expect(other.status).toBe(404);
   const revoked=await request(app).delete(path).set('Cookie',agentCookie).set('X-Table-Controller-Key',c);expect(revoked.status).toBe(200);expect((await read()).status).toBe(404);
   // Public reader must be revoked immediately on game/evening closure, even before the secret TTL.
   const pair2=await request(app).post(`${path}/pair`).set('Cookie',agentCookie);expect(pair2.status).toBe(200);
   const read2=()=>request(app).get('/api/public/table-display').set('X-Table-Display-Key',pair2.body.displayKey);
   expect((await read2()).status).toBe(200);
   expect((await request(app).put(path).set('Cookie',agentCookie).set('X-Table-Controller-Key',pair2.body.controllerKey).send({seq:1,signal:{kind:'card',role:'mafia',seconds:10}})).status).toBe(200);
   await db.run("UPDATE game_evenings SET status='cancelled' WHERE id='table-pilot-evening'");
   expect((await read2()).status).toBe(404);
   expect((await request(app).post('/api/public/table-display/ack').set('X-Table-Display-Key',pair2.body.displayKey).send({seq:1})).status).toBe(404);
   await db.run("UPDATE game_evenings SET status='active' WHERE id='table-pilot-evening'");
   expect((await read2()).status).toBe(404);
   await db.run("UPDATE game_evenings SET format='RATING' WHERE id='table-pilot-evening'");expect((await request(app).post(`${path}/pair`).set('Cookie',agentCookie)).status).toBe(404);
  }finally{db.sqlite.close();}
 },20000);
});
