/* Activate only inspected product counting policies; back up each atomic batch. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {deleteApp} from 'firebase-admin/app';
import {openDdtAdminSession} from './ddt-admin-session.mjs';
import {historicalPolicies} from './ddt-historical-policy-plan.mjs';
import {sourceRecent} from '../services/hub-ddt-automation/store.mjs';
const {app,db}=openDdtAdminSession(),org=db.doc('orgs/generalcopper'),out='ddt-piece-proof';
const sha=x=>createHash('sha256').update(x).digest('hex');
const read=async n=>(await org.collection(n).get()).docs;
try{
 const audit=JSON.parse(await fs.readFile(out+'/historical-rules-audit.json','utf8')),replay=JSON.parse(await fs.readFile(out+'/historical-replay.json','utf8'));
 assert.equal(audit.profiles.length,553);assert.equal(replay.failures.length,0);assert.equal(replay.historicalCodes,553);assert(replay.recordedMatched>=1447);
 const token=execFileSync('gcloud',['auth','print-access-token','--account='+process.env.GC_DDT_GCLOUD_ACCOUNT],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 const response=await fetch('https://run.googleapis.com/v2/projects/tabellone-produzione-liv-e313e/locations/europe-west8/services/hub-ddt-automation',{headers:{Authorization:'Bearer '+token}});assert(response.ok);const service=await response.json();
 assert.equal(service.latestReadyRevision.split('/').at(-1),'hub-ddt-automation-history-26c437d541');
 assert.equal(service.trafficStatuses.filter(t=>t.revision==='hub-ddt-automation-history-26c437d541').reduce((s,t)=>s+(t.percent||0),0),100);
 const [products,categories,doneBefore,movementsBefore,finishedBefore]=await Promise.all(['finishedProducts','finishedProductCategories','daneaDdtCompleted','inventoryMovements','finishedInventoryMovements'].map(read));
 const context={finishedProducts:products.map(d=>({id:d.id,...d.data()})),finishedProductCategories:categories.map(d=>({id:d.id,...d.data()}))};
 const approvedAt=new Date().toISOString(),changes=historicalPolicies(context,audit,{approvedAt}),byId=new Map(products.map(d=>[d.id,d]));assert.equal(changes.length,539);
 const source=await fetch('https://tabellone-produzione-liv-e313e.firebaseapp.com/hub_app.js');assert(source.ok);assert.equal(sha(await source.text()),audit.summary.sourceSha,'Legacy source changed');
 const control=org.collection('hubDdtAutomation').doc('main'),backups=[];
 for(let offset=0;offset<changes.length;offset+=80){
  const chunk=changes.slice(offset,offset+80),originals=chunk.map(c=>byId.get(c.id));
  const payload=JSON.stringify({at:approvedAt,purpose:'Restore owner-confirmed historical DDT counting',sourceSha:audit.summary.sourceSha,documents:[...originals,...categories].map(d=>({path:d.ref.path,updateTime:d.updateTime.toDate().toISOString(),data:d.data()}))});
  assert(Buffer.byteLength(payload)<700000);const digest=sha(payload),backup=org.collection('hubDdtConfigurationBackups').doc('historical_'+digest);
  for(const c of chunk)c.policy.backup={firestorePath:backup.path,sha256:digest};
  await db.runTransaction(async tx=>{
   const current=await tx.getAll(...originals.map(d=>d.ref),...categories.map(d=>d.ref),backup,control);
   for(let i=0;i<originals.length+categories.length;i++)assert(current[i].updateTime.isEqual([...originals,...categories][i].updateTime),'Concurrent product or BOM change');
   assert(!current.at(-2).exists);const cfg=current.at(-1).data();assert(cfg.autoEnabled&&cfg.importEnabled&&cfg.workerOwnsDdt&&cfg.stockSafetyValidated&&sourceRecent(cfg.source)&&!cfg.lastError);
   tx.create(backup,{createdAt:approvedAt,purpose:'Before historical DDT consumption policies',sha256:digest,payload});
   for(const c of chunk)tx.update(byId.get(c.id).ref,{ddtConsumption:c.policy});
  });
  assert.equal(sha((await backup.get()).data().payload),digest);
  for(const [i,d]of (await db.getAll(...originals.map(d=>d.ref))).entries()){
   const actual=d.data();assert.deepEqual(actual.ddtConsumption,chunk[i].policy);delete actual.ddtConsumption;assert.deepEqual(actual,originals[i].data());
  }
  backups.push({path:backup.path,sha256:digest,codes:chunk.map(c=>c.code)});console.log(JSON.stringify({configured:Math.min(offset+80,changes.length),total:changes.length}));
 }
 // Verify every pre-existing historical record and movement remains unchanged.
 for(const [name,before]of [['daneaDdtCompleted',doneBefore],['inventoryMovements',movementsBefore],['finishedInventoryMovements',finishedBefore]]){
  const after=new Map((await read(name)).map(d=>[d.id,d]));for(const d of before)assert(after.get(d.id)?.updateTime.isEqual(d.updateTime),'Historical document changed: '+name+'/'+d.id);
 }
 const configured=(await read('finishedProducts')).filter(d=>audit.profiles.some(p=>p.productId===d.id));assert.equal(configured.length,553);assert.equal(configured.filter(d=>d.data().ddtConsumption?.version===2).length,539);assert.equal(configured.filter(d=>d.data().ddtConsumption?.version===1).length,14);
 const proof={at:new Date().toISOString(),coveredCodes:553,historicalCountingPolicies:539,confirmedPiecePolicies:14,backups,historicalRewrites:0,inventoryWrites:0,allPreviousRecordsAndMovementsUnchanged:true,sourceSha:audit.summary.sourceSha,revision:service.latestReadyRevision};
 await fs.writeFile(out+'/historical-activation.json',JSON.stringify(proof,null,2));console.log(JSON.stringify({activation:{...proof,backups:backups.map(b=>({path:b.path,codes:b.codes.length}))}}));
}finally{await db.terminate();await deleteApp(app);}
