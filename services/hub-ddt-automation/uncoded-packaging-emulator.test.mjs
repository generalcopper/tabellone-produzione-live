import test from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {HubStore} from './store.mjs';
import {buildBalances,PROTOCOL,BALANCES} from './stock-core.mjs';
import {bomSignature} from './consumption-policy.mjs';
import {packagingKey} from './uncoded-packaging.mjs';
import {synchronize,normalizeSource} from './synchronize.mjs';

if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8086')throw Error('Local Firestore emulator required');
const projectId='demo-general-copper-uncoded',app=initializeApp({projectId}),db=getFirestore(app),store=new HubStore(db);
const key='1592__2026-12-15',date='2026-12-15';
const bom=[{code:'BAG',productId:'bag',qty:0.1,qtyRaw:'1/10',uom:'pz'},{code:'BOX',productId:'box',qty:0.05,qtyRaw:'1/20',uom:'pz'}];
const snapshot={documents:[{type:'D',number:'1592',date,warehouse:'Produzione',id:'s'}]};
const source=(customer='Customer A',generation='2')=>({
  body:Buffer.from('<EasyfattDocuments><Documents><Document><DocumentType>D</DocumentType><Number>1592</Number><Date>'+date+'</Date><Warehouse>Produzione</Warehouse><CustomerName>'+customer+'</CustomerName><Rows><Row><Description>Service 10 KG</Description><Qty>1000</Qty><Um>kg</Um></Row></Rows></Document></Documents></EasyfattDocuments>'),
  snapshot,meta:{sha256:'sha-'+customer,generation,modifiedTime:new Date().toISOString()}});
const row=normalizeSource(source().body,snapshot)[0];
const setting={version:1,enabled:true,sourceSha:'tested',approvedAt:'2026-12-14',approvedBy:'test',match:packagingKey(row),categoryKey:'pre',sourceBomHash:bomSignature(bom),validFrom:'2026-12-14',referenceKey:'1591__2026-12-14'};
const count=async c=>(await store.col(c).get()).size;
const doc=c=>store.col(c).doc(key);
const cycle=(customer,generation)=>synchronize(store,null,{readSource:async()=>source(customer,generation)});
const stock=n=>buildBalances({inventoryMovements:bom.map(p=>({code:p.code,qty:p.code==='BAG'?n:8000,type:'IN',warehouse:'cerea',customer:'Owner'})),finishedInventoryMovements:[]});
async function seed(n=200){
  const res=await fetch('http://127.0.0.1:8086/emulator/v1/projects/'+projectId+'/databases/(default)/documents',{method:'DELETE'});
  assert(res.ok);
  const b=db.batch();
  b.set(db.doc(PROTOCOL),{version:1,enabled:true,ready:true,workerOwnsDdt:true,revision:0});
  b.set(store.control,{baselineImported:true,cutoverDate:'2026-12-04',importEnabled:true,workerOwnsDdt:true,autoEnabled:true,stockSafetyValidated:true,
    source:{exportedAt:new Date().toISOString(),generation:'1',sha256:'previous'},uncodedPackaging:setting});
  b.set(store.col('finishedProductCategories').doc('pre'),{key:'pre',bom});
  b.set(store.col('categories').doc('pack'),{key:'pack',macro:'imballaggi'});
  for(const p of bom)b.set(store.col('products').doc(p.productId),{code:p.code,category:'pack'});
  for(const [id,value] of stock(n))b.set(db.collection(BALANCES).doc(id),value);
  await b.commit();
}
async function checkOnce(){
  const done=(await doc('daneaDdtCompleted').get()).data();
  assert(done.autoDischarge);assert.equal(done.rows[0].code,'');assert.equal(done.packaging.match,setting.match);
  assert.deepEqual(done.allocations.map(a=>[a.code,a.qty]),[['BAG',100],['BOX',50]]);
  assert.equal(await count('hubDdtOperations'),1);assert.equal(await count('inventoryMovements'),2);
  assert.equal(await count('finishedProducts'),0);assert.equal(await count('finishedInventoryMovements'),0);
  assert.deepEqual((await store.col('hubDdtOperations').doc(done.operationId).get()).data().packaging,done.packaging);
  assert.equal((await db.doc(PROTOCOL).get()).data().revision,1);
}
test('scheduler handles only an approved uncoded service once and preserves the source',async()=>{
  await seed();assert.equal((await cycle()).completed,1);
  assert.equal((await cycle()).completed,0);await checkOnce();
});
test('insufficient stock leaves zero writes to the ledgers, restock recovers only once',async()=>{
  await seed(38);assert.equal((await cycle()).blocked,1);
  const state=(await doc('hubDdtState').get()).data();assert.equal(state.available,38);assert.equal(state.required,100);
  assert.equal(await count('inventoryMovements'),0);assert.equal(await count('daneaDdtCompleted'),0);
  const b=db.batch();for(const [id,value] of stock(200))b.set(db.collection(BALANCES).doc(id),value);
  b.update(doc('hubDdtState'),{lastAttemptAt:null});await b.commit();
  await Promise.all([cycle(),cycle()]);await checkOnce();
});
test('the source customer can change without altering the legacy XML hash, so cached approval is insufficient',async()=>{
  await seed(38);await cycle();
  const b=db.batch();for(const [id,value] of stock(200))b.set(db.collection(BALANCES).doc(id),value);
  b.update(doc('hubDdtState'),{lastAttemptAt:null});await b.commit();
  assert.equal((await cycle('Customer B','3')).blocked,1);assert.equal(await count('inventoryMovements'),0);
  assert.equal(await count('daneaDdtCompleted'),0);
});
test('existing manual completion and review state cannot trigger automatic corrections',async()=>{
  await seed(38);await cycle();
  await doc('hubDdtState').update({status:'review'});
  assert.equal((await cycle()).completed,0);
  await doc('hubDdtState').update({status:'blocked',lastAttemptAt:null});
  const result=await store.complete(key,{actor:'test',discharge:false,skipNoCode:true,expectedHash:row.hash});
  assert.equal(result.movements,0);await cycle();
  assert.equal((await doc('daneaDdtCompleted').get()).data().autoDischarge,false);
  assert.equal(await count('inventoryMovements'),0);assert.equal(await count('hubDdtOperations'),1);
});
test.after(async()=>{await db.terminate();await deleteApp(app);});
