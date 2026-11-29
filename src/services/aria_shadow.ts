/** Passive checks only: no provider call, approval, action executor or change to the returned suggestions. */
import {randomUUID,createHash} from 'node:crypto';
import {prisma} from '../lib/prisma';
export const SHADOW_PREFIX='shadow:v1:';
export function assessSuggestions(output:unknown,allowedIds:string[]){
 const allowed=new Set(allowedIds),rows=Array.isArray(output)?output:[];
 const checks=rows.map((value:any,index)=>{
  const codes:string[]=[];
  if(!value||typeof value!=='object'||typeof value.name!=='string'||typeof value.rationale!=='string'||!Array.isArray(value.itemIds)||value.itemIds.length<1||value.itemIds.length>10)codes.push('INVALID_FORMAT');
  const ids=Array.isArray(value?.itemIds)?value.itemIds:[];
  if(ids.some((id:unknown)=>typeof id!=='string'||!allowed.has(id as string)))codes.push('UNAVAILABLE_REFERENCE');
  if(new Set(ids).size!==ids.length)codes.push('DUPLICATE_REFERENCE');
  return {index,passed:codes.length===0,codes};
 });
 return {version:1,mode:'passive_validation',modelCalls:0,validArray:Array.isArray(output),count:rows.length,passed:Array.isArray(output)&&rows.length>0&&checks.every(c=>c.passed),checks};
}
export async function recordShadow(uid:string,input:{occasion:string;weather:{temp:number;condition:string}},allowedIds:string[],output:unknown){
 const id=randomUUID(),assessment=assessSuggestions(output,allowedIds);
 const snapshot={occasion:input.occasion,itemIds:allowedIds.slice(0,100),shadow:{pilot:'clad-shadow-v1',noticeVersion:1,weather:{temp:input.weather.temp,condition:input.weather.condition.slice(0,80)},assessment,
  output:Array.isArray(output)?output.slice(0,10).map((r:any)=>({name:typeof r?.name==='string'?r.name.slice(0,120):null,itemIds:Array.isArray(r?.itemIds)?r.itemIds.slice(0,10):[],rationale:typeof r?.rationale==='string'?r.rationale.slice(0,1500):null})):null}};
 await prisma.ariaRun.create({data:{id,userId:uid,requestKey:SHADOW_PREFIX+id,inputHash:createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),input:JSON.stringify(snapshot),status:'shadow_observed',
  events:JSON.stringify([{at:new Date().toISOString(),kind:'shadow_assessed',detail:'Passive validation of existing application output; no action or additional model call.',assessment}])}});
 return id;
}
export async function recordOutcome(uid:string,id:string,kind:string,index:number,note?:string){
 const row=await prisma.ariaRun.findFirst({where:{id,userId:uid,requestKey:{startsWith:SHADOW_PREFIX}}});
 if(!row)return false;
 const input=JSON.parse(row.input);if(index>=input.shadow.assessment.count)return false;
 const entry=JSON.stringify([{at:new Date().toISOString(),kind:'pilot_'+kind,index,...(note?{note}:{}),detail:'Participant-reported application interaction.'}]);
 // Deduplicate kind/index per recommendation while appending atomically across devices.
 await prisma.$executeRaw`UPDATE "AriaRun" SET events=(events::jsonb || ${entry}::jsonb)::text,"updatedAt"=CURRENT_TIMESTAMP
 WHERE id=${id} AND "userId"=${uid} AND NOT EXISTS(
 SELECT 1 FROM jsonb_array_elements(events::jsonb) e WHERE e->>'kind'=${'pilot_'+kind} AND (e->>'index')::int=${index})`;
 return true;
}
export async function shadowSummary(uid:string){
 const rows=await prisma.ariaRun.findMany({where:{userId:uid,requestKey:{startsWith:SHADOW_PREFIX},createdAt:{gte:new Date(Date.now()-7*86400000)}},orderBy:{createdAt:'desc'},take:500});
 return summarizeShadow(rows);
}
export function summarizeShadow(rows:{id:string;input:string;events:string;createdAt:Date}[]){
 const observations=rows.map(r=>({id:r.id,createdAt:r.createdAt,assessment:JSON.parse(r.input).shadow.assessment,events:JSON.parse(r.events)}));
 const count=(kind:string)=>observations.filter(r=>r.events.some((e:any)=>e.kind==='pilot_'+kind)).length;
 return {windowDays:7,observedRequests:rows.length,validationPassed:observations.filter(r=>r.assessment.passed).length,
  requestsPresented:count('presented'),requestsOpened:count('opened'),requestsMarkedWorn:count('marked_worn'),helpfulReviews:count('helpful'),unhelpfulReviews:count('unhelpful'),observations,
  limits:'Opted-in captured requests only. Cache-only sessions may reference earlier requests. Marked worn is a participant action, not verified real-world wear. Passive checks do not establish recommendation quality or the effect of ARIA interventions.'};
}
