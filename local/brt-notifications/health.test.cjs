'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {generateKeyPairSync,sign}=require('node:crypto');
const {collectHealth}=require('./health-collector.cjs');
const p=require('./health-protocol.cjs');
const now=Date.now(),iso=new Date(now).toISOString();
const healthy=()=>({monitor:{issuedAt:iso,browser:'ready',printers:[{id:'labels',state:'ready',observedAt:iso}]},cycle:{state:'completed'},reconciliation:{observedAt:iso,blocked:0},schedule:{enabled:true}});
test('today blocked order, failed cycle, login and printer failures are detected without customer data',()=>{
 const input=healthy();input.reconciliation={observedAt:iso,blocked:1,groups:[{orders:['52747'],issues:['BRT_ADDRESS_MISMATCH']}]};
 assert.deepEqual(collectHealth(input,now).problems.map(v=>({code:v.code,orders:v.orders})),[{code:'BRT_ADDRESS_MISMATCH',orders:['52747']}]);
 input.cycle={state:'failed',error:'BRT_LOGIN_REQUIRED'};input.monitor.browser='auth_required';
 assert.deepEqual(collectHealth(input,now).problems.map(v=>v.code),['BRT_LOGIN_REQUIRED']);
 input.cycle={state:'completed'};input.reconciliation.blocked=0;
 assert.equal(collectHealth(input,now).problems[0].code,'BRT_LOGIN_REQUIRED');
 input.monitor.browser='ready';input.monitor.printers[0].state='paper_out';
 assert.equal(collectHealth(input,now).problems[0].code,'BRT_PRINTER_PAPER_OUT');
 assert.equal(collectHealth(healthy(),now).problems.length,0);
});
test('unknown hardware state and legitimate printing never create a printer alarm',()=>{
 for(const state of ['unknown','ready','printing','paper_low']){
  const input=healthy();input.monitor.printers[0].state=state;
  assert.equal(collectHealth(input,now).problems.length,0);
 }
});
test('stale monitor, disabled scheduler, stalled cycle are explicit and deterministic',()=>{
 const input=healthy();input.monitor.issuedAt=new Date(now-p.STALE-1).toISOString();
 assert.equal(collectHealth(input,now).problems[0].code,'BRT_MONITOR_STALE');
 input.monitor.issuedAt=iso;input.schedule.enabled=false;
 assert.equal(collectHealth(input,now).problems[0].code,'BRT_SCHEDULE_DISABLED');
 input.schedule.enabled=true;input.cycle={state:'running',updatedAt:new Date(now-600001).toISOString()};
 assert.equal(collectHealth(input,now).problems[0].code,'BRT_CYCLE_STALLED');
});
test('health uses an authenticated separate purpose and rejects stale/tampered/extra data',()=>{
 const e=collectHealth(healthy(),now),pair=generateKeyPairSync('ed25519');
 const signIt=x=>{const raw=Buffer.from(JSON.stringify(x));return {raw,sig:sign(null,Buffer.concat([Buffer.from('LGControlCenter/BrtMonitor/v1\n'),raw]),pair.privateKey).toString('base64')};};
 const signed=signIt(e);assert.deepEqual(p.authorized(signed.raw,signed.sig,now,pair.publicKey),e);
 assert.equal(p.authorized(signed.raw,signed.sig,now),null);
 for(const patch of [{purpose:'picking-whatsapp-brt-labels'},{issuedAt:now-60001},{observedAt:now-60001},{recipient:'other'}]){
  const x=signIt({...e,...patch});assert.equal(p.authorized(x.raw,x.sig,now,pair.publicKey),null);
 }
 const input=healthy();input.reconciliation={observedAt:iso,blocked:1,groups:[{orders:['52747'],issues:['BRT_ADDRESS_MISMATCH']}]};
 const bad=collectHealth(input,now);bad.problems[0].orders=['52748'];assert.equal(p.validEvent(bad,now),false);
});
test('only telemetry files are read; protocol copies preserve the same validated format',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const source=fs.readFileSync(path.join(__dirname,'health-protocol.cjs'),'utf8').replace("require('./protocol.cjs')","require('./brt-protocol.cjs')");
 assert.equal(source,fs.readFileSync(path.join(__dirname,'../../functions/picking-whatsapp/vendor/brt-health-protocol.cjs'),'utf8'));
});
