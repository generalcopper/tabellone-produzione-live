/* Conservative historical repair: only the six inspected documents, no missing movement reconstruction. */
import assert from 'node:assert/strict';
import {normalized as norm,warehouseOf} from '../services/hub-ddt-automation/stock-core.mjs';
export const RENAMES=['148__2026-02-02','180__2026-02-11','216__2026-02-24','55__2026-01-20'];
export const DUPLICATES={'726__2026-05-12':3,'982__2026-06-19':6};
export const KEYS=[...RENAMES,...Object.keys(DUPLICATES)];
const sorted=m=>Object.fromEntries([...m].filter(([,v])=>v).sort());
function allocationTotals(rows,finished=false){
 const totals=new Map();for(const a of rows){
  if(finished){const k=JSON.stringify([norm(a.code),'prodotti_finiti']);totals.set(k,(totals.get(k)||0)+a.qty);}
  else for(const [wh,qty]of Object.entries(a.byWarehouse||{})){const k=JSON.stringify([norm(a.code),wh]);totals.set(k,(totals.get(k)||0)+qty);}
  if(!finished)assert.equal(Object.values(a.byWarehouse||{}).reduce((s,v)=>s+v,0),a.qty,'Allocation warehouse split differs');
 }return sorted(totals);
}
function movementTotals(movements,ledger){const totals=new Map();for(const m of movements){assert.equal(m.type,'OUT');const k=JSON.stringify([norm(m.code),warehouseOf(m,ledger)]);totals.set(k,(totals.get(k)||0)+m.qty);}return sorted(totals);}
export const movementIdentity=(m,ledger)=>JSON.stringify([ledger,norm(m.code),m.qty,m.type,warehouseOf(m,ledger),norm(m.customer||m.supplierName||m.supplier||''),norm(m.uom),m.date,String(m.docNum),m.docType,m.daneaDdtKey,m.source]);
const time=x=>typeof x?.toMillis==='function'?x.toMillis():Date.parse(x);
export function planReconciliation(data){
 const completed=new Map(data.daneaDdtCompleted.map(d=>[d.key,d])),plans=[];
 for(const key of KEYS){
  const d=completed.get(key);assert(d,'Missing completed document '+key);assert.equal(d.autoDischarge,true);
  if(d.historicalReconciliation?.version===1&&d.historicalReconciliation?.kind==='2026-12-07-certain-ledger-repair')continue;
  const all={};const canonical={},extras={},deletions=[];
  for(const [ledger,field]of [['inventoryMovements','movementIds'],['finishedInventoryMovements','finishedMovementIds']]){
   const ids=d[field]||[];assert.equal(new Set(ids).size,ids.length,'Duplicate completion reference');
   const byId=new Map(data[ledger].map(m=>[m.id,m]));all[ledger]=data[ledger].filter(m=>m.daneaDdtKey===key);
   canonical[ledger]=ids.map(id=>{const m=byId.get(id);assert(m,'Missing historical movement: '+id);assert.equal(m.daneaDdtKey,key);assert.equal(m.source,'DaneaXML');return m;});
   extras[ledger]=all[ledger].filter(m=>!ids.includes(m.id));
  }
  let allocations=d.allocations||[],action;
  if(RENAMES.includes(key)){
   assert.equal(extras.inventoryMovements.length+extras.finishedInventoryMovements.length,0);
   assert.equal(allocations.filter(a=>norm(a.code)==='ep3 spray').length,1);assert(!allocations.some(a=>norm(a.code)==='ep3tappo'));
   allocations=allocations.map(a=>norm(a.code)==='ep3 spray'?{...a,code:'ep3tappo'}:{...a});action='align-renamed-component';
  }else{
   assert.equal(extras.inventoryMovements.length+extras.finishedInventoryMovements.length,DUPLICATES[key]);action='remove-orphan-duplicate-withdrawals';
   for(const ledger of ['inventoryMovements','finishedInventoryMovements'])for(const m of extras[ledger]){
    assert.equal(m.type,'OUT');assert.equal(m.source,'DaneaXML');assert(m.qty>0);
    const matches=canonical[ledger].filter(c=>movementIdentity(c,ledger)===movementIdentity(m,ledger));assert.equal(matches.length,1,'Duplicate lacks exactly one canonical counterpart');
    assert(time(m.createdAt)<time(matches[0].createdAt),'Extra is not an earlier withdrawal');
    assert(!data.daneaDdtCompleted.some(other=>[...(other.movementIds||[]),...(other.finishedMovementIds||[])].includes(m.id)),'Extra movement is referenced elsewhere');
    deletions.push({ledger,id:m.id,canonicalId:matches[0].id,code:m.code,qty:m.qty,uom:m.uom,warehouse:warehouseOf(m,ledger)});
   }
  }
  assert.deepEqual(allocationTotals(allocations),movementTotals(canonical.inventoryMovements,'inventoryMovements'),'Raw-material totals differ');
  assert.deepEqual(allocationTotals(d.finishedAllocations||[],true),movementTotals(canonical.finishedInventoryMovements,'finishedInventoryMovements'),'Finished-goods totals differ');
  plans.push({key,documentId:d.id,action,allocations,deletions});
 }
 return plans;
}
