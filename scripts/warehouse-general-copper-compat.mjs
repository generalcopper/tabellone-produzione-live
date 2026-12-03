import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const previous = "async function I(e){return e?.version===1&&Array.isArray(e.devices)&&e.devices.length===5&&new Set(e.devices.map(e=>e?.id)).size===5&&[\"mac-mini\",\"pc-brt\",\"macbook\",\"pc-windows\",\"mac-mini-lg\"].every(t=>e.devices.some(e=>e?.id===t))&&Array.isArray(e.checks)&&F(e.expiresAt)&&await Wo(e)}";
const reviewed = "async function I(e){return e?.version===1&&Array.isArray(e.devices)&&e.devices.length===6&&new Set(e.devices.map(e=>e?.id)).size===6&&[\"mac-mini\",\"pc-brt\",\"macbook\",\"pc-windows\",\"mac-mini-lg\",\"nuc-general-copper\"].every(t=>e.devices.some(e=>e?.id===t))&&Array.isArray(e.checks)&&F(e.expiresAt)&&await Wo(e)}";
// Restore only the authorized sixth identity before every existing release guard.
export function restoreGeneralCopperInventory(bundle) {
 if(!bundle.includes(reviewed))return bundle;
 assert.equal(bundle.split(reviewed).length,2,'General Copper validator duplicated');
 const original=bundle.replace(reviewed,previous);
 assert.equal(createHash('sha256').update(original).digest('hex'),
  '2e36e889e1fc69e51942b12f43c893ffbaa8522c128248d5234315e52c2fbeb4','Dashboard changed beyond the authorized sixth device');
 return original;
}
