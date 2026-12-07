/* Extend the verified 5 L piece rule to the explicitly inspected finished-product codes.
   Configuration only: inventory is written exclusively by the existing scheduled worker. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {Storage} from '@google-cloud/storage';
import {plan} from '../services/hub-ddt-automation/planner.mjs';
import {bomSignature} from '../services/hub-ddt-automation/consumption-policy.mjs';
import {loadPlanningContext} from '../services/hub-ddt-automation/stock-admin.mjs';
const PROJECT='tabellone-produzione-liv-e313e',KEY='1577__2026-12-07',HASH='1856829321';
const CATEGORY='tanica_5_kg',BOM='de01a06e0740e74749ba6a24667239b08538aeb690efbc08162c4847799ab253';
const CODES=['MC-VF19-HNP8','T0-99LV-KY56','Z0-TTHP-C66I','PQ-JW6N-PLGS','LY-SPL6-D7GC','NQ-XPXE-I9ZD','CA-7ZGE-10GH','3B-UVRR-6WJR','CAOFLOW5LT','ZEOFLOW5L','neem5bionee','CC-2MYL-CX9E','WK-GHZT-KBX3','WO-SG25-B6GO'];
const COMPONENTS=[{code:'S63570017',qty:.25,uom:'pz',rounding:'ceil'},{code:'05020067',qty:1,uom:'pz',rounding:'exact'},{code:'61210068',qty:1,uom:'pz',rounding:'exact'}];
const norm=x=>String(x||'').trim().toLowerCase(),sha=x=>createHash('sha256').update(x).digest('hex');
const app=initializeApp({projectId:PROJECT}),db=getFirestore(app),org=db.doc('orgs/generalcopper');
const out='ddt-piece-proof';await fs.mkdir(out,{recursive:true});
if(process.env.FIRESTORE_EMULATOR_HOST)throw Error('Live configuration cannot run on emulator');
try{
 const snapshot=await db.runTransaction(async tx=>{
  const context=await loadPlanningContext(tx,db,org);
  const refs=[org.collection('finishedProductCategories').doc(CATEGORY),org.collection('daneaDdts').doc(KEY),org.collection('daneaDdtCompleted').doc('1576__2026-12-07'),org.collection('hubDdtAutomation').doc('main'),...context.finishedProducts.filter(p=>CODES.includes(p.code)).map(p=>org.collection('finishedProducts').doc(p.id))];
  const documents=await tx.getAll(...refs),ddts=await tx.get(org.collection('daneaDdts'));
  return {context,documents,ddts:ddts.docs.map(d=>d.data())};
 },{readOnly:true});
 const {context,documents}=snapshot,category=documents[0].data(),ddt=documents[1].data(),previous=documents[2].data(),control=documents[3].data();
 assert.equal(bomSignature(category.bom),BOM);assert.equal(ddt.xmlHash,HASH);assert.equal(ddt.key,KEY);
 assert.deepEqual(ddt.rows.map(r=>[r.code,r.qty,r.uom]),[['PQ-JW6N-PLGS',30,'pz']]);
 assert(previous?.operationId&&previous.movementIds.length===3,'Previous DDT must remain completed');
 assert(control.autoEnabled&&control.importEnabled&&control.workerOwnsDdt&&control.stockSafetyValidated);
 assert(Date.now()-Date.parse(control.source.exportedAt)<90*60*1000,'Danea source stale');
 const selected=context.finishedProducts.filter(p=>CODES.includes(p.code));assert.equal(selected.length,CODES.length);
 const reference=selected.find(p=>p.code==='Z0-TTHP-C66I').ddtConsumption;
 assert(reference.approved&&reference.sourceBomHash===BOM&&reference.inputUom==='pz');assert.deepEqual(reference.components,COMPONENTS);
 const changes=[];
 for(const p of selected){
  assert.equal(p.categoryKey,CATEGORY);assert.equal(norm(p.uom),'pz');assert(!p.components?.length&&!p.bom?.length&&!p.distintaBase?.length);
  if(p.ddtConsumption){assert.equal(p.ddtConsumption.sourceBomHash,BOM);assert.equal(p.ddtConsumption.approved,true);assert.deepEqual(p.ddtConsumption.components,COMPONENTS);continue;}
  changes.push(p);
 }
 const at=new Date().toISOString();
 const policy={version:1,approved:true,approvedBy:'ludovico-owner-confirmation',approvedAt:at,approvalReference:'2026-12-07: estendere lo scarico automatico DDT 1577 e successivi equivalenti; consumi 5 L confermati con DDT 1576',inputUom:'pz',categoryKey:CATEGORY,sourceBomHash:BOM,components:COMPONENTS};
 const changed=new Set(changes.map(p=>p.code));
 const proposed={...context,finishedProducts:context.finishedProducts.map(p=>changed.has(p.code)?{...p,ddtConsumption:policy}:p)};
 let scenarios=0,unaffectedPlans=0,affectedHistoricalPlans=0;
 for(const p of selected)for(const quantity of [1,3,4,5,30,31,32]){
  const result=plan({...ddt,rows:[{code:p.code,qty:quantity,uom:'pz'}]},proposed);assert.equal(result.ok,true,JSON.stringify({code:p.code,quantity,reason:result.reason}));
  assert.deepEqual(Object.fromEntries(result.allocations.map(a=>[a.code,a.qty])),{S63570017:Math.ceil(quantity/4),'05020067':quantity,'61210068':quantity});
  const split=plan({...ddt,rows:[{code:p.code,qty:1,uom:'pz'},{code:p.code,qty:quantity-1,uom:'pz'}]},proposed);assert.deepEqual(split.allocations,result.allocations);scenarios++;
 }
 for(const old of snapshot.ddts){
  const before=plan(old,context),after=plan(old,proposed);
  if(!old.rows.some(r=>changed.has(r.code))){assert.deepEqual(after,before);unaffectedPlans++;}else affectedHistoricalPlans++;
 }
 const target=plan(ddt,proposed);assert.equal(target.ok,true);assert.equal(target.movements.length,3);
 const summary={at,target:KEY,selectedCodes:CODES,configuredBefore:selected.length-changes.length,configurationChanges:changes.map(p=>p.code),simulatedQuantityScenarios:scenarios,unaffectedPlans,affectedHistoricalPlans,historicalRewrites:0,expectedAllocations:target.allocations.map(a=>({code:a.code,qty:a.qty})),excludedAmbiguousCode:'61210024'};
 await fs.writeFile(out+'/plan.json',JSON.stringify(summary,null,2));console.log(JSON.stringify({plan:summary}));
 if(process.argv.includes('--apply')&&changes.length){
  const backupBody=Buffer.from(JSON.stringify({at,purpose:'DDT 1577 and equivalent 5 L piece products',documents:documents.map(s=>({path:s.ref.path,updateTime:s.updateTime.toDate().toISOString(),data:s.data()})),proposedPolicy:policy}));
  const digest=sha(backupBody),bucket='hub-inventario-backups-537555699968',object='recovery/2026-12-07-ddt-1577/'+digest+'.json';
  const file=new Storage({projectId:PROJECT}).bucket(bucket).file(object);
  await file.save(backupBody,{resumable:false,preconditionOpts:{ifGenerationMatch:0},metadata:{contentType:'application/json'}});
  const [metadata]=await file.getMetadata(),[readback]=await file.download();assert.equal(sha(readback),digest);
  policy.backup={bucket,object,generation:metadata.generation,sha256:digest};
  await db.runTransaction(async tx=>{
   const current=await tx.getAll(...documents.map(s=>s.ref));
   for(let i=0;i<documents.length;i++){
    // The control heartbeat can advance; its safety settings must remain enabled.
    if(i===3){const c=current[i].data();assert(c.autoEnabled&&c.importEnabled&&c.workerOwnsDdt&&c.stockSafetyValidated);continue;}
    assert(current[i].updateTime.isEqual(documents[i].updateTime),'Concurrent configuration or DDT change');
   }
   for(const p of changes)tx.update(org.collection('finishedProducts').doc(p.id),{ddtConsumption:policy});
  });
  const written=await db.getAll(...changes.map(p=>org.collection('finishedProducts').doc(p.id)));
  for(let i=0;i<written.length;i++){const actual=written[i].data();assert.deepEqual(actual.ddtConsumption,policy);const {id,...before}=changes[i];delete actual.ddtConsumption;assert.deepEqual(actual,before);}
  assert.deepEqual((await documents[0].ref.get()).data(),category);assert.deepEqual((await documents[2].ref.get()).data(),previous);
  const proof={at:new Date().toISOString(),changedCodes:changes.map(p=>p.code),totalCoveredCodes:CODES.length,backup:policy.backup,categoryChanged:false,inventoryWrites:0,previous1576Unchanged:true,recovery:'normal scheduled worker retries blocked documents automatically'};
  await fs.writeFile(out+'/activation.json',JSON.stringify(proof,null,2));console.log(JSON.stringify({activation:proof}));
 }
}finally{await db.terminate();await deleteApp(app);}
