import {test} from 'node:test';import assert from 'node:assert/strict';import express from 'express';
import {createOutfitsRouter} from '../src/routes/outfits';
test('shadow capture is opt-in and never changes or fails the original outfit response',async t=>{
 const output=[{name:'A look',itemIds:['a','b'],rationale:'Fixture'}];let creates=0,fail=false,modelCalls=0;
 const outfitsRouter=createOutfitsRouter({
 loadWardrobe:async()=>['a','b'].map(id=>({id,name:id,category:'top',colors:'[]',style:'casual',occasions:'[]',seasons:'[]',tags:'[]',lastWornAt:null,wearCount:0})) as any,
 suggest:async()=>{modelCalls++;return output;},account:async(_uid:string,_feature:any,work:any)=>work(),
 observe:async(_uid:any,_input:any,_ids:any,_output:any)=>{creates++;if(fail)throw Error('DB unavailable');return 'observation-id';}
 });
 const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={uid:'fixture-owner',email:null};next();});app.use('/api/outfits',outfitsRouter);
 const server=app.listen(0);await new Promise<void>(r=>server.once('listening',r));const port=(server.address() as any).port;
 try{for(const optedIn of [false,true,true]){fail=optedIn&&creates===1;const r=await fetch(`http://127.0.0.1:${port}/api/outfits/suggest`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({occasion:'casual',weather:{temp:20,condition:'Clear'},styleProfile:{heightCm:'private-height'},...(optedIn?{shadowPilot:true}:{})})});assert.equal(r.status,200);assert.deepEqual(await r.json(),output);assert.equal(Boolean(r.headers.get('X-Aria-Shadow-Id')),optedIn&&!fail);}assert.equal(creates,2);assert.equal(modelCalls,3);}finally{server.close();}
});
