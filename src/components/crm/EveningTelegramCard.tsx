import { countGames } from '../../lib/russianPlural';
import React, { useEffect, useState } from 'react';
import { CheckCircle2, Megaphone, RefreshCw, Send, TriangleAlert } from 'lucide-react';
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx';

type DestinationStatus = {
  id: string;
  name: string;
  active: boolean;
  configured: boolean;
  published: boolean;
  message_id: number | null;
  updated_at: string | null;
};

type StatusPayload = {
  canonical_format: string;
  can_adopt_club_post?: boolean;
  desired_destination_ids: string[];
  destinations: DestinationStatus[];
};

type RecruitmentSlot = {
  id: string;
  slot_number: number;
  starts_at: string;
  target_players: number;
  registered_players: number;
  needed_players: number;
  ready: boolean;
};

type RecruitmentState = {
  confirmed_players: number;
  unanswered_players: number;
  thinking_players: number;
  total_slots: number;
  ready_slots: number;
  underfilled_slot_count: number;
  all_slots_ready: boolean;
  slots: RecruitmentSlot[];
  underfilled_slots: RecruitmentSlot[];
  can_recruit: boolean;
};

interface EveningTelegramCardProps {
  eveningId: string;
  embedded?: boolean;
}

const request = async (url: string, options?: RequestInit) => {
  const response = await fetch(url, { credentials: 'same-origin', ...options });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.error || body?.message || `HTTP ${response.status}`);
  return body;
};

const slotTime = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });
};

