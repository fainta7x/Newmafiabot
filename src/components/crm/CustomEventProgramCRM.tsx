import { useState } from 'react';
import { getJson, sendJson } from '../../lib/requestJson.ts';
import { newYearProgramSeed, type ProgramActivity, type ProgramRole } from '../../shared/newYearProgram.ts';

type Person = { id: string; nickname: string };
type State = { program: ProgramActivity[]; eventRoster: Array<Person & { guest_count: number }>;
  choices: Array<{ activity_id: string; player_id: string; nickname: string; role: ProgramRole }>;
  santa: {participants: Person[]; notParticipating: Person[]} | null };
const input = 'mobile-field w-full';
const button = 'min-h-11 rounded-xl border border-white/15 px-3 text-sm disabled:opacity-40';

export default function CustomEventProgramCRM({eventId}: {eventId: string}) {
  const api = `/api/custom-events/${encodeURIComponent(eventId)}/program`;
  const [state,setState] = useState<State|null>(null);
  const [program,setProgram] = useState<ProgramActivity[]>([]);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const load = async () => {
    const data = await getJson<State>(`${api}/manage`, 'Не удалось загрузить программу');
    setState(data); setProgram(data.program);
  };
  const save = async () => {
    setBusy(true);setError('');
    try { await sendJson(api, 'PUT', {program}, 'Не удалось сохранить программу'); await load(); }
    catch (e) {setError(e instanceof Error ? e.message : 'Не удалось сохранить программу');}
    finally {setBusy(false);}
  };
  const set = (id: string, patch: Partial<ProgramActivity>) => setProgram((old) => old.map((item) => item.id === id ? {...item,...patch} : item));
  return <details onToggle={(e) => {if(e.currentTarget.open && !state) void load().catch((x)=>setError(x.message));}} className="mt-3 space-y-3 rounded-xl bg-white/[0.04] p-3">
    <summary className="cursor-pointer text-sm font-semibold">Программа и участники</summary>
    {error ? <p role="alert" className="text-sm text-rose-200">{error}</p> : null}
    {state ? <>
      <p className="text-xs text-white/65">Пустой лимит оставляет запись на эту роль закрытой. Программа черновика видна только организаторам.</p>
      {!program.length ? <button type="button" className={button} onClick={() => setProgram(newYearProgramSeed)}>Добавить программу новогоднего корпоратива</button> : null}
      {program.map((item) => <fieldset key={item.id} className="space-y-2 rounded-xl border border-white/10 p-2">
        <label className="block text-xs">Название<input value={item.name} className={input} onChange={(e)=>set(item.id,{name:e.target.value})}/></label>
        <label className="block text-xs">Описание<textarea value={item.description} className={input} onChange={(e)=>set(item.id,{description:e.target.value})}/></label>
        {!item.link ? <div className="grid grid-cols-2 gap-2">
          <label className="text-xs">Мест для игроков<input type="number" min={1} max={1000} value={item.playerLimit ?? ''} className={input} onChange={(e)=>set(item.id,{playerLimit:e.target.value ? Number(e.target.value) : null})}/></label>
          <label className="text-xs">Мест для зрителей<input type="number" min={1} max={1000} value={item.spectatorLimit ?? ''} className={input} onChange={(e)=>set(item.id,{spectatorLimit:e.target.value ? Number(e.target.value) : null})}/></label>
        </div> : <p className="text-xs text-white/65">Отдельной записи нет.</p>}
        {(['player','spectator'] as const).map((role) => {
          const names = state.choices.filter((choice)=>choice.activity_id === item.id && choice.role === role);
          return names.length ? <p key={role} className="text-xs">{role === 'player' ? 'Игроки' : 'Зрители'}: {names.map((p)=>p.nickname).join(', ')}</p> : null;
        })}
        <button type="button" className={button} onClick={()=>setProgram((old)=>old.filter((row)=>row.id!==item.id))}>Убрать из программы</button>
      </fieldset>)}
      <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={program.length >= 30} onClick={()=>setProgram((old)=>[...old,{id:crypto.randomUUID(),name:'',description:'',playerLimit:null,spectatorLimit:null}])}>Добавить активность</button><button type="button" className={button} onClick={()=>void save()} disabled={busy || program.some((row)=>!row.name.trim())}>Сохранить программу</button></div>
      <p className="text-sm">Записались на событие ({state.eventRoster.length}): {state.eventRoster.map((p)=>p.nickname+(p.guest_count?' +1':'')).join(', ') || 'пока никто'}</p>
      {state.santa ? <section className="space-y-1 text-sm"><h4 className="font-semibold">Тайный Санта</h4>
        <p>Участвуют ({state.santa.participants.length}): {state.santa.participants.map((p)=>p.nickname).join(', ') || 'пока никто'}</p>
        <p>Записаны на событие, но не участвуют ({state.santa.notParticipating.length}): {state.santa.notParticipating.map((p)=>p.nickname).join(', ') || 'никого'}</p>
      </section> : null}
    </> : null}
  </details>;
}
