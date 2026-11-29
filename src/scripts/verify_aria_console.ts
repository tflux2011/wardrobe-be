import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { prisma } from '../lib/prisma';
import { submitAria,executeAria,decideAria,type Generator } from '../services/aria';
import { updatePolicy,consoleData,defaultPolicy } from '../services/aria_console';
async function main(){
  const uid=`aria-console-check-${randomUUID()}`,other=`aria-console-check-${randomUUID()}`;
  const checks:string[]=[];
  try{
    await prisma.user.createMany({data:[{id:uid},{id:other}]});
    const base={userId:uid,style:'casual',colors:'[]',occasions:'[]',seasons:'[]',tags:'[]',imageUrl:'',localImagePath:''};
    const a=await prisma.clothingItem.create({data:{...base,name:'Console check shirt',category:'top'}});
    const b=await prisma.clothingItem.create({data:{...base,name:'Console check trousers',category:'bottom'}});
    const input={occasion:'casual',itemIds:[a.id,b.id]},proposal={name:'Console test look',rationale:'Test fixture only',itemIds:[a.id,b.id],confidence:.9};
    let calls=0;const generator:Generator=async()=>{calls++;return {proposal,model:'test-fixture',usage:{}};};
    await assert.rejects(updatePolicy(uid,{...defaultPolicy,minConfidence:.5}));
    checks.push('confidence floor cannot be weakened');
    const first=await submitAria(uid,input,randomUUID());
    await updatePolicy(uid,{...defaultPolicy,paused:true});
    assert.equal((await executeAria(uid,first.id,generator)).status,'deferred');assert.equal(calls,0);
    checks.push('pause blocks inference before provider call');
    await updatePolicy(uid,{...defaultPolicy,cloudAllowed:false});
    assert.equal((await executeAria(uid,first.id,generator)).status,'deferred');assert.equal(calls,0);
    checks.push('cloud restriction blocks inference');
    await updatePolicy(uid,defaultPolicy);
    assert.equal((await executeAria(uid,first.id,generator)).status,'awaiting_approval');
    await updatePolicy(uid,{...defaultPolicy,paused:true});await assert.rejects(decideAria(uid,first.id,'approve'));
    checks.push('pause blocks approval');
    await updatePolicy(uid,{...defaultPolicy,minConfidence:.95});await assert.rejects(decideAria(uid,first.id,'approve'));
    checks.push('approval rechecks latest confidence threshold');
    const second=await submitAria(uid,input,randomUUID());
    assert.equal((await executeAria(uid,second.id,generator)).status,'needs_investigation');
    checks.push('generation observes configured threshold');
    const mine=await consoleData(uid),theirs=await consoleData(other);
    assert.equal(mine.runs.length,2);assert.equal(theirs.runs.length,0);assert.equal(theirs.policy.minConfidence,.8);
    assert.equal(mine.counts.awaiting_approval,1);assert.ok(mine.policy.events.length>=5);
    checks.push('dashboard data and policy history are account scoped');
    await prisma.ariaRun.update({where:{id:first.id},data:{createdAt:new Date('2000-01-01T00:00:00Z')}});
    await prisma.ariaRun.createMany({data:Array.from({length:105},()=>({id:randomUUID(),userId:uid,requestKey:randomUUID(),inputHash:'verification-fixture',input:JSON.stringify(input),status:'cancelled'}))});
    const paged=await consoleData(uid);
    assert.equal(paged.runs.some(r=>r.id===first.id),false);
    assert.equal(paged.approvalRuns.some(r=>r.id===first.id),true);
    checks.push('old pending approvals remain visible outside recent history');
    await updatePolicy(uid,defaultPolicy);
    assert.equal((await decideAria(uid,first.id,'approve')).status,'saved');
    assert.equal((await consoleData(uid)).counts.saved,1);
    const rls:any[]=await prisma.$queryRaw`SELECT c.relrowsecurity as enabled,has_table_privilege('anon','public."AriaPolicy"','SELECT') as anon_read,has_table_privilege('authenticated','public."AriaPolicy"','UPDATE') as client_write FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid WHERE c.relname='AriaPolicy' AND n.nspname='public'`;
    assert.equal(rls[0]?.enabled,true);assert.equal(rls[0]?.anon_read,false);assert.equal(rls[0]?.client_write,false);
    checks.push('policy table protected by RLS and revoked grants');
    console.log(JSON.stringify({checks,passed:true,modelCalls:0,mode:'deterministic fixtures on isolated database records'},null,2));
  }finally{
    await prisma.user.deleteMany({where:{id:{in:[uid,other]}}});
    await prisma.usageOperation.deleteMany({where:{userId:{in:[uid,other]}}});
    await prisma.usageCounter.deleteMany({where:{userId:{in:[uid,other]}}});await prisma.$disconnect();
  }
}
main().catch(()=>{console.error('ARIA console verification failed; no credentials were logged.');process.exitCode=1;});
