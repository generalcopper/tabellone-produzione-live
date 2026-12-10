import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import {deleteApp} from 'firebase-admin/app';
import {openDdtAdminSession} from './ddt-admin-session.mjs';
import {loadPlanningContext} from '../services/hub-ddt-automation/stock-admin.mjs';
import {plan,digest,norm} from '../services/hub-ddt-automation/planner.mjs';
import {sharedAliasResolver,aliasKey,stockUnit} from '../services/hub-ddt-automation/shared-alias.mjs';
if(process.env.FIRESTORE_EMULATOR_HOST)throw Error('Live read must not use emulator');
const {app,db}=openDdtAdminSession(),org=db.doc('orgs/generalcopper'),target='1582__2026-12-10';
try{
 const ctx=await db.runTransaction(tx=>loadPlanningContext(tx,db,org),{readOnly:true});
 const [done,moves,finished,ops,states,ddt]=await Promise.all(['daneaDdtCompleted','inventoryMovements','finishedInventoryMovements','hubDdtOperations','hubDdtState','daneaDdts'].map(c=>org.collection(c).get()));
 const arr=s=>s.docs.map(d=>({id:d.id,...d.data()})),records=arr(done),ledger=arr(moves),finishedLedger=arr(finished),operations=arr(ops),allStates=arr(states);
 const byId=new Map([...ledger,...finishedLedger].map(d=>[d.id,d]));
 const resolve=sharedAliasResolver(ctx.products,ctx.categories,ctx.finishedProducts);
 const group=a=>{const r=resolve(a);return (r.alias?'alias:'+aliasKey(r.alias):'code:'+norm(a.code))+'|'+stockUnit(a.uom);};
 const totals=rows=>Object.fromEntries([...rows.reduce((m,a)=>{const k=group(a);m.set(k,(m.get(k)||0)+a.qty);return m;},new Map())].sort(([a],[b])=>a.localeCompare(b)));
 const virtual={...ctx,inventoryMovements:ctx.products.map(p=>({code:p.code,qty:100000000,type:'IN',warehouse:'cerea'})),finishedInventoryMovements:ctx.finishedProducts.map(p=>({code:p.code,qty:100000000,type:'IN'}))};
 const autonomous=records.filter(d=>d.createdBy==='hub-ddt-service');const results=[];
 for(const d of autonomous){
  const refs=[...(d.movementIds||[]),...(d.finishedMovementIds||[])],actual=refs.map(id=>byId.get(id));
  assert(actual.every(Boolean),'Missing movement '+d.key);assert.equal(new Set(refs).size,refs.length,'Duplicate reference '+d.key);
  const linked=[...ledger,...finishedLedger].filter(m=>m.daneaDdtKey===d.key);assert.deepEqual(linked.map(m=>m.id).sort(),[...refs].sort(),'Unreferenced or duplicate movement '+d.key);
  assert(actual.every(m=>m.operationId===d.operationId&&m.type==='OUT'),'Operation mismatch '+d.key);
  assert.equal(operations.filter(o=>o.key===d.key&&o.action==='complete').length,1,'Duplicate operation '+d.key);
  const expected=plan(d,virtual);assert(expected.ok,'Cannot replay '+d.key+': '+expected.reason);
  const current=totals(actual),requested=totals(expected.movements.map(m=>m.data));assert.deepEqual(current,requested,'Consumption mismatch '+d.key);
  assert.deepEqual(totals([...(d.allocations||[]),...(d.finishedAllocations||[])]),current,'Allocation mismatch '+d.key);
  results.push({key:d.key,movements:refs.length,consumptionMatches:true,noDuplicateMovements:true,groupTotals:current});
 }
 const targetDoc=arr(ddt).find(d=>d.key===target),proposal=plan(targetDoc,ctx);assert(proposal.ok,'Target still blocked: '+proposal.reason);
 const hashRecords=rows=>Object.fromEntries(rows.map(r=>[r.id,digest(r)]));
 const snapshot={at:new Date().toISOString(),completed:hashRecords(records),movements:hashRecords(ledger),finishedMovements:hashRecords(finishedLedger),operations:hashRecords(operations),historical:hashRecords(allStates.filter(s=>s.status==='historical'))};
 await fs.writeFile('/tmp/gc-ddt-alias-before.json',JSON.stringify(snapshot));
 const report={at:snapshot.at,businessWrites:0,previousAutonomousDocuments:results.length,previousMovements:results.reduce((n,r)=>n+r.movements,0),allPreviousConsumptionsMatch:true,noDuplicateMovements:true,historicalBypassed:snapshot.historical?Object.keys(snapshot.historical).length:0,documents:results,target:{key:target,alreadyCompleted:records.some(d=>d.key===target),plannedMovements:proposal.movements.map(m=>({code:m.data.code,qty:m.data.qty,uom:m.data.uom,warehouse:m.data.warehouse,bomCode:m.data.daneaBomCode,alias:m.data.daneaAlias}))}};
 await fs.mkdir('docs/releases',{recursive:true});await fs.writeFile('docs/releases/hub-ddt-alias-audit-2026-12-10.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally{await db.terminate();await deleteApp(app);}
