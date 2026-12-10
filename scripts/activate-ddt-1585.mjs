import fs from 'node:fs/promises';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';
import {deleteApp} from 'firebase-admin/app';import {FieldValue} from 'firebase-admin/firestore';
import {openDdtAdminSession} from './ddt-admin-session.mjs';import {loadPlanningContext,assertProtocol} from '../services/hub-ddt-automation/stock-admin.mjs';
import {plan} from '../services/hub-ddt-automation/planner.mjs';import {sourceRecent} from '../services/hub-ddt-automation/store.mjs';
import {key,expectedHash,categoryKey,proposals} from './plan-ddt-1585.mjs';
assert(process.argv.includes('--apply-owner-confirmed'),'Explicit owner-confirmed activation flag required');
const sourceSha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const release=JSON.parse(await fs.readFile('docs/releases/hub-ddt-catalogue-2026-12-10/runtime-deployment.json','utf8'));assert.equal(release.sourceSha,sourceSha);
const token=execFileSync('gcloud',['auth','print-access-token','--account='+process.env.GC_DDT_GCLOUD_ACCOUNT],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const response=await fetch('https://run.googleapis.com/v2/projects/tabellone-produzione-liv-e313e/locations/europe-west8/services/hub-ddt-automation',{headers:{Authorization:'Bearer '+token}});assert(response.ok);const service=await response.json();assert.equal(service.trafficStatuses.filter(t=>t.revision===release.revision).reduce((n,t)=>n+t.percent,0),100);
const {app,db}=openDdtAdminSession(),org=db.doc('orgs/generalcopper'),stamp=()=>FieldValue.serverTimestamp();
const approval='Owner confirmed both new codes use flacone 1kg/lt: 24 bottles, 24 caps and 2 twelve-piece packs on 2026-12-10';
try{
 const result=await db.runTransaction(async tx=>{
  const [control,cache,done,state]=await tx.getAll(org.collection('hubDdtAutomation').doc('main'),org.collection('daneaDdts').doc(key),org.collection('daneaDdtCompleted').doc(key),org.collection('hubDdtState').doc(key));
  const cfg=control.data();assert(cfg.importEnabled&&cfg.autoEnabled&&cfg.workerOwnsDdt&&cfg.stockSafetyValidated&&sourceRecent(cfg.source));assert(!done.exists);assert.equal(state.data()?.status,'blocked');assert(!state.data()?.historyAcknowledgement);assert.equal(cache.data().xmlHash,expectedHash);await assertProtocol(tx,db);
  const ctx=await loadPlanningContext(tx,db,org),items=proposals(cache.data(),ctx,{at:new Date().toISOString(),sourceSha,approval});
  assert(items.every(p=>!ctx.finishedProducts.some(x=>x.code.toLowerCase()===p.code.toLowerCase())),'A code already exists; stop instead of overwriting');
  const planned=plan(cache.data(),{...ctx,finishedProducts:[...ctx.finishedProducts,...items]});assert(planned.ok,planned.reason);
  const backupRef=org.collection('hubDdtConfigurationBackups').doc('catalogue-1585-'+sourceSha.slice(0,12));
  const refs=items.flatMap(p=>[org.collection('finishedProducts').doc(p.id),org.collection('hubDdtCatalogMatches').doc(p.id)]);
  const snaps=await tx.getAll(backupRef,...refs);assert(snaps.every(s=>!s.exists),'Activation already exists or concurrent record detected');
  tx.create(backupRef,{key,xmlHash:expectedHash,sourceSha,approval,previousProducts:items.map(p=>({id:p.id,code:p.code,existed:false})),category:ctx.finishedProductCategories.find(c=>(c.key||c.id)===categoryKey),createdAt:stamp()});
  for(const p of items){const {id,...product}=p;tx.create(org.collection('finishedProducts').doc(id),{...product,createdAt:stamp(),updatedAt:stamp(),createdBy:'owner-confirmed-ddt-recovery',updatedBy:'owner-confirmed-ddt-recovery'});tx.create(org.collection('hubDdtCatalogMatches').doc(id),{version:1,key,xmlHash:expectedHash,code:p.code,productId:id,categoryKey,mode:'owner-approved-category',sourceSha,approval,backupPath:backupRef.path,createdAt:stamp()});}
  return {key,sourceSha,codes:items.map(p=>p.code),backupPath:backupRef.path,inventoryWrites:0,plannedMovements:planned.movements.length,normalSchedulerWillComplete:true};
 });
 await fs.writeFile('docs/releases/hub-ddt-catalogue-2026-12-10/activation.json',JSON.stringify({at:new Date().toISOString(),...result},null,2));console.log(JSON.stringify(result));
}finally{await db.terminate();await deleteApp(app);}
