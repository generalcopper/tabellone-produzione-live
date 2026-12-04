'use strict';
const {test,beforeEach,after}=require('node:test');
const assert=require('node:assert/strict');
const {initializeApp,deleteApp}=require('firebase-admin/app');
const {getFirestore,Timestamp:T}=require('firebase-admin/firestore');
const {createService}=require('./service');
const {createBrtErrorsService,CONFIG,HEALTH,STATE}=require('./brt-errors');
const protocol=require('./vendor/brt-health-protocol.cjs');
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8794')throw Error('Isolated emulator required');
const projectId='demo-picking-brt-errors-tests',app=initializeApp({projectId},'brt-errors-tests'),db=getFirestore(app);
const base='http://127.0.0.1:8794/emulator/v1/projects/'+projectId+'/databases/(default)/documents';
let now=Date.now();
const users=new Map();
const auth={getUser:async uid=>users.get(uid)};
const account=async uid=>({user:users.get(uid),directory:[{id:uid,data:{enabled:true,isAdmin:uid==='owner'}}]});
const service=createService({db,auth,clock:()=>now});
const errors=createBrtErrorsService({db,account,clock:()=>now});
const problem=(code='BRT_ADDRESS_MISMATCH',orders=['52747'])=>{const p={code,orders,scope:'orders'};return {...p,key:protocol.keyFor(p)};};
const publish=async problems=>errors.ingest({version:1,purpose:protocol.PURPOSE,issuedAt:now,observedAt:now,problems});
const poll=()=>service.worker({action:'poll',state:'READY'});
beforeEach(async()=>{
 await fetch(base,{method:'DELETE'});now=Date.now();users.clear();
 await db.doc('pickingWhatsAppConfig/system').set({enabled:true,state:'READY',activatedAt:T.fromMillis(now-60000),heartbeatAt:T.fromMillis(now)});
 await db.doc(CONFIG).set({enabled:true,ownerUid:'owner',activatedAt:T.fromMillis(now-30000)});
 for(const [uid,phone] of [['owner','+393331234567'],['other','+393331234568']]){
  users.set(uid,{uid,email:uid+'@example.com',emailVerified:true,metadata:{lastSignInTime:new Date(now-60000).toISOString()}});
  await db.doc('powderUsers/'+uid).set({enabled:true,isAdmin:uid==='owner'});
  await db.doc('pickingEmailRecipients/'+uid).set({enabled:true,email:uid+'@example.com',enabledAt:T.fromMillis(now-60000)});
  await db.doc('pickingWhatsAppRecipients/'+uid).set({enabled:true,phone,revision:1,enabledAt:T.fromMillis(now-60000),accountEmail:uid+'@example.com'});
 }
});
after(async()=>{await db.terminate();await deleteApp(app);});
async function mature(){
 await publish([problem()]);await errors.enqueue();now+=protocol.DEBOUNCE;
 return poll();
}
test('errors go only to configured owner and preserve all current recipient and email settings',async()=>{
 const before=await db.collection('pickingWhatsAppRecipients').get();
 const result=await mature();assert.equal(result.jobs.length,1);assert.equal(result.jobs[0].phone,'+393331234567');
 const d=(await db.doc('pickingWhatsAppDeliveries/'+result.jobs[0].id).get()).data();assert.equal(d.uid,'owner');
 const begun=await service.worker({action:'begin',...result.jobs[0]});
 assert.match(begun.text,/52747/);assert.match(begun.text,/indirizzo/);assert.equal(begun.conversation,undefined);
 assert.equal((await db.collection('email').get()).size,0);
 const after=await db.collection('pickingWhatsAppRecipients').get();assert.deepEqual(after.docs.map(d=>d.data()),before.docs.map(d=>d.data()));
});
test('repeated health updates and concurrent polls create one delivery per incident',async()=>{
 await publish([problem()]);await errors.enqueue();now+=protocol.DEBOUNCE;
 await publish([problem()]);
 const results=await Promise.all([poll(),poll()]);assert.equal(results.flatMap(r=>r.jobs).length,1);
 now+=60000;await publish([problem()]);await errors.enqueue();
 assert.equal((await db.collection('pickingWhatsAppDeliveries').get()).size,1);
});
test('transient errors disappear without a message and stale errors are cancelled at dispatch',async()=>{
 await publish([problem()]);await errors.enqueue();now+=60000;await publish([]);
 now+=60000;assert.equal((await poll()).jobs.length,0);
 now+=1;const jobs=(await mature()).jobs;assert.equal(jobs.length,1);
 now+=1;await publish([]);assert.equal((await service.worker({action:'begin',...jobs[0]})).cancelled,true);
});
test('owner opt-out, account disable, phone revision and changed owner all cancel pending alerts',async()=>{
 for(const mode of ['optout','account','phone','owner','config']){
  const deliveries=await db.collection('pickingWhatsAppDeliveries').get();
  for(const d of deliveries.docs)await d.ref.delete();
  await db.doc(STATE).delete();await db.doc(HEALTH).delete();now+=1;
  await db.doc(CONFIG).set({enabled:true,ownerUid:'owner',activatedAt:T.fromMillis(now-1)});
  await db.doc('powderUsers/owner').set({enabled:true,isAdmin:true});
  await db.doc('pickingWhatsAppRecipients/owner').update({enabled:true,revision:1});
  const jobs=(await mature()).jobs;assert.ok(jobs.length);
  if(mode==='optout')await db.doc('pickingWhatsAppRecipients/owner').update({enabled:false});
  if(mode==='phone')await db.doc('pickingWhatsAppRecipients/owner').update({revision:2});
  if(mode==='account')await db.doc('powderUsers/owner').update({enabled:false});
  if(mode==='owner')await db.doc(CONFIG).update({ownerUid:'other'});
  if(mode==='config')await db.doc(CONFIG).update({enabled:false});
  assert.equal((await service.worker({action:'begin',...jobs[0]})).cancelled,true,mode);
 }
});
test('resolved incident can notify again if it returns, including between polls',async()=>{
 const first=(await mature()).jobs[0];await service.worker({action:'begin',...first});
 await service.worker({action:'complete',...first,outcome:'SENT',messageId:'test-only'});
 now+=1;await publish([]);now+=1;await publish([problem()]);
 assert.equal((await poll()).jobs.length,0);now+=protocol.DEBOUNCE;
 const second=(await poll()).jobs[0];assert.ok(second);assert.notEqual(first.id,second.id);
});
test('offline PC is detected from missing heartbeat and cancelled when it reconnects',async()=>{
 await publish([]);now+=protocol.STALE+1;assert.equal((await poll()).jobs.length,0);
 now+=protocol.DEBOUNCE;const job=(await poll()).jobs[0];assert.ok(job);
 const d=(await db.doc('pickingWhatsAppDeliveries/'+job.id).get()).data();assert.equal(d.code,'BRT_RELAY_STALE');
 now+=1;await publish([]);assert.equal((await service.worker({action:'begin',...job})).cancelled,true);
});
test('disabled error feature queues nothing and does not change standard notifications',async()=>{
 await db.doc(CONFIG).update({enabled:false});await publish([problem()]);now+=protocol.DEBOUNCE;
 assert.equal((await poll()).jobs.length,0);assert.equal((await db.collection('pickingWhatsAppDeliveries').get()).size,0);
});
test('older signed snapshots cannot restore a resolved problem',async()=>{
 await publish([problem()]);const old={version:1,purpose:protocol.PURPOSE,issuedAt:now,observedAt:now,problems:[problem()]};
 now+=1000;await publish([]);assert.equal((await errors.ingest(old)).duplicate,true);
 assert.deepEqual((await db.doc(HEALTH).get()).data().snapshot.problems,[]);
});
