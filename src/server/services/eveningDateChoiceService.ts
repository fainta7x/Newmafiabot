import {randomUUID} from 'node:crypto';
import type {DatabaseWrapper} from '../../db/index.ts';
import {oncePerDatabase} from '../../db/oncePerDatabase.ts';
import {normalizeEveningFormat} from '../../lib/eveningFormat.ts';
import {assertPlayerSelfRegistration} from './eveningParticipantState.ts';
import {loadEveningSlotPlan} from './eveningSlotPlanningService.ts';
import {replacePlayerSlotSelection} from './eveningSlotWritesService.ts';
import {sendPublicTelegram} from './publicationTelegramService.ts';
import {isEveningPublishingPaused} from './eveningPublishingPause.ts';
import {enqueueTelegramEveningSync} from './telegramSyncOutboxService.ts';
import {kickVkLiveEveningSync} from './vkLiveEveningSyncWorker.ts';
import {ensurePublicationDeliverySchema} from './publicationDeliveryService.ts';

// A planning vote is not a game/event or a booking. Only the chosen, real evening
// gets canonical registrations; answering "both" never creates two evenings.
const schema = oncePerDatabase(async (db:DatabaseWrapper) => {
  await db.exec(`CREATE TABLE IF NOT EXISTS evening_date_choices (
    id TEXT PRIMARY KEY, first_date TEXT NOT NULL, second_date TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('draft','open','resolved','cancelled')),
    chat_id TEXT, message_id TEXT, topic_id INTEGER, chosen_evening_id TEXT REFERENCES game_evenings(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS evening_date_choice_votes (
    choice_id TEXT NOT NULL REFERENCES evening_date_choices(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    answer INTEGER NOT NULL CHECK(answer IN (1,2,3)), updated_at TEXT NOT NULL,
    PRIMARY KEY(choice_id,player_id)
  );`);
});
const fail=(message:string,statusCode=400,code?:string)=>Object.assign(new Error(message),{statusCode,code});
const moscowDay=(date:Date)=>date.toLocaleDateString('sv-SE',{timeZone:'Europe/Moscow'});
const day=(value:unknown)=>{
  const s=String(value??''); const date=new Date(`${s}T12:00:00Z`);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==s)throw fail('Укажите правильную дату');
  return s;
};
const dayLabel=(value:string)=>new Date(`${value}T12:00:00Z`).toLocaleDateString('ru-RU',{day:'numeric',month:'long',timeZone:'UTC'});
interface DateChoice {id:string;first_date:string;second_date:string;status:'draft'|'open'|'resolved'|'cancelled';chat_id:string|null;message_id:string|null;topic_id:number|null;chosen_evening_id:string|null;created_at:string;updated_at:string}
const load=async(db:DatabaseWrapper,id:string)=>{await schema(db);const choice=await db.get<DateChoice>('SELECT * FROM evening_date_choices WHERE id=?',[id]);if(!choice)throw fail('Сбор не найден',404,'not_found');return choice;};
export const dateChoicePost=(choice:Pick<DateChoice,'id'|'first_date'|'second_date'>)=>({
  text:`🎭 Планируем клубный вечер по мафии!\n\nВыбираем, когда собраться: ${dayLabel(choice.first_date)} или ${dayLabel(choice.second_date)}.\n\nОтметь, когда сможешь прийти. Если подходят обе даты, нажми «Могу в оба дня». После выбора даты организатором твой ответ станет записью на выбранный вечер.`,
  reply_markup:{inline_keyboard:[[{text:`${dayLabel(choice.first_date)}`,callback_data:`evdate:${choice.id}:1`},{text:`${dayLabel(choice.second_date)}`,callback_data:`evdate:${choice.id}:2`}],[{text:'Могу в оба дня',callback_data:`evdate:${choice.id}:3`}]]}
});
export async function createDateChoice(db:DatabaseWrapper,first:unknown,second:unknown,now=new Date()){
  await schema(db);const [a,b]=[day(first),day(second)].sort();
  if(a===b||a<moscowDay(now))throw fail('Выберите две разные даты не раньше сегодняшней');
  return db.transaction(async(tx)=>{
    const existing=await tx.get<DateChoice>("SELECT * FROM evening_date_choices WHERE first_date=? AND second_date=? AND status IN ('draft','open')",[a,b]);if(existing)return existing;
    const id=randomUUID(),stamp=now.toISOString();
    await tx.run("INSERT INTO evening_date_choices(id,first_date,second_date,status,created_at,updated_at) VALUES (?,?,?,'draft',?,?)",[id,a,b,stamp,stamp]);return load(tx,id);
  });
}
export async function listDateChoices(db:DatabaseWrapper){
  await schema(db);return db.all<DateChoice>("SELECT * FROM evening_date_choices ORDER BY created_at DESC LIMIT 20");
}
export async function dateChoiceOverview(db:DatabaseWrapper,id:string){
  const choice=await load(db,id);const votes=await db.all<{player_id:string;nickname:string;answer:number}>(`SELECT v.player_id,p.nickname,v.answer FROM evening_date_choice_votes v JOIN players p ON p.id=v.player_id WHERE choice_id=? ORDER BY p.nickname COLLATE NOCASE,v.player_id`,[id]);
  return {...choice,votes,counts:{first:votes.filter(v=>v.answer&1).length,second:votes.filter(v=>v.answer&2).length,both:votes.filter(v=>v.answer===3).length},post:dateChoicePost(choice)};
}
export async function publishDateChoice(db:DatabaseWrapper,id:string,fetchImpl:typeof fetch=fetch){
  const choice=await load(db,id);if(choice.status==='open')return dateChoiceOverview(db,id);
  if(choice.status!=='draft'||choice.first_date<moscowDay(new Date()))throw fail('Сбор уже завершён или дата прошла',409);
  if(isEveningPublishingPaused())throw fail('Публикации вечеров приостановлены',409);
  const target=await db.get<{chat_id:string;topic_id:number|null}>("SELECT chat_id,topic_id FROM telegram_destinations WHERE id='club' AND active=1");
  if(!target?.chat_id)throw fail('Не настроена Telegram-группа клубных вечеров',409);
  // Hold before dispatch; use existing publication ledger rather than a second outbox.
  await ensurePublicationDeliverySchema(db);
  const locked=await db.transaction(async(tx)=>{
    const c=await load(tx,id);if(c.status!=='draft')return c;
    if(c.chat_id && (c.chat_id!==String(target.chat_id)||Number(c.topic_id||0)!==Number(target.topic_id||0)))throw fail('Группа публикации изменилась. Проверьте прежний пост.',409);
    await tx.run('UPDATE evening_date_choices SET chat_id=?,topic_id=?,updated_at=? WHERE id=?',[String(target.chat_id),target.topic_id||null,new Date().toISOString(),id]);return load(tx,id);
  });
  if(locked.status==='open')return dateChoiceOverview(db,id);
  if(locked.status!=='draft')throw fail('Сбор закрыт',409);
  const result=await sendPublicTelegram(db,{method:'sendMessage',fields:{chat_id:locked.chat_id,...(locked.topic_id?{message_thread_id:locked.topic_id}:{}),...dateChoicePost(locked),disable_web_page_preview:true}},fetchImpl,{key:`evening-date-choice:${id}`,entityId:id,kind:'evening_date_choice'});
  if(!result.ok||!result.ids?.[0])throw fail(result.error||'Проверьте публикацию в Telegram: результат не подтверждён',409);
  await db.run("UPDATE evening_date_choices SET status='open',message_id=?,updated_at=? WHERE id=? AND status='draft'",[String(result.ids[0]),new Date().toISOString(),id]);
  return dateChoiceOverview(db,id);
}
export async function answerDateChoice(db:DatabaseWrapper,id:string,telegramUserId:unknown,answer:unknown,chatId:unknown,messageId:unknown,now=new Date()){
  if(![1,2,3].includes(answer as number))throw fail('Выберите один из трёх вариантов');
  const telegramId=String(telegramUserId??'').trim();if(!/^[1-9]\d{0,18}$/.test(telegramId))throw fail('Некорректный профиль Telegram');
  return db.transaction(async(tx)=>{
    const c=await load(tx,id);
    if(c.status!=='open'||c.first_date<moscowDay(now))throw fail('Сбор уже закрыт',409,'closed');
    if(c.chat_id!==String(chatId)||c.message_id!==String(messageId))throw fail('Кнопка не относится к этому сбору',409,'closed');
    const player=await tx.get<any>("SELECT id,club_stage,game_level FROM players WHERE telegram_user_id=? AND COALESCE(lifecycle_status,'normal') NOT IN ('archived','merged') AND COALESCE(source,'') NOT IN ('quick_guest','legacy_guest_migrated')",[telegramId]);
    if(!player)throw fail('Нужен профиль клуба. Откройте бота и нажмите /start.',404,'player_not_found');
    assertPlayerSelfRegistration(player,'CASUAL');
    await tx.run(`INSERT INTO evening_date_choice_votes(choice_id,player_id,answer,updated_at) VALUES (?,?,?,?) ON CONFLICT(choice_id,player_id) DO UPDATE SET answer=excluded.answer,updated_at=excluded.updated_at`,[id,player.id,answer,now.toISOString()]);
    return {success:true,answer,label:answer===3?'Могу в оба дня':dayLabel(answer===1?c.first_date:c.second_date)};
  });
}
// Organizer chooses a real, published evening from the existing event calendar.
// A vote is transferred only once, existing explicit registrations are never overwritten.
export async function resolveDateChoice(db:DatabaseWrapper,id:string,eveningId:string,now=new Date(),fetchImpl:typeof fetch=fetch){
  await schema(db);
  const result=await db.transaction(async(tx)=>{
    const c=await load(tx,id);
    if(c.status==='resolved'&&c.chosen_evening_id===eveningId)return {alreadyResolved:true,...await dateChoiceOverview(tx,id)};
    if(c.status!=='open')throw fail('Сбор не открыт',409);
    const event=await tx.get<any>('SELECT id,starts_at,format,status,settled_at FROM game_evenings WHERE id=?',[eveningId]);
    const start=new Date(event?.starts_at||'');
    if(!event||event.status!=='published'||event.settled_at||normalizeEveningFormat(event.format)!=='CASUAL'||!Number.isFinite(start.getTime())||start<=now)throw fail('Выберите будущий клубный вечер с открытой записью',409);
    const date=moscowDay(start),mask=date===c.first_date?1:date===c.second_date?2:0;
    if(!mask)throw fail('Дата вечера не совпадает с вариантами сбора',409);
    const plan=await loadEveningSlotPlan(tx,eveningId);const slots=plan.slots.filter(s=>s.status==='open').map(s=>String(s.id));
    if(!slots.length)throw fail('На выбранном вечере нет открытых игр',409);
    const voters=await tx.all<any>(`SELECT v.player_id,p.nickname,p.club_stage,p.game_level,p.lifecycle_status,p.source FROM evening_date_choice_votes v JOIN players p ON p.id=v.player_id WHERE v.choice_id=? AND (v.answer & ?)<>0`,[id,mask]);
    let added=0;const skipped:string[]=[];
    for(const player of voters){
      if(['archived','merged'].includes(player.lifecycle_status)||['quick_guest','legacy_guest_migrated'].includes(player.source)){skipped.push(player.nickname);continue;}
      try{assertPlayerSelfRegistration(player,'CASUAL');}catch{skipped.push(player.nickname);continue;}
      const existing=await tx.get<any>('SELECT response_status,attendance_status,amount_paid FROM evening_participants WHERE evening_id=? AND player_id=?',[eveningId,player.player_id]);
      // Preserve later personal decisions and existing slot/attendance data.
      if(existing&&(String(existing.response_status||'unanswered')!=='unanswered'||String(existing.attendance_status||'pending')!=='pending'||Number(existing.amount_paid||0)>0)){skipped.push(player.nickname);continue;}
      await replacePlayerSlotSelection(tx,eveningId,player.player_id,slots,{source:'telegram_date_choice',notifyOrganizer:false,explicitResponse:'going',deferSync:true});added++;
    }
    await tx.run("UPDATE evening_date_choices SET status='resolved',chosen_evening_id=?,updated_at=? WHERE id=? AND status='open'",[eveningId,now.toISOString(),id]);
    return {added,skipped,...await dateChoiceOverview(tx,id)};
  });
  // Refresh only after all registrations and the choice are committed.
  if ('added' in result) {
    await enqueueTelegramEveningSync(db,eveningId).catch(error=>console.warn('[DATE CHOICE] Telegram sync:',error));
    kickVkLiveEveningSync(db);
  }
  // Edit the single original post, never send a second choice post. The database
  // is already final if Telegram is unavailable; stale buttons reject new votes.
  const selected=await db.get<any>('SELECT starts_at FROM game_evenings WHERE id=?',[eveningId]);
  let postWarning:string|null=null;
  if(result.chat_id&&result.message_id&&selected&&!isEveningPublishingPaused()){
    const when=new Date(selected.starts_at).toLocaleString('ru-RU',{day:'numeric',month:'long',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Moscow'});
    try{
      const edited=await sendPublicTelegram(db,{method:'editMessageText',fields:{chat_id:result.chat_id,message_id:Number(result.message_id),text:`🎭 Дата клубного вечера выбрана: ${when}.\n\nСбор закрыт. Ответы на выбранную дату перенесены в обычную запись.`,reply_markup:{inline_keyboard:[]}}},fetchImpl,{key:`evening-date-choice:${id}:resolved`,entityId:id,kind:'evening_date_choice'});
      if(!edited.ok)postWarning=edited.error||'Не удалось обновить исходный пост';
    }catch(error:any){postWarning=error.message||'Не удалось обновить исходный пост';}
  }else if(result.message_id)postWarning='Публикации приостановлены; старые кнопки больше не принимают ответы.';
  return {...result,postWarning};
}
