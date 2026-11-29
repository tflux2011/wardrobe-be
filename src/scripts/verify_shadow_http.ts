import 'dotenv/config';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {writeFileSync} from 'node:fs';
import {prisma} from '../lib/prisma';import {recordShadow} from '../services/aria_shadow';
const key=process.env.FIREBASE_WEB_API_KEY!.trim().replace(/^["']|["']$/g,''),email=`shadow-http-${randomUUID()}@example.invalid`,password=randomUUID()+'Aa1!';let uid='',token='';
async function auth(action:string,body:any){const r=await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:${action}?key=${key}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const d:any=await r.json();if(!r.ok)throw Error('Synthetic authentication failed');return d;}
async function api(path:string,body?:unknown){const r=await fetch('https://wardrobe-be-fzoh.onrender.com'+path,{method:body===undefined?'GET':'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});assert.equal(r.status,200);return r.json() as Promise<any>;}
async function main(){const checks:string[]=[];try{
 const a=await auth('signUp',{email,password,returnSecureToken:true});uid=a.localId;token=a.idToken;await prisma.user.create({data:{id:uid}});
 const id=await recordShadow(uid,{occasion:'casual',weather:{temp:20,condition:'Clear'}},['a','b'],[{name:'Synthetic look',rationale:'Fixture only',itemIds:['a','b']}]);
 assert.equal((await api('/api/aria')).length,0);checks.push('Live normal-run list excludes passive observations');
 await api(`/api/aria/shadow/${id}/outcomes`,{kind:'presented',index:0});await api(`/api/aria/shadow/${id}/outcomes`,{kind:'helpful',index:0});
 const s=await api('/api/aria/shadow/summary');assert.equal(s.observedRequests,1);assert.equal(s.requestsPresented,1);assert.equal(s.helpfulReviews,1);checks.push('Live authenticated outcomes appear in the private participant summary');
 const blocked=await fetch('https://wardrobe-be-fzoh.onrender.com/api/admin/aria-shadow');assert.equal(blocked.status,401);checks.push('Cohort review requires admin authentication');
}finally{if(uid){await prisma.user.deleteMany({where:{id:uid}});const a=await auth('signInWithPassword',{email,password,returnSecureToken:true});await auth('delete',{idToken:a.idToken});}await prisma.$disconnect();}
 const result={passed:true,checks,modelCalls:0,syntheticIdentityRemoved:true};writeFileSync('/Users/tobiadeosun/Documents/ChatGPT/Fun things/aria/reports/shadow-pilot/live-backend-check.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));}
main().catch(()=>{console.error('Shadow HTTP verification failed; credentials were not logged.');process.exitCode=1;});
