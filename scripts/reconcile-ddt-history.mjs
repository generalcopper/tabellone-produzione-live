/* One atomic, backed-up historical repair using the production stock transaction guard. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {deleteApp} from 'firebase-admin/app';
import {openDdtAdminSession} from './ddt-admin-session.mjs';
import {planReconciliation,KEYS} from './ddt-reconciliation-plan.mjs';
import {applyGuarded} from '../services/hub-ddt-automation/stock-admin.mjs';
import {buildBalances,mutationDeltas,PROTOCOL,BALANCES} from '../services/hub-ddt-automation/stock-core.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const encode=v=>v?.toDate&&Number.isInteger(v.seconds)?{$firestoreTimestamp:[v.seconds,v.nanoseconds]}:Array.isArray(v)?v.map(encode):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,encode(x)])):v;
export function assertStockCoherent(data){
 const calculated=buildBalances(data),stored=new Map(data.hubStockBalances.map(x=>[x.id,x]));
 for(const id of new Set([...calculated.keys(),...stored.keys()]))assert.equal(stored.get(id)?.quantityMilli||0,calculated.get(id)?.quantityMilli||0,'Stock/ledger mismatch: '+id);
 return stored;
}
export async function reconcileHistory(db,{apply=false,beforeCommit}={}){
 if(apply&&!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Historical stock repair retired: owner requested unchanged inventory on 2026-12-07');
 const org=db.doc('orgs/generalcopper'),names=['daneaDdtCompleted','inventoryMovements','finishedInventoryMovements','hubStockBalances'];
 const snapshot=await db.runTransaction(async tx=>{
  const snaps={},data={};for(const name of names){const s=await tx.get(org.collection(name));snaps[name]=s.docs;data[name]=s.docs.map(d=>({id:d.id,...d.data()}));}
  const protocol=await tx.get(db.doc(PROTOCOL));assert(protocol.data()?.enabled&&protocol.data()?.ready&&protocol.data()?.workerOwnsDdt);return {snaps,data,protocol};
 },{readOnly:true});
 const {data,snaps}=snapshot,stored=assertStockCoherent(data),plans=planReconciliation(data);
 if(!plans.length)return {alreadyReconciled:true,documents:KEYS.length,stockCoherent:true};
 assert.equal(plans.length,6,'Partial prior reconciliation requires inspection');
 const deletions=plans.flatMap(p=>p.deletions),allSnaps=new Map(Object.values(snaps).flat().map(d=>[d.ref.path,d]));
 const affected=snaps.daneaDdtCompleted.filter(d=>KEYS.includes(d.data().key));
 const linked=[...snaps.inventoryMovements,...snaps.finishedInventoryMovements].filter(d=>KEYS.includes(d.data().daneaDdtKey));
 const changes=deletions.map(x=>({ledger:x.ledger,before:allSnaps.get(org.path+'/'+x.ledger+'/'+x.id).data(),after:null})),deltas=mutationDeltas(changes);
 const expectations=[...deltas.values()].map(d=>({...d,quantity:(stored.get(d.id)?.quantityMilli||0)/1000}));
 const balanceSnaps=[...deltas.keys()].map(id=>allSnaps.get(BALANCES+'/'+id));assert(balanceSnaps.every(Boolean));
 const originals=[...affected,...linked,...balanceSnaps,snapshot.protocol],at=new Date().toISOString();
 const record=d=>({path:d.ref.path,updateTime:encode(d.updateTime),data:encode(d.data())});
 const fingerprint=sha(JSON.stringify(originals.map(record))),operation='certain_'+fingerprint,backup=org.collection('hubDdtReconciliations').doc(operation);
 const payload=JSON.stringify({schema:1,at,kind:'2026-12-07-certain-ledger-repair',documents:originals.map(record),plans});assert(Buffer.byteLength(payload)<700000);const digest=sha(payload);
 const stockDeltas=[...deltas.values()].filter(d=>d.scope==='warehouse').map(d=>({ledger:d.ledger,code:d.code,warehouse:d.warehouse,quantity:d.deltaMilli/1000}));
 const proof={at,operation,documents:plans.map(p=>({key:p.key,action:p.action,duplicateMovements:p.deletions.length})),removedDuplicates:deletions.length,stockDeltas,backup:{path:backup.path,sha256:digest},unchangedMissingHistoryDocuments:29,applied:false};
 if(!apply)return proof;
 if(beforeCommit)await beforeCommit({plans});
 await db.runTransaction(async tx=>{
  const current=await tx.getAll(...affected.map(d=>d.ref),...linked.map(d=>d.ref),backup);
  for(let i=0;i<affected.length+linked.length;i++)assert(current[i].updateTime?.isEqual([...affected,...linked][i].updateTime),'Historical document changed while preparing repair');
  assert(!current.at(-1).exists,'Reconciliation identity already exists');
  for(const p of plans)for(const d of p.deletions){
   const field=d.ledger==='inventoryMovements'?'movementIds':'finishedMovementIds';assert.equal((await tx.get(org.collection('daneaDdtCompleted').where(field,'array-contains',d.id))).size,0,'Movement acquired a completion reference');
  }
  // Query each DDT's current movement set as well as the known documents.
  for(const key of KEYS)for(const ledger of ['inventoryMovements','finishedInventoryMovements']){
   const currentIds=(await tx.get(org.collection(ledger).where('daneaDdtKey','==',key))).docs.map(d=>d.id).sort();
   assert.deepEqual(currentIds,data[ledger].filter(m=>m.daneaDdtKey===key).map(m=>m.id).sort(),'DDT movement set changed');
  }
  const operations=[{kind:'set',ref:backup,data:{schema:1,kind:'2026-12-07-certain-ledger-repair',createdAt:at,sha256:digest,payload,keys:KEYS,removedDuplicates:deletions.length,stockDeltas}}];
  for(const p of plans)operations.push({kind:'update',ref:org.collection('daneaDdtCompleted').doc(p.documentId),data:{...(p.action==='align-renamed-component'?{allocations:p.allocations}:{}),historicalReconciliation:{version:1,kind:'2026-12-07-certain-ledger-repair',at,operation,action:p.action,backup:{path:backup.path,sha256:digest}}}});
  for(const d of deletions)operations.push({kind:'delete',ref:org.collection(d.ledger).doc(d.id)});
  await applyGuarded(tx,db,operations,expectations,new Map(linked.map(d=>[d.ref.path,d])));
 });
 const persisted=(await backup.get()).data();assert.equal(sha(persisted.payload),digest);assert.deepEqual(persisted.stockDeltas,stockDeltas);
 const verified=await db.runTransaction(async tx=>{const result={};for(const name of names)result[name]=(await tx.get(org.collection(name))).docs.map(d=>({id:d.id,...d.data()}));return result;},{readOnly:true});
 assertStockCoherent(verified);assert.equal(planReconciliation(verified).length,0);
 for(const d of deletions)assert(!verified[d.ledger].some(m=>m.id===d.id));
 for(const doc of data.daneaDdtCompleted.filter(d=>!KEYS.includes(d.key)))assert.deepEqual(verified.daneaDdtCompleted.find(d=>d.id===doc.id),doc,'Unrelated completed DDT changed');
 return {...proof,applied:true,stockCoherent:true,unrelatedCompletedDocumentsUnchanged:true};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.env.FIRESTORE_EMULATOR_HOST)throw Error('Live reconciliation entry point must not target an emulator');
 const {app,db}=openDdtAdminSession();try{
  const result=await reconcileHistory(db,{apply:process.argv.includes('--apply')});await fs.mkdir('ddt-reconciliation-proof',{recursive:true});await fs.writeFile('ddt-reconciliation-proof/'+(result.applied?'activation':'plan')+'.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
 }finally{await db.terminate();await deleteApp(app);}
}
