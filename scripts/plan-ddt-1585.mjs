import fs from 'node:fs/promises';import assert from 'node:assert/strict';
import {deleteApp} from 'firebase-admin/app';import {openDdtAdminSession} from './ddt-admin-session.mjs';
import {loadPlanningContext} from '../services/hub-ddt-automation/stock-admin.mjs';
import {plan,digest} from '../services/hub-ddt-automation/planner.mjs';
import {bomSignature} from '../services/hub-ddt-automation/consumption-policy.mjs';
export const key='1585__2026-12-10',expectedHash='687025825',categoryKey='flacone_1kg_lt';
export const codes=['00096SANGIORGIO','00122SANGIORGIO'];
export const expectedBomHash='60b365aa806f6c2c4b4748b60b230f639f561c5144574f2694eb800f4fa7cf9b';
export function proposals(ddt,context,{at,sourceSha,approval}){
 assert.equal(ddt.xmlHash,expectedHash,'Source DDT changed');
 const cat=context.finishedProductCategories.find(c=>(c.key||c.id)===categoryKey);assert(cat);
 assert.equal(bomSignature(cat.bom),expectedBomHash,'Reviewed BOM changed');
 const per={'ST0090B03BI01E':1,'S63570004':1/12,'201D50SPEBISF':1};
 assert.deepEqual(cat.bom.map(c=>c.code).sort(),Object.keys(per).sort());
 return codes.map(code=>{
  const row=ddt.rows.find(r=>r.code===code);assert(row);assert.equal(row.qty,12);
  assert.equal(row.uom.toLowerCase(),code==='00096SANGIORGIO'?'kg':'lt');
  const evidence={sourceSha,documentKey:key,xmlHash:expectedHash,descriptionHash:digest(row.desc),approval};
  return {id:'ddt_'+digest(code.toLowerCase()).slice(0,40),code,codeLower:code.toLowerCase(),name:row.desc,nameLower:row.desc.toLowerCase(),uom:row.uom,categoryKey,categoryKeyLower:categoryKey,components:[],source:'DaneaReviewedCatalog',catalogMatch:{version:1,mode:'owner-approved-category',...evidence},ddtConsumption:{version:1,approved:true,approvedBy:'ludovico-owner-confirmation',approvedAt:at,approvalReference:approval,inputUom:row.uom.toLowerCase(),categoryKey,sourceBomHash:expectedBomHash,components:cat.bom.map(c=>({code:c.code,qty:per[c.code],uom:c.uom,rounding:c.code==='S63570004'?'ceil':'exact'})),evidence}};
 });
}
if(import.meta.url===new URL(process.argv[1],'file:').href){
 const {app,db}=openDdtAdminSession(),org=db.doc('orgs/generalcopper');
 try{
  const ctx=await db.runTransaction(tx=>loadPlanningContext(tx,db,org),{readOnly:true}),ddt=(await org.collection('daneaDdts').doc(key).get()).data();
  const proposed=proposals(ddt,ctx,{at:new Date().toISOString(),sourceSha:'pending-tested-release',approval:'Owner confirmed both new codes use flacone 1kg/lt: 24 bottles, 24 caps and 2 twelve-piece packs on 2026-12-10'});
  assert(proposed.every(p=>!ctx.finishedProducts.some(x=>x.code.toLowerCase()===p.code.toLowerCase())));
  const candidate={...ctx,finishedProducts:[...ctx.finishedProducts,...proposed]},r=plan(ddt,candidate);assert(r.ok,r.reason);
  const partial=plan({...ddt,rows:ddt.rows.filter(r=>codes.includes(r.code))},candidate);assert(partial.ok,partial.reason);
  assert.deepEqual(Object.fromEntries(partial.allocations.map(a=>[a.code,a.qty])),{'ST0090B03BI01E':24,'S63570004':2,'201D50SPEBISF':24});
  const snapshot={at:new Date().toISOString(),key,xmlHash:ddt.xmlHash};
  for(const c of ['daneaDdtCompleted','inventoryMovements','finishedInventoryMovements','hubDdtOperations','finishedProducts','finishedProductCategories','products','categories','hubDdtCatalogMatches']){const snap=await org.collection(c).get();snapshot[c]=Object.fromEntries(snap.docs.map(d=>[d.id,digest({id:d.id,...d.data()})]));}
  const states=await org.collection('hubDdtState').get();snapshot.historical=Object.fromEntries(states.docs.filter(d=>d.data().status==='historical').map(d=>[d.id,digest({id:d.id,...d.data()})]));
  await fs.writeFile('/tmp/gc-ddt-1585-before.json',JSON.stringify(snapshot));
  const report={at:snapshot.at,key,xmlHash:expectedHash,businessWrites:0,approvalPending:false,missing:plan(ddt,ctx).missingProducts,proposals:proposed.map(p=>({code:p.code,uom:p.uom,categoryKey:p.categoryKey,sourceBomHash:p.ddtConsumption.sourceBomHash})),newProductsOnly:partial.allocations.map(a=>({code:a.code,qty:a.qty,uom:a.uom})),entireDocument:r.allocations.map(a=>({code:a.code,qty:a.qty,uom:a.uom})),plannedMovements:r.movements.length,previousRecords:Object.fromEntries(Object.entries(snapshot).filter(([,v])=>v&&typeof v==='object').map(([k,v])=>[k,Object.keys(v).length]))};
  await fs.mkdir('docs/releases/hub-ddt-catalogue-2026-12-10',{recursive:true});await fs.writeFile('docs/releases/hub-ddt-catalogue-2026-12-10/planning.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
 }finally{await db.terminate();await deleteApp(app);}
}
