import assert from 'node:assert/strict';
import {bomSignature,unit} from '../services/hub-ddt-automation/consumption-policy.mjs';
const norm=x=>String(x??'').trim().toLowerCase();
export function historicalPolicies(context,audit,{approvedAt,backup}={}){
 const categories=new Map(context.finishedProductCategories.map(c=>[norm(c.key||c.id),c]));
 const products=new Map(context.finishedProducts.map(p=>[norm(p.code),p]));
 return audit.profiles.filter(p=>!p.hasPolicy).map(profile=>{
  const fp=products.get(norm(profile.code));assert(fp&&!fp.ddtConsumption,'Product already has a reviewed policy');
  const category=categories.get(norm(fp.categoryKey)),cb=category&&(category.bom||category.components||category.distintaBase),fb=fp.components||fp.bom||fp.distintaBase;
  const bomSource=Array.isArray(cb)&&cb.length?'category':'product',bom=bomSource==='category'?cb:Array.isArray(fb)?fb:[];
  assert(bom.length);assert.equal(bomSignature(bom),profile.sourceBomHash);assert.equal(unit(fp.uom),unit(profile.configuredUnit));
  const policy={version:2,mode:'legacy-nearest',approved:true,approvedBy:'ludovico-owner-confirmation',approvedAt,
   approvalReference:'2026-12-07: estendere controllo ai codici già scaricati; conta quello che veniva fatto prima',
   productUom:unit(fp.uom),inputUoms:[...new Set(Object.keys(profile.documentUnits).map(unit))].sort(),categoryKey:fp.categoryKey,bomSource,sourceBomHash:bomSignature(bom),
   evidence:{sourceSha:audit.summary.sourceSha,rule:'Math.round per DDT row; sum component requirements across document; Math.round once per component',documents:profile.documents,matchedDocuments:profile.matchedDocuments,examples:profile.examples},...(backup?{backup}:{})};
  return {id:fp.id,code:fp.code,policy};
 });
}
