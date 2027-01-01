import { useCallback, useEffect, useRef, useState } from 'react';
import { LFG_TAGS, LFG_TAG_LABELS, LFG_FORMATS, LFG_FORMAT_LABELS, lfgCompatible, type LfgTag, type LfgFormat, type LfgSnapshot, type LfgStatus } from '../../shared/lfg.ts';

const endpoint = '/api/player/lfg';
const empty: LfgStatus = { active:false,tags:[],format:'any',note:'' };
const button = 'ds-focus-ring rounded-xl border border-white/15 px-3 py-2 min-h-11 text-sm font-medium disabled:opacity-40';
const chip = (selected:boolean) => `${button} ${selected?'bg-white/15 border-white/45':'text-white/65'}`;
const labels = (tags:LfgTag[]) => tags.map(t=>LFG_TAG_LABELS[t]).join(' · ');
async function request(path='', method='GET', payload?:unknown,signal?:AbortSignal):Promise<LfgSnapshot>{
  const res=await fetch(endpoint+path,{method,credentials:'include',cache:'no-store',signal,...(payload===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})});
  const data=await res.json().catch(()=>null);
  if(!res.ok) throw new Error(typeof data?.error==='string'?data.error:'Не удалось загрузить поиск компании');
  if(!data||typeof data.day!=='string'||typeof data.self?.active!=='boolean'||!Array.isArray(data.self.tags)||!Array.isArray(data.candidates)||!Array.isArray(data.companies)||!Array.isArray(data.invitations)) throw new Error('Не удалось получить данные поиска компании');
  return data;
}

