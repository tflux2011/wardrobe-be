import { performance } from 'node:perf_hooks';
import { recordOutcome,shadowSummary } from '../services/aria_shadow';
import { Router } from 'express';
import { z } from 'zod';
import { ariaInput } from '../services/aria_policy';
import { submitAria,executeAria,decideAria,getAria,listAria,ariaView,openAIAria } from '../services/aria';
import { consoleData,policyInput,updatePolicy } from '../services/aria_console';

export const ariaRouter=Router();
ariaRouter.get('/shadow/summary',async(req,res)=>{res.json(await shadowSummary(req.user!.uid));});
ariaRouter.post('/shadow/:id/outcomes',async(req,res)=>{
 const parsed=z.object({kind:z.enum(['presented','opened','edited','marked_worn','helpful','unhelpful']),index:z.number().int().min(0).max(9),note:z.string().max(1000).optional()}).strict().safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:'Choose a valid pilot interaction.'});
 const found=await recordOutcome(req.user!.uid,String(req.params.id),parsed.data.kind,parsed.data.index,parsed.data.note);
 res.status(found?200:404).json(found?{recorded:true}:{error:'Observation not found.'});
});
ariaRouter.get('/console',async(req,res)=>{res.json(await consoleData(req.user!.uid));});
ariaRouter.put('/console/policy',async(req,res)=>{
  const parsed=policyInput.safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'Choose a confidence threshold from 80% to 100%, and valid policy switches.'});
  res.json(await updatePolicy(req.user!.uid,parsed.data));
});
ariaRouter.get('/',async(req,res)=>{res.json(await listAria(req.user!.uid));});
ariaRouter.get('/:id',async(req,res)=>{res.json(await getAria(req.user!.uid,String(req.params.id)));});
ariaRouter.post('/',async(req,res)=>{
  const body=z.object({requestKey:z.string().uuid(),input:ariaInput}).strict().safeParse(req.body);
  if(!body.success)return res.status(400).json({error:'Choose an occasion and between 2 and 30 garments.'});
  const started=performance.now();
  const row=await submitAria(req.user!.uid,body.data.input,body.data.requestKey);
  res.setHeader('Server-Timing',`aria;dur=${(performance.now()-started).toFixed(2)}`);
  res.status(201).json(ariaView(row));
});
ariaRouter.post('/:id/run',async(req,res)=>{
 const started=performance.now();let providerMs=0;
 const result=await executeAria(req.user!.uid,String(req.params.id),async(...args)=>{const before=performance.now();try{return await openAIAria(...args);}finally{providerMs+=performance.now()-before;}});
 res.setHeader('Server-Timing',`aria;dur=${Math.max(0,performance.now()-started-providerMs).toFixed(2)}, model;dur=${providerMs.toFixed(2)}`);res.json(result);
});
ariaRouter.post('/:id/decision',async(req,res)=>{
  const body=z.object({decision:z.enum(['approve','cancel'])}).strict().safeParse(req.body);
  if(!body.success)return res.status(400).json({error:'Choose approve or cancel.'});
  const started=performance.now();const result=await decideAria(req.user!.uid,String(req.params.id),body.data.decision);
  res.setHeader('Server-Timing',`aria;dur=${(performance.now()-started).toFixed(2)}`);res.json(result);
});
