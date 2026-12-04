import {createHash} from 'node:crypto';
import {compQtyPerUnit} from './legacy-parser.mjs';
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
  const agent=isAgenti(ddt.warehouse), needs=new Map();
  for(const row of ddt.rows){
    if(!text(row.code)){if(skipNoCode)continue;return fail('Riga senza codice articolo');}
    const fp=fps.get(norm(row.code));if(!fp)return fail('Prodotto finito da configurare',{code:row.code});
    // Negative/invalid quantities need an explicit review; never turn a return into a sale.
    const q=Number(row.qty);if(!Number.isFinite(q)||q<0)return fail('Quantità da verificare',{code:row.code});
    if(!Number.isSafeInteger(q))return fail('Quantità DDT non intera: verifica necessaria, nessun arrotondamento',{code:row.code});
    const count=q;if(!count)continue;
    if(!discharge)continue;
    if(agent){const k=norm(row.code),it=needs.get(k)||{code:text(row.code),name:text(fp.name||row.desc||row.code),uom:text(fp.uom||row.uom||'pz'),qty:0};it.qty+=count;needs.set(k,it);continue;}
    const cat=cats.get(norm(fp.categoryKey||fp.category||fp.catKey||fp.categoryId));
    const cb=cat&&(cat.bom||cat.components||cat.distintaBase),fb=fp.components||fp.bom||fp.distintaBase;
    const bom=Array.isArray(cb)&&cb.length?cb:Array.isArray(fb)?fb:[];let valid=0;
    for(const c of bom){
      const code=text(c.code),k=norm(code);if(!code||fps.has(k))continue;
      const p=prods.get(k),macro=norm(rawCats.get(norm(p?.category))?.macro);
      if(macro && !['materie_prime','imballaggi'].includes(macro))continue;
      const per=compQtyPerUnit(c);if(!Number.isFinite(per)||per<=0)continue;valid++;
      const it=needs.get(k)||{code,name:text(p?.name||c.name||c.articolo||code),uom:text(c.uom),qty:0};it.qty+=per*count;needs.set(k,it);
    }
    if(!valid)return fail('Distinta base da configurare',{code:row.code});
  }
  if(!discharge)return {ok:true,movements:[],allocations:[],finishedAllocations:[],autoDischarge:false};
  if(!needs.size)return skipNoCode?{ok:true,movements:[],allocations:[],finishedAllocations:[],autoDischarge:false}:fail('Nessun movimento calcolabile');
  const stock=new Map();
  for(const mv of agent?finishedInventoryMovements:inventoryMovements){
    const k=norm(mv.code);if(!needs.has(k))continue;
    const n=Number(mv.qty);if(!Number.isSafeInteger(n))return fail('Giacenza con quantità non intera: verifica necessaria',{code:mv.code});
    const q=Math.round(n)*(String(mv.type).toUpperCase()==='OUT'?-1:1);
    const wh=agent?'prodotti_finiti':warehouse(mv.warehouse||mv.site||mv.magazzino||mv.location);
    const customer=agent?'':text(mv.customer||mv.supplierName||mv.supplier);
    const id=JSON.stringify([k,wh,norm(customer)]),old=stock.get(id)||{code:k,warehouse:wh,customer,qty:0};old.qty+=q;stock.set(id,old);
  }
  const movements=[],allocations=[],finishedAllocations=[];
  for(const [k,item]of needs){
    const required=Math.round(item.qty);if(!Number.isSafeInteger(required)||Math.abs(item.qty-required)>1e-8)return fail('Distinta con quantità frazionaria: verifica necessaria, nessun arrotondamento',{code:item.code});if(required<=0)return fail('Quantità distinta inferiore all’unità',{code:item.code});
    const bins=[...stock.values()].filter(x=>x.code===k);let remaining=required;
    const totals=new Map((agent?['prodotti_finiti']:whs).map(w=>[w,bins.filter(x=>x.warehouse===w).reduce((s,x)=>s+x.qty,0)]));
    const available=[...totals.values()].reduce((s,x)=>s+Math.max(0,x),0);
    if(available<required)return fail('Giacenza insufficiente',{code:item.code,required,available});
    const byWarehouse={cerea:0,concamarise:0,prisma:0};
    for(const [wh,total]of [...totals].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))){
      let quota=Math.min(remaining,Math.max(0,total));
      // Respect each owner's stock instead of attributing the entire warehouse to one supplier.
      for(const bin of bins.filter(x=>x.warehouse===wh&&x.qty>0).sort((a,b)=>b.qty-a.qty||a.customer.localeCompare(b.customer))){
        const qty=Math.min(quota,bin.qty);if(!qty)continue;
        const mv={type:'OUT',code:item.code,item:item.name,uom:item.uom,qtyRaw:`${qty} ${item.uom}`.trim(),qty,date:ddt.date,source:'DaneaXML',warehouse:wh,docType:'DDT',docNum:ddt.number,docDateRaw:ddt.date,daneaDdtKey:ddt.key,note:`Scarico ${agent?'prodotti finiti':'componenti'} per DDT ${ddt.number} del ${ddt.date} (DaneaXML)`};
        if(!agent){mv.customer=bin.customer;mv.rawText='';byWarehouse[wh]+=qty;}
        movements.push({collection:agent?'finishedInventoryMovements':'inventoryMovements',data:mv});
        bin.qty-=qty;quota-=qty;remaining-=qty;if(!quota)break;
      }
      if(!remaining)break;
    }
    if(remaining)return fail('Ripartizione giacenza da verificare',{code:item.code});
    const allocation={code:item.code,name:item.name,uom:item.uom,qty:required};
    if(agent)finishedAllocations.push({...allocation,warehouse:'prodotti_finiti'});else allocations.push({...allocation,byWarehouse});
  }
  if(movements.length>150)return fail('Documento troppo ampio per una conferma unica');
  return {ok:true,movements,allocations,finishedAllocations,autoDischarge:true};
}
