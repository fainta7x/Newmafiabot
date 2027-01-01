import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { buildCircleExits } from '../lib/circleExits.ts';
import { playerActionMetrics } from '../lib/gameActionFacts.ts';
import type { StatGame, StatRole } from '../lib/gameStatistics.ts';
import type { LiveGameEvent } from '../shared/liveGameEvents.ts';
import { createApp } from '../app.ts';
import { createDatabaseConnection } from '../db/index.ts';
import { generatePlayerSessionToken } from '../server/auth.ts';

const roles: StatRole[] = ['citizen', 'mafia', 'sheriff', 'citizen', 'don', 'citizen', 'citizen', 'mafia', 'citizen', 'citizen'];
const seats = roles.map((role, index) => ({ seat: index + 1, role, playerId: `p${index + 1}` }));
const date = '2026-10-12T10:00:00Z';

const game = (doubleRevote: boolean, missingFinalResult = false): StatGame => {
  const events: LiveGameEvent[] = [];
  const ev = (round: number, kind: string, extra: Partial<LiveGameEvent> = {}) => events.push({ seq: events.length + 1, at: date, round, phase: 'day_voting', kind, ...extra });
  const cast = (round: number, phase: number, groups: Array<[number, number[]]>, outcome?: string) => {
    for (const [target, voters] of groups) for (const seat of voters) ev(round, 'vote', {seat,target,value:phase});
    if (outcome) ev(round, 'vote_round_result', {value:`${phase}:${outcome}`});
  };
  ev(1, 'game_start', {phase: 'setup'});
  ev(1, 'exit', {seat:7,value:'killed',phase:'night'});
  let round = 2;
  if (doubleRevote) {
    // Seven at the table: 4 red and 3 black. 2-2-2-1 -> 3-3-1 -> 4-3, so the disputed set changes before the second revote.
    ev(2, 'exit', {seat:4,value:'voted_day'});
    ev(2, 'exit', {seat:6,value:'killed',phase:'night'});
    round = 3;
    cast(round,1,[[8,[1,2]],[3,[3,5]],[5,[8,9]],[9,[10]]],'tie_revote');
    cast(round,2,[[8,[1,2,5]],[3,[3,8,9]],[5,[10]]],'tie_revote');
    cast(round,3,[[8,[1,2,5,10]],[3,[3,8,9]]],missingFinalResult?undefined:'single_eliminated');
  } else {
    // Nine alive: 4-4-1 -> 5-4. One revote, one exit.
    cast(round,1,[[8,[1,2,3,4]],[4,[5,6,8,9]],[5,[10]]],'tie_revote');
    cast(round,2,[[8,[1,2,3,4,10]],[4,[5,6,8,9]]],missingFinalResult?undefined:'single_eliminated');
  }
  ev(round,'exit',{seat:8,value:'voted_day'});
  ev(round+1,'exit',{seat:2,value:'voted_day'});
  ev(round+2,'exit',{seat:5,value:'voted_day'});
  ev(round+2,'game_end',{value:'red',phase:'finished'});
  return { id:'club:1',source:'club',date,winner:'red',seats,events };
};

describe('circle exits after a single and a double revote', () => {
  it.each([false,true])('counts one factual elimination and keeps the existing separate ballots (second revote: %s)', (doubleRevote) => {
    const one = game(doubleRevote);
    const stats = buildCircleExits([one]);
    expect(stats.get('p8')).toMatchObject({games:1,votedOut:1,byAlive:{[doubleRevote?7:9]:1},critical:doubleRevote?1:0});
    expect(playerActionMetrics([one],'p1').votes.red).toMatchObject({black:doubleRevote?3:2,red:0});
  });
  it('does not use a previous tie as a substitute for an unrecorded final decision', () => {
    expect(buildCircleExits([game(false,true)]).get('p8')).toMatchObject({games:1,votedOut:0,critical:0});
  });
  it('the real profile and metric endpoints share one critical departure, not three vote phases', async () => {
    const db = createDatabaseConnection(':memory:');
    try {
      const app = await createApp(db);
      for (const {playerId} of seats) await db.run('INSERT INTO players (id,nickname,created_at,updated_at) VALUES (?,?,?,?)',[playerId,`Игрок ${playerId}`,date,date]);
      await db.run(`INSERT INTO game_evenings (id,title,starts_at,timezone,format,status,capacity,default_price,created_at,updated_at) VALUES ('ev','Тестовый вечер',?,'Europe/Moscow','RATING','completed',20,100,?,?)`, [date,date,date]);
      const protocol = JSON.stringify({version:1,kind:'club_evening_protocol',protocol:{status:'completed',winner_team:'red',completed_at:date,events:game(true).events},player_results:seats.map(({seat,role,playerId})=>({participant_id:`pt${seat}`,player_id:playerId,seat_number:seat,role}))});
      await db.run(`INSERT INTO games (evening_id,global_game_number,game_date,winner_team,winner_label,judge_name,protocol_text,slots_json,created_at) VALUES ('ev',1,?,'red','','Судья',?,'[]',?)`, [date,protocol,date]);
      const cookie = `player_token=${generatePlayerSessionToken('p8')}`;
      const profile = await request(app).get('/api/player/profiles/p8/summary').set('Cookie',cookie);
      expect(profile.status).toBe(200);
      expect(profile.body.circle_exits).toMatchObject({games:1,votedOut:1,byAlive:{7:1},critical:1});
      const metric = await request(app).get('/api/rating/metrics?metric=critical_exits').set('Cookie',cookie);
      expect(metric.status).toBe(200);
      expect(metric.body.rows.find((row:any)=>row.player_id==='p8')).toMatchObject({value:1,games:1});
      const table = await request(app).get('/api/rating/metrics/table?category=events').set('Cookie',cookie);
      expect(table.status).toBe(200);
      expect(table.body.rows.find((row:any)=>row.player_id==='p8')?.cells.critical_exits).toMatchObject({value:1,sample:1});
    } finally { db.sqlite.close(); }
  });
});
