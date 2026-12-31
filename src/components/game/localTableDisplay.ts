import { parseTableSignal, tableSignalTtl, tableCueVisual, type TableFrame, type TableSignal } from '../../shared/tableDisplay.ts';
const randomKey=()=>Array.from(crypto.getRandomValues(new Uint8Array(24)),n=>n.toString(16).padStart(2,'0')).join('');
/** Synthetic practice only, in two windows of the same browser. No game API, no server, no localStorage. */
export class LocalTableDisplay {
  readonly key=randomKey();
  private channel=new BroadcastChannel(`2la-table-demo-${this.key}`);
  private seq=0;private ackSeq=-1;private expires=Date.now()+3*60*60*1000;private seen=0;
  private signal:TableSignal={kind:'blank'};private until=0;private cue:TableFrame['cue']=null;private cueUntil=0;private music:TableFrame['music']={seq:0,active:false};
  constructor(){this.channel.onmessage=event=>{const data=event.data;if(data?.kind==='read'&&typeof data.id==='string'){this.seen=Date.now();this.channel.postMessage({kind:'frame',id:data.id,frame:this.frame()});}else if(data?.kind==='ack'&&data.seq===this.seq){this.ackSeq=this.seq;this.seen=Date.now();}};}
  private frame():TableFrame{const remainingMs=Math.max(0,this.until-Date.now());if(!remainingMs)this.signal={kind:'blank'};if(Date.now()>=this.cueUntil)this.cue=null;return {seq:this.seq,signal:this.signal,remainingMs,cue:this.cue,music:this.music};}
  status(){return {sequence:this.seq,ackSequence:this.ackSeq,connected:Date.now()-this.seen<=2000,expiresAt:this.expires,visible:this.frame().signal.kind!=='blank'};}
  publish(seq:number,value:TableSignal){const signal=parseTableSignal(value);if(!signal||seq<=this.seq||Date.now()>=this.expires)throw Error('Некорректный сигнал');if((signal.kind==='card'||signal.kind==='check')&&!this.status().connected)throw Error('Экран не отвечает. Сигнал не отправлен');this.seq=seq;
    if(signal.kind==='music')this.music={seq,active:signal.action==='start'};else if(signal.kind==='cue'){this.cue={seq,signal};this.cueUntil=Date.now()+5000;const visual=tableCueVisual(signal,this.signal);if(visual!==this.signal){this.signal=visual;this.until=Date.now()+tableSignalTtl(visual);}}else {this.signal=signal;this.until=Date.now()+tableSignalTtl(signal);if(signal.kind==='blank')this.cue=null;} }
  close(){this.signal={kind:'blank'};this.music={seq:this.seq,active:false};this.channel.close();}
}
export function connectLocalTableDisplay(key:string){const channel=new BroadcastChannel(`2la-table-demo-${key}`);let counter=0;return {
  read:()=>new Promise<TableFrame>((resolve,reject)=>{const id=`${randomKey()}-${++counter}`;const listener=(event:MessageEvent)=>{if(event.data?.kind==='frame'&&event.data.id===id){cleanup();resolve(event.data.frame);}};const cleanup=()=>{clearTimeout(timer);channel.removeEventListener('message',listener);};const timer=setTimeout(()=>{cleanup();reject(Error('offline'));},1000);channel.addEventListener('message',listener);channel.postMessage({kind:'read',id});}),
  ack:(seq:number)=>{channel.postMessage({kind:'ack',seq});return Promise.resolve(true);},close:()=>channel.close(),
};}
