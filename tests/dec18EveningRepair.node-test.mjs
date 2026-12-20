import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync, backup } from 'node:sqlite';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyDec18EveningRepair, DEC18_REPAIR, skipDec25ClubRecreation } from '../src/db/applyDec18EveningRepair.ts';

const evening = '0ae1bbde-9145-4817-9e68-6d261dac8eea';
const original = '855bbd7d-380f-4f10-b99c-bae487af05dd';

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dec18-migration-'));
  const dbPath = join(dir, 'fixture.sqlite');
  const sql = new DatabaseSync(dbPath);
  t.after(() => { sql.close(); rmSync(dir, { recursive: true, force: true }); });
  const w = {
    dbPath, sqlite: { backup: target => backup(sql,target) },
    get: async (q, p=[]) => sql.prepare(q).get(...p),
    all: async (q, p=[]) => sql.prepare(q).all(...p),
    run: async (q, p=[]) => sql.prepare(q).run(...p),
    transaction: async f => {
      sql.exec('BEGIN IMMEDIATE');
      try { const result = await f(w); sql.exec('COMMIT'); return result; } catch (e) { sql.exec('ROLLBACK'); throw e; }
    },
  };
  sql.exec(`
    CREATE TABLE game_evenings (id TEXT PRIMARY KEY,title TEXT,status TEXT,format TEXT,starts_at TEXT,ends_at TEXT,settled_at TEXT,updated_at TEXT);
    CREATE TABLE games (global_game_number INTEGER PRIMARY KEY, evening_id TEXT, archived_at TEXT, game_date TEXT, protocol_text TEXT);
    CREATE TABLE evening_game_slots (id TEXT PRIMARY KEY,evening_id TEXT,starts_at TEXT,ends_at TEXT,updated_at TEXT);
    CREATE TABLE evening_tables (id TEXT PRIMARY KEY,evening_id TEXT,starts_at TEXT,updated_at TEXT);
    CREATE TABLE evening_participants (id TEXT PRIMARY KEY,evening_id TEXT, attendance TEXT, paid INTEGER);
    CREATE TABLE tournaments (id TEXT PRIMARY KEY,title TEXT,date TEXT,venue TEXT,status TEXT,game_count INT,updated_at TEXT);
    CREATE TABLE tournament_games (id TEXT PRIMARY KEY,tournament_id TEXT,game_number INT,status TEXT,started_at TEXT,completed_at TEXT,winner_team TEXT,draft_protocol_json TEXT,protocol_import_id TEXT,UNIQUE(tournament_id,game_number));
    CREATE TABLE tournament_game_seats (id TEXT PRIMARY KEY,game_id TEXT,role TEXT);
    CREATE TABLE tournament_game_protocols (game_id TEXT, status TEXT);
    CREATE TABLE migration_history (id TEXT PRIMARY KEY,migration_name TEXT UNIQUE,status TEXT,details_json TEXT,executed_at TEXT);
    CREATE TABLE custom_events (id TEXT PRIMARY KEY,starts_at TEXT,status TEXT);
    INSERT INTO custom_events VALUES ('9a460692-7852-4c88-8505-1ca18ff85eda','2026-12-25T18:00:00Z','published');
    INSERT INTO game_evenings VALUES ('${evening}','Игровой вечер — 25 декабря','active','CASUAL','2026-12-25T18:00:00Z','2026-12-25T23:00:00Z',NULL,'before');
    INSERT INTO game_evenings VALUES ('${original}','Игровой вечер — 18 декабря','cancelled','CASUAL','2026-12-18T17:00:00Z',NULL,NULL,'before');
    INSERT INTO games VALUES (57,'${evening}',NULL,'2026-12-18T20:00:00Z','red'),(58,'${evening}',NULL,'2026-12-18T21:00:00Z','red'),(59,'${evening}',NULL,'2026-12-19T00:00:00Z','black');
    INSERT INTO evening_game_slots VALUES ('slot','${evening}','2026-12-25T18:00:00Z','2026-12-25T19:00:00Z','before');
    INSERT INTO evening_tables VALUES ('table','${evening}','2026-12-25T18:00:00Z','before');
    INSERT INTO evening_participants VALUES ('person','${evening}','attended',300);
    INSERT INTO tournaments VALUES ('f','fanki','2026-12-18T17:09:10Z','Суп с Котом','active',10,'before'),('other','fanki','2026-12-11T17:09:00Z','Суп с Котом','active',10,'before');
    INSERT INTO tournament_games VALUES ('other1','other',1,'completed',NULL,NULL,NULL,NULL,NULL);
  `);
  for (let n=1;n<=10;n++) await w.run("INSERT INTO tournament_games VALUES (?,'f',?,'planned',NULL,NULL,NULL,NULL,NULL)", ['f'+n,n]);
  await w.run("INSERT INTO tournament_game_seats VALUES ('first-seat','f1','don'),('keep-seat','f2','sheriff')");
  return { w, dir };
}

