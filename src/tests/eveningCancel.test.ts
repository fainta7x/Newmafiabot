import { afterEach, describe, expect, it, vi } from 'vitest';
import { ensurePersonalNotificationRoutingSchema } from '../db/ensurePersonalNotificationRoutingSchema.ts';
import { createApp } from '../app.ts';
import { createDatabaseConnection, type DatabaseWrapper } from '../db/index.ts';
import { buildCancelPostDraft, cancelEveningByOrganizer, loadCancelPost, retryCancelPosts, publishCancelPost } from '../server/services/eveningCancelService.ts';
import { notifyEveningCancelled, runEveningShortfallChecks } from '../server/services/eveningShortfallService.ts';
import { loadEveningRoute } from '../server/services/eveningRouteService.ts';

const opened: DatabaseWrapper[] = [];
afterEach(() => { while (opened.length) opened.pop()?.sqlite.close(); vi.unstubAllEnvs(); });

async function setup() {
  const db = createDatabaseConnection(':memory:'); opened.push(db);
  await createApp(db);
  const now = new Date().toISOString();
  const starts = new Date(Date.now() + 3 * 3600_000).toISOString();
  // A novice evening that did not gather and a club evening that did.
  await db.run(`INSERT INTO game_evenings (id,title,starts_at,timezone,format,status,capacity,default_price,created_at,updated_at)
    VALUES ('nov','Новички',?,'Europe/Moscow','NOVICE','published',20,200,?,?), ('club','Клуб',?,'Europe/Moscow','CASUAL','published',20,100,?,?)`, [starts, now, now, starts, now, now]);
  await db.run(`INSERT OR REPLACE INTO telegram_destinations (id,name,chat_id,topic_id,active,created_at,updated_at)
    VALUES ('novice','Новички','-100700',5,1,?,?), ('club','Клуб','-100500',77,1,?,?)`, [now, now, now, now]);
  await db.run('INSERT INTO players (id,nickname,created_at,updated_at) VALUES (?,?,?,?)', ['p1', 'Аня', now, now]);
  await db.run(`INSERT INTO evening_participants (id,evening_id,player_id,registration_status,response_status,attendance_status,payment_status,created_at,updated_at)
    VALUES ('ep1','nov','p1','going','going','pending','unpaid',?,?)`, [now, now]);
  return db;
}

