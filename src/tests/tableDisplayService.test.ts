import {describe,it,expect} from 'vitest';
import {TableDisplayHub} from '../server/services/tableDisplayService.ts';
import {parseTableSignal,tableCheckLabel,tableCueText} from '../shared/tableDisplay.ts';

describe('private table screen',()=>{
 let now=10000;
 const fixture=()=>{now=10000;const hub=new TableDisplayHub(()=>now); const p=hub.pair(4,'judge')!; return {hub,p};};
 it('isolates read/write capability, uses no game snapshot, rejects unknown keys and no role via public cue',()=>{
  const {hub,p}=fixture(); expect(hub.read(p.controllerKey)).toBeNull();
  expect(hub.publish(4,'judge',p.displayKey,1,{kind:'timer',seconds:40}).status).toBe('missing');
  expect(hub.publish(4,'not-judge',p.controllerKey,1,{kind:'timer',seconds:40}).status).toBe('missing');
  expect(hub.publish(5,'judge',p.controllerKey,1,{kind:'timer',seconds:40}).status).toBe('missing');
  expect(hub.read(p.displayKey)).toEqual({seq:0,signal:{kind:'blank'},remainingMs:0,cue:null,music:{seq:0,active:false}});
  expect(hub.publish(4,'judge',p.controllerKey,1,{kind:'card',role:'mafia',seconds:10,allRoles:['mafia']} ).status).toBe('invalid');
  expect(parseTableSignal({kind:'cue',cue:'sheriff',role:'don'})).toBeNull(); expect(parseTableSignal({kind:'cue',cue:'arbitrary'})).toBeNull();expect(parseTableSignal({kind:'cue',cue:'shoot-seat',seat:1})).toBeNull();expect(tableCueText({kind:'cue',cue:'sheriff-sign'})).toBe('Шериф обозначает себя знаком');expect(parseTableSignal({kind:'card',role:'mafia',seconds:11})).toBeNull();expect(parseTableSignal({kind:'check',checker:'don',seat:7,positive:true,seconds:16})).toBeNull();
 });
 it('only presents the explicit card/check and forgets the secret on expiry, not a phase or previous card',()=>{
  const {hub,p}=fixture();expect(hub.publish(4,'judge',p.controllerKey,1,{kind:'card',role:'don',seconds:10}).status).toBe('offline');hub.read(p.displayKey);
  expect(hub.publish(4,'judge',p.controllerKey,1,{kind:'card',role:'don',seconds:10}).status).toBe('ok');
  expect(hub.read(p.displayKey)?.signal).toEqual({kind:'card',role:'don',seconds:10});
  expect(hub.ack(p.displayKey,1)).toBe(true);expect(hub.status(4,'judge',p.controllerKey)?.ackSequence).toBe(1);
  now+=10001;expect(hub.read(p.displayKey)?.signal).toEqual({kind:'blank'});
  expect(hub.publish(4,'judge',p.controllerKey,2,{kind:'check',checker:'don',seat:7,positive:false,seconds:15}).status).toBe('ok');
  expect(hub.read(p.displayKey)?.signal).toEqual({kind:'check',checker:'don',seat:7,positive:false,seconds:15});
  expect(tableCheckLabel({kind:'check',checker:'don',seat:7,positive:false,seconds:15})).toBe('Не шериф');
  expect(hub.publish(4,'judge',p.controllerKey,3,{kind:'blank'}).status).toBe('ok');
  expect(hub.publish(4,'judge',p.controllerKey,2,{kind:'check',checker:'sheriff',seat:7,positive:true,seconds:15}).status).toBe('invalid');
  expect(hub.read(p.displayKey)?.signal).toEqual({kind:'blank'});
 });
 it('cues are voice-only, separate from a timer; music stops on loss of control; no late audio',()=>{
  const {hub,p}=fixture();hub.read(p.displayKey);
  hub.publish(4,'judge',p.controllerKey,1,{kind:'cue',cue:'vote',seat:3});
  const v=hub.read(p.displayKey)!;expect(v.signal.kind).toBe('blank');expect(v.cue).toEqual({seq:1,signal:{kind:'cue',cue:'vote',seat:3}});
  hub.publish(4,'judge',p.controllerKey,2,{kind:'timer',seconds:40,seat:2});
  expect(hub.read(p.displayKey)?.cue?.seq).toBe(1);
  hub.publish(4,'judge',p.controllerKey,3,{kind:'music',action:'start'});expect(hub.read(p.displayKey)?.music.active).toBe(true);
  now+=3001;expect(hub.read(p.displayKey)?.music.active).toBe(false);expect(hub.read(p.displayKey)?.signal.kind).toBe('blank');
  now+=2000;expect(hub.read(p.displayKey)?.cue).toBeNull();
  expect(tableCueText({kind:'cue',cue:'foul',seat:7,count:3})).toContain('фол номер 3');
 });
 it('revokes previous capabilities on replacement, expires sessions and never acknowledges another signal',()=>{
  const {hub,p}=fixture();hub.read(p.displayKey);const p2=hub.pair(4,'judge')!;expect(hub.read(p.displayKey)).toBeNull();expect(hub.status(4,'judge',p.controllerKey)).toBeNull();
  expect(hub.ack(p2.displayKey,12)).toBe(false);expect(hub.revoke(4,'someone',p2.controllerKey)).toBe(false);
  now=p2.expiresAt+1;expect(hub.read(p2.displayKey)).toBeNull();
 });
});
