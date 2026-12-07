/* Metadata-only acknowledgement. No completed document, movement or balance writes. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {deleteApp} from 'firebase-admin/app';
import {openDdtAdminSession} from './ddt-admin-session.mjs';
import {assertStockCoherent} from './reconcile-ddt-history.mjs';
import {acceptedHistory} from '../services/hub-ddt-automation/store.mjs';
import H from '../sites/general-copper-centro-operativo/hub-metrics.js';
export const KEYS=JSON.parse(await fs.readFile(new URL('./ddt-history-ack-keys.json',import.meta.url)));
const ABSENT=new Set(['1454__2026-10-16','1455__2026-10-16','880__2026-06-08']);
const names=['inventoryMovements','finishedInventoryMovements','hubStockBalances','daneaDdtCompleted','hubDdtState','daneaDdts'];
const protectedNames=['inventoryMovements','finishedInventoryMovements','hubStockBalances','daneaDdtCompleted'];
const sha=x=>createHash('sha256').update(x).digest('hex');
const canonical=v=>v?.toDate&&Number.isInteger(v.seconds)?{$firestoreTimestamp:[v.seconds,v.nanoseconds]}:Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
async function snapshot(db){return db.runTransaction(async tx=>{
 const snapshots={};for(const name of names)snapshots[name]=(await tx.get(db.collection('orgs/generalcopper/'+name))).docs;
 const protocol=await tx.get(db.doc('orgs/generalcopper/hubStockProtocol/main'));
 const data=Object.fromEntries(names.map(n=>[n,snapshots[n].map(d=>({id:d.id,...d.data()}))]));
 assertStockCoherent(data);
 const stockHash=sha(JSON.stringify(canonical({...Object.fromEntries(protectedNames.map(n=>[n,snapshots[n].map(d=>({id:d.id,data:d.data()})).sort((a,b)=>a.id.localeCompare(b.id))])),protocol:protocol.data()})));
 const input=Object.fromEntries(H.COLLECTIONS.map(n=>[n,snapshots[n].map(d=>H.project(n,d.id,d.data()))]));
 const model=H.build(input,null);
 return {snapshots,protocol,stockHash,counts:model.counts,historical:model.operations.filter(o=>o.status==='historical').length};
},{readOnly:true});}
export async function acknowledgeHistory(db,{apply=false,keys=KEYS,beforeCommit}={}){
 assert(keys.length&&keys.every(k=>KEYS.includes(k))&&new Set(keys).size===keys.length);
 if(!process.env.FIRESTORE_EMULATOR_HOST)assert.equal(keys.length,39);
 const before=await snapshot(db),org=db.doc('orgs/generalcopper'),at=new Date().toISOString();
 const byKey=n=>new Map(before.snapshots[n].map(d=>[d.data().key,d]));
 const states=byKey('hubDdtState'),cached=byKey('daneaDdts'),done=byKey('daneaDdtCompleted');
 const rows=keys.map(key=>{
  const c=cached.get(key),h=done.get(key),s=states.get(key);
  assert(c?.exists&&h?.exists&&s?.exists,'Historical identity missing: '+key);
  assert.equal(c.id,encodeURIComponent(key));assert.equal(h.id,encodeURIComponent(key));assert.equal(s.id,encodeURIComponent(key));
  assert(key.slice(-10)<'2026-12-04');assert(typeof c.data().xmlHash==='string'&&c.data().xmlHash);assert(typeof h.data().xmlHash==='string'&&h.data().xmlHash);
  assert(['review','completed','historical'].includes(s.data().status),'Unexpected active state: '+key);
  const ack={version:1,approval:'owner-2026-12-07',key,sourceHash:c.data().xmlHash,completedHash:h.data().xmlHash,sourceAbsent:ABSENT.has(key),approvedAt:at,reason:'Storico riconosciuto dal titolare; conservare inventario e movimenti esistenti'};
  const state={...s.data(),key,status:'historical',reason:'',historyAcknowledgement:ack,updatedAt:at};
  assert(acceptedHistory(state,key,c.data().xmlHash,h.data(),{absent:ABSENT.has(key)}));
  return {key,c,h,s,state,already:acceptedHistory(s.data(),key,c.data().xmlHash,h.data(),{absent:ABSENT.has(key)})};
 });
 if(rows.every(r=>r.already))return {alreadyAcknowledged:true,documents:rows.length,stockHash:before.stockHash,counts:before.counts,historical:before.historical};
 assert(rows.every(r=>!r.already),'Partial acknowledgement requires review');
 const payload=JSON.stringify(canonical({at,approval:'owner-2026-12-07',stockHash:before.stockHash,states:rows.map(r=>({path:r.s.ref.path,before:r.s.data(),after:r.state}))}));
 assert(Buffer.byteLength(payload)<700000);const hash=sha(payload),backup=org.collection('hubDdtHistoryAcknowledgements').doc('owner_20261207_'+hash.slice(0,24));
 const result={at,documents:rows.length,keys,stockHash:before.stockHash,countsBefore:before.counts,backup:{path:backup.path,sha256:hash},inventoryWrites:0,completedDocumentWrites:0,applied:false};
 if(!apply)return result;
 if(beforeCommit)await beforeCommit();
 await db.runTransaction(async tx=>{
  const originals=rows.flatMap(r=>[r.c,r.h,r.s]);
  const current=await tx.getAll(...originals.map(d=>d.ref),before.protocol.ref,backup);
  for(let i=0;i<originals.length;i++)assert(current[i].updateTime?.isEqual(originals[i].updateTime),'Historical source/state changed concurrently');
  assert(current.at(-2).updateTime?.isEqual(before.protocol.updateTime),'Stock changed while preparing acknowledgement');
  assert(!current.at(-1).exists);
  tx.create(backup,{version:1,at,sha256:hash,payload,keys,inventoryWrites:0,completedDocumentWrites:0});
  for(const r of rows)tx.set(r.s.ref,r.state);
 });
 const after=await snapshot(db);assert.equal(after.stockHash,before.stockHash,'Concurrent stock change detected; acknowledgement itself only writes metadata');
 for(const r of rows){const s=after.snapshots.hubDdtState.find(d=>d.id===r.s.id);assert(acceptedHistory(s.data(),r.key,r.c.data().xmlHash,r.h.data(),{absent:ABSENT.has(r.key)}));}
 assert.equal(sha((await backup.get()).data().payload),hash);
 return {...result,applied:true,stockAndCompletedUnchanged:true,countsAfter:after.counts,historical:after.historical};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.env.FIRESTORE_EMULATOR_HOST)throw Error('Live entry point cannot target an emulator');
 const {app,db}=openDdtAdminSession();try{
  const result=await acknowledgeHistory(db,{apply:process.argv.includes('--apply')});await fs.mkdir('ddt-historical-ack-proof',{recursive:true});
  await fs.writeFile('ddt-historical-ack-proof/'+(result.applied?'activation':'preview')+'.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
 }finally{await db.terminate();await deleteApp(app);}
}
