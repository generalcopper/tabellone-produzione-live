import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
// Authorized 24 October 2026: three platform counters in the existing iLovePaghe footer.
// Normalize only the verified module cache key before checking every earlier bundle invariant.
export const ILP_BASELINE_HASH='793cf2cadd0cf9130a4225c5cbecaba55cc4458e9418afbdfd02e83bfcce9302';
// 24 December 2026. Invert only the ILP import key before the December
// service-monitor guard checks the complete original bundle.
const BEFORE_TOTALS='626f7b4ea2533d84c5f33b4ccbea559106c5609c88672dd2fa62ae61a36bd6b9';
export function restoreILPTotalsImport(bundle){
 const hash=createHash('sha256').update(readFileSync(new URL('../public/minimal-originale/warehouse-assets/warehouse-ilovepaghe.js',import.meta.url))).digest('hex');
 const current='./warehouse-ilovepaghe.js?v='+hash;
 assert.equal(bundle.split(current).length,2,'iLovePaghe import must match its content exactly once');
 return bundle.replace(current,'./warehouse-ilovepaghe.js?v='+BEFORE_TOTALS);
}
export function restoreILPCockpitImport(bundle){
 const current='./warehouse-ilovepaghe.js?v='+BEFORE_TOTALS;
 assert.equal(bundle.split(current).length,2,'Intermediate ILP import must match the verified pre-totals module');
 return bundle.replace(current,'./warehouse-ilovepaghe.js?v='+ILP_BASELINE_HASH);
}
