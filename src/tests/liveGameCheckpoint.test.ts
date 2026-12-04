// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.ts';
import { createDatabaseConnection, type DatabaseWrapper } from '../db/index.ts';
import { clearLiveGameCheckpoint, ensureLiveGameCheckpointSchema, loadLiveGameCheckpoint, normalizeCheckpoint, saveLiveGameCheckpoint } from '../server/services/liveGameCheckpointService.ts';
import { liveGameCheckpointApi, readDeviceSession, readLiveGameCheckpoint, writeLiveGameCheckpoint } from '../lib/liveGameCheckpoint.ts';
import { clubLiveEvidenceKey, clubLiveSessionKey } from '../lib/liveClubSession.ts';
import { beginTournamentDeathProtocolScope, readStoredDeathProtocols, storeDeathProtocol, tournamentDeathProtocolKey } from '../lib/liveDeathProtocol.ts';

// «Продолжить игру» for ANY game through the one «Игра» layer (owner, 2026-11-03).
const opened: DatabaseWrapper[] = [];
afterEach(() => { while (opened.length) opened.pop()?.sqlite.close(); localStorage.clear(); });
const now = '2026-11-03T10:00:00Z';
const session = (extra: Record<string, unknown> = {}) => JSON.stringify({ phase: 'day_speeches', roundNumber: 2, activePlayers: [{ slot_num: 1 }], ...extra });

const seed = async (clubStatus = 'draft', tournamentStatus = 'active') => {
  const db = createDatabaseConnection(':memory:'); opened.push(db);
  await createApp(db);
  await db.run(`INSERT INTO games (id,evening_id,global_game_number,game_date,winner_team,winner_label,protocol_text,slots_json,created_at)
    VALUES (7,NULL,1,'2026-11-03','red','',?,'[]',?)`, [JSON.stringify({ kind: 'club_evening_protocol', protocol: { status: clubStatus } }), now]);
  await db.run(`INSERT INTO tournaments (id,title,date,status,created_at,updated_at) VALUES ('t1','Турнир','2026-11-03','active',?,?)`, [now, now]);
  await db.run(`INSERT INTO tournament_games (id,tournament_id,game_number,status) VALUES ('tg1','t1',1,?)`, [tournamentStatus]);
  if (tournamentStatus === 'completed') await db.run(`INSERT INTO tournament_game_protocols (id,game_id,status,winner_team,best_move_seats_json,created_at,updated_at) VALUES ('pr1','tg1','completed','red','[]',?,?)`, [now, now]);
  return db;
};

describe('server copy of a live game — any game', () => {
  it.each(['club:7', 'tournament:tg1'])('%s: keeps the latest copy and gives it back', async (key) => {
    const db = await seed();
    expect(await saveLiveGameCheckpoint(db, key, { session: session(), evidence: '{"votes":[]}' })).toMatchObject({ status: 'saved' });
    const revision = (await loadLiveGameCheckpoint(db, key))!.revision;
    expect(await saveLiveGameCheckpoint(db, key, { session: session({ roundNumber: 3 }) }, revision)).toMatchObject({ status: 'saved' });
    expect(JSON.parse((await loadLiveGameCheckpoint(db, key))!.session).roundNumber).toBe(3);
    await clearLiveGameCheckpoint(db, key);
    expect(await loadLiveGameCheckpoint(db, key)).toBeNull();
  });

  it('a finished game of either kind has no copy; an unknown game is missing', async () => {
    const db = await seed('completed', 'completed');
    expect(await saveLiveGameCheckpoint(db, 'club:7', { session: session() })).toEqual({ status: 'finished' });
    expect(await saveLiveGameCheckpoint(db, 'tournament:tg1', { session: session() })).toEqual({ status: 'finished' });
    expect(await saveLiveGameCheckpoint(db, 'club:99', { session: session() })).toEqual({ status: 'missing' });
    expect(await saveLiveGameCheckpoint(db, 'nonsense', { session: session() })).toEqual({ status: 'missing' });
  });

  it('moves the copies of the first, club-only table to the game key', async () => {
    const db = createDatabaseConnection(':memory:'); opened.push(db);
    await db.exec('CREATE TABLE live_game_checkpoints (game_id INTEGER PRIMARY KEY, payload TEXT NOT NULL, saved_at TEXT NOT NULL)');
    await db.run("INSERT INTO live_game_checkpoints VALUES (7, '{\"session\":\"x\"}', ?)", [now]);
    await ensureLiveGameCheckpointSchema(db);
    expect(await db.get('SELECT game_key, payload FROM live_game_checkpoints')).toEqual({ game_key: 'club:7', payload: '{"session":"x"}' });
  });

  it('refuses a session that is not a started game', () => {
    expect(normalizeCheckpoint({ session: JSON.stringify({ phase: 'setup', activePlayers: [] }) })).toBeNull();
    expect(normalizeCheckpoint({ session: 'not json' })).toBeNull();
  });
});