export const EveningTelegramCard: React.FC<EveningTelegramCardProps> = ({ eveningId, embedded = false }) => {
  const [data, setData] = useState<StatusPayload | null>(null);
  const [recruitment, setRecruitment] = useState<RecruitmentState | null>(null);
  const [busy, setBusy] = useState<'sync' | 'recruit' | 'adopt' | null>(null);
  const [confirmRecruit, setConfirmRecruit] = useState(false);
  const [adoptionLink, setAdoptionLink] = useState('');
  const [confirmAdoption, setConfirmAdoption] = useState(false);
  const [restoreFirstGame, setRestoreFirstGame] = useState(false);
  const [firstGameTime, setFirstGameTime] = useState('');
  const canSubmitAdoption = Boolean(adoptionLink.trim() && (!restoreFirstGame || firstGameTime));
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = async () => {
    try {
      const [telegram, recruiting] = await Promise.all([
        request(`/api/telegram-settings/evenings/${encodeURIComponent(eveningId)}`),
        request(`/api/evenings/${encodeURIComponent(eveningId)}/recruitment-state`),
      ]);
      setData(telegram);
      setRecruitment(recruiting);
    } catch (err: any) {
      setError(err?.message || 'Не удалось узнать, что опубликовано в Telegram');
    }
  };

  useEffect(() => { void load(); }, [eveningId]);
  useEffect(() => {
    setAdoptionLink('');
    setConfirmAdoption(false);
    setRestoreFirstGame(false);
    setFirstGameTime('');
  }, [eveningId]);

  const sync = async () => {
    if (busy) return;
    setBusy('sync'); setError(null); setMessage(null);
    try {
      const result = await request(`/api/telegram-settings/actions/sync-evening/${encodeURIComponent(eveningId)}`, { method: 'POST' });
      const actions = Array.isArray(result?.results) ? result.results : [];
      const createdOrEdited = actions.filter((item: any) => item.action === 'created' || item.action === 'edited').length;
      const unchanged = actions.filter((item: any) => item.action === 'unchanged').length;
      const skipped = actions.filter((item: any) => item.action === 'skipped').length;
      setMessage(createdOrEdited
        ? `Telegram синхронизирован: ${createdOrEdited} публикац.`
        : unchanged
          ? 'Telegram вернул «сообщение не изменено».'
          : skipped
          ? 'Нужные группы Telegram пока не включены в «Ещё → Telegram».'
          : 'Публикации в Telegram в порядке.');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Не удалось обновить публикации в Telegram');
    } finally { setBusy(null); }
  };

  const adopt = async () => {
    if (busy || !data?.can_adopt_club_post || !canSubmitAdoption) return;
    setConfirmAdoption(false);
    setBusy('adopt'); setError(null); setMessage(null);
    try {
      const result = await request(`/api/telegram-settings/actions/adopt-club-post/${encodeURIComponent(eveningId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message_url: adoptionLink.trim(),
          ...(restoreFirstGame ? { first_game_time: firstGameTime } : {}),
        }),
      });
      const schedule = result?.first_game_time ? `Первая игра возвращена на ${result.first_game_time} по Москве. ` : '';
      setMessage(`${schedule}Существующий анонс обновлён. Новый пост и личные приглашения не отправлялись.`);
      setAdoptionLink('');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Не удалось обновить анонс. Повторите с той же ссылкой.');
    } finally { setBusy(null); }
  };

  const recruit = async () => {
    if (busy || !recruitment?.can_recruit) return;
    setConfirmRecruit(false);
    setBusy('recruit'); setError(null); setMessage(null);
    try {
      const result = await request(`/api/evenings/${encodeURIComponent(eveningId)}/announce-group`, { method: 'POST' });
      const sent = Number(result?.sent || 0);
      setMessage(sent > 0
        ? `Короткий анонс о недоборе по играм отправлен${sent > 1 ? ` в ${sent} Telegram-направления` : ''}.`
        : 'Добирающий анонс отправлен.');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Не удалось отправить добирающий анонс');
    } finally { setBusy(null); }
  };

  if (!data || (!data.desired_destination_ids.length && !error)) return null;

  const shortages = recruitment?.underfilled_slots || [];

  return (
    <section className={embedded ? 'rounded-[14px] border border-border-soft bg-surface-2 p-3' : 'rounded-[18px] border border-border-soft bg-surface-1 p-4'}>
      <div className="flex items-start gap-3">
        <span className={`grid shrink-0 place-items-center rounded-xl bg-accent-soft text-accent ${embedded ? 'h-9 w-9' : 'h-10 w-10'}`}><Send className="h-4.5 w-4.5" /></span>
        <div className="min-w-0 flex-1">
          <h3 className="text-[13px] font-black text-text-primary">Публикация в канал</h3>
          <p className="mt-1 text-[10px] leading-4 text-text-muted">Основной анонс и быстрый добор уходят в те же группы Telegram.</p>
        </div>
      </div>

      {data?.destinations?.length ? <div className="mt-3 space-y-1.5">
        {data.destinations.map((destination) => {
          const ready = destination.active && destination.configured;
          return <div key={destination.id} className="flex min-h-[38px] items-center gap-2 rounded-xl border border-border-soft bg-surface-1 px-3 text-[11px]">
            {destination.published ? <CheckCircle2 className="h-4 w-4 shrink-0 text-success" /> : ready ? <RefreshCw className="h-4 w-4 shrink-0 text-accent" /> : <TriangleAlert className="h-4 w-4 shrink-0 text-warning" />}
            <span className="min-w-0 flex-1 font-bold text-text-primary">{destination.name}</span>
            <span className="shrink-0 text-[10px] text-text-muted">{destination.published ? `#${destination.message_id}` : ready ? 'готово' : 'не настроено'}</span>
          </div>;
        })}
      </div> : null}

      {recruitment ? <div className={`mt-3 rounded-xl border px-3 py-3 ${shortages.length ? 'border-warning/30 bg-warning-soft' : 'border-success/30 bg-success-soft'}`}>
        <div className="flex items-center gap-2">
          <Megaphone className={`h-4 w-4 ${shortages.length ? 'text-warning' : 'text-success'}`} />
          <strong className="text-[11px] text-text-primary">{shortages.length ? 'Добор по играм' : 'Все игры набраны'}</strong>
        </div>

        {shortages.length ? <div className="mt-2 space-y-1.5">
          {shortages.map((slot) => <div key={slot.id} className="flex items-center justify-between gap-3 rounded-lg bg-surface-1/70 px-2.5 py-2 text-[10px]">
            <span className="font-bold text-text-primary">{slotTime(slot.starts_at)} · игра {slot.slot_number}</span>
            <span className="shrink-0 text-warning">{slot.registered_players}/{slot.target_players} · нужно {slot.needed_players}</span>
          </div>)}
        </div> : <p className="mt-1.5 text-[10px] leading-4 text-text-secondary">Каждая игра достигла своего целевого состава. Общий добирающий анонс не нужен.</p>}

        {recruitment.can_recruit ? <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => setConfirmRecruit(true)}
          className="mt-2 inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-warning px-3 text-[11px] font-bold text-black disabled:opacity-50"
        >
          <Megaphone className="h-4 w-4" />
          {busy === 'recruit' ? 'Публикуем…' : `Позвать в общий чат · ${countGames(shortages.length)} с недобором`}
        </button> : null}
      </div> : null}

      {message ? <p className="mt-3 rounded-xl bg-success-soft px-3 py-2 text-[10px] text-success">{message}</p> : null}
      {error ? <p className="mt-3 rounded-xl bg-danger-soft px-3 py-2 text-[10px] text-danger">{error}</p> : null}

      <button type="button" disabled={Boolean(busy)} onClick={() => void sync()} className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-border-soft bg-surface-1 text-[11px] font-bold text-text-primary disabled:opacity-50">
        <RefreshCw className={`h-4 w-4 ${busy === 'sync' ? 'animate-spin' : ''}`} /> {busy === 'sync' ? 'Синхронизируем…' : 'Синхронизировать основной анонс'}
      </button>

      {data.can_adopt_club_post ? (
        <details className="mt-2 rounded-xl border border-border-soft bg-surface-1 px-3 py-2.5 text-[11px] text-text-primary">
          <summary className="cursor-pointer font-bold">Обновить существующий пост</summary>
          <label className="mt-2 block">
            <span className="font-bold">Ссылка на сообщение в теме записи</span>
            <input
              type="url"
              inputMode="url"
              autoComplete="off"
              value={adoptionLink}
              onChange={(event) => setAdoptionLink(event.target.value)}
              placeholder="https://t.me/c/…"
              disabled={Boolean(busy)}
              className="mt-1 min-h-10 w-full rounded-lg border border-border-soft bg-surface-2 px-2 text-[12px]"
            />
          </label>
          <p className="mt-1 text-[10px] text-text-muted">Только этот пост. Без новой публикации и личной рассылки.</p>
          <label className="mt-2 flex min-h-10 items-center gap-2 font-bold">
            <input type="checkbox" checked={restoreFirstGame} disabled={Boolean(busy)}
              onChange={(event) => setRestoreFirstGame(event.target.checked)} className="h-4 w-4 shrink-0" />
            Вернуть пропавшую первую игру
          </label>
          {restoreFirstGame ? <label className="block">
            <span className="font-bold">Время первой игры по Москве</span>
            <input type="time" value={firstGameTime} onChange={(event) => setFirstGameTime(event.target.value)} disabled={Boolean(busy)}
              className="mt-1 min-h-10 w-full rounded-lg border border-border-soft bg-surface-2 px-2 text-[12px]" />
            <span className="mt-1 block text-[10px] text-text-muted">Добавится одна игра перед остальными. Время имеющихся записей не поменяется.</span>
          </label> : null}
          <button type="button" disabled={Boolean(busy) || !canSubmitAdoption} onClick={() => setConfirmAdoption(true)} className="mt-2 min-h-10 w-full rounded-lg bg-accent-soft px-2 font-bold text-accent disabled:opacity-50">
            {busy === 'adopt' ? 'Обновляем…' : 'Проверить и обновить'}
          </button>
        </details>
      ) : null}

      <ConfirmDialog
        open={confirmAdoption}
        title="Обновить этот пост в Telegram?"
        descriptionClassName="[overflow-wrap:anywhere]"
        description={`Проверь, что ссылка ведёт на старый анонс этого вечера. ${restoreFirstGame ? `Вернётся первая игра в ${firstGameTime} по Москве, остальное расписание сохранится. ` : ''}В пост подставятся данные вечера и кнопки записи. Новых сообщений не будет.\n${adoptionLink.trim()}`}
        confirmLabel="Обновить пост"
        busy={busy === 'adopt'}
        onCancel={() => setConfirmAdoption(false)}
        onConfirm={adopt}
      />

      <ConfirmDialog
        open={confirmRecruit}
        title="Дать короткий анонс о недоборе?"
        description={shortages.length
          ? `В общий Telegram уйдёт отдельное сообщение с недобором по ${shortages.length} играм. Основной анонс вечера не изменится.`
          : 'Все игры уже набраны.'}
        confirmLabel="Опубликовать"
        busy={busy === 'recruit'}
        onCancel={() => setConfirmRecruit(false)}
        onConfirm={() => void recruit()}
      />
    </section>
  );
};

export default EveningTelegramCard;
