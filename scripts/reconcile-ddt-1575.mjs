import fs from 'node:fs/promises';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';
import {deleteApp} from 'firebase-admin/app';import {openDdtAdminSession} from './ddt-admin-session.mjs';import {HubStore} from '../services/hub-ddt-automation/store.mjs';
import {reconcileMissingComponents} from '../services/hub-ddt-automation/reconcile-components.mjs';import {digest} from '../services/hub-ddt-automation/planner.mjs';import {loadPlanningContext} from '../services/hub-ddt-automation/stock-admin.mjs';
const key='1575__2026-12-04',out='docs/releases/hub-ddt-catalogue-2026-12-10',apply=process.argv.includes('--apply'),sourceSha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const {app,db}=openDdtAdminSession(),store=new HubStore(db),cols=['daneaDdtCompleted','inventoryMovements','finishedInventoryMovements','hubDdtOperations','finishedProducts','finishedProductCategories','products','categories','hubDdtState'];
const snapshot=async()=>{const r={};for(const c of cols){const s=await store.col(c).get();r[c]=s.docs.map(d=>({id:d.id,...d.data()}));}return r;};
try{
 const before=await snapshot(),old=before.daneaDdtCompleted.find(d=>d.key===key);assert(old);assert.equal(old.operationId,'ead0de02ec87ae7fca817fdb301ad5574773ac9fb7b9398abb0e9b6a505f74f7');
 const ddt=(await store.col('daneaDdts').doc(key).get()).data();assert(ddt.rows.some(r=>r.code==='1053'&&r.qty===240));
 const other=before.finishedInventoryMovements.filter(m=>m.docNum==='PROD-2026-12-04-145759');assert.equal(other.length,1);assert.equal(other[0].code,'cuport1');assert(!ddt.rows.some(r=>r.code==='cuport1'));
 const spec={key,expectedXmlHash:old.xmlHash,expectedOperationId:old.operationId,expectedDelta:{ST0090B03BI01E:240,'201D50SPEBISF':240}};
 const planned=await reconcileMissingComponents(store,spec,{sourceSha});assert(planned.ok);await fs.writeFile(out+'/previous-ddt-correction-plan.json',JSON.stringify({at:new Date().toISOString(),...planned,spec,manualProductionVerifiedDifferentCode:true},null,2));
 if(!apply){console.log(JSON.stringify(planned,null,2));}else{
  assert(!planned.alreadyReconciled,'Already corrected; inspect receipt before repeating execution');
  const result=await reconcileMissingComponents(store,spec,{sourceSha,dryRun:false});assert(result.ok&&!result.alreadyReconciled);
  assert.equal((await reconcileMissingComponents(store,spec,{sourceSha,dryRun:false})).alreadyReconciled,true);
  const after=await snapshot(),changed=[];
  for(const c of cols){const map=new Map(after[c].map(r=>[r.id,digest(r)]));for(const row of before[c])if(map.get(row.id)!==digest(row))changed.push([c,row.id]);}
  assert.deepEqual(changed,[['daneaDdtCompleted',key],['hubDdtOperations',old.operationId]]);
  const added=after.inventoryMovements.filter(m=>!before.inventoryMovements.some(p=>p.id===m.id));assert.equal(added.length,2);assert(added.every(m=>m.daneaDdtKey===key&&m.reconciliationId===result.repairId&&m.qty===240));
  const corrected=after.daneaDdtCompleted.find(d=>d.key===key);assert.equal(corrected.movementIds.length,old.movementIds.length+2);assert(corrected.movementIds.every(id=>after.inventoryMovements.some(m=>m.id===id)));
  const cfg=(await store.control.get()).data(),states=after.hubDdtState.filter(s=>['pending','blocked','review','reopened'].includes(s.status));assert.equal(states.length,0);
  const context=await db.runTransaction(tx=>loadPlanningContext(tx,db,store.org),{readOnly:true}),sum=rows=>rows.reduce((n,m)=>n+(m.type==='OUT'?-1:1)*Number(m.qty),0),balances=[];
  for(const code of Object.keys(spec.expectedDelta)){const ledger=sum(after.inventoryMovements.filter(m=>m.code.toLowerCase()===code.toLowerCase())),balance=sum(context.inventoryMovements.filter(m=>m.code.toLowerCase()===code.toLowerCase()));assert.equal(ledger,balance);balances.push({code,ledger,balance});}
  const proof={at:new Date().toISOString(),...result,sourceSha,onlyChangedExistingRecords:changed,allPreviousLedgerEntriesUnchanged:true,otherCompletedDocumentsUnchanged:true,historicalAcknowledgementsUnchanged:true,repeatNoDuplicate:true,originalMovementCount:old.movementIds.length,finalMovementCount:corrected.movementIds.length,added:added.map(m=>({id:m.id,code:m.code,qty:m.qty,warehouse:m.warehouse})),pending:0,balances,lastError:cfg.lastError};
  await fs.writeFile(out+'/previous-ddt-correction.json',JSON.stringify(proof,null,2));console.log(JSON.stringify(proof,null,2));
 }
}finally{await db.terminate();await deleteApp(app);}
