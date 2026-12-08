import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { generateOrganizerToken, generatePlayerSessionToken } from '../server/auth';
import { clubPriceTierOf } from '../lib/eveningPrices';
import { createApp } from '../app';
import { createDatabaseConnection, type DatabaseWrapper } from '../db/index';
import { reconcileRegularEveningPayments } from '../server/services/eveningPaymentPricingService';
import { loadEveningSlotPlan } from '../server/services/eveningSlotPlanningService';

describe('club evening price by «как ходит» (owner, 2026-11-11)', () => {
  let db: DatabaseWrapper;
  const now = '2026-11-12T20:00:00.000Z';
  beforeEach(async () => { db = createDatabaseConnection(':memory:'); await createApp(db); });
  afterEach(() => { try { db.sqlite.close(); } catch {} });

  const evening = async (status: string, settled: string | null) => {
    await db.run(`INSERT INTO game_evenings (id,title,starts_at,timezone,format,status,capacity,default_price,settled_at,created_at,updated_at)
      VALUES ('e1','Вечер',?,'Europe/Moscow','CASUAL',?,20,100,?,?,?)`, [now, status, settled, now, now]);
  };
  const player = async (id: string, fields: string) => {
    await db.run(`INSERT INTO players (id,nickname,lifecycle_status,source,elo,tokens,created_at,updated_at) VALUES (?,?, 'normal','test',1000,0,?,?)`, [id, id, now, now]);
    await db.run(`UPDATE players SET ${fields} WHERE id = ?`, [id]);
    await db.run(`INSERT INTO evening_participants (id,evening_id,player_id,response_status,registration_status,attendance_status,arrival_status,payment_status,amount_due,amount_paid,created_at,updated_at)
      VALUES (?, 'e1', ?, 'going','going','attended','on_time','unpaid',0,0,?,?)`, ['p-' + id, id, now, now]);
  };
  const playGames = async (ids: string[], games: number) => {
    for (let n = 1; n <= games; n++) {
      const protocol = { version: 1, kind: 'club_evening_protocol', protocol: { game_id: String(n), status: 'completed', winner_team: 'red' }, player_results: ids.map((id, i) => ({ participant_id: 'p-' + id, player_id: id, seat_number: i + 1 })) };
      await db.run(`INSERT INTO games (evening_id,global_game_number,game_date,winner_team,winner_label,protocol_text,slots_json,created_at) VALUES ('e1',?,?,'red','Победа красных',?,?,?)`,
        [n, now, JSON.stringify(protocol), JSON.stringify(ids.map((id) => ({ participant_id: 'p-' + id, player_id: id }))), now]);
    }
  };
  const due = async (id: string) => Number((await db.get<any>('SELECT amount_due FROM evening_participants WHERE id = ?', ['p-' + id]))?.amount_due);

  it('charges each tier by its own price and cap', async () => {
    await evening('active', null);
    await player('reg', "club_role = 'member', attends_sometimes = 0, stopped_attending = 0");
    await player('some', "club_role = 'guest', attends_sometimes = 1, stopped_attending = 0");
    await player('gone', "club_role = 'guest', attends_sometimes = 1, stopped_attending = 1");
    await playGames(['reg', 'some', 'gone'], 6);
    await reconcileRegularEveningPayments(db, 'e1');
    expect(await due('reg')).toBe(400);
    expect(await due('some')).toBe(500);
    expect(await due('gone')).toBe(800);
  });

  it('does not reprice a closed evening when «как ходит» changes later', async () => {
    await evening('active', null);
    await player('reg', "club_role = 'member', attends_sometimes = 0, stopped_attending = 0");
    await playGames(['reg'], 6);
    await reconcileRegularEveningPayments(db, 'e1');
    expect(await due('reg')).toBe(400);
    await db.run("UPDATE game_evenings SET status = 'completed', settled_at = ? WHERE id = 'e1'", [now]);
    await db.run("UPDATE players SET stopped_attending = 1 WHERE id = 'reg'");
    await reconcileRegularEveningPayments(db, 'e1');
    expect(await due('reg')).toBe(400);
  });

  it('shows every player his own price and the reason in the evening plan', async () => {
    await evening('published', null);
    await player('reg', "club_role = 'member', attends_sometimes = 0, stopped_attending = 0");
    await player('gone', "club_role = 'guest', attends_sometimes = 1, stopped_attending = 1");
    const regular: any = await loadEveningSlotPlan(db, 'e1', 'reg');
    const stopped: any = await loadEveningSlotPlan(db, 'e1', 'gone');
    expect(regular.personal_price).toMatchObject({ tier: 'regular', game: 100, cap: 400, sometimes_cap: 500, stopped_game: 200, stopped_cap: 800 });
    expect(regular.event.max_evening_price).toBe(400);
    expect(stopped.personal_price).toMatchObject({ tier: 'stopped', game: 200, cap: 800 });
    expect(stopped.event.max_evening_price).toBe(800);
    expect(stopped.slots[0].price).toBe(200);
    expect(((await loadEveningSlotPlan(db, 'e1')) as any).personal_price).toBeNull();
  });
});

