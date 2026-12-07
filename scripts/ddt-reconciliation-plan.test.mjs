import test from 'node:test';
import assert from 'node:assert/strict';
import {planReconciliation,RENAMES,DUPLICATES} from './ddt-reconciliation-plan.mjs';
export function fixture(){
 const data={daneaDdtCompleted:[],inventoryMovements:[],finishedInventoryMovements:[]};
 for(const key of [...RENAMES,...Object.keys(DUPLICATES)]){
  const agent=key.startsWith('982__'),count=DUPLICATES[key]||1,ledger=agent?'finishedInventoryMovements':'inventoryMovements',ids=[],allocations=[];
  for(let i=0;i<count;i++){
   const code=RENAMES.includes(key)?'ep3tappo':'CODE'+i,id=key+'_'+i;ids.push(id);
   const m={id,code,qty:10+i,type:'OUT',warehouse:agent?'prodotti_finiti':'cerea',customer:agent?'':'Owner',uom:'pz',date:key.split('__')[1],docNum:key.split('__')[0],docType:'DDT',daneaDdtKey:key,source:'DaneaXML',createdAt:'2026-07-20T12:00:00Z'};
   data[ledger].push(m);allocations.push({code:RENAMES.includes(key)?'ep3 spray':code,qty:m.qty,uom:'pz',...(agent?{warehouse:'prodotti_finiti'}:{byWarehouse:{cerea:m.qty}})});
   if(DUPLICATES[key])data[ledger].push({...m,id:id+'_orphan',createdAt:'2026-07-20T10:00:00Z'});
  }
  data.daneaDdtCompleted.push({id:key,key,autoDischarge:true,movementIds:agent?[]:ids,finishedMovementIds:agent?ids:[],allocations:agent?[]:allocations,finishedAllocations:agent?allocations:[]});
 }
 return data;
}
test('only four labels and nine earlier duplicate withdrawals are repaired',()=>{
 const d=fixture(),before=JSON.stringify(d),p=planReconciliation(d);assert.equal(p.length,6);assert.equal(p.flatMap(x=>x.deletions).length,9);assert.equal(JSON.stringify(d),before);
 for(const x of p.filter(x=>RENAMES.includes(x.key))){assert.equal(x.allocations[0].code,'ep3tappo');assert.equal(x.allocations[0].qty,10);assert.equal(x.deletions.length,0);}
});
test('a different owner, quantity, unit, warehouse or date prevents duplicate deletion',()=>{
 for(const change of [m=>m.customer='Other',m=>m.qty++,m=>m.uom='kg',m=>m.warehouse='prisma',m=>m.date='2026-05-13']){
  const d=fixture();change(d.inventoryMovements.find(m=>m.id.endsWith('_orphan')));assert.throws(()=>planReconciliation(d));
 }
});
test('missing canonical movements, changed allocations and later extras stay blocked',()=>{
 for(const change of [d=>d.inventoryMovements.shift(),d=>d.daneaDdtCompleted[0].allocations[0].qty++,d=>d.inventoryMovements.find(m=>m.id.endsWith('_orphan')).createdAt='2026-07-21']){const d=fixture();change(d);assert.throws(()=>planReconciliation(d));}
});
test('a movement referenced by another completed document is never deleted',()=>{
 const d=fixture(),orphan=d.inventoryMovements.find(m=>m.id.endsWith('_orphan'));d.daneaDdtCompleted.push({key:'other',movementIds:[orphan.id]});assert.throws(()=>planReconciliation(d),/referenced elsewhere/);
});
test('a completed reconciliation is idempotent',()=>{
 const d=fixture();for(const doc of d.daneaDdtCompleted)doc.historicalReconciliation={version:1,kind:'2026-12-07-certain-ledger-repair'};assert.deepEqual(planReconciliation(d),[]);
});
