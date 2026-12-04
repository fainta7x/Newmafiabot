import { randomUUID } from 'node:crypto';
import type { DatabaseWrapper } from '../../db/index.ts';

type Slot = { id: string; slot_number: number; starts_at: string; status: string };
type Registration = { id: string; slot_id: string; participant_id: string; requested_times_json?: string | null; starts_at: string; created_at: string; nickname: string; player_id: string };
type RemappedRegistration = { participantId: string; slotId: string; requestedTimes: string[]; createdAt: string };
type Seat = { id: string; slot_id: string; player_id: string; table_id: string; seat_number: number; locked: number; started: number; created_at: string; requested_starts_at?: string | null };
const fail = (message: string): never => { throw Object.assign(new Error(message), { statusCode: 409 }); };
const dateMs = (s: string) => new Date(s).getTime();
// An explicit calendar-date change keeps the selected Moscow clock times on the
// new date, including the following day's slots after midnight. Same-day moves
// retain the exact original instants.
const moscowDay = (s: string) => new Date(s).toLocaleDateString('sv-SE', { timeZone: 'Europe/Moscow' });
const clock = (s: string) => new Date(s).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day:'numeric', month:'numeric', hour:'2-digit', minute:'2-digit' });
const dayShift = (before: string, after: string) => dateMs(moscowDay(after) + 'T00:00:00+03:00') - dateMs(moscowDay(before) + 'T00:00:00+03:00');

function requestedTimes(row: Registration): string[] {
  let parsed: unknown;
  try { parsed = JSON.parse(row.requested_times_json || 'null'); } catch { /* legacy */ }
  const times = Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string' && Number.isFinite(dateMs(s))) : [];
  return times.length ? times : [row.starts_at];
}

/** Plan before modifying anything. Explicit no-match and seat conflicts abort
 * the transaction instead of inventing an earlier availability or losing a booking. */
