import { GAME_ROLES } from '../../shared/gameRoles.ts';
import { tableCheckLabel, type TableSignal } from '../../shared/tableDisplay.ts';
import { RoleCard } from '../ui/RoleCard.tsx';
/** Only this command is rendered. The screen never receives a table or a hidden state. */
export function TableDisplaySurface({signal}:{signal:TableSignal}) {
  return <div data-testid="table-display-surface" className="relative grid min-h-full w-full place-items-center overflow-hidden bg-black text-white" style={{fontFamily:'system-ui,sans-serif'}}>
    {signal.kind==='card' && <div className="flex w-full max-w-[min(48dvh,100%)] flex-col items-center gap-[min(1.25rem,3dvh)] p-[min(1rem,3dvh)]" data-testid="table-display-card"><RoleCard role={signal.role}/><h1 className="text-[clamp(1.5rem,min(8vw,9dvh),5rem)] font-black text-center">{GAME_ROLES[signal.role].label}</h1></div>}
    {signal.kind==='check' && <div className="flex flex-col items-center gap-[min(1rem,3dvh)] p-[min(1.25rem,3dvh)] text-center" data-testid="table-display-check"><span className="text-[clamp(1.5rem,min(7vw,10dvh),5rem)] font-bold">№{signal.seat}</span><span className={`text-[clamp(2rem,min(13vw,20dvh),10rem)] font-black leading-none ${signal.checker==='sheriff' ? (signal.positive?'text-white':'text-red-500') : (signal.positive?'text-emerald-400':'text-white')}`}>{tableCheckLabel(signal)}</span></div>}
    {signal.kind==='cue' && signal.cue==='deal' && <div className="w-full max-w-[1000px] px-[min(1.25rem,4vw)] py-[min(1.25rem,3dvh)] text-center" data-testid="table-display-deal-prompt">
      <div className="text-[clamp(1.5rem,min(7vw,10dvh),5rem)] font-black">Игрок №{signal.seat}</div>
      <p className="mt-1 text-[clamp(1rem,min(4vw,6dvh),2.7rem)] text-white/85">Проснитесь, выберите карту</p>
      <div className="mx-auto mt-[min(1.25rem,3dvh)] flex max-w-[900px] flex-wrap justify-center gap-[min(0.75rem,2dvh)]">{Array.from({length:signal.count??0},(_,i)=><div key={i} className="grid aspect-[3/4] w-[clamp(2.5rem,min(12vw,14dvh),6.5rem)] place-items-center rounded-lg border-2 border-white/40 bg-neutral-900 text-[clamp(1.3rem,min(5vw,8dvh),3rem)] font-black" aria-label={`Закрытая карта №${i+1}`}>{i+1}</div>)}</div>
    </div>}
    {signal.kind==='timer' && <div className="text-center p-4" data-testid="table-display-timer">{signal.seat && <p className="text-[clamp(1.3rem,5vw,3rem)] text-white/70">Речь №{signal.seat}</p>}<strong className="font-mono font-black text-[clamp(3rem,min(25vw,55dvh),16rem)] tabular-nums leading-none">{signal.seconds}</strong></div>}
  </div>;
}
