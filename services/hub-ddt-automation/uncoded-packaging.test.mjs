import test from 'node:test';
import assert from 'node:assert/strict';
import {packagingKey,packagingPlan} from './uncoded-packaging.mjs';
import {bomSignature} from './consumption-policy.mjs';
import {plan} from './planner.mjs';

const bom=[{code:'BAG',productId:'bag',qty:0.1,qtyRaw:'1/10',uom:'pz'},
  {code:'BOX',productId:'box',qty:0.05,qtyRaw:'1/20',uom:'pz'}];
const row={code:'',desc:'Servizio A 2802 MT in sacchi da 10 kg',qty:1000,uom:'kg'};
const ddt={number:'15',date:'2026-12-14',key:'15__2026-12-14',source:'DaneaReadOnly',warehouse:'Produzione',
  customer:'Customer 1',sourceId:'src',hash:'xml',xmlHash:'xml',rows:[row]};
const context={finishedProductCategories:[{key:'preformed',bom}],finishedProducts:[],
  products:bom.map(p=>({id:p.productId,code:p.code,category:'pack'})),categories:[{key:'pack',macro:'imballaggi'}],
  inventoryMovements:bom.map(p=>({code:p.code,type:'IN',warehouse:'cerea',qty:2000}))};
const config={cutoverDate:'2026-12-04',source:{generation:'4',sha256:'sha'},uncodedPackaging:{
  enabled:true,version:1,match:packagingKey(ddt),sourceBomHash:bomSignature(bom),categoryKey:'preformed',
  approvedBy:'test',approvedAt:'2026-12-14',sourceSha:'tested',referenceKey:ddt.key,validFrom:ddt.date}};
const calc=(d=ddt,c=context,cfg=config,raw=d)=>packagingPlan(d,c,cfg,{...config.source,document:raw});
const edit=patch=>({...ddt,rows:[{...row,...patch}]});

test('verified category consumes exact units, retaining uncoded rows and catalogues',()=>{
  const before=structuredClone({ddt,context,config});
  for (const qty of [1000,300,120]) {
    const d=edit({qty}),p=calc(d);
    assert(p.ok);assert.equal(p.movements.length,2);
    assert.deepEqual(p.allocations.map(a=>[a.code,a.qty]),[['BAG',qty/10],['BOX',qty/20]]);
    assert.equal(p.packaging.match,config.uncodedPackaging.match);
    assert(p.movements.every(m=>m.data.daneaDdtKey===ddt.key&&m.data.type==='OUT'));
  }
  assert.deepEqual({ddt,context,config},before);
  assert.equal(plan(ddt,context).reason,'Riga senza codice articolo');
});
test('other customers, warehouses, formats, units, mixed and coded documents never inherit a rule',()=>{
  for (const d of [{...ddt,customer:'Customer 2'},{...ddt,customer:''},{...ddt,warehouse:'Agenti'},
    edit({uom:'pz'}),edit({desc:row.desc+' Extra'}),edit({desc:row.desc.replace('10 kg','20 kg')}),
    edit({code:'NEW'}),{...ddt,rows:[row,row]},{...ddt,rows:[row,{...row,code:'X'}]}]) assert.equal(calc(d),null);
  for(const rule of [undefined,{...config.uncodedPackaging,enabled:false},{...config.uncodedPackaging,version:2}])
    assert.equal(calc(ddt,context,{...config,uncodedPackaging:rule}),null);
});
test('even with identical XML hash, customer edits, missing or stale source and prior dates are refused',()=>{
  for (const d of [{...ddt,customer:'Other'},edit({qty:1100}),{...ddt,sourceId:'Z'},{...ddt,hash:'changed'},{}])
    assert.equal(calc(ddt,context,config,d)?.ok,false);
  assert.equal(packagingPlan(ddt,context,config,undefined).ok,false);
  assert.equal(calc(ddt,context,{...config,source:{generation:'5',sha256:'sha'}}).ok,false);
  assert.equal(calc({...ddt,key:'15__2026-12-03',date:'2026-12-03'}).ok,false);
});
test('no silent rounding, returns or partial discharges',()=>{
  for (const qty of [-100,0,1.25,10,75,null,NaN,'1000'])assert.equal(calc(edit({qty})).ok,false);
  const x=calc(ddt,{...context,inventoryMovements:[{...context.inventoryMovements[0],qty:38},context.inventoryMovements[1]]});
  assert.equal(x.reason,'Giacenza insufficiente');assert.equal(x.required,100);assert.equal(x.available,38);assert.equal(x.movements,undefined);
});
test('changed or ambiguous categories, units and component identities fail closed',()=>{
  for(const data of [{finishedProductCategories:[]},{finishedProductCategories:context.finishedProductCategories.concat(context.finishedProductCategories)},
    {finishedProductCategories:[{key:'preformed',bom:[bom[0],{...bom[1],qty:0.5}]}]},
    {products:context.products.slice(0,1)},{products:context.products.concat(context.products)},
    {products:[{...context.products[0],id:'other'},context.products[1]]},
    {products:[{...context.products[0],uom:'kg'},context.products[1]]}])
      assert.equal(calc(ddt,{...context,...data}).ok,false);
});
