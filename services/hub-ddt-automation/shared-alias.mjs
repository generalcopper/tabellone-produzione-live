// Match the dashboard's explicit shared aliases; names alone never establish equivalence.
const norm=v=>String(v??'').trim().toLowerCase();
export const aliasKey=v=>norm(v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
export function stockUnit(v){
 const k=norm(v).replace(/\s+/g,'').replace(/[,;:]/g,'').replace(/\.+$/g,'').replace(/º/g,'°');
 const groups={pz:['pz','p.z','pc','pcs','pezzi'],nr:['nr','n','n°','no'],kg:['kg','kgs','k','kilo','kilogrammi','kilogrammo'],lt:['l','lt','ltri','litri','litro'],g:['g','gr','grammi','grammo'],ml:['ml','millilitri','millilitro'],ton:['ton','tons','tonn','tonne','t','tonnellate','tonnellata']};
 return Object.keys(groups).find(u=>groups[u].includes(k))||k;
}
export function sharedAliasResolver(products,categories,finishedProducts){
 // Existing dashboard categories without a macro default to packaging.
 const cat=new Map(categories.map(c=>{const key=norm(c.key||c.id);return [key,norm(c.macro||c.macroGroup||c.group)||(key==='materie_prime'?'materie_prime':'imballaggi')];}));
 // Explicit inventory categories remain authoritative for separately sellable packaging.
 const byCode=new Map(),groups=new Map();
 for(const p of products){
  const code=norm(p.code);if(!code)continue;byCode.set(code,p);
  const alias=aliasKey(p.alias||p.aliasName);
  if(!alias||!['imballaggi','materie_prime'].includes(cat.get(norm(p.category))))continue;
  if(!groups.has(alias))groups.set(alias,new Map());groups.get(alias).set(code,p);
 }
 return item=>{
  const code=norm(item.code),p=byCode.get(code),alias=String(p?.alias||p?.aliasName||'').trim(),members=groups.get(aliasKey(alias));
  const exact={codes:[code],alias:''};
  if(!members?.has(code)||members.size<2)return exact;
  const target=stockUnit(item.uom||p.uom||p.um);
  // The dashboard falls back to the BOM unit when a catalogue unit is absent.
  // Explicitly incompatible units remain tied to their original code.
  if(!target||[...members.values()].some(p=>stockUnit(p.uom||p.um||target)!==target))return exact;
  return {codes:[code,...[...members.keys()].filter(k=>k!==code).sort()],alias};
 };
}
