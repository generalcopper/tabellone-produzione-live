/* Aggregate, read-only planning audit; optional policy is evaluated only in memory. */
import fs from 'node:fs/promises';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {plan} from '../services/hub-ddt-automation/planner.mjs';
import {plan as baseline} from '../services/hub-ddt-automation-baseline/planner.mjs';
import {loadPlanningContext,PROTOCOL} from '../services/hub-ddt-automation/stock-admin.mjs';
import {bomSignature} from '../services/hub-ddt-automation/consumption-policy.mjs';
if(process.env.FIRESTORE_EMULATOR_HOST)throw Error('Live read must not use emulator');
const app=initializeApp({projectId:'tabellone-produzione-liv-e313e'}),db=getFirestore(app),org=db.doc('orgs/generalcopper');
try{
 const snap=await db.runTransaction(async tx=>{const context=await loadPlanningContext(tx,db,org);const docs=await tx.get(org.collection('daneaDdts'));const done=await tx.get(org.collection('daneaDdtCompleted'));const states=await tx.get(org.collection('hubDdtState'));return {context,docs:docs.docs.map(d=>d.data()),done:new Set(done.docs.map(d=>d.data().key)),states:states.docs.map(d=>d.data())};},{readOnly:true});
 const clean=r=>{const {requiredExact,unit,reasonCode,...x}=r;return x;};let compared=0;
 for(const ddt of snap.docs){const before=baseline(ddt,snap.context),after=plan(ddt,snap.context);if(JSON.stringify(clean(before))!==JSON.stringify(clean(after)))throw Error('Unapproved planning difference for '+ddt.key);compared++;}
 const target=snap.docs.find(d=>d.key==='1576__2026-12-07');if(!target)throw Error('Target DDT no longer present');
 const fp=snap.context.finishedProducts.find(p=>p.code==='Z0-TTHP-C66I');const cat=snap.context.finishedProductCategories.find(c=>c.key===fp.categoryKey);
 if(fp.ddtConsumption)throw Error('Product already has consumption policy; review current configuration');
 const proposed={version:1,approved:true,approvedBy:'simulation-only',approvedAt:new Date().toISOString(),inputUom:'pz',categoryKey:cat.key,sourceBomHash:bomSignature(cat.bom),components:[{code:'S63570017',qty:.25,uom:'pz',rounding:'ceil'},{code:'05020067',qty:1,uom:'pz',rounding:'exact'},{code:'61210068',qty:1,uom:'pz',rounding:'exact'}]};
 const proposedContext={...snap.context,finishedProducts:snap.context.finishedProducts.map(p=>p.id===fp.id?{...p,ddtConsumption:proposed}:p)};
 const result=plan(target,proposedContext);
 const summary={at:new Date().toISOString(),businessWrites:0,compared,unchangedPlans:compared,pending:snap.docs.filter(d=>!snap.done.has(d.key)).map(d=>({key:d.key,status:snap.states.find(s=>s.key===d.key)?.status})),target:{key:target.key,xmlHash:target.xmlHash,alreadyCompleted:snap.done.has(target.key),rowUnits:target.rows.map(r=>({code:r.code,qty:r.qty,uom:r.uom})),productId:fp.id,categoryKey:cat.key,sourceBomHash:proposed.sourceBomHash},proposal:{ok:result.ok,reason:result.reason,allocations:result.allocations?.map(a=>({code:a.code,qty:a.qty,uom:a.uom})),movements:result.movements?.length,activated:false}};
 await fs.mkdir('ddt-live-proof',{recursive:true});await fs.writeFile('ddt-live-proof/planning.json',JSON.stringify(summary,null,2));console.log(JSON.stringify(summary));
}finally{await db.terminate();await deleteApp(app);}
