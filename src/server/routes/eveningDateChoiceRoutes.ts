import {Router} from 'express';
import {requireOrganizerAuth,requireClubOwner} from '../auth.ts';
import {createDateChoice,dateChoiceOverview,listDateChoices,publishDateChoice,resolveDateChoice} from '../services/eveningDateChoiceService.ts';
const router=Router();
const route=(fn:(req:any)=>Promise<unknown>)=>async(req:any,res:any)=>{
  try{return res.json(await fn(req));}catch(e:any){return res.status(Number(e.statusCode||500)).json({error:e.message||'Не удалось выполнить действие'});}
};
// A club-wide Telegram post is a club owner action, not an assigned judge permission.
router.use(requireOrganizerAuth,requireClubOwner);
router.get('/',route(req=>listDateChoices(req.db)));
router.post('/',route(req=>createDateChoice(req.db,req.body?.first_date,req.body?.second_date)));
router.get('/:id',route(req=>dateChoiceOverview(req.db,String(req.params.id))));
router.post('/:id/publish',route(req=>publishDateChoice(req.db,String(req.params.id))));
router.post('/:id/resolve',route(req=>resolveDateChoice(req.db,String(req.params.id),String(req.body?.evening_id||''))));
export default router;
