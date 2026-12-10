import assert from 'node:assert/strict';import {FieldValue} from 'firebase-admin/firestore';
import {digest,plan,norm} from './planner.mjs';import {assertProtocol,loadPlanningContext,applyGuarded} from './stock-admin.mjs';import {sourceRecent} from './store.mjs';
const totals=items=>{const out={};for(const x of items){const k=norm(x.code);out[k]=(out[k]||0)+Number(x.qty);}return Object.fromEntries(Object.entries(out).sort());};
const stamp=()=>FieldValue.serverTimestamp(),set=(ref,data,merge=false)=>({kind:'set',ref,data,...(merge?{options:{merge:true}}:{})});
// Explicit maintenance only. Never called by the automatic scheduler or for historical acknowledgements.
export async function reconcileMissingComponents(store,spec,{sourceSha,actor='authorized-ddt-reconciliation',dryRun=true}={}){
 assert(sourceSha);assert(spec.key&&spec.expectedOperationId&&spec.expectedXmlHash);assert(Object.keys(spec.expectedDelta).length>0);
 const expected=totals(Object.entries(spec.expectedDelta).map(([code,qty])=>({code,qty})));assert(Object.values(expected).every(q=>Number.isSafeInteger(q)&&q>0));
 const repairId='components_'+digest([spec.key,spec.expectedOperationId,expected]),id=encodeURIComponent(spec.key),repairRef=store.col('hubDdtReconciliations').doc(repairId),backupRef=store.col('hubDdtConfigurationBackups').doc(repairId);
 return store.db.runTransaction(async tx=>{
  const [config,cache,done,state,repair,backup]=await tx.getAll(store.control,store.col('daneaDdts').doc(id),store.col('daneaDdtCompleted').doc(id),store.col('hubDdtState').doc(id),repairRef,backupRef);
  const cfg=config.data(),ddt=cache.data(),prior=done.data();
  assert(done.exists&&cache.exists&&state.data()?.status==='completed','Completed current DDT required');assert(!state.data().historyAcknowledgement,'Acknowledged history is excluded');
  assert.equal(prior.operationId,spec.expectedOperationId);assert.equal(ddt.xmlHash,spec.expectedXmlHash);assert.equal(prior.xmlHash,spec.expectedXmlHash);assert(prior.autoDischarge);
  if(repair.exists){assert(prior.reconciliations?.some(r=>r.id===repairId));return {ok:true,alreadyReconciled:true,key:spec.key,repairId};}
  assert(!backup.exists);assert(cfg.importEnabled&&cfg.workerOwnsDdt&&cfg.stockSafetyValidated&&sourceRecent(cfg.source));assert(cfg.cutoverDate&&ddt.date>=cfg.cutoverDate,'Pre-cutover documents are excluded');
  await assertProtocol(tx,store.db);const ctx=await loadPlanningContext(tx,store.db,store.org),planned=plan(ddt,ctx);assert(planned.ok,planned.reason);
  const old=totals(prior.allocations||[]),next=totals(planned.allocations),difference={};for(const code of new Set([...Object.keys(old),...Object.keys(next)])){const delta=(next[code]||0)-(old[code]||0);if(delta)difference[code]=delta;}
  assert.deepEqual(Object.fromEntries(Object.entries(difference).sort()),expected,'Calculated change differs from the reviewed omissions');
  const opRef=store.col('hubDdtOperations').doc(prior.operationId),op=await tx.get(opRef);assert(op.exists&&op.data().key===spec.key);assert.deepEqual(op.data().movementIds,prior.movementIds);
  assert.equal(new Set(prior.movementIds).size,prior.movementIds.length);const originals=await tx.getAll(...prior.movementIds.map(mid=>store.col('inventoryMovements').doc(mid)));
  assert(originals.every(s=>s.exists&&s.data().operationId===prior.operationId&&s.data().daneaDdtKey===spec.key&&s.data().type==='OUT'&&s.data().source==='DaneaXML'));
  assert.deepEqual(totals(originals.map(s=>s.data())),old,'Existing completion and movements disagree');
  for(const code of Object.keys(expected)){assert(!old[code],'Only wholly omitted components can be added');assert(ctx.products.some(p=>norm(p.code)===code)&&ctx.finishedProducts.some(p=>norm(p.code)===code),'Reviewed dual catalogue component required');}
  const additions=planned.movements.filter(m=>Object.hasOwn(expected,norm(m.data.code)));assert(additions.every(m=>m.collection==='inventoryMovements'));assert.deepEqual(totals(additions.map(m=>m.data)),expected);
  const newRefs=additions.map((m,i)=>store.col(m.collection).doc('ddt_'+digest([prior.operationId,repairId,i])));assert((await tx.getAll(...newRefs)).every(s=>!s.exists),'Reconciliation movements already present without receipt');
  const summary={ok:true,key:spec.key,repairId,delta:expected,movements:additions.length,originalMovementsUnchanged:originals.length,backupPath:backupRef.path};if(dryRun)return {...summary,dryRun:true};
  const at=new Date().toISOString(),entry={id:repairId,at,sourceSha,reason:'Restored BOM packaging omitted because the same codes are separately sellable'},movementIds=[...prior.movementIds,...newRefs.map(r=>r.id)];
  const writes=additions.map((m,i)=>set(newRefs[i],{...m.data,operationId:prior.operationId,reconciliationId:repairId,createdAt:stamp(),createdBy:actor,note:'Integrazione componenti omessi DDT '+ddt.number+' del '+ddt.date+'; distinta verificata, senza ripetere gli scarichi esistenti'}));
  writes.push(set(backupRef,{key:spec.key,sourceSha,previousCompleted:prior,previousOperation:op.data(),previousState:state.data(),createdAt:stamp()}));
  writes.push(set(store.col('daneaDdtCompleted').doc(id),{allocations:[...prior.allocations,...planned.allocations.filter(a=>Object.hasOwn(expected,norm(a.code)))],movementIds,reconciliations:[...(prior.reconciliations||[]),entry]},true));
  writes.push(set(opRef,{movementIds,reconciliations:[...(op.data().reconciliations||[]),entry]},true));
  writes.push(set(repairRef,{...summary,expectedXmlHash:spec.expectedXmlHash,originalOperationId:prior.operationId,sourceSha,actor,movementIds:newRefs.map(r=>r.id),createdAt:stamp()}));
  await applyGuarded(tx,store.db,writes);return {...summary,dryRun:false};
 });
}
