import { organizerJson } from '../../lib/organizerAuth.ts';
import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';

/**
 * «Перенести начало»: moves a draft or published evening to a new date/time.
 * Remap game preferences by time. Public correction is an explicit choice.
 */
const moscowParts = (value: string) => {
  const date = new Date(value);
  return {
    day: date.toLocaleDateString('sv-SE', { timeZone: 'Europe/Moscow' }),
    time: date.toLocaleTimeString('ru-RU', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit' }),
  };
};

type Notice = {
  telegram_status: string;
  vk_status: string;
  personal_status: string;
  retry_available: boolean;
};

export const EveningStartTimeEditor = ({ eveningId, startsAt, onMoved, status = 'published' }: {
  eveningId: string;
  startsAt: string;
  status?: string;
  onMoved: (event: { starts_at: string; ends_at: string | null }) => void;
}) => {
  const current = moscowParts(startsAt);
  const [open, setOpen] = useState(false);
  const [time, setTime] = useState(current.time);
  const [day, setDay] = useState(current.day);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [publishPost, setPublishPost] = useState(false);
  const [unmatched, setUnmatched] = useState<Array<{nickname:string;times:string[]}>>([]);
  const noticeUrl = `/api/evenings/${encodeURIComponent(eveningId)}/reschedule-notice`;
  const loadNotice = async () => {
    try {
      const body = await organizerJson<any>(noticeUrl, 'Не удалось загрузить уведомления');
      setNotice(body.notice || null);
    } catch { /* The time editor remains usable while status is temporarily unavailable. */ }
  };
  useEffect(() => { void loadNotice(); }, [eveningId, startsAt]);

  const retry = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const body = await organizerJson<any>(`${noticeUrl}/retry`, 'Не удалось повторить уведомления', { method: 'POST' });
      if (body.paused) throw new Error('Отправка публикаций сейчас приостановлена');
      setNotice(body.notice || null);
      setMessage('Повторная отправка обработана. Проверьте статусы Telegram и ВК.');
    } catch (error: any) {
      setError(error?.message || 'Не удалось повторить уведомления');
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (busy || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time)) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    setUnmatched([]);
    try {
      const url = `/api/evenings/${encodeURIComponent(eveningId)}/slots`;
      const plan = await organizerJson<any>(url, 'Не удалось загрузить игры вечера');
      const body = await organizerJson<any>(url, 'Не удалось перенести начало', {
        method: 'PUT',
        body: JSON.stringify({
          planned_slots: plan.event.slot_count,
          slot_duration_minutes: plan.event.slot_duration_minutes,
          price_per_game: plan.event.price_per_game,
          starts_at: `${day}T${time}:00+03:00`,
          publish_reschedule_post: status === 'published' && publishPost,
        }),
      });
      onMoved({ starts_at: body.event.starts_at, ends_at: body.event.ends_at ?? null });
      await loadNotice();
      setUnmatched(body.reschedule?.unmatched || []);
      setMessage(`Начало перенесено на ${day} в ${time}. Запись пересчитана по времени${status === 'published' && !publishPost ? ', без отдельного публичного поста' : ''}.`);
      setOpen(false);
    } catch (err: any) {
      setError(err?.message || 'Не удалось перенести начало');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="evening-start-time">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-[12px] text-text-secondary"><Clock className="h-4 w-4" /> Начало: <b className="text-text-primary">{current.day} · {current.time}</b></span>
        {!open ? <button type="button" onClick={() => { setTime(current.time); setDay(current.day); setPublishPost(false); setOpen(true); }} className="min-h-[44px] rounded-[10px] border border-border-soft bg-surface-2 px-3 text-[12px] font-semibold text-text-primary">Перенести начало</button> : null}
      </div>
      {open ? <div className="mt-2 flex flex-wrap items-center gap-2">
        <input type="date" value={day} onChange={(event) => setDay(event.target.value)} aria-label="Новая дата вечера" className="min-h-[44px] min-w-[136px] flex-1 rounded-[10px] border border-border-soft bg-surface-2 px-3 font-mono text-[14px] text-text-primary" />
        <input type="time" value={time} onChange={(event) => setTime(event.target.value)} aria-label="Новое время начала" className="min-h-[44px] flex-1 rounded-[10px] border border-border-soft bg-surface-2 px-3 font-mono text-[14px] text-text-primary" />
        <p className="w-full text-[12px] leading-5 text-text-secondary">Запись остаётся на прежнее время. Если такой игры нет — на ближайшую не раньше выбранного времени.</p>
        {status === 'published' ? <label className="flex min-h-11 w-full items-start gap-2 rounded-[10px] bg-surface-2 p-2 text-[12px] leading-5 text-text-primary"><input type="checkbox" checked={publishPost} disabled={busy} onChange={event=>setPublishPost(event.target.checked)} className="mt-1 h-4 w-4 shrink-0" /><span>Опубликовать пост о переносе в Telegram и ВК<span className="mt-1 block text-text-secondary">Личные уведомления и обновление анонсов — в любом случае.</span></span></label> : null}
        <button type="button" disabled={busy || (day === current.day && time === current.time)} onClick={() => void save()} className="min-h-[44px] rounded-[10px] bg-accent px-3 text-[12px] font-bold text-white disabled:opacity-50">Сохранить</button>
        <button type="button" disabled={busy} onClick={() => setOpen(false)} className="min-h-[44px] rounded-[10px] px-2 text-[12px] text-text-muted">Отмена</button>
      </div> : null}
      {notice && [notice.telegram_status, notice.vk_status, notice.personal_status].some((status) => !['published', 'queued', 'skipped'].includes(status)) ? (
        <div className="mt-2 space-y-2 rounded-[12px] border border-warning/40 bg-warning-soft px-3 py-3 text-[12px] text-text-primary">
          <p>Уведомления о переносе дошли не везде: Telegram — {notice.telegram_status === 'published' ? '✓' : notice.telegram_status === 'skipped' ? 'не требуется' : 'не отправлено'},
            {' '}ВК — {notice.vk_status === 'published' ? '✓' : notice.vk_status === 'skipped' ? 'не требуется' : 'не отправлено'},
            {' '}личные — {notice.personal_status === 'queued' ? 'поставлены в очередь' : 'нужен повтор'}.</p>
          <button type="button" disabled={busy || !notice.retry_available} onClick={() => void retry()}
            className="min-h-10 rounded-[10px] border border-warning/40 bg-surface-1 px-3 font-semibold disabled:opacity-50">
            Повторить недоставленные
          </button>
        </div>
      ) : null}
      {unmatched.length ? <div role="status" className="mt-2 rounded-[12px] bg-warning-soft p-3 text-[12px] leading-5 text-text-primary"><p className="font-semibold">Некоторые выбранные времена выходят за новое расписание.</p><p>Остальные игры сохранены. Проверьте планы этих игроков:</p>{unmatched.map((row,index)=><p key={index}>{row.nickname}: {row.times.map(value=>moscowParts(value).time).join(', ')}</p>)}</div> : null}
      {message ? <p className="mt-2 rounded-[12px] bg-success-soft px-3 py-2 text-[11px] text-success">{message}</p> : null}
      {error ? <p className="mt-2 rounded-[12px] bg-danger-soft px-3 py-2 text-[11px] text-danger">{error}</p> : null}
    </div>
  );
};

export default EveningStartTimeEditor;
