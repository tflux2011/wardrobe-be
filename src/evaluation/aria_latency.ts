/** Isolated DB regression checks and latency, including real quota code with a private budget namespace. */
import 'dotenv/config';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {prisma,databaseProfile} from '../lib/prisma';
import {submitAria,executeAria,decideAria,type Generator} from '../services/aria';
import {withAriaAllowance} from '../services/aria_allowance';
import {allowance,periodFor,positiveSetting} from '../services/usage';
import {updatePolicy,defaultPolicy} from '../services/aria_console';

const uid=`aria-latency-${randomUUID()}`,budget=`aria-latency-budget-${randomUUID()}`;
const otherUid=`aria-latency-${randomUUID()}`;
const output=resolve(process.env.ARIA_LATENCY_OUTPUT||'latency-results');mkdirSync(output,{recursive:true});
const timings:any[]=[],checks:string[]=[];
const fixture:Generator=async input=>({proposal:{name:'Synthetic outfit',rationale:'Latency fixture',itemIds:input.itemIds,confidence:.9},model:'fixture',usage:{}});
async function check(name:string,work:()=>Promise<void>){await work();checks.push(name);console.error(`Passed: ${name}`);}
async function counter(userId:string,feature:string){return prisma.usageCounter.findUnique({where:{userId_feature_period:{userId,feature,period:periodFor('styling')}}});}
async function resetQuotas(){await prisma.usageOperation.deleteMany({where:{userId:{in:[uid,otherUid]}}});await prisma.usageCounter.deleteMany({where:{userId:{in:[uid,otherUid,budget]}}});}
async function main(){
 try{
  await prisma.user.create({data:{id:uid}});
  const pieces=await prisma.clothingItem.createManyAndReturn({data:['top','bottom'].map(category=>({userId:uid,category,name:'Synthetic garment',style:'casual',colors:'[]',occasions:'[]',seasons:'[]',tags:'[]',imageUrl:'',localImagePath:''}))});
  const input={occasion:'casual',itemIds:pieces.map(p=>p.id)};
  await prisma.$queryRaw`SELECT 1`; // warm connection; each service/claim still performs its own SQL.
  for(let round=0;round<10;round++){
   for(const accounting of round%2?['isolated_quotas','fixture_only']:['fixture_only','isolated_quotas']){
    const steps:any[]=[];
    async function step<T>(name:string,work:()=>Promise<T>){const start=performance.now(),before=databaseProfile.count;const value=await work();steps.push({name,elapsedMs:+(performance.now()-start).toFixed(3),queryCount:databaseProfile.count-before});return value;}
    const started=performance.now(),before=databaseProfile.count;
    const run=await step('submit',()=>submitAria(uid,input,randomUUID()));
    const ready=await step('generate_and_checkpoint',()=>executeAria(uid,run.id,fixture,accounting==='fixture_only'?async(_u,work)=>work():async(u,work)=>withAriaAllowance(u,work,budget)));
    assert.equal(ready.status,'awaiting_approval');
    const saved=await step('approve_and_save',()=>decideAria(uid,run.id,'approve'));assert.equal(saved.status,'saved');
    timings.push({round,accounting,elapsedMs:+(performance.now()-started).toFixed(3),queryCount:databaseProfile.count-before,steps});
    writeFileSync(resolve(output,'timings.partial.json'),JSON.stringify(timings,null,2));
   }
  }
  await resetQuotas();
  await check('quota success persists done receipt and both counters',async()=>{
   assert.equal(await withAriaAllowance(uid,async()=>42,budget),42);
   assert.equal((await counter(uid,'styling'))?.used,1);assert.equal((await counter(budget,'text'))?.used,1);
   assert.equal(await prisma.usageOperation.count({where:{userId:uid,state:'done'}}),1);
  });
  await check('provider failure refunds user once and retains attempted platform cost',async()=>{
   await assert.rejects(withAriaAllowance(uid,async()=>{throw Error('fixture outage');},budget));
   assert.equal((await counter(uid,'styling'))?.used,1);assert.equal((await counter(budget,'text'))?.used,2);
   assert.equal(await prisma.usageOperation.count({where:{userId:uid,state:'failed'}}),1);
  });
  await check('user cap blocks concurrent reservations without charging rejected attempts',async()=>{
   await resetQuotas();await prisma.usageCounter.create({data:{userId:uid,feature:'styling',period:periodFor('styling'),used:allowance('styling')-1}});
   const outcomes=await Promise.allSettled(Array.from({length:3},()=>withAriaAllowance(uid,async()=>1,budget)));
   assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);assert.equal((await counter(uid,'styling'))?.used,allowance('styling'));assert.equal((await counter(budget,'text'))?.used,1);
  });
  await check('platform cap rolls back user reservation',async()=>{
   await resetQuotas();await prisma.usageCounter.create({data:{userId:budget,feature:'text',period:periodFor('styling'),used:positiveSetting('DAILY_PLATFORM_TEXT_LIMIT',2000)}});
   await assert.rejects(withAriaAllowance(uid,async()=>1,budget));assert.equal(await counter(uid,'styling'),null);assert.equal(await prisma.usageOperation.count({where:{userId:uid}}),0);
  });
  await check('stale reservation is reclaimed before admission',async()=>{
   await resetQuotas();await prisma.usageCounter.create({data:{userId:uid,feature:'styling',period:periodFor('styling'),used:allowance('styling')}});
   await prisma.usageOperation.create({data:{id:randomUUID(),userId:uid,feature:'styling',period:periodFor('styling'),amount:1,state:'pending',expiresAt:new Date(Date.now()-60000)}});
   await withAriaAllowance(uid,async()=>1,budget);assert.equal((await counter(uid,'styling'))?.used,allowance('styling'));
   assert.equal(await prisma.usageOperation.count({where:{userId:uid,state:'expired'}}),1);
  });
  await check('shared platform cap is enforced across concurrent different accounts',async()=>{
   await resetQuotas();await prisma.usageCounter.create({data:{userId:budget,feature:'text',period:periodFor('styling'),used:positiveSetting('DAILY_PLATFORM_TEXT_LIMIT',2000)-1}});
   const outcomes=await Promise.allSettled([uid,otherUid].map(owner=>withAriaAllowance(owner,async()=>1,budget)));
   assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);
   assert.equal((await counter(budget,'text'))?.used,positiveSetting('DAILY_PLATFORM_TEXT_LIMIT',2000));
   assert.equal(await prisma.usageOperation.count({where:{userId:{in:[uid,otherUid]}}}),1);
  });
  await check('expired reservations refund earlier periods and other features',async()=>{
   await resetQuotas();await prisma.usageCounter.create({data:{userId:uid,feature:'trips',period:'2000-01',used:3}});
   await prisma.usageOperation.create({data:{id:randomUUID(),userId:uid,feature:'trips',period:'2000-01',amount:3,state:'pending',expiresAt:new Date(0)}});
   await withAriaAllowance(uid,async()=>1,budget);
   assert.equal((await prisma.usageCounter.findUniqueOrThrow({where:{userId_feature_period:{userId:uid,feature:'trips',period:'2000-01'}}})).used,0);
  });
  await check('late settlement cannot charge or refund an expired reservation twice',async()=>{
   await resetQuotas();let started!:()=>void,release!:()=>void;
   const reached=new Promise<void>(r=>started=r),wait=new Promise<void>(r=>release=r);
   const pending=withAriaAllowance(uid,async()=>{started();await wait;return 1;},budget);
   await reached;await prisma.usageOperation.updateMany({where:{userId:uid,state:'pending'},data:{expiresAt:new Date(0)}});
   await withAriaAllowance(uid,async()=>1,budget);release();await pending;
   assert.equal((await counter(uid,'styling'))?.used,1);assert.equal((await counter(budget,'text'))?.used,2);
   assert.equal(await prisma.usageOperation.count({where:{userId:uid,state:'expired'}}),1);
  });
  await check('concurrent submit reuses one run and rejects changed input',async()=>{
   const key=randomUUID(),runs=await Promise.all(Array.from({length:3},()=>submitAria(uid,input,key)));
   assert.equal(new Set(runs.map(r=>r.id)).size,1);await assert.rejects(submitAria(uid,{...input,occasion:'work'},key));
  });
  await check('concurrent workers invoke provider once',async()=>{
   const row=await submitAria(uid,input,randomUUID());let calls=0;
   await Promise.all(Array.from({length:3},()=>executeAria(uid,row.id,async(...args)=>{calls++;await new Promise(r=>setTimeout(r,100));return fixture(...args);},async(_u,work)=>work())));
   assert.equal(calls,1);assert.equal((await prisma.ariaRun.findUniqueOrThrow({where:{id:row.id}})).status,'awaiting_approval');
  });
  await check('cancellation during inference prevents checkpoint and save',async()=>{
   const row=await submitAria(uid,input,randomUUID());let started!:()=>void,release!:()=>void;
   const reached=new Promise<void>(r=>started=r),wait=new Promise<void>(r=>release=r);
   const pending=executeAria(uid,row.id,async(...args)=>{started();await wait;return fixture(...args);},async(_u,work)=>work());
   await reached;await decideAria(uid,row.id,'cancel');release();assert.equal((await pending).status,'cancelled');
   assert.equal(await prisma.outfit.count({where:{id:`aria-${row.id}`}}),0);
  });
  await check('approval uses latest threshold and garment ownership',async()=>{
   const row=await submitAria(uid,input,randomUUID());await executeAria(uid,row.id,fixture,async(_u,work)=>work());
   await updatePolicy(uid,{...defaultPolicy,minConfidence:.95});await assert.rejects(decideAria(uid,row.id,'approve'));
   await updatePolicy(uid,defaultPolicy);await prisma.clothingItem.delete({where:{id:pieces[0].id}});await assert.rejects(decideAria(uid,row.id,'approve'));
   assert.equal(await prisma.outfit.count({where:{id:`aria-${row.id}`}}),0);
  });
 }finally{
  await resetQuotas();await prisma.user.deleteMany({where:{id:uid}});
  const remaining=await prisma.user.count({where:{id:uid}});
  writeFileSync(resolve(output,'results.json'),JSON.stringify({timings,checks,remainingSyntheticUsers:remaining,modelApiCalls:0,budgetNamespace:'isolated synthetic counter; production platform budget untouched',runtime:process.version},null,2));
  await prisma.$disconnect();
 }
}
main().catch(e=>{console.error('Latency regression failed:',e.message);process.exitCode=1;});