describe('device side — any game', () => {
  it('a game of an evening: its own keys, the last Undo steps only', () => {
    localStorage.setItem(clubLiveSessionKey(7), session({ historyStack: Array.from({ length: 12 }, (_, i) => ({ i })) }));
    expect(JSON.parse(readLiveGameCheckpoint('club:7')!.session).historyStack.map((item: any) => item.i)).toEqual([7, 8, 9, 10, 11]);
    writeLiveGameCheckpoint('club:8', { session: session(), evidence: '{"votes":[]}' });
    expect(localStorage.getItem(clubLiveEvidenceKey(8))).toBe('{"votes":[]}');
  });

  it('a tournament game: the shared engine key counts only when it holds this game', () => {
    localStorage.setItem('mafia_live_session', session({ sessionKey: 'tournament:other' }));
    expect(readDeviceSession('tournament:tg1')).toBeNull();
    writeLiveGameCheckpoint('tournament:tg1', { session: session({ sessionKey: 'tournament:tg1' }), evidence: '{"votes":[1]}' });
    expect(readDeviceSession('tournament:tg1')?.roundNumber).toBe(2);
    expect(localStorage.getItem('mafia_live_session:tournament:tg1:protocol')).toBe('{"votes":[1]}');
  });
});

describe('tournament killed-player will isolation', () => {
  it('does not carry one tournament game death protocol into the next game', () => {
    localStorage.setItem('mafia_live_session', session({ sessionKey: 'tournament:g1' }));
    storeDeathProtocol(2, { red: [1], black: [8], sheriff: [] });
    const first = beginTournamentDeathProtocolScope('g1');
    first.sync();
    first.stop();
    expect(JSON.parse(localStorage.getItem(tournamentDeathProtocolKey('g1')) || '{}')[2].black).toEqual([8]);
    expect(readStoredDeathProtocols()).toEqual({});

    localStorage.setItem('mafia_live_session', session({ sessionKey: 'tournament:g2' }));
    const second = beginTournamentDeathProtocolScope('g2');
    expect(readStoredDeathProtocols()).toEqual({});
    storeDeathProtocol(3, { red: [5], black: [9], sheriff: [] });
    second.sync();
    second.stop();

    localStorage.setItem('mafia_live_session', session({ sessionKey: 'tournament:g1' }));
    const recovered = beginTournamentDeathProtocolScope('g1');
    expect(readStoredDeathProtocols()[2].black).toEqual([8]);
    expect(readStoredDeathProtocols()[3]).toBeUndefined();
    recovered.stop();
    const restoredSecond = beginTournamentDeathProtocolScope('g2');
    expect(readStoredDeathProtocols()[3].black).toEqual([9]);
    expect(readStoredDeathProtocols()[2]).toBeUndefined();
    restoredSecond.stop();
  });

  it('never imports a legacy will from an unrelated game', () => {
    localStorage.setItem('mafia_live_session', session({ sessionKey: 'tournament:old' }));
    storeDeathProtocol(1, { red: [2], black: [], sheriff: [] });
    const next = beginTournamentDeathProtocolScope('new');
    expect(readStoredDeathProtocols()).toEqual({});
    next.stop();
  });
});

describe('checkpoint HTTP acknowledgements', () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each(['', 'not json', '{}', '{"ok":true}', '{"ok":true,"revision":""}', '{"ok":false,"revision":"r1"}'])('rejects invalid HTTP 200 acknowledgement %s', async body => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status: 200 })));
    await expect(liveGameCheckpointApi.save('club:7', { session: session() })).rejects.toThrow('Сервер не подтвердил сохранение игры');
  });

  it('accepts a confirmed revision and retains the explicit conflict error', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, revision: 'r1' })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 'checkpoint_conflict' }), { status: 409 }));
    vi.stubGlobal('fetch', fetcher);
    await expect(liveGameCheckpointApi.save('club:7', { session: session() })).resolves.toEqual({ ok: true, revision: 'r1' });
    await expect(liveGameCheckpointApi.save('club:7', { session: session() }, 'r1')).rejects.toMatchObject({ status: 409, body: { code: 'checkpoint_conflict' } });
  });

  it('refuses broken or unrelated server copies before they can replace local state', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response('{}'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ session: 'broken', saved_at: now, revision: 'r2' })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ session: session({ sessionKey: 'tournament:other' }), saved_at: now, revision: 'r3' })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ session: session({ sessionKey: 'tournament:tg1' }), saved_at: now, revision: 'r4' })));
    vi.stubGlobal('fetch', fetcher);
    for (let i = 0; i < 3; i += 1) {
      await expect(liveGameCheckpointApi.load('tournament:tg1')).rejects.toThrow('Сервер вернул некорректную копию игры');
    }
    await expect(liveGameCheckpointApi.load('tournament:tg1')).resolves.toMatchObject({ revision: 'r4' });
  });
});
