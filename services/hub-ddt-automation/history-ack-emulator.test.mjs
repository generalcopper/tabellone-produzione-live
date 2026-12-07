import test from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {HubStore} from './store.mjs';
import {buildBalances,PROTOCOL,BALANCES} from './stock-core.mjs';
import {acknowledgeHistory} from '../../scripts/acknowledge-ddt-history.mjs';
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8088')throw Error('Local emulator required; production tests forbidden');
const app=initializeApp({projectId:'demo-general-copper-ack'}),db=getFirestore(app),store=new HubStore(db);
const keys=['13__2026-01-02','519__2026-04-10','1454__2026-10-16','726__2026-05-12'];
const doc=(col,key)=>store.col(col).doc(encodeURIComponent(key));
const source=()=>({exportedAt:new Date().toISOString(),generation:'1'});
const document=key=>({key,number:key.split('__')[0],date:key.slice(-10),hash:'current-'+key,xmlHash:'current-'+key,rows:[]});
async function seed(){
 assert((await fetch('http://127.0.0.1:8088/emulator/v1/projects/demo-general-copper-ack/databases/(default)/documents',{method:'DELETE'})).ok);
 const movements=[{code:'BOX',qty:100,type:'IN',warehouse:'cerea',customer:'Owner',date:'2026-01-01'},...keys.map(key=>({code:'BOX',qty:1,type:'OUT',warehouse:'cerea',customer:'Owner',date:key.slice(-10),source:'DaneaXML',daneaDdtKey:key,uom:'pz'}))];
 const b=db.batch();b.set(db.doc(PROTOCOL),{version:1,enabled:true,ready:true,workerOwnsDdt:true,revision:0});
 b.set(store.control,{importEnabled:true,workerOwnsDdt:true,autoEnabled:true,stockSafetyValidated:true,baselineImported:true,cutoverDate:'2026-12-04',source:source()});
 movements.forEach((v,i)=>b.set(store.col('inventoryMovements').doc('move'+i),v));
 for(const [id,value]of buildBalances({inventoryMovements:movements,finishedInventoryMovements:[]}))b.set(db.collection(BALANCES).doc(id),value);
 for(const [i,key]of keys.entries()){
  b.set(doc('daneaDdts',key),document(key));
  b.set(doc('daneaDdtCompleted',key),{...document(key),xmlHash:key===keys[1]?'previous':document(key).xmlHash,autoDischarge:true,movementIds:i===0?['deleted']:['move'+(i+1)]});
  b.set(doc('hubDdtState',key),{key,status:i===3?'completed':'review',historyIssue:i===0?'Missing historical movement':'',reason:'Old anomaly'});
 }await b.commit();
}
const present=()=>keys.filter(k=>k!==keys[2]).map(document);
test('historical acknowledgement leaves inventory intact',{timeout:90000},async t=>{
 await t.test('atomic metadata-only acknowledgement is idempotent and suppresses legacy errors',async()=>{
  await seed();const r=await acknowledgeHistory(db,{apply:true,keys});assert(r.stockAndCompletedUnchanged);assert.equal(r.historical,4);assert.equal(r.countsAfter.ddtReview,0);assert(r.countsBefore.ddtReview>0);
  assert((await acknowledgeHistory(db,{apply:true,keys})).alreadyAcknowledged);
  const before=await doc('hubDdtState',keys[0]).get();
  await store.importDocuments(present(),source());await store.importDocuments(present(),source());
  const after=await doc('hubDdtState',keys[0]).get();assert(before.updateTime.isEqual(after.updateTime));
  for(const key of keys)assert.equal((await doc('hubDdtState',key).get()).data().status,'historical');
  assert.equal((await store.col('hubDdtHistoryAcknowledgements').get()).size,1);assert.equal((await db.doc(PROTOCOL).get()).data().revision,0);
 });
 await t.test('a source edit invalidates only its accepted legacy baseline',async()=>{
  await seed();await acknowledgeHistory(db,{apply:true,keys});const docs=present();docs[0].hash='changed';await store.importDocuments(docs,source());
  assert.equal((await doc('hubDdtState',keys[0]).get()).data().status,'review');assert.equal((await doc('hubDdtState',keys[1]).get()).data().status,'historical');
  assert.equal((await doc('daneaDdtCompleted',keys[0]).get()).data().xmlHash,'current-'+keys[0]);
 });
 await t.test('a changed completion or a newly absent document reopens review',async()=>{
  await seed();await acknowledgeHistory(db,{apply:true,keys});await doc('daneaDdtCompleted',keys[0]).update({xmlHash:'revised'});
  await store.importDocuments(present().filter(d=>d.key!==keys[3]),source());
  assert.equal((await doc('hubDdtState',keys[0]).get()).data().status,'review');assert.equal((await doc('hubDdtState',keys[3]).get()).data().status,'review');
 });
 await t.test('acknowledged documents cannot be reopened or discharged again after a completion is removed',async()=>{
  await seed();await acknowledgeHistory(db,{apply:true,keys});await assert.rejects(store.reopen(keys[0],{expectedHash:document(keys[0]).xmlHash}),/movimenti conservati/);
  assert((await store.complete(keys[0],{automatic:true})).alreadyCompleted);
  await doc('daneaDdtCompleted',keys[0]).delete();assert.equal((await store.complete(keys[0],{reviewed:true})).ok,false);
  assert.equal((await store.col('inventoryMovements').get()).size,5);assert.equal((await db.doc(PROTOCOL).get()).data().revision,0);
 });
 await t.test('new deliveries remain pending and restored absent sources require review',async()=>{
  await seed();await acknowledgeHistory(db,{apply:true,keys});const next=document('1578__2026-12-07');await store.importDocuments([...keys.map(document),next],source());
  assert.equal((await doc('hubDdtState',next.key).get()).data().status,'pending');assert.equal((await doc('hubDdtState',keys[2]).get()).data().status,'review');
 });
 await t.test('concurrent changes abort the entire acknowledgement',async()=>{
  await seed();await assert.rejects(acknowledgeHistory(db,{apply:true,keys,beforeCommit:()=>doc('hubDdtState',keys[0]).update({reason:'Concurrent review'})}),/changed concurrently/);
  assert.equal((await store.col('hubDdtHistoryAcknowledgements').get()).size,0);for(const key of keys)assert.notEqual((await doc('hubDdtState',key).get()).data().status,'historical');
 });
 await db.terminate();await deleteApp(app);
});
