import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.ts';
import { createDatabaseConnection, type DatabaseWrapper } from '../db/index.ts';
import { saveLiveGameCheckpoint, loadLiveGameCheckpoint } from '../server/services/liveGameCheckpointService.ts';
import { tableRoleCounts } from '../lib/tableComposition.ts';
import { generateOrganizerToken } from '../server/auth.ts';
import { ensurePersonalNotificationRoutingSchema } from '../db/ensurePersonalNotificationRoutingSchema.ts';
import { ensureTelegramDirectMessageSchema } from '../db/ensureTelegramDirectMessageSchema.ts';
import { ensureVkPersonalMessageSchema } from '../db/ensureVkPersonalMessageSchema.ts';

// Exercise real routing and outbox writes; do not run any external delivery worker in the fixture.
vi.mock('../server/services/telegramMessageOutboxService.ts', async original => ({
  ...await original<any>(), kickTelegramMessageOutbox: vi.fn(), startTelegramMessageOutboxWorker: vi.fn(),
}));
vi.mock('../server/services/vkMessageOutboxService.ts', async original => ({
  ...await original<any>(), kickVkMessageOutbox: vi.fn(), startVkMessageOutboxWorker: vi.fn(),
}));

const opened: DatabaseWrapper[] = [];
afterEach(() => { while (opened.length) opened.pop()!.sqlite.close(); });

async function setup(format = 'CASUAL', size = 10, channel: 'telegram' | 'vk' | 'none' | 'disabled' = 'telegram') {
  const db = createDatabaseConnection(':memory:'); opened.push(db);
  const app = await createApp(db);
  await ensurePersonalNotificationRoutingSchema(db);
  await ensureTelegramDirectMessageSchema(db);
  await ensureVkPersonalMessageSchema(db);
  const now = new Date().toISOString();
  const counts = tableRoleCounts(size);
  const roles = [...Array(counts.citizen).fill('citizen'),'sheriff',...Array(counts.mafia).fill('mafia'),'don'];
  for (let seat=1;seat<=size;seat+=1) {
    await db.run('INSERT INTO players(id,nickname,telegram_user_id,created_at,updated_at) VALUES (?,?,?,?,?)', [`p${seat}`,`Канон ${seat}`,channel==='telegram'||channel==='disabled'?String(100+seat):null,now,now]);
  }
  // Both destinations exist: the chosen preference must still create just one private-channel outbox row.
  if (channel === 'vk') {
    await db.run("INSERT INTO player_external_identities(player_id,platform,external_user_id,linked_at,updated_at) VALUES ('p1','vk','901',?,?)",[now,now]);
    await db.run("UPDATE players SET telegram_user_id='101' WHERE id='p1'");
    await db.run("INSERT INTO player_notification_preferences(player_id,preferred_channel,personal_enabled,updated_at) VALUES ('p1','vk',1,?)",[now]);
  }
  if (channel === 'disabled') await db.run("INSERT INTO player_notification_preferences(player_id,preferred_channel,personal_enabled,updated_at) VALUES ('p1','auto',0,?)",[now]);
  let key: string;
  if (format === 'TOURNAMENT') {
    await db.run("INSERT INTO tournaments(id,title,date,status,created_at,updated_at) VALUES ('t','Кубок',?,'active',?,?)",[now,now,now]);
    await db.run("INSERT INTO tournament_games(id,tournament_id,game_number,status,started_at) VALUES ('tg','t',1,'active',?)",[now]);
    for (let seat=1;seat<=size;seat+=1) {
      await db.run("INSERT INTO tournament_participants(id,tournament_id,player_id,display_name,participant_number) VALUES (?,'t',?,?,?)",[`tp${seat}`,`p${seat}`,`Старое имя ${seat}`,seat]);
      await db.run("INSERT INTO tournament_game_seats(id,game_id,participant_id,seat_number,role) VALUES (?,'tg',?,?,?)",[`ts${seat}`,`tp${seat}`,seat,roles[seat-1]]);
    }
    key='tournament:tg';
  } else {
    await db.run("INSERT INTO game_evenings(id,title,starts_at,timezone,format,status,capacity,default_price,created_at,updated_at) VALUES ('e','Вечер',?,'Europe/Moscow',?,'active',10,0,?,?)",[now,format,now,now]);
    const payload={kind:'club_evening_protocol',protocol:{status:'draft'},player_results:roles.map((_,i)=>({participant_id:`tp${i+1}`,player_id:`p${i+1}`,display_name:`Канон ${i+1}`,seat_number:i+1,role:null}))};
    await db.run("INSERT INTO games(id,evening_id,global_game_number,game_date,winner_team,winner_label,protocol_text,slots_json,created_at) VALUES (1,'e',1,?,'draft','',?,'[]',?)",[now,JSON.stringify(payload),now]);
    key='club:1';
  }
  const snapshot = () => ({
    phase:'day_speeches',roundNumber:2,isTimerRunning:true,timeLeft:60,timerMax:60,
    activeSpeakerSlot:2,dayStarterSlot:2,postNightStage:'none',
    protocolMarkers:{firstKilledSlot:1},
    nightLogs:[{round:1,log:'Н1: выстрел в #1 — убит.'}],
    activePlayers:roles.map((role,i)=>({slot_num:i+1,role,alive:i!==0,has_spoken_this_round:false,exit_reason:i===0?'killed':'alive',nickname:'Подмена имени',player_id:'чужой-профиль'})),
  });
  const deliveries=()=>db.all<any>("SELECT * FROM personal_notification_deliveries WHERE event_type='first_night_roles'");
  return {db,app,key,snapshot,deliveries};
}

