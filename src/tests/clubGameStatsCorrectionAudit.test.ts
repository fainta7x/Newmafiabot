import { afterEach, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.ts';
import { createDatabaseConnection, type DatabaseWrapper } from '../db/index.ts';
import { generateOrganizerToken, generatePlayerSessionToken } from '../server/auth.ts';
import { loadStatGames } from '../server/services/gameStatisticsService.ts';
import { listPlayerGameResults } from '../server/services/gameService.ts';
import { loadPlayerEloHistory } from '../server/services/playerEloHistoryService.ts';
import { verifyTokenLedgerConsistency } from '../server/services/tokenLedgerService.ts';
import { createGuestPlaceholder } from '../server/services/guestPlayerService.ts';

const databases: DatabaseWrapper[] = [];
afterEach(() => databases.splice(0).forEach(db => db.sqlite.close()));

async function seed(guestSeat: boolean, now = '2026-12-20T17:00:00.000Z') {
  const db = createDatabaseConnection(':memory:'); databases.push(db);
  const app = await createApp(db);
  await db.run("INSERT INTO game_evenings (id,title,starts_at,format,status,default_price,created_at,updated_at) VALUES ('e','Audit',?,'CASUAL','active',0,?,?)", [now,now,now]);
  for (let i=1;i<=12;i++) {
    await db.run("INSERT INTO players (id,nickname,game_level,club_stage,elo,tokens,created_at,updated_at) VALUES (?,? ,?,'CLUB_PLAYER',1000,0,?,?)", [`p${i}`,`Audit ${i}`,i===12?'novice':'club',now,now]);
    await db.run("INSERT INTO evening_participants (id,evening_id,player_id,response_status,registration_status,attendance_status,arrival_status,payment_status,amount_due,amount_paid,created_at,updated_at) VALUES (?,'e',?,'going','going','attended','on_time','waived',0,0,?,?)", [`ep${i}`,`p${i}`,now,now]);
  }
  const guest = guestSeat ? await createGuestPlaceholder(db,{eveningId:'e',displayName:'Audit guest',responseStatus:'going'}) : null;
  const results = Array.from({length:10},(_,i)=>({
    seat_number:i+1, participant_id: i===9&&guest ? guest.id : `ep${i+1}`,
    player_id:i===9&&guest?null:`p${i+1}`, guest_placeholder_id:i===9&&guest?guest.id:null,
    display_name:`Audit ${i+1}`, role:i<6?'citizen':i===6?'sheriff':i<9?'mafia':'don', exit_type:'alive',
    regular_fouls:0,minor_technical_fouls:0,major_technical_fouls:0,judge_bonus:0,protocol_bonus:0,ci_points:0,
  }));
  const protocol = {game_id:'1', status:'draft', winner_team:null,end_reason:'normal',best_moves:[]};
  const draft = {version:1,kind:'club_evening_protocol',protocol,player_results:results};
  await db.run("INSERT INTO games (id,evening_id,global_game_number,game_date,winner_team,winner_label,judge_name,protocol_text,slots_json,created_at) VALUES (1,'e',1,?,'draft','Черновик','Audit Judge',?,'[]',?)", [now,JSON.stringify(draft),now]);
  const cookie = `organizer_token=${generateOrganizerToken()}`;
  const save = (body: any) => request(app).put('/api/games/1/evening-protocol').set('Cookie',cookie).send(body);
  const replace = (body: Record<string,unknown>) => request(app).put('/api/games/1/seat-identity').set('Cookie',cookie).send({seat_number:10,...body});
  const originalPayload = {protocol:{...protocol,status:'completed',winner_team:'red'},player_results:results};
  const initial = await save(originalPayload);
  expect(initial.status,JSON.stringify(initial.body)).toBe(200);
  const tokens = async (id:string) => Number((await db.get<any>('SELECT tokens FROM players WHERE id=?',[id])).tokens);
  const ledger = async () => Number((await db.get<any>('SELECT COUNT(*) AS n FROM token_ledger')).n);
  const profile = () => request(app).get('/api/player/profiles/p1/summary').set('Cookie', `player_token=${generatePlayerSessionToken('p1')}`);
  const assertCounts = async (excluded: boolean) => {
    expect((await db.get<any>('SELECT stats_excluded FROM games WHERE id=1')).stats_excluded).toBe(excluded?1:0);
    expect((await listPlayerGameResults(db,'p1')).filter(entry=>entry.game.status==='completed')).toHaveLength(excluded?0:1);
    const summary = await profile();
    expect(summary.status).toBe(200);
    expect(summary.body.stats.games).toBe(excluded?0:1);
    expect(await loadStatGames(db)).toHaveLength(excluded?0:1);
    expect(await loadPlayerEloHistory(db)).toHaveLength(excluded?0:1);
    expect(Number((await db.get<any>("SELECT elo FROM players WHERE id='p1'")).elo)===1000).toBe(excluded);
  };
  return {db,save,replace,tokens,ledger,assertCounts,initial,profile,originalPayload};
}

it('corrects guest to registered, restores one game to all sporting stats and does not pay twice', async () => {
  const {db,replace,tokens,ledger,assertCounts} = await seed(true);
  await assertCounts(true);
  expect(await tokens('p1')).toBe(215);
  expect(await tokens('p10')).toBe(0);
  const response = await replace({replacement_player_id:'p10'});
  expect(response.status,JSON.stringify(response.body)).toBe(200);
  await assertCounts(false);
  expect(await tokens('p1')).toBe(215);
  expect(await tokens('p10')).toBe(115);
  const count = await ledger();
  expect((await replace({replacement_player_id:'p10'})).status).toBe(200);
  await assertCounts(false);
  expect(await ledger()).toBe(count);
  expect((await verifyTokenLedgerConsistency(db)).every(row=>row.matches)).toBe(true);
});

it.each(['guest','novice'])('corrects a registered seat to %s, removes the game from every sporting statistic', async (kind) => {
  const {db,replace,tokens,assertCounts} = await seed(false);
  await assertCounts(false);
  const response = await replace(kind==='guest'?{guest:{nickname:'Correct guest'}}:{replacement_player_id:'p12'});
  expect(response.status,JSON.stringify(response.body)).toBe(200);
  await assertCounts(true);
  expect(await tokens('p1')).toBe(215);
  expect(await tokens('p10')).toBe(0);
  expect(await tokens('p12')).toBe(kind==='guest'?0:115);
  expect((await verifyTokenLedgerConsistency(db)).every(row=>row.matches)).toBe(true);
});

it('a confirmed protocol correction re-evaluates eligibility without re-awarding unchanged tokens', async () => {
  const {db,save,tokens,ledger,assertCounts,initial} = await seed(false);
  await assertCounts(false);
  await db.run("UPDATE players SET game_level='novice' WHERE id='p10'");
  const payload = initial.body.club_protocol;
  const response = await save({protocol:{...payload.protocol,winner_team:'black'},player_results:payload.player_results});
  expect(response.status,JSON.stringify(response.body)).toBe(200);
  await assertCounts(true);
  expect(await tokens('p1')).toBe(115);
  const count = await ledger();
  expect((await save({protocol:{...payload.protocol,winner_team:'black'},player_results:payload.player_results})).status).toBe(200);
  expect(await ledger()).toBe(count);
});

it('retransmission after a lost response does not retroactively classify a player whose level later changed', async () => {
  const {db,save,ledger,tokens,assertCounts,originalPayload} = await seed(false);
  await assertCounts(false);
  const count = await ledger();
  await db.run("UPDATE players SET game_level='novice' WHERE id='p10'");
  const response = await save(originalPayload);
  expect(response.status,JSON.stringify(response.body)).toBe(200);
  await assertCounts(false);
  expect(await ledger()).toBe(count);
  expect(await tokens('p1')).toBe(215);
});

it('a reopening removes statistics and tokens; re-completion re-evaluates the corrected lineup', async () => {
  const {db,save,tokens,assertCounts,initial,profile} = await seed(false);
  await assertCounts(false);
  const payload = initial.body.club_protocol;
  const reopen = await save({protocol:{...payload.protocol,status:'draft',winner_team:null},player_results:payload.player_results});
  expect(reopen.status,JSON.stringify(reopen.body)).toBe(200);
  expect((await listPlayerGameResults(db,'p1')).filter(entry=>entry.game.status==='completed')).toHaveLength(0);
  expect((await profile()).body.stats.games).toBe(0);
  expect(await loadStatGames(db)).toHaveLength(0);
  expect(await loadPlayerEloHistory(db)).toHaveLength(0);
  expect(await tokens('p1')).toBe(0);
  await db.run("UPDATE players SET game_level='novice' WHERE id='p10'");
  const complete = await save({protocol:{...payload.protocol,status:'completed'},player_results:payload.player_results});
  expect(complete.status,JSON.stringify(complete.body)).toBe(200);
  await assertCounts(true);
  expect(await tokens('p1')).toBe(215);
  expect((await verifyTokenLedgerConsistency(db)).every(row=>row.matches)).toBe(true);
});

it('before the 20 November cutoff a corrected guest seat still counts for registered players', async () => {
  const {replace,tokens,assertCounts} = await seed(false,'2026-11-13T17:00:00.000Z');
  await assertCounts(false);
  const response = await replace({guest:{nickname:'Historical guest'}});
  expect(response.status,JSON.stringify(response.body)).toBe(200);
  await assertCounts(false);
  expect(await tokens('p1')).toBe(215);
  expect(await tokens('p10')).toBe(0);
});
