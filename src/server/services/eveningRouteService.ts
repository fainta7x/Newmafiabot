import { isOpenEvening } from '../../lib/eveningStatus.ts';
import type { DatabaseWrapper } from '../../db/index.ts';
import { loadEveningPeople } from './eveningPeopleService.ts';
import { normalizeEveningFormat } from '../../lib/eveningFormat.ts';
import { getEveningResponse } from '../../lib/eveningResponse.ts';
import { getEveningOperationalStatus } from '../../lib/eveningParticipantView.ts';
import { isUnfinishedEveningGame } from './eveningCloseoutService.ts';
import { loadAnnouncementOverview } from './eveningAnnouncementTrackingService.ts';
import { loadGatheredPost } from './eveningGatheredPostService.ts';
import { loadTodayPost } from './eveningTodayPostService.ts';
import { loadCancelPost } from './eveningCancelService.ts';
import { weeklyAnnouncementDueMs } from '../../lib/weeklyAnnouncementDue.ts';
import { loadEveningSlotPlan } from './eveningSlotPlanningService.ts';
import { russianPlural } from '../../lib/russianPlural.ts';

/**
 * The evening route (user-approved 2026-09-24): one ordered path from preparation to «after»,
 * computed from the evening's real data so every step shows what is done and where to act.
 */
export type RouteStageId = 'prepare' | 'gather' | 'live' | 'closeout';
export type RouteTarget = 'overview' | 'participants' | 'management' | 'payments' | 'tables' | 'closeout' | 'games';
export type RouteStepStatus = 'done' | 'todo' | 'attention' | 'info';
export type RouteStep = {
  id: string;
  title: string;
  detail?: string;
  status: RouteStepStatus;
  target?: RouteTarget;
  action?: 'publish' | 'start' | 'unstart' | 'gathered_post' | 'today_post' | 'cancel_evening' | 'restore_evening';
  task_id?: string;
};
export type RouteStage = { id: RouteStageId; title: string; hint: string; state: 'done' | 'attention' | 'current' | 'upcoming'; steps: RouteStep[] };

const STAGES: Array<{ id: RouteStageId; title: string; hint: string }> = [
  { id: 'prepare', title: 'Подготовка', hint: 'Назначаем команду и столы, настраиваем игры и публикуем анонс.' },
  { id: 'gather', title: 'Сбор', hint: 'Собираем ответы, устраняем недобор и начинаем вечер.' },
  { id: 'live', title: 'Вечер идёт', hint: 'Отмечаем пришедших, проводим игры, задания вечера.' },
  { id: 'closeout', title: 'Закрытие', hint: 'Оплаты сверены — закрываем вечер: итоги, долги и статистика сохранятся.' },
];

const players = (n: number) => `${n} ${russianPlural(n, 'игрок', 'игрока', 'игроков')}`;

async function tables(db: DatabaseWrapper) {
  const rows = await db.all<any>("SELECT name FROM sqlite_master WHERE type = 'table'");
  return new Set(rows.map((row: any) => String(row.name)));
}

/** Which stage the evening is in now. */
export function currentRouteStage(evening: any, games: { total: number; unfinished: number }, now = Date.now()): RouteStageId {
  if (evening.status === 'completed' || evening.status === 'cancelled' || evening.settled_at) return 'closeout';
  if (evening.status === 'active') {
    const start = new Date(String(evening.starts_at)).getTime();
    const late = Number.isFinite(start) && now - start > 5 * 60 * 60 * 1000;
    return (games.total > 0 && games.unfinished === 0) || late ? 'closeout' : 'live';
  }
  return evening.status === 'draft' ? 'prepare' : 'gather';
}

const taskStage = (task: any): RouteStageId => {
  const key = String(task.automation_key || '');
  if (key.startsWith('evening-template:preparation:') || key.startsWith('evening-manual:preparation:')) return 'prepare';
  if (key.startsWith('evening-template:during:') || key.startsWith('evening-manual:during:')) return 'live';
  return 'closeout';
};