describe('first-night role message at first living day speech', () => {
  it.each([['CASUAL',10],['RATING',10],['NOVICE',8],['NOVICE',9],['NOVICE',10],['TOURNAMENT',10]] as const)('%s, %s seats: one canonical recipient and all special roles', async (format,size) => {
    const {db,key,snapshot,deliveries}=await setup(format,size);
    const state=snapshot();
    expect(await saveLiveGameCheckpoint(db,key,{session:JSON.stringify(state)})).toMatchObject({status:'saved'});
    const rows=await deliveries();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({player_id:'p1',selected_channel:'telegram',entity_id:key});
    expect(rows[0].text).toContain(`Дон: #${size} Канон ${size}`);
    expect(rows[0].text).toContain('Шериф: #');
    expect(rows[0].text.match(/Мафия: #/g)).toHaveLength(tableRoleCounts(size).mafia);
    expect(rows[0].text).not.toContain('Подмена');
    expect(rows[0].text).not.toContain('чужой-профиль');
    const outbox=await db.all<any>("SELECT * FROM telegram_message_outbox WHERE event_type='first_night_roles'");
    expect(outbox).toHaveLength(1);
    expect(String(outbox[0].chat_id)).toBe('101');
    // Same game, accepted new revision, reload or undo/re-enter: never another role message.
    const saved=(await loadLiveGameCheckpoint(db,key))!;
    await saveLiveGameCheckpoint(db,key,{session:JSON.stringify({...state,timeLeft:55})},saved.revision);
    expect(await deliveries()).toHaveLength(1);
  });

  it.each([
    ['night announcement',(s:any)=>{s.phase='night';s.roundNumber=1;s.postNightStage='none';}],
    ['farewell',(s:any)=>{s.phase='night';s.roundNumber=1;s.postNightStage='farewell';s.activeSpeakerSlot=1;}],
    ['pause',(s:any)=>{s.phase='night';s.roundNumber=1;s.postNightStage='pause';s.activeSpeakerSlot=null;}],
    ['day opened but speech not started',(s:any)=>{s.isTimerRunning=false;s.activeSpeakerSlot=null;}],
    ['first speech paused',(s:any)=>{s.isTimerRunning=false;}],
    ['later daytime speech',(s:any)=>{s.activePlayers[1].has_spoken_this_round=true;s.activeSpeakerSlot=3;}],
    ['zero-circle vote',(s:any)=>{s.roundNumber=1;s.nightLogs=[];s.activePlayers[0].exit_reason='voted_zero_round';}],
    ['second-night victim',(s:any)=>{s.roundNumber=3;s.nightLogs=[{round:1,log:'Н1: промах мафии.'},{round:2,log:'Н2: выстрел в #1 — убит.'}];}],
    ['first night missed',(s:any)=>{s.nightLogs=[{round:1,log:'Н1: промах мафии.'}];}],
    ['no death',(s:any)=>{s.activePlayers[0].alive=true;}],
    ['wrong marker',(s:any)=>{s.protocolMarkers.firstKilledSlot=3;}],
    ['missing role',(s:any)=>{s.activePlayers[9].role=null;}],
    ['invalid role distribution',(s:any)=>{s.activePlayers[9].role='citizen';}],
    ['duplicate seat',(s:any)=>{s.activePlayers[9].slot_num=9;}],
    ['missing first-speaker evidence',(s:any)=>{delete s.activePlayers[1].has_spoken_this_round;}],
  ])('never reveals at %s', async (_name,mutate) => {
    const {db,key,snapshot,deliveries}=await setup();
    const state=snapshot();mutate(state);
    await saveLiveGameCheckpoint(db,key,{session:JSON.stringify(state)});
    expect(await deliveries()).toHaveLength(0);
  });

  it.each(['telegram','vk','none','disabled'] as const)('respects %s personal routing without group fallback', async channel => {
    const {db,key,snapshot,deliveries}=await setup('CASUAL',10,channel);
    await saveLiveGameCheckpoint(db,key,{session:JSON.stringify(snapshot())});
    const [delivery]=await deliveries();
    expect(delivery.status).toBe(channel==='telegram'?'queued':channel==='vk'?'pending_channel':channel==='none'?'unroutable':'disabled');
    expect(await db.all("SELECT * FROM telegram_message_outbox WHERE event_type='first_night_roles'")).toHaveLength(channel==='telegram'?1:0);
    const vk=await db.all<any>("SELECT * FROM vk_message_outbox WHERE event_type='first_night_roles'");
    expect(vk).toHaveLength(channel==='vk'?1:0);
    if(channel==='vk') expect(String(vk[0].vk_user_id)).toBe('901');
  });

  it('a conflicting or unauthenticated checkpoint cannot disclose the roles', async () => {
    const {db,app,key,snapshot,deliveries}=await setup();
    const early={...snapshot(),phase:'night',roundNumber:1};
    await saveLiveGameCheckpoint(db,key,{session:JSON.stringify(early)});
    expect(await saveLiveGameCheckpoint(db,key,{session:JSON.stringify(snapshot())},'stale')).toMatchObject({status:'conflict'});
    expect((await request(app).put(`/api/live-checkpoints/${key}`).send({session:JSON.stringify(snapshot())})).status).toBe(401);
    expect(await deliveries()).toHaveLength(0);
    const copy=(await loadLiveGameCheckpoint(db,key))!;
    const response=await request(app).put(`/api/live-checkpoints/${key}`).set('Cookie',`organizer_token=${generateOrganizerToken()}`).send({session:JSON.stringify(snapshot()),expected_revision:copy.revision});
    expect(response.status).toBe(200);
    expect(JSON.stringify(response.body)).not.toContain('Мафия');
    expect(await deliveries()).toHaveLength(1);
  });

  it('delivery failure rolls the accepted checkpoint back so a retry can safely queue once', async () => {
    const {db,key,snapshot,deliveries}=await setup();
    await saveLiveGameCheckpoint(db,key,{session:JSON.stringify({...snapshot(),isTimerRunning:false})});
    const before=(await loadLiveGameCheckpoint(db,key))!;
    await db.exec("CREATE TRIGGER fail_role_message BEFORE INSERT ON personal_notification_deliveries WHEN NEW.event_type='first_night_roles' BEGIN SELECT RAISE(ABORT,'test message failure'); END");
    await expect(saveLiveGameCheckpoint(db,key,{session:JSON.stringify(snapshot())},before.revision)).rejects.toThrow('test message failure');
    expect((await loadLiveGameCheckpoint(db,key))!.revision).toBe(before.revision);
    expect(await deliveries()).toHaveLength(0);
    await db.exec('DROP TRIGGER fail_role_message');
    await saveLiveGameCheckpoint(db,key,{session:JSON.stringify(snapshot())},before.revision);
    expect(await deliveries()).toHaveLength(1);
  });

  it.each([7,8,10])('the first-night victim at seat %s receives the same role reveal regardless of their role', async victimSeat => {
    const {db,key,snapshot,deliveries}=await setup();
    const state=snapshot();
    state.activePlayers[0].alive=true;
    state.activePlayers[victimSeat-1].alive=false;
    state.protocolMarkers.firstKilledSlot=victimSeat;
    state.nightLogs=[{round:1,log:`Н1: выстрел в #${victimSeat} — убит.`}];
    await saveLiveGameCheckpoint(db,key,{session:JSON.stringify(state)});
    expect((await deliveries()).map(row=>row.player_id)).toEqual([`p${victimSeat}`]);
  });

  it('a guest without a canonical profile never falls back to another player or the group', async () => {
    const {db,key,snapshot,deliveries}=await setup();
    const row=await db.get<any>('SELECT protocol_text FROM games WHERE id=1');
    const payload=JSON.parse(row.protocol_text);
    payload.player_results[0].player_id=null;
    await db.run('UPDATE games SET protocol_text=? WHERE id=1',[JSON.stringify(payload)]);
    await saveLiveGameCheckpoint(db,key,{session:JSON.stringify(snapshot())});
    expect(await deliveries()).toHaveLength(0);
    expect(await db.all("SELECT * FROM telegram_message_outbox WHERE event_type='first_night_roles'")).toHaveLength(0);
  });

  it('an ambiguous canonical seating cannot select a recipient even with a valid live snapshot', async () => {
    const {db,key,snapshot,deliveries}=await setup();
    const row=await db.get<any>('SELECT protocol_text FROM games WHERE id=1');
    const payload=JSON.parse(row.protocol_text);
    payload.player_results[1].seat_number=1;
    await db.run('UPDATE games SET protocol_text=? WHERE id=1',[JSON.stringify(payload)]);
    await saveLiveGameCheckpoint(db,key,{session:JSON.stringify(snapshot())});
    expect(await deliveries()).toHaveLength(0);
  });

  it('concurrent saves and undo/re-entry keep one private message per game', async () => {
    const {db,key,snapshot,deliveries}=await setup();
    const ready={session:JSON.stringify(snapshot())};
    const results=await Promise.all([saveLiveGameCheckpoint(db,key,ready),saveLiveGameCheckpoint(db,key,ready)]);
    expect(results.map(result=>result.status).sort()).toEqual(['conflict','saved']);
    let copy=(await loadLiveGameCheckpoint(db,key))!;
    await saveLiveGameCheckpoint(db,key,{session:JSON.stringify({...snapshot(),phase:'night',roundNumber:1})},copy.revision);
    copy=(await loadLiveGameCheckpoint(db,key))!;
    await saveLiveGameCheckpoint(db,key,ready,copy.revision);
    expect(await deliveries()).toHaveLength(1);
    expect(await db.all("SELECT * FROM telegram_message_outbox WHERE event_type='first_night_roles'")).toHaveLength(1);
  });

  it('a published evening that is being played is supported; a finished game never queues a late reveal', async () => {
    const {db,key,snapshot,deliveries}=await setup();
    await db.run("UPDATE game_evenings SET status='published' WHERE id='e'");
    await saveLiveGameCheckpoint(db,key,{session:JSON.stringify(snapshot())});
    expect(await deliveries()).toHaveLength(1);
    const row=await db.get<any>('SELECT protocol_text FROM games WHERE id=1');
    const payload=JSON.parse(row.protocol_text);
    payload.protocol.status='completed';
    await db.run('UPDATE games SET protocol_text=? WHERE id=1',[JSON.stringify(payload)]);
    expect(await saveLiveGameCheckpoint(db,key,{session:JSON.stringify(snapshot())})).toMatchObject({status:'finished'});
    expect(await deliveries()).toHaveLength(1);
  });
});
