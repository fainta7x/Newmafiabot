import { useEffect, useState } from 'react';
import VenueAddress from '../public/VenueAddress.tsx';
import { getJson, sendJson } from '../../lib/requestJson.ts';
import { formatRubles } from '../../lib/formatRubleAmount.ts';

import type { ProgramActivity, ProgramRole } from '../../shared/newYearProgram.ts';

type EventProgramActivity = ProgramActivity & {playerCount:number; spectatorCount:number; myRole:ProgramRole|null};
type CustomEvent = {
  id: string; title: string; description?: string; cover_image_data_url?: string | null;
  starts_at: string; ends_at: string; signup_deadline?: string | null; venue?: string | null;
  program?: EventProgramActivity[] | null; status?: string;
  price_rub: number; participant_limit: number; participant_count: number; remaining_places?: number;
  registration_open: number; registration_status?: string | null; allow_guest: number; guest_count?: number;
  registration_roster?: { nickname: string; guest_count: number }[];
};

const date = (value: string) => new Date(value).toLocaleString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });

export default function PlayerCustomEventDetail({ eventId, onBack, onSaved }: { eventId: string; onBack: () => void; onSaved: () => void }) {
  const [event, setEvent] = useState<CustomEvent | null>(null);
  const [guest, setGuest] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = async () => {
    const body = await getJson<any>(`/api/custom-events/${encodeURIComponent(eventId)}`, 'Не удалось открыть событие');
    setEvent(body); setGuest(Number(body.guest_count || 0) === 1);
  };
  useEffect(() => { window.scrollTo(0,0); void load().catch((e) => setError(e.message)); }, [eventId]);
  const registered = event?.registration_status === 'registered';
  const save = async () => {
    if (!event) return; setBusy(true); setError('');
    try {
      const response = await fetch(`/api/custom-events/${encodeURIComponent(event.id)}/register`, { method: registered ? 'DELETE' : 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: registered ? undefined : JSON.stringify({ with_guest: guest }) });
      const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(body.error || 'Не удалось сохранить запись');
      await load(); onSaved();
    } catch (e: any) { setError(e.message || 'Не удалось сохранить запись'); } finally { setBusy(false); }
  };
  const saveChoice = async (item: EventProgramActivity, role: ProgramRole | null) => {
    if (!event || busy) return;
    setBusy(true);setError('');
    try {
      await sendJson(`/api/custom-events/${encodeURIComponent(event.id)}/program/${encodeURIComponent(item.id)}/choice`,'PUT',{role},'Не удалось сохранить запись');
      await load();
    } catch (e) {setError(e instanceof Error ? e.message : 'Не удалось сохранить запись');}
    finally {setBusy(false);}
  };
  const programOpen = Boolean(event?.status === 'published' && event.registration_open && Date.now() < new Date(event.starts_at).getTime() && (!event.signup_deadline || Date.now() < new Date(event.signup_deadline).getTime()));
  return <main className="min-h-screen bg-[#090a0d] px-3 pb-28 pt-3 text-white"><div className="mx-auto max-w-[430px]">
    <button type="button" onClick={onBack} className="min-h-10 rounded-xl bg-white/[0.05] px-3 text-xs font-semibold text-white/50">← События</button>
    {event ? <>
      {event.cover_image_data_url ? <img src={event.cover_image_data_url} alt="" className="mt-3 aspect-[16/9] w-full rounded-[24px] object-cover" /> : null}
      <header className={event.program ? "mt-3 overflow-hidden rounded-[24px] border border-emerald-200/20 bg-gradient-to-br from-emerald-950 via-[#102023] to-[#281224] p-5 shadow-lg shadow-black/30" : "mt-3 px-1"}><div className="text-[11px] font-semibold uppercase tracking-[0.15em] text-violet-200/60">{event.program ? "✶ 2LA Noire ✶" : "Ивент"}</div><h1 className="mt-1 text-2xl font-semibold">{event.title}</h1><p className="mt-2 text-sm text-white/55">{date(event.starts_at)} — {date(event.ends_at)}</p>{event.venue ? <VenueAddress venue={event.venue} className="mt-1 block text-sm text-white/55" /> : null}</header>
      {event.description ? <section className="mt-3 whitespace-pre-wrap rounded-[20px] border border-white/[0.07] bg-white/[0.035] p-3.5 text-sm leading-6 text-white/75">{event.description}</section> : null}
      <section className="mt-3 rounded-[20px] border border-white/[0.07] bg-white/[0.035] p-3.5 text-sm">
        <div className="flex justify-between gap-3"><span className="text-white/45">Участники</span><b>{event.participant_count}/{event.participant_limit}</b></div>
        <div className="mt-2 flex justify-between gap-3"><span className="text-white/45">Стоимость</span><b>{Number(event.price_rub) ? `${formatRubles(event.price_rub)}` : 'Бесплатно'}</b></div>
        {event.signup_deadline ? <div className="mt-2 flex justify-between gap-3"><span className="text-white/45">Запись до</span><b className="text-right">{date(event.signup_deadline)}</b></div> : null}
      </section>
      {!registered && Number(event.allow_guest) ? <label className="mt-3 flex min-h-12 items-center justify-between rounded-2xl border border-white/10 bg-white/[0.035] px-3.5 text-sm"><span>Возьму с собой +1</span><input type="checkbox" checked={guest} onChange={(e) => setGuest(e.target.checked)} className="h-5 w-5" /></label> : null}
      {error ? <p className="mt-3 rounded-xl bg-rose-300/[0.08] px-3 py-2 text-sm text-rose-100">{error}</p> : null}
      <button type="button" disabled={busy || (!registered && (!Number(event.registration_open) || Number(event.participant_count) >= Number(event.participant_limit)))} onClick={() => void save()} className={`mt-3 min-h-12 w-full rounded-2xl text-sm font-semibold disabled:opacity-40 ${registered ? 'bg-white/[0.08] text-white' : 'bg-white text-black'}`}>{busy ? 'Сохраняем…' : registered ? 'Отменить запись' : Number(event.registration_open) ? 'Записаться' : 'Запись закрыта'}</button>
      {registered ? <p className="mt-2 text-center text-xs text-emerald-200/70">Запись есть{Number(event.guest_count) ? ' вместе с гостем' : ''}</p> : null}
      {event.registration_roster ? (
        <section aria-labelledby="registration-roster-title" className="mt-4 rounded-[20px] border border-white/[0.07] bg-white/[0.035] p-3.5">
          <h2 id="registration-roster-title" className="text-sm font-semibold">Кто записался</h2>
          {event.registration_roster.length ? (
            <ul className="mt-2 divide-y divide-white/[0.07] text-sm">
              {event.registration_roster.map(({ nickname, guest_count }, index) => (
                <li key={index} className="flex items-start justify-between gap-3 py-2">
                  <span className="min-w-0 break-words text-white/85">{nickname}</span>
                  {guest_count ? <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-xs text-white/70">+{guest_count} гость</span> : null}
                </li>
              ))}
            </ul>
          ) : <p className="mt-2 text-sm text-white/55">Пока никто не записался.</p>}
        </section>
      ) : null}
      {event.program ? [false, true].map((exchange) => {
        const items = event.program!.filter((item) => Boolean(item.link) === exchange);
        const heading = exchange ? "Обмен подарками" : "Программа";
        return items.length ? <section key={heading} className="mt-6 space-y-3" aria-label={heading} data-testid={exchange ? "custom-event-gift-exchange" : "custom-event-program"}>
        <h2 className="text-xl font-semibold">{heading}</h2>
        {items.map((item) => <article key={item.id} className="rounded-2xl border border-emerald-100/15 bg-emerald-950/25 p-4">
          <h3 className="font-semibold">{item.name}</h3>
          {item.description ? <p className="mt-1 whitespace-pre-wrap text-sm text-white/70">{item.description}</p> : null}
          {item.link === 'santa' ? <a href="/player/santa" className="mt-2 inline-flex min-h-11 items-center rounded-xl bg-white/10 px-3 text-sm">Открыть Тайного Санту ›</a> : null}
          {!item.link && (item.playerLimit || item.spectatorLimit) ? <div className="mt-2 space-y-2">
            {!registered ? <p className="text-xs text-white/60">Чтобы выбрать роль, запишитесь на событие.</p> : null}
            {(['player','spectator'] as const).map((role)=>{
              const limit=role==='player'?item.playerLimit:item.spectatorLimit, count=role==='player'?item.playerCount:item.spectatorCount;
              if(!limit)return null;
              const selected=item.myRole===role;
              return <button key={role} type="button" aria-pressed={selected} disabled={busy || (!selected && (!registered || !programOpen || count>=limit))}
                onClick={()=>void saveChoice(item, selected ? null : role)}
                className="mr-2 min-h-11 rounded-xl bg-white/10 px-3 text-sm disabled:opacity-40">
                {role==='player'?'Игрок':'Зритель'} · {count}/{limit}{selected?' ✓':''}
              </button>;
            })}
          </div> : null}
        </article>)}
      </section> : null; }) : null}
    </> : !error ? <p className="mt-4 text-sm text-white/45">Загружаем событие…</p> : null}
    {!event && error ? <p className="mt-4 rounded-xl bg-rose-300/[0.08] px-3 py-2 text-sm text-rose-100">{error}</p> : null}
  </div></main>;
}
