import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.ts';
import { createDatabaseConnection, type DatabaseWrapper } from '../db/index.ts';
import { generateOrganizerToken } from '../server/auth.ts';
import { reconcileRegularEveningPayments } from '../server/services/eveningPaymentPricingService.ts';
import { loadEveningSlotPlan } from '../server/services/eveningSlotPlanningService.ts';

describe('individual fixed club evening fee', () => {
  let db: DatabaseWrapper;
  let app: Awaited<ReturnType<typeof createApp>>;
  const now = '2026-12-25T18:00:00Z';
  const cookie = () => `organizer_token=${generateOrganizerToken()}`;
  beforeEach(async () => { db = createDatabaseConnection(':memory:'); app = await createApp(db); });
  afterEach(() => { try { db.sqlite.close(); } catch {} });
  async function seed(status = 'active') {
    await db.run(`INSERT INTO game_evenings (id,title,starts_at,timezone,format,status,capacity,default_price,settled_at,created_at,updated_at)
      VALUES ('ev','Вечер',?,'Europe/Moscow','CASUAL',?,20,100,?,?,?)`, [now, status, status === 'completed' ? now : null, now, now]);
    for (const id of ['a','b','absent']) {
      await db.run("INSERT INTO players (id,nickname,club_role,created_at,updated_at) VALUES (?,?,'member',?,?)", [id,id,now,now]);
      await db.run(`INSERT INTO evening_participants (id,evening_id,player_id,response_status,registration_status,attendance_status,arrival_status,payment_status,amount_due,amount_paid,created_at,updated_at)
        VALUES (?,'ev',?,'going','going',?,'on_time','unpaid',0,0,?,?)`, ['p-'+id,id,id === 'absent' ? 'no_show' : 'attended',now,now]);
    }
  }
  async function game(n: number) {
    await db.run(`INSERT INTO games (evening_id,global_game_number,game_date,winner_team,winner_label,protocol_text,slots_json,created_at) VALUES ('ev',?,?,'red','Красные',?,'[]',?)`,
      [n,now,JSON.stringify({ version:1,kind:'club_evening_protocol',protocol:{status:'completed'},player_results:['a','b'].map(id=>({participant_id:'p-'+id,player_id:id})) }),now]);
  }
  const participant = (id = 'a') => db.get<any>('SELECT amount_due,amount_paid,payment_status,club_flat_fee,extension_due FROM evening_participants WHERE id=?',['p-'+id]);
  const profile = (id: string, value: number | null) => request(app).patch('/api/players/'+id+'/club-flat-fee').set('Cookie',cookie()).send({club_flat_fee:value});
  const correction = (id: string, value: number | null) => request(app).patch('/api/evenings/ev/payments/p-'+id+'/club-flat-fee').set('Cookie',cookie()).send({club_flat_fee:value});
  const ledger = () => db.get<any>(`SELECT COUNT(*) AS count, COALESCE(SUM(CASE WHEN type='income' OR type='debt_paid' THEN amount ELSE 0 END),0) AS received, COALESCE(SUM(CASE WHEN type='income' OR type='debt_created' THEN amount ELSE 0 END),0) AS accrued FROM financial_transactions WHERE source_id='p-a'`);
  it('charges once for any played games, no fee when absent, leaves other members unchanged, and allows clearing the profile', async () => {
    await seed();
    expect((await profile('a',200)).status).toBe(200);
    expect((await profile('absent',200)).status).toBe(200);
    expect(await participant()).toMatchObject({amount_due:0,club_flat_fee:200});
    await game(1); await reconcileRegularEveningPayments(db,'ev');
    expect(await participant()).toMatchObject({amount_due:200});
    const plan = await loadEveningSlotPlan(db,'ev','a');
    expect(plan.personal_price).toMatchObject({flat:200,game:200,cap:200});
    for (let n=2;n<=4;n++) await game(n);
    await reconcileRegularEveningPayments(db,'ev');
    expect(await participant()).toMatchObject({amount_due:200});
    expect(await participant('b')).toMatchObject({amount_due:400});
    expect(await participant('absent')).toMatchObject({amount_due:0});
    expect((await profile('a',null)).status).toBe(200);
    expect(await participant()).toMatchObject({amount_due:400,club_flat_fee:null});
  });
  it('freezes the price when closed; profile changes do not retroactively alter the charge; explicit correction preserves payment and ledger', async () => {
    await seed();
    for(let n=1;n<=4;n++) await game(n);
    await reconcileRegularEveningPayments(db,'ev');
    await db.run("UPDATE game_evenings SET status='completed',settled_at=? WHERE id='ev'",[now]);
    await reconcileRegularEveningPayments(db,'ev');
    const paid = await request(app).patch('/api/evenings/ev/payments/p-a').set('Cookie',cookie()).send({amount_paid:200});
    expect(paid.status).toBe(200);
    expect(await participant()).toMatchObject({amount_due:400,amount_paid:200,payment_status:'partial'});
    expect((await profile('a',200)).status).toBe(200);
    expect(await participant()).toMatchObject({amount_due:400,club_flat_fee:null});
    expect((await correction('a',200)).status).toBe(200);
    expect(await participant()).toMatchObject({amount_due:200,amount_paid:200,payment_status:'paid',club_flat_fee:200});
    expect(await participant('b')).toMatchObject({amount_due:400});
    expect(await ledger()).toMatchObject({received:200,accrued:200});
    const first = await ledger();
    expect((await correction('a',200)).status).toBe(200);
    await reconcileRegularEveningPayments(db,'ev');
    expect(await ledger()).toEqual(first);
    expect((await profile('a',null)).status).toBe(200);
    expect(await participant()).toMatchObject({amount_due:200,club_flat_fee:200});
    expect((await correction('a',null)).status).toBe(200);
    expect(await participant()).toMatchObject({amount_due:400,amount_paid:200,payment_status:'partial'});
    expect(await ledger()).toMatchObject({received:200,accrued:400});
  });
  it('keeps extension separate, does not permit correction while open or for an absent player', async () => {
    await seed();
    await game(1);
    expect((await profile('a',200)).status).toBe(200);
    expect((await correction('a',200)).status).toBe(409);
    const extension = await request(app).post('/api/evenings/ev/extensions').set('Cookie',cookie()).send({games_count:1,amount:150});
    expect(extension.status).toBe(201);
    expect(await participant()).toMatchObject({amount_due:275,extension_due:75});
    await db.run("UPDATE game_evenings SET status='completed',settled_at=? WHERE id='ev'",[now]);
    expect((await correction('absent',200)).status).toBe(409);
    expect((await correction('a',250)).status).toBe(200);
    expect(await participant()).toMatchObject({amount_due:325,extension_due:75});
    expect((await correction('a',-1)).status).toBe(400);
  });
});
