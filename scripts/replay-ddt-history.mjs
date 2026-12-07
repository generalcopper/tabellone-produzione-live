/* Replay sanitized recorded allocations; the fixture contains no customer or price data. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {plan} from '../services/hub-ddt-automation/planner.mjs';
import {historicalPolicies} from './ddt-historical-policy-plan.mjs';
const root=process.argv[2]||'ddt-piece-proof';
const fixture=JSON.parse(await fs.readFile(root+'/historical-fixture.json','utf8')),audit=JSON.parse(await fs.readFile(root+'/historical-rules-audit.json','utf8'));
const changes=historicalPolicies(fixture,audit,{approvedAt:'2026-12-07T10:51:49.073Z'}),byId=new Map(changes.map(c=>[c.id,c.policy]));
const norm=x=>String(x??'').trim().toLowerCase();
const corrected=new Set(fixture.finishedProducts.filter(p=>p.ddtConsumption?.version===1).map(p=>norm(p.code)));
const rawCodes=[...new Set([...fixture.products.map(p=>p.code),...fixture.finishedProductCategories.flatMap(c=>(c.bom||c.components||[]).map(b=>b.code)),...fixture.finishedProducts.flatMap(p=>(p.components||p.bom||[]).map(b=>b.code))].filter(Boolean))];
const context={...fixture,finishedProducts:fixture.finishedProducts.map(p=>byId.has(p.id)?{...p,ddtConsumption:byId.get(p.id)}:p),inventoryMovements:rawCodes.map(code=>({code,qty:1000000000,type:'IN',warehouse:'cerea',customer:'AUDIT'})),finishedInventoryMovements:fixture.finishedProducts.map(p=>({code:p.code,qty:1000000000,type:'IN'}))};
const amounts=xs=>{const out={};for(const x of xs)out[norm(x.code)]=(out[norm(x.code)]||0)+x.qty;return Object.fromEntries(Object.entries(out).filter(([,v])=>v).sort());};
let recordedMatched=0,currentLegacyMatched=0,pieceOverrideDocuments=0,returnsBlocked=0;const failures=[];
const changed=new Map(audit.mismatches.map(d=>[d.key,d.current]));
for(const d of fixture.documents){
 if(!d.autoDischarge)continue;
 const result=plan(d,context,{skipNoCode:true});
 if(d.rows.some(r=>Number(r.qty)<0)){assert.equal(result.ok,false);returnsBlocked++;continue;}
 if(d.rows.some(r=>corrected.has(norm(r.code)))){pieceOverrideDocuments++;continue;}
 const expected=d.legacyMatches?amounts([...d.allocations,...d.finishedAllocations]):changed.get(d.key);
 const actual=result.ok?amounts([...result.allocations,...result.finishedAllocations]):null;
 try{assert.deepEqual(actual,expected);}catch{failures.push({key:d.key,reason:result.reason,expected,actual});continue;}
 if(d.legacyMatches)recordedMatched++;else currentLegacyMatched++;
}
const proof={at:new Date().toISOString(),historicalCodes:audit.profiles.length,legacyPolicies:changes.length,explicitPiecePolicies:corrected.size,recordedMatched,currentLegacyMatched,pieceOverrideDocuments,returnsBlocked,failures};
await fs.writeFile(root+'/historical-replay.json',JSON.stringify(proof,null,2));console.log(JSON.stringify(proof));assert.equal(failures.length,0);assert(recordedMatched>1400);
