import { Router } from 'express';
import { z } from 'zod';
import { ariaInput } from '../services/aria_policy';
import { submitAria,executeAria,decideAria,getAria,listAria,ariaView } from '../services/aria';

export const ariaRouter=Router();
ariaRouter.get('/',async(req,res)=>{res.json(await listAria(req.user!.uid));});
ariaRouter.get('/:id',async(req,res)=>{res.json(await getAria(req.user!.uid,String(req.params.id)));});
ariaRouter.post('/',async(req,res)=>{
  const body=z.object({requestKey:z.string().uuid(),input:ariaInput}).strict().safeParse(req.body);
  if(!body.success)return res.status(400).json({error:'Choose an occasion and between 2 and 30 garments.'});
  const row=await submitAria(req.user!.uid,body.data.input,body.data.requestKey);
  res.status(201).json(ariaView(row));
});
ariaRouter.post('/:id/run',async(req,res)=>{res.json(await executeAria(req.user!.uid,String(req.params.id)));});
ariaRouter.post('/:id/decision',async(req,res)=>{
  const body=z.object({decision:z.enum(['approve','cancel'])}).strict().safeParse(req.body);
  if(!body.success)return res.status(400).json({error:'Choose approve or cancel.'});
  res.json(await decideAria(req.user!.uid,String(req.params.id),body.data.decision));
});
