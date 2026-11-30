import { afterEach, expect, it, vi } from 'vitest';
import { createDatabaseConnection, type DatabaseWrapper } from '../db/index.ts';
import { ensurePersonalNotificationRoutingSchema } from '../db/ensurePersonalNotificationRoutingSchema.ts';
import { ensureTelegramDirectMessageSchema } from '../db/ensureTelegramDirectMessageSchema.ts';
import { ensureVkPersonalMessageSchema } from '../db/ensureVkPersonalMessageSchema.ts';
import { ensureVkIntegrationSchema } from '../db/ensureVkIntegrationSchema.ts';
import { loadSettledEloNoteKeys } from '../server/services/personalTelegramNotificationService.ts';
import { queuePersonalNotification, savePersonalNotificationPreference } from '../server/services/personalNotificationRouterService.ts';
const opened: DatabaseWrapper[] = [];
afterEach(() => { for (const db of opened.splice(0)) db.sqlite.close(); vi.restoreAllMocks(); });
it('skips unchanged unreachable Elo notes in one query and notices new Telegram/VK links immediately', async () => {
  const db = createDatabaseConnection(':memory:'); opened.push(db);
  await ensurePersonalNotificationRoutingSchema(db); await ensureVkIntegrationSchema(db);
  await ensureTelegramDirectMessageSchema(db); await ensureVkPersonalMessageSchema(db);
  const stamp = new Date().toISOString();
  for (let i = 0; i < 20; i++) {
    await db.run('INSERT INTO players(id,nickname,created_at,updated_at) VALUES(?,?,?,?)',[String(i), `Player ${i}`,stamp,stamp]);
    await queuePersonalNotification(db,{notificationKey:`elo:tournament:g:${i}`,playerId:String(i),eventType:'elo_change',text:'Elo changed'});
  }
  const reads=vi.spyOn(db,'all'); const gets=vi.spyOn(db,'get');
  expect((await loadSettledEloNoteKeys(db)).size).toBe(20);
  expect(reads).toHaveBeenCalledTimes(1); expect(gets).not.toHaveBeenCalled();
  reads.mockRestore(); gets.mockRestore();
  await db.run("UPDATE players SET telegram_user_id='777' WHERE id='0'");
  await db.run("INSERT INTO player_external_identities(platform,external_user_id,player_id,linked_at,updated_at) VALUES('vk','888','1',?,?)",[stamp,stamp]);
  const next=await loadSettledEloNoteKeys(db);
  expect(next.size).toBe(18); expect(next.has('elo:tournament:g:0')).toBe(false); expect(next.has('elo:tournament:g:1')).toBe(false);
  await savePersonalNotificationPreference(db,'0',{personalEnabled:false});
  expect((await loadSettledEloNoteKeys(db)).has('elo:tournament:g:0')).toBe(true);
  await savePersonalNotificationPreference(db,'0',{personalEnabled:true});
  expect((await loadSettledEloNoteKeys(db)).has('elo:tournament:g:0')).toBe(false);
  // A routed note whose outbox row went missing still needs the existing repair path.
  await db.run("UPDATE personal_notification_deliveries SET status='queued', selected_channel='telegram', channel_target='777' WHERE player_id='0'");
  expect((await loadSettledEloNoteKeys(db)).has('elo:tournament:g:0')).toBe(false);
});