import { clubPriceTiers, tierFromLastVisit } from '../server/services/clubPriceTierService';
describe('club evening price follows completed missed club evenings (owner, 2026-12-08)', () => {
  let db: DatabaseWrapper;
  let app: Awaited<ReturnType<typeof createApp>>;
  const start = '2026-11-13T17:00:00.000Z';
  beforeEach(async () => { db = createDatabaseConnection(':memory:'); app = await createApp(db); });
  afterEach(() => { try { db.sqlite.close(); } catch {} });
  const evening = async (id: string, startsAt: string, status: string) => db.run(`INSERT INTO game_evenings (id,title,starts_at,timezone,format,status,capacity,default_price,settled_at,created_at,updated_at)
      VALUES (?,'Вечер',?,'Europe/Moscow','CASUAL',?,20,100,NULL,?,?)`, [id, startsAt, status, startsAt, startsAt]);
  const join = async (eveningId: string, id: string, attended = true) => db.run(`INSERT INTO evening_participants (id,evening_id,player_id,response_status,registration_status,attendance_status,arrival_status,payment_status,amount_due,amount_paid,created_at,updated_at)
      VALUES (?, ?, ?, 'going','going',?,'on_time','unpaid',0,0,?,?)`, [`${eveningId}-${id}`, eveningId, id, attended ? 'attended' : 'pending', start, start]);
  const player = async (id: string) => db.run(`INSERT INTO players (id,nickname,lifecycle_status,source,elo,tokens,club_role,attends_sometimes,created_at,updated_at) VALUES (?,?, 'normal','test',1000,0,'guest',1,?,?)`, [id, id, start, start]);
  const playGames = async (ids: string[], games: number, offset = 0) => {
    for (let n = offset + 1; n <= offset + games; n++) {
      const protocol = { version: 1, kind: 'club_evening_protocol', protocol: { game_id: String(n), status: 'completed', winner_team: 'red' }, player_results: ids.map((id, i) => ({ participant_id: `e13-${id}`, player_id: id, seat_number: i + 1, display_name: id })) };
      await db.run(`INSERT INTO games (evening_id,global_game_number,game_date,winner_team,winner_label,protocol_text,slots_json,created_at) VALUES ('e13',?,?,'red','Победа красных',?,?,?)`,
        [100 + n, start, JSON.stringify(protocol), JSON.stringify(ids.map((id) => ({ participant_id: `e13-${id}`, player_id: id }))), start]);
    }
  };
  const due = async (id: string) => Number((await db.get<any>('SELECT amount_due FROM evening_participants WHERE id = ?', [`e13-${id}`]))?.amount_due);

  it('keeps the historical repair thresholds unchanged', () => {
    expect(tierFromLastVisit('2026-10-23T18:00:00.000Z', start)).toBe('regular');
    expect(tierFromLastVisit('2026-10-22T16:00:00.000Z', start)).toBe('sometimes');
    expect(tierFromLastVisit('2026-09-14T17:00:00.000Z', start)).toBe('sometimes');
    expect(tierFromLastVisit('2026-09-13T16:00:00.000Z', start)).toBe('stopped');
    expect(tierFromLastVisit(null, start)).toBeNull();
  });

  it('counts completed club evenings, not days or cancellations, and resets on the actual visit', async () => {
    await evening('last', '2026-10-10T17:00:00.000Z', 'completed');
    await evening('miss1', '2026-10-16T17:00:00.000Z', 'completed');
    await evening('cancel', '2026-10-23T17:00:00.000Z', 'cancelled');
    await evening('draft', '2026-10-24T17:00:00.000Z', 'draft');
    await evening('announcement-only', '2026-10-25T17:00:00.000Z', 'published');
    await evening('still-open', '2026-10-26T17:00:00.000Z', 'active');
    await evening('miss2', '2026-10-30T17:00:00.000Z', 'completed');
    await evening('novice', '2026-11-02T17:00:00.000Z', 'completed');
    await db.run("UPDATE game_evenings SET format = 'NOVICE' WHERE id = 'novice'");
    await player('p');
    await join('last', 'p');
    const people = [{ id: 'p' }];
    const tier = async () => (await clubPriceTiers(db, people, start, 'current')).get('p');
    expect(await tier()).toBe('regular'); // 34 days, but only two club evenings missed
    await evening('miss3', '2026-11-06T17:00:00.000Z', 'completed');
    await join('miss3', 'p', false); // a booking alone is not attendance
    expect(await tier()).toBe('sometimes');
    for (let day = 7; day <= 10; day++) {
      await evening(`miss-${day}`, `2026-11-${String(day).padStart(2, '0')}T17:00:00.000Z`, 'completed');
    }
    expect(await tier()).toBe('sometimes'); // seven missed evenings
    await evening('miss-11', '2026-11-11T17:00:00.000Z', 'completed');
    expect(await tier()).toBe('stopped'); // eight missed evenings
    await join('miss-11', 'p');
    expect(await tier()).toBe('regular');
  });

  it('uses chronological rather than textual ISO order, includes legacy STANDARD, and accepts a factual seat without an attendance mark', async () => {
    await player('p');
    // 18:30 UTC comes before 20:00 UTC although the raw ISO text sorts later.
    await evening('earlier-visit', '2026-10-10T23:30:00+05:00', 'completed');
    await evening('before-latest', '2026-10-10T19:00:00Z', 'completed');
    await evening('latest-visit', '2026-10-10T20:00:00Z', 'completed');
    await join('earlier-visit', 'p'); await join('latest-visit', 'p');
    await evening('miss1', '2026-10-11T17:00:00Z', 'completed');
    await evening('miss2', '2026-10-12T17:00:00Z', 'completed');
    const tier = async () => (await clubPriceTiers(db, [{id:'p'}], start, 'current')).get('p');
    expect(await tier()).toBe('regular');
    await evening('legacy', '2026-10-13T17:00:00Z', 'completed');
    await db.run("UPDATE game_evenings SET format='STANDARD' WHERE id='legacy'");
    expect(await tier()).toBe('sometimes');
    await db.run("INSERT INTO games (evening_id,global_game_number,game_date,winner_team,winner_label,slots_json,created_at) VALUES ('legacy',301,?,'red','Победа красных',?,?)",
      ['2026-10-13T17:00:00Z', JSON.stringify([{player_id:'p',seat_number:1}]), start]);
    expect(await tier()).toBe('regular');
  });

  it('excludes future evenings even when the priced evening is later; excludes the current evening itself', async () => {
    const at = (days: number) => new Date(Date.now()+days*86400000).toISOString();
    await player('p');
    await evening('last',at(-4),'completed'); await join('last','p');
    await evening('one',at(-3),'completed'); await evening('two',at(-2),'completed');
    await evening('future',at(2),'completed');
    const current=at(4);
    await evening('current',current,'completed');
    expect((await clubPriceTiers(db,[{id:'p'}],current,'current')).get('p')).toBe('regular');
    // An erroneously dated current row must still be excluded by ID.
    await db.run("UPDATE game_evenings SET starts_at=? WHERE id='current'",[at(-1)]);
    expect((await clubPriceTiers(db,[{id:'p'}],current,'current')).get('p')).toBe('regular');
  });

  it('quotes the same three tiers in the real cabinet, identified public join and bot routes, then charges actual games only and freezes the closed tier', async () => {
    const oldSecret=process.env.BOT_API_SECRET;
    process.env.BOT_API_SECRET='synthetic-club-tariff-test';
    try {
      for(let n=0;n<=8;n++) await evening('history-'+n,`2026-10-${String(n+1).padStart(2,'0')}T17:00:00Z`,'completed');
      await evening('e13',start,'published');
      const cases = [
        {id:'two',last:6,tier:'regular',game:100,cap:400,tg:'900001'},
        {id:'three',last:5,tier:'sometimes',game:100,cap:500,tg:'900002'},
        {id:'eight',last:0,tier:'stopped',game:200,cap:800,tg:'900003'},
      ] as const;
      for(const row of cases){
        await player(row.id);
        await db.run("UPDATE players SET telegram_user_id=?,game_level='club',club_stage='CLUB_PLAYER' WHERE id=?",[row.tg,row.id]);
        await join('history-'+row.last,row.id);
      }
      // Initial announcements only target eligible unanswered players. Quote
      // before booking, then exercise the actual cabinet and public routes.
      await player('other-city-invite-excluded');
      await db.run("UPDATE players SET telegram_user_id='900004',game_level='club',club_stage='CLUB_PLAYER',from_other_city=1 WHERE id='other-city-invite-excluded'");
      const bot=await request(app).get('/api/bot/evenings/e13/announcement-recipients').set('X-Bot-Token','synthetic-club-tariff-test');
      expect(bot.status,JSON.stringify(bot.body)).toBe(200);
      for(const row of cases){
        expect(bot.body.recipients.find((recipient:any)=>recipient.id===row.id)).toMatchObject({price_per_game:row.game,max_price:row.cap});
      }
      expect(bot.body.recipients.some((recipient:any)=>recipient.id==='other-city-invite-excluded')).toBe(false);
      for(const row of cases){
        await join('e13',row.id,false);
        const cookie=`player_token=${generatePlayerSessionToken(row.id)}`;
        const playerPlan=await request(app).get('/api/player/evenings/e13/slots').set('Cookie',cookie);
        const publicPlan=await request(app).get('/api/public/evenings/e13/slots').set('Cookie',cookie);
        for(const response of [playerPlan,publicPlan]){
          expect(response.status,JSON.stringify(response.body)).toBe(200);
          expect(response.body.personal_price).toMatchObject({tier:row.tier,game:row.game,cap:row.cap});
          expect(response.body.event).toMatchObject({price_per_game:row.game,max_evening_price:row.cap});
          expect(response.body.pricing).toMatchObject({casual_game:row.game,casual_cap:row.cap});
          expect(response.body.slots).toHaveLength(6);
          expect(response.body.slots.every((slot:any)=>slot.price===row.game)).toBe(true);
        }
        const ids=playerPlan.body.slots.map((slot:any)=>slot.id);
        const saved=await request(app).put('/api/player/evenings/e13/slots').set('Cookie',cookie).send({slot_ids:ids});
        expect(saved.status,JSON.stringify(saved.body)).toBe(200);
        expect(saved.body.selection).toMatchObject({games:6,total:row.cap});
        expect(await due(row.id)).toBe(0);
      }
      const anonymous=await request(app).get('/api/public/evenings/e13/slots');
      expect(anonymous.status).toBe(200);
      expect(anonymous.body.personal_price).toBeNull();
      expect(anonymous.body.pricing).toMatchObject({casual_game:100,casual_cap:400});
      const afterBooking=await request(app).get('/api/bot/evenings/e13/announcement-recipients').set('X-Bot-Token','synthetic-club-tariff-test');
      expect(afterBooking.status).toBe(200);
      for(const row of cases)expect(afterBooking.body.recipients.some((recipient:any)=>recipient.id===row.id)).toBe(false);
      await db.run("UPDATE game_evenings SET status='active' WHERE id='e13'");
      await db.run("UPDATE evening_participants SET attendance_status='attended' WHERE evening_id='e13'");
      await playGames(cases.map(row=>row.id),6);
      await reconcileRegularEveningPayments(db,'e13');
      const readCharges=()=>db.all<{player_id:string;price_tier:string;amount_due:number}>("SELECT player_id,price_tier,amount_due FROM evening_participants WHERE evening_id='e13' ORDER BY player_id");
      const expected=cases.map(row=>({player_id:row.id,price_tier:row.tier,amount_due:row.cap})).sort((a,b)=>a.player_id.localeCompare(b.player_id));
      expect(await readCharges()).toEqual(expected);
      await db.run("UPDATE game_evenings SET status='completed',settled_at=? WHERE id='e13'",[start]);
      // Backfilled attendance changes the present quote, not the already closed account.
      await join('history-8','eight');
      await db.run("UPDATE players SET from_other_city=1 WHERE id='two'");
      await reconcileRegularEveningPayments(db,'e13');
      expect(await readCharges()).toEqual(expected);
    } finally {
      if(oldSecret===undefined)delete process.env.BOT_API_SECRET;
      else process.env.BOT_API_SECRET=oldSecret;
    }
  });

  it('keeps the regular tariff for other-city players even after eight misses', async () => {
    await player('away');
    await evening('last','2026-10-01T17:00:00Z','completed'); await join('last','away');
    for(let n=2;n<=9;n++)await evening('miss-'+n,`2026-10-${String(n).padStart(2,'0')}T17:00:00Z`,'completed');
    expect((await clubPriceTiers(db,[{id:'away',from_other_city:1,stopped_attending:1}],start,'current')).get('away')).toBe('regular');
    expect(clubPriceTierOf({from_other_city:1,stopped_attending:1})).toBe('regular');
    expect((await clubPriceTiers(db,[{id:'never-visited',from_other_city:1,stopped_attending:1}],start,'current')).get('never-visited')).toBe('regular');
  });

  it('charges other-city players 200 for two games, 400 plus only their own extension for six, and preserves payments and closed pricing', async () => {
    for(let n=0;n<=8;n++) await evening('history-'+n,`2026-10-${String(n+1).padStart(2,'0')}T17:00:00Z`,'completed');
    await evening('e13',start,'published');
    for(const id of ['away-two','away-six','local']){
      await player(id);
      await join('history-0',id);
      await join('e13',id,false);
      await db.run("UPDATE players SET game_level='club',club_stage='CLUB_PLAYER',from_other_city=?,stopped_attending=? WHERE id=?",[id==='local'?0:1,id==='local'?0:1,id]);
    }
    for(const id of ['away-two','away-six']){
      const cookie=`player_token=${generatePlayerSessionToken(id)}`;
      for(const path of ['/api/player/evenings/e13/slots','/api/public/evenings/e13/slots']){
        const response=await request(app).get(path).set('Cookie',cookie);
        expect(response.status,JSON.stringify(response.body)).toBe(200);
        expect(response.body.personal_price).toMatchObject({tier:'regular',game:100,cap:400});
        expect(response.body.event).toMatchObject({price_per_game:100,max_evening_price:400});
        expect(response.body.slots.every((slot:any)=>slot.price===100)).toBe(true);
      }
    }
    await db.run("UPDATE game_evenings SET status='active' WHERE id='e13'");
    await db.run("UPDATE evening_participants SET attendance_status='attended' WHERE evening_id='e13'");
    await playGames(['away-two','away-six'],2);
    await playGames(['away-six','local'],4,2);
    await reconcileRegularEveningPayments(db,'e13');
    const charge=(id:string)=>db.get<any>('SELECT price_tier,amount_due,extension_due,amount_paid,payment_status FROM evening_participants WHERE id=?',[`e13-${id}`]);
    expect(await charge('away-two')).toMatchObject({price_tier:'regular',amount_due:200,extension_due:0});
    expect(await charge('away-six')).toMatchObject({price_tier:'regular',amount_due:400,extension_due:0});
    expect(await charge('local')).toMatchObject({price_tier:'stopped',amount_due:800});
    await db.run("UPDATE evening_participants SET amount_paid=200,payment_status='paid' WHERE id='e13-away-two'");
    await db.run("UPDATE evening_participants SET amount_paid=300,payment_status='partial' WHERE id='e13-away-six'");
    const response=await request(app).post('/api/evenings/e13/extensions').set('Cookie',`organizer_token=${generateOrganizerToken()}`).send({games_count:2,amount:150});
    expect(response.status,JSON.stringify(response.body)).toBe(201);
    expect(await charge('away-two')).toMatchObject({amount_due:200,extension_due:0,amount_paid:200,payment_status:'paid'});
    expect(await charge('away-six')).toMatchObject({amount_due:475,extension_due:75,amount_paid:300,payment_status:'partial'});
    expect(await charge('local')).toMatchObject({amount_due:875,extension_due:75});
    // A settled account keeps its stored historical tier and amounts.
    await db.run("UPDATE game_evenings SET status='completed',settled_at=? WHERE id='e13'",[start]);
    await db.run("UPDATE players SET from_other_city=0 WHERE id IN ('away-two','away-six')");
    await reconcileRegularEveningPayments(db,'e13');
    expect(await charge('away-two')).toMatchObject({price_tier:'regular',amount_due:200,extension_due:0,amount_paid:200});
    expect(await charge('away-six')).toMatchObject({price_tier:'regular',amount_due:475,extension_due:75,amount_paid:300});
    // Already closed under the previous exception: no retroactive tier change.
    await db.run("UPDATE evening_participants SET price_tier='sometimes',amount_due=575 WHERE id='e13-away-six'");
    await db.run("UPDATE players SET from_other_city=1 WHERE id='away-six'");
    await reconcileRegularEveningPayments(db,'e13');
    expect(await charge('away-six')).toMatchObject({price_tier:'sometimes',amount_due:575,extension_due:75,amount_paid:300});
  });

  it('Знак (last 23.10) and Кавасаки (last 3.11) pay the regular price on 13.11, though their «как ходит» says «иногда»', async () => {
    await evening('e23', '2026-10-23T18:00:00.000Z', 'completed');
    await evening('e03', '2026-11-03T18:00:00.000Z', 'completed');
    await evening('e01', '2026-09-01T18:00:00.000Z', 'completed');
    await evening('e13', start, 'active');
    for (const id of ['znak', 'kawa', 'away', 'new']) await player(id);
    await join('e23', 'znak'); await join('e03', 'kawa'); await join('e01', 'away');
    for (const id of ['znak', 'kawa', 'away', 'new']) await join('e13', id);
    await playGames(['znak', 'kawa', 'away', 'new'], 5);
    await reconcileRegularEveningPayments(db, 'e13');
    expect(await due('znak')).toBe(400);
    expect(await due('kawa')).toBe(400);
    expect(await due('away')).toBe(400); // 73 days, but fewer than three completed club evenings
    expect(await due('new')).toBe(500); // never came: priced by his «как ходит» as before
  });
});

