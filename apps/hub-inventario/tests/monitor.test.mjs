import test from 'node:test';
import assert from 'node:assert/strict';
import {authorizeMonitor,collectMonitor,installMonitor} from '../services/ddt/monitor.mjs';
const caller='crm-api@cedoly-crm-prod.iam.gserviceaccount.com',audience='https://hub-ddt-automation-537555699968.europe-west8.run.app';
const req=token=>({get:()=>token});
test('monitor accepts only a verified Google identity for the exact Control Center caller and audience',async()=>{
 const oauth={verifyIdToken:async args=>{assert.equal(args.audience,audience);return {getPayload:()=>({email:caller,email_verified:true})};}};
 assert.equal(await authorizeMonitor(req('Bearer opaque'),oauth,audience),true);
 for(const p of [{email:'other@example.test',email_verified:true},{email:caller,email_verified:false},{email:caller}])assert.equal(await authorizeMonitor(req('Bearer opaque'),{verifyIdToken:async()=>({getPayload:()=>p})},audience),false);
 assert.equal(await authorizeMonitor(req(''),oauth,audience),false);
 assert.equal(await authorizeMonitor(req('Bearer opaque'),{verifyIdToken:async()=>{throw Error('wrong audience');}},audience),false);
});
function fixture(){
 const reads=[],now=Date.parse('2026-12-06T09:00:00Z'),time={toDate:()=>new Date(now)};
 const controls={importEnabled:true,autoEnabled:true,workerOwnsDdt:true,stockSafetyValidated:true,lastCheckedAt:time,lastError:null,backup:{private:'excluded'},source:{generation:'123',exportedAt:new Date(now).toISOString()}};
 const db={doc:path=>{reads.push(path);return {get:async()=>({data:()=>path.includes('Automation')?controls:{version:1,enabled:true,ready:true,workerOwnsDdt:true,revision:99}})};},collection:path=>{
  reads.push(path);const q={where:(field,op,values)=>{assert.equal(field,'status');assert.equal(op,'in');assert.deepEqual(values,['pending','blocked','review']);return q;},select:(...fields)=>{assert.ok(!fields.includes('qty'));return q;},limit:n=>{assert.equal(n,101);return q;},get:async()=>({docs:[{id:'one',data:()=>({status:'review',reason:'private business detail',xmlHash:'abc',updatedAt:time,qty:999,customer:'never exposed'})}]})};return q;
 }};
 const bucket={file:name=>{assert.equal(name,'state/latest.json.gz');return {getMetadata:async()=>[{name,bucket:'general-copper-danea-readonly-537555699968',generation:'123',updated:new Date(now).toISOString(),metadata:{sha256:'a'.repeat(64),company_vat:'04558040236',private:'excluded'}}]};}};
 return {db,bucket,reads,now};
}
test('monitor reads status only and emits a minimal projection without business data',async()=>{
 const f=fixture(),result=await collectMonitor(f.db,f.bucket,f.now),text=JSON.stringify(result);
 assert.equal(result.project,'tabellone-produzione-liv-e313e');assert.equal(result.control.autoEnabled,true);
 assert.equal(result.queue[0].fingerprint.length,64);assert.equal(result.queue[0].updatedAt,new Date(f.now).toISOString());
 assert.doesNotMatch(text,/private|customer|qty|backup|revision/);assert.equal(f.reads.length,3);assert.ok(f.reads.every(x=>!x.includes('inventoryMovements')));
});
test('unavailable reads remain null rather than stale data or empty healthy queues',async()=>{
 const f=fixture();f.bucket.file=()=>({getMetadata:async()=>{throw Error('offline');}});
 const old=f.db.collection;f.db.collection=path=>{const q=old(path);q.get=async()=>{throw Error('offline');};return q;};
 const result=await collectMonitor(f.db,f.bucket,f.now);assert.equal(result.source,null);assert.equal(result.queue,null);assert.equal(result.control.autoEnabled,true);
});
test('the only added route is authenticated GET and cannot call business commands',async()=>{
 let handler;const app={get:(path,fn)=>{assert.equal(path,'/internal/control-center');handler=fn;}};
 installMonitor(app,{...fixture(),audience,oauth:{verifyIdToken:async()=>{throw Error('no access');}}});
 let code;await handler(req('Bearer other'),{sendStatus:n=>code=n});assert.equal(code,403);
});
