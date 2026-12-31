import { useState } from 'react';
import { useTableDisplay } from './TableDisplayContext.tsx';
import { TABLE_CUE_TEXT, type TableCue } from '../../shared/tableDisplay.ts';
// The judge's video input is separate from the secret tabletop display and OBS.
export function parseJudgeCameraUrl(value:string):string|null {
  try { const url=new URL(value.trim()); return url.protocol==='https:'&&!url.username&&!url.password?url.href:null; }
  catch { return null; }
}
const CUES:TableCue[]=['deal-start','night','agreement','sheriff-sign','free-seating','shooting','don','sheriff','sleep','morning','miss','stop'];
export function TableDisplayControls(){const display=useTableDisplay();const [seat,setSeat]=useState(1);const [fouls,setFouls]=useState(1);const [copied,setCopied]=useState(false);if(!display)return null;
const camera=parseJudgeCameraUrl(display.cameraUrl);
return <section className="mt-4 rounded-2xl border border-white/10 bg-white/5 p-3 space-y-3" data-testid="table-display-controls">
  <div className="font-bold">Экран стола · удалённый судья</div><p className="text-xs text-white/60">1. Подключи экран. 2. Скопируй его ссылку и отправь себе на телефон или планшет. 3. Открой её там. Это не ссылка OBS.</p>
  <div className="rounded-xl border border-white/10 bg-black/20 p-3 space-y-2" data-testid="judge-camera-link">
    <div className="flex items-center justify-between gap-2"><label htmlFor="judge-camera-url" className="font-semibold text-sm">Камера стола</label><span className="text-xs text-white/50">{camera?'Ссылка задана':'Не подключена'}</span></div>
    <p className="text-xs text-white/60">Прямая трансляция для судьи, отдельно от игрового экрана. Пока источник задаётся вручную; собственная видеосвязь ещё не подключена.</p>
    <input id="judge-camera-url" type="url" inputMode="url" placeholder="https://…" className="w-full min-h-11 rounded-lg bg-black text-base p-2 text-white" value={display.cameraUrl} onChange={event=>display.setCameraUrl(event.target.value)} />
    {display.cameraUrl.trim()&&!camera&&<p role="alert" className="text-xs text-rose-300">Укажи HTTPS-ссылку на просмотр камеры.</p>}
    {camera?<a className="block min-h-11 rounded-lg border border-white/20 p-2 text-center text-sm" href={camera} target="_blank" rel="noopener noreferrer">Открыть видео стола</a>:<button className="w-full rounded-lg border border-white/10 p-2 text-xs text-white/35" type="button" disabled>Открыть видео стола</button>}
  </div>
  {!display.paired?<button type="button" disabled={display.busy} className="w-full rounded-xl bg-white py-3 text-black font-bold" onClick={()=>void display.pair()}>Подключить экран</button>:<>
   <div className="flex justify-between gap-2 text-xs"><span className={display.status?.connected?'text-emerald-300':'text-amber-300'}>{display.status?.connected?'Экран на связи':'Ожидаем экран'}</span><span>{display.status?.connected&&display.status.ackSequence===display.status.sequence?'Сигнал подтверждён':'—'}</span></div>
   <input aria-label="Приватная ссылка экрана стола" className="w-full min-h-11 rounded-lg bg-black text-base p-2 text-white/70" readOnly value={display.link||''} onFocus={e=>e.target.select()}/>
   <div className="grid grid-cols-2 gap-2"><button className="min-h-11 rounded-lg border border-white/15 p-2" type="button" onClick={()=>{if(display.link)void navigator.clipboard.writeText(display.link).then(()=>setCopied(true)).catch(()=>setCopied(false));}}>{copied?'Ссылка скопирована':'Скопировать ссылку'}</button><button className="min-h-11 rounded-lg border border-white/15 p-2" type="button" onClick={()=>display.link&&window.open(display.link,'_blank','popup,width=800,height=550,noopener,noreferrer')}>Открыть экран</button></div>
   <div className="grid grid-cols-2 gap-2">{CUES.map(cue=><button type="button" key={cue} className="min-h-11 rounded-lg border border-white/15 p-2 text-xs" onClick={()=>void display.send({kind:'cue',cue})}>{TABLE_CUE_TEXT[cue]}</button>)}</div>
   <div className="flex flex-wrap items-center gap-2"><label className="text-xs" htmlFor="table-display-seat">Номер</label><select id="table-display-seat" className="min-h-11 rounded-lg bg-black p-2 text-base" value={seat} onChange={event=>setSeat(Number(event.target.value))}>{Array.from({length:10},(_,i)=><option key={i+1}>{i+1}</option>)}</select>{(['speech','vote','killed'] as const).map(cue=><button className="min-h-11 rounded-lg border border-white/15 p-2 text-xs" type="button" key={cue} aria-label={`${TABLE_CUE_TEXT[cue]} ${seat}`} onClick={()=>void display.send({kind:'cue',cue,seat})}>{({speech:'Речь',vote:'Голос.',killed:'Убит'})[cue]}</button>)}</div>
   <div className="flex flex-wrap items-center gap-2"><label className="text-xs" htmlFor="table-display-foul">Фол</label><select id="table-display-foul" className="min-h-11 rounded-lg bg-black p-2 text-base" value={fouls} onChange={e=>setFouls(Number(e.target.value))}>{[1,2,3,4].map(n=><option key={n}>{n}</option>)}</select><button type="button" className="min-h-11 rounded-lg border border-white/15 p-2 text-xs" onClick={()=>void display.send({kind:'cue',cue:'foul',seat,count:fouls})}>Объявить фол</button><button type="button" className="min-h-11 rounded-lg border border-white/15 p-2 text-xs" onClick={()=>void display.send({kind:'cue',cue:'technical',seat})}>Тех. фол</button></div>
   <div className="grid grid-cols-2 gap-2"><button type="button" className="rounded-lg border border-white/15 py-3" onClick={()=>void display.send({kind:'music',action:'start'})}>Включить музыку</button><button type="button" className="rounded-lg border border-white/15 py-3" onClick={()=>void display.send({kind:'music',action:'stop'})}>Выключить музыку</button></div>
   <div className="grid grid-cols-2 gap-2"><button className="rounded-lg bg-white py-3 text-black font-bold" type="button" onClick={()=>void display.send({kind:'blank'})}>Погасить экран</button><button className="rounded-lg border border-white/15 py-3" type="button" onClick={()=>{setCopied(false);void display.disconnect();}}>Отключить</button></div>
  </>}{display.error&&<p role="alert" className="text-xs text-rose-300">{display.error}</p>}
</section>}