import { REPRICE_EVENING_ID, repriceEvening20261113Once } from '../server/services/clubPriceTierService';
describe('the closed evening of 13.11 is repriced once (owner, 2026-11-16: «исправить на 400+27»)', () => {
  let db: DatabaseWrapper;
  const start = '2026-11-13T17:00:00.000Z';
  beforeEach(async () => { db = createDatabaseConnection(':memory:'); await createApp(db); });
  afterEach(() => { try { db.sqlite.close(); } catch {} });
  it('moves «иногда» players who came in the last 3 weeks to the regular price, leaves the rest, and runs once', async () => {
    const ev = (id: string, at: string, status: string) => db.run(`INSERT INTO game_evenings (id,title,starts_at,timezone,format,status,capacity,default_price,settled_at,created_at,updated_at) VALUES (?,'Вечер',?,'Europe/Moscow','CASUAL',?,20,100,?,?,?)`, [id, at, status, status === 'completed' ? at : null, at, at]);
    await ev('e23', '2026-10-23T18:00:00.000Z', 'completed');
    await ev(REPRICE_EVENING_ID, start, 'active');
    for (const id of ['znak', 'away']) await db.run(`INSERT INTO players (id,nickname,lifecycle_status,source,elo,tokens,club_role,attends_sometimes,created_at,updated_at) VALUES (?,?, 'normal','test',1000,0,'guest',1,?,?)`, [id, id, start, start]);
    await db.run(`INSERT INTO evening_participants (id,evening_id,player_id,response_status,registration_status,attendance_status,arrival_status,payment_status,amount_due,amount_paid,created_at,updated_at) VALUES ('old','e23','znak','going','going','attended','on_time','unpaid',0,0,?,?)`, [start, start]);
    for (const id of ['znak', 'away']) await db.run(`INSERT INTO evening_participants (id,evening_id,player_id,response_status,registration_status,attendance_status,arrival_status,payment_status,amount_due,amount_paid,created_at,updated_at) VALUES (?,?,?,'going','going','attended','on_time','unpaid',0,0,?,?)`, [`p-${id}`, REPRICE_EVENING_ID, id, start, start]);
    for (let n = 1; n <= 5; n++) {
      const protocol = { version: 1, kind: 'club_evening_protocol', protocol: { game_id: String(n), status: 'completed', winner_team: 'red' }, player_results: ['znak', 'away'].map((id, i) => ({ participant_id: `p-${id}`, player_id: id, seat_number: i + 1, display_name: id })) };
      await db.run(`INSERT INTO games (evening_id,global_game_number,game_date,winner_team,winner_label,protocol_text,slots_json,created_at) VALUES (?,?,?,'red','Победа красных',?,?,?)`, [REPRICE_EVENING_ID, 200 + n, start, JSON.stringify(protocol), JSON.stringify(['znak', 'away'].map((id) => ({ participant_id: `p-${id}`, player_id: id }))), start]);
    }
    // As it was in production: priced «иногда» while open, then closed.
    await reconcileRegularEveningPayments(db, REPRICE_EVENING_ID);
    await db.run(`UPDATE evening_participants SET price_tier = 'sometimes' WHERE evening_id = ?`, [REPRICE_EVENING_ID]);
    await db.run(`UPDATE game_evenings SET status = 'completed', settled_at = ? WHERE id = ?`, [start, REPRICE_EVENING_ID]);
    await reconcileRegularEveningPayments(db, REPRICE_EVENING_ID);
    const due = async (id: string) => Number((await db.get<any>('SELECT amount_due FROM evening_participants WHERE id = ?', [`p-${id}`]))!.amount_due);
    expect(await due('znak')).toBe(500);
    await db.run(`DELETE FROM app_data_migrations WHERE id = '2026-11-16-reprice-evening-2026-11-13'`);
    expect(await repriceEvening20261113Once(db)).toBe(1);
    expect(await due('znak')).toBe(400);
    expect(await due('away')).toBe(500); // never came before: stays as it was
    expect(await repriceEvening20261113Once(db)).toBe(0);
  });
});
