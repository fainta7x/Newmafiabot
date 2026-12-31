import { Router } from 'express';
import { getPlayerSessionId } from '../auth.ts';
import { createLfgCompany, getLfg, inviteLfg, LfgError, respondLfg, setLfgStatus } from '../services/lfgService.ts';
const router = Router();
const handle = (run: (req: any, playerId: string) => Promise<unknown>) => async (req: any,res: any) => {
  const actor = getPlayerSessionId(req); if(!actor) return res.status(401).json({error:'Войдите в личный кабинет'});
  try { res.json(await run(req,String(actor))); }
  catch(err) { if(err instanceof LfgError) return res.status(err.status).json({error:err.message}); console.error('[LFG]',err instanceof Error?err.message:String(err)); return res.status(500).json({error:'Не удалось загрузить поиск компании'}); }
};
router.get('/lfg',handle((req,id)=>getLfg(req.db,id)));
router.put('/lfg/status',handle((req,id)=>setLfgStatus(req.db,id,req.body)));
router.post('/lfg/companies',handle((req,id)=>createLfgCompany(req.db,id,req.body||{})));
router.post('/lfg/companies/:id/invite',handle((req,id)=>inviteLfg(req.db,id,String(req.params.id),typeof req.body?.player_id==='string'?req.body.player_id:'')));
router.post('/lfg/companies/:id/respond',handle((req,id)=>respondLfg(req.db,id,String(req.params.id),req.body?.action)));
export default router;
