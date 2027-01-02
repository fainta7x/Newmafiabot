import {afterEach,describe,expect,it,vi} from 'vitest';
import {createApp} from '../app.ts';
import {createDatabaseConnection,type DatabaseWrapper} from '../db/index.ts';
import {createDateChoice,publishDateChoice,answerDateChoice,dateChoiceOverview,resolveDateChoice} from '../server/services/eveningDateChoiceService.ts';
import {listHeldPublications} from '../server/services/publicationDeliveryService.ts';
import {resolvePublication} from '../server/services/publicationRecoveryService.ts';
import {generateOrganizerToken} from '../server/auth.ts';
import request from 'supertest';
const dbs:DatabaseWrapper[]=[];
afterEach(()=>{while(dbs.length)dbs.pop()?.sqlite.close();vi.unstubAllEnvs();});
async function fixture(){
 const db=createDatabaseConnection(':memory:');dbs.push(db);const app=await createApp(db);
 vi.stubEnv('TELEGRAM_BOT_TOKEN','test');vi.stubEnv('BOT_API_SECRET','test-date-choice');vi.stubEnv('WEEKLY_EVENING_AUTOMATION_ENABLED','true');
 const now=new Date(),stamp=now.toISOString(),date=(offset:number)=>new Date(now.getTime()+offset*86400000).toLocaleDateString('sv-SE',{timeZone:'Europe/Moscow'});const first=date(3),second=date(5);
 await db.run("INSERT OR REPLACE INTO telegram_destinations(id,name,chat_id,topic_id,active,created_at,updated_at) VALUES ('club','Клуб','-100500',77,1,?,?)",[stamp,stamp]);
 for(let i=1;i<=5;i++)await db.run('INSERT INTO players(id,nickname,telegram_user_id,game_level,club_stage,lifecycle_status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',[`p${i}`,`Игрок ${i}`,`75000${i}`,i===5?'novice':'club',i===5?'NEW':'CLUB_PLAYER','normal',stamp,stamp]);
 for(const [id,d] of [['first',first],['second',second],['other',date(7)]])await db.run("INSERT INTO game_evenings(id,title,starts_at,timezone,format,status,capacity,default_price,created_at,updated_at) VALUES (?,?,?,'Europe/Moscow','CASUAL','published',20,100,?,?)",[id,id,`${d}T21:00:00+03:00`,stamp,stamp]);
 const fetchImpl=vi.fn<typeof fetch>(async()=>new Response(JSON.stringify({ok:true,result:{message_id:123}}),{status:200}));
 return{db,app,first,second,stamp,fetchImpl};
}
const answer=(db:DatabaseWrapper,id:string,p:number,choice:number)=>answerDateChoice(db,id,`75000${p}`,choice,'-100500','123');
describe('one preliminary club date-choice post',()=>{
 it('creates one draft, validates dates, sends exactly one Telegram post with all three options',async()=>{
  const {db,first,second,fetchImpl}=await fixture();
  await expect(createDateChoice(db,first,first)).rejects.toMatchObject({statusCode:400});
  await expect(createDateChoice(db,'2027-02-31',second)).rejects.toMatchObject({statusCode:400});
  const c=await createDateChoice(db,second,first);expect((await createDateChoice(db,first,second)).id).toBe(c.id);
  expect(c.status).toBe('draft');expect(fetchImpl).not.toHaveBeenCalled();
  await expect(answer(db,c.id,1,1)).rejects.toMatchObject({code:'closed'});
  const sent=await publishDateChoice(db,c.id,fetchImpl);expect(sent.status).toBe('open');
  await publishDateChoice(db,c.id,fetchImpl);expect(fetchImpl).toHaveBeenCalledTimes(1);
  const body=JSON.parse(String(fetchImpl.mock.calls[0][1]?.body));expect(body.chat_id).toBe('-100500');expect(body.message_thread_id).toBe(77);
  expect(body.reply_markup.inline_keyboard.flat().map((b:any)=>b.callback_data)).toEqual([`evdate:${c.id}:1`,`evdate:${c.id}:2`,`evdate:${c.id}:3`]);
 });
 it('counts both once per date, permits changes, rejects foreign message or noneligible player before creating bookings',async()=>{
  const {db,first,second,fetchImpl}=await fixture();const c=await createDateChoice(db,first,second);await publishDateChoice(db,c.id,fetchImpl);
  await answer(db,c.id,1,1);await answer(db,c.id,2,2);await answer(db,c.id,3,3);await answer(db,c.id,3,3);
  expect((await dateChoiceOverview(db,c.id)).counts).toEqual({first:2,second:2,both:1});
  await answer(db,c.id,3,2);expect((await dateChoiceOverview(db,c.id)).counts).toEqual({first:1,second:2,both:0});
  await answer(db,c.id,3,3);
  await answer(db,c.id,2,1);expect((await dateChoiceOverview(db,c.id)).counts).toEqual({first:3,second:1,both:1});
  await expect(answerDateChoice(db,c.id,'750001',3,'-100600',123)).rejects.toMatchObject({statusCode:409});
  await expect(answer(db,c.id,5,3)).rejects.toMatchObject({statusCode:403});
  expect(await db.get<any>('SELECT COUNT(*) AS n FROM evening_participants WHERE evening_id IN (\'first\',\'second\')')).toMatchObject({n:0});
 });
 it('resolves only the selected real evening, preserves earlier responses and transfers both/selected replies exactly once',async()=>{
  const {db,first,second,stamp,fetchImpl}=await fixture();const c=await createDateChoice(db,first,second);await publishDateChoice(db,c.id,fetchImpl);
  await answer(db,c.id,1,1);await answer(db,c.id,2,2);await answer(db,c.id,3,3);await answer(db,c.id,4,2);
  await db.run("INSERT INTO evening_participants(id,evening_id,player_id,response_status,registration_status,attendance_status,payment_status,created_at,updated_at) VALUES ('ep2','second','p2','declined','declined','pending','unpaid',?,?),('ep4','second','p4','unanswered','unanswered','pending','unpaid',?,?)",[stamp,stamp,stamp,stamp]);
  await expect(resolveDateChoice(db,c.id,'other')).rejects.toMatchObject({statusCode:409});
  const resolved=await resolveDateChoice(db,c.id,'second',new Date(),fetchImpl);expect(fetchImpl.mock.calls.filter(([url])=>String(url).endsWith('/editMessageText'))).toHaveLength(1);expect(resolved).toMatchObject({status:'resolved',chosen_evening_id:'second',added:2,skipped:['Игрок 2']});
  expect(await db.all("SELECT evening_id,player_id,response_status FROM evening_participants WHERE evening_id IN ('first','second') ORDER BY player_id")).toEqual([{evening_id:'second',player_id:'p2',response_status:'declined'},{evening_id:'second',player_id:'p3',response_status:'going'},{evening_id:'second',player_id:'p4',response_status:'going'}]);
  expect(await resolveDateChoice(db,c.id,'second',new Date(),fetchImpl)).toMatchObject({alreadyResolved:true});
  await expect(resolveDateChoice(db,c.id,'first')).rejects.toMatchObject({statusCode:409});await expect(answer(db,c.id,1,3)).rejects.toMatchObject({code:'closed'});
 });
 it('recovers the original post after an ambiguous acknowledgement without a duplicate or lost answers',async()=>{
  const {db,first,second,fetchImpl}=await fixture();const c=await createDateChoice(db,first,second);
  const ambiguous=vi.fn<typeof fetch>(async()=>{throw new TypeError('fetch failed');});
  await expect(publishDateChoice(db,c.id,ambiguous)).rejects.toMatchObject({statusCode:409});
  const [held]=await listHeldPublications(db);expect(held.delivery_key).toBe(`evening-date-choice:${c.id}`);
  await expect(publishDateChoice(db,c.id,ambiguous)).rejects.toMatchObject({statusCode:409});expect(ambiguous).toHaveBeenCalledTimes(1);
  const info={key:held.delivery_key,attemptId:held.attempt_id,decision:'accepted',actor:'organizer'};
  await expect(resolvePublication(db,info,fetchImpl)).rejects.toMatchObject({statusCode:400});
  await expect(resolvePublication(db,{...info,evidence:'https://t.me/c/600/123'},fetchImpl)).rejects.toMatchObject({statusCode:400});
  await expect(resolvePublication(db,{...info,evidence:'https://t.me/c/500/88/123'},fetchImpl)).rejects.toMatchObject({statusCode:400});
  await resolvePublication(db,{...info,evidence:'https://t.me/c/500/77/123'},fetchImpl);
  expect(await dateChoiceOverview(db,c.id)).toMatchObject({status:'open',message_id:'123'});
  await answer(db,c.id,1,3);expect((await dateChoiceOverview(db,c.id)).counts.both).toBe(1);
  await publishDateChoice(db,c.id,fetchImpl);expect(fetchImpl).not.toHaveBeenCalled();expect(ambiguous).toHaveBeenCalledTimes(1);
 });
 it('opens the same poll after the organizer verifies absence and replays its saved delivery',async()=>{
  const {db,first,second,fetchImpl}=await fixture();const c=await createDateChoice(db,first,second);
  const ambiguous=vi.fn<typeof fetch>(async()=>new Response('{}',{status:503}));
  await expect(publishDateChoice(db,c.id,ambiguous)).rejects.toMatchObject({statusCode:409});
  const [held]=await listHeldPublications(db);
  await resolvePublication(db,{key:held.delivery_key,attemptId:held.attempt_id,decision:'absent',actor:'organizer',confirmed:true},fetchImpl);
  expect(await dateChoiceOverview(db,c.id)).toMatchObject({status:'open',message_id:'123'});
  await answer(db,c.id,1,1);await publishDateChoice(db,c.id,fetchImpl);expect(fetchImpl).toHaveBeenCalledTimes(1);
 });
 it('requires owner and bot authentication and never accepts a player-supplied profile id',async()=>{
  const {db,app,first,second,fetchImpl}=await fixture();
  expect((await request(app).post('/api/evening-date-choices').send({first_date:first,second_date:second})).status).toBeGreaterThanOrEqual(401);
  const created=await request(app).post('/api/evening-date-choices').set('Cookie',`organizer_token=${generateOrganizerToken()}`).send({first_date:first,second_date:second});expect(created.status).toBe(200);
  const c=created.body;await publishDateChoice(db,c.id,fetchImpl);
  const path=`/api/bot/evening-date-choices/${c.id}/answer`;
  expect((await request(app).post(path).send({answer:3,telegram_user_id:'750001',chat_id:'-100500',message_id:123})).status).toBe(401);
  const res=await request(app).post(path).set('X-Bot-Token','test-date-choice').send({answer:3,telegram_user_id:'750001',player_id:'p2',chat_id:'-100500',message_id:123});expect(res.status).toBe(200);
  expect((await dateChoiceOverview(db,c.id)).votes).toEqual([{player_id:'p1',nickname:'Игрок 1',answer:3}]);
 });
});
