import test from 'node:test';
import assert from 'node:assert/strict';
import {plan} from './planner.mjs';
import {blockedDetails,failureSignature} from './consumption-policy.mjs';
const ddt={key:'1585__2026-12-10',xmlHash:'x',rows:[{code:'00096SANGIORGIO',desc:'Private name',qty:12,uom:'KG'},{code:'00122SANGIORGIO',desc:'Private name',qty:12,uom:'lt'},{code:'00096sangiorgio',qty:1,uom:'kg'}]};
const context={finishedProducts:[],finishedProductCategories:[],products:[],categories:[],inventoryMovements:[],finishedInventoryMovements:[]};
test('all unknown codes appear together, grouped without exposing names',()=>{
 const before=JSON.stringify([ddt,context]),r=plan(ddt,context),d=blockedDetails(r,ddt);
 assert.equal(r.ok,false);assert.equal(r.reason,'Prodotto finito da configurare');
 assert.equal(r.code,'00096SANGIORGIO');assert.equal(r.reasonCode,'missing-finished-products');
 assert.deepEqual(r.missingProducts,[{code:'00096SANGIORGIO',units:['kg'],rowNumbers:[1,3]},{code:'00122SANGIORGIO',units:['lt'],rowNumbers:[2]}]);
 assert.deepEqual(d.missingProducts,r.missingProducts);assert(!JSON.stringify(d).includes('Private name'));
 assert.equal(r.movements,undefined);assert.equal(JSON.stringify([ddt,context]),before);
});
test('missing code diagnostics refresh legacy failure state once and remain stable on retry',()=>{
 const r=plan(ddt,context),legacy={ok:false,reason:r.reason,code:r.code};
 const sig=failureSignature(ddt,r,context,1);
 assert.notEqual(sig,failureSignature(ddt,legacy,context,1));
 assert.equal(sig,failureSignature(structuredClone(ddt),plan(ddt,context),context,1));
});
test('blank rows and duplicate catalogue codes preserve their existing safety blocks',()=>{
 assert.equal(plan({...ddt,rows:[{code:'',qty:1},...ddt.rows]},context).reason,'Riga senza codice articolo');
 assert.equal(plan(ddt,{...context,finishedProducts:[{code:'A'},{code:'a'}]}).reason,'Codice PF duplicato');
});
test('different units on repeated unknown code remain visible for configuration review',()=>{
 const r=plan({...ddt,rows:[ddt.rows[0],{...ddt.rows[0],uom:'pz'}]},context);
 assert.deepEqual(r.missingProducts,[{code:'00096SANGIORGIO',units:['kg','pz'],rowNumbers:[1,2]}]);
});
