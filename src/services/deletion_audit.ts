import {Request,Response} from 'express';
import {Prisma} from '@prisma/client';
import {createHash,randomUUID} from 'node:crypto';
import {isIP} from 'node:net';
import {prisma} from '../lib/prisma';

const text=(v:unknown,max=200)=>typeof v==='string'?v.replace(/[\r\n\u0000-\u001f]/g,' ').slice(0,max):undefined;
export function requestEvidence(req:Request,res:Response){
 const bearer=/^Bearer\s+(\S+)$/i.exec(req.get('authorization')??'')?.[1];
 const forwarded=text(req.get('cf-connecting-ip'),100);
 return {
  requestId:res.getHeader('X-Request-Id')?.toString()??randomUUID(),
  userId:req.user?.uid,
  userAgent:text(req.get('user-agent'),300),
  proxyIp:text(req.ip,100),
  forwardedClientIp:forwarded&&isIP(forwarded)?forwarded:undefined,
  forwardedChain:text(req.get('x-forwarded-for'),600),
  // Forwarded headers and client claims are evidence, never authorization.
  forwardedHeadersTrusted:false,
  renderRequestId:text(req.get('rndr-id'),100),cloudflareRay:text(req.get('cf-ray'),100),
  tokenFingerprint:bearer?createHash('sha256').update(bearer).digest('hex').slice(0,24):undefined,
  clientOperationId:text(req.get('x-clad-operation-id'),80),
  clientInstallId:text(req.get('x-clad-install-id'),80),
  clientVersion:text(req.get('x-clad-client-version'),80),
  clientIntent:text(req.get('x-clad-delete-intent'),100),
 };
}
export type DeletionAudit=ReturnType<typeof requestEvidence>&{entity:string;entityId:string};
export async function beginDeletion(req:Request,res:Response,entity:string,entityId:string):Promise<DeletionAudit>{
 const audit={...requestEvidence(req,res),entity,entityId:text(entityId,200)!};
 await appendDeletion(audit,'api_requested');
 console.info(JSON.stringify({event:'deletion_before',...audit,at:new Date().toISOString()}));
 return audit;
}
export async function appendDeletion(audit:DeletionAudit,phase:string,details:Record<string,unknown>={},db:Pick<Prisma.TransactionClient,'$executeRaw'>=prisma){
 await db.$executeRaw`INSERT INTO clad_private.deletion_events(request_id,phase,entity,entity_id,owner_id,actor_id,details)
 VALUES(${audit.requestId},${phase},${audit.entity},${audit.entityId},${audit.userId??null},${audit.userId??null},${JSON.stringify({...audit,...details})}::jsonb)`;
}
export async function deletionContext(tx:Prisma.TransactionClient,audit:DeletionAudit){
 await tx.$queryRaw`SELECT set_config('clad.actor_uid',${audit.userId??''},true),set_config('clad.request_id',${audit.requestId},true)`;
}
export function deletionComplete(audit:DeletionAudit,details:Record<string,unknown>){
 console.info(JSON.stringify({event:'deletion_after',...audit,...details,at:new Date().toISOString()}));
}
export async function deletionFailed(audit:DeletionAudit|undefined,error:unknown){
 if(!audit)return;
 const details={errorCode:text((error as any)?.code,60)??'DELETE_FAILED'};
 console.error(JSON.stringify({event:'deletion_failed',...audit,...details,at:new Date().toISOString()}));
 try{await appendDeletion(audit,'api_failed',details);}catch{console.error(JSON.stringify({event:'deletion_audit_write_failed',requestId:audit.requestId}));}
}
