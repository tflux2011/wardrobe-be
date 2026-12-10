import {Request, Response, NextFunction, Router} from 'express';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {prisma} from '../lib/prisma';
const fingerprint=(token:string)=>createHash('sha256').update(token).digest('hex');
const target=(path:unknown):path is string=>typeof path==='string' && /^\/api\/(?:trips\/[^/?#]+|wardrobe\/[^/?#]+|user\/?)$/.test(path) && path.length<300;
export const deletionConfirmationRouter=Router();
// Issued only after the client has consumed an explicit UI approval. This is
// replay protection, not cryptographic proof of a human gesture.
deletionConfirmationRouter.post('/',async(req:Request,res:Response)=>{
 const uid=req.user?.uid, path=typeof req.body?.path==='string'?req.body.path.replace(/\/$/,''):req.body?.path;
 if(!uid)return res.status(401).json({error:'Unauthorized'});
 if(!target(path)||req.get('X-Clad-Delete-Intent')!=='ui_confirmed')return res.status(400).json({error:'Confirm this deletion in the dialog first.'});
 try{
  const token=randomBytes(32).toString('hex'), id=randomUUID();
  await prisma.$executeRaw`INSERT INTO clad_private.deletion_events(request_id,phase,entity,entity_id,owner_id,actor_id,details)
   VALUES(${id},'confirmation_issued','DeletionConfirmation',${path},${uid},${uid},${JSON.stringify({tokenHash:fingerprint(token)})}::jsonb)`;
  res.setHeader('Cache-Control','no-store');
  return res.json({confirmation:token});
 }catch{ return res.status(503).json({error:'Could not confirm this action. Nothing was deleted.'}); }
});
export async function requireDeletionConfirmation(req:Request,res:Response,next:NextFunction){
 const uid=req.user?.uid, token=req.get('X-Clad-Deletion-Confirmation');
 if(!uid)return res.status(401).json({error:'Unauthorized'});
 if(!token||! /^[a-f0-9]{64}$/.test(token))return res.status(428).json({error:'Confirm this deletion in the dialog first.'});
 const path=req.originalUrl.replace(/\/$/,'');
 try{
  // Atomic consumption prevents concurrent/replayed requests using one approval.
  const used=await prisma.$executeRaw`UPDATE clad_private.deletion_events SET phase='confirmation_consumed'
   WHERE phase='confirmation_issued' AND owner_id=${uid} AND entity_id=${path}
   AND details->>'tokenHash'=${fingerprint(token)} AND occurred_at>clock_timestamp()-interval '2 minutes'`;
  if(used!==1)return res.status(428).json({error:'This confirmation expired or was already used. Please confirm again.'});
  return next();
 }catch{return res.status(503).json({error:'Could not verify confirmation. Nothing was deleted.'});}
}
