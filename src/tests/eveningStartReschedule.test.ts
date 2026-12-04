import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../server/services/vkLiveEveningSyncWorker.ts', () => ({ kickVkLiveEveningSync: vi.fn() }));
vi.mock('../server/services/eveningRescheduleService.ts', () => ({ notifyEveningRescheduled: vi.fn(async () => ({})) }));

import { createDatabaseConnection, type DatabaseWrapper } from '../db/index.ts';
import { ensureTelegramPublishingSchema } from '../db/ensureTelegramPublishingSchema.ts';
import { loadEveningSlotPlan } from '../server/services/eveningSlotPlanningService.ts';
import { ensurePrimaryEveningTable } from '../server/services/primaryEveningTableService.ts';
import { ensureEveningSeatingSchema } from '../server/services/eveningSeatBookingService.ts';
import { updateEveningSlotSettings } from '../server/services/eveningSlotWritesService.ts';
import { kickVkLiveEveningSync } from '../server/services/vkLiveEveningSyncWorker.ts';
import { notifyEveningRescheduled } from '../server/services/eveningRescheduleService.ts';

let db: DatabaseWrapper | null = null;

afterEach(() => {
  try { db?.sqlite.close(); } catch {}
  db = null;
  vi.mocked(kickVkLiveEveningSync).mockClear();
  vi.mocked(notifyEveningRescheduled).mockClear();
});

const createEvening = async (status: string) => {
  db = createDatabaseConnection(':memory:');
  await ensureTelegramPublishingSchema(db);
  const now = new Date().toISOString();
  await db.run(
    `INSERT INTO game_evenings
      (id, title, starts_at, ends_at, timezone, venue, format, status, capacity, default_price, created_at, updated_at)
     VALUES ('ev-move', 'Игровой вечер', '2026-10-02T20:00:00+03:00', '2026-10-03T02:00:00+03:00',
             'Europe/Moscow', 'Суп с Котом', 'CASUAL', ?, 20, 100, ?, ?)`,
    [status, now, now],
  );
  return loadEveningSlotPlan(db, 'ev-move');
};

const selectGames = async (id:string, slotNumbers:number[], answer='going') => {
  const now=new Date().toISOString();
  await db!.run('INSERT INTO players (id,nickname,created_at,updated_at) VALUES (?,?,?,?)',[id,id,now,now]);
  await db!.run("INSERT INTO evening_participants (id,evening_id,player_id,response_status,registration_status,attendance_status,arrival_status,payment_status,amount_due,amount_paid,created_at,updated_at) VALUES (?,'ev-move',?,'unanswered','invited','pending','unknown','partial',200,100,?,?)",['ep-'+id,id,now,now]);
  const slots=await db!.all<any>('SELECT id,slot_number FROM evening_game_slots WHERE evening_id=?',['ev-move']);
  for (const n of slotNumbers) await db!.run('INSERT INTO evening_slot_registrations (id,slot_id,participant_id,created_at,updated_at) VALUES (?,?,?,?,?)',[id+'-'+n,slots.find(s=>s.slot_number===n).id,'ep-'+id,now,now]);
  await db!.run('UPDATE evening_participants SET response_status=?,registration_status=? WHERE id=?',[answer,answer,'ep-'+id]);
};
const selected = async (id:string) => (await db!.all<any>('SELECT s.slot_number,s.starts_at FROM evening_slot_registrations r JOIN evening_game_slots s ON s.id=r.slot_id WHERE r.participant_id=? ORDER BY s.slot_number',['ep-'+id])).map(s=>({number:s.slot_number,time:new Date(s.starts_at).toISOString()}));
const move = (time:string,publish=false) => updateEveningSlotSettings(db!,'ev-move',{starts_at:time,publish_reschedule_post:publish});

