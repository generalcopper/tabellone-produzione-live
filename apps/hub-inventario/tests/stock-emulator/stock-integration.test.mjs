import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initializeTestEnvironment, assertFails } from '@firebase/rules-unit-testing';
import * as native from 'firebase/firestore';
import { createGuardedFirestore } from '../../services/ddt/stock-adapter.mjs';
import { buildBalances, PROTOCOL, BALANCES, descriptor } from '../../services/ddt/stock-core.mjs';

const projectId = 'demo-hub-stock';
const org = 'orgs/generalcopper';
let env;
before(async () => { env = await initializeTestEnvironment({ projectId, firestore: { host: '127.0.0.1', port: 8871, rules: fs.readFileSync(new URL('./rules-candidate.rules', import.meta.url), 'utf8') } }); });
after(async () => { await env?.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore(), batch = native.writeBatch(db);
    for (const [uid, isAdmin] of [['admin', true], ['member', false]]) batch.set(native.doc(db, 'powderUsers/' + uid), { enabled: true, isAdmin });
    batch.set(native.doc(db, PROTOCOL), { version: 1, enabled: true, ready: true, revision: 0 });
    const movement = { code: 'TEST', type: 'IN', warehouse: 'cerea', customer: 'Fornitore sintetico', qty: 10 };
    batch.set(native.doc(db, org + '/inventoryMovements/initial'), movement);
    for (const [id, balance] of buildBalances({ inventoryMovements: [movement] })) batch.set(native.doc(db, BALANCES + '/' + id), balance);
    await batch.commit();
  });
});

function client(uid = 'member') { const db = env.authenticatedContext(uid, { email: uid + '@example.test' }).firestore(); return { db, api: createGuardedFirestore(native) }; }
const movement = (qty, type = 'OUT') => ({ code: 'TEST', type, warehouse: 'cerea', customer: 'Fornitore sintetico', qty });
const ref = (db, id) => native.doc(db, org + '/inventoryMovements/' + id);
async function quantity(db) { return (await native.getDoc(native.doc(db, BALANCES + '/' + descriptor('inventoryMovements', 'TEST', 'cerea', '', 'warehouse').id))).data().quantityMilli / 1000; }
async function revision(db) { return (await native.getDoc(native.doc(db, PROTOCOL))).data().revision; }
async function allMovements(db) { return (await native.getDocs(native.collection(db, org + '/inventoryMovements'))).docs.map(x => ({ id: x.id, ...x.data() })); }

