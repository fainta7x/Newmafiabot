import { VIRTUAL_CARD_SECONDS, NIGHT_PHASE_SECONDS } from './gameTimings.ts';
import { GAME_ROLES, type GameRole } from './gameRoles.ts';

// A room screen receives only a single explicit signal, never a game snapshot.
export type TableCue = 'night' | 'agreement' | 'shooting' | 'don' | 'sheriff' | 'sleep' | 'morning' | 'miss' | 'stop' | 'speech' | 'vote' | 'killed' | 'free-seating' | 'raise' | 'foul' | 'technical' | 'deal' | 'best-move' | 'death-protocol' | 'farewell' | 'revote' | 'voting' | 'sheriff-sign' | 'deal-start' | 'ten-seconds' | 'speech-end' | 'agreement-end' | 'time-end';
export const TABLE_CUE_TEXT: Record<TableCue, string> = {
  night: 'Город засыпает', agreement: 'Мафия просыпается вместе с доном. У мафии есть минута на договорку.', shooting: 'Мафия совершает отстрел',
  don: 'Проверка Дона', sheriff: 'Проверка Шерифа', sleep: 'Засыпает', morning: 'Город просыпается',
  miss: 'Ночью промах', stop: 'Стоп игра', speech: 'Речь игрока номер', vote: 'Кто против игрока номер',
  killed: 'Ночью убит игрок номер', 'free-seating': 'Свободная посадка', raise: 'Кто за подъём?', foul: 'Фол игроку номер', technical: 'Технический фол игроку номер', deal:'Выбирает карту игрок номер', 'best-move':'Лучший ход', 'death-protocol':'Протокол убитого', farewell:'Последняя речь игрока номер', revote:'Переходим к переголосованию', voting:'Переходим к голосованию', 'sheriff-sign':'Шериф обозначает себя знаком', 'deal-start':'Раздача карт', 'ten-seconds':'Осталось 10 секунд', 'speech-end':'Спасибо, не продолжайте', 'agreement-end':'Мафия засыпает', 'time-end':'Время вышло',
};
export type TableSignal =
  | { kind: 'blank' }
  | { kind: 'card'; role: GameRole; seconds:number }
  | { kind: 'check'; checker: 'don' | 'sheriff'; seat: number; positive: boolean; seconds:number }
  | { kind: 'timer'; seconds: number; seat?: number }
  | { kind: 'cue'; cue: TableCue; seat?: number; count?: number; seconds?:number }
  | { kind: 'music'; action: 'start' | 'stop' };
export type TableFrame = { seq: number; signal: TableSignal; remainingMs: number; cue: {seq:number; signal:Extract<TableSignal,{kind:'cue'}>} | null; music: {seq:number; active:boolean} };
export const TABLE_SIGNAL_TTL: Record<TableSignal['kind'], number> = { blank: 0, card: VIRTUAL_CARD_SECONDS*1000, check: NIGHT_PHASE_SECONDS*1000, timer: 2500, cue: 3500, music: 0 };
export const tableSignalTtl=(signal:TableSignal)=>signal.kind==='card'||signal.kind==='check'?signal.seconds*1000:signal.kind==='cue'&&signal.cue==='deal'?30000:TABLE_SIGNAL_TTL[signal.kind];
/** Only a deal prompt has a visual representation; warnings leave the timer visible. */
export const tableCueVisual=(signal:Extract<TableSignal,{kind:'cue'}>,previous:TableSignal):TableSignal=>signal.cue==='deal'?signal:signal.cue==='ten-seconds'&&previous.kind==='timer'?previous:{kind:'blank'};
const secondsIn=(n:unknown,max:number):n is number=>Number.isInteger(n)&&Number(n)>=1&&Number(n)<=max;
const isSeat = (n: unknown): n is number => Number.isInteger(n) && Number(n) >= 1 && Number(n) <= 10;
const needsSeat = new Set<TableCue>(['speech', 'vote', 'killed', 'foul','technical','deal','farewell']);
const exact = (x: Record<string, unknown>, keys: string[]) => Object.keys(x).every(key => keys.includes(key));
export function parseTableSignal(value: unknown): TableSignal | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const x = value as Record<string, unknown>;
  switch (x.kind) {
    case 'blank': return exact(x, ['kind']) ? { kind: 'blank' } : null;
    case 'card': return exact(x, ['kind','role','seconds']) && typeof x.role === 'string' && Object.hasOwn(GAME_ROLES, x.role) && secondsIn(x.seconds,VIRTUAL_CARD_SECONDS) ? { kind: 'card', role: x.role as GameRole, seconds:x.seconds } : null;
    case 'check': return exact(x, ['kind','checker','seat','positive','seconds']) && (x.checker === 'don' || x.checker === 'sheriff') && isSeat(x.seat) && typeof x.positive === 'boolean' && secondsIn(x.seconds,NIGHT_PHASE_SECONDS) ? { kind: 'check', checker: x.checker, seat: x.seat, positive: x.positive, seconds:x.seconds } : null;
    case 'timer': return exact(x, ['kind','seconds','seat']) && Number.isInteger(x.seconds) && Number(x.seconds) >= 0 && Number(x.seconds) <= 180 && (x.seat === undefined || isSeat(x.seat)) ? { kind: 'timer', seconds: Number(x.seconds), ...(x.seat === undefined ? {} : { seat: x.seat as number }) } : null;
    case 'music': return exact(x,['kind','action']) && (x.action==='start'||x.action==='stop') ? {kind:'music',action:x.action} : null;
    case 'cue': {
      if (!exact(x, ['kind','cue','seat','count','seconds']) || typeof x.cue !== 'string' || !Object.hasOwn(TABLE_CUE_TEXT, x.cue)) return null;
      const cue = x.cue as TableCue;
      if (needsSeat.has(cue) ? !isSeat(x.seat) : x.seat !== undefined) return null;
      if (cue==='foul'||cue==='deal' ? !Number.isInteger(x.count)||Number(x.count)<1||Number(x.count)>(cue==='foul'?4:10) : x.count!==undefined) return null;
      if(x.seconds!==undefined&&(!['speech','farewell'].includes(cue)||!secondsIn(x.seconds,180)))return null;
      return { kind: 'cue', cue, ...(x.seconds===undefined?{}:{seconds:Number(x.seconds)}), ...(x.seat === undefined ? {} : { seat: x.seat as number }), ...(x.count===undefined?{}:{count:Number(x.count)}) };
    }
    default: return null;
  }
}
export function tableCheckLabel(signal: Extract<TableSignal, {kind:'check'}>): string {
  return signal.checker === 'don' ? (signal.positive ? 'Шериф' : 'Не шериф') : (signal.positive ? 'Чёрный' : 'Красный');
}
export function tableCueText(cue: Extract<TableSignal,{kind:'cue'}>): string {
  if(cue.cue==='deal')return `Игрок номер ${cue.seat}, проснитесь, выберите карту.`;
  if(cue.cue==='speech'||cue.cue==='farewell'){
    const seconds=cue.seconds??60;
    const duration=seconds===60?'ваша минута':seconds===30?'ваши 30 секунд':`ваше время — ${seconds} секунд`;
    return cue.cue==='farewell'?`Игрок номер ${cue.seat}, ваша последняя речь. ${duration}.`:`Игрок номер ${cue.seat}, ${duration}.`;
  }
  return `${TABLE_CUE_TEXT[cue.cue]}${cue.seat === undefined ? '' : ` ${cue.seat}`}${cue.count===undefined?'':`, фол номер ${cue.count}`}`; }
