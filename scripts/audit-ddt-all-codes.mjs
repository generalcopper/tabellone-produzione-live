/* Read-only audit of all cached and completed DDT codes, configurations and recorded movements. */
import fs from 'node:fs/promises';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {plan} from '../services/hub-ddt-automation/planner.mjs';
const app=initializeApp({projectId:'tabellone-produzione-liv-e313e'}),db=getFirestore(app),org=db.doc('orgs/generalcopper');
const norm=x=>String(x||'').trim().toLowerCase();
const out='ddt-piece-proof';await fs.mkdir(out,{recursive:true});
try{
 const names=['finishedProducts','finishedProductCategories','products','categories','daneaDdts','daneaDdtCompleted','hubDdtState','inventoryMovements','finishedInventoryMovements'];
 const data={};for(const name of names){const s=await org.collection(name).get();data[name]=s.docs.map(d=>({id:d.id,...d.data()}));}
 const fps=new Map(data.finishedProducts.map(p=>[norm(p.code),p])),categories=new Map(data.finishedProductCategories.map(c=>[norm(c.key||c.id),c]));
 const done=new Map(data.daneaDdtCompleted.map(d=>[d.key,d])),codes=new Map();
 for(const d of data.daneaDdtCompleted)for(const row of d.rows||[]){
  const k=norm(row.code);if(!k)continue;const item=codes.get(k)||{code:row.code,documents:0,units:{},quantity:0};item.documents++;item.units[norm(row.uom)]=(item.units[norm(row.uom)]||0)+1;item.quantity+=Number(row.qty)||0;codes.set(k,item);
 }
 const profiles=[];
 for(const [k,item]of codes){const p=fps.get(k),c=categories.get(norm(p?.categoryKey));profiles.push({...item,productId:p?.id,productName:p?.name,configuredUnit:p?.uom,categoryKey:p?.categoryKey,categoryName:c?.name,hasPolicy:!!p?.ddtConsumption,policy:p?.ddtConsumption?{inputUom:p.ddtConsumption.inputUom,sourceBomHash:p.ddtConsumption.sourceBomHash,components:p.ddtConsumption.components}:null,bom:c?.bom||p?.components||p?.bom||[],missingProduct:!p});}
 const movementIndex=new Map([...data.inventoryMovements,...data.finishedInventoryMovements].map(m=>[m.id,m]));
 const linked=new Map();for(const m of [...data.inventoryMovements,...data.finishedInventoryMovements])if(m.daneaDdtKey){if(!linked.has(m.daneaDdtKey))linked.set(m.daneaDdtKey,[]);linked.get(m.daneaDdtKey).push(m);}
 const ledgerIssues=[],incompleteEvidence=[],configurationIssues=[],historicalDifferences=[];let verifiedLedgers=0,unconfiguredPlans=0;
 const abundant={...data,inventoryMovements:data.products.map(p=>({code:p.code,qty:1000000000,type:'IN',warehouse:'cerea',customer:'AUDIT'})),finishedInventoryMovements:data.finishedProducts.map(p=>({code:p.code,qty:1000000000,type:'IN'}))};
 for(const d of data.daneaDdtCompleted){
  const ids=[...(d.movementIds||[]),...(d.finishedMovementIds||[])],actual=linked.get(d.key)||[];
  if(!ids.length){incompleteEvidence.push({key:d.key,reason:'completed record without movement IDs',linkedMovements:actual.length,autoDischarge:d.autoDischarge??null});}
  else{
   const missing=ids.filter(id=>!movementIndex.has(id)),extras=actual.filter(m=>!ids.includes(m.id));
   const expected=new Map([...(d.allocations||[]),...(d.finishedAllocations||[])].map(a=>[norm(a.code),a.qty]));const totals=new Map();
   for(const id of ids){const m=movementIndex.get(id);if(m)totals.set(norm(m.code),(totals.get(norm(m.code))||0)+Number(m.qty)*(m.type==='OUT'?1:-1));}
   const mismatch=[...new Set([...expected.keys(),...totals.keys()])].filter(c=>Math.abs((expected.get(c)||0)-(totals.get(c)||0))>1e-8);
   if(missing.length||extras.length||mismatch.length||new Set(ids).size!==ids.length)ledgerIssues.push({key:d.key,missingIds:missing.length,extraMovements:extras.length,mismatchedCodes:mismatch,duplicateIds:ids.length-new Set(ids).size});else verifiedLedgers++;
  }
  const calculated=plan(d,abundant);
  if(!calculated.ok){configurationIssues.push({key:d.key,codes:(d.rows||[]).map(r=>r.code),reason:calculated.reason,code:calculated.code,requiredExact:calculated.requiredExact});unconfiguredPlans++;}
  else if(d.autoDischarge&&((d.allocations||[]).length||(d.finishedAllocations||[]).length)){
   const clean=a=>Object.fromEntries(a.map(x=>[norm(x.code),x.qty]));const before=clean([...(d.allocations||[]),...(d.finishedAllocations||[])]),now=clean([...calculated.allocations,...calculated.finishedAllocations]);
   const differences=[...new Set([...Object.keys(before),...Object.keys(now)])].filter(c=>(before[c]||0)!==(now[c]||0));
   if(differences.length)historicalDifferences.push({key:d.key,codes:(d.rows||[]).map(r=>r.code),recorded:before,currentPlan:now});
  }
 }
 const categoryProfiles=[...categories.values()].filter(c=>profiles.some(p=>norm(p.categoryKey)===norm(c.key||c.id))).map(c=>({key:c.key||c.id,name:c.name,codes:profiles.filter(p=>norm(p.categoryKey)===norm(c.key||c.id)).map(p=>({code:p.code,unit:p.configuredUnit,documentUnits:p.units,hasPolicy:p.hasPolicy,documents:p.documents})),bom:c.bom||c.components||c.distintaBase||[]}));
 const pending=data.hubDdtState.filter(s=>['pending','blocked'].includes(s.status)).map(s=>({key:s.key,status:s.status,reason:s.reason,code:s.code}));
 const summary={at:new Date().toISOString(),completedDocuments:done.size,cachedDocuments:data.daneaDdts.length,previouslyDischargedCodes:profiles.length,categories:categoryProfiles.length,verifiedLedgers,recordsWithoutMovementIds:incompleteEvidence.length,ledgerIssues:ledgerIssues.length,configurationIssues:configurationIssues.length,historicalDifferences:historicalDifferences.length,pending};
 const report={summary,profiles,categoryProfiles,ledgerIssues,incompleteEvidence,configurationIssues,historicalDifferences};
 await fs.writeFile(out+'/all-codes-audit.json',JSON.stringify(report,null,2));console.log(JSON.stringify({audit:summary}));
 console.log(JSON.stringify({categoryProfiles}));console.log(JSON.stringify({ledgerIssues,configurationIssues,historicalDifferences}));
}finally{await db.terminate();await deleteApp(app);}
