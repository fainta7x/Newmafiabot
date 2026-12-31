import { Router } from 'express';
import { getDb, type DatabaseWrapper } from '../../db/index.ts';
import { requireOrganizerAuth, getAuthenticatedOrganizerActorId, type AuthenticatedRequest } from '../auth.ts';
import { getGame } from '../services/gameService.ts';
import { TableDisplayHub } from '../services/tableDisplayService.ts';

const hubs = new WeakMap<DatabaseWrapper, TableDisplayHub>();
function hubFor(db: DatabaseWrapper) { let hub = hubs.get(db); if (!hub) { hub = new TableDisplayHub(); hubs.set(db,hub); } return hub; }
const gameRouter = Router(), displayRouter = Router();
const gameIsOpen = (game: Awaited<ReturnType<typeof getGame>>) => Boolean(game && ['planned','running'].includes(game.status) && ['CASUAL','NOVICE'].includes(game.format) && ['published','active'].includes(String(game.eventStatus)));
// Only the existing assigned judge/organizer permission, never the player or the screen key.
const judgeSession = async (req: AuthenticatedRequest) => {
  const gameId = Number(req.params.gameId), actor = getAuthenticatedOrganizerActorId(req);
  if (!Number.isInteger(gameId) || gameId <= 0 || !actor) return null;
  const db = req.db || await getDb(); const game = await getGame(db, `club:${gameId}`);
  if (!gameIsOpen(game)) return null;
  return {gameId,actor,hub:hubFor(db)};
};
const noStore = (_req: any,res: any,next: any) => { res.setHeader('Cache-Control','no-store'); res.setHeader('Referrer-Policy','no-referrer'); next(); };
gameRouter.post('/:gameId/table-display/pair', requireOrganizerAuth, noStore, async (req:AuthenticatedRequest,res) => {
  const context = await judgeSession(req); if (!context) return res.status(404).json({error:'Открытая клубная игра не найдена'});
  const pair = context.hub.pair(context.gameId,context.actor); return pair ? res.json(pair) : res.status(429).json({error:'Слишком много подключённых экранов'});
});
gameRouter.put('/:gameId/table-display', requireOrganizerAuth, noStore, async (req:AuthenticatedRequest,res) => {
  const context = await judgeSession(req); if (!context) return res.status(404).json({error:'Открытая клубная игра не найдена'});
  const result = context.hub.publish(context.gameId,context.actor,String(req.get('X-Table-Controller-Key')||''),req.body?.seq,req.body?.signal);
  if(result.status==='missing') return res.status(404).json({error:'Экран не подключён'});
  if(result.status==='offline') return res.status(409).json({error:'Экран не отвечает. Сигнал не отправлен'});
  if(result.status==='invalid') return res.status(400).json({error:'Некорректный или устаревший сигнал'});
  return res.json({ok:true,seq:result.frame.seq});
});
gameRouter.get('/:gameId/table-display', requireOrganizerAuth, noStore, async (req:AuthenticatedRequest,res) => {
  const context = await judgeSession(req); if (!context) return res.status(404).json({error:'Открытая клубная игра не найдена'});
  const status = context.hub.status(context.gameId,context.actor,String(req.get('X-Table-Controller-Key')||''));
  return status ? res.json(status) : res.status(404).json({error:'Экран не подключён'});
});
gameRouter.delete('/:gameId/table-display', requireOrganizerAuth, noStore, async (req:AuthenticatedRequest,res) => {
  const actor = getAuthenticatedOrganizerActorId(req); const db=req.db||await getDb();
  const ok=actor && hubFor(db).revoke(Number(req.params.gameId),actor,String(req.get('X-Table-Controller-Key')||''));
  return ok ? res.json({ok:true}) : res.status(404).json({error:'Экран не подключён'});
});
// Do not return or acknowledge a private frame for a game closed, archived or
// cancelled while the screen was still polling. Look up only the verified key's game.
async function activeReader(req: AuthenticatedRequest) {
  const db=req.db||await getDb(), hub=hubFor(db), key=String(req.get('X-Table-Display-Key')||'');
  const gameId=hub.readerGameId(key);
  if(gameId===null)return null;
  const open=gameIsOpen(await getGame(db,`club:${gameId}`));
  // Re-check the capability after the await: replacement or revocation wins.
  if(hub.readerGameId(key)!==gameId)return null;
  if(!open){hub.invalidateGame(gameId);return null;}
  return {hub,key};
}
// Read/ack only, opaque capability in a header (never in URL, cookies, or localStorage).
displayRouter.get('/table-display',noStore,async (req:AuthenticatedRequest,res)=>{
  const reader=await activeReader(req); const frame=reader?.hub.read(reader.key);
  return frame ? res.json(frame) : res.status(404).json({error:'Экран отключён'});
});
displayRouter.post('/table-display/ack',noStore,async (req:AuthenticatedRequest,res)=>{
  const reader=await activeReader(req); const ok=reader?.hub.ack(reader.key,req.body?.seq);
  return ok ? res.json({ok:true}) : res.status(404).json({error:'Сигнал недействителен'});
});
export {gameRouter as tableDisplayGameRoutes,displayRouter as tableDisplayPublicRoutes};
