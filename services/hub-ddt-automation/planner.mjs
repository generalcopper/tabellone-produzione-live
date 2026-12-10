import {createHash} from 'node:crypto';
import {compQtyPerUnit} from './legacy-parser.mjs';
import {policyFor} from './consumption-policy.mjs';
import {sharedAliasResolver} from './shared-alias.mjs';
export const norm=v=>String(v??'').trim().toLowerCase();
const text=v=>String(v??'').trim();
export const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export const isAgenti=v=>norm(v)==='agenti'||(norm(v).includes('magazzino')&&norm(v).includes('agenti'));
const warehouse=v=>norm(v).includes('prisma')?'prisma':norm(v).includes('conca')?'concamarise':'cerea';
const whs=['cerea','concamarise','prisma'];
const fail=(reason,details={})=>({ok:false,reason,...details});

/** Pure plan. Does not read or write Firestore and never modifies its inputs. */
export function plan(ddt,{finishedProducts=[],finishedProductCategories=[],products=[],categories=[],inventoryMovements=[],finishedInventoryMovements=[]},{discharge=true,skipNoCode=false}={}){
  if(!ddt?.key || !Array.isArray(ddt.rows)||!ddt.rows.length) return fail('Documento privo di righe');
  const fps=new Map(),cats=new Map(),prods=new Map(),rawCats=new Map();
  for(const fp of finishedProducts){const k=norm(fp.code);if(!k)continue;if(fps.has(k))return fail('Codice PF duplicato',{code:fp.code});fps.set(k,fp);}
  for(const c of finishedProductCategories)cats.set(norm(c.key||c.id),c);
  for(const p of products)prods.set(norm(p.code),p);
  for(const c of categories)rawCats.set(norm(c.key||c.id),c);
  // Report all missing catalogue codes together; names and counterparties stay out of diagnostics.
  const missing=new Map();
  for(const [index,row] of ddt.rows.entries()){
    const k=norm(row.code);if(!k||fps.has(k))continue;
    const item=missing.get(k)||{code:text(row.code),units:[],rowNumbers:[]};
    const uom=norm(row.uom);if(uom&&!item.units.includes(uom))item.units.push(uom);
    item.rowNumbers.push(index+1);missing.set(k,item);
  }
  const missingProducts=[...missing.values()];
  const agent=isAgenti(ddt.warehouse), needs=new Map(),approvedNeeds=new Map(),legacyNeeds=new Map(),consumptionPolicies=new Map();
  for(const row of ddt.rows){
    if(!text(row.code)){if(skipNoCode)continue;return fail('Riga senza codice articolo');}
    const fp=fps.get(norm(row.code));if(!fp)return fail('Prodotto finito da configurare',{code:row.code,reasonCode:'missing-finished-products',missingProducts});
    const cat=cats.get(norm(fp.categoryKey||fp.category||fp.catKey||fp.categoryId));
    const cb=cat&&(cat.bom||cat.components||cat.distintaBase),fb=fp.components||fp.bom||fp.distintaBase;
    const baseBom=Array.isArray(cb)&&cb.length?cb:Array.isArray(fb)?fb:[];
    const resolved=policyFor(fp,row,cat,baseBom);if(!resolved.ok)return resolved;
    const policy=resolved.policy,legacy=policy?.legacyNearest===true;
    // Negative/invalid quantities need an explicit review; never turn a return into a sale.
    const q=Number(row.qty);if(!Number.isFinite(q)||q<0)return fail('Quantità da verificare',{code:row.code});
    const count=legacy?Math.round(q):q;
    if(!Number.isSafeInteger(count))return fail('Quantità DDT non intera: verifica necessaria, nessun arrotondamento',{code:row.code});
    if(!count)continue;
    if(!discharge)continue;
    if(policy)consumptionPolicies.set(norm(row.code),{productCode:row.code,policyId:policy.id,inputUom:policy.inputUom,sourceBomHash:policy.sourceBomHash,...(legacy?{mode:'legacy-nearest'}:{})});
    if(agent){const k=norm(row.code),it=needs.get(k)||{code:text(row.code),name:text(fp.name||row.desc||row.code),uom:text(fp.uom||row.uom||'pz'),qty:0};it.qty+=count;needs.set(k,it);continue;}
    const bom=policy?policy.components:baseBom;let valid=0;
    for(const c of bom){
      const code=text(c.code),k=norm(code),p=prods.get(k),rawCategory=rawCats.get(norm(p?.category));
      const macro=norm(rawCategory?.macro||rawCategory?.macroGroup||rawCategory?.group)||(rawCategory?(norm(rawCategory.key||rawCategory.id)==='materie_prime'?'materie_prime':'imballaggi'):'');
      // A component may also be sold separately. Its explicit inventory category
      // determines the ledger; being sellable must not silently remove it from a BOM.
      const inventoryComponent=!!p&&!!rawCategory&&['materie_prime','imballaggi'].includes(macro);
      if(!code||(fps.has(k)&&!inventoryComponent)){if(policy&&!legacy)return fail('Componente della regola non disponibile',{code,reasonCode:'consumption-policy-component'});continue;}
      if((policy&&!legacy&&!p)||(macro && !['materie_prime','imballaggi'].includes(macro))){if(policy&&!legacy)return fail('Componente della regola non disponibile',{code,reasonCode:'consumption-policy-component'});continue;}
      const per=policy&&!legacy?c.qty:compQtyPerUnit(c);if(!Number.isFinite(per)||per<=0)continue;valid++;
      const target=legacy?legacyNeeds:policy?approvedNeeds:needs,group=policy&&!legacy?JSON.stringify([norm(row.code),policy.id,k]):k;
      const it=target.get(group)||{code,name:text(p?.name||c.name||c.articolo||code),uom:text(c.uom),qty:0,...(policy&&!legacy?{rounding:c.rounding}: {})};it.qty+=per*count;target.set(group,it);
    }
    if(!valid)return fail('Distinta base da configurare',{code:row.code});
  }
  if(!discharge)return {ok:true,movements:[],allocations:[],finishedAllocations:[],autoDischarge:false};
  for(const item of legacyNeeds.values()){
    // The original Hub aggregates a shared component over the whole DDT before
    // rounding once, including components measured in kg/l. Preserve that rule.
    const qty=Math.round(item.qty);if(!Number.isSafeInteger(qty)||qty<0)return fail('Quantità distinta non valida',{code:item.code});
    if(!qty)continue;
    const k=norm(item.code),it=needs.get(k)||{code:item.code,name:item.name,uom:item.uom,qty:0};it.qty+=qty;needs.set(k,it);
  }
  for(const item of approvedNeeds.values()){
    const rounded=Math.round(item.qty),nearInteger=Math.abs(item.qty-rounded)<=1e-8;
    const qty=nearInteger?rounded:item.rounding==='ceil'?Math.ceil(item.qty):NaN;
    if(!Number.isSafeInteger(qty)||qty<=0)return fail('Consumo confermato non intero: verifica necessaria',{code:item.code,requiredExact:item.qty,unit:item.uom,reasonCode:'confirmed-consumption-not-integer'});
    const k=norm(item.code),it=needs.get(k)||{code:item.code,name:item.name,uom:item.uom,qty:0};it.qty+=qty;needs.set(k,it);
  }
  if(!needs.size){
    if(legacyNeeds.size)return {ok:true,movements:[],allocations:[],finishedAllocations:[],autoDischarge:true,consumptionPolicies:[...consumptionPolicies.values()]};
    return skipNoCode?{ok:true,movements:[],allocations:[],finishedAllocations:[],autoDischarge:false}:fail('Nessun movimento calcolabile');
  }
  const resolve=sharedAliasResolver(products,categories,finishedProducts);
  const resolutions=new Map([...needs].map(([k,item])=>[k,agent?{codes:[k],alias:''}:resolve(item)]));
  const relevant=new Set([...resolutions.values()].flatMap(r=>r.codes)),stock=new Map();
  for(const mv of agent?finishedInventoryMovements:inventoryMovements){
    const k=norm(mv.code);if(!relevant.has(k))continue;
    const n=Number(mv.qty);if(!Number.isSafeInteger(n))return fail('Giacenza con quantità non intera: verifica necessaria',{code:mv.code});
    const q=n*(String(mv.type).toUpperCase()==='OUT'?-1:1);
    const wh=agent?'prodotti_finiti':warehouse(mv.warehouse||mv.site||mv.magazzino||mv.location);
    const customer=agent?'':text(mv.customer||mv.supplierName||mv.supplier);
    const id=JSON.stringify([k,wh,norm(customer)]),old=stock.get(id)||{code:k,warehouse:wh,customer,qty:0};old.qty+=q;stock.set(id,old);
  }
  const binsFor=k=>[...stock.values()].filter(x=>x.code===k);
  const totalsFor=k=>new Map((agent?['prodotti_finiti']:whs).map(w=>[w,binsFor(k).filter(x=>x.warehouse===w).reduce((s,x)=>s+x.qty,0)]));
  const availableFor=k=>[...totalsFor(k).values()].reduce((s,x)=>s+Math.max(0,x),0);
  const movements=[],allocations=[],finishedAllocations=[];
  for(const [k,item]of needs){
    const required=Math.round(item.qty);if(!Number.isSafeInteger(required)||Math.abs(item.qty-required)>1e-8)return fail('Distinta con quantità frazionaria: verifica necessaria, nessun arrotondamento',{code:item.code,requiredExact:item.qty,unit:item.uom,reasonCode:'fractional-consumption'});if(required<=0)return fail('Quantità distinta inferiore all’unità',{code:item.code});
    const resolved=resolutions.get(k),available=resolved.codes.reduce((s,c)=>s+availableFor(c),0);
    if(available<required)return fail('Giacenza insufficiente',{code:item.code,required,available,...(resolved.alias?{unit:item.uom,alias:resolved.alias,codes:resolved.codes.map(c=>prods.get(c).code)}:{})});
    // Keep the BOM code first, then use equivalent codes with the most stock.
    const codes=[k,...resolved.codes.filter(c=>c!==k).sort((a,b)=>availableFor(b)-availableFor(a)||a.localeCompare(b))];
    let remaining=required;
    for(const stockCode of codes){
      if(!remaining)break;
      const bins=binsFor(stockCode),totals=totalsFor(stockCode),byWarehouse={cerea:0,concamarise:0,prisma:0};
      const code=stockCode===k?item.code:prods.get(stockCode).code;
      const name=stockCode===k?item.name:text(prods.get(stockCode).name||resolved.alias||code);
      let allocated=0;
      for(const [wh,total]of [...totals].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))){
        let quota=Math.min(remaining,Math.max(0,total));
        for(const bin of bins.filter(x=>x.warehouse===wh&&x.qty>0).sort((a,b)=>b.qty-a.qty||a.customer.localeCompare(b.customer))){
          const qty=Math.min(quota,bin.qty);if(!qty)continue;
          const mv={type:'OUT',code,item:name,uom:item.uom,qtyRaw:`${qty} ${item.uom}`.trim(),qty,date:ddt.date,source:'DaneaXML',warehouse:wh,docType:'DDT',docNum:ddt.number,docDateRaw:ddt.date,daneaDdtKey:ddt.key,note:`Scarico ${agent?'prodotti finiti':'componenti'} per DDT ${ddt.number} del ${ddt.date} (DaneaXML)`};
          if(resolved.alias){mv.daneaBomCode=item.code;mv.daneaAlias=resolved.alias;}
          if(!agent){mv.customer=bin.customer;mv.rawText='';byWarehouse[wh]+=qty;}
          movements.push({collection:agent?'finishedInventoryMovements':'inventoryMovements',data:mv});
          bin.qty-=qty;quota-=qty;remaining-=qty;allocated+=qty;if(!quota)break;
        }
        if(!remaining)break;
      }
      if(allocated){
        const allocation={code,name,uom:item.uom,qty:allocated,...(resolved.alias?{bomCode:item.code,alias:resolved.alias}:{})};
        if(agent)finishedAllocations.push({...allocation,warehouse:'prodotti_finiti'});else allocations.push({...allocation,byWarehouse});
      }
    }
    if(remaining)return fail('Ripartizione giacenza da verificare',{code:item.code});
  }
  if(movements.length>150)return fail('Documento troppo ampio per una conferma unica');
  return {ok:true,movements,allocations,finishedAllocations,autoDischarge:true,...(consumptionPolicies.size?{consumptionPolicies:[...consumptionPolicies.values()]}:{})};
}