test('moves original evening and its three existing games without rewriting game results, attendance, payments or corporate', async t => {
  const {w, dir} = await fixture(t);
  assert.equal(await skipDec25ClubRecreation(w, '2026-12-25'),false);
  const games = await w.all('SELECT * FROM games ORDER BY global_game_number');
  const who = await w.all('SELECT * FROM evening_participants');
  assert.equal(await applyDec18EveningRepair(w), 'applied');
  assert.equal(await skipDec25ClubRecreation(w, '2026-12-25'),true);
  assert.equal(await skipDec25ClubRecreation(w, '2027-01-01'),false);
  assert.equal((await w.get('SELECT starts_at FROM game_evenings WHERE id=?',[evening])).starts_at, '2026-12-18T17:00:00.000Z');
  assert.equal((await w.get("SELECT starts_at FROM evening_game_slots WHERE id='slot'")).starts_at, '2026-12-18T17:00:00.000Z');
  assert.equal((await w.get('SELECT status FROM game_evenings WHERE id=?',[original])).status, 'cancelled');
  assert.deepEqual(await w.all('SELECT * FROM games ORDER BY global_game_number'),games);
  assert.deepEqual(await w.all('SELECT * FROM evening_participants'),who);
  assert.equal((await w.get("SELECT starts_at FROM custom_events WHERE id='9a460692-7852-4c88-8505-1ca18ff85eda'")).starts_at, '2026-12-25T18:00:00Z');
  assert.equal(await w.get("SELECT * FROM tournament_games WHERE id='f1'"),undefined);
  assert.equal((await w.get("SELECT game_number FROM tournament_games WHERE id='f2'")).game_number,1);
  assert.equal((await w.get("SELECT game_count FROM tournaments WHERE id='f'")).game_count,9);
  assert.equal((await w.get("SELECT status FROM tournament_games WHERE id='other1'")).status,'completed');
  assert.equal((await w.get("SELECT role FROM tournament_game_seats WHERE id='keep-seat'")).role,'sheriff');
  const marker = await w.get('SELECT details_json FROM migration_history WHERE migration_name=?',[DEC18_REPAIR]);
  const details = JSON.parse(marker.details_json);
  assert.equal(details.removedGame.id,'f1');
  const previous = new DatabaseSync(details.backup,{readOnly:true});
  try { assert.equal(previous.prepare("SELECT game_number FROM tournament_games WHERE id='f1'").get().game_number,1); }
  finally { previous.close(); }
  assert.equal(await applyDec18EveningRepair(w),'already-applied');
  assert.equal(readdirSync(join(dir,'backups')).length,1);
});

test('refuses any change if a protocol reappeared for fanki or the club game list changed', async t => {
  const {w} = await fixture(t);
  await w.run("INSERT INTO tournament_game_protocols VALUES ('f1','completed')");
  await assert.rejects(applyDec18EveningRepair(w), /has a protocol/);
  assert.equal((await w.get('SELECT title FROM game_evenings WHERE id=?',[evening])).title, 'Игровой вечер — 25 декабря');
  await w.run("DELETE FROM tournament_game_protocols");
  await w.run("UPDATE games SET archived_at='later' WHERE global_game_number=59");
  await assert.rejects(applyDec18EveningRepair(w), /preconditions changed/);
  assert.equal((await w.get("SELECT game_count FROM tournaments WHERE id='f'")).game_count,10);
});
