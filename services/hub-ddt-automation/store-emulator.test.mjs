import test from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {HubStore} from './store.mjs';
import {buildBalances,PROTOCOL,BALANCES} from './stock-core.mjs';
import {bomSignature} from './consumption-policy.mjs';
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8086')throw Error('Local emulator required; production tests forbidden');
const app=initializeApp({projectId:'demo-general-copper-ddt'}),db=getFirestore(app),store=new HubStore(db);
const bom=[{code:'BOX',qty:.05,qtyRaw:'1/20',uom:'pz'},{code:'CAP',qty:.2,qtyRaw:'1/5',uom:'pz'},{code:'CAN',qty:.2,qtyRaw:'1/5',uom:'pz'}];
const ddt={key:'1__2026-12-07',number:'1',date:'2026-12-07',warehouse:'Primo Piano',xmlHash:'x',rows:[{code:'ITEM',qty:30,uom:'pz'}]};
function policy(){return {version:1,approved:true,approvedBy:'authorized-test',approvedAt:'2026-12-07T09:00:00Z',inputUom:'pz',categoryKey:'five',sourceBomHash:bomSignature(bom),components:[{code:'BOX',qty:.25,uom:'pz',rounding:'ceil'},{code:'CAP',qty:1,uom:'pz',rounding:'exact'},{code:'CAN',qty:1,uom:'pz',rounding:'exact'}]};}
async function seed(approved=true,stock=100){
 const r=await fetch('http://127.0.0.1:8086/emulator/v1/projects/demo-general-copper-ddt/databases/(default)/documents',{method:'DELETE'});assert.equal(r.ok,true);
 const context={inventoryMovements:bom.map(x=>({code:x.code,qty:stock,type:'IN',warehouse:'cerea',customer:'Owner'})),finishedInventoryMovements:[]};
 const b=db.batch();b.set(db.doc(PROTOCOL),{version:1,enabled:true,ready:true,workerOwnsDdt:true,revision:0});
 b.set(store.control,{importEnabled:true,workerOwnsDdt:true,autoEnabled:true,stockSafetyValidated:true,source:{exportedAt:new Date().toISOString(),generation:'1'}});
 b.set(store.col('finishedProducts').doc('item'),{code:'ITEM',uom:'pz',categoryKey:'five',...(approved?{ddtConsumption:policy()}: {})});
 b.set(store.col('finishedProductCategories').doc('five'),{key:'five',bom});b.set(store.col('categories').doc('pack'),{key:'pack',macro:'imballaggi'});
 for(const c of bom)b.set(store.col('products').doc(c.code),{code:c.code,category:'pack'});
 for(const [id,value]of buildBalances(context))b.set(db.collection(BALANCES).doc(id),value);
 b.set(store.col('daneaDdts').doc(encodeURIComponent(ddt.key)),ddt);
 b.set(store.col('hubDdtState').doc(encodeURIComponent(ddt.key)),{key:ddt.key,status:'pending'});await b.commit();
}
const doc=n=>store.col(n).doc(encodeURIComponent(ddt.key));
test('store contract against Firestore emulator',{timeout:90000},async t=>{
 await t.test('simultaneous deliveries commit once and preserve stock balances',async()=>{
  await seed();const results=await Promise.all(Array.from({length:6},()=>store.complete(ddt.key,{automatic:true})));
  assert.equal(results.filter(x=>x.alreadyCompleted).length,5);
  const movements=await store.col('inventoryMovements').get();assert.equal(movements.size,3);
  assert.deepEqual(Object.fromEntries(movements.docs.map(d=>[d.data().code,d.data().qty])),{BOX:8,CAP:30,CAN:30});
  const done=(await doc('daneaDdtCompleted').get()).data();assert.equal(done.movementIds.length,3);assert.equal(done.consumptionPolicies.length,1);
  assert.equal((await store.col('hubDdtOperations').get()).size,1);assert.equal((await db.doc(PROTOCOL).get()).data().revision,1);
  for(const d of (await db.collection(BALANCES).get()).docs){assert.equal(d.data().quantityMilli,d.data().code==='BOX'?92000:70000);}
 });
 await t.test('unconfirmed consumption creates no ledger writes and stable retry leaves state unchanged',async()=>{
  await seed(false);const a=await store.complete(ddt.key,{automatic:true});assert.equal(a.ok,false);
  const before=await doc('hubDdtState').get();assert.equal(before.data().diagnostic.requiredExact,1.5);
  await store.complete(ddt.key,{automatic:true});const after=await doc('hubDdtState').get();assert.equal(after.updateTime.toMillis(),before.updateTime.toMillis());
  assert.equal((await store.col('inventoryMovements').get()).size,0);assert.equal((await doc('daneaDdtCompleted').get()).exists,false);assert.equal((await db.doc(PROTOCOL).get()).data().revision,0);
 });
 await t.test('historical rounding recovers once under concurrent deliveries',async()=>{
  await seed(false);await store.complete(ddt.key,{automatic:true});
  await store.col('finishedProducts').doc('item').update({ddtConsumption:{version:2,mode:'legacy-nearest',approved:true,approvedBy:'owner',approvedAt:'2026-12-07',productUom:'pz',inputUoms:['pz'],categoryKey:'five',bomSource:'category',sourceBomHash:bomSignature(bom),evidence:{sourceSha:'verified-source'}}});
  const results=await Promise.all(Array.from({length:6},()=>store.complete(ddt.key,{automatic:true})));
  assert.equal(results.filter(r=>r.alreadyCompleted).length,5);
  const movements=await store.col('inventoryMovements').get();assert.equal(movements.size,3);
  assert.deepEqual(Object.fromEntries(movements.docs.map(d=>[d.data().code,d.data().qty])),{BOX:2,CAP:6,CAN:6});
  assert.equal((await store.col('hubDdtOperations').get()).size,1);assert.equal((await db.doc(PROTOCOL).get()).data().revision,1);
  assert.equal((await doc('daneaDdtCompleted').get()).data().consumptionPolicies[0].mode,'legacy-nearest');
 });
 await t.test('configuration correction automatically recovers the blocked document once',async()=>{
  await seed(false);await store.complete(ddt.key,{automatic:true});await store.col('finishedProducts').doc('item').update({ddtConsumption:policy()});
  assert.equal((await store.complete(ddt.key,{automatic:true})).ok,true);assert.equal((await store.complete(ddt.key,{automatic:true})).alreadyCompleted,true);
  const state=(await doc('hubDdtState').get()).data();assert.equal(state.status,'completed');assert.equal(state.diagnostic,null);assert.equal(state.failureSignature,null);assert.equal(state.code,'');assert.equal((await store.col('inventoryMovements').get()).size,3);
 });
 await t.test('concurrent documents cannot overdraw the same stock',async()=>{
  await seed(true,50);const key='2__2026-12-07';await store.col('daneaDdts').doc(encodeURIComponent(key)).set({...ddt,key,number:'2'});await store.col('hubDdtState').doc(encodeURIComponent(key)).set({key,status:'pending'});
  const results=await Promise.all([store.complete(ddt.key,{automatic:true}),store.complete(key,{automatic:true})]);assert.equal(results.filter(x=>x.ok).length,1);assert.equal(results.filter(x=>x.reason==='Giacenza insufficiente').length,1);
  assert.equal((await store.col('daneaDdtCompleted').get()).size,1);assert.equal((await store.col('inventoryMovements').get()).size,3);
 });
 await t.test('commit failure before confirmation leaves no partial movements',async()=>{
  await seed();const native=db.runTransaction.bind(db);let failOnce=true;
  db.runTransaction=(callback,...args)=>native(async tx=>{const r=await callback(tx);if(failOnce){failOnce=false;throw Error('Injected interruption before commit');}return r;},...args);
  try{await assert.rejects(store.complete(ddt.key,{automatic:true}),/Injected interruption/);}finally{db.runTransaction=native;}
  assert.equal((await store.col('inventoryMovements').get()).size,0);assert.equal((await doc('daneaDdtCompleted').get()).exists,false);assert.equal((await db.doc(PROTOCOL).get()).data().revision,0);
  assert.equal((await store.complete(ddt.key,{automatic:true})).ok,true);assert.equal((await store.col('inventoryMovements').get()).size,3);
 });
 await t.test('alias fallback commits once under repeated concurrent deliveries',async()=>{
  await seed();
  const context={inventoryMovements:[{code:'BOX',qty:2,type:'IN',warehouse:'cerea',customer:'Owner'},{code:'OTHERBOX',qty:10,type:'IN',warehouse:'concamarise',customer:'Other owner'},...['CAP','CAN'].map(code=>({code,qty:100,type:'IN',warehouse:'cerea',customer:'Owner'}))],finishedInventoryMovements:[]};
  const b=db.batch();b.update(store.col('products').doc('BOX'),{alias:'Shared boxes',uom:'pz'});b.set(store.col('products').doc('OTHERBOX'),{code:'OTHERBOX',alias:'Shared boxes',uom:'pz',category:'pack'});for(const [id,value]of buildBalances(context))b.set(db.collection(BALANCES).doc(id),value);await b.commit();
  const results=await Promise.all(Array.from({length:6},()=>store.complete(ddt.key,{automatic:true})));
  assert.equal(results.filter(x=>x.alreadyCompleted).length,5);
  const m=await store.col('inventoryMovements').get();assert.equal(m.size,4);assert.deepEqual(Object.fromEntries(m.docs.map(d=>[d.data().code,d.data().qty])),{BOX:2,OTHERBOX:6,CAP:30,CAN:30});
  const done=(await doc('daneaDdtCompleted').get()).data();assert.equal(done.movementIds.length,4);assert.equal(done.allocations.find(a=>a.code==='OTHERBOX').bomCode,'BOX');assert.equal((await store.col('hubDdtOperations').get()).size,1);
  for(const x of (await db.collection(BALANCES).get()).docs){if(x.data().code==='BOX')assert.equal(x.data().quantityMilli,0);if(x.data().code==='OTHERBOX')assert.equal(x.data().quantityMilli,4000);}
 });
 await t.test('concurrent DDTs share alias stock without overdrawing or partial writes',async()=>{
  await seed();const context={inventoryMovements:[{code:'BOX',qty:2,type:'IN',warehouse:'cerea',customer:'Owner'},{code:'OTHERBOX',qty:10,type:'IN',warehouse:'concamarise',customer:'Other owner'},...['CAP','CAN'].map(code=>({code,qty:100,type:'IN',warehouse:'cerea',customer:'Owner'}))],finishedInventoryMovements:[]};
  const b=db.batch();b.update(store.col('products').doc('BOX'),{alias:'Shared boxes',uom:'pz'});b.set(store.col('products').doc('OTHERBOX'),{code:'OTHERBOX',alias:'Shared boxes',uom:'pz',category:'pack'});for(const [id,value]of buildBalances(context))b.set(db.collection(BALANCES).doc(id),value);const key='2__2026-12-07';b.set(store.col('daneaDdts').doc(key),{...ddt,key,number:'2'});b.set(store.col('hubDdtState').doc(key),{key,status:'pending'});await b.commit();
  const r=await Promise.all([store.complete(ddt.key,{automatic:true}),store.complete(key,{automatic:true})]);assert.equal(r.filter(x=>x.ok).length,1);assert.equal(r.filter(x=>x.reason==='Giacenza insufficiente').length,1);assert.equal((await store.col('inventoryMovements').get()).size,4);assert.equal((await store.col('hubDdtOperations').get()).size,1);
 });
 await t.test('two unknown products block all movements until both are configured, then repeated delivery completes once',async()=>{
  await seed();await doc('daneaDdts').update({rows:[{code:'NEWKG',desc:'Private A',qty:12,uom:'pz'},{code:'NEWLT',desc:'Private B',qty:12,uom:'pz'}]});
  const first=await store.complete(ddt.key,{automatic:true});assert.equal(first.ok,false);
  assert.deepEqual((await doc('hubDdtState').get()).data().diagnostic.missingProducts.map(x=>x.code),['NEWKG','NEWLT']);
  assert.equal((await store.col('inventoryMovements').get()).size,0);
  const base=(await store.col('finishedProducts').doc('item').get()).data();
  await store.col('finishedProducts').doc('newkg').create({...base,code:'NEWKG'});
  const partial=await store.complete(ddt.key,{automatic:true});assert.equal(partial.ok,false);
  assert.deepEqual(partial.missingProducts.map(x=>x.code),['NEWLT']);assert.equal((await store.col('inventoryMovements').get()).size,0);
  await store.col('finishedProducts').doc('newlt').create({...base,code:'NEWLT'});
  const results=await Promise.all(Array.from({length:6},()=>store.complete(ddt.key,{automatic:true})));
  assert.equal(results.filter(x=>x.alreadyCompleted).length,5);
  assert.equal((await store.col('hubDdtOperations').get()).size,1);
  assert.deepEqual(Object.fromEntries((await store.col('inventoryMovements').get()).docs.map(d=>[d.data().code,d.data().qty])),{BOX:6,CAP:24,CAN:24});
  assert.equal((await doc('hubDdtState').get()).data().diagnostic,null);
  assert.deepEqual((await store.col('finishedProducts').doc('item').get()).data(),base);
 });
 await t.test('separately sellable packaging discharges inventory exactly once with concurrent retries',async()=>{
  await seed();const b=db.batch();for(const c of bom)b.set(store.col('finishedProducts').doc('sellable-'+c.code),{code:c.code,categoryKey:'single'});await b.commit();
  const results=await Promise.all(Array.from({length:6},()=>store.complete(ddt.key,{automatic:true})));
  assert.equal(results.filter(x=>x.alreadyCompleted).length,5);
  assert.deepEqual(Object.fromEntries((await store.col('inventoryMovements').get()).docs.map(d=>[d.data().code,d.data().qty])),{BOX:8,CAP:30,CAN:30});
  assert.equal((await store.col('finishedInventoryMovements').get()).size,0);
  assert.equal((await store.col('hubDdtOperations').get()).size,1);
 });
 await t.test('old or changed source and historical review cannot be forced automatically',async()=>{
  await seed();await doc('hubDdtState').update({status:'review',reason:'historical review'});assert.equal((await store.complete(ddt.key,{automatic:true})).ok,false);
  await doc('hubDdtState').update({status:'pending'});await store.control.update({'source.exportedAt':'2000-01-01T00:00:00Z'});assert.equal((await store.complete(ddt.key,{automatic:true})).ok,false);
  assert.equal((await store.col('inventoryMovements').get()).size,0);
 });
});
test.after(async()=>{await db.terminate();await deleteApp(app);});
