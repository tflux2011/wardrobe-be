import {test} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {once} from 'node:events';
import trips from '../src/routes/trips';
import {wardrobeRouter} from '../src/routes/wardrobe';
import {prisma} from '../src/lib/prisma';
import {requestLogger} from '../src/middleware/request_logger';

test('deletions have durable intent, atomic outcome, ownership scope and one correlated request id',async t=>{
 const originals={transaction:prisma.$transaction,execute:prisma.$executeRaw};
 const events:Array<{phase:unknown,requestId:unknown,details:any}>=[],deletes:any[]=[],contexts:any[]=[];
 let fail=false,entityCount=2;
 const record=async(_sql:unknown,...values:any[])=>{if(values.length<7)return 1;events.push({requestId:values[0],phase:values[1],details:JSON.parse(values[6])});return 1;};
 prisma.$executeRaw=record as any;
 prisma.$transaction=(async(run:any)=>run({
  $executeRaw:record,$queryRaw:async(_s:unknown,...values:any[])=>{contexts.push(values);return [];},
  trip:{count:async({where}:any)=>where.id?0:entityCount,
   deleteMany:async(q:any)=>{if(fail)throw Object.assign(new Error('simulated'),{code:'TEST_ROLLBACK'});deletes.push(q);entityCount--;return {count:1};}},
  clothingItem:{findUnique:async({where}:any)=>({id:where.id,userId:where.id==='foreign'?'another-owner':'owner',imageUrl:''}),count:async({where}:any)=>where.id?0:entityCount,
   deleteMany:async(q:any)=>{deletes.push(q);entityCount--;return {count:1};}},
 })) as any;
 t.after(()=>{prisma.$transaction=originals.transaction;prisma.$executeRaw=originals.execute;});
 const app=express();app.use(requestLogger);app.use((req,_res,next)=>{if(req.get('x-test-user'))req.user={uid:'owner',email:null};next();});app.use('/api/trips',trips);app.use('/api/wardrobe',wardrobeRouter);
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(async()=>{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));});
 const base=`http://127.0.0.1:${(server.address() as any).port}`;
 const headers={'x-test-user':'yes','x-clad-deletion-confirmation':'a'.repeat(64),'x-clad-operation-id':'operation-one','x-clad-install-id':'install-one','authorization':'Bearer never-log-this-token'};
 assert.equal((await fetch(base+'/api/trips/one',{method:'DELETE'})).status,401);assert.equal(events.length,0);
 assert.equal((await fetch(base+'/api/trips/one',{method:'DELETE',headers:{'x-test-user':'yes'}})).status,428);assert.equal(deletes.length,0);
 const response=await fetch(base+'/api/trips/one',{method:'DELETE',headers});assert.equal(response.status,200);
 assert.deepEqual(deletes,[{where:{id:'one',userId:'owner'}}]);
 assert.deepEqual(events.map(e=>e.phase),['api_requested','api_committed']);
 assert.equal(events[0].requestId,response.headers.get('x-request-id'));assert.equal(events[1].requestId,events[0].requestId);
 assert.equal(events[1].details.beforeCount,2);assert.equal(events[1].details.afterCount,1);assert.equal(events[1].details.targetRemaining,0);
 assert.equal(events[0].details.clientOperationId,'operation-one');assert.equal(events[0].details.clientInstallId,'install-one');
 assert.equal(JSON.stringify(events).includes('never-log-this-token'),false);
 assert.deepEqual(contexts[0],['owner',events[0].requestId]);
 fail=true;assert.equal((await fetch(base+'/api/trips/failing',{method:'DELETE',headers})).status,500);
 assert.deepEqual(events.slice(-2).map(e=>e.phase),['api_requested','api_failed']);fail=false;
 const before=deletes.length;
 assert.equal((await fetch(base+'/api/wardrobe/foreign',{method:'DELETE',headers})).status,403);assert.equal(deletes.length,before);
 assert.equal(events.at(-1)?.phase,'api_denied');
 assert.equal((await fetch(base+'/api/wardrobe/owned',{method:'DELETE',headers})).status,200);
 assert.deepEqual(deletes.at(-1),{where:{id:'owned',userId:'owner'}});
 assert.equal(events.at(-1)?.phase,'api_committed');
});
