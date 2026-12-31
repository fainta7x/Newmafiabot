import { randomUUID } from 'node:crypto';
import type { DatabaseWrapper } from '../../db/index.ts';
import { ensureLfgSchema } from '../../db/ensureLfgSchema.ts';
import { oncePerDatabase } from '../../db/oncePerDatabase.ts';
import { ensurePersonalNotificationRoutingSchema } from '../../db/ensurePersonalNotificationRoutingSchema.ts';
import { ensurePlayerProfileMergeSchema } from '../../db/ensurePlayerProfileMergeSchema.ts';
import { loadInvitePreferencesMap } from './playerInvitePreferencesService.ts';
import { cleanPokerChatText } from './pokerChatService.ts';
import { LFG_TAGS, LFG_FORMATS, lfgCompatible, type LfgTag, type LfgFormat, type LfgStatus, type LfgCandidate, type LfgCompany, type LfgInvitation, type LfgSnapshot, type LfgInviteState } from '../../shared/lfg.ts';

export class LfgError extends Error { constructor(public status: number, message: string) { super(message); } }
const dayOf = (now: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(now);
const inactive = (): LfgStatus => ({ active: false, tags: [], format: 'any', note: '' });
const tag = (v: unknown): v is LfgTag => typeof v === 'string' && (LFG_TAGS as readonly string[]).includes(v);
const format = (v: unknown): v is LfgFormat => typeof v === 'string' && (LFG_FORMATS as readonly string[]).includes(v);
const eligible = (alias: string) => `COALESCE(${alias}.source,'')<>'legacy_guest_migrated' AND ${alias}.merged_into_player_id IS NULL AND LOWER(COALESCE(${alias}.contact_status,'normal')) NOT IN ('blocked','paused','archived','inactive','disabled','deleted','merged') AND LOWER(COALESCE(${alias}.lifecycle_status,'normal')) NOT IN ('blocked','paused','archived','inactive','disabled','deleted','merged')`;
const parseTags = (v: string): LfgTag[] => { try { const a: unknown = JSON.parse(v); return Array.isArray(a) ? [...new Set(a.filter(tag))] : []; } catch { return []; } };
interface StatusRow { player_id: string; nickname: string; tags_json: string; format: LfgFormat; note: string }
interface CompanyRow { id: string; owner_id: string; owner_nickname: string; tag: LfgTag; format: LfgFormat }
const normalize = (row: StatusRow): LfgCandidate => ({ player_id: row.player_id, nickname: row.nickname, active: true, tags: parseTags(row.tags_json), format: row.format, note: row.note });
const setup = oncePerDatabase(async (db: DatabaseWrapper) => { await ensurePlayerProfileMergeSchema(db); await ensurePersonalNotificationRoutingSchema(db); await ensureLfgSchema(db); });
async function requireActivePlayer(db: DatabaseWrapper, id: string) {
  if (!await db.get(`SELECT p.id FROM players p WHERE p.id=? AND ${eligible('p')}`, [id])) throw new LfgError(403, 'Поиск компании недоступен');
}
async function dayStatus(db: DatabaseWrapper, player: string, day: string): Promise<LfgCandidate | null> {
  const row = await db.get<StatusRow>(`SELECT s.player_id,p.nickname,s.tags_json,s.format,s.note FROM lfg_status s JOIN players p ON p.id=s.player_id WHERE s.player_id=? AND s.day=? AND ${eligible('p')}`, [player,day]);
  return row ? normalize(row) : null;
}
async function candidateList(db: DatabaseWrapper, player: string, day: string) {
  const rows = await db.all<StatusRow>(`SELECT s.player_id,p.nickname,s.tags_json,s.format,s.note FROM lfg_status s JOIN players p ON p.id=s.player_id WHERE s.day=? AND s.player_id<>? AND ${eligible('p')} ORDER BY p.nickname COLLATE NOCASE LIMIT 500`, [day,player]);
  const prefs = await loadInvitePreferencesMap(db, rows.map(r => r.player_id));
  // Existing game-specific opt-out continues to apply. No external contact links are returned.
  return rows.map(normalize).map(r => ({ ...r, tags: r.tags.filter(t => t !== 'poker' || !prefs.get(r.player_id)?.blocked_kinds.includes('POKER')) }));
}
async function company(db: DatabaseWrapper, id: string, day: string) {
  return db.get<CompanyRow>(`SELECT c.id,c.owner_id,p.nickname AS owner_nickname,c.tag,c.format FROM lfg_company c JOIN players p ON p.id=c.owner_id WHERE c.id=? AND c.day=? AND c.closed=0 AND ${eligible('p')}`, [id,day]);
}
async function compatibleCandidate(db: DatabaseWrapper, player: string, group: CompanyRow, day: string) {
  const candidate = await dayStatus(db, player, day);
  if (!candidate || !candidate.tags.includes(group.tag) || !lfgCompatible(candidate.format, group.format)) return false;
  if (group.tag === 'poker' && (await loadInvitePreferencesMap(db, [player])).get(player)?.blocked_kinds.includes('POKER')) return false;
  return true;
}
async function readSnapshot(db: DatabaseWrapper, actor: string, day: string): Promise<LfgSnapshot> {
  const own = await dayStatus(db,actor,day);
  const candidates = await candidateList(db,actor,day);
  const groups = await db.all<CompanyRow>(`SELECT c.id,c.owner_id,p.nickname AS owner_nickname,c.tag,c.format FROM lfg_company c JOIN players p ON p.id=c.owner_id WHERE c.day=? AND c.closed=0 AND ${eligible('p')} AND (c.owner_id=? OR EXISTS(SELECT 1 FROM lfg_invite i WHERE i.company_id=c.id AND i.player_id=? AND i.state='accepted')) ORDER BY c.id`, [day,actor,actor]);
  const companies: LfgCompany[] = [];
  for (const g of groups) {
    const invites = await db.all<{player_id:string; nickname:string; state:LfgInviteState}>(`SELECT i.player_id,p.nickname,i.state FROM lfg_invite i JOIN players p ON p.id=i.player_id WHERE i.company_id=? AND ${eligible('p')} AND (?=1 OR i.state='accepted') ORDER BY p.nickname`,[g.id,g.owner_id===actor?1:0]);
    companies.push({...g,invites});
  }
  const pending = await db.all<LfgInvitation>(`SELECT c.id AS company_id,p.nickname AS owner_nickname,c.tag,c.format FROM lfg_invite i JOIN lfg_company c ON c.id=i.company_id JOIN players p ON p.id=c.owner_id WHERE i.player_id=? AND i.state='pending' AND c.day=? AND c.closed=0 AND ${eligible('p')}`, [actor,day]);
  const invitations = own ? pending.filter(g=>own.tags.includes(g.tag)&&lfgCompatible(own.format,g.format)) : [];
  const pref = await loadInvitePreferencesMap(db,[actor]);
  return { day,self: own ? {active:true,tags:own.tags,format:own.format,note:own.note}:inactive(),candidates,companies,invitations:invitations.filter(g=>g.tag!=='poker'||!pref.get(actor)?.blocked_kinds.includes('POKER')) };
}
export async function getLfg(db: DatabaseWrapper, actor: string, now=Date.now()) { await setup(db); return db.transaction(async tx=>{ await requireActivePlayer(tx,actor); return readSnapshot(tx,actor,dayOf(now)); }); }
export async function setLfgStatus(db: DatabaseWrapper, actor:string, input: unknown, now=Date.now()) {
  const body = input as Partial<LfgStatus> | null;
  if (!body || typeof body.active!=='boolean') throw new LfgError(400,'Укажите статус');
  if (body.active && (!Array.isArray(body.tags)||body.tags.length>LFG_TAGS.length||!body.tags.every(tag)||!format(body.format)||typeof body.note!=='string'||body.note.length>300)) throw new LfgError(400,'Проверьте интересы и формат');
  await setup(db); const day=dayOf(now);
  return db.transaction(async tx=>{
    await requireActivePlayer(tx,actor);
    if (!body.active) {
      await tx.run('DELETE FROM lfg_status WHERE player_id=?',[actor]);
      await tx.run('UPDATE lfg_company SET closed=1 WHERE owner_id=? AND day=? AND closed=0',[actor,day]);
      await tx.run(`UPDATE lfg_invite SET state=CASE WHEN state='accepted' THEN 'left' ELSE 'declined' END WHERE player_id=? AND state IN ('pending','accepted') AND company_id IN (SELECT id FROM lfg_company WHERE day=?)`,[actor,day]);
    } else await tx.run(`INSERT INTO lfg_status(player_id,day,tags_json,format,note) VALUES(?,?,?,?,?) ON CONFLICT(player_id) DO UPDATE SET day=excluded.day,tags_json=excluded.tags_json,format=excluded.format,note=excluded.note`,[actor,day,JSON.stringify([...new Set(body.tags)]),body.format,cleanPokerChatText(body.note)]);
    return readSnapshot(tx,actor,day);
  });
}
export async function createLfgCompany(db: DatabaseWrapper, actor:string, input:{tag?:unknown;format?:unknown}, now=Date.now()) {
  if (!tag(input.tag)||!format(input.format)) throw new LfgError(400,'Выберите интерес и формат');
  await setup(db);const day=dayOf(now);
  return db.transaction(async tx=>{
    await requireActivePlayer(tx,actor);
    const own=await dayStatus(tx,actor,day);
    if (!own||!own.tags.includes(input.tag as LfgTag)||!lfgCompatible(own.format,input.format as LfgFormat)) throw new LfgError(409,'Сначала укажите этот интерес в статусе на сегодня');
    if (input.tag==='poker'&&(await loadInvitePreferencesMap(tx,[actor])).get(actor)?.blocked_kinds.includes('POKER')) throw new LfgError(409,'Приглашения в покер отключены');
    await tx.run('INSERT OR IGNORE INTO lfg_company (id,owner_id,day,tag,format) VALUES(?,?,?,?,?)',[randomUUID(),actor,day,input.tag,input.format]);
    return readSnapshot(tx,actor,day);
  });
}
export async function inviteLfg(db: DatabaseWrapper, actor:string, groupId:string, target:string, now=Date.now()) {
  if (!target||target===actor) throw new LfgError(400,'Выберите другого игрока');
  await setup(db);const day=dayOf(now);
  return db.transaction(async tx=>{
    await requireActivePlayer(tx,actor);const group=await company(tx,groupId,day);
    if (!group||group.owner_id!==actor) throw new LfgError(404,'Компания недоступна');
    const existing=await tx.get<{state:LfgInviteState}>('SELECT state FROM lfg_invite WHERE company_id=? AND player_id=?',[groupId,target]);
    if(existing) return readSnapshot(tx,actor,day); // deduplicate, do not pester a player who declined
    if(!await compatibleCandidate(tx,actor,group,day)||!await compatibleCandidate(tx,target,group,day)) throw new LfgError(409,'Игрок больше не ищет такую активность');
    await tx.run("INSERT INTO lfg_invite(company_id,player_id,state) VALUES(?,?,'pending')",[groupId,target]);
    return readSnapshot(tx,actor,day);
  });
}
export async function respondLfg(db: DatabaseWrapper, actor:string, groupId:string, action:unknown,now=Date.now()) {
  if(action!=='accept'&&action!=='decline'&&action!=='leave'&&action!=='close') throw new LfgError(400,'Неизвестное действие');
  await setup(db);const day=dayOf(now);
  return db.transaction(async tx=>{
    await requireActivePlayer(tx,actor);const group=await company(tx,groupId,day);
    if(!group) {
      if(action==='close'&&await tx.get('SELECT id FROM lfg_company WHERE id=? AND owner_id=? AND day=? AND closed=1',[groupId,actor,day])) return readSnapshot(tx,actor,day);
      throw new LfgError(404,'Компания недоступна');
    }
    if(action==='close') {
      if(group.owner_id!==actor) throw new LfgError(403,'Только создатель может закрыть компанию');
      await tx.run('UPDATE lfg_company SET closed=1 WHERE id=?',[groupId]); return readSnapshot(tx,actor,day);
    }
    const invite=await tx.get<{state:LfgInviteState}>('SELECT state FROM lfg_invite WHERE company_id=? AND player_id=?',[groupId,actor]);
    if(!invite) throw new LfgError(404,'Приглашение недоступно');
    if(action==='accept'&&invite.state==='pending') {
      if(!await compatibleCandidate(tx,actor,group,day)||!await compatibleCandidate(tx,group.owner_id,group,day)) throw new LfgError(409,'Приглашение больше не актуально');
      await tx.run("UPDATE lfg_invite SET state='accepted' WHERE company_id=? AND player_id=? AND state='pending'",[groupId,actor]);
    } else if(action==='decline'&&invite.state==='pending') await tx.run("UPDATE lfg_invite SET state='declined' WHERE company_id=? AND player_id=? AND state='pending'",[groupId,actor]);
    else if(action==='leave'&&invite.state==='accepted') await tx.run("UPDATE lfg_invite SET state='left' WHERE company_id=? AND player_id=? AND state='accepted'",[groupId,actor]);
    else if(!((action==='accept'&&invite.state==='accepted')||(action==='decline'&&invite.state==='declined')||(action==='leave'&&invite.state==='left'))) throw new LfgError(409,'Приглашение уже изменилось');
    return readSnapshot(tx,actor,day);
  });
}
