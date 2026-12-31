import {describe,expect,it} from 'vitest';
import {initialTimerVoice,updateTimerVoice} from '../shared/tableTimerVoice';
import {parseTableSignal,tableCueText,tableCueVisual} from '../shared/tableDisplay';
import {TableDisplayHub} from '../server/services/tableDisplayService';
describe('remote judge scripted prompting',()=>{
  it('announces the current player, actual available time and ten-second cues',()=>{
    expect(tableCueText({kind:'cue',cue:'deal',seat:1,count:10})).toBe('Игрок номер 1, проснитесь, выберите карту.');
    expect(tableCueText({kind:'cue',cue:'speech',seat:2,seconds:60})).toBe('Игрок номер 2, ваша минута.');
    expect(tableCueText({kind:'cue',cue:'speech',seat:2,seconds:30})).toBe('Игрок номер 2, ваши 30 секунд.');
    expect(parseTableSignal({kind:'cue',cue:'agreement',seconds:99})).toBeNull();
    expect(parseTableSignal({kind:'cue',cue:'speech',seat:2,seconds:181})).toBeNull();
  });
  it('warnings fire once on crossing ten, pause retains progress; expire once',()=>{
    let state=initialTimerVoice;const step=(key:string,seconds:number,running=true)=>{const n=updateTimerVoice(state,key,seconds,running,'speech-end');state=n.state;return n.cue};
    expect(step('player1',60)).toBeNull();expect(step('player1',11)).toBeNull();
    expect(step('player1',10)).toBe('ten-seconds');expect(step('player1',10,false)).toBeNull();
    expect(step('player1',9)).toBeNull();expect(step('player1',0,false)).toBe('speech-end');
    expect(step('player1',0,false)).toBeNull();expect(step('player2',60)).toBeNull();expect(step('player2',9)).toBe('ten-seconds');
    expect(step('',0,false)).toBeNull();expect(step('',10)).toBeNull();
  });
  it('a fresh short timer is not a ten-second warning; extension rearms it',()=>{
    let state=initialTimerVoice;const step=(seconds:number,running=true)=>{const n=updateTimerVoice(state,'test',seconds,running,'agreement-end');state=n.state;return n.cue};
    expect(step(10)).toBeNull();expect(step(9)).toBeNull();expect(step(20)).toBeNull();
    expect(step(10)).toBe('ten-seconds');expect(step(25)).toBeNull();expect(step(10)).toBe('ten-seconds');
    expect(step(0,false)).toBe('agreement-end');
  });
  it('shows only numbered closed cards before reveal and does not erase the timer for warnings',()=>{
    let now=100;const hub=new TableDisplayHub(()=>now);
    const p=hub.pair(1,'judge')!;
    hub.read(p.displayKey);
    const prompt={kind:'cue',cue:'deal',seat:1,count:10} as const;
    expect(hub.publish(1,'judge',p.controllerKey,1,prompt).status).toBe('ok');
    expect(hub.read(p.displayKey)?.signal).toEqual(prompt);
    expect(hub.publish(1,'judge',p.controllerKey,2,{kind:'card',role:'mafia',seconds:10}).status).toBe('ok');
    expect(hub.read(p.displayKey)?.signal.kind).toBe('card');
    now+=10001;expect(hub.read(p.displayKey)?.signal.kind).toBe('blank');
    const timer={kind:'timer',seconds:10,seat:2} as const;
    expect(tableCueVisual({kind:'cue',cue:'ten-seconds'},timer)).toEqual(timer);
    hub.publish(1,'judge',p.controllerKey,3,timer);hub.publish(1,'judge',p.controllerKey,4,{kind:'cue',cue:'ten-seconds'});
    expect(hub.read(p.displayKey)?.signal).toEqual(timer);
  });
});
