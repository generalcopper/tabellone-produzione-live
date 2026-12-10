/* Explicit, reviewed per-product DDT consumption. No guessing from names or units. */
import {createHash} from 'node:crypto';
const norm=v=>String(v??'').trim().toLowerCase();
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export const unit=v=>norm(v).replace(/\.$/,'');
export function bomSignature(bom){
  return hash((bom||[]).map(c=>({code:norm(c.code),productId:String(c.productId||''),qty:c.qty??null,qtyRaw:String(c.qtyRaw||''),uom:unit(c.uom)})));
}
export function policyFor(fp,row,category,bom){
  const p=fp.ddtConsumption;
  if(p==null)return {ok:true,policy:null};
  const failure=()=>({ok:false,reason:'Regola di consumo da riconfermare: unità o distinta cambiate',reasonCode:'consumption-policy-mismatch',code:row.code});
  if(p.version===2){
    // The owner requested the previous counting method. Bind it to the inspected
    // product, units and exact BOM; never infer a mass/volume/piece conversion.
    const categoryBom=category&&(category.bom||category.components||category.distintaBase);
    const source=Array.isArray(categoryBom)&&categoryBom.length?'category':'product';
    if(p.mode!=='legacy-nearest'||p.approved!==true||!p.approvedBy||!p.approvedAt||!p.evidence?.sourceSha||!Array.isArray(p.inputUoms)||!p.inputUoms.length)return failure();
    if(!p.inputUoms.every(x=>typeof x==='string'&&unit(x)===x)||!p.inputUoms.includes(unit(row.uom))||unit(fp.uom)!==p.productUom)return failure();
    if(norm(fp.categoryKey||fp.category||fp.catKey||fp.categoryId)!==norm(p.categoryKey)||source!==p.bomSource||!bom.length||bomSignature(bom)!==p.sourceBomHash)return failure();
    return {ok:true,policy:{...p,id:hash(p),productCode:row.code,inputUom:unit(row.uom),components:bom,legacyNearest:true}};
  }
  if(p.version!==1||p.approved!==true||!String(p.approvedBy||'').trim()||!p.approvedAt||!Array.isArray(p.components)||!p.components.length||p.components.length>50)return failure();
  if(unit(row.uom)!==unit(p.inputUom)||unit(fp.uom)!==unit(p.inputUom)||!unit(p.inputUom))return failure();
  if(norm(fp.categoryKey||fp.category||fp.catKey||fp.categoryId)!==norm(p.categoryKey)||norm(category?.key||category?.id)!==norm(p.categoryKey)||bomSignature(bom)!==p.sourceBomHash)return failure();
  const original=new Map(bom.map(c=>[norm(c.code),c]));
  if(original.size!==bom.length||original.size!==p.components.length)return failure();
  const seen=new Set();
  for(const c of p.components){
    const k=norm(c.code),base=original.get(k);
    if(!base||seen.has(k)||unit(c.uom)!==unit(base.uom)||!['exact','ceil'].includes(c.rounding)||typeof c.qty!=='number'||!Number.isFinite(c.qty)||c.qty<=0)return failure();
    if(c.rounding==='ceil'&&!['pz','nr'].includes(unit(c.uom)))return failure();
    seen.add(k);
  }
  return {ok:true,policy:{...p,id:hash(p),productCode:row.code}};
}
export function blockedDetails(result,ddt){
  return {reasonCode:result.reasonCode||(result.reason.includes('frazionaria')?'fractional-consumption':result.reason==='Giacenza insufficiente'?'insufficient-stock':'needs-review'),
    requiredExact:result.requiredExact??null,unit:result.unit||'',...(result.alias?{alias:result.alias,codes:result.codes}:{}),
    ...(result.missingProducts?.length?{missingProducts:result.missingProducts}:{}),
    documentUnits:[...new Set((ddt.rows||[]).map(r=>unit(r.uom)).filter(Boolean))].sort(),
    recovery:'retry-after-input-change',automaticRounding:false};
}
export function failureSignature(ddt,result,context,revision){
  // Includes only planning inputs. Never persists names or customer data in the diagnostic fingerprint.
  return hash({ddt:[ddt.key,ddt.xmlHash,ddt.rows?.map(r=>[r.code,r.qty,r.uom])],revision,
    reason:[result.reason,result.code,result.required,result.available,result.requiredExact,result.reasonCode,result.missingProducts],
    aliasInputs:context.products.map(p=>[p.code,p.alias,p.aliasName,p.uom,p.um,p.category]),rawCategories:context.categories.map(c=>[c.key||c.id,c.macro]),
    products:context.finishedProducts.map(p=>[p.code,p.uom,p.categoryKey,p.components,p.bom,p.distintaBase,p.ddtConsumption]),
    categories:context.finishedProductCategories.map(c=>[c.key||c.id,c.bom,c.components,c.distintaBase])});
}
