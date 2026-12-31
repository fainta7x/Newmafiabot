import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { organizerHeaders } from '../../lib/organizerAuth.ts';
import { LocalTableDisplay } from './localTableDisplay.ts';
import { TEST_GAME_ID } from '../../lib/testGameSandbox.ts';
import type { TableSignal } from '../../shared/tableDisplay.ts';

type Pair = { displayKey:string; controllerKey:string; expiresAt:number; local?:LocalTableDisplay };
type Status = {sequence:number; ackSequence:number; connected:boolean; expiresAt:number; visible:boolean};
export type TableControl = { cameraUrl:string; setCameraUrl:(url:string)=>void; paired:boolean; status:Status|null; link:string|null; error:string; busy:boolean; pair:()=>Promise<void>; disconnect:()=>Promise<void>; send:(signal:TableSignal)=>Promise<boolean>; ensureBlank:()=>Promise<boolean> };
const Context=createContext<TableControl|null>(null);
export const useTableDisplay=()=>useContext(Context);
const pilotMode=()=>typeof window!=='undefined'&&window.location.pathname==='/e2e/live-game.html'&&new URLSearchParams(window.location.search).get('pilot')==='1';
const automaticPilot=()=>pilotMode()&&new URLSearchParams(window.location.search).get('autoTable')==='1';
const pilotJudgeKey=typeof window!=='undefined'&&pilotMode()?new URLSearchParams(window.location.hash.slice(1)).get('judge')||'':'';
const base=(gameId:number)=>pilotMode()?'/pilot-api/table-display':`/api/games/${gameId}/table-display`;
async function query<T>(path:string,method:string,controllerKey?:string,body?:unknown):Promise<T> {
  const r=await fetch(path,{method,credentials:'include',cache:'no-store',signal:AbortSignal.timeout(1500),headers:{...(pilotMode()?{'Content-Type':'application/json','X-Pilot-Judge-Key':pilotJudgeKey}:organizerHeaders()),...(controllerKey?{'X-Table-Controller-Key':controllerKey}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const data=await r.json().catch(()=>({})); if(!r.ok)throw Error(data.error||'Экран не отвечает'); return data as T;
}
export function TableDisplayProvider({gameId,children}:{gameId:number;children:ReactNode}) {
  const [session,setSession]=useState<Pair|null>(null),[status,setStatus]=useState<Status|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [cameraUrl,setCameraUrl]=useState('');
  const automaticStarted=useRef(false);
  const live=useRef<Pair|null>(null), seq=useRef(0), privateUntil=useRef(0),queue=useRef<Promise<unknown>>(Promise.resolve());
  const pair=useCallback(async()=>{setBusy(true);setError('');try{const local=gameId===TEST_GAME_ID&&!pilotMode()?new LocalTableDisplay():null;const p=local?{displayKey:local.key,controllerKey:'',expiresAt:local.status().expiresAt,local}:await query<Pair>(`${base(gameId)}/pair`,'POST');live.current=p;seq.current=0;privateUntil.current=0;setStatus(null);setSession(p);}catch(e){setError((e as Error).message);}finally{setBusy(false);}},[gameId]);
  useEffect(()=>{if(automaticPilot()&&!automaticStarted.current&&pilotJudgeKey){automaticStarted.current=true;void pair();}},[pair]);
  const send=useCallback((signal:TableSignal)=>{const p=live.current;if(!p)return Promise.resolve(false);
    const n=++seq.current,queuedAt=Date.now();if(signal.kind==='card'||signal.kind==='check')privateUntil.current=queuedAt+signal.seconds*1000+3500;const task=queue.current.catch(()=>{}).then(async()=>{
      if(live.current!==p)return false;
      if(signal.kind!=='blank'&&Date.now()-queuedAt>1500)return false;
      if(signal.kind==='card'||signal.kind==='check')privateUntil.current=Date.now()+signal.seconds*1000+2000;
      try{if(p.local)p.local.publish(n,signal);else await query(base(gameId),'PUT',p.controllerKey,{seq:n,signal});if(live.current===p&&n===seq.current)setError('');return true;}catch(e){if(live.current===p&&n===seq.current)setError((e as Error).message);return false;}
    });queue.current=task;return task;
  },[gameId]);
  const ensureBlank=useCallback(async()=>{
    const p=live.current;if(!p||Date.now()>=privateUntil.current)return true;
    const ok=await send({kind:'blank'});const clearSeq=seq.current;
    if(ok){for(let i=0;i<8;i++){if(live.current!==p)return true;try{const current=p.local?p.local.status():await query<Status>(base(gameId),'GET',p.controllerKey);if(current.ackSequence>=clearSeq&&!current.visible){privateUntil.current=0;return true;}}catch{/* wait for hard expiry */}await new Promise(r=>{setTimeout(r,150);});}}
    // Even if acknowledgement was lost, there cannot be a visible old private
    // frame once its hard TTL plus the transport bound has elapsed.
    const wait=Math.max(0,privateUntil.current-Date.now());if(wait)await new Promise(r=>{setTimeout(r,wait);});privateUntil.current=0;return true;
  },[gameId,send]);
  const disconnect=useCallback(async()=>{const p=live.current;if(!p)return;setBusy(true);try{if(p.local)p.local.close();else await query(base(gameId),'DELETE',p.controllerKey);}catch(e){setError((e as Error).message);}finally{live.current=null;setSession(null);setStatus(null);setBusy(false);}},[gameId]);
  useEffect(()=>{if(!session)return;let stopped=false;let inFlight=false;const refresh=async()=>{if(inFlight)return;inFlight=true;try{const next=session.local?session.local.status():await query<Status>(base(gameId),'GET',session.controllerKey);if(!stopped)setStatus(next);}catch{if(!stopped)setStatus(null);}finally{inFlight=false;}};void refresh();const t=setInterval(()=>void refresh(),800);return()=>{stopped=true;clearInterval(t);};},[gameId,session]);
  useEffect(()=>()=>{const p=live.current; if(p){live.current=null;if(p.local)p.local.close();else void query(base(gameId),'DELETE',p.controllerKey).catch(()=>{});}},[gameId]);
  const value=useMemo<TableControl>(()=>({cameraUrl,setCameraUrl,paired:Boolean(session),status,link:session?automaticPilot()?`${window.location.origin}/table`:`${window.location.origin}${(session.local||pilotMode())&&window.location.pathname.startsWith('/e2e/')?'/e2e/table-display.html':'/table-display'}#${session.local?'demo.':pilotMode()?'pilot.':''}${session.displayKey}`:null,error,busy,pair,disconnect,send,ensureBlank}),[cameraUrl,session,status,error,busy,pair,disconnect,send,ensureBlank]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
