import test from 'node:test';import assert from 'node:assert/strict';
import {plan} from './planner.mjs';import {bomSignature} from './consumption-policy.mjs';
const bom=[{code:'BOTTLE',qty:1,uom:'pz'},{code:'CAP',qty:1,uom:'pz'},{code:'BOX',qty:1/12,uom:'pz'}];
const ddt={key:'1__2026-12-10',date:'2026-12-10',number:'1',warehouse:'Produzione',rows:[{code:'LIQUID',qty:24,uom:'lt'}]};
function context(mode='approved'){
 const p=mode==='approved'?{version:1,approved:true,approvedBy:'owner',approvedAt:'2026-12-10',inputUom:'lt',categoryKey:'bottle',sourceBomHash:bomSignature(bom),components:bom.map(c=>({...c,rounding:c.code==='BOX'?'ceil':'exact'}))}:{version:2,mode:'legacy-nearest',approved:true,approvedBy:'owner',approvedAt:'2026-12-10',productUom:'lt',inputUoms:['lt'],categoryKey:'bottle',bomSource:'category',sourceBomHash:bomSignature(bom),evidence:{sourceSha:'verified'}};
 return {finishedProducts:[{code:'LIQUID',uom:'lt',categoryKey:'bottle',ddtConsumption:p},...bom.map(c=>({code:c.code,categoryKey:'single'}))],finishedProductCategories:[{key:'bottle',bom}],products:bom.map(c=>({code:c.code,category:'packaging',uom:'pz'})),categories:[{key:'packaging',macro:'imballaggi'}],inventoryMovements:bom.map(c=>({code:c.code,type:'IN',qty:100,warehouse:'cerea'})),finishedInventoryMovements:[]};
}
for(const mode of ['approved','legacy'])test('BOM consumes separately sellable packaging from inventory with '+mode+' counting',()=>{
 const ctx=context(mode),before=JSON.stringify(ctx),r=plan(ddt,ctx);assert(r.ok,r.reason);
 assert.deepEqual(Object.fromEntries(r.allocations.map(a=>[a.code,a.qty])),{BOTTLE:24,CAP:24,BOX:2});
 assert(r.movements.every(m=>m.collection==='inventoryMovements'));
 assert.equal(JSON.stringify(ctx),before);
});
test('packaging category default without macro matches the existing dashboard',()=>{const c=context();delete c.categories[0].macro;assert(plan(ddt,c).ok);});
test('unknown categories and finished-only components cannot be silently reclassified',()=>{
 for(const modify of [c=>c.products.shift(),c=>c.products[0].category='unknown',c=>c.categories[0].macro='finished_goods']){
  const c=context();modify(c);const r=plan(ddt,c);assert.equal(r.ok,false);assert.equal(r.reasonCode,'consumption-policy-component');assert.equal(r.movements,undefined);
 }
});
test('stock shortage in separately sellable packaging blocks the entire document',()=>{const c=context();c.inventoryMovements[0].qty=23;const r=plan(ddt,c);assert.equal(r.reason,'Giacenza insufficiente');assert.equal(r.code,'BOTTLE');assert.equal(r.required,24);assert.equal(r.available,23);assert.equal(r.movements,undefined);});
test('agent warehouse continues using finished stock and does not discharge packaging',()=>{const c=context();c.finishedInventoryMovements=[{code:'LIQUID',type:'IN',qty:24}];const r=plan({...ddt,warehouse:'Agenti'},c);assert(r.ok);assert(r.movements.every(m=>m.collection==='finishedInventoryMovements'));assert.deepEqual(r.finishedAllocations.map(a=>[a.code,a.qty]),[['LIQUID',24]]);});
