import test from 'node:test';
import assert from 'node:assert/strict';
import {plan} from './planner.mjs';
import {bomSignature} from './consumption-policy.mjs';
const bom=[{code:'BOX',qty:1/12,uom:'pz'},{code:'FILM',qty:.02,uom:'kg'}];
function context(){
 const policy={version:2,mode:'legacy-nearest',approved:true,approvedBy:'owner',approvedAt:'2026-12-07',productUom:'kg',inputUoms:['kg'],categoryKey:'bags',bomSource:'category',sourceBomHash:bomSignature(bom),evidence:{sourceSha:'verified-source'}};
 return {finishedProducts:['A','B'].map(code=>({code,uom:'kg',categoryKey:'bags',ddtConsumption:structuredClone(policy)})),finishedProductCategories:[{key:'bags',bom:structuredClone(bom)}],products:bom.map(c=>({code:c.code,category:'materials'})),categories:[{key:'materials',macro:'materie_prime'}],inventoryMovements:bom.map(c=>({code:c.code,qty:1000,type:'IN',warehouse:'cerea',customer:'Owner'})),finishedInventoryMovements:[]};
}
const doc=rows=>({key:'test',warehouse:'Primo Piano',rows});
const amounts=r=>Object.fromEntries(r.allocations.map(a=>[a.code,a.qty]));
test('historical rounding is nearest, not ceiling, for cartons and raw materials',()=>{
 const r=plan(doc([{code:'A',qty:16,uom:'kg'}]),context());assert.equal(r.ok,true);assert.deepEqual(amounts(r),{BOX:1});
 const s=plan(doc([{code:'A',qty:30,uom:'kg'}]),context());assert.deepEqual(amounts(s),{BOX:3,FILM:1});
});
test('shared carton requirements aggregate across products before rounding once',()=>{
 const r=plan(doc([{code:'A',qty:3,uom:'kg'},{code:'B',qty:3,uom:'kg'}]),context());assert.deepEqual(amounts(r),{BOX:1});
});
test('historical decimal DDT rows use the original nearest-row rule',()=>{
 const r=plan(doc([{code:'A',qty:17.6,uom:'kg'}]),context());assert.deepEqual(amounts(r),{BOX:2});
});
test('zero rounded consumption records an explicit calculation without stock movements',()=>{
 const r=plan(doc([{code:'A',qty:1,uom:'kg'}]),context());assert.equal(r.ok,true);assert.deepEqual(r.movements,[]);assert.equal(r.autoDischarge,true);assert.equal(r.consumptionPolicies[0].mode,'legacy-nearest');
});
test('new units, changed BOM, product units and removed approval invalidate historical policy',()=>{
 for(const change of [c=>c.finishedProductCategories[0].bom[0].qty=.2,c=>c.finishedProducts[0].uom='pz',c=>c.finishedProducts[0].ddtConsumption.approved=false,c=>c.finishedProducts[0].ddtConsumption.evidence=null]){
  const c=context();change(c);assert.equal(plan(doc([{code:'A',qty:30,uom:'kg'}]),c).reasonCode,'consumption-policy-mismatch');
 }
 assert.equal(plan(doc([{code:'A',qty:30,uom:'pz'}]),context()).reasonCode,'consumption-policy-mismatch');
});
test('product-specific BOM is supported and adding a category BOM invalidates the historical snapshot',()=>{
 const c=context();c.finishedProductCategories=[];for(const p of c.finishedProducts){p.components=structuredClone(bom);p.ddtConsumption.bomSource='product';}
 assert.equal(plan(doc([{code:'A',qty:30,uom:'kg'}]),c).ok,true);
 c.finishedProductCategories=[{key:'bags',bom}];assert.equal(plan(doc([{code:'A',qty:30,uom:'kg'}]),c).ok,false);
});
test('historical rule preserves insufficient stock, returns, unknown codes and fractional-stock guards',()=>{
 const c=context();c.inventoryMovements[0].qty=0;assert.equal(plan(doc([{code:'A',qty:30,uom:'kg'}]),c).reason,'Giacenza insufficiente');
 for(const row of [{code:'A',qty:-1,uom:'kg'},{code:'MISSING',qty:1,uom:'kg'},{code:'',qty:1,uom:'kg'}])assert.equal(plan(doc([row]),context()).ok,false);
 const d=context();d.inventoryMovements[0].qty=.5;assert.equal(plan(doc([{code:'A',qty:30,uom:'kg'}]),d).ok,false);
});
test('legacy agent rows consume only finished goods',()=>{
 const c=context();c.finishedInventoryMovements=[{code:'A',qty:20,type:'IN'}];const r=plan({...doc([{code:'A',qty:17.6,uom:'kg'}]),warehouse:'Agenti'},c);
 assert.equal(r.ok,true);assert.equal(r.finishedAllocations[0].qty,18);assert.deepEqual(r.allocations,[]);
});
