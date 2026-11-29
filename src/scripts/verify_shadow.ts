import 'dotenv/config';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {prisma} from '../lib/prisma';import {recordShadow,recordOutcome,shadowSummary} from '../services/aria_shadow';import {executeAria,decideAria,listAria} from '../services/aria';import {consoleData} from '../services/aria_console';
async function main(){const uid='shadow-check-'+randomUUID(),other='shadow-check-'+randomUUID();const checks:string[]=[];
try{
 await prisma.user.createMany({data:[{id:uid},{id:other}]});
 const output=[{name:'Fixture',rationale:'No model used',itemIds:['a','b']}];const before=JSON.stringify(output);
 const id=await recordShadow(uid,{occasion:'casual',weather:{temp:20,condition:'Clear'}},['a','b'],output);assert.equal(JSON.stringify(output),before);checks.push('Original recommendation output stays unchanged');
 await Promise.all(Array.from({length:3},()=>recordOutcome(uid,id,'presented',0)));await recordOutcome(uid,id,'marked_worn',0);
 assert.equal(await recordOutcome(other,id,'helpful',0),false);assert.equal(await recordOutcome(uid,id,'helpful',9),false);
 const s=await shadowSummary(uid);assert.equal(s.observedRequests,1);assert.equal(s.requestsPresented,1);assert.equal(s.observations[0].events.filter((e:any)=>e.kind==='pilot_presented').length,1);assert.equal(s.requestsMarkedWorn,1);assert.equal((await shadowSummary(other)).observedRequests,0);checks.push('Outcomes are scoped, bounded and deduplicated');
 assert.equal((await listAria(uid)).length,0);assert.equal((await consoleData(uid)).runs.length,0);checks.push('Passive records do not appear as actionable runs');
 let calls=0;assert.equal((await executeAria(uid,id,async()=>{calls++;throw Error('must not run');},async(_u,work)=>work())).status,'shadow_observed');assert.equal(calls,0);await assert.rejects(decideAria(uid,id,'approve'));assert.equal(await prisma.outfit.count({where:{userId:uid}}),0);checks.push('Shadow observation cannot generate or execute an outfit action');
 console.log(JSON.stringify({passed:true,checks,modelCalls:0},null,2));
}finally{await prisma.user.deleteMany({where:{id:{in:[uid,other]}}});await prisma.$disconnect();}}
main().catch(e=>{console.error('Shadow verification failed:',e.message);process.exitCode=1;});
