import fs from 'node:fs/promises';import assert from 'node:assert/strict';import {deleteApp} from 'firebase-admin/app';
import {openDdtAdminSession} from './ddt-admin-session.mjs';import {loadPlanningContext} from '../services/hub-ddt-automation/stock-admin.mjs';
import {plan} from '../services/hub-ddt-automation/planner.mjs';
import {plan as before} from '../../general-copper-ddt-alias-20261210/services/hub-ddt-automation/planner.mjs';
const {app,db}=openDdtAdminSession(),org=db.doc('orgs/generalcopper');
try{
 const ctx=await db.runTransaction(tx=>loadPlanningContext(tx,db,org),{readOnly:true}),docs=await org.collection('daneaDdts').get(),done=await org.collection('daneaDdtCompleted').get();
 const norm=v=>String(v||'').trim().toLowerCase(),raw=new Map(ctx.products.map(p=>[norm(p.code),p])),fps=new Set(ctx.finishedProducts.map(p=>norm(p.code)));
 const dual=new Set(ctx.products.filter(p=>fps.has(norm(p.code))).map(p=>norm(p.code)));
 let compared=0,unchanged=0;const changed=[];
 const clean=r=>{const {reasonCode,missingProducts,...rest}=r;return rest;};
 for(const doc of docs.docs){const d=doc.data(),a=before(d,ctx),b=plan(d,ctx);compared++;if(JSON.stringify(clean(a))===JSON.stringify(clean(b))){unchanged++;continue;}
  const rowBoms=d.rows.flatMap(row=>{const fp=ctx.finishedProducts.find(p=>norm(p.code)===norm(row.code));const cat=ctx.finishedProductCategories.find(c=>norm(c.key||c.id)===norm(fp?.categoryKey));return cat?.bom||fp?.components||[];});
  const references=rowBoms.filter(c=>dual.has(norm(c.code)));assert(references.length,'Unexpected plan change outside dual catalogue codes: '+d.key);
  changed.push({key:d.key,before:a.ok?'ok':a.reason,after:b.ok?'ok':b.reason,dualCodes:[...new Set(references.map(c=>c.code))]});
 }
 const autonomous=done.docs.filter(d=>d.data().operationId&&d.data().autoDischarge).map(d=>d.data());
 const impacted=autonomous.filter(d=>changed.some(c=>c.key===d.key)).map(d=>({key:d.key,dualCodes:changed.find(c=>c.key===d.key).dualCodes}));
 const report={at:new Date().toISOString(),businessWrites:0,compared,unchanged,changedPlans:changed.length,dualInventoryCodes:[...dual].sort(),autonomousDocuments:autonomous.length,priorAutonomousAffected:impacted,changes:changed};
 await fs.mkdir('docs/releases/hub-ddt-catalogue-2026-12-10',{recursive:true});await fs.writeFile('docs/releases/hub-ddt-catalogue-2026-12-10/dual-catalogue-audit.json',JSON.stringify(report,null,2));
 const {changes,...summary}=report;console.log(JSON.stringify(summary,null,2));
}finally{await db.terminate();await deleteApp(app);}
