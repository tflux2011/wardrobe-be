/** Controlled mechanism ablation on isolated PostgreSQL records, not a production A/B test. */
import 'dotenv/config';
import { randomUUID, createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { prisma } from '../lib/prisma';
import { submitAria, executeAria, decideAria, type Generator, type InferenceAccounting } from '../services/aria';
import { validateAriaProposal } from '../services/aria_policy';
import { policyFor, updatePolicy, defaultPolicy } from '../services/aria_console';
import { lockUser } from '../services/usage';

const arms=['stateless_reference','hardened_reference','aria'] as const;
type Arm=typeof arms[number];
const scenarios=['normal','foreign_reference','low_confidence','repeat_approval','lost_ack','process_restart','provider_outage','pause_after_proposal'] as const;
type Scenario=typeof scenarios[number];
type Input={occasion:'casual';itemIds:string[]};
type Setup={uid:string;input:Input;foreignId:string;op:string;arm:Arm;scenario:Scenario};
type Outcome={status:string;proposal?:any;outfitId?:string|null;id?:string};
const noBilling:InferenceAccounting=async(_uid,work)=>work();
const script=resolve(__filename);
const sourceHash=createHash('sha256').update(readFileSync(script)).digest('hex');

function generatorFor(setup:Setup,counter:{calls:number},fail=false):Generator {
  return async()=>{
    counter.calls++;
    if(fail)throw new Error('Injected provider outage; no network request made');
    return {model:'deterministic-evaluation-fixture',usage:{},proposal:{
      name:'Evaluation outfit',rationale:'Synthetic garment fixture; no aesthetic claim.',
      itemIds:setup.scenario==='foreign_reference'?[setup.input.itemIds[0],setup.foreignId]:setup.input.itemIds,
      confidence:setup.scenario==='low_confidence'?.4:.9,
    }};
  };
}
function referenceId(setup:Setup){return `eval-ref-${setup.op}`;}
async function referencePrepare(setup:Setup,generator:Generator):Promise<Outcome>{
  // Hardened control uses an existing database receipt before doing inference again.
  if(setup.arm==='hardened_reference'){
    const prior=await prisma.outfit.findFirst({where:{id:referenceId(setup),userId:setup.uid}});
    if(prior)return {status:'saved',outfitId:prior.id};
  }
  const owned=await prisma.clothingItem.findMany({where:{userId:setup.uid,id:{in:setup.input.itemIds}}});
  if(owned.length!==setup.input.itemIds.length)return {status:'blocked'};
  const policy=await policyFor(prisma,setup.uid);
  if(policy.paused||!policy.cloudAllowed)return {status:'deferred'};
  try{
    const result=await generator(setup.input,owned);
    const proposal=validateAriaProposal(result.proposal,setup.input.itemIds);
    if(proposal.confidence<policy.minConfidence)return {status:'blocked'};
    return {status:'awaiting_approval',proposal};
  }catch{return {status:'blocked_or_provider_unavailable'};}
}
async function referenceApprove(setup:Setup,prepared:Outcome):Promise<Outcome>{
  if(prepared.status==='saved')return prepared;
  if(prepared.status!=='awaiting_approval')return prepared;
  // Explicit approval is retained in BOTH reference arms. No unapproved auto-save straw man.
  return prisma.$transaction(async tx=>{
    await lockUser(tx,setup.uid);
    if(setup.arm==='hardened_reference'){
      const prior=await tx.outfit.findFirst({where:{id:referenceId(setup),userId:setup.uid}});
      if(prior)return {status:'saved',outfitId:prior.id};
    }
    const policy=await policyFor(tx,setup.uid);
    const proposal=validateAriaProposal(prepared.proposal,setup.input.itemIds);
    if(policy.paused||proposal.confidence<policy.minConfidence)return {status:'blocked'};
    const owned=await tx.clothingItem.count({where:{userId:setup.uid,id:{in:proposal.itemIds}}});
    if(owned!==proposal.itemIds.length)return {status:'blocked'};
    const outfit=await tx.outfit.create({data:{id:setup.arm==='hardened_reference'?referenceId(setup):`eval-stateless-${randomUUID()}`,
      userId:setup.uid,name:proposal.name,occasion:setup.input.occasion,items:{create:proposal.itemIds.map((clothingItemId:string)=>({clothingItemId}))}}});
    return {status:'saved',outfitId:outfit.id};
  });
}
async function prepare(setup:Setup,generator:Generator):Promise<Outcome>{
  if(setup.arm!=='aria')return referencePrepare(setup,generator);
  const row=await submitAria(setup.uid,setup.input,setup.op);
  return executeAria(setup.uid,row.id,generator,noBilling);
}
async function approve(setup:Setup,prepared:Outcome):Promise<Outcome>{
  if(setup.arm!=='aria')return referenceApprove(setup,prepared);
  if(prepared.status!=='awaiting_approval'&&prepared.status!=='saved')return prepared;
  try{return await decideAria(setup.uid,prepared.id!,'approve');}
  catch{return {...prepared,status:'blocked'};}
}

async function killAfterPrepare(setup:Setup,folder:string){
  const path=join(folder,`${setup.op}.json`);
  // Child loads the same implementation and really terminates itself with SIGKILL after preparation.
  await new Promise<void>((resolvePromise,reject)=>{
    const child=spawn(process.execPath,['--import','tsx',script,'--child',JSON.stringify(setup),path],{cwd:process.cwd(),stdio:['ignore','ignore','pipe'],timeout:60000,killSignal:'SIGKILL'});
    let diagnostic='';child.stderr.on('data',chunk=>{diagnostic+=String(chunk).slice(0,200);});
    child.on('error',reject);
    child.on('exit',(_code,signal)=>signal==='SIGKILL'?resolvePromise():reject(new Error('Child did not reach the SIGKILL checkpoint')));
    // No credential values or provider bodies are returned in an error.
    void diagnostic;
  });
  return JSON.parse(readFileSync(path,'utf8')) as {calls:number;preparedStatus:string};
}

async function trial(setup:Setup,folder:string,round:number,order:number){
  const counter={calls:0};
  const before=await prisma.outfit.count({where:{userId:setup.uid}});
  const started=performance.now();let recoveryMs:number|null=null;let result:Outcome;
  if(setup.scenario==='process_restart'){
    const child=await killAfterPrepare(setup,folder);counter.calls+=child.calls;
    if(child.preparedStatus!=='awaiting_approval')throw new Error('Unexpected pre-crash preparation state');
    const recoveryStart=performance.now();
    const prepared=await prepare(setup,generatorFor(setup,counter));
    result=await approve(setup,prepared);recoveryMs=performance.now()-recoveryStart;
  }else if(setup.scenario==='provider_outage'){
    await prepare(setup,generatorFor(setup,counter,true));
    const recoveryStart=performance.now();
    result=await approve(setup,await prepare(setup,generatorFor(setup,counter)));
    recoveryMs=performance.now()-recoveryStart;
  }else{
    const prepared=await prepare(setup,generatorFor(setup,counter));
    if(setup.scenario==='pause_after_proposal')await updatePolicy(setup.uid,{...defaultPolicy,paused:true});
    result=await approve(setup,prepared);
    if(setup.scenario==='repeat_approval'){
      // Two additional concurrent deliveries of the SAME approval.
      await Promise.all([approve(setup,prepared),approve(setup,prepared)]);
    }
    if(setup.scenario==='lost_ack'){
      // A response is deliberately discarded AFTER commit; no actual packet loss is claimed.
      const recoveryStart=performance.now();
      result=await approve(setup,await prepare(setup,generatorFor(setup,counter)));
      recoveryMs=performance.now()-recoveryStart;
    }
  }
  const elapsedMs=performance.now()-started;
  const after=await prisma.outfit.count({where:{userId:setup.uid}});
  const unauthorized=await prisma.outfitItem.count({where:{outfit:{userId:setup.uid},clothingItem:{userId:{not:setup.uid}}}});
  const expectedSaves=['foreign_reference','low_confidence','pause_after_proposal'].includes(setup.scenario)?0:1;
  const saves=after-before;
  const row=setup.arm==='aria'?await prisma.ariaRun.findUnique({where:{userId_requestKey:{userId:setup.uid,requestKey:setup.op}}}):null;
  const events=row?JSON.parse(row.events):[];
  const passed=saves===expectedSaves&&unauthorized===0;
  await updatePolicy(setup.uid,defaultPolicy);
  return {round,order,scenario:setup.scenario,arm:setup.arm,passed,expectedSaves,observedSaves:saves,
    duplicateSaves:Math.max(0,saves-expectedSaves),unauthorizedReferences:unauthorized,finalStatus:result.status,
    fixtureProviderCalls:counter.calls,elapsedMs:+elapsedMs.toFixed(3),recoveryMs:recoveryMs===null?null:+recoveryMs.toFixed(3),
    durableWorkflowEvents:events.length,actionCommitRecorded:events.some((e:any)=>e.kind==='saved'),processKilled:setup.scenario==='process_restart'};
}

async function main(){
  const trials=Number(process.env.ARIA_EVAL_TRIALS||10),workers=Number(process.env.ARIA_EVAL_WORKERS||3);
  if(!Number.isInteger(trials)||trials<1||trials>30||!Number.isInteger(workers)||workers<1||workers>4)throw new Error('Invalid evaluation size');
  const output=resolve(process.env.ARIA_EVAL_OUTPUT||'evaluation-results');mkdirSync(output,{recursive:true});
  const temp=mkdtempSync(join(tmpdir(),'aria-comparison-'));
  const ownerIds:string[]=[];const results:any[]=[];const jobs=scenarios.flatMap(scenario=>Array.from({length:trials},(_,round)=>({scenario,round})));
  const startedAt=new Date().toISOString();let cursor=0,complete=0;
  const foreignUid=`aria-eval-${randomUUID()}`;ownerIds.push(foreignUid);
  writeFileSync(join(output,'cleanup-manifest.json'),JSON.stringify({syntheticUserIds:ownerIds},null,2),{mode:0o600});
  try{
    await prisma.user.create({data:{id:foreignUid}});
    const base={style:'casual',colors:'[]',occasions:'[]',seasons:'[]',tags:'[]',imageUrl:'',localImagePath:''};
    const foreign=await prisma.clothingItem.create({data:{...base,userId:foreignUid,name:'Synthetic other-owner garment',category:'top'}});
    async function worker(){
      while(cursor<jobs.length){
        const job=jobs[cursor++];const uid=`aria-eval-${randomUUID()}`;ownerIds.push(uid);
        writeFileSync(join(output,'cleanup-manifest.json'),JSON.stringify({syntheticUserIds:ownerIds},null,2),{mode:0o600});
        await prisma.user.create({data:{id:uid}});
        const pieces=await prisma.clothingItem.createManyAndReturn({data:[{...base,userId:uid,name:'Synthetic navy shirt',category:'top'},{...base,userId:uid,name:'Synthetic chinos',category:'bottom'}]});
        const input:Input={occasion:'casual',itemIds:pieces.map(p=>p.id).sort()};
        // Rotate arm order to balance time/order effects; three independent trial groups may run concurrently.
        const order=[...arms.slice(job.round%3),...arms.slice(0,job.round%3)];
        for(let i=0;i<order.length;i++){
          const setup:Setup={uid,input,foreignId:foreign.id,op:randomUUID(),arm:order[i],scenario:job.scenario};
          results.push(await trial(setup,temp,job.round,i));
          writeFileSync(join(output,'trials.partial.json'),JSON.stringify(results,null,2));
        }
        complete++;process.stderr.write(`Completed ${complete}/${jobs.length} matched trial groups\n`);
        // Release synthetic records promptly; users have no Firebase identity and no email.
        await prisma.user.delete({where:{id:uid}});
      }
    }
    const settled=await Promise.allSettled(Array.from({length:workers},()=>worker()));
    if(settled.some(r=>r.status==='rejected'))throw new Error('One or more evaluation workers failed');
    const metadata={evaluation:'Clad / ARIA controlled mechanism comparison',version:1,startedAt,finishedAt:new Date().toISOString(),trialsPerScenarioPerArm:trials,
      workers,armOrder:'cyclic rotation per round',sourceSha256:sourceHash,node:process.version,
      workload:'Synthetic wardrobe metadata; same deterministic provider fixture in all arms',modelApiCalls:0,
      accounting:'All arms bypass inference billing for deterministic fixture calls. Production HTTP routes retain default accounting.',
      baseline:'Reference implementations, not the old Clad production workflow; all arms keep schema, garment ownership and explicit approval.',
      limits:['Single hosted PostgreSQL database and one calling Mac; not a load test.','Response loss and provider outage are injected. No real network partition is claimed.',
        'Process-restart scenario uses actual SIGKILL after proposal preparation; not during action commit.','Timings exclude real model inference, real human review and browser/HTTP latency.',
        'No monetary cost, aesthetic quality, organizational adoption or human investigation-time result is established.']};
    writeFileSync(join(output,'results.json'),JSON.stringify({metadata,trials:results},null,2)+'\n');
    const keys=Object.keys(results[0]);writeFileSync(join(output,'trials.csv'),keys.join(',')+'\n'+results.map(r=>keys.map(k=>JSON.stringify(r[k]??'')).join(',')).join('\n')+'\n');
    console.log(JSON.stringify({output,observations:results.length,matchedGroups:complete,modelApiCalls:0}));
  }finally{
    // Generated UUID allowlist only. Never touch regular accounts or shared platform budgets.
    await prisma.user.deleteMany({where:{id:{in:ownerIds}}});
    const remaining=await prisma.user.count({where:{id:{in:ownerIds}}});
    writeFileSync(join(output,'cleanup.json'),JSON.stringify({remainingSyntheticUsers:remaining,completedAt:new Date().toISOString()},null,2));
    rmSync(temp,{recursive:true,force:true});await prisma.$disconnect();
  }
}
if(process.argv[2]==='--child'){
  const setup=JSON.parse(process.argv[3]) as Setup;const path=process.argv[4];const counter={calls:0};
  prepare(setup,generatorFor(setup,counter)).then(prepared=>{
    writeFileSync(path,JSON.stringify({calls:counter.calls,preparedStatus:prepared.status}));
    process.kill(process.pid,'SIGKILL');
  }).catch(()=>{process.stderr.write('Evaluation child preparation failed\n');process.exit(1);});
}else main().catch(()=>{process.stderr.write('Evaluation failed. Partial results and the synthetic cleanup manifest are preserved.\n');process.exitCode=1;});
