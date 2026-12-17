import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabaseConnection, type DatabaseWrapper } from '../db/index.ts';
import { ensureEveningSlotsSchema } from '../db/ensureEveningSlotsSchema.ts';
import { ensureGuestPlayerPlaceholderSchema } from '../db/ensureGuestPlayerPlaceholderSchema.ts';
import { ensureTelegramPublishingSchema } from '../db/ensureTelegramPublishingSchema.ts';
import { adoptClubPost, parseClubPostLink } from '../server/services/clubTelegramPostAdoption.ts';
import { ensureSlotsForEvening, loadEveningSlotPlan } from '../server/services/eveningSlotPlanningService.ts';
import { runDueWeeklyAnnouncements } from '../server/services/weeklyEveningAutomationService.ts';

const now = new Date('2026-10-19T17:00:00.000Z'); // Monday afternoon after the weekly deadline in Moscow
const startsAt = '2026-10-23T18:00:00.000Z';
const link = 'https://t.me/c/12345/88/99';
let db: DatabaseWrapper;

async function insertEvening(id: string, format = 'CASUAL', status = 'published') {
  await db.run(
    `INSERT INTO game_evenings (id, title, starts_at, timezone, venue, format, status, capacity, default_price, created_at, updated_at)
       VALUES (?, 'Тест', ?, 'Europe/Moscow', 'Тула', ?, ?, 20, 400, ?, ?)`,
    [id, startsAt, format, status, now.toISOString(), now.toISOString()],
  );
}
const reserve = (eveningId: string, messageLink = link) =>
  adoptClubPost(db, eveningId, { phase: 'reserve', link: messageLink, actor: 'operator' }, now);
const finish = (eveningId: string, messageLink = link) =>
  adoptClubPost(db, eveningId, { phase: 'finish', link: messageLink }, now);

beforeEach(async () => {
  db = createDatabaseConnection(':memory:');
  await ensureTelegramPublishingSchema(db);
  await ensureEveningSlotsSchema(db);
  await db.run("UPDATE telegram_destinations SET chat_id='-10012345', topic_id=88, active=1 WHERE id='club'");
  await insertEvening('target');
});
afterEach(() => db.sqlite.close());

