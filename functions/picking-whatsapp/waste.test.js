'use strict';
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore, Timestamp:T } = require('firebase-admin/firestore');
const { createService, CONFIG, RECIPIENTS, DELIVERIES } = require('./service');
const { calendarTypes, dayPlan, wasteTypes } = require('./vendor/waste-calendar.cjs');
const { calendarPath, eventId, deliveryId } = require('./waste');
if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8794') throw Error('Waste tests require isolated emulator');
const projectId='demo-picking-waste-tests', app=initializeApp({projectId},'waste-tests'), db=getFirestore(app);
const erase='http://127.0.0.1:8794/emulator/v1/projects/'+projectId+'/databases/(default)/documents';
let now;const users=new Map(), auth={async getUser(uid){if(!users.has(uid))throw Object.assign(Error('Missing'),{code:'auth/user-not-found'});return users.get(uid);}};
const service=createService({db,auth,clock:()=>now});
const poll=(capabilities=['waste-v1'])=>service.worker({action:'poll',state:'READY',capabilities});
const setCalendar=(types,extra={})=>db.doc(calendarPath(dayPlan(now).collectionDate)).set({kind:'wasteCalendar',date:dayPlan(now).collectionDate,active:true,types,...extra});
const rows=async()=> (await db.collection(DELIVERIES).get()).docs.map(d=>({id:d.id,...d.data()}));
beforeEach(async()=>{
 await fetch(erase,{method:'DELETE'});users.clear();now=Date.parse('2026-12-01T16:30:05+01:00');
 for(const [i,uid] of ['worker','other','off'].entries()){
  users.set(uid,{uid,displayName:uid==='worker'?'Marco Rossi':'Anna Rossi',email:uid+'@example.com',emailVerified:true,metadata:{lastSignInTime:new Date(now-86400000).toISOString()}});
  await db.doc('powderUsers/'+uid).set({enabled:true});
  await db.doc('pickingEmailRecipients/'+uid).set({enabled:false,email:uid+'@example.com'});
  await db.doc(RECIPIENTS+'/'+uid).set({enabled:uid!=='off',accountEmail:uid+'@example.com',phone:'+39333123456'+i,revision:1,enabledAt:T.fromMillis(now-86400000)});
 }
 await db.doc(CONFIG).set({enabled:true,wasteRemindersEnabled:true,activatedAt:T.fromMillis(now-86400000),wasteActivatedAt:T.fromMillis(now-86400000),state:'READY',heartbeatAt:T.fromMillis(now)});
});
after(async()=>{await db.terminate();await deleteApp(app);});
test('Rome clock, summer time, DST dates, year rollover and exact minute',()=>{
 for(const instant of ['2026-12-01T15:30:00Z','2026-07-01T14:30:59.999Z','2026-03-29T14:30:00Z','2026-10-25T15:30:00Z']){
  const p=dayPlan(Date.parse(instant));assert.equal(p.enqueueWindow,true);assert.equal(p.scheduledAt%60000,0);
 }
 assert.equal(dayPlan(Date.parse('2026-12-01T15:29:59.999Z')).enqueueWindow,false);
 assert.equal(dayPlan(Date.parse('2026-12-01T15:31:00Z')).enqueueWindow,false);
 assert.equal(dayPlan(Date.parse('2026-12-31T15:30:00Z')).collectionDate,'2027-01-01');
 assert.equal(dayPlan(Date.parse('2026-03-28T15:30:00Z')).collectionDate,'2026-03-29');
});
test('strict category allowlist never interprets PAP as paper and rejects mismatched dates',()=>{
 assert.deepEqual(wasteTypes(['CARTA','VETRO','SECCO','PAP','UMIDO','VERDE','PLA - LAT','CARTONE']),['CARTA','PLASTICA','SECCO']);
 assert.deepEqual(wasteTypes(['PAP','paper','CARTA; UMIDO','UMIDO','VETRO','VERDE']),[]);
 const doc={date:'2026-12-02',types:['CARTA','VETRO']};
 assert.deepEqual(calendarTypes(doc,'2026-12-02'),['CARTA']);
 for(const patch of [{dateKey:'2026-12-03'},{active:false},{enabled:false},{kind:'product'}])assert.deepEqual(calendarTypes({...doc,...patch},'2026-12-02'),[]);
});
test('concurrent polls create one daily notice per WhatsApp recipient, with email off and no source changes',async()=>{
 await setCalendar(['CARTA','VETRO']);const ref=db.doc(calendarPath(dayPlan(now).collectionDate)),before=(await ref.get()).data();
 await Promise.all([poll(),poll(),poll()]);const all=await rows(),deliveries=all.filter(x=>x.kind==='notice');
 assert.equal(deliveries.length,2);assert.deepEqual(deliveries.map(d=>d.uid).sort(),['other','worker']);
 for(const d of deliveries){assert.equal(d.id,deliveryId('2026-12-01',d.uid));assert.deepEqual(d.wasteTypes,['CARTA']);assert.equal(d.channel,'RIFIUTI');}
 assert.equal(all.filter(x=>x.kind==='waste-source').length,1);assert.deepEqual((await ref.get()).data(),before);
 assert.equal((await db.collection('email').get()).size,0);assert.equal((await db.doc(RECIPIENTS+'/off').get()).data().enabled,false);
});
test('begin personalizes from the current name and records normal delivery receipts',async()=>{
 await setCalendar(['CARTA','UMIDO']);const first=(await poll()).jobs[0];
 const payload=await service.worker({action:'begin',...first});
 assert.equal(payload.conversation.channel,'RIFIUTI');assert.deepEqual(payload.conversation.wasteTypes,['CARTA']);
 assert.match(payload.text,/^Ciao (Marco|Anna),/);assert.match(payload.text,/carta e il cartone/);assert.doesNotMatch(payload.text,/umido|ordini|FBA|FBM|BRT/);
 await service.worker({action:'complete',...first,outcome:'SENT',messageId:'test-message'});
 const d=(await db.doc(DELIVERIES+'/'+first.id).get()).data(),r=(await db.doc(RECIPIENTS+'/'+d.uid).get()).data();
 assert.equal(d.status,'SENT');assert.equal(r.lastChannel,'RIFIUTI');
});
test('disabled automation, new activation after due time and old worker cannot enqueue',async()=>{
 await setCalendar(['CARTA']);await poll([]);assert.equal((await rows()).length,0);
 await db.doc(CONFIG).update({wasteRemindersEnabled:false});await poll();assert.equal((await rows()).length,0);
 await db.doc(CONFIG).update({wasteRemindersEnabled:true,wasteActivatedAt:T.fromMillis(now)});await poll();assert.equal((await rows()).length,0);
});
test('no early enqueue, no late catch-up and no invented dates without a cloud calendar',async()=>{
 await setCalendar(['CARTA']);now-=60000;await poll();assert.equal((await rows()).length,0);
 now+=120000;await poll();assert.equal((await rows()).length,0);
 now=Date.parse('2026-12-31T16:30:00+01:00');const result=await poll();assert.deepEqual(result.jobs,[]);
 const all=await rows();assert.equal(all.length,1);assert.equal(all[0].state,'NO_CALENDAR');
});
test('umido, glass, green waste and PAP alone produce no messages',async()=>{
 await setCalendar(['UMIDO','PAP','VERDE','VETRO']);assert.deepEqual((await poll()).jobs,[]);
 assert.equal((await rows())[0].state,'NO_SELECTED_TYPES');
});
test('dispatch is cancelled if categories change or the calendar is disabled',async()=>{
 await setCalendar(['CARTA']);const first=(await poll()).jobs[0];
 await setCalendar(['SECCO']);
 assert.equal((await service.worker({action:'begin',...first})).cancelled,true);
 const next=(await poll()).jobs[0];await setCalendar(['CARTA'],{active:false});
 assert.equal((await service.worker({action:'begin',...next})).cancelled,true);
});
test('dispatch rechecks both global waste switch and individual WhatsApp consent',async()=>{
 await setCalendar(['SECCO','PAP']);const first=(await poll()).jobs[0];
 const uid=(await db.doc(DELIVERIES+'/'+first.id).get()).data().uid;
 await db.doc(RECIPIENTS+'/'+uid).update({enabled:false});
 assert.equal((await service.worker({action:'begin',...first})).cancelled,true);
 const next=(await poll()).jobs[0];await db.doc(CONFIG).update({wasteRemindersEnabled:false});
 assert.equal((await service.worker({action:'begin',...next})).cancelled,true);
});
test('invalid path, day or duplicated categories cannot be dispatched',async()=>{
 await setCalendar(['CARTA']);const first=(await poll()).jobs[0];
 await db.doc(DELIVERIES+'/'+first.id).update({wasteTypes:['CARTA','CARTA']});
 assert.equal((await service.worker({action:'begin',...first})).cancelled,true);
 const next=(await poll()).jobs[0];await db.doc(DELIVERIES+'/'+next.id).update({sourcePath:'amzInventoryProducts/not-the-calendar'});
 assert.equal((await service.worker({action:'begin',...next})).cancelled,true);
});