test('ordinary withdrawal changes ledger, owner and warehouse atomically', async () => {
  const { db, api } = client(); await api.setDoc(ref(db, 'out'), movement(4));
  assert.equal(await quantity(db), 6); assert.equal(await revision(db), 1); assert.equal((await allMovements(db)).length, 2);
});
test('two simultaneous withdrawals cannot consume the same seven pieces', async () => {
  const a = client(), b = client('admin');
  const results = await Promise.allSettled([a.api.setDoc(ref(a.db, 'one'), movement(7)), b.api.setDoc(ref(b.db, 'two'), movement(7))]);
  assert.equal(results.filter(x => x.status === 'fulfilled').length, 1);
  assert.equal(await quantity(a.db), 3); assert.equal(await revision(a.db), 1); assert.equal((await allMovements(a.db)).length, 2);
});
test('stale absolute correction is rejected even if its delta is positive', async () => {
  const { db, api } = client(); await api.setDoc(ref(db, 'other'), movement(3));
  await assert.rejects(api.addDoc(native.collection(db, org + '/inventoryMovements'), movement(5, 'IN'), { ledger: 'inventoryMovements', code: 'TEST', warehouse: 'cerea', quantity: 10 }), /giacenza è cambiata/);
  assert.equal(await quantity(db), 7); assert.equal((await allMovements(db)).length, 2);
});
test('ledger changes from old clients cannot bypass the active revision', async () => {
  const { db } = client(); await assertFails(native.setDoc(ref(db, 'legacy'), movement(3))); assert.equal(await quantity(db), 10);
});
test('phase-one rollout keeps existing operations available while automatic discharge is disabled', async () => {
  await env.withSecurityRulesDisabled(c => native.updateDoc(native.doc(c.firestore(), PROTOCOL), { enabled: false }));
  const { db, api } = client(); await native.setDoc(ref(db, 'legacy'), movement(1)); await api.setDoc(ref(db, 'new'), movement(1));
  assert.equal((await allMovements(db)).length, 3); assert.equal(await revision(db), 0);
});
test('Write queue completion and inventory load keep their atomic batch', async () => {
  const { db, api } = client(); const queued = native.doc(db, 'producedDays/linea_liquidi/queue/job');
  await native.setDoc(queued, { qty: 2 });
  const batch = api.writeBatch(db); batch.set(ref(db, 'production'), movement(2, 'IN')); batch.delete(queued); batch.set(native.doc(db, 'producedDays/linea_liquidi/items/job'), { qty: 2, timestamp: native.serverTimestamp() }); await batch.commit();
  assert.equal(await quantity(db), 12); assert.equal((await native.getDoc(queued)).exists(), false); assert.equal((await native.getDoc(native.doc(db, 'producedDays/linea_liquidi/items/job'))).data().qty, 2);
});
test('a denied companion write rolls back the entire stock operation', async () => {
  const { db, api } = client(); const batch = api.writeBatch(db); batch.set(ref(db, 'production'), movement(2, 'IN')); batch.set(native.doc(db, 'forbidden/never'), { value: 1 }); await assertFails(batch.commit());
  assert.equal(await quantity(db), 10); assert.equal(await revision(db), 0); assert.equal((await allMovements(db)).length, 1);
});
test('existing update and delete permissions stay unchanged', async () => {
  const member = client(); await assertFails(member.api.deleteDoc(ref(member.db, 'initial')));
  const admin = client('admin'); await admin.api.updateDoc(ref(admin.db, 'initial'), { qty: 12 }); assert.equal(await quantity(admin.db), 12);
  await admin.api.deleteDoc(ref(admin.db, 'initial')); assert.equal(await quantity(admin.db), 0);
});
test('deleting a load already consumed is refused without changing history', async () => {
  const { db, api } = client('admin'); await api.setDoc(ref(db, 'out'), movement(7));
  await assert.rejects(api.deleteDoc(ref(db, 'initial')), /Giacenza insufficiente/);
  assert.equal(await quantity(db), 3); assert.equal((await native.getDoc(ref(db, 'initial'))).data().qty, 10);
});
test('quantities retain exact precision to a thousandth', async () => {
  const { db, api } = client(); await api.setDoc(ref(db, 'small'), movement(0.001)); assert.equal(await quantity(db), 9.999);
  await assert.rejects(api.setDoc(ref(db, 'too-small'), movement(0.0001)), /precisione/); assert.equal(await quantity(db), 9.999);
});
test('transactions on unrelated nodes keep field/value overloads and native increment', async () => {
  const { db, api } = client(); const target = native.doc(db, 'producedDays/linea_liquidi/items/unrelated'); await native.setDoc(target, { qty: 1 });
  await api.runTransaction(db, async tx => { const previous = await tx.get(target); assert.equal(previous.data().qty, 1); tx.update(target, 'qty', native.increment(2), 'note', 'same behavior'); });
  assert.equal((await native.getDoc(target)).data().qty, 3); assert.equal(await revision(db), 0);
});
test('a transaction updating stock and another record commits both with the revision', async () => {
  const { db, api } = client('admin'); await api.runTransaction(db, async tx => { const before = await tx.get(ref(db, 'initial')); tx.update(ref(db, 'initial'), { qty: before.data().qty + 2 }); tx.set(native.doc(db, 'producedDays/linea_liquidi/items/audit'), { okay: true }); });
  assert.equal(await quantity(db), 12); assert.equal(await revision(db), 1);
});

