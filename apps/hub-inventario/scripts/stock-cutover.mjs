/** Explicit operator-run cutover. No schedule is created by this script. */
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {buildBalances,PROTOCOL,BALANCES} from '../services/ddt/stock-core.mjs';
const require=createRequire(new URL('../services/ddt/package.json',import.meta.url));
const {Firestore,FieldValue}=require('firebase-admin/firestore');
const {GoogleAuth,OAuth2Client}=require('google-auth-library');
let input='';for await(const chunk of process.stdin)input+=chunk;
const {token,action,folder,project='tabellone-produzione-liv-e313e'}=JSON.parse(input);input='';
if(project!=='tabellone-produzione-liv-e313e'||!['prepare','seed','activate','enable','verify'].includes(action))throw Error('Explicit project/action required');
const oauth=new OAuth2Client();oauth.setCredentials({access_token:token,expiry_date:Date.now()+3300000});
const db=new Firestore({projectId:project,auth:new GoogleAuth({projectId:project,authClient:oauth}),customHeaders:{'x-goog-user-project':project}}),org=db.doc('orgs/generalcopper'),control=org.collection('hubDdtAutomation').doc('main'),protocol=db.doc(PROTOCOL);
const names=['finishedProducts','finishedProductCategories','products','categories','inventoryMovements','finishedInventoryMovements','daneaDdts','daneaDdtCompleted'];
const stockNames=['inventoryMovements','finishedInventoryMovements'];
const immutableNames=[...stockNames,'daneaDdtCompleted'];
const file=name=>path.join(folder,name);
function canonical(value){
 if(value===null||typeof value!=='object')return value;
 if(typeof value.toMillis==='function'&&typeof value.seconds==='number')return {__firestoreType:'timestamp',seconds:value.seconds,nanoseconds:value.nanoseconds};
 if(Array.isArray(value))return value.map(canonical);
 return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
}
const digest=value=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
async function snapshot(tx,includeBalances=false){
 const result={};for(const name of names){const snap=await tx.get(org.collection(name));result[name]=snap.docs.map(x=>({id:x.id,data:x.data()}));}
 if(includeBalances){const snap=await tx.get(db.collection(BALANCES));result.hubStockBalances=snap.docs.map(x=>({id:x.id,data:x.data()}));}
 return result;
}
const contextOf=collections=>Object.fromEntries(names.map(name=>[name,collections[name].map(x=>({id:x.id,...x.data}))]));
const fingerprints=collections=>Object.fromEntries(names.map(name=>[name,Object.fromEntries(collections[name].map(x=>[x.id,digest(x.data)]).sort((a,b)=>a[0].localeCompare(b[0])))]));
function unchanged(before,after,selected=names){
 const current=fingerprints(after),differences=[];
 for(const name of selected)for(const [id,hash]of Object.entries(before[name]))if(current[name][id]!==hash)differences.push({collection:name,id,kind:current[name][id]?'changed':'missing'});
 return differences;
}
function verifyBalances(collections){
 const expected=buildBalances(contextOf(collections)),errors=[];
 for(const row of collections.hubStockBalances){
  const b=expected.get(row.id);
  if(row.data.quantityMilli!==(b?.quantityMilli||0)||(b&&row.data.key!==b.key))errors.push(row.id);
  expected.delete(row.id);
 }
 for(const id of expected.keys())errors.push(id);
 if(errors.length)throw Error('Balance reconciliation failed: '+errors.length+' differences');
 return {records:collections.hubStockBalances.length,negative:collections.hubStockBalances.filter(x=>x.data.quantityMilli<0).length};
}
function historicalIssues(collections){
 const ctx=contextOf(collections),raw=new Map(ctx.inventoryMovements.map(x=>[x.id,x])),pf=new Map(ctx.finishedInventoryMovements.map(x=>[x.id,x])),cache=new Map(ctx.daneaDdts.map(x=>[x.key,x])),out=[];
 for(const d of ctx.daneaDdtCompleted){
  const missing=[...(d.movementIds||[]).filter(id=>!raw.has(id)),...(d.finishedMovementIds||[]).filter(id=>!pf.has(id))];
  const reasons=[];if(missing.length)reasons.push('Riferimenti storici incompleti: '+missing.length+' movimenti non presenti. Scarico precedente conservato');
  if(cache.has(d.key)&&cache.get(d.key).xmlHash!==d.xmlHash)reasons.push('Documento già lavorato modificato alla fonte. Scarico precedente conservato');
  if(reasons.length)out.push({key:d.key,status:'review',reason:reasons.join('. '),historyIssue:reasons.join('. ')});
 }
 return out;
}
fs.mkdirSync(folder,{recursive:true,mode:0o700});
try{
 if(action==='prepare'){
  const state=(await protocol.get()).data();if(state?.enabled)throw Error('Protocol already active; preparation cannot overwrite its baseline');
  const collections=await db.runTransaction(tx=>snapshot(tx),{readOnly:true}),context=contextOf(collections),balances=[...buildBalances(context)].map(([id,data])=>({id,data}));
  const seed={schema:1,project,preparedAt:new Date().toISOString(),collections:canonical(collections),fingerprints:fingerprints(collections),balances,issues:historicalIssues(collections)};
  fs.writeFileSync(file('stock-seed.json'),JSON.stringify(seed),{mode:0o600});
  console.log(JSON.stringify({prepared:true,counts:Object.fromEntries(names.map(n=>[n,collections[n].length])),balances:balances.length,historicalIssues:seed.issues.length,bytes:fs.statSync(file('stock-seed.json')).size}));
 }else{
  const seed=JSON.parse(fs.readFileSync(file('stock-seed.json'))),backup=JSON.parse(fs.readFileSync(file('stock-backup.json')));
  const localHash=createHash('sha256').update(fs.readFileSync(file('stock-seed.json'))).digest('hex');
  if(!backup.verified||backup.sha256!==localHash||!backup.generation)throw Error('Verified cloud backup required');
  if(action==='seed'){
   if((await protocol.get()).data()?.enabled)throw Error('Protocol already enabled');
   const old=await db.collection(BALANCES).get(),desired=new Set(seed.balances.map(x=>x.id));
   const writes=[...seed.balances.map(x=>({ref:db.collection(BALANCES).doc(x.id),data:{...x.data,seedFingerprint:localHash}})),...old.docs.filter(x=>!desired.has(x.id)).map(x=>({ref:x.ref,remove:true})),...seed.issues.map(x=>({ref:org.collection('hubDdtState').doc(encodeURIComponent(x.key)),data:{...x,updatedAt:FieldValue.serverTimestamp()}}))];
   for(let i=0;i<writes.length;i+=300){const batch=db.batch();for(const w of writes.slice(i,i+300))w.remove?batch.delete(w.ref):batch.set(w.ref,w.data);await batch.commit();}
   await db.runTransaction(async tx=>{
    const p=(await tx.get(protocol)).data(),cfg=(await tx.get(control)).data();if(p?.enabled||cfg?.workerOwnsDdt)throw Error('Ownership already active');
    tx.set(protocol,{version:1,enabled:false,ready:false,workerOwnsDdt:false,revision:0,seedFingerprint:localHash,seededAt:FieldValue.serverTimestamp()});
    tx.set(control,{importEnabled:false,autoEnabled:false,workerOwnsDdt:false,stockSafetyValidated:false,baselineImported:false,cutoverDate:'2026-12-04',backup:{bucket:backup.bucket,object:backup.object,generation:backup.generation},updatedAt:FieldValue.serverTimestamp()},{merge:true});
   });
   console.log(JSON.stringify({seeded:true,balances:seed.balances.length,automaticDischargeEnabled:false}));
  }else if(action==='activate'){
   await db.runTransaction(async tx=>{
    const p=(await tx.get(protocol)).data(),cfg=(await tx.get(control)).data();if(p?.enabled||cfg?.workerOwnsDdt)throw Error('Ownership already active: inspect evidence instead of repeating');
    if(p?.seedFingerprint!==localHash)throw Error('Seed fingerprint mismatch');
    const current=await snapshot(tx,true),currentFingerprints=fingerprints(current);
    if(digest(currentFingerprints)!==digest(seed.fingerprints))throw Error('Inventory or DDT changed during preparation: recapture and reseed before activation');
    verifyBalances(current);
    tx.update(protocol,{enabled:true,ready:true,workerOwnsDdt:true,activatedAt:FieldValue.serverTimestamp()});
    tx.set(control,{importEnabled:true,workerOwnsDdt:true,stockSafetyValidated:true,autoEnabled:false,activatedAt:FieldValue.serverTimestamp()},{merge:true});
   });
   fs.writeFileSync(file('stock-ownership.json'),JSON.stringify({activatedAt:new Date().toISOString(),seedFingerprint:localHash,autoEnabled:false}));
   console.log(JSON.stringify({ownershipActive:true,automaticDischargeEnabled:false}));
  }else if(action==='enable'){
   await db.runTransaction(async tx=>{
    const cfg=(await tx.get(control)).data(),p=(await tx.get(protocol)).data();
    if(!p?.enabled||!p.ready||!p.workerOwnsDdt||!cfg?.baselineImported||!cfg.stockSafetyValidated||cfg.lastError)throw Error('Readiness checks incomplete');
    const time=Date.parse(cfg.source?.exportedAt);if(!Number.isFinite(time)||Date.now()-time>90*60*1000||time>Date.now()+300000)throw Error('Danea source not recent');
    const current=await snapshot(tx,true),differences=unchanged(seed.fingerprints,current,immutableNames);if(differences.length)throw Error('Historical records changed: review before enabling');verifyBalances(current);
    tx.update(control,{autoEnabled:true,enabledAt:FieldValue.serverTimestamp(),updatedBy:'authorized-cutover'});
   });
   fs.writeFileSync(file('stock-enabled.json'),JSON.stringify({enabledAt:new Date().toISOString(),seedFingerprint:localHash}));
   console.log(JSON.stringify({automaticDischargeEnabled:true}));
  }else{
   const current=await db.runTransaction(tx=>snapshot(tx,true),{readOnly:true}),differences=unchanged(seed.fingerprints,current,immutableNames),balances=verifyBalances(current);
   const extra=Object.fromEntries(immutableNames.map(n=>[n,current[n].filter(x=>!seed.fingerprints[n][x.id]).map(x=>({id:x.id,key:x.data.daneaDdtKey||x.data.key,operationId:x.data.operationId,source:x.data.source}))]));
   const cfg=(await control.get()).data(),report={at:new Date().toISOString(),historicalDifferences:differences,balances,extra,configuration:canonical(cfg)};
   fs.writeFileSync(file('stock-verification.json'),JSON.stringify(report,null,2));
   console.log(JSON.stringify({historicalDifferences:differences.length,balances,added:Object.fromEntries(immutableNames.map(n=>[n,extra[n].length])),autoEnabled:cfg?.autoEnabled,lastError:cfg?.lastError,source:cfg?.source,lastCycle:cfg?.lastCycle}));
   if(differences.length)throw Error('Historical preservation verification failed');
  }
 }
}finally{await db.terminate();}