/** A tiny optional panel in the existing player list. No new navigation, no event or notification delivery. */
export default function PlayerLfgPanel({selfId}:{selfId:string}){
  const [expanded,setExpanded]=useState(false);
  const [data,setData]=useState<LfgSnapshot|null>(null);
  const [error,setError]=useState<string|null>(null);
  const [pending,setPending]=useState(false);
  const [note,setNote]=useState('');
  const noteDirty=useRef(false);
  const [interest,setInterest]=useState<LfgTag|null>(null);
  const [filterFormat,setFilterFormat]=useState<LfgFormat>('any');
  const mounted=useRef(true);
  const writing=useRef(false);
  const generation=useRef(0);
  const apply=useCallback((snapshot:LfgSnapshot)=>{setData(snapshot);setError(null);if(!noteDirty.current)setNote(snapshot.self.note);},[]);
  const refresh=useCallback(async()=>{
    if(writing.current)return;
    const serial=++generation.current;
    try{const result=await request();if(mounted.current&&serial===generation.current&&!writing.current)apply(result);}
    catch(e){if(mounted.current&&serial===generation.current&&!writing.current)setError(e instanceof Error?e.message:'Не удалось загрузить поиск компании');}
  },[apply]);
  useEffect(()=>{mounted.current=true;void refresh();return()=>{mounted.current=false;generation.current++;};},[refresh]);
  useEffect(()=>{if(expanded)void refresh();},[expanded,refresh]);
  // Invitations are only valid for a player who opted in today. Keep their
  // collapsed badge current without polling inactive collapsed panels.
  const watching=expanded||data?.self.active===true;
  useEffect(()=>{
    if(!watching)return;
    const whenVisible=()=>{if(document.visibilityState==='visible')void refresh();};
    const timer=window.setInterval(whenVisible,30_000);
    document.addEventListener('visibilitychange',whenVisible);
    return()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',whenVisible);};
  },[watching,refresh]);
  const mutate=async(path:string,method:string,body:unknown)=>{
    if(writing.current)return;writing.current=true;generation.current++;setPending(true);setError(null);
    try{const result=await request(path,method,body);if(mounted.current)apply(result);}
    catch(e){if(mounted.current)setError(e instanceof Error?e.message:'Не удалось сохранить');}
    finally{writing.current=false;if(mounted.current)setPending(false);}
  };
  const self=data?.self||empty;
  const setStatus=(changes:Partial<LfgStatus>)=>void mutate('/status','PUT',{...self,...changes});
  const candidates=(data?.candidates||[]).filter(p=>(!interest||p.tags.includes(interest))&&lfgCompatible(filterFormat,p.format));
  const respond=(id:string,action:string)=>void mutate(`/companies/${encodeURIComponent(id)}/respond`,'POST',{action});
  return <section className="rounded-2xl border border-white/10 bg-white/[.045] p-3" data-testid="player-lfg">
    <button className="ds-focus-ring flex min-h-11 w-full items-center justify-between gap-2 rounded-xl text-left" type="button" aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}>
      <span className="min-w-0"><span className="block text-sm font-semibold">Ищу активность сегодня</span><span className="mt-1 block text-xs text-white/60">{data?(self.active?'Статус включён':`${data.candidates.length} ищут компанию`):'Найти компанию на сегодня'}<span aria-live="polite" aria-atomic="true">{data?.invitations.length?` · Приглашения: ${data.invitations.length}`:''}</span></span></span><span className="shrink-0 text-white/65" aria-hidden="true">{expanded?'⌃':'⌄'}</span>
    </button>
    {expanded&&<div className="mt-3 space-y-4 border-t border-white/10 pt-3">
      {error&&<div role="alert" className="rounded-xl bg-red-900/20 p-3 text-xs text-red-200"><p>{error}</p><button className={`${button} mt-2`} type="button" onClick={()=>void refresh()} disabled={pending}>Повторить</button></div>}
      {!data?<p role="status" className="text-sm text-white/55">{error?'Данные не загружены':'Загрузка…'}</p>:<>
        <button type="button" role="switch" aria-checked={self.active} className={`${button} w-full text-left flex justify-between items-center`} disabled={pending} onClick={()=>setStatus({active:!self.active})}><span>Ищу активность сегодня</span><span>{self.active?'Вкл':'Выкл'}</span></button>
        {self.active&&<div className="space-y-3"><p className="text-xs text-white/55">До конца дня. Ты сам выбираешь, кому отвечать.</p><div className="flex flex-wrap gap-2" aria-label="Интересы">{LFG_TAGS.map(t=><button type="button" key={t} aria-pressed={self.tags.includes(t)} className={chip(self.tags.includes(t))} disabled={pending} onClick={()=>setStatus({tags:self.tags.includes(t)?self.tags.filter(v=>v!==t):[...self.tags,t]})}>{LFG_TAG_LABELS[t]}</button>)}</div>
          <div className="flex flex-wrap gap-2" aria-label="Формат моей активности">{LFG_FORMATS.map(f=><button type="button" key={f} aria-pressed={self.format===f} className={chip(self.format===f)} disabled={pending} onClick={()=>setStatus({format:f})}>{LFG_FORMAT_LABELS[f]}</button>)}</div>
          <label className="block text-xs text-white/70">Дополнительный статус (необязательно)<input value={note} maxLength={140} className="mt-1 min-h-11 w-full rounded-xl border border-white/15 bg-black/20 px-3 text-sm text-white" placeholder="Свободен после восьми" onChange={e=>{noteDirty.current=true;setNote(e.target.value)}} /></label>
          {note!==self.note&&<button type="button" className={button} disabled={pending} onClick={()=>{noteDirty.current=false;setStatus({note})}}>Сохранить статус</button>}
        </div>}
        {data.invitations.length>0&&<div className="space-y-2"><h3 className="text-sm font-semibold">Приглашения</h3>{data.invitations.map(i=><div key={i.company_id} className="space-y-2 rounded-xl border border-white/10 p-3"><p className="text-sm">{i.owner_nickname} приглашает: {LFG_TAG_LABELS[i.tag]} · {LFG_FORMAT_LABELS[i.format]}</p><div className="flex flex-wrap gap-2"><button className={button} type="button" disabled={pending} onClick={()=>respond(i.company_id,'accept')}>Принять</button><button className={button} type="button" disabled={pending} onClick={()=>respond(i.company_id,'decline')}>Отказаться</button></div></div>)}</div>}
        <div className="space-y-2"><h3 className="text-sm font-semibold">Кто ищет сегодня</h3><div className="flex flex-wrap gap-2" aria-label="Фильтр интересов"><button type="button" className={chip(interest===null)} onClick={()=>setInterest(null)}>Все</button>{LFG_TAGS.map(t=><button type="button" key={t} aria-pressed={interest===t} className={chip(interest===t)} onClick={()=>setInterest(t)}>{LFG_TAG_LABELS[t]}</button>)}</div><div className="flex flex-wrap gap-2" aria-label="Фильтр формата">{LFG_FORMATS.map(f=><button key={f} type="button" aria-pressed={filterFormat===f} className={chip(filterFormat===f)} onClick={()=>setFilterFormat(f)}>{f==='any'?'Любой формат':LFG_FORMAT_LABELS[f]}</button>)}</div>
          {interest&&self.active&&self.tags.includes(interest)&&lfgCompatible(self.format,filterFormat)&&<button type="button" className={`${button} w-full bg-white/10`} disabled={pending} onClick={()=>void mutate('/companies','POST',{tag:interest,format: filterFormat==='any'?self.format:filterFormat})}>Собрать компанию · {LFG_TAG_LABELS[interest]}</button>}
          {candidates.length===0?<p className="text-xs leading-5 text-white/55">В этой выборке пока никто не ищет компанию.</p>:candidates.map(p=><article key={p.player_id} className="rounded-xl border border-white/10 p-3"><p className="break-words text-sm font-medium">{p.nickname}</p><p className="mt-1 break-words text-xs text-white/60">{[labels(p.tags),LFG_FORMAT_LABELS[p.format]].filter(Boolean).join(' · ')}</p>{p.note&&<p className="mt-1 break-words text-xs text-white/70">{p.note}</p>}</article>)}
        </div>
        {data.companies.length>0&&<div className="space-y-3"><h3 className="text-sm font-semibold">Мои компании сегодня</h3>{data.companies.map(g=>{const owner=g.owner_id===selfId;const matches=self.active&&self.tags.includes(g.tag)&&lfgCompatible(self.format,g.format)?data.candidates.filter(c=>c.tags.includes(g.tag)&&lfgCompatible(c.format,g.format)&&!g.invites.some(i=>i.player_id===c.player_id)):[];return <div key={g.id} className="space-y-2 rounded-xl border border-white/10 p-3"><h4 className="text-sm font-semibold break-words">{LFG_TAG_LABELS[g.tag]} · {LFG_FORMAT_LABELS[g.format]}</h4><p className="text-xs text-white/60">{g.owner_nickname}{g.invites.filter(i=>i.state==='accepted').map(i=>` · ${i.nickname}`).join('')}</p>{owner&&g.invites.filter(i=>i.state==='pending').map(i=><p className="text-xs text-white/55" key={i.player_id}>Ждём ответ: {i.nickname}</p>)}{owner&&matches.map(p=><button type="button" className={`${button} w-full text-left`} key={p.player_id} disabled={pending} onClick={()=>void mutate(`/companies/${encodeURIComponent(g.id)}/invite`,'POST',{player_id:p.player_id})}>Пригласить {p.nickname}</button>)}<button type="button" className={button} disabled={pending} onClick={()=>respond(g.id,owner?'close':'leave')}>{owner?'Закрыть компанию':'Выйти'}</button></div>})}</div>}
      </>}
    </div>}
  </section>;
}
