import test from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {fixture} from './ddt-reconciliation-plan.test.mjs';
import {reconcileHistory} from './reconcile-ddt-history.mjs';
import {applyGuarded} from '../services/hub-ddt-automation/stock-admin.mjs';
import {buildBalances,PROTOCOL,BALANCES,descriptor} from '../services/hub-ddt-automation/stock-core.mjs';
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8088')throw Error('Local emulator required; production tests forbidden');
const app=initializeApp({projectId:'demo-general-copper-reconcile'}),db=getFirestore(app),org=db.doc('orgs/generalcopper');
async function seed(){
 const r=await fetch('http://127.0.0.1:8088/emulator/v1/projects/demo-general-copper-reconcile/databases/(default)/documents',{method:'DELETE'});assert(r.ok);
 const data=fixture();
 for(const ledger of ['inventoryMovements','finishedInventoryMovements']){
  const seen=new Set();for(const m of [...data[ledger]]){const key=[m.code,m.warehouse,m.customer].join('|');if(seen.has(key))continue;seen.add(key);data[ledger].push({id:'in_'+seen.size,code:m.code,qty:1000,type:'IN',warehouse:m.warehouse,customer:m.customer,uom:m.uom});}
 }
 data.daneaDdtCompleted.push({id:'unrelated',key:'unrelated',autoDischarge:false,rows:[]});
 const b=db.batch();b.set(db.doc(PROTOCOL),{version:1,enabled:true,ready:true,workerOwnsDdt:true,revision:100});
 for(const [name,docs]of Object.entries(data))for(const d of docs){const {id,...value}=d;b.set(org.collection(name).doc(id),value);}
 for(const [id,balance]of buildBalances(data))b.set(db.collection(BALANCES).doc(id),balance);await b.commit();return data;
}
test('repair transaction is atomic and repeatable',{timeout:90000},async t=>{
 await t.test('nine duplicates restore exact owner balances once and leave unrelated DDTs intact',async()=>{
  await seed();const before=new Map((await db.collection(BALANCES).get()).docs.map(d=>[d.id,d.data().quantityMilli]));
  const preview=await reconcileHistory(db);assert.equal(preview.applied,false);assert.equal((await org.collection('hubDdtReconciliations').get()).size,0);
  const result=await reconcileHistory(db,{apply:true});assert.equal(result.removedDuplicates,9);assert.equal(result.stockCoherent,true);
  for(const delta of result.stockDeltas){const key=descriptor(delta.ledger,delta.code,delta.warehouse,'','warehouse').id;assert.equal((await db.collection(BALANCES).doc(key).get()).data().quantityMilli,before.get(key)+delta.quantity*1000);}
  assert.equal((await db.doc(PROTOCOL).get()).data().revision,101);assert.equal((await org.collection('hubDdtReconciliations').get()).size,1);
  const again=await reconcileHistory(db,{apply:true});assert.equal(again.alreadyReconciled,true);assert.equal((await db.doc(PROTOCOL).get()).data().revision,101);
 });
 await t.test('interruption before commit leaves movements, labels and backup unchanged',async()=>{
  const initial=await seed();const original=db.runTransaction.bind(db);let fail=true;
  db.runTransaction=(callback,options)=>options?.readOnly?original(callback,options):original(async tx=>{const r=await callback(tx);if(fail){fail=false;throw Error('Injected interruption');}return r;},options);
  try{await assert.rejects(reconcileHistory(db,{apply:true}),/Injected interruption/);}finally{db.runTransaction=original;}
  assert.equal((await org.collection('hubDdtReconciliations').get()).size,0);assert.equal((await db.doc(PROTOCOL).get()).data().revision,100);
  for(const ledger of ['inventoryMovements','finishedInventoryMovements'])assert.equal((await org.collection(ledger).get()).size,initial[ledger].length);
  assert.equal((await org.collection('daneaDdtCompleted').doc('148__2026-02-02').get()).data().allocations[0].code,'ep3 spray');
 });
 await t.test('concurrent owner-stock changes stop the prepared repair',async()=>{
  await seed();await assert.rejects(reconcileHistory(db,{apply:true,beforeCommit:async()=>{
   await db.runTransaction(tx=>applyGuarded(tx,db,[{kind:'set',ref:org.collection('inventoryMovements').doc('concurrent'),data:{code:'CODE0',qty:1,type:'IN',warehouse:'cerea',customer:'Owner',uom:'pz'}}]));
  }}),/giacenza è cambiata/);
  assert.equal((await org.collection('hubDdtReconciliations').get()).size,0);assert.equal((await db.doc(PROTOCOL).get()).data().revision,101);
 });
});
test.after(async()=>{await db.terminate();await deleteApp(app);});
