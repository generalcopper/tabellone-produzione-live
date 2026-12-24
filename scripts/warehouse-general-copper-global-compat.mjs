import {restoreILPTotalsImport} from './warehouse-ilovepaghe-compat.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
const sha=v=>createHash('sha256').update(v).digest('hex');
export const GLOBAL_MODULE='03298d7e02db57770556b770c59f0249ec9572973711a4b28c8558acf8c4cf5b';
export const GLOBAL_LIVE_BASELINE='d263fcd3a5ec17a16088414e7a409a7119ee7a0a1eeffe659fd9be8b6c590d84';
const patches=[["s=o.filter(e=>e.st===`down`||e.st===`warn`),c=o.filter(e=>e.st===`ok`||e.st===`unknown`||e.st===`paused`)", "s=o.filter(e=>e.s.id!==`generalcopper`&&(e.st===`down`||e.st===`warn`)),c=o.filter(e=>e.s.id===`generalcopper`||e.st===`ok`||e.st===`unknown`||e.st===`paused`)"], ["children:c.map(({s:e,st:i})=>(0,H.jsxs)(`button`,{type:`button`,className:`service-tile", "children:c.map(({s:e,st:i})=>e.id===`generalcopper`?(0,H.jsx)(ServiceMonitorDetails.General,{service:e,now:t},e.id):(0,H.jsxs)(`button`,{type:`button`,className:`service-tile"], ["2b4f3315bc606ee396b5252f0b03cb356ebf9c694a2c0793301f19b5d43acfa7", "03298d7e02db57770556b770c59f0249ec9572973711a4b28c8558acf8c4cf5b"]];
// Exact inverse of the authorized binary General Copper service presentation.
export function restoreGeneralCopperGlobal(bundle){
 if(!bundle.includes('ServiceMonitorDetails.General'))return bundle;
 bundle=restoreILPTotalsImport(bundle);
 assert.equal(sha(readFileSync(new URL('../public/minimal-originale/warehouse-assets/warehouse-service-monitors.js',import.meta.url))),GLOBAL_MODULE);
 for(const [before,after] of [...patches].reverse()){
  assert.equal(bundle.split(after).length,2,'Global General Copper hook missing or duplicated');
  bundle=bundle.replace(after,before);
 }
 assert.equal(sha(bundle),GLOBAL_LIVE_BASELINE,'Unrelated live application code changed');
 // The previous scoped Danea labels changed only this import hash in the live main bundle.
 bundle=bundle.replace('2b4f3315bc606ee396b5252f0b03cb356ebf9c694a2c0793301f19b5d43acfa7','3930431ad6f1d499f8db6e05c446e2b5d142cafbe2852e812212c1049e40bd89');
 assert.equal(sha(bundle),'483f87135c6395dd51b5f819213dfb8ac0da33aa2c3924e6a76aa5738b1cc629');
 return bundle;
}
