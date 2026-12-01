'use strict';
const {test,beforeEach,after}=require('node:test'),assert=require('node:assert/strict');
const {createHmac}=require('node:crypto'),p=require('./call-policy');
test('Rome minute only, including summer time; missing opt-in is false',()=>{
 assert.equal(p.rome(Date.parse('2026-12-01T13:00:00Z')).window,true);
 assert.equal(p.rome(Date.parse('2026-12-01T13:00:59Z')).window,true);
 for(const iso of ['2026-12-01T12:59:59Z','2026-12-01T13:01:00Z','2026-12-01T14:00:00Z'])assert.equal(p.rome(Date.parse(iso)).window,false);
 assert.equal(p.rome(Date.parse('2026-06-01T12:00:00Z')).window,true);
 assert.deepEqual(p.view(),{enabled:false,revision:0,lastCall:null});
 assert.equal(p.view({enabled:'true'}).enabled,false);
});
test('call HMAC binds body and time; message-worker key cannot sign call requests',()=>{
 const root='a'.repeat(64),key=createHmac('sha256',root).update('lg-picking-whatsapp-calls-v1').digest('hex');
 const raw=Buffer.from('{"action":"poll"}'),stamp='1796129999000';
 const sig=createHmac('sha256',key).update(stamp+'\n').update(raw).digest('hex');
 assert.equal(p.authorized(key,stamp,sig,raw,Number(stamp)),true);
 assert.equal(p.authorized(root,stamp,sig,raw,Number(stamp)),false);
 assert.equal(p.authorized(key,stamp,sig,Buffer.from('{}'),Number(stamp)),false);
 assert.equal(p.authorized(key,stamp,sig,raw,Number(stamp)+31000),false);
});
test('actual answer cannot turn into missed; late callbacks cannot rewrite final outcome',()=>{
 const start={id:'call',kind:'FBA',status:'DIALING',startedAt:1000,answeredAt:0,endedAt:0,sequence:0};
 assert.equal(p.receipt(start,{status:'ANSWERED',sequence:1},2000).answeredAt,2000);
 const answer=p.receipt(start,{status:'ANSWERED',sequence:1},2000);
 assert.equal(p.receipt(answer,{status:'NO_ANSWER',sequence:2},3000),null);
 const final=p.receipt(answer,{status:'ANSWERED',ended:true,playback:'COMPLETE',sequence:2},10000);
 assert.equal(final.durationSeconds,8);assert.equal(final.playback,'COMPLETE');
 assert.equal(p.receipt(final,{status:'FAILED',sequence:3},11000),null);
 const failed=p.receipt(answer,{status:'ANSWERED',ended:true,playback:'FAILED',sequence:2},4000);
 assert.equal(failed.playback,'FAILED');assert.equal(p.view({lastCall:failed}).lastCall.playback,'FAILED');
 assert.equal(p.receipt(start,{status:'FAILED',ended:true,playback:'FAILED',sequence:1},4000).playback,'FAILED');
 assert.equal(p.receipt(start,{status:'NO_ANSWER',playback:'COMPLETE',sequence:1},40000),null);
});
if(process.env.FIRESTORE_EMULATOR_HOST==='127.0.0.1:8791'){
 const {initializeApp,deleteApp}=require('firebase-admin/app'),{getFirestore,Timestamp:T}=require('firebase-admin/firestore');
 const {createCallService}=require('./call-service'),{createService}=require('./service');
 const projectId='demo-picking-call-tests',app=initializeApp({projectId},'picking-call-tests'),db=getFirestore(app);
 const base='http://127.0.0.1:8791/emulator/v1/projects/'+projectId+'/databases/(default)/documents';
 const users=new Map();let now,svc,mail;
 beforeEach(async()=>{
  await fetch(base,{method:'DELETE'});users.clear();now=Date.parse('2026-12-01T13:00:05Z');
  for(const uid of ['worker',p.OWNER_UID]){users.set(uid,{uid,email:uid.toLowerCase()+'@example.com',emailVerified:true,metadata:{lastSignInTime:new Date(now).toISOString()}});
   await db.doc('powderUsers/'+uid).set({enabled:true,isAdmin:uid===p.OWNER_UID});
   await db.doc('pickingWhatsAppRecipients/'+uid).set({enabled:true,revision:1,phone:uid==='worker'?'+393331234567':'+393339876543',accountEmail:users.get(uid).email});}
  const auth={getUser:async uid=>users.get(uid),getUsers:async()=>({users:[...users.values()]}),
   verifyIdToken:async()=>({uid:p.OWNER_UID,email:users.get(p.OWNER_UID).email,email_verified:true})};
  svc=createCallService({db,auth,clock:()=>now});mail=createService({db,auth,clock:()=>now});
  await db.doc(p.CONFIG).set({enabled:true,state:'READY',heartbeatAt:T.fromMillis(now)});
  await db.doc('pickingEmailConfig/system').set({activatedAt:T.fromMillis(now-100000)});
  await db.doc('amzInventory/concamarise/logs/fba').set({kind:'scarica',status:'RESERVED',fileName:'FBA123456',picking:{managedByPicking:true},lines:[{sku:'ABC',qty:5}]});
 });
 after(async()=>{await db.terminate();await deleteApp(app);});
 async function opt(uid='worker'){await db.doc(p.RECIPIENTS+'/'+uid).set({enabled:true,revision:1,accountEmail:users.get(uid).email});}
 const input=(extra={})=>({action:'begin',kind:'FBA',uid:'worker',revision:1,contactRevision:1,audioHash:'a'.repeat(64),...extra});
 test('existing WhatsApp recipients default off; explicit call flag saves without changing message opt-ins',async()=>{
  let result=await mail.api('Bearer token',{action:'list'});assert.ok(result.users.every(x=>x.calls.enabled===false));
  let row=result.users.find(x=>x.uid==='worker');
  result=await mail.api('Bearer token',{action:'saveRecipient',uid:'worker',email:row.email,phone:row.whatsapp.phone,
   enabled:false,whatsappEnabled:true,revision:0,whatsappRevision:1,callEnabled:true,callRevision:0});
  row=result.users.find(x=>x.uid==='worker');assert.equal(row.calls.enabled,true);assert.equal(row.whatsapp.enabled,true);assert.equal(row.enabled,false);
  await assert.rejects(mail.api('Bearer token',{action:'saveRecipient',uid:'worker',email:row.email,phone:row.whatsapp.phone,
   enabled:true,whatsappEnabled:false,revision:row.revision,whatsappRevision:row.whatsapp.revision,callEnabled:false,callRevision:0}),e=>e.status===409);
  assert.equal((await db.doc('pickingWhatsAppRecipients/worker').get()).data().enabled,true);
  await mail.api('Bearer token',{action:'saveRecipient',uid:'worker',email:row.email,phone:row.whatsapp.phone,
   enabled:true,whatsappEnabled:true,revision:row.revision,whatsappRevision:row.whatsapp.revision});
  assert.equal((await db.doc(p.RECIPIENTS+'/worker').get()).data().enabled,true);
 });
 test('no call without separate consent; completed and non-FBA work never triggers',async()=>{
  assert.equal((await svc.worker(input())).allowed,false);
  await opt();await db.doc('amzInventory/concamarise/logs/fba').update({status:'COMPLETED'});
  assert.equal((await svc.worker(input())).allowed,false);
  for(const filename of ['shopify-fbm','generic.pdf']){
   await db.doc('amzInventory/concamarise/logs/fba').update({status:'RESERVED',fileName:filename});
   assert.equal((await svc.worker(input())).allowed,false);
  }
  assert.equal((await db.collection(p.DELIVERIES).get()).size,0);
 });
 test('late starts and revoked or changed contact are rejected at the final gate',async()=>{
  await opt();now=Date.parse('2026-12-01T13:01:00Z');assert.equal((await svc.worker(input())).allowed,false);
  now=Date.parse('2026-12-01T13:00:10Z');
  await db.doc('pickingWhatsAppRecipients/worker').update({revision:2,phone:'+393331111111'});
  assert.equal((await svc.worker(input())).allowed,false);
  await db.doc(p.RECIPIENTS+'/worker').update({enabled:false});
  assert.equal((await svc.worker(input({contactRevision:2}))).allowed,false);
 });
 test('concurrent starts produce one attempt, no retries after unknown outcome',async()=>{
  await opt();const results=await Promise.all([svc.worker(input()),svc.worker(input())]);
  assert.equal(results.filter(x=>x.allowed).length,1);const grant=results.find(x=>x.allowed);
  assert.equal((await db.collection(p.DELIVERIES).get()).size,1);
  await svc.worker({action:'result',...grant,status:'UNKNOWN',ended:true,sequence:1});
  assert.equal((await svc.worker(input())).allowed,false);
 });
 test('one phone cannot receive two FBA calls on the same day',async()=>{
  await opt();await opt(p.OWNER_UID);
  await db.doc('pickingWhatsAppRecipients/'+p.OWNER_UID).update({phone:'+393331234567'});
  assert.equal((await svc.worker(input())).allowed,true);
  assert.equal((await svc.worker(input({uid:p.OWNER_UID}))).allowed,false);
 });
 test('owner test bypasses recurring consent and hour only with its unconsumed short-lived authorization',async()=>{
  now=Date.parse('2026-12-01T15:00:00Z');
  await db.doc(p.CONFIG).update({enabled:false,heartbeatAt:T.fromMillis(now)});
  await db.doc(p.TESTS+'/owner_test_1234').set({uid:p.OWNER_UID,consumed:false,notBefore:T.fromMillis(now-1000),expiresAt:T.fromMillis(now+60000)});
  await assert.rejects(svc.worker(input({kind:'TEST',requestId:'owner_test_1234'})),e=>e.status===403);
  const grant=await svc.worker(input({kind:'TEST',uid:p.OWNER_UID,revision:0,requestId:'owner_test_1234'}));
  assert.equal(grant.allowed,true);
  assert.equal((await db.doc(p.RECIPIENTS+'/'+p.OWNER_UID).get()).data().enabled,undefined);
  assert.equal((await svc.worker(input({kind:'TEST',uid:p.OWNER_UID,revision:0,requestId:'owner_test_1234'}))).allowed,false);
 });
 test('outcomes appear on the correct last call and stale callbacks stay ignored',async()=>{
  await opt();const grant=await svc.worker(input());
  now+=1000;await svc.worker({action:'result',...grant,status:'ANSWERED',sequence:1});
  now+=8000;await svc.worker({action:'result',...grant,status:'ANSWERED',ended:true,playback:'COMPLETE',sequence:2});
  const result=await mail.api('Bearer token',{action:'status'}),row=result.users.find(x=>x.uid==='worker');
  assert.equal(row.calls.lastCall.status,'ANSWERED');assert.equal(row.calls.lastCall.playback,'COMPLETE');
  assert.equal(row.calls.lastCall.durationSeconds,8);
  assert.equal((await svc.worker({action:'result',...grant,status:'NO_ANSWER',sequence:3})).accepted,false);
  assert.equal((await db.doc(p.RECIPIENTS+'/worker').get()).data().lastCall.status,'ANSWERED');
 });
 test('uncertain attempts expire to unknown and are never redialed on restart',async()=>{
  await opt();await svc.worker(input());now+=190000;
  await svc.worker({action:'poll',ready:true});
  assert.equal((await db.doc(p.RECIPIENTS+'/worker').get()).data().lastCall.status,'UNKNOWN');
 });
}
