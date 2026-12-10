import 'dotenv/config';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import express from 'express';
import {once} from 'node:events';
import {prisma} from '../lib/prisma';
import trips from '../routes/trips';
import {wardrobeRouter} from '../routes/wardrobe';
import {requestLogger} from '../middleware/request_logger';

async function main(){
 const uid=`deletion-trace-check-${randomUUID()}`;
 let server:ReturnType<express.Express['listen']>|undefined;
 try{
  await prisma.user.create({data:{id:uid}});
  const trip=await prisma.trip.create({data:{userId:uid,destination:'Synthetic audit check',purpose:'Verification only',startDate:new Date('2026-12-21'),endDate:new Date('2026-12-21'),packingList:'[]',dailyOutfits:'[]'}});
  const piece=await prisma.clothingItem.create({data:{userId:uid,name:'Synthetic audit check',category:'top',style:'casual',colors:'[]',occasions:'[]',seasons:'[]',tags:'[]',imageUrl:'',localImagePath:''}});
  const app=express();app.use(requestLogger);app.use((req,_res,next)=>{req.user={uid,email:null};next();});app.use('/api/trips',trips);app.use('/api/wardrobe',wardrobeRouter);
  server=app.listen(0,'127.0.0.1');await once(server,'listening');const base=`http://127.0.0.1:${(server.address() as any).port}`;
  for(const [path,entity,id] of [['trips','Trip',trip.id],['wardrobe','ClothingItem',piece.id]]){
   const operation=randomUUID();const response=await fetch(`${base}/api/${path}/${id}`,{method:'DELETE',headers:{'X-Clad-Operation-Id':operation,'X-Clad-Install-Id':'verification-only','X-Clad-Delete-Intent':'synthetic_check'}});
   assert.equal(response.status,200);const requestId=response.headers.get('x-request-id');
   const events=await prisma.$queryRaw<Array<{phase:string,details:any}>>`SELECT phase,details FROM clad_private.deletion_events WHERE request_id=${requestId} AND entity=${entity} AND entity_id=${id} ORDER BY id`;
   assert.deepEqual(events.map(e=>e.phase),['api_requested','before','after','api_committed']);
   assert.equal(events[0].details.clientOperationId,operation);assert.equal(events[3].details.deletedCount,1);assert.equal(events[3].details.targetRemaining,0);
  }
  console.log(JSON.stringify({verification:'deletion_trace_complete',tripAndClothingRoutes:true,stages:['api_requested','before','after','api_committed'],onlySyntheticAccountChanged:true}));
 }finally{
  if(server){server.closeAllConnections();await new Promise<void>(resolve=>server!.close(()=>resolve()));}
  if(!uid.startsWith('deletion-trace-check-'))throw Error('Unsafe cleanup scope');
  await prisma.user.deleteMany({where:{id:uid}});await prisma.$disconnect();
 }
}
main().catch(()=>{console.error('Deletion trace verification failed; inspect synthetic-check audit records.');process.exitCode=1;});
