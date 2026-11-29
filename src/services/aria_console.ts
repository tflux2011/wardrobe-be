import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { lockUser } from './usage';
import { ariaView } from './aria';
export const policyInput=z.object({paused:z.boolean(),cloudAllowed:z.boolean(),minConfidence:z.number().finite().min(.8).max(1)}).strict();
export const defaultPolicy={paused:false,cloudAllowed:true,minConfidence:.8};
export async function policyFor(tx:Prisma.TransactionClient,uid:string){
  return await tx.ariaPolicy.findUnique({where:{userId:uid}})||{...defaultPolicy,events:'[]',updatedAt:null};
}
export async function updatePolicy(uid:string,value:unknown){
  const input=policyInput.parse(value);
  return prisma.$transaction(async tx=>{
    await lockUser(tx,uid);
    const before=await policyFor(tx,uid);
    const events=JSON.stringify([...JSON.parse(before.events),{at:new Date().toISOString(),kind:'policy_updated',detail:JSON.stringify(input)}].slice(-100));
    const row=await tx.ariaPolicy.upsert({where:{userId:uid},create:{userId:uid,...input,events},update:{...input,events}});
    return {...input,events:JSON.parse(row.events),updatedAt:row.updatedAt};
  });
}
export async function consoleData(uid:string){
  const [rows,groups,policy,garmentCount,approvalRows]=await Promise.all([
    prisma.ariaRun.findMany({where:{userId:uid,NOT:{requestKey:{startsWith:'shadow:'}}},orderBy:{createdAt:'desc'},take:100}),
    prisma.ariaRun.groupBy({by:['status'],where:{userId:uid,NOT:{requestKey:{startsWith:'shadow:'}}},_count:{_all:true}}),
    policyFor(prisma,uid),prisma.clothingItem.count({where:{userId:uid}}),
    prisma.ariaRun.findMany({where:{userId:uid,status:'awaiting_approval'},orderBy:{createdAt:'asc'},take:100}),
  ]);
  return {checkedAt:new Date().toISOString(),scope:'Your account',application:{id:'clad',name:'Clad',workflow:'Reviewed looks',url:'https://clad.style/app/reviewed-looks',garmentCount},
    counts:Object.fromEntries(groups.map(g=>[g.status,g._count._all])),runs:rows.map(ariaView),approvalRuns:approvalRows.map(ariaView),
    policy:{paused:policy.paused,cloudAllowed:policy.cloudAllowed,minConfidence:policy.minConfidence,events:JSON.parse(policy.events),updatedAt:policy.updatedAt}};
}
