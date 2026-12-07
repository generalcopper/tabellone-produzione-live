/* Compare the live legacy calculation against every recorded DDT, without changing stock. */
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {deleteApp} from 'firebase-admin/app';
import {openDdtAdminSession} from './ddt-admin-session.mjs';
import {compQtyPerUnit} from '../services/hub-ddt-automation/legacy-parser.mjs';
import {bomSignature} from '../services/hub-ddt-automation/consumption-policy.mjs';
import {isAgenti} from '../services/hub-ddt-automation/planner.mjs';
const {app,db}=openDdtAdminSession(),org=db.doc('orgs/generalcopper'),out='ddt-piece-proof';
const norm=x=>String(x??'').trim().toLowerCase(),sum=a=>{const m={};for(const x of a)m[norm(x.code)]=(m[norm(x.code)]||0)+Number(x.qty);return Object.fromEntries(Object.entries(m).filter(([,v])=>v).sort());};
await fs.mkdir(out,{recursive:true});
try{
 const response=await fetch('https://tabellone-produzione-liv-e313e.firebaseapp.com/hub_app.js');if(!response.ok)throw Error('Legacy live source unavailable');
 const source=await response.text(),sourceSha=createHash('sha256').update(source).digest('hex');
 if(!source.includes('const qInt = Math.round(qLine);')||!source.includes('const qtyInt = Math.round(Number(it.qty) || 0);'))throw Error('Legacy arithmetic changed');
 const data={};for(const name of ['finishedProducts','finishedProductCategories','products','categories','daneaDdtCompleted','inventoryMovements','finishedInventoryMovements'])data[name]=(await org.collection(name).get()).docs.map(d=>({id:d.id,...d.data()}));
 const fps=new Map(data.finishedProducts.map(p=>[norm(p.code),p])),cats=new Map(data.finishedProductCategories.map(c=>[norm(c.key||c.id),c]));
 const raw=new Map(data.products.map(p=>[norm(p.code),p])),rawcats=new Map(data.categories.map(p=>[norm(p.key||p.id),p]));
 const profiles=new Map(),records=[],mismatches=[],ledgerDetails=[];let matched=0,comparable=0;
 const moves=new Map([...data.inventoryMovements,...data.finishedInventoryMovements].map(m=>[m.id,m]));
 for(const d of data.daneaDdtCompleted){
  const expected=new Map(),agent=isAgenti(d.warehouse);let unknown=false;
  for(const row of d.rows||[]){
   const k=norm(row.code);if(!k)continue;
   const fp=fps.get(k),cat=cats.get(norm(fp?.categoryKey)),cb=cat&&(cat.bom||cat.components||cat.distintaBase),fb=fp&&(fp.components||fp.bom||fp.distintaBase),bom=Array.isArray(cb)&&cb.length?cb:Array.isArray(fb)?fb:[];
   const profile=profiles.get(k)||{code:row.code,productId:fp?.id,categoryKey:fp?.categoryKey,configuredUnit:fp?.uom,sourceBomHash:bomSignature(bom),hasPolicy:!!fp?.ddtConsumption,documents:0,automaticDocuments:0,matchedDocuments:0,singleProductMatches:0,documentUnits:{},examples:[]};
   profile.documents++;if(d.autoDischarge)profile.automaticDocuments++;profile.documentUnits[norm(row.uom)]=(profile.documentUnits[norm(row.uom)]||0)+1;profiles.set(k,profile);
   if(!fp){unknown=true;continue;}const q=Math.round(Number(row.qty)||0);if(q<=0)continue;
   if(agent){expected.set(k,(expected.get(k)||0)+q);continue;}
   for(const c of bom){
    const code=norm(c.code);if(!code||fps.has(code))continue;
    const macro=norm(rawcats.get(norm(raw.get(code)?.category))?.macro);if(macro&&!['materie_prime','imballaggi'].includes(macro))continue;
    const per=compQtyPerUnit(c);if(!Number.isFinite(per)||per<=0)continue;expected.set(code,(expected.get(code)||0)+per*q);
   }
  }
  const current=Object.fromEntries([...expected].map(([k,v])=>[k,Math.round(v)]).filter(([,v])=>v).sort());
  const recorded=sum([...(d.allocations||[]),...(d.finishedAllocations||[])]);
  const codes=[...new Set((d.rows||[]).map(r=>norm(r.code)).filter(Boolean))];
  const match=!!d.autoDischarge&&!unknown&&JSON.stringify(current)===JSON.stringify(recorded);
  if(d.autoDischarge){comparable++;if(match){matched++;for(const k of codes){const p=profiles.get(k);p.matchedDocuments++;if(codes.length===1)p.singleProductMatches++;if(p.examples.length<3)p.examples.push(d.key);}}else mismatches.push({key:d.key,codes,recorded,current});}
  const ids=[...(d.movementIds||[]),...(d.finishedMovementIds||[])],linked=[...moves.values()].filter(m=>m.daneaDdtKey===d.key);
  const missingIds=ids.filter(id=>!moves.has(id)),extras=linked.filter(m=>!ids.includes(m.id));
  const actual=sum(ids.map(id=>moves.get(id)).filter(Boolean).map(m=>({code:m.code,qty:Number(m.qty)*(m.type==='OUT'?1:-1)})));
  if(missingIds.length||extras.length||JSON.stringify(actual)!==JSON.stringify(recorded))ledgerDetails.push({key:d.key,missingIds,recorded,actual,extras:extras.map(m=>({id:m.id,code:m.code,qty:m.qty,type:m.type,source:m.source,note:m.note,operationId:m.operationId}))});
  records.push({key:d.key,warehouse:agent?'Agenti':'Produzione',autoDischarge:!!d.autoDischarge,rows:(d.rows||[]).map(r=>({code:r.code||'',qty:r.qty,uom:r.uom||''})),allocations:(d.allocations||[]).map(a=>({code:a.code,qty:a.qty,uom:a.uom})),finishedAllocations:(d.finishedAllocations||[]).map(a=>({code:a.code,qty:a.qty,uom:a.uom})),legacyMatches:match});
 }
 const values=[...profiles.values()],candidates=values.filter(p=>!p.hasPolicy&&p.matchedDocuments>0),unconfirmed=values.filter(p=>!p.hasPolicy&&!p.matchedDocuments);
 const summary={at:new Date().toISOString(),sourceSha,completedDocuments:records.length,previousCodes:profiles.size,comparable,matched,mismatches:mismatches.length,configuredPieceCodes:values.filter(p=>p.hasPolicy).length,historicalPolicyCandidates:candidates.length,unconfirmedCodes:unconfirmed,ledgerIssues:ledgerDetails.length};
 const report={summary,profiles:values,mismatches,ledgerDetails,records};
 await fs.writeFile(out+'/historical-rules-audit.json',JSON.stringify(report,null,2));
 // No customers, prices or financial data in the reusable calculation fixture.
 await fs.writeFile(out+'/historical-fixture.json',JSON.stringify({finishedProducts:data.finishedProducts.map(p=>({id:p.id,code:p.code,uom:p.uom,categoryKey:p.categoryKey,components:p.components,bom:p.bom,distintaBase:p.distintaBase,ddtConsumption:p.ddtConsumption})),finishedProductCategories:data.finishedProductCategories,products:data.products.map(p=>({id:p.id,code:p.code,uom:p.uom,category:p.category})),categories:data.categories,documents:records}));
 console.log(JSON.stringify({summary}));
}finally{await db.terminate();await deleteApp(app);}