describe('«Перенести начало»', () => {
  it('keeps the original 21:00 availability instead of the second slot and preserves facts and payments',async()=>{
    await createEvening('published');
    await selectGames('visitor',[2,3],'late');
    await move('2026-10-02T21:00:00+03:00',true);
    expect(await selected('visitor')).toEqual([{number:1,time:'2026-10-02T18:00:00.000Z'},{number:2,time:'2026-10-02T19:00:00.000Z'}]);
    expect(await db!.get<any>("SELECT response_status,attendance_status,amount_due,amount_paid,payment_status FROM evening_participants WHERE id='ep-visitor'")).toEqual({response_status:'late',attendance_status:'pending',amount_due:200,amount_paid:100,payment_status:'partial'});
    expect(notifyEveningRescheduled).toHaveBeenCalledWith(db,'ev-move','2026-10-02T20:00:00+03:00','2026-10-02T21:00:00+03:00',undefined,{publishPost:true});
    const plan=await loadEveningSlotPlan(db!,'ev-move','visitor');
    expect(plan.selection.slot_ids).toEqual(plan.slots.slice(0,2).map(s=>s.id));
  });

  it('moves earlier without moving the visitor earlier and restores original times after rounding',async()=>{
    await createEvening('published');
    await selectGames('visitor',[2]);
    await move('2026-10-02T19:00:00+03:00');
    expect(await selected('visitor')).toEqual([{number:3,time:'2026-10-02T18:00:00.000Z'}]);
    await move('2026-10-02T21:30:00+03:00');
    expect(await selected('visitor')).toEqual([{number:1,time:'2026-10-02T18:30:00.000Z'}]);
    await move('2026-10-02T20:00:00+03:00');
    expect(await selected('visitor')).toEqual([{number:2,time:'2026-10-02T18:00:00.000Z'}]);
  });

  it('deduplicates overlapping times without losing the original preference on a later move',async()=>{
    await createEvening('published');
    await selectGames('two',[1,2]);
    await move('2026-10-02T21:00:00+03:00');
    expect(await selected('two')).toEqual([{number:1,time:'2026-10-02T18:00:00.000Z'}]);
    await move('2026-10-02T20:00:00+03:00');
    expect((await selected('two')).map(s=>s.number)).toEqual([1,2]);
  });

  it('reports an unmatched tail, retains its preference and never restores the wrong earlier slots',async()=>{
    await createEvening('published');
    await selectGames('tail',[2,6]);
    const moved=await move('2026-10-02T19:00:00+03:00');
    expect(moved.reschedule?.unmatched).toEqual([{nickname:'tail',times:['2026-10-02T22:00:00.000Z']}]);
    expect((await selected('tail')).map(s=>s.number)).toEqual([3]);
    await move('2026-10-02T20:00:00+03:00');
    expect((await selected('tail')).map(s=>s.number)).toEqual([2,6]);
  });

  it('rejects a completely unmatched plan atomically, before notification or sync',async()=>{
    await createEvening('published');
    await selectGames('last',[6]);
    const original=await selected('last');
    await expect(move('2026-10-02T19:00:00+03:00')).rejects.toThrow('Для last нет игры не раньше выбранного времени');
    expect(await selected('last')).toEqual(original);
    expect((await db!.get<any>("SELECT starts_at FROM game_evenings WHERE id='ev-move'")).starts_at).toBe('2026-10-02T20:00:00+03:00');
    expect(notifyEveningRescheduled).not.toHaveBeenCalled();
    expect(kickVkLiveEveningSync).not.toHaveBeenCalled();
  });

  it('retains the chosen Moscow clock on a new calendar date',async()=>{
    await createEvening('published');
    await selectGames('nextday',[2]);
    await move('2026-10-09T21:00:00+03:00');
    expect(await selected('nextday')).toEqual([{number:1,time:'2026-10-09T18:00:00.000Z'}]);
  });

  it('remaps future seat reservations by time and rejects started seats',async()=>{
    await createEvening('published');
    await selectGames('seatplayer',[2]);
    await ensureEveningSeatingSchema(db!);
    const now=new Date().toISOString();
    const table=await ensurePrimaryEveningTable(db!,'ev-move');
    const slot=await db!.get<any>("SELECT id FROM evening_game_slots WHERE evening_id='ev-move' AND slot_number=2");
    await db!.run("INSERT INTO evening_seat_plans (id,evening_id,slot_id,table_id,seat_number,player_id,locked,started,created_at,updated_at) VALUES ('seat-reservation','ev-move',?,?,4,'seatplayer',1,0,?,?)",[slot.id,table.id,now,now]);
    await move('2026-10-02T21:00:00+03:00');
    expect(await db!.get<any>("SELECT b.seat_number,b.locked,s.slot_number FROM evening_seat_plans b JOIN evening_game_slots s ON s.id=b.slot_id WHERE b.id='seat-reservation'")).toEqual({seat_number:4,locked:1,slot_number:1});
    await db!.run("UPDATE evening_seat_plans SET started=1 WHERE id='seat-reservation'");
    await expect(move('2026-10-02T20:00:00+03:00')).rejects.toThrow('места начавшейся игры');
  });

  it('restores a reservation for 21:00 after two preferences temporarily merge',async()=>{
    await createEvening('published');
    await selectGames('seatplayer',[1,2]);
    await ensureEveningSeatingSchema(db!);
    const now=new Date().toISOString();
    const table=await ensurePrimaryEveningTable(db!,'ev-move');
    const slot=await db!.get<any>("SELECT id FROM evening_game_slots WHERE evening_id='ev-move' AND slot_number=2");
    await db!.run("INSERT INTO evening_seat_plans (id,evening_id,slot_id,table_id,seat_number,player_id,locked,started,created_at,updated_at) VALUES ('seat-reservation','ev-move',?,?,4,'seatplayer',1,0,?,?)",[slot.id,table.id,now,now]);
    const booking=()=>db!.get<any>("SELECT b.seat_number,b.locked,s.slot_number,b.requested_starts_at FROM evening_seat_plans b JOIN evening_game_slots s ON s.id=b.slot_id WHERE b.id='seat-reservation'");
    await move('2026-10-02T21:00:00+03:00');
    expect((await selected('seatplayer')).map(s=>s.number)).toEqual([1]);
    expect(await booking()).toEqual({seat_number:4,locked:1,slot_number:1,requested_starts_at:'2026-10-02T18:00:00.000Z'});
    await move('2026-10-02T20:00:00+03:00');
    expect((await selected('seatplayer')).map(s=>s.number)).toEqual([1,2]);
    expect(await booking()).toEqual({seat_number:4,locked:1,slot_number:2,requested_starts_at:'2026-10-02T18:00:00.000Z'});
  });

  it('does not send a reschedule notice during initial start confirmation',async()=>{
    await createEvening('published');
    await updateEveningSlotSettings(db!,'ev-move',{starts_at:'2026-10-02T21:00:00+03:00'},{notAnnouncedYet:true});
    expect(notifyEveningRescheduled).not.toHaveBeenCalled();
    expect(kickVkLiveEveningSync).not.toHaveBeenCalled();
  });

  it('moves every game with the start and refreshes the posts of a published evening', async () => {
    const plan = await createEvening('published');
    const moved = await updateEveningSlotSettings(db!, 'ev-move', {
      planned_slots: plan.event.slot_count,
      slot_duration_minutes: plan.event.slot_duration_minutes,
      price_per_game: plan.event.price_per_game,
      starts_at: '2026-10-02T21:00:00+03:00',
    });

    expect(new Date(moved.event.starts_at).toISOString()).toBe('2026-10-02T18:00:00.000Z');
    expect(moved.slots.map((slot) => new Date(slot.starts_at).toISOString().slice(11, 16))).toEqual(['18:00', '19:00', '20:00', '21:00', '22:00', '23:00']);
    const outbox = await db!.get<any>("SELECT entity_id FROM telegram_sync_outbox WHERE sync_key = 'evening:ev-move'");
    expect(outbox?.entity_id).toBe('ev-move');
    expect(kickVkLiveEveningSync).toHaveBeenCalledTimes(1);
    expect(notifyEveningRescheduled).toHaveBeenCalledTimes(1);
    expect(notifyEveningRescheduled).toHaveBeenCalledWith(db, 'ev-move', '2026-10-02T20:00:00+03:00', '2026-10-02T21:00:00+03:00', undefined, { publishPost: false });
  });

  it('does not announce an unchanged start', async () => {
    const plan = await createEvening('published');
    await updateEveningSlotSettings(db!, 'ev-move', {
      planned_slots: plan.event.slot_count, slot_duration_minutes: plan.event.slot_duration_minutes,
      price_per_game: plan.event.price_per_game, starts_at: plan.event.starts_at,
    });
    expect(notifyEveningRescheduled).not.toHaveBeenCalled();
  });

  it('keeps the start of an evening that is already running', async () => {
    const plan = await createEvening('active');
    await expect(updateEveningSlotSettings(db!, 'ev-move', {
      planned_slots: plan.event.slot_count,
      slot_duration_minutes: plan.event.slot_duration_minutes,
      price_per_game: plan.event.price_per_game,
      starts_at: '2026-10-02T21:00:00+03:00',
    })).rejects.toThrow('только до начала вечера');
  });
});