export async function planEveningTimeRemap(
  db: DatabaseWrapper, eveningId: string, before: string, after: string,
  currentSlots: Slot[], targetSlots: Slot[], regular: boolean,
) {
  const offset = dayShift(before, after);
  const target = targetSlots.filter(slot => slot.status === 'open').sort((a,b) => dateMs(a.starts_at)-dateMs(b.starts_at));
  const mapTime = (time: string) => target.find(slot => dateMs(slot.starts_at) >= dateMs(time) + offset);
  const shiftedTime = (time: string) => new Date(dateMs(time) + offset).toISOString();
  const oldById = new Map(currentSlots.map(slot => [String(slot.id), slot]));
  const registrations = await db.all<Registration>(
    "SELECT r.*, s.starts_at, ep.player_id, COALESCE(p.nickname,ep.player_id,'Игрок') AS nickname FROM evening_slot_registrations r JOIN evening_game_slots s ON s.id=r.slot_id JOIN evening_participants ep ON ep.id=r.participant_id LEFT JOIN players p ON p.id=ep.player_id WHERE s.evening_id=? ORDER BY s.slot_number", [eveningId]);
  // Old «Иду» without a materialized exact selection meant all the OLD games.
  // Materialize that interpretation before changing the timetable.
  const legacy = await db.all<{id:string;player_id:string;nickname:string;created_at:string}>(
    "SELECT ep.id,ep.player_id,p.nickname,ep.created_at FROM evening_participants ep JOIN players p ON p.id=ep.player_id WHERE ep.evening_id=? AND ep.response_status='going' AND COALESCE(ep.attendance_status,'pending')='pending' AND NOT EXISTS (SELECT 1 FROM evening_slot_registrations r WHERE r.participant_id=ep.id)", [eveningId]);
  for (const p of legacy) for (const slot of currentSlots.filter(s=>s.status==='open')) registrations.push({ id:randomUUID(), slot_id:slot.id, participant_id:p.id, player_id:p.player_id, nickname:p.nickname, starts_at:slot.starts_at, created_at:p.created_at });
  const grouped = new Map<string,Registration[]>();
  for (const row of registrations) {
    if (oldById.get(row.slot_id)?.status !== 'open') fail('Нельзя перенести расписание с уже недоступными выбранными играми');
    const group=grouped.get(row.participant_id)||[]; group.push(row); grouped.set(row.participant_id,group);
  }
  const entries:RemappedRegistration[]=[];
  const warnings:Array<{nickname:string;times:string[]}>=[];
  const registeredSeatSlots=new Map<string,Set<string>>();
  const preferredSeatTimes=new Map<string,string[]>();
  for (const [participantId,rows] of grouped) {
    const times=[...new Set(rows.flatMap(requestedTimes).map(s=>new Date(s).toISOString()))].sort();
    const bySlot=new Map<string,string[]>();
    const missing:string[]=[];
    for (const time of times) {
      const match=mapTime(time);
      if (!match) { missing.push(shiftedTime(time)); continue; }
      const anchors=bySlot.get(match.id)||[]; anchors.push(shiftedTime(time)); bySlot.set(match.id,anchors);
    }
    const nickname=rows[0].nickname;
    if (!bySlot.size) fail('Для '+nickname+' нет игры не раньше выбранного времени ('+times.map(t=>clock(shiftedTime(t))).join(', ')+'). Измените расписание или согласуйте запись с игроком.');
    if (!regular && (missing.length || bySlot.size!==rows.length)) fail('Перенос меняет количество выбранных игр у '+nickname+'. Сначала согласуйте его запись: этот формат использует предварительную оплату.');
    // Preserve unmatched tail times as anchors, not additional bookings. If
    // the schedule is restored later, these preferences become slots again.
    if (missing.length) {
      warnings.push({nickname,times:missing});
      const last=[...bySlot.keys()].at(-1)!;
      bySlot.get(last)!.push(...missing);
    }
    for (const [slotId,anchors] of bySlot) entries.push({participantId,slotId,requestedTimes:anchors,createdAt:rows.map(r=>r.created_at).sort()[0]});
    for (const row of rows) {
      const key=row.player_id+':'+row.slot_id;
      registeredSeatSlots.set(key,new Set(bySlot.keys()));
      preferredSeatTimes.set(key,requestedTimes(row));
    }
  }

  const seatTable=await db.get("SELECT 1 AS present FROM sqlite_master WHERE type='table' AND name='evening_seat_plans'");
  const seats=seatTable ? await db.all<Seat>('SELECT * FROM evening_seat_plans WHERE evening_id=?',[eveningId]) : [];
  const occupied=new Set<string>(), assigned=new Set<string>();
  const remappedSeats:Seat[]=[];
  for (const seat of seats) {
    if (Number(seat.started)) fail('Расписание нельзя переносить: есть места начавшейся игры');
    const old=oldById.get(seat.slot_id);
    const key=seat.player_id+':'+seat.slot_id;
    const preferences=preferredSeatTimes.get(key);
    // A seat has its own time anchor: two registration times can collapse
    // into one row without collapsing the identity of the reserved seat.
    const anchor=seat.requested_starts_at && Number.isFinite(dateMs(seat.requested_starts_at))
      ? seat.requested_starts_at : preferences?.length===1 ? preferences[0] : old?.starts_at;
    if (!anchor || !Number.isFinite(dateMs(anchor))) fail('Не найдено исходное время забронированного места. Сначала согласуйте рассадку.');
    const slotId=mapTime(anchor!)?.id;
    const registered=registeredSeatSlots.get(key);
    if (!slotId || (registered && !registered.has(slotId))) throw Object.assign(new Error('При переносе не остаётся подходящей игры для забронированного места. Сначала согласуйте рассадку.'),{statusCode:409});
    const place=slotId+':'+seat.table_id+':'+seat.seat_number, player=slotId+':'+seat.player_id;
    if (occupied.has(place)||assigned.has(player)) fail('При переносе пересекаются забронированные места. Сначала согласуйте рассадку.');
    occupied.add(place); assigned.add(player); remappedSeats.push({...seat,slot_id:slotId,requested_starts_at:shiftedTime(anchor!)});
  }
  return { entries, warnings, seats:remappedSeats, hasSeatTable:Boolean(seatTable) };
}

export async function applyEveningTimeRemap(db:DatabaseWrapper,eveningId:string,plan:Awaited<ReturnType<typeof planEveningTimeRemap>>,now:string) {
  await db.run('DELETE FROM evening_slot_registrations WHERE slot_id IN (SELECT id FROM evening_game_slots WHERE evening_id=?)',[eveningId]);
  for (const row of plan.entries) await db.run(
    'INSERT INTO evening_slot_registrations (id,slot_id,participant_id,requested_times_json,created_at,updated_at) VALUES (?,?,?,?,?,?)',
    [randomUUID(),row.slotId,row.participantId,JSON.stringify(row.requestedTimes),row.createdAt||now,now]);
  if (plan.hasSeatTable) {
    await db.run('DELETE FROM evening_seat_plans WHERE evening_id=? AND started=0',[eveningId]);
    for (const seat of plan.seats) await db.run(
      'INSERT INTO evening_seat_plans (id,evening_id,slot_id,table_id,seat_number,player_id,locked,started,requested_starts_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      [seat.id,eveningId,seat.slot_id,seat.table_id,seat.seat_number,seat.player_id,seat.locked,seat.started,seat.requested_starts_at,seat.created_at,now]);
  }
}