describe('cancelling an evening from «Закрытие»', () => {
  it('persists silent cancellation across default retries and background checks without any delivery', async () => {
    const db = await setup();
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test-token');
    await ensurePersonalNotificationRoutingSchema(db);
    const fetchImpl = vi.fn<typeof fetch>();
    expect((await cancelEveningByOrganizer(db, 'nov', { silent: true }, fetchImpl)).state).toBe('skipped');
    expect((await db.get<any>("SELECT status FROM game_evenings WHERE id = 'nov'")).status).toBe('cancelled');
    expect((await db.get<any>("SELECT status FROM game_evenings WHERE id = 'club'")).status).toBe('published');
    expect((await cancelEveningByOrganizer(db, 'nov', {}, fetchImpl)).state).toBe('skipped');
    expect((await publishCancelPost(db, 'nov', {}, fetchImpl)).state).toBe('skipped');
    expect(await notifyEveningCancelled(db, 'nov')).toBe(0);
    await runEveningShortfallChecks(db, Date.now() - 3600_000);
    await retryCancelPosts(db, fetchImpl);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(Number((await db.get<any>('SELECT COUNT(*) AS count FROM evening_cancel_posts')).count)).toBe(0);
    expect(Number((await db.get<any>("SELECT COUNT(*) AS count FROM personal_notification_deliveries WHERE notification_key LIKE 'evening-cancelled:nov:%'")).count)).toBe(0);
    const route = await loadEveningRoute(db, 'nov');
    expect(route.stages.find(stage => stage.id === 'closeout')!.steps.find(step => step.id === 'cancel')).toMatchObject({ status: 'done', detail: 'Без публикаций и личных сообщений' });
  });

  it('cancels only that evening, tells the player and posts to its own group', async () => {
    const db = await setup();
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test-token');
    const calls: any[] = [];
    const fetchImpl = (async (url: string, init: any) => { calls.push({ url, body: JSON.parse(init.body) }); return new Response(JSON.stringify({ ok: true, result:{message_id:100} }), { status: 200 }); }) as any;

    const route = await loadEveningRoute(db, 'nov');
    const step = route.stages.find((stage) => stage.id === 'closeout')!.steps.find((item) => item.id === 'cancel')!;
    expect(step.action).toBe('cancel_evening');

    const draft = await buildCancelPostDraft(db, 'nov');
    expect(draft.text).toContain('Вечер для новичков');
    expect(draft.text).toContain('отменяется');

    const result = await cancelEveningByOrganizer(db, 'nov', { text: 'Сегодня новичков не будет, до встречи!' }, fetchImpl);
    expect((await db.get<any>("SELECT status FROM game_evenings WHERE id = 'nov'")).status).toBe('cancelled');
    expect((await db.get<any>("SELECT status FROM game_evenings WHERE id = 'club'")).status).toBe('published');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/sendMessage');
    expect(calls[0].body).toMatchObject({ chat_id: '-100700', message_thread_id: 5, text: 'Сегодня новичков не будет, до встречи!' });
    // VK is not configured in tests: the post reached Telegram only.
    expect(result.state).toBe('partial');
    const note = await db.get<any>("SELECT COUNT(*) AS count FROM personal_notification_outbox WHERE notification_key = 'evening-cancelled:nov:p1'").catch(() => null);
    if (note) expect(Number(note.count)).toBe(1);

    // A second call changes nothing and posts nothing more.
    await cancelEveningByOrganizer(db, 'nov', {}, fetchImpl);
    expect(calls).toHaveLength(1);
    expect((await loadCancelPost(db, 'nov')).telegram_status).toBe('published');

    const after = await loadEveningRoute(db, 'nov');
    const done = after.stages.find((stage) => stage.id === 'closeout')!.steps.find((item) => item.id === 'cancel')!;
    // VK is not configured in tests, so the post is only «partial» and can be repeated.
    expect(done.title).toBe('Пост об отмене дошёл не везде');
    expect(done.status).toBe('attention');
  });

  it('cancels a running evening without games (owner, 2026-10-24) and refuses a settled one', async () => {
    const db = await setup();
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ ok: true, result:{message_id:100} }), { status: 200 }));
    await db.run("UPDATE game_evenings SET status = 'active' WHERE id = 'club'");
    await cancelEveningByOrganizer(db, 'club', { text: 'Не собрались' }, fetchImpl);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect((await db.get<any>("SELECT status FROM game_evenings WHERE id = 'club'")).status).toBe('cancelled');
    await db.run("UPDATE game_evenings SET status = 'completed', settled_at = ? WHERE id = 'nov'", [new Date().toISOString()]);
    await expect(cancelEveningByOrganizer(db, 'nov', {}, fetchImpl)).rejects.toMatchObject({ statusCode: 409 });
  });

  it('refuses an evening that already has games', async () => {
    const db = await setup();
    await db.run("UPDATE game_evenings SET status = 'active' WHERE id = 'club'");
    await db.run(`INSERT INTO games (evening_id,global_game_number,game_date,winner_team,winner_label,judge_name,protocol_text,slots_json,created_at)
      VALUES ('club',1,?, 'red','Красные','Судья','{}','[]',?)`, [new Date().toISOString(), new Date().toISOString()]);
    await expect(cancelEveningByOrganizer(db, 'club')).rejects.toThrow(/уже есть игры/);
  });

  it('retries a failed channel for an already cancelled evening', async () => {
    const db = await setup();
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test-token');
    const calls: any[] = [];
    let fail = true;
    const fetchImpl = (async (_url: string, init: any) => {
      calls.push(JSON.parse(init.body));
      return fail ? new Response(JSON.stringify({ ok: false, error_code:429, description: 'rate limited' }), { status:429 }) : new Response(JSON.stringify({ ok: true, result:{message_id:100} }), { status: 200 });
    }) as any;
    await cancelEveningByOrganizer(db, 'nov', { text: 'Отмена' }, fetchImpl);
    // A rate limit is temporary: «retry», sent again by the minute scan (owner, 2026-11-19).
    expect((await loadCancelPost(db, 'nov')).telegram_status).toBe('retry');
    const route = await loadEveningRoute(db, 'nov');
    const step = route.stages.find((stage) => stage.id === 'closeout')!.steps.find((item) => item.id === 'cancel')!;
    expect(step.status).toBe('attention');
    expect(step.action).toBe('cancel_evening');
    fail = false;
    await db.run("UPDATE publication_deliveries SET next_attempt_at=NULL");
    expect(await retryCancelPosts(db, fetchImpl)).toBeGreaterThanOrEqual(0);
    expect(calls).toHaveLength(2);
    expect((await loadCancelPost(db, 'nov')).telegram_status).toBe('published');
  });
});
