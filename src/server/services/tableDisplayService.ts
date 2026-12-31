import { createHash, randomBytes } from 'node:crypto';
import { parseTableSignal, tableSignalTtl, tableCueVisual, type TableFrame, type TableSignal } from '../../shared/tableDisplay.ts';

const SESSION_MS = 3 * 60 * 60 * 1000;
const MAX_SESSIONS = 128;
const key = () => randomBytes(32).toString('base64url');
const validKey = (value: string) => /^[A-Za-z0-9_-]{43}$/.test(value);
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
type Session = { gameId: number; actor: string; controlHash: string; readHash: string; expiresAt: number; seq: number; signal: TableSignal; signalUntil: number; ackSeq: number; lastSeen: number | null; controlSeen:number; cue:TableFrame['cue']; cueUntil:number; music:TableFrame['music'] };

/** Transient, fail-closed output only. No roles, secrets, or signals are persisted or put into any OBS/public live state. */
export class TableDisplayHub {
  private rooms = new Map<number, Session>();
  private readers = new Map<string, Session>();
  constructor(private now: () => number = Date.now) {}
  private remove(room: Session) { this.rooms.delete(room.gameId); this.readers.delete(room.readHash); }
  private sweep() { for (const room of this.rooms.values()) if (room.expiresAt <= this.now()) this.remove(room); }
  pair(gameId: number, actor: string) {
    this.sweep();
    const old = this.rooms.get(gameId); if (old) this.remove(old);
    if (this.rooms.size >= MAX_SESSIONS) return null;
    const displayKey = key(), controllerKey = key();
    const room: Session = {gameId, actor, controlHash: digest(controllerKey), readHash:digest(displayKey), expiresAt: this.now()+SESSION_MS, seq:0, signal:{kind:'blank'}, signalUntil:0, ackSeq:-1, lastSeen:null, controlSeen:this.now(), cue:null, cueUntil:0, music:{seq:0,active:false}};
    this.rooms.set(gameId, room); this.readers.set(room.readHash, room);
    return {displayKey, controllerKey, expiresAt: room.expiresAt};
  }
  private controller(gameId: number, actor: string, value: string) { this.sweep(); const room = this.rooms.get(gameId); return room && room.actor === actor && validKey(value) && room.controlHash === digest(value) ? room : null; }
  private reader(value: string) { this.sweep(); return validKey(value) ? this.readers.get(digest(value)) ?? null : null; }
  private frame(room: Session): TableFrame {
    const remainingMs = Math.max(0, room.signalUntil - this.now());
    if (!remainingMs && room.signal.kind !== 'blank') room.signal = {kind:'blank'};
    if (room.cueUntil <= this.now()) room.cue=null;
    if(this.now()-room.controlSeen>3000) room.music={...room.music,active:false};
    return {seq:room.seq, signal:room.signal, remainingMs, cue:room.cue, music:room.music};
  }
  publish(gameId: number, actor: string, controllerKey: string, sequence: unknown, command: unknown) {
    const room = this.controller(gameId, actor, controllerKey);
    if (!room) return {status:'missing'} as const;
    const signal = parseTableSignal(command);
    if (!signal || !Number.isSafeInteger(sequence) || Number(sequence) <= room.seq) return {status:'invalid'} as const;
    // Never show a secret to a display that hasn't checked in recently.
    if ((signal.kind === 'card' || signal.kind === 'check') && (room.lastSeen === null || this.now() - room.lastSeen > 2000)) return {status:'offline'} as const;
    room.seq=Number(sequence); room.controlSeen=this.now();
    if(signal.kind==='music') {room.music={seq:room.seq,active:signal.action==='start'};}
    else if(signal.kind==='cue') {room.cue={seq:room.seq,signal};room.cueUntil=this.now()+5000;const visual=tableCueVisual(signal,room.signal);if(visual!==room.signal){room.signal=visual;room.signalUntil=this.now()+tableSignalTtl(visual);}}
    else {room.signal = signal; room.signalUntil = this.now() + tableSignalTtl(signal); if(signal.kind==='blank'){room.cue=null;room.cueUntil=0;}}
    return {status:'ok',frame:this.frame(room)} as const;
  }
  readerGameId(displayKey: string) { return this.reader(displayKey)?.gameId ?? null; }
  invalidateGame(gameId: number) { const room = this.rooms.get(gameId); if (room) this.remove(room); }
  read(displayKey: string) { const room = this.reader(displayKey); if (!room) return null; room.lastSeen = this.now(); return this.frame(room); }
  ack(displayKey: string, seq: unknown) { const room = this.reader(displayKey); if (!room || !Number.isSafeInteger(seq) || Number(seq) !== room.seq) return false; room.ackSeq = Number(seq); room.lastSeen = this.now(); return true; }
  status(gameId: number, actor: string, controllerKey: string) { const room = this.controller(gameId, actor, controllerKey); if (!room) return null; room.controlSeen=this.now(); return {sequence:room.seq, ackSequence:room.ackSeq, connected:room.lastSeen !== null && this.now()-room.lastSeen <= 2000, expiresAt:room.expiresAt, visible:this.frame(room).signal.kind !== 'blank'}; }
  revoke(gameId: number, actor: string, controllerKey: string) { const room = this.controller(gameId, actor, controllerKey); if (!room) return false; this.remove(room); return true; }
}
