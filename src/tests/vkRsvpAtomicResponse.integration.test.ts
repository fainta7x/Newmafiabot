import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.ts';
import { createDatabaseConnection, type DatabaseWrapper } from '../db/index.ts';
import { createVkJoinSession } from '../server/services/vkJoinAuthService.ts';
import { saveVkJoinResponse } from '../server/services/vkJoinRegistrationService.ts';
import { loadEveningSlotPlan } from '../server/services/eveningSlotPlanningService.ts';
import { commitEveningCancellation, ensureEveningShortfallSchema } from '../server/services/eveningShortfallService.ts';

const opened: DatabaseWrapper[]=[];
afterEach(()=>{opened.splice(0).forEach(db=>db.sqlite.close());vi.unstubAllEnvs();});
const setup=async()=>{
  const db=createDatabaseConnection(':memory:'); opened.push(db);
  const app=await createApp(db);
  const now=new Date().toISOString();
  await db.run(`INSERT INTO players (id,nickname,game_level,club_stage,contact_status,lifecycle_status,created_at,updated_at)
    VALUES ('p','Тестовый игрок','club','CLUB_PLAYER','normal','normal',?,?)`,[now,now]);
  await db.run(`INSERT INTO player_external_identities (platform,external_user_id,player_id,linked_at,updated_at)
    VALUES ('vk','999999001','p',?,?)`,[now,now]);
  await db.run(`INSERT INTO game_evenings (id,title,starts_at,timezone,format,status,capacity,default_price,created_at,updated_at)
    VALUES ('e','Тестовый вечер','2099-12-30T20:00:00+03:00','Europe/Moscow','CASUAL','published',20,100,?,?)`,[now,now]);
  const session=await createVkJoinSession(db,'999999001');
  const cookie=`vk_join_session=${session.sessionToken}`;
  const send=(status:string)=>request(app).post('/api/public/evenings/e/vk-respond').set('Cookie',cookie).send({status});
  const direct=(status:string)=>saveVkJoinResponse(db,'e','p',status);
  return {db,send,direct};
};

describe('VK RSVP commit is atomic and consistent under repeated taps',()=>{
  it('two simultaneous first taps both succeed with one participant and one selected plan', async()=>{
    const {db,send}=await setup();
    const expected=(await loadEveningSlotPlan(db,'e','p')).slots.filter(slot=>slot.status==='open').map(slot=>String(slot.id));
    const responses=await Promise.all([send('going'),send('going')]);
    expect(responses.map(res=>res.status),JSON.stringify(responses.map(res=>res.body))).toEqual([200,200]);
    const rows=await db.all<any>("SELECT id,response_status,registration_status,attendance_status,amount_due FROM evening_participants WHERE evening_id='e' AND player_id='p'");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({response_status:'going',registration_status:'going',attendance_status:'pending',amount_due:0});
    const selected=await db.all<any>('SELECT slot_id FROM evening_slot_registrations WHERE participant_id=?',[rows[0].id]);
    expect(selected.map(row=>String(row.slot_id)).sort()).toEqual(expected.sort());
  });
  it('serializes competing first responses without creating duplicate participant rows',async()=>{
    const {db,direct}=await setup();
    const results=await Promise.allSettled([direct('going'),direct('thinking')]);
    expect(results.map(result=>result.status),JSON.stringify(results)).toEqual(['fulfilled','fulfilled']);
    expect(await db.all("SELECT response_status FROM evening_participants WHERE evening_id='e' AND player_id='p'")).toEqual([{response_status:'thinking'}]);
  });
  it('records the first VK answer in canonical history, and later decline clears the exact plan',async()=>{
    vi.stubEnv('ORGANIZER_NOTIFICATION_IDS','777');
    const {db,send}=await setup();
    await loadEveningSlotPlan(db,'e','p');
    expect((await send('going')).status).toBe(200);
    expect((await send('declined')).status).toBe(200);
    const row=await db.get<any>("SELECT id,response_status,attendance_status FROM evening_participants WHERE evening_id='e' AND player_id='p'");
    expect(row).toMatchObject({response_status:'declined',attendance_status:'pending'});
    expect(await db.all('SELECT slot_id FROM evening_slot_registrations WHERE participant_id=?',[row.id])).toEqual([]);
    const history=await db.all<any>('SELECT previous_status,new_status,source,by_player FROM evening_response_history WHERE participant_id=? ORDER BY rowid',[row.id]);
    expect(history).toEqual([{previous_status:'unanswered',new_status:'going',source:'vk_join',by_player:1},{previous_status:'going',new_status:'declined',source:'vk_join',by_player:1}]);
    const notices=await db.all<any>("SELECT event_type FROM telegram_message_outbox WHERE category='organizer' AND event_type IN ('evening_signed_up','evening_cancelled_by_player') ORDER BY rowid");
    expect(notices).toEqual([{event_type:'evening_signed_up'},{event_type:'evening_cancelled_by_player'}]);
  });
  it('preserves non-club pricing and existing payments, and keeps registration restrictions',async()=>{
    const {db,direct}=await setup();
    await db.run("UPDATE players SET club_stage='NEW',game_level='club' WHERE id='p'");
    await expect(direct('going')).rejects.toMatchObject({statusCode:403,code:'first_application_required'});
    expect(await db.all("SELECT id FROM evening_participants WHERE player_id='p'")).toEqual([]);
    await db.run("UPDATE players SET club_stage='CLUB_PLAYER',game_level='tournament' WHERE id='p'");
    await db.run("UPDATE game_evenings SET format='RATING', default_price=700 WHERE id='e'");
    expect((await direct('going')).response_status).toBe('going');
    const get=()=>db.get<any>("SELECT response_status,attendance_status,amount_due,amount_paid,payment_status FROM evening_participants WHERE player_id='p' AND evening_id='e'");
    expect(await get()).toMatchObject({response_status:'going',attendance_status:'pending',amount_due:700,amount_paid:0,payment_status:'unpaid'});
    await db.run("UPDATE evening_participants SET amount_paid=200,payment_status='partial' WHERE player_id='p' AND evening_id='e'");
    expect((await direct('declined')).response_status).toBe('declined');
    expect(await get()).toMatchObject({response_status:'declined',attendance_status:'pending',amount_due:700,amount_paid:200,payment_status:'partial'});
  });
  it('never inserts or edits a VK participant after a concurrent cancellation has committed', async()=>{
    const {db,direct}=await setup();
    // Record the actual evening status at the data write, not a copied pre-check.
    await db.exec(`CREATE TABLE audit_response_writes(status TEXT);
      CREATE TRIGGER audit_response_insert AFTER INSERT ON evening_participants BEGIN
        INSERT INTO audit_response_writes(status) SELECT status FROM game_evenings WHERE id=NEW.evening_id;
      END;
      CREATE TRIGGER audit_response_update AFTER UPDATE OF response_status ON evening_participants BEGIN
        INSERT INTO audit_response_writes(status) SELECT status FROM game_evenings WHERE id=NEW.evening_id;
      END;`);
    await ensureEveningShortfallSchema(db);
    const response=direct('going');
    const cancellation=commitEveningCancellation(db,'e','organizer_silent','published');
    const [,cancelled]=await Promise.allSettled([response,cancellation]);
    expect(cancelled).toEqual({status:'fulfilled',value:true});
    expect(await db.get("SELECT status FROM game_evenings WHERE id='e'")).toEqual({status:'cancelled'});
    expect(await db.all('SELECT status FROM audit_response_writes WHERE status=\'cancelled\'')).toEqual([]);
    await expect(direct('going')).rejects.toMatchObject({statusCode:410});
  });
});
