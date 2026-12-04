'use strict';
const { verify } = require('node:crypto');
const { PUBLIC_KEY, hash } = require('./brt-protocol.cjs');
const PURPOSE = 'picking-whatsapp-brt-health';
const STALE = 5 * 60000;
const DEBOUNCE = 90 * 1000;
const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).sort().join(',') === keys.split(',').sort().join(',');
const keyFor = p => hash({ code:p.code, orders:p.orders, scope:p.scope });
function validEvent(e, now = Date.now()) {
  if (!exact(e,'version,purpose,issuedAt,observedAt,problems') || e.version !== 1 || e.purpose !== PURPOSE ||
      !Number.isSafeInteger(e.issuedAt) || Math.abs(now-e.issuedAt)>60000 ||
      !Number.isSafeInteger(e.observedAt) || Math.abs(now-e.observedAt)>60000 ||
      !Array.isArray(e.problems) || e.problems.length>20) return false;
  const keys = new Set();
  for (const p of e.problems) {
    if (!exact(p,'key,code,orders,scope') || !/^[A-Z_]{3,80}$/.test(p.code || '') ||
        !['browser','cycle','monitor','orders','labels','bordero','relay','schedule'].includes(p.scope) ||
        !Array.isArray(p.orders) || p.orders.length>20 || p.orders.some(v=>!/^\d{1,20}$/.test(v)) ||
        new Set(p.orders).size!==p.orders.length || p.orders.join(',')!==[...p.orders].sort().join(',') ||
        p.key!==keyFor(p) || keys.has(p.key)) return false;
    keys.add(p.key);
  }
  return true;
}
function authorized(raw, signature, now = Date.now(), publicKey = PUBLIC_KEY) {
  try {
    if (!Buffer.isBuffer(raw) || raw.length>8192 || !/^[A-Za-z0-9+/]{86}==$/.test(signature || '')) return null;
    const event=JSON.parse(raw.toString('utf8'));
    if (!validEvent(event,now) || !verify(null,Buffer.concat([Buffer.from('LGControlCenter/BrtMonitor/v1\n'),raw]),publicKey,Buffer.from(signature,'base64'))) return null;
    return event;
  } catch { return null; }
}
module.exports={PURPOSE,STALE,DEBOUNCE,keyFor,validEvent,authorized};
