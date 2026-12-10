import fs from 'node:fs/promises';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';
import {deleteApp} from 'firebase-admin/app';import {FieldValue} from 'firebase-admin/firestore';import {openDdtAdminSession} from './ddt-admin-session.mjs';import {exactCatalogMatches} from '../services/hub-ddt-automation/catalog-match.mjs';
const sha='5438f3e15bfac022fe31ff778b8c8cab769bb068',revision='hub-ddt-automation-catalog-'+sha.slice(0,10),key='1583__2026-12-10';
const {app,db}=openDdtAdminSession(),org=db.doc('orgs/generalcopper'),control=org.collection('hubDdtAutomation').doc('main');
try{
 const token=execFileSync('gcloud',['auth','print-access-token','--account='+process.env.GC_DDT_GCLOUD_ACCOUNT],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();const response=await fetch('https://run.googleapis.com/v2/projects/tabellone-produzione-liv-e313e/locations/europe-west8/services/hub-ddt-automation',{headers:{Authorization:'Bearer '+token}});assert(response.ok);const service=await response.json();assert(service.latestReadyRevision.endsWith('/'+revision));assert.equal(service.trafficStatuses.filter(t=>t.revision===revision).reduce((n,t)=>n+t.percent,0),100);
 const planned=JSON.parse(await fs.readFile('docs/releases/hub-ddt-stability-2026-12-10/planning.json','utf8')),backup=org.collection('hubDdtConfigurationBackups').doc('catalog-match-'+sha.slice(0,12));
 const result=await db.runTransaction(async tx=>{
  const [config,cache,done,saved]=await tx.getAll(control,org.collection('daneaDdts').doc(key),org.collection('daneaDdtCompleted').doc(key),backup),cfg=config.data();
  if(cfg.catalogAutoMatch?.enabled&&cfg.catalogAutoMatch.sourceSha===sha&&saved.exists)return {alreadyActive:true,backup:backup.path};
  assert(cfg.autoEnabled&&cfg.stockSafetyValidated&&cfg.workerOwnsDdt&&cfg.importEnabled);assert(!done.exists);assert.equal(cache.data().xmlHash,planned.xmlHash);assert(!saved.exists);
  const ctx={};for(const col of ['finishedProducts','finishedProductCategories','products']){const snap=await tx.get(org.collection(col));ctx[col]=snap.docs.map(d=>({id:d.id,...d.data()}));}
  const r=exactCatalogMatches(cache.data(),ctx);assert.equal(r.matches.length,1);assert.equal(r.unmatched.length,0);assert.equal(r.matches[0].definitionHash,planned.match.definitionHash);assert.equal(r.matches[0].descriptionHash,planned.match.descriptionHash);
  tx.create(backup,{version:1,action:'enable-exact-catalog-matching',previousControl:cfg,sourceSha:sha,key,createdAt:FieldValue.serverTimestamp()});
  tx.set(control,{catalogAutoMatch:{enabled:true,version:1,mode:'exact-description-unit',sourceSha:sha,activatedBy:'owner-stability-request-2026-12-10',activatedAt:FieldValue.serverTimestamp(),backupPath:backup.path}},{merge:true});
  return {alreadyActive:false,backup:backup.path};
 });
 const proof={at:new Date().toISOString(),revision,sourceSha:sha,mode:'exact-description-unit',activated:true,...result,inventoryWrites:0,productWrites:0};await fs.writeFile('docs/releases/hub-ddt-stability-2026-12-10/activation.json',JSON.stringify(proof,null,2));console.log(JSON.stringify(proof));
}finally{await db.terminate();await deleteApp(app);}
