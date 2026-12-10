import {test} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {once} from 'node:events';
import {prisma} from '../src/lib/prisma';
import {deletionConfirmationRouter,requireDeletionConfirmation} from '../src/services/deletion_confirmation';
test('server approval is required, owner/resource bound, expires, and is atomically consumed once',async t=>{
 const original=prisma.$executeRaw;
 const tickets:Array<{owner:string,path:string,hash:string,used:boolean,expired:boolean}>=[];
 prisma.$executeRaw=(async(sql:TemplateStringsArray,...v:any[])=>{
  const query=sql.join('?');
  if(query.includes('INSERT INTO')){tickets.push({owner:v[2],path:v[1],hash:JSON.parse(v[4]).tokenHash,used:false,expired:false});return 1;}
  assert.match(query,/phase='confirmation_issued'/);assert.match(query,/interval '2 minutes'/);
  const ticket=tickets.find(x=>!x.used&&!x.expired&&x.owner===v[0]&&x.path===v[1]&&x.hash===v[2]);
  if(!ticket)return 0;ticket.used=true;return 1;
 }) as any;
 t.after(()=>{prisma.$executeRaw=original;});
 const app=express();app.use(express.json());app.use((req,_res,next)=>{if(req.get('x-user'))req.user={uid:req.get('x-user')!,email:null};next();});
 app.use('/api/deletion-confirmations',deletionConfirmationRouter);
 let deleted=0;app.delete('/api/trips/:id',requireDeletionConfirmation,(_req,res)=>{deleted++;res.json({success:true});});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(async()=>{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));});
 const base=`http://127.0.0.1:${(server.address() as any).port}`;
 const issue=async()=>{const response=await fetch(base+'/api/deletion-confirmations',{method:'POST',headers:{'x-user':'one','content-type':'application/json','x-clad-delete-intent':'ui_confirmed'},body:JSON.stringify({path:'/api/trips/trip'})});assert.equal(response.status,200);return (await response.json()).confirmation as string;};
 const remove=(token?:string,user='one',id='trip')=>fetch(base+'/api/trips/'+id,{method:'DELETE',headers:{'x-user':user,...(token?{'x-clad-deletion-confirmation':token}:{})}});
 assert.equal((await remove()).status,428);
 const token=await issue();assert.equal((await remove(token,'other')).status,428);assert.equal((await remove(token,'one','other')).status,428);assert.equal(deleted,0);
 const results=await Promise.all([remove(token),remove(token)]);assert.deepEqual(results.map(x=>x.status).sort(),[200,428]);assert.equal(deleted,1);
 const expired=await issue();tickets.at(-1)!.expired=true;assert.equal((await remove(expired)).status,428);assert.equal(deleted,1);
});
