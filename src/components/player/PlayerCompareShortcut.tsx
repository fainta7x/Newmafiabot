import {useState} from 'react';
import {comparisonScope,type PlayerComparisonScope} from '../../lib/playerComparisonIntent.ts';

type Filters=PlayerComparisonScope&{period_label?:string;format_label?:string;seasons?:Array<{key:string;label:string}>};
const button='ds-focus-ring min-h-11 rounded-xl border border-white/10 px-3 py-2 text-sm text-white/85';
export default function PlayerCompareShortcut({filters,onOpen}:{filters:Filters;onOpen:(scope:PlayerComparisonScope)=>void}){
 const [choosing,setChoosing]=useState(false);
 const scope=comparisonScope(filters);
 return <div className="mt-3 space-y-2" data-testid="profile-comparison-shortcut">
   <button type="button" className={button+' w-full text-left'} aria-expanded={!scope?choosing:undefined} onClick={()=>scope?onOpen(scope):setChoosing(v=>!v)}>Сравнить с другими игроками ›</button>
   {!scope&&choosing&&<div className="space-y-2 rounded-xl border border-white/10 p-3"><p className="text-xs leading-5 text-white/70">{filters.period==='recent10'?'Последние 10 игр у каждого свои. Для сравнения выберите общий период.':'Для сравнения выберите общий период.'}</p><p className="text-xs text-white/55">Формат: {filters.format_label||'Все форматы'}</p><div className="flex flex-wrap gap-2"><button className={button} type="button" onClick={()=>onOpen({period:'all',format:filters.format})}>Вся карьера</button>{(filters.seasons||[]).filter(s=>s.key&&s.key!=='all'&&s.key!=='season'&&s.key!=='recent10').map(s=><button type="button" className={button} key={s.key} onClick={()=>onOpen({period:s.key,format:filters.format})}>{s.label}</button>)}</div></div>}
 </div>;
}
