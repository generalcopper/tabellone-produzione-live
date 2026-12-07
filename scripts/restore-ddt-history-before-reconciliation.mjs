/* Restore this exact repair after the owner's instruction to preserve historic stock. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {deleteApp} from 'firebase-admin/app';
import {Timestamp,FieldValue} from 'firebase-admin/firestore';
import {openDdtAdminSession} from './ddt-admin-session.mjs';
import {mutationDeltas,buildBalances,PROTOCOL,BALANCES} from '../services/hub-ddt-automation/stock-core.mjs';
const operation='certain_1e05860fba15ee91bbfa2c8aceb6d53fbf41bea3df916a36397b0b72b5ff60f6';
const digest='6a90fe62383e04771c4a5cdef290879cbb6a3d21f5d159f90752872cbf9f391a';
const sha=x=>createHash('sha256').update(x).digest('hex');
const decode=v=>v?.$firestoreTimestamp?new Timestamp(...v.$firestoreTimestamp):Array.isArray(v)?v.map(decode):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,decode(x)])):v;
const {app,db}=openDdtAdminSession(),org=db.doc('orgs/generalcopper'),ref=org.collection('hubDdtReconciliations').doc(operation),rollbackRef=org.collection('hubDdtReconciliations').doc(operation+'_rollback');
try{
 const originalBackup=await ref.get();assert(originalBackup.exists);const b=originalBackup.data();assert.equal(b.sha256,digest);assert.equal(sha(b.payload),digest);
 const payload=JSON.parse(b.payload),originals=new Map(payload.documents.map(d=>[d.path,decode(d.data)]));
 const plans=payload.plans,deletions=plans.flatMap(p=>p.deletions),restored=deletions.map(d=>({path:org.path+'/'+d.ledger+'/'+d.id,ledger:d.ledger,data:originals.get(org.path+'/'+d.ledger+'/'+d.id)}));
 assert.equal(plans.length,6);assert.equal(restored.length,9);assert(restored.every(d=>d.data));
 const deltas=mutationDeltas(restored.map(d=>({ledger:d.ledger,before:d.data,after:null}))),at=new Date().toISOString();
 let priorRevision;
 await db.runTransaction(async tx=>{
  const paths=[...plans.map(p=>org.path+'/daneaDdtCompleted/'+p.documentId),...restored.map(d=>d.path),...deltas.keys()].map((p,i)=>i>=plans.length+restored.length?BALANCES+'/'+p:p);
  const current=await tx.getAll(...paths.map(p=>db.doc(p)),ref,rollbackRef,db.doc(PROTOCOL));
  const index=new Map(current.map(d=>[d.ref.path,d]));assert(!index.get(rollbackRef.path).exists,'Restore already recorded');assert.equal(sha(index.get(ref.path).data().payload),digest);
  const protocol=index.get(PROTOCOL).data();assert(protocol.enabled&&protocol.ready&&protocol.workerOwnsDdt);priorRevision=protocol.revision;
  for(const p of plans){
   const path=org.path+'/daneaDdtCompleted/'+p.documentId,now=index.get(path).data(),before=originals.get(path);assert.equal(now.historicalReconciliation?.operation,operation);
   const expected={...before,...(p.action==='align-renamed-component'?{allocations:p.allocations}:{}),historicalReconciliation:now.historicalReconciliation};assert.deepEqual(now,expected,'Completed DDT changed after our repair');
  }
  for(const d of restored)assert(!index.get(d.path).exists,'Original movement ID is occupied');
  for(const [id,delta]of deltas){
   const path=BALANCES+'/'+id,now=index.get(path),before=originals.get(path);assert(before);assert.equal(now.data().key,before.key);
   assert.equal(now.data().quantityMilli,before.quantityMilli+delta.deltaMilli,'Affected stock changed after repair');
   assert(now.updateTime.isEqual(originalBackup.createTime),'Affected balance was written after repair');
  }
  // Exact inverse under the same protocol lock. This permits restoring only a
  // pre-existing historical negative balance, never an additional withdrawal.
  for(const d of restored)tx.create(db.doc(d.path),d.data);
  for(const p of plans){const path=org.path+'/daneaDdtCompleted/'+p.documentId;tx.set(db.doc(path),originals.get(path));}
  for(const id of deltas.keys()){const path=BALANCES+'/'+id;tx.set(db.doc(path),{...originals.get(path),updatedAt:FieldValue.serverTimestamp()});}
  tx.update(db.doc(PROTOCOL),{revision:protocol.revision+1,updatedAt:FieldValue.serverTimestamp()});
  const proof={at,reason:'Owner requested unchanged historical inventory; later stocktakes may already account for old DDTs',sourceBackup:{path:ref.path,sha256:digest},restoredMovements:9,restoredCompletedDocuments:6,restoredBalanceDocuments:deltas.size,priorRevision:protocol.revision,revision:protocol.revision+1};
  tx.create(rollbackRef,proof);tx.update(ref,{status:'rolled-back',rolledBackAt:at,rollbackPath:rollbackRef.path});
 });
 for(const d of restored)assert.deepEqual((await db.doc(d.path).get()).data(),d.data);
 for(const p of plans){const path=org.path+'/daneaDdtCompleted/'+p.documentId;assert.deepEqual((await db.doc(path).get()).data(),originals.get(path));}
 const final=await db.runTransaction(async tx=>{const data={};for(const n of ['inventoryMovements','finishedInventoryMovements','hubStockBalances'])data[n]=(await tx.get(org.collection(n))).docs.map(d=>({id:d.id,...d.data()}));return data;},{readOnly:true});
 const calculated=buildBalances(final),stored=new Map(final.hubStockBalances.map(x=>[x.id,x]));
 for(const id of new Set([...calculated.keys(),...stored.keys()]))assert.equal(stored.get(id)?.quantityMilli||0,calculated.get(id)?.quantityMilli||0,'Final stock/ledger mismatch');
 for(const id of deltas.keys())assert.equal(stored.get(id).quantityMilli,originals.get(BALANCES+'/'+id).quantityMilli);
 const proof={...(await rollbackRef.get()).data(),stockCoherent:true,affectedBalancesExactlyRestored:true,allSixHistoricalDocumentsExactlyRestored:true};
 await fs.writeFile('ddt-reconciliation-proof/rollback.json',JSON.stringify(proof,null,2));console.log(JSON.stringify(proof));
}finally{await db.terminate();await deleteApp(app);}
