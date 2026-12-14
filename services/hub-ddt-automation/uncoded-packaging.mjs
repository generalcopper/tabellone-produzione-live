// A blank code never authorizes a discharge. Only an approved single-row service
// with an independently verified Danea source can use the configured BOM.
import {digest, norm, plan} from './planner.mjs';
import {bomSignature, unit} from './consumption-policy.mjs';
import {descriptionKey} from './catalog-match.mjs';
import {stockUnit} from './shared-alias.mjs';

export function packagingKey(doc) {
  const row=doc?.rows?.[0];
  if (!Array.isArray(doc?.rows) || doc.rows.length!==1 || row?.code!=='' ||
      !descriptionKey(row.desc) || !descriptionKey(doc.customer) ||
      norm(doc.warehouse)!=='produzione' || unit(row.uom)!=='kg') return null;
  return digest(['packaging-v1',descriptionKey(doc.customer),norm(doc.warehouse),
    descriptionKey(row.desc),unit(row.uom)]);
}

const refused=reason=>({ok:false,reason,reasonCode:'packaging-review'});

export function packagingPlan(ddt,context,cfg,proof) {
  const rule=cfg?.uncodedPackaging, key=packagingKey(ddt);
  if (!key || !rule || rule.enabled!==true || rule.version!==1 || rule.match!==key) return null;
  const raw=proof?.document, row=ddt.rows[0];
  if (!rule.approvedAt || !rule.approvedBy || !rule.sourceSha || !rule.referenceKey ||
      !rule.validFrom || !cfg.cutoverDate || ddt.date<cfg.cutoverDate || ddt.date<rule.validFrom ||
      ddt.key!==ddt.number+'__'+ddt.date || ddt.source!=='DaneaReadOnly' || !ddt.sourceId ||
      !proof?.generation || proof.generation!==cfg.source?.generation || !proof.sha256 ||
      proof.sha256!==cfg.source?.sha256 || packagingKey(raw)!==key ||
      raw.key!==ddt.key || raw.sourceId!==ddt.sourceId || raw.hash!==ddt.xmlHash ||
      raw.rows[0].qty!==row.qty || !Number.isSafeInteger(row.qty) || row.qty<=0) {
    return refused('Confezionamento da verificare: sorgente o quantità non confermata');
  }
  const categories=context.finishedProductCategories.filter(c=>norm(c.key||c.id)===norm(rule.categoryKey));
  const bom=categories[0]?.bom;
  if (categories.length!==1 || !Array.isArray(bom) || !bom.length ||
      bomSignature(bom)!==rule.sourceBomHash) {
    return refused('Confezionamento da verificare: distinta modificata');
  }
  const components=[];
  for (const part of bom) {
    const matches=context.products.filter(p=>norm(p.code)===norm(part.code));
    if (matches.length!==1 || !part.productId || matches[0].id!==part.productId ||
        stockUnit(part.uom)!=='pz' || stockUnit(matches[0].uom||matches[0].um||part.uom)!=='pz' ||
        !Number.isFinite(part.qty) || part.qty<=0) {
      return refused('Confezionamento da verificare: componente o unità cambiati');
    }
    components.push({code:part.code,uom:part.uom,qty:part.qty,rounding:'exact'});
  }
  // An in-memory key keeps the source rows and both product catalogues unchanged.
  const code='@packaging:'+key;
  if ([...context.finishedProducts,...context.products].some(p=>norm(p.code)===code))
    return refused('Confezionamento da verificare: identificativo ambiguo');
  const fp={code,uom:'kg',categoryKey:rule.categoryKey,ddtConsumption:{
    version:1,approved:true,approvedAt:rule.approvedAt,approvedBy:rule.approvedBy,
    categoryKey:rule.categoryKey,inputUom:'kg',sourceBomHash:rule.sourceBomHash,components}};
  const result=plan({...ddt,rows:[{...row,code}]},
    {...context,finishedProducts:[...context.finishedProducts,fp]});
  if (!result.ok) return result;
  return {...result,packaging:{version:1,match:key,categoryKey:rule.categoryKey,
    sourceBomHash:rule.sourceBomHash,referenceKey:rule.referenceKey,sourceSha:rule.sourceSha}};
}
