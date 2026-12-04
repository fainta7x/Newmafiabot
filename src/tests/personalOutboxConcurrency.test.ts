import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.ts';
import { createDatabaseConnection, type DatabaseWrapper } from '../db/index.ts';
import { ensurePersonalNotificationRoutingSchema } from '../db/ensurePersonalNotificationRoutingSchema.ts';
import { drainTelegramMessageOutbox, enqueueTelegramMessage, expireStaleEveningNotices } from '../server/services/telegramMessageOutboxService.ts';
import { drainVkMessageOutbox, enqueueVkMessage } from '../server/services/vkMessageOutboxService.ts';
import { PERSONAL_MESSAGE_MAX_RETRIES } from '../server/services/personalMessageRetryPolicy.ts';

const opened: DatabaseWrapper[] = [];
afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllEnvs();
  while (opened.length) opened.pop()?.sqlite.close();
});
const setup = async () => {
  vi.stubEnv('WEEKLY_EVENING_AUTOMATION_ENABLED', 'true');
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 'fixture-telegram');
  vi.stubEnv('VK_GROUP_ACCESS_TOKEN', 'fixture-vk');
  const db = createDatabaseConnection(':memory:'); opened.push(db);
  await createApp(db);
  // Direct outbox enqueue bypasses the router's lazy delivery-ledger initialization.
  await ensurePersonalNotificationRoutingSchema(db);
  return db;
};

describe.each(['telegram', 'vk'] as const)('%s outbox concurrency', channel => {
  const table = channel === 'telegram' ? 'telegram_message_outbox' : 'vk_message_outbox';
  const enqueue = async (db: DatabaseWrapper, key: string, eventType = 'fixture') => {
    const common = { messageKey: key, category: 'personal' as const, eventType, text: 'Fixture message' };
    if (channel === 'telegram') await enqueueTelegramMessage(db, { ...common, chatId: '5' });
    else await enqueueVkMessage(db, { ...common, notificationKey: key, vkUserId: '5' });
  };
  const drain = (db: DatabaseWrapper, fetchImpl: typeof fetch) =>
    channel === 'telegram' ? drainTelegramMessageOutbox(db, { fetchImpl }) : drainVkMessageOutbox(db, { fetchImpl });

  it('does not send a stale selected row before the newly scheduled retry is due', async () => {
    const db = await setup();
    await enqueue(db, 'fixture:concurrent');
    // Use a longer existing backoff so CI scheduling cannot make the retry due.
    await db.run('UPDATE ' + table + " SET retry_count=8 WHERE message_key='fixture:concurrent'");
    const originalAll = db.all.bind(db);
    let release!: () => void;
    let selected!: () => void;
    const captured = new Promise<void>(resolve => { selected = resolve; });
    const resume = new Promise<void>(resolve => { release = resolve; });
    let hold = true;
    vi.spyOn(db, 'all').mockImplementation((async (sql: string, params?: any[]) => {
      const rows = await originalAll(sql, params);
      if (hold && sql.includes('SELECT * FROM ' + table)) {
        hold = false; selected(); await resume;
      }
      return rows;
    }) as typeof db.all);
    const send = vi.fn(async () => new Response(JSON.stringify(channel === 'telegram'
      ? { ok: false, description: 'Rate limited', parameters: { retry_after: 300 } }
      : { error: { error_code: 6, error_msg: 'Rate limited' } }), { status: 429 }));
    const first = drain(db, send as typeof fetch);
    try {
      await captured;
      expect((await drain(db, send as typeof fetch)).failed).toBe(1);
      expect(send).toHaveBeenCalledTimes(1);
    } finally { release(); await first; }
    expect(send).toHaveBeenCalledTimes(1);
    expect(await db.get('SELECT status, retry_count FROM ' + table + " WHERE message_key='fixture:concurrent'"))
      .toMatchObject({ status: 'failed', retry_count: 9 });
  });

  it('expires an old evening notice once without repeated terminal writes', async () => {
    const db = await setup();
    await enqueue(db, 'fixture:expired', 'evening_cancelled');
    await db.run('UPDATE ' + table + " SET created_at='2000-01-01T00:00:00Z' WHERE message_key='fixture:expired'");
    await expireStaleEveningNotices(db, table, PERSONAL_MESSAGE_MAX_RETRIES);
    expect(await db.get('SELECT status, retry_count FROM ' + table + " WHERE message_key='fixture:expired'"))
      .toMatchObject({ status: 'failed', retry_count: PERSONAL_MESSAGE_MAX_RETRIES });
    const run = vi.spyOn(db, 'run');
    await expireStaleEveningNotices(db, table, PERSONAL_MESSAGE_MAX_RETRIES);
    expect(run).not.toHaveBeenCalled();
  });
});