// Exercise the real worker and the same browser adapter against one isolated database.
import {Firestore} from 'firebase-admin/firestore';
import {HubStore,sourceRecent} from '../../services/ddt/store.mjs';
import {acquireLease,synchronize} from '../../services/ddt/synchronize.mjs';
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:8871';
const adminDb=new Firestore({projectId});
after(async()=>adminDb.terminate());
const store=new HubStore(adminDb);
const document=(key='D1__2026-12-04',qty=4)=>({key,number:key.split('__')[0],date:'2026-12-04',warehouse:'Produzione',rows:[{code:'PF',qty}],xmlHash:'hash-'+key,hash:'hash-'+key});
async function workerSeed(documents=[document()]){
  const batch=adminDb.batch();batch.set(store.control,{importEnabled:true,workerOwnsDdt:true,autoEnabled:true,stockSafetyValidated:true,baselineImported:true,cutoverDate:'2026-12-04',source:{exportedAt:new Date().toISOString(),sha256:'same',generation:'1'}});
  batch.set(store.col('finishedProducts').doc('fp'),{code:'PF',components:[{code:'TEST',qty:1}]});
  for(const d of documents){batch.set(store.col('daneaDdts').doc(encodeURIComponent(d.key)),d);batch.set(store.col('hubDdtState').doc(encodeURIComponent(d.key)),{key:d.key,status:'pending'});}
  await batch.commit();return documents[0];
}
async function assertBalances(){
  const context={};for(const name of ['inventoryMovements','finishedInventoryMovements'])context[name]=(await store.col(name).get()).docs.map(x=>x.data());
  const expected=buildBalances(context),actual=await adminDb.collection(BALANCES).get();
  for(const doc of actual.docs){assert.equal(doc.data().quantityMilli,expected.get(doc.id)?.quantityMilli||0,doc.id);expected.delete(doc.id);}
  assert.equal(expected.size,0);
}
test('worker and browser share the same stock boundary under simultaneous discharge',async()=>{
  const d=await workerSeed([document(undefined,7)]),{db,api}=client();
  const results=await Promise.allSettled([store.complete(d.key,{automatic:true}),api.setDoc(ref(db,'simultaneous'),movement(7))]);
  assert.equal(results.filter(x=>x.status==='fulfilled'&&x.value?.ok!==false).length,1);
  assert.equal(await quantity(db),3);await assertBalances();
});
test('simultaneous worker retries complete a DDT only once',async()=>{
  const d=await workerSeed(),{db}=client();const results=await Promise.all([store.complete(d.key,{automatic:true}),store.complete(d.key,{automatic:true})]);
  assert.equal(results.filter(x=>x.alreadyCompleted).length,1);assert.equal(await quantity(db),6);
  assert.equal((await store.col('hubDdtOperations').get()).size,1);assert.equal((await store.col('daneaDdtCompleted').get()).size,1);await assertBalances();
});
test('completed source changes and missing historical documents never replay stock',async()=>{
  const d=await workerSeed();await store.complete(d.key,{automatic:true});
  const before=JSON.stringify((await store.col('inventoryMovements').get()).docs.map(x=>({id:x.id,...x.data()})));
  await store.importDocuments([{...d,hash:'changed',rows:[{code:'PF',qty:9}]}],{exportedAt:new Date().toISOString(),generation:'2',sha256:'changed'});
  assert.equal((await store.col('hubDdtState').doc(encodeURIComponent(d.key)).get()).data().status,'review');
  assert.equal((await store.complete(d.key,{automatic:true})).alreadyCompleted,true);
  await store.importDocuments([],{exportedAt:new Date().toISOString(),generation:'3',sha256:'empty'});
  assert.equal((await store.col('daneaDdtCompleted').doc(encodeURIComponent(d.key)).get()).data().xmlHash,d.xmlHash);
  assert.equal(JSON.stringify((await store.col('inventoryMovements').get()).docs.map(x=>({id:x.id,...x.data()}))),before);await assertBalances();
});
test('insufficient stock leaves no partial writes and records a visible reason',async()=>{
  const d=await workerSeed([document(undefined,11)]),{db}=client();const result=await store.complete(d.key,{automatic:true});
  assert.equal(result.ok,false);assert.equal(await quantity(db),10);assert.equal((await store.col('daneaDdtCompleted').get()).size,0);
  const state=(await store.col('hubDdtState').doc(encodeURIComponent(d.key)).get()).data();assert.equal(state.status,'blocked');assert.match(state.reason,/insufficiente/);await assertBalances();
});
test('missing historical movement blocks reopening and preserves the completed record',async()=>{
  const d=await workerSeed();await store.complete(d.key,{automatic:true});
  const done=store.col('daneaDdtCompleted').doc(encodeURIComponent(d.key)),before=(await done.get()).data();
  await store.col('inventoryMovements').doc(before.movementIds[0]).delete();
  await assert.rejects(store.reopen(d.key,{actor:'test',expectedHash:d.xmlHash}),/Riferimenti storici incompleti/);
  assert.deepEqual((await done.get()).data(),before);
});
test('explicit reopen restores exact stock and keeps every operation in history',async()=>{
  const d=await workerSeed(),{db}=client();await store.complete(d.key,{automatic:true});
  await store.reopen(d.key,{actor:'admin',expectedHash:d.xmlHash});assert.equal(await quantity(db),10);
  assert.equal((await store.complete(d.key,{automatic:true})).ok,false);
  assert.equal((await store.complete(d.key,{actor:'admin',reviewed:true,expectedHash:d.xmlHash})).ok,true);
  assert.equal(await quantity(db),6);assert.equal((await store.col('hubDdtOperations').get()).size,3);await assertBalances();
});
test('stale or invalid source time blocks worker with no stock changes',async()=>{
  const d=await workerSeed(),{db}=client();
  for(const exportedAt of ['invalid','2000-01-01T00:00:00Z',new Date(Date.now()+600000).toISOString()]){
    await store.control.update({'source.exportedAt':exportedAt});assert.equal((await store.complete(d.key,{automatic:true})).ok,false);
  }
  assert.equal(await quantity(db),10);assert.equal(sourceRecent({exportedAt:new Date().toISOString()}),true);
});
test('unchanged source content refreshes its age and does not replay a completed DDT',async()=>{
  const d=await workerSeed();await store.complete(d.key,{automatic:true});
  const modifiedTime=new Date().toISOString();const result=await synchronize(store,{}, {readSource:async()=>({body:Buffer.from('not parsed because hash unchanged'),meta:{sha256:'same',generation:'2',modifiedTime},snapshot:{}})});
  assert.equal(result.completed,0);assert.equal((await store.configuration()).source.exportedAt,modifiedTime);await assertBalances();
});
test('distributed lease excludes a second worker and fences an expired worker',async()=>{
  await workerSeed();const first=await acquireLease(store);assert.ok(first);assert.equal(await acquireLease(store),null);
  await store.col('hubDdtAutomation').doc('lease').update({expiresAtMs:0});const second=await acquireLease(store);assert.ok(second);
  await assert.rejects(adminDb.runTransaction(tx=>first.check(tx)),/Ciclo DDT superato/);
  await first.release();assert.equal(await acquireLease(store),null);await second.release();assert.ok(await acquireLease(store));
});
test('transfer preserves total stock and validates both warehouses in one operation',async()=>{
  const {db,api}=client();const batch=api.writeBatch(db);batch.set(ref(db,'transfer-out'),movement(6));batch.set(ref(db,'transfer-in'),{...movement(6,'IN'),warehouse:'concamarise'});await batch.commit();
  assert.equal(await quantity(db),4);await assertBalances();
});
test('component withdrawal and finished production commit and cancel together',async()=>{
  const {db,api}=client('admin'),fp=native.doc(db,org+'/finishedInventoryMovements/production');
  const batch=api.writeBatch(db);batch.set(ref(db,'component'),movement(4));batch.set(fp,{type:'IN',code:'PF',qty:4});await batch.commit();
  assert.equal(await quantity(db),6);const undo=api.writeBatch(db);undo.delete(ref(db,'component'));undo.delete(fp);await undo.commit();assert.equal(await quantity(db),10);await assertBalances();
});
test('new code discovered before cutover requires review rather than automatic history replay',async()=>{
  await workerSeed();const historical={...document('OLDER__2026-01-01'),date:'2026-01-01'};
  await store.importDocuments([historical],{exportedAt:new Date().toISOString(),generation:'2',sha256:'old-source'});
  assert.equal((await store.complete(historical.key,{automatic:true})).ok,false);assert.equal((await store.col('daneaDdtCompleted').get()).size,0);await assertBalances();
});
test('server ownership rejects legacy DDT ledger, cache and completion writes',async()=>{
  await workerSeed();await adminDb.doc(PROTOCOL).update({workerOwnsDdt:true});const {db,api}=client('admin');
  await assert.rejects(api.setDoc(ref(db,'legacy-ddt'),{...movement(4),source:'DaneaXML'}),/gestito dai DDT/);
  await assertFails(native.setDoc(native.doc(db,org+'/daneaDdtCompleted/legacy'),{key:'legacy'}));
  await assertFails(native.setDoc(native.doc(db,org+'/daneaDdts/legacy'),{key:'legacy'}));
  assert.equal(await quantity(db),10);assert.equal((await store.complete(document().key,{automatic:true})).ok,true);await assertBalances();
});
test('members cannot enable the worker or alter protocol safety settings',async()=>{
  const {db}=client('admin');await assertFails(native.setDoc(native.doc(db,org+'/hubDdtAutomation/main'),{autoEnabled:true}));
  await assertFails(native.updateDoc(native.doc(db,PROTOCOL),{enabled:false}));
  assert.equal(await revision(db),0);
});
test('historical negative bins are preserved while a new load can improve them',async()=>{
  const negative={...movement(2),code:'NEGATIVE'};await adminDb.doc(org+'/inventoryMovements/negative').set(negative);
  for(const [id,balance] of buildBalances({inventoryMovements:[negative]}))await adminDb.doc(BALANCES+'/'+id).set(balance);
  const {db,api}=client();await api.setDoc(ref(db,'improve'),{...movement(1,'IN'),code:'NEGATIVE'});
  await assert.rejects(api.setDoc(ref(db,'worsen'),{...movement(1),code:'NEGATIVE'}),/insufficiente/);await assertBalances();
});
test('one ambiguous operation is flagged without starving other pending documents',async()=>{
  const docs=[document('D1__2026-12-04'),document('D2__2026-12-04')];await workerSeed(docs);
  const {digest}=await import('../../services/ddt/planner.mjs');const orphan=digest([docs[0].key,docs[0].xmlHash,'complete-v2',0]);await store.col('hubDdtOperations').doc(orphan).set({preserve:'original'});
  const result=await synchronize(store,{}, {readSource:async()=>({body:Buffer.from('same'),meta:{sha256:'same',generation:'2',modifiedTime:new Date().toISOString()},snapshot:{}})});
  assert.equal(result.completed,1);assert.equal(result.blocked,1);
  assert.equal((await store.col('hubDdtState').doc(encodeURIComponent(docs[0].key)).get()).data().status,'review');
  assert.equal((await store.col('daneaDdtCompleted').doc(encodeURIComponent(docs[1].key)).get()).exists,true);
  assert.deepEqual((await store.col('hubDdtOperations').doc(orphan).get()).data(),{preserve:'original'});await assertBalances();
});
test('a previous export cannot replace the last verified source',async()=>{
  await workerSeed();const before=(await store.configuration()).source;
  await assert.rejects(synchronize(store,{}, {readSource:async()=>({body:Buffer.from('invalid older file'),meta:{sha256:'changed',generation:'2',modifiedTime:new Date(Date.parse(before.exportedAt)-60000).toISOString()},snapshot:{}})}),/precedente/);
  assert.deepEqual((await store.configuration()).source,before);assert.equal((await store.col('daneaDdtCompleted').get()).size,0);await assertBalances();
});
