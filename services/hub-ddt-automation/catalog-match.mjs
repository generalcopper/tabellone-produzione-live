import {createHash} from 'node:crypto';
import {policyFor,unit} from './consumption-policy.mjs';
const text=v=>String(v??'').trim(),norm=v=>text(v).toLowerCase();
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
// Preserve all words, chemical percentages, punctuation and packaging counts.
export const descriptionKey=v=>text(v).normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
export function exactCatalogMatches(ddt,context){
 const {finishedProducts=[],finishedProductCategories=[],products=[]}=context;
 const known=new Set(finishedProducts.map(p=>norm(p.code))),raw=new Set(products.map(p=>norm(p.code)));
 const cats=new Map(finishedProductCategories.map(c=>[norm(c.key||c.id),c]));
 const missing=new Map(),matches=[],unmatched=[];
 for(const row of ddt.rows||[]){const key=norm(row.code);if(!key||known.has(key))continue;if(!missing.has(key))missing.set(key,[]);missing.get(key).push(row);}
 for(const [codeKey,rows]of missing){
  const row=rows[0],code=text(row.code),name=text(row.desc),desc=descriptionKey(name),uom=unit(row.uom);
  const reject=reason=>unmatched.push({code,reason});
  if(raw.has(codeKey)||!desc||!uom||rows.some(r=>descriptionKey(r.desc)!==desc||unit(r.uom)!==uom||!Number.isFinite(Number(r.qty))||Number(r.qty)<=0)){reject('missing-or-conflicting-source-data');continue;}
  const candidates=finishedProducts.filter(p=>descriptionKey(p.name)===desc&&unit(p.uom)===uom);
  if(!candidates.length){reject('no-exact-description-and-unit');continue;}
  const definitions=[];let invalid=false;
  for(const p of candidates){
   const categoryKey=text(p.categoryKey||p.category||p.catKey||p.categoryId),category=cats.get(norm(categoryKey));
   const cb=category&&(category.bom||category.components||category.distintaBase),fb=p.components||p.bom||p.distintaBase;
   const bom=Array.isArray(cb)&&cb.length?cb:Array.isArray(fb)?fb:[];
   const resolved=policyFor(p,row,category,bom);
   if(!categoryKey||!category||!bom.length||!resolved.ok||!resolved.policy){invalid=true;break;}
   const policy=p.ddtConsumption;
   const definition={categoryKey: norm(categoryKey),bom,components:p.components||[],policy:{version:policy.version,mode:policy.mode||'',inputUom:policy.inputUom||'',inputUoms:policy.inputUoms||[],productUom:policy.productUom||'',categoryKey:policy.categoryKey,bomSource:policy.bomSource||'',sourceBomHash:policy.sourceBomHash,components:policy.components||[]}};
   definitions.push({product:p,hash:hash(definition)});
  }
  if(invalid||new Set(definitions.map(d=>d.hash)).size!==1){reject('ambiguous-or-unvalidated-definition');continue;}
  definitions.sort((a,b)=>norm(a.product.code).localeCompare(norm(b.product.code))||text(a.product.id).localeCompare(text(b.product.id)));
  const ref=definitions[0].product,definitionHash=definitions[0].hash;
  matches.push({code,name,uom:text(row.uom),categoryKey:text(ref.categoryKey||ref.category||ref.catKey||ref.categoryId),components:structuredClone(ref.components||[]),policy:structuredClone(ref.ddtConsumption),referenceIds:definitions.map(d=>d.product.id),referenceCodes:definitions.map(d=>d.product.code),definitionHash,descriptionHash:hash(desc),documentKey:ddt.key,xmlHash:ddt.xmlHash});
 }
 return {matches,unmatched};
}
export function matchedProduct(match,{at,sourceSha}){
 const evidence={sourceSha,rule:'Exact full description and unit; all matching validated definitions agree',referenceProductIds:match.referenceIds,referenceCodes:match.referenceCodes,definitionHash:match.definitionHash,descriptionHash:match.descriptionHash,documentKey:match.documentKey,xmlHash:match.xmlHash};
 const {backup,...inheritedPolicy}=match.policy;
 return {code:match.code,codeLower:norm(match.code),name:match.name,nameLower:norm(match.name),uom:match.uom,categoryKey:match.categoryKey,categoryKeyLower:norm(match.categoryKey),components:match.components,source:'DaneaExactCatalogMatch',catalogMatch:{version:1,mode:'exact-description-unit',...evidence},ddtConsumption:{...inheritedPolicy,approvedBy:'hub-ddt-exact-catalog-match',approvedAt:at,approvalReference:'Inherited existing validated catalogue definition; exact match under configured automatic matching policy',evidence}};
}
