import type { TableCue } from './tableDisplay';
// Observes the canonical timer; does not drive or extend it.
export type TimerVoiceState={key:string;previous:number;observedRunning:boolean;warned:boolean;ended:boolean};
export const initialTimerVoice:TimerVoiceState={key:'',previous:0,observedRunning:false,warned:false,ended:false};
export function updateTimerVoice(previous:TimerVoiceState,key:string,seconds:number,running:boolean,end:TableCue|null):{state:TimerVoiceState;cue:TableCue|null}{
  if(!key)return {state:initialTimerVoice,cue:null};
  if(previous.key!==key)return {state:{key,previous:seconds,observedRunning:running,warned:false,ended:false},cue:null};
  const state={...previous,previous:seconds,observedRunning:previous.observedRunning||running};
  if(seconds>10){state.warned=false;state.ended=false;}
  if(previous.observedRunning&&previous.previous>0&&seconds===0&&!previous.ended){
    state.ended=true;return {state,cue:end};
  }
  if(running&&previous.observedRunning&&previous.previous>10&&seconds>0&&seconds<=10&&!state.warned){
    state.warned=true;return {state,cue:'ten-seconds'};
  }
  return {state,cue:null};
}
