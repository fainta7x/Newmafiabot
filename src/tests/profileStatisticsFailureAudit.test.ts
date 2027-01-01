import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.ts';
import { createDatabaseConnection, type DatabaseWrapper } from '../db/index.ts';
import { generatePlayerSessionToken } from '../server/auth.ts';

const opened: DatabaseWrapper[] = [];
afterEach(() => { while (opened.length) opened.pop()?.sqlite.close(); });

const ROLES = ['citizen', 'mafia', 'sheriff', 'citizen', 'don', 'citizen', 'citizen', 'mafia', 'citizen', 'citizen'];
const ev = (seq: number, round: number, kind: string, extra: Record<string, unknown> = {}) => ({ seq, at: '2026-10-05T10:00:00Z', round, phase: 'day_voting', kind, ...extra });
const events = [
  ev(1, 1, 'nomination', { seat: 2, by: 1 }),
  ev(2, 1, 'vote', { seat: 1, target: 2, value: 1 }),
  ev(3, 1, 'vote_round_result', { value: '1:single_eliminated' }),
  ev(4, 1, 'zero_round_voted', { seat: 2 }),
  ev(5, 1, 'sheriff_check', { target: 2, phase: 'night' }),
];

async function setup() {
  const db = createDatabaseConnection(':memory:'); opened.push(db);
  const app = await createApp(db);
  const now = new Date().toISOString();
  for (let i = 1; i <= 10; i += 1) await db.run('INSERT INTO players (id,nickname,created_at,updated_at) VALUES (?,?,?,?)', [`p${i}`, `Игрок ${i}`, now, now]);
  await db.run(`INSERT INTO game_evenings (id,title,starts_at,timezone,format,status,capacity,default_price,created_at,updated_at) VALUES ('ev','Вечер',?,'Europe/Moscow','RATING','active',20,100,?,?)`, [now, now, now]);
  const envelope = (withEvents: boolean, completedAt = now) => JSON.stringify({
    version: 1, kind: 'club_evening_protocol',
    protocol: { status: 'completed', winner_team: 'red', completed_at: completedAt, ...(withEvents ? { events } : {}) },
    player_results: ROLES.map((role, index) => ({ participant_id: `pt${index + 1}`, player_id: `p${index + 1}`, seat_number: index + 1, role })),
  });
  await db.run(`INSERT INTO games (evening_id,global_game_number,game_date,winner_team,winner_label,judge_name,protocol_text,slots_json,created_at) VALUES ('ev',1,?,'red','','Судья',?,'[]',?)`, [now, envelope(true), now]);
  await db.run(`INSERT INTO games (evening_id,global_game_number,game_date,winner_team,winner_label,judge_name,protocol_text,slots_json,created_at) VALUES ('ev',2,?,'red','','Судья',?,'[]',?)`, [now, envelope(false), now]);
  return { db, app };
}

describe('audit: failed chronology source is not equivalent to empty', () => {
  it('does not export an empty profile action sample as HTTP 200 on SQL error', async () => {
    const {db, app} = await setup();
    // Isolate specifically the optional detailed statistics source, not achievement reads sharing that source.
    await db.run("UPDATE achievement_definitions SET active=0 WHERE metric='story'");
    const originalAll = db.all.bind(db);
    let failing=true;
    const spy = vi.spyOn(db,'all').mockImplementation((sql:any, params?:any) => {
      if (failing && String(sql).includes('SELECT g.id, g.evening_id, g.created_at, g.game_date, g.protocol_text')) return Promise.reject(new Error('synthetic chronology read failure'));
      return originalAll(sql,params);
    });
    try {
      const summary = await request(app).get('/api/player/profiles/p1/summary').set('Cookie', `player_token=${generatePlayerSessionToken('p1')}`);
      expect(summary.status).toBe(500);
      expect(summary.body.error).toContain('synthetic chronology read failure');
      expect(summary.body.game_stats).toBeUndefined();
      failing=false;
      const retry=await request(app).get('/api/player/profiles/p1/summary').set('Cookie',`player_token=${generatePlayerSessionToken('p1')}`);
      expect(retry.status).toBe(200);
      expect(retry.body.stats.games).toBe(2);
      expect(retry.body.game_stats.games).toBe(1);
    } finally {spy.mockRestore();}
  });
  it('does not cache an empty ranking sample when the underlying chronology read fails', async () => {
    const {db, app} = await setup();
    const row = await db.get<any>('SELECT id,protocol_text FROM games WHERE global_game_number=1');
    const payload = JSON.parse(row!.protocol_text);
    payload.protocol.events = [...events, ev(6,2,'vote',{seat:1,target:5,value:1}), ev(7,2,'vote_round_result',{value:'1:single_eliminated'}), ev(8,2,'exit',{seat:5,value:'voted_day'})];
    await db.run('UPDATE games SET protocol_text=? WHERE id=?',[JSON.stringify(payload),row!.id]);
    const originalAll = db.all.bind(db);
    let failing = true;
    const spy = vi.spyOn(db,'all').mockImplementation((sql:any, params?:any) => {
      if (failing && String(sql).includes('SELECT g.id, g.evening_id, g.created_at, g.game_date, g.protocol_text')) return Promise.reject(new Error('synthetic chronology read failure'));
      return originalAll(sql,params);
    });
    const fetchRanking = () => request(app).get('/api/rating/metrics/table?category=accuracy').set('Cookie', `player_token=${generatePlayerSessionToken('p1')}`);
    try {
      const first = await fetchRanking();
      failing = false;
      const retry = await fetchRanking();
      expect(first.status).toBe(500);
      expect(first.body.error).toContain('synthetic chronology read failure');
      expect(retry.status).toBe(200);
      expect(retry.body.rows.find((row:any) => row.player_id==='p1')?.cells.votes_accuracy).toMatchObject({value:100});
    } finally {spy.mockRestore();}
  });
});