describe('adopt existing Telegram club post', () => {
  it('only accepts topic-qualified private Telegram links with distinct IDs', () => {
    expect(parseClubPostLink(link)).toEqual({ chat_id: '-10012345', topic_id: 88, message_id: 99 });
    for (const invalid of ['https://t.me/c/12345/88', 'https://t.me/c/12345/88/88', 'https://t.me/c/12345/88/2147483648',
      'https://t.me.invalid/c/12345/88/99', 'https://t.me/c/12345/88/99?single']) {
      expect(parseClubPostLink(invalid)).toBeNull();
    }
  });

  it('requires the current configured chat and topic and an open upcoming club event', async () => {
    for (const wrong of ['https://t.me/c/12346/88/99', 'https://t.me/c/12345/89/99']) {
      expect(await reserve('target', wrong)).toMatchObject({ ok: false, status: 400 });
    }
    await insertEvening('novice', 'NOVICE');
    await insertEvening('closed', 'CASUAL', 'cancelled');
    expect(await reserve('missing')).toMatchObject({ ok: false, status: 404 });
    expect(await reserve('novice')).toMatchObject({ ok: false, status: 409 });
    expect(await reserve('closed')).toMatchObject({ ok: false, status: 409 });
    expect(await db.all('SELECT * FROM club_telegram_post_adoptions')).toEqual([]);
  });

  it('holds a unique target and does not bind before a confirmed edit; finishing is idempotent', async () => {
    await insertEvening('other');
    expect(await finish('target')).toMatchObject({ ok: false, status: 409 });
    expect(await reserve('target')).toMatchObject({ ok: true, completed: false });
    expect(await reserve('target')).toMatchObject({ ok: true, completed: false });
    expect(await db.all('SELECT * FROM evening_telegram_publications')).toEqual([]);
    expect(await reserve('other')).toMatchObject({ ok: false, status: 409 });
    expect(await reserve('target', 'https://t.me/c/12345/88/100')).toMatchObject({ ok: false, status: 409 });
    expect(await finish('target')).toMatchObject({ ok: true, completed: true });
    expect(await reserve('target')).toMatchObject({ ok: true, completed: true });
    expect(await finish('target')).toMatchObject({ ok: true, completed: true });
    expect(await db.all('SELECT evening_id, destination_id, message_id FROM evening_telegram_publications')).toEqual([
      { evening_id: 'target', destination_id: 'club', message_id: 99 },
    ]);
    expect(await db.get('SELECT starts_at FROM game_evenings WHERE id = ?', ['target'])).toEqual({ starts_at: startsAt });
  });

  it('never overwrites another registered publication', async () => {
    await insertEvening('other');
    await db.run(
      `INSERT INTO evening_telegram_publications (evening_id, destination_id, chat_id, topic_id, message_id, sent_at, updated_at)
       VALUES ('other', 'club', '-10012345', 88, 99, ?, ?)`,
      [now.toISOString(), now.toISOString()],
    );
    expect(await reserve('target')).toMatchObject({ ok: false, status: 409 });
    expect(await reserve('other', 'https://t.me/c/12345/88/100')).toMatchObject({ ok: false, status: 409 });
    expect(await db.all('SELECT evening_id, message_id FROM evening_telegram_publications')).toEqual([
      { evening_id: 'other', message_id: 99 },
    ]);
  });

  it('does not silently create or reprice an unprepared schedule during repair', async () => {
    await expect(loadEveningSlotPlan(db, 'target', null, { readExisting: true })).rejects.toMatchObject({ statusCode: 409 });
    expect(await db.all('SELECT id FROM evening_game_slots WHERE evening_id = ?', ['target'])).toEqual([]);
    expect(await db.all('SELECT id FROM evening_slot_registrations')).toEqual([]);
    expect(await db.get('SELECT starts_at, default_price FROM game_evenings WHERE id = ?', ['target'])).toEqual({
      starts_at: startsAt, default_price: 400,
    });
  });

  it('reads the prepared schedule without materializing legacy guest companions', async () => {
    await ensureGuestPlayerPlaceholderSchema(db);
    await ensureSlotsForEvening(db, 'target');
    await db.run(
      `INSERT INTO guest_player_placeholders (id, evening_id, display_name, plus_count, created_at, updated_at)
       VALUES ('legacy-guest', 'target', 'Гость', 2, ?, ?)`,
      [now.toISOString(), now.toISOString()],
    );
    await expect(loadEveningSlotPlan(db, 'target', null, { readExisting: true }))
      .resolves.toMatchObject({ event: { id: 'target', starts_at: startsAt } });
    expect(await db.all('SELECT id FROM guest_player_placeholders WHERE evening_id = ?', ['target'])).toEqual([
      { id: 'legacy-guest' },
    ]);
  });

  it('prevents new weekly Telegram, private and VK deliveries before and after the edit', async () => {
    const delivery = {
      enqueueTelegramChannel: vi.fn(),
      enqueueTelegramDm: vi.fn(),
      drainTelegram: vi.fn(),
      syncVk: vi.fn(),
    };
    expect(await reserve('target')).toMatchObject({ ok: true, completed: false });
    expect(await runDueWeeklyAnnouncements(db, { now, delivery })).toEqual([{ evening_id: 'target', status: 'skipped' }]);
    expect(await finish('target')).toMatchObject({ ok: true, completed: true });
    expect(await runDueWeeklyAnnouncements(db, { now, delivery })).toEqual([{ evening_id: 'target', status: 'skipped' }]);
    for (const receiver of Object.values(delivery)) expect(receiver).not.toHaveBeenCalled();
    expect(await db.all('SELECT * FROM club_weekly_automation_runs')).toEqual([]);
  });
});
