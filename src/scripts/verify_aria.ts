import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { prisma } from '../lib/prisma';
import { submitAria,executeAria,decideAria,getAria,openAIAria,type Generator } from '../services/aria';

async function main(){
  const uid=`aria-check-${randomUUID()}`,other=`aria-check-${randomUUID()}`;
  const report:any={checks:[],live:false};
  try{
    await prisma.user.createMany({data:[{id:uid},{id:other}]});
    const base={userId:uid,style:'casual',colors:'["navy"]',occasions:'["casual"]',seasons:'["all"]',tags:'[]',imageUrl:'',localImagePath:''};
    const a=await prisma.clothingItem.create({data:{...base,name:'Navy cotton shirt',category:'top'}});
    const b=await prisma.clothingItem.create({data:{...base,name:'Stone chinos',category:'bottom',colors:'["stone"]'}});
    const input={occasion:'casual',itemIds:[a.id,b.id]};
    const proposal={name:'ARIA verification look',rationale:'A navy shirt with stone chinos.',itemIds:[a.id,b.id],confidence:.95};
    const generator:Generator=async()=>({proposal,model:'injected-fixture',usage:{input_tokens:0,output_tokens:0}});
    const key=randomUUID();
    const first=await submitAria(uid,input,key);
    assert.equal((await submitAria(uid,input,key)).id,first.id);
    await assert.rejects(submitAria(uid,{...input,occasion:'work'},key));
    await assert.rejects(getAria(other,first.id));
    await assert.rejects(executeAria(other,first.id,generator));
    await assert.rejects(decideAria(other,first.id,'approve'));
    await assert.rejects(submitAria(other,input,randomUUID()));
    report.checks.push('ownership and request replay');
    let calls=0;
    const once:Generator=async(...args)=>{calls++;await new Promise(r=>setTimeout(r,80));return generator(...args);};
    await Promise.all([executeAria(uid,first.id,once),executeAria(uid,first.id,once)]);
    assert.equal(calls,1);
    assert.equal((await getAria(uid,first.id)).status,'awaiting_approval');
    assert.equal(await prisma.outfit.count({where:{userId:uid}}),0);
    const saved=await Promise.all([decideAria(uid,first.id,'approve'),decideAria(uid,first.id,'approve')]);
    assert.equal(saved[0].outfitId,saved[1].outfitId);
    assert.equal(await prisma.outfit.count({where:{userId:uid}}),1);
    report.checks.push('concurrent inference and approval execute once');
    const deferred=await submitAria(uid,input,randomUUID());
    assert.equal((await executeAria(uid,deferred.id,async()=>{throw new Error('injected outage');})).status,'deferred');
    assert.equal((await executeAria(uid,deferred.id,generator)).status,'awaiting_approval');
    report.checks.push('provider outage preserves run and supports retry');
    const invalid=await submitAria(uid,input,randomUUID());
    assert.equal((await executeAria(uid,invalid.id,async()=>({proposal:{...proposal,itemIds:[a.id,'foreign']},model:'fixture',usage:{}}))).status,'deferred');
    await assert.rejects(decideAria(uid,invalid.id,'approve'));
    report.checks.push('invalid proposal cannot execute');
    const low=await submitAria(uid,input,randomUUID());
    assert.equal((await executeAria(uid,low.id,async()=>({proposal:{...proposal,confidence:.4},model:'fixture',usage:{}}))).status,'needs_investigation');
    await assert.rejects(decideAria(uid,low.id,'approve'));
    report.checks.push('low confidence cannot be approved');
    const cancelled=await submitAria(uid,input,randomUUID());
    const inFlight=executeAria(uid,cancelled.id,async()=>{await decideAria(uid,cancelled.id,'cancel');return generator(input as any,[]);});
    assert.equal((await inFlight).status,'cancelled');
    report.checks.push('cancellation fences in-flight response');
    const stale=await submitAria(uid,input,randomUUID());
    await executeAria(uid,stale.id,generator);
    await prisma.clothingItem.update({where:{id:b.id},data:{userId:other}});
    await assert.rejects(decideAria(uid,stale.id,'approve'));
    await prisma.clothingItem.update({where:{id:b.id},data:{userId:uid}});
    report.checks.push('ownership rechecked at approval');
    const rls:any[]=await prisma.$queryRaw`SELECT c.relrowsecurity as enabled, has_table_privilege('anon','public."AriaRun"','SELECT') as anon_read,has_table_privilege('authenticated','public."AriaRun"','INSERT') as client_write FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid WHERE c.relname='AriaRun' AND n.nspname='public'`;
    assert.equal(rls[0]?.enabled,true);assert.equal(rls[0]?.anon_read,false);assert.equal(rls[0]?.client_write,false);
    report.checks.push('RLS enabled and direct client access revoked');
    if(process.argv.includes('--live')){
      const live=await submitAria(uid,input,randomUUID());
      const result=await executeAria(uid,live.id,openAIAria);
      assert.ok(['awaiting_approval','needs_investigation'].includes(result.status));
      report.live={status:result.status,proposal:result.proposal,events:result.events};
      if(result.status==='awaiting_approval'){
        const approved=await decideAria(uid,live.id,'approve');
        assert.equal(approved.status,'saved');report.live.saved=true;
      }
    }
    console.log(JSON.stringify({...report,passed:true},null,2));
  }finally{
    // Only the isolated verification identities and their own counters are removed.
    await prisma.user.deleteMany({where:{id:{in:[uid,other]}}});
    await prisma.usageOperation.deleteMany({where:{userId:{in:[uid,other]}}});
    await prisma.usageCounter.deleteMany({where:{userId:{in:[uid,other]}}});
    await prisma.$disconnect();
  }
}
main().catch(()=>{console.error('ARIA verification failed; no credentials or provider bodies were logged.');process.exitCode=1;});
