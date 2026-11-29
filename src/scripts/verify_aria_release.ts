import 'dotenv/config';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {writeFileSync} from 'node:fs';
import {prisma} from '../lib/prisma';
import {submitAria,executeAria} from '../services/aria';
const base='https://wardrobe-be-fzoh.onrender.com';
const key=process.env.FIREBASE_WEB_API_KEY!.trim().replace(/^["']|["']$/g,'');
const email=`aria-release-${randomUUID()}@example.invalid`,password=randomUUID()+'Aa1!';
let uid='',token='';const checks:string[]=[],timings:any[]=[];
async function firebase(action:string,body:any){const r=await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:${action}?key=${key}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const d:any=await r.json();if(!r.ok)throw Error(`Synthetic authentication ${action} failed (${r.status})`);return d;}
async function request(path:string,body?:any){const start=performance.now();const r=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const d:any=await r.json();timings.push({path:path.replace(/[a-f0-9-]{36}/g,':id'),httpMs:+(performance.now()-start).toFixed(2),serverTiming:r.headers.get('Server-Timing'),httpStatus:r.status});if(!r.ok)throw Error(`Release request failed (${r.status})`);return d;}
async function main(){let cleanup=false;let result:any={};
 try{
  const health:any=await (await fetch(base+'/health')).json();assert.equal(health.aria,'runtime-v3');assert.equal(health.databasePool,'session');checks.push('Live release and session pool verified');
  const auth=await firebase('signUp',{email,password,returnSecureToken:true});uid=auth.localId;token=auth.idToken;
  await prisma.user.create({data:{id:uid}});
  const pieces=await prisma.clothingItem.createManyAndReturn({data:[{name:'Navy cotton shirt',category:'top'},{name:'Beige tailored trousers',category:'bottom'}].map(p=>({...p,userId:uid,style:'casual',colors:'[]',occasions:'[]',seasons:'[]',tags:'[]',imageUrl:'',localImagePath:''}))});
  const input={occasion:'casual',itemIds:pieces.map(p=>p.id)},requestKey=randomUUID();
  const run=await request('/api/aria',{requestKey,input});assert.equal((await request('/api/aria',{requestKey,input})).id,run.id);checks.push('Authenticated HTTP submission replay returns same run');
  const ready=await request(`/api/aria/${run.id}/run`,{});assert.equal(ready.status,'awaiting_approval');checks.push('Actual live provider proposal passes validation and requires approval');
  const saved=await request(`/api/aria/${run.id}/decision`,{decision:'approve'});assert.equal(saved.status,'saved');
  const repeated=await request(`/api/aria/${run.id}/decision`,{decision:'approve'});assert.equal(saved.outfitId,repeated.outfitId);assert.equal(await prisma.outfit.count({where:{userId:uid}}),1);checks.push('Live approval creates one outfit and replay returns its receipt');
  const bad=await submitAria(uid,input,randomUUID());await executeAria(uid,bad.id,async()=>({proposal:{name:'Invalid fixture',rationale:'Testing diagnostics',itemIds:[input.itemIds[0],'not-selected'],confidence:.9},model:'fixture',usage:{}}),async(_uid,work)=>work());
  const deferred=await request(`/api/aria/${bad.id}`);assert.equal(deferred.diagnostic.code,'INVALID_PROPOSAL');assert.equal(deferred.diagnostic.saved,false);assert.ok(deferred.diagnostic.nextStep);checks.push('Live API exposes persisted invalid-proposal diagnostic and next action');
  result={passed:true,health,checks,timings,actualProviderCalls:1,providerEvent:ready.events.find((e:any)=>e.kind==='provider_completed')?.detail,scope:'One synthetic account; model time and workflow Server-Timing recorded separately. Not a load test or production SLA.'};
 }finally{
  if(uid){await prisma.user.deleteMany({where:{id:uid}});await prisma.usageOperation.deleteMany({where:{userId:uid}});await prisma.usageCounter.deleteMany({where:{userId:uid}});
   const fresh=await firebase('signInWithPassword',{email,password,returnSecureToken:true});await firebase('delete',{idToken:fresh.idToken});cleanup=await prisma.user.count({where:{id:uid}})===0;}
  await prisma.$disconnect();
  writeFileSync('/Users/tobiadeosun/Documents/ChatGPT/Fun things/aria/reports/rollout/production-check.json',JSON.stringify({...result,cleanupVerified:cleanup},null,2));
 }
 console.log(JSON.stringify({passed:true,checks,timings,cleanupVerified:cleanup},null,2));
}
main().catch(()=>{console.error('Release verification failed; credentials were not logged.');process.exitCode=1;});