export async function loadEveningRoute(db: DatabaseWrapper, eveningId: string, now = Date.now()) {
  const evening = await db.get<any>('SELECT * FROM game_evenings WHERE id = ? LIMIT 1', [eveningId]);
  if (!evening) throw Object.assign(new Error('Вечер не найден'), { statusCode: 404 });
  const has = await tables(db);
  const format = normalizeEveningFormat(evening.format);

  const participants = await loadEveningPeople(db, eveningId, true);
  const rosterParticipants = participants.filter((person) => !person.is_staff_only);
  const attended = rosterParticipants.filter((item: any) => item.attendance_status === 'attended').length;
  const pendingExpected = rosterParticipants.filter((item: any) => ['going', 'late'].includes(getEveningResponse(item)) && item.attendance_status === 'pending').length;
  const debtors = rosterParticipants.filter((item: any) => item.attendance_status === 'attended' && item.payment_status !== 'waived' && Number(item.amount_due || 0) > Number(item.amount_paid || 0)).length;

  // The same counts the roster and the public announcement use (owner, 2026-10-02): the evening is
  // gathered once `required_slots` games (4 by default) have a full table, not only when every game does.
  const plan = has.has('evening_game_slots') ? await loadEveningSlotPlan(db, eveningId).catch(() => null) : null;
  const slots: Array<{ slot_number: number; registered_count: number }> = plan?.slots || [];
  // 10 players (novices 8) and the judge; without an assigned judge one more person to judge (owner, 2026-11-16).
  const judge = (plan?.event as any)?.judge as { nickname: string } | null | undefined;
  const playersNeeded = Number(plan?.event.required_players_per_slot || 10);
  const perSlot = playersNeeded + (judge ? 0 : 1);
  const neededSlots = Number(plan?.event.required_slots || 4);
  const assembled = Boolean(plan?.event.assembled);
  const fullSlots = slots.filter((slot) => slot.registered_count >= perSlot);
  const gameList = slots.map((slot) => slot.registered_count >= perSlot ? `${slot.slot_number}-я ✓` : `${slot.slot_number}-я ${slot.registered_count}/${perSlot}`).join(' · ');

  const games = await db.all<any>('SELECT id, winner_team, protocol_text, archived_at FROM games WHERE evening_id = ? AND archived_at IS NULL', [eveningId]);
  const unfinishedGames = games.filter(isUnfinishedEveningGame).length;

  const telegramPosts = has.has('evening_telegram_publications')
    ? Number((await db.get<any>('SELECT COUNT(*) AS count FROM evening_telegram_publications WHERE evening_id = ?', [eveningId]))?.count || 0) : 0;
  const vkPosts = has.has('vk_evening_publications')
    ? Number((await db.get<any>("SELECT COUNT(*) AS count FROM vk_evening_publications WHERE evening_id = ? AND status = 'published'", [eveningId]))?.count || 0) : 0;
  const invitesSent = has.has('evening_announcement_dm_tracking')
    ? Number((await db.get<any>('SELECT COUNT(*) AS count FROM evening_announcement_dm_tracking WHERE evening_id = ? AND first_sent_at IS NOT NULL', [eveningId]))?.count || 0) : 0;
  const staff = has.has('evening_staff_assignments')
    ? await db.get<any>('SELECT organizer_player_id, judge_player_id FROM evening_staff_assignments WHERE evening_id = ? LIMIT 1', [eveningId]) : null;
  const tasks = has.has('organizer_tasks')
    ? await db.all<any>("SELECT id, title, status, automation_key FROM organizer_tasks WHERE evening_id = ? AND status != 'cancelled' ORDER BY created_at", [eveningId]) : [];

  const stageNow = currentRouteStage(evening, { total: games.length, unfinished: unfinishedGames }, now);
  const published = evening.status !== 'draft';
  const steps: Record<RouteStageId, RouteStep[]> = { prepare: [], gather: [], live: [], closeout: [] };
  // Until the weekly announcement is due, «not sent» is the expected state, not a problem.
  const announcementDueMs = weeklyAnnouncementDueMs(evening.starts_at);
  const announcementPending = !telegramPosts && !vkPosts && now < announcementDueMs;
  const postsDetail = telegramPosts || vkPosts
    ? [telegramPosts ? 'Telegram ✓' : 'Telegram —', vkPosts ? 'ВК ✓' : 'ВК —'].join(' · ')
    : !published
      ? 'Уйдёт сам после открытия записи'
      : announcementPending
        ? `Ещё не отправлен. Уйдёт сам ${new Date(announcementDueMs).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' })}`
        : 'Ещё не отправлен';

  const startMs = new Date(String(evening.starts_at)).getTime();
  const startLabel = Number.isFinite(startMs)
    ? new Date(startMs).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
    : String(evening.starts_at || 'Не указано');
  const announcementLabel = Number.isFinite(announcementDueMs)
    ? new Date(announcementDueMs).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
    : 'понедельник, 19:00 МСК';
  steps.prepare.push(
    { id: 'timing', title: 'Дата и время вечера', detail: `${startLabel} (МСК)${['draft', 'published'].includes(String(evening.status)) ? ' · нажми, чтобы перенести' : ''}`, status: Number.isFinite(startMs) ? 'done' : 'attention' },
    // Both are needed to publish (owner, 2026-11-15: the step must check the judge too, as «Команда вечера» says).
    { id: 'staff', title: 'Организатор и судья вечера', detail: staff?.organizer_player_id && staff?.judge_player_id ? 'Назначены' : !staff?.organizer_player_id && !staff?.judge_player_id ? 'Не назначены' : !staff?.organizer_player_id ? 'Не назначен организатор' : 'Не назначен судья', status: staff?.organizer_player_id && staff?.judge_player_id ? 'done' : 'attention', target: 'management' },
    { id: 'games', title: 'Игры настроены', detail: slots.length ? `${slots.length} ${russianPlural(slots.length, 'игра', 'игры', 'игр')}` : 'Игры ещё не настроены', status: slots.length ? 'done' : 'todo', target: 'games' },
    published
      ? { id: 'publish', title: 'Запись в приложении открыта', detail: 'Вечер виден игрокам в календаре', status: 'done' }
      : { id: 'publish', title: 'Открыть запись', detail: 'Игроки увидят вечер в календаре и смогут записаться. Анонсы в Telegram и ВК — отдельный шаг', status: 'todo', action: 'publish' },
    { id: 'posts', title: 'Анонс в Telegram и ВК', detail: announcementPending || !published ? postsDetail : `${postsDetail} · План: ${announcementLabel} (МСК)`, status: telegramPosts || vkPosts ? 'done' : published && !announcementPending ? 'attention' : 'todo' },
    { id: 'invites', title: 'Личная рассылка анонса', detail: invitesSent ? `Доставлено: ${invitesSent}` : 'Пока не отправлена', status: invitesSent ? 'done' : published ? 'attention' : 'todo', target: 'participants' },
  );

  const present = rosterParticipants.filter(item => getEveningOperationalStatus(item) === 'present').length;
  const left = rosterParticipants.filter(item => getEveningOperationalStatus(item) === 'left').length;
  const absent = rosterParticipants.filter(item => getEveningOperationalStatus(item) === 'absent').length;
  // A separately assigned judge is included once in gathering, not in attendance blockers.
  const staffOnly = participants.filter(person => person.is_staff_only && getEveningOperationalStatus(person) === 'expected').length;
  const coming = present + pendingExpected + staffOnly;
  const thinking = rosterParticipants.filter(item => getEveningOperationalStatus(item) === 'thinking').length;
  const declined = rosterParticipants.filter(item => getEveningOperationalStatus(item) === 'declined').length;
  // Actual arrival/departure/absence is not an unanswered invitation. Keep raw
  // mailing history unchanged; the operational route excludes resolved people.
  const overview = await loadAnnouncementOverview(db, eveningId).catch(() => null);
  const resolvedIds = new Set(rosterParticipants.filter(item => ['present','left','absent'].includes(getEveningOperationalStatus(item))).map(item => String(item.player_id || '')));
  const silent = overview ? overview.players.filter((p: any) => p.eligible_now && ['unanswered','failed','not_sent'].includes(p.attention_status) && !resolvedIds.has(String(p.id))).length : rosterParticipants.filter(item => getEveningOperationalStatus(item) === 'unknown').length;
  const todayPost = await loadTodayPost(db, eveningId);
  // The organizer's own decision to play (the «Сегодня играем» post went out, or «Не публикуем») settles the gathering (owner, 2026-10-02).
  const decidedToPlay = Boolean((todayPost as any).telegram_status === 'published' || (todayPost as any).vk_status === 'published' || todayPost.skipped_at);
  steps.gather.push(
    // «Думаю» is an answer too: the step is done once nobody is silent (owner, 2026-10-02).
    { id: 'answers', title: 'Участники вечера', detail: `Идут: ${coming} (ожидаем: ${pendingExpected}, на месте: ${present}${staffOnly ? `, назначен судья: ${staffOnly}` : ''}) · ушли: ${left} · не пришли: ${absent} · думают: ${thinking} · не идут: ${declined} · молчат: ${silent}`, status: (assembled || decidedToPlay || (slots.length > 0 && fullSlots.length >= neededSlots)) ? 'done' : silent ? 'attention' : coming + thinking + declined + left + absent ? 'done' : 'todo', target: 'participants' },
    {
      id: 'shortfall',
      title: !slots.length ? 'Набор на игры' : assembled ? `Вечер собран: ${fullSlots.length} из ${slots.length} ${russianPlural(slots.length, 'игры', 'игр', 'игр')} набраны` : decidedToPlay ? `Играем: набрано ${fullSlots.length} из ${neededSlots} игр, решение организатора` : `Недобор: набрано ${fullSlots.length} из ${neededSlots} нужных игр`,
      detail: slots.length ? `Сбор — ${playersNeeded} игроков и ведущий (${judge ? judge.nickname : 'не назначен — нужен ещё 1 человек'}). ${gameList}` : 'Игры не настроены',
      status: slots.length && (assembled || decidedToPlay) ? 'done' : 'attention',
      target: 'participants',
    },
  );
  // Cancelling stays available before start, but belongs to «Закрытие», not «Сбор».
  const cancelPost = await loadCancelPost(db, eveningId);
  if (evening.status === 'cancelled') {
    const cancelLegs = [(cancelPost as any).telegram_status === 'published' ? 'Telegram ✓' : 'Telegram —', (cancelPost as any).vk_status === 'published' ? 'ВК ✓' : 'ВК —'].join(' · ');
    const unannounced = format === 'CASUAL' && !telegramPosts && !vkPosts && cancelPost.state === 'none';
    steps.closeout.push(cancelPost.state === 'skipped'
      ? { id: 'cancel', title: 'Вечер отменён', detail: 'Без публикаций и личных сообщений', status: 'done' }
      : unannounced
      ? { id: 'cancel', title: 'Вечер отменён', detail: 'Анонса не было, пост об отмене не нужен', status: 'done' }
      : cancelPost.state === 'published'
      ? { id: 'cancel', title: 'Вечер отменён', detail: `Пост об отмене: ${cancelLegs}`, status: 'done' }
      : { id: 'cancel', title: cancelPost.state === 'none' ? 'Вечер отменён, поста об отмене нет' : 'Пост об отмене дошёл не везде', detail: cancelPost.state === 'none' ? 'Игроки предупреждены. Можно выложить пост в Telegram и ВК' : `${cancelLegs} — можно повторить`, status: 'attention', action: 'cancel_evening' });
    if (!evening.settled_at && format !== 'TOURNAMENT' && !games.length) steps.closeout.push({ id: 'restore', title: 'Восстановить вечер', detail: 'Сохранить состав и снова открыть запись', status: 'todo', action: 'restore_evening' });
  } else if (evening.status === 'published' && !evening.settled_at) {
    steps.closeout.push({ id: 'cancel', title: 'Отменить вечер', detail: 'Можно сообщить участникам и опубликовать пост или отменить без сообщений', status: 'info', action: 'cancel_evening' });
  }
  if (format === 'NOVICE') {
    steps.gather.push({ id: 'novice-decision', title: 'Решение по вечеру новичков', detail: 'Проверка группы в четверг в 20:00, решение до пятницы 15:00. Автоотмены нет.', status: 'info' });
  }

  const todayLegs = [
    (todayPost as any).telegram_status === 'published' ? 'Telegram ✓' : (todayPost as any).telegram_status === 'failed' ? 'Telegram ✗' : 'Telegram —',
    (todayPost as any).vk_status === 'published' ? 'ВК ✓' : (todayPost as any).vk_status === 'failed' ? 'ВК ✗' : 'ВК —',
  ].join(' · ');
  const canPostToday = isOpenEvening(evening);
  // The post closes the gathering (owner, 2026-10-02), so it sits under «Сбор» after the game set.
  steps.gather.push(
    todayPost.state === 'published'
      ? { id: 'today-post', title: 'Пост «Сегодня играем»', detail: todayLegs, status: 'done' }
      : todayPost.skipped_at
        ? { id: 'today-post', title: 'Пост «Сегодня играем» решили не публиковать', detail: 'Можно передумать и выложить', status: 'done', action: canPostToday ? 'today_post' : undefined }
      : todayPost.decision_prompt_at && todayPost.state === 'pending' && !assembled
        ? { id: 'today-post', title: 'Играем сегодня? Реши про пост', detail: 'В 17:00 набралось меньше нужных игр — пост сам не ушёл. Опубликуй или реши, что не публикуем', status: 'attention', action: canPostToday ? 'today_post' : undefined }
      : todayPost.state === 'partial'
        ? { id: 'today-post', title: 'Пост «Сегодня играем» дошёл не везде', detail: `${todayLegs} — можно повторить`, status: 'attention', action: 'today_post' }
        : { id: 'today-post', title: 'Пост «Сегодня играем»', detail: `Уйдёт сам в 17:00, если набрано ${neededSlots} ${russianPlural(neededSlots, 'игра', 'игры', 'игр')}. Можно выложить раньше`, status: 'info', action: canPostToday ? 'today_post' : undefined },
  );
  steps.gather.push(
    evening.status === 'active' || evening.status === 'completed' || Boolean(evening.settled_at)
      // Started by a mistaken tap (owner, 2026-10-22): while no game exists the start can be taken back.
      ? (evening.status === 'active' && !(await db.get<any>('SELECT 1 AS present FROM games WHERE evening_id = ? AND archived_at IS NULL LIMIT 1', [eveningId]))
        ? { id: 'start', title: 'Вечер начат', detail: 'Нажали по ошибке? Пока нет игр, можно вернуть запись.', status: 'done', action: 'unstart' }
        : { id: 'start', title: 'Вечер начат', status: 'done' })
      : { id: 'start', title: 'Начать вечер', detail: 'Нажимают, когда игроки собираются', status: published && new Date(String(evening.starts_at)).getTime() - now <= 3 * 60 * 60 * 1000 ? 'todo' : 'info', action: evening.status === 'published' ? 'start' : undefined },
  );

  const gathered = await loadGatheredPost(db, eveningId);
  const legs = [
    (gathered as any).telegram_status === 'published' ? 'Telegram ✓' : (gathered as any).telegram_status === 'failed' ? 'Telegram ✗' : 'Telegram —',
    (gathered as any).vk_status === 'published' ? 'ВК ✓' : (gathered as any).vk_status === 'failed' ? 'ВК ✗' : 'ВК —',
  ].join(' · ');
  steps.live.push(
    gathered.state === 'published'
      ? { id: 'gathered', title: 'Пост «Мы собрались»', detail: legs, status: 'done' }
      : gathered.state === 'partial'
        ? { id: 'gathered', title: 'Пост «Мы собрались» дошёл не везде', detail: `${legs} — можно повторить`, status: 'attention', action: 'gathered_post' }
        : gathered.state === 'skipped'
          ? { id: 'gathered', title: 'Пост «Мы собрались» пропущен', detail: 'Можно выложить позже', status: 'attention', action: 'gathered_post' }
          // Owner, 2026-10-12: the photo is taken once the evening is running (best before the 2nd–3rd game), not before it, and it does not hold the games.
          : { id: 'gathered', title: 'Пост «Мы собрались»', detail: games.length ? 'Фото в Telegram и ВК — сделайте, пока все за столами' : 'Фото в Telegram и ВК — лучше перед 2–3-й игрой; игры от него не зависят', status: evening.status === 'active' && games.length ? 'attention' : 'info', action: evening.status === 'active' ? 'gathered_post' : undefined },
    { id: 'attendance', title: 'Отметить пришедших', detail: `Пришли: ${attended} · на месте: ${present} · ушли: ${left}${pendingExpected ? ` · ждём ещё ${players(pendingExpected)}` : ''}`, status: attended && !pendingExpected ? 'done' : attended ? 'attention' : 'todo', target: 'participants' },
    { id: 'play', title: 'Игры вечера', detail: games.length ? `Сыграно: ${games.length - unfinishedGames}${unfinishedGames ? ` · идут/не завершены: ${unfinishedGames}` : ''}` : 'Ещё не начаты', status: games.length && !unfinishedGames ? 'done' : games.length ? 'attention' : 'todo', target: 'games' },
  );

  const closed = evening.status === 'completed' || Boolean(evening.settled_at);
  // «Games finished» and «attendance checked» are not steps of their own any more: «Игры вечера» and «Отметить пришедших» above
  // already show them; what still blocks the closing is named in the «Закрыть вечер» step itself.
  const blockers = [
    pendingExpected ? `нет отметки у ${players(pendingExpected)}` : '',
    unfinishedGames ? `не завершено игр: ${unfinishedGames}` : '',
  ].filter(Boolean);
  if (evening.status !== 'cancelled') {
    steps.closeout.push(
      { id: 'money', title: 'Оплаты', detail: debtors ? `Не оплатили: ${players(debtors)}` : 'Все оплатили', status: debtors ? 'attention' : 'done', target: 'payments' },
      closed
        ? { id: 'close', title: 'Вечер закрыт', status: 'done' }
        : { id: 'close', title: 'Закрыть вечер', detail: blockers.length ? `Сначала: ${blockers.join(', ')}` : 'Итоги, долги и статистика сохранятся', status: stageNow === 'closeout' ? (blockers.length ? 'attention' : 'todo') : 'info', target: 'closeout' },
    );
  }

  for (const task of tasks) {
    const stage = taskStage(task);
    steps[stage].push({ id: `task-${task.id}`, title: String(task.title), status: task.status === 'done' ? 'done' : 'todo', task_id: String(task.id) });
  }

  const order = STAGES.map((stage) => stage.id);
  // A closed evening has passed every stage.
  const currentIndex = closed ? order.length : order.indexOf(stageNow);
  const stages: RouteStage[] = STAGES.map((stage, index) => ({
    ...stage,
    // A past stage with an open problem is not «done» (owner, 2026-10-02): it stays yellow and opens first.
    state: index < currentIndex ? (steps[stage.id].some((step) => step.status === 'attention') ? 'attention' : 'done') : index === currentIndex ? 'current' : 'upcoming',
    steps: steps[stage.id],
  }));
  // The nearest past stage with an open problem opens first; otherwise the current one.
  const currentNeedsAttention = steps[stageNow].some((step) => step.status === 'attention');
  const openStage = currentNeedsAttention ? stageNow : ([...stages].reverse().find((stage) => stage.state === 'attention')?.id || stageNow);

  return {
    evening: { id: String(evening.id), title: String(evening.title || ''), status: String(evening.status), format, starts_at: evening.starts_at },
    current_stage: stageNow,
    open_stage: openStage,
    stages,
  };
}
