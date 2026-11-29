import {test} from 'node:test';
import assert from 'node:assert/strict';
import {databaseUrl,databasePoolMode} from '../src/lib/database_connection';
test('pool switch preserves credentials/database and existing stronger TLS/pool limits',()=>{
 const original='postgresql://example:encoded%40password@aws-0-us-west-1.pooler.supabase.com:6543/postgres?pgbouncer=true&sslmode=verify-full&connection_limit=2';
 assert.equal(databaseUrl(original,undefined),original);
 const changed=new URL(databaseUrl(original,'session')!);
 assert.equal(changed.port,'5432');assert.equal(changed.password,new URL(original).password);
 assert.equal(changed.pathname,'/postgres');assert.equal(changed.searchParams.get('sslmode'),'verify-full');
 assert.equal(changed.searchParams.get('connection_limit'),'2');assert.equal(changed.searchParams.has('pgbouncer'),false);
});
test('session defaults limit connections and require encryption; unrelated hosts are rejected',()=>{
 const changed=new URL(databaseUrl('postgresql://example:fixture@aws-0-us-west-1.pooler.supabase.com:6543/postgres','session')!);
 assert.equal(changed.searchParams.get('connection_limit'),'3');assert.equal(changed.searchParams.get('sslmode'),'require');
 assert.throws(()=>databaseUrl('postgresql://example:fixture@localhost:5432/postgres','session'));
});

test('Render uses the verified persistent pool default with an explicit override',()=>{
 assert.equal(databasePoolMode({RENDER:'true'}),'session');
 assert.equal(databasePoolMode({RENDER:'false'}),undefined);
 assert.equal(databasePoolMode({RENDER:'true',DATABASE_POOL_MODE:'transaction'}),'transaction');
});
