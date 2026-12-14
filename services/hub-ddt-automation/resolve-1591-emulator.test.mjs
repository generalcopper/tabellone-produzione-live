import test from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {HubStore} from './store.mjs';
import {buildBalances,PROTOCOL,BALANCES,descriptor} from './stock-core.mjs';
import {resolve1591,key,operation,bag,box,categoryKey,repairId} from '../../scripts/resolve-ddt-1591.mjs';
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8086')throw Error('Local emulator required');
const projectId='demo-general-copper-recover-1591',app=initializeApp({projectId}),db=getFirestore(app),store=new HubStore(db);
const ref=(c,k=key)=>store.col(c).doc(k), balance=code=>db.collection(BALANCES).doc(descriptor('inventoryMovements',code,'cerea','','warehouse').id);
const category=ref('finishedProductCategories',categoryKey),receipt=ref('hubDdtReconciliations',repairId);
const bom=[{code:bag,productId:'bag',qty:0.1,qtyRaw:'1/10',uom:'pz'},{code:box,productId:'box',qty:0.5,qtyRaw:'10/20',uom:'pz'}];
const ddt={key,date:'2026-12-14',number:'1591',source:'DaneaReadOnly',sourceId:'src',hash:'1988829835',xmlHash:'1988829835',
  warehouse:'Produzione',customer:'Customer A',rows:[{code:'',qty:1000,uom:'kg',desc:'CONFEZIONAMENTO PRODOTTO FLOCCULANTE DRYFLOC 2802 MT IN SACCHI DA 10 KG'}]};
const proof={generation:'1',sha256:'sha',document:ddt};
const run=(p=proof)=>resolve1591(store,p,{apply:true});
async function seed(){
  const response=await fetch('http://127.0.0.1:8086/emulator/v1/projects/'+projectId+'/databases/(default)/documents',{method:'DELETE'});
  assert(response.ok);
  const b=db.batch();
  b.set(db.doc(PROTOCOL),{enabled:true,ready:true,version:1,workerOwnsDdt:true,revision:53});
  b.set(store.control,{autoEnabled:true,importEnabled:true,workerOwnsDdt:true,stockSafetyValidated:true,cutoverDate:'2026-12-04',
    source:{generation:'1',sha256:'sha',exportedAt:new Date().toISOString()}});
  b.set(ref('daneaDdts'),ddt);
  const manual={key,xmlHash:ddt.xmlHash,movementIds:[],finishedMovementIds:[],createdAt:new Date(1000)};
  b.set(ref('daneaDdtCompleted'),{...ddt,...manual,allocations:[],finishedAllocations:[],operationId:operation,createdBy:'operator',autoDischarge:false});
  b.set(ref('hubDdtOperations',operation),{...manual,action:'complete',actor:'operator'});
  b.set(ref('hubDdtState'),{key,status:'completed',xmlHash:ddt.xmlHash,sourceId:'src',completionSequence:1});
  b.set(category,{key:categoryKey,bom});
  b.set(ref('categories','pack'),{key:'pack',macro:'imballaggi'});
  for(const p of bom)b.set(ref('products',p.productId),{code:p.code,category:'pack'});
  const incoming=[[bag,38],[box,7814],[bag,3762]].map(([code,qty],i)=>({code,qty,type:'IN',warehouse:'cerea',customer:'A',
    source:'Rettifica rapida',createdAt:new Date(i===2?5000:100)}));
  for (const [i,m] of incoming.entries())b.set(ref('inventoryMovements','stock'+i),m);
  for(const [id,value] of buildBalances({inventoryMovements:incoming}))b.set(db.collection(BALANCES).doc(id),value);
  await b.commit();
}
async function intact(){
  assert(!(await receipt.get()).exists);assert.equal((await db.doc(PROTOCOL).get()).data().revision,53);
  assert.equal((await category.get()).data().bom[1].qtyRaw,'10/20');assert(!(await store.configuration()).uncodedPackaging);
  assert.equal((await ref('daneaDdtCompleted').get()).data().autoDischarge,false);
  assert.equal((await balance(bag).get()).data().quantityMilli,3800000);
}
test('dry run and concurrent retries preserve manual closure and create only two linked movements',async()=>{
  await seed();assert.equal((await resolve1591(store,proof)).stockWrites,0);await intact();
  const results=await Promise.all([run(),run(),run()]);assert.equal(results.filter(x=>x.stockWrites===2).length,1);
  assert.equal(results.filter(x=>x.alreadyReconciled).length,2);
  assert.equal((await store.col('hubDdtOperations').get()).size,1);assert.equal((await store.col('inventoryMovements').get()).size,5);
  assert.equal((await db.doc(PROTOCOL).get()).data().revision,54);
  assert.equal((await balance(bag).get()).data().quantityMilli,3700000);assert.equal((await balance(box).get()).data().quantityMilli,7764000);
  assert.equal((await category.get()).data().bom[1].qtyRaw,'1/20');assert((await store.configuration()).uncodedPackaging.enabled);
  assert.equal((await ref('daneaDdtCompleted').get()).data().createdBy,'operator');assert((await receipt.get()).exists);
  assert.equal((await ref('hubDdtConfigurationBackups',repairId).get()).data().previousCompleted.autoDischarge,false);
});
test('interruption before commit leaves catalogue, closure and both ledgers unchanged',async()=>{
  await seed();const native=db.runTransaction.bind(db);
  db.runTransaction=(callback,opts)=>native(async tx=>{await callback(tx);throw Error('simulated interruption');},opts);
  try{await assert.rejects(run(),/simulated interruption/);}finally{db.runTransaction=native;}
  await intact();assert.equal((await run()).stockWrites,2);
});
test('an unrelated manual movement, changed source, conflicting receipt or stock change prevents recovery',async()=>{
  await seed();await assert.rejects(run({...proof,document:{...ddt,customer:'Elsewhere'}}));await intact();
  await ref('inventoryMovements','cross').set({code:bag,type:'OUT',qty:100,createdAt:new Date(6000)});
  await assert.rejects(run(),/intervening/);await intact();await seed();
  await ref('inventoryMovements','prior').set({code:box,type:'OUT',qty:50,daneaDdtKey:key});
  await assert.rejects(run(),/Existing DDT/);await intact();await seed();
  await balance(box).update({quantityMilli:7700000});await assert.rejects(run(),/giacenza/);await intact();await seed();
  await receipt.set({key});await assert.rejects(run());
});
test.after(async()=>{await db.terminate();await deleteApp(app);});
