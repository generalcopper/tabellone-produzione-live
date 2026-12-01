'use strict';
const { createHash, verify } = require('node:crypto');
const PURPOSE = 'picking-whatsapp-brt-labels';
const TTL = 15 * 60 * 1000;
const PUBLIC_KEY = '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAi9z5IJ8UTIWDXlyHdR4WkFJS18XhKyf8UFweGplEnjY=\n-----END PUBLIC KEY-----\n';
const canonical = v => Array.isArray(v) ? '[' + v.map(canonical).join(',') + ']' :
  v && typeof v === 'object' ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}' : JSON.stringify(v);
const sha = v => createHash('sha256').update(v).digest('hex');
const hash = v => sha(canonical(v));
const hex = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
function exact(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).sort().join(',') === keys.split(',').sort().join(',');
}
function validEvent(e, now = Date.now()) {
  if (!exact(e, 'version,purpose,eventId,issuedAt,runId,finishedAt,prints') ||
      e.version !== 1 || e.purpose !== PURPOSE || !hex(e.eventId) ||
      !Number.isSafeInteger(e.issuedAt) || Math.abs(now - e.issuedAt) > 60000 ||
      !Number.isSafeInteger(e.finishedAt) || e.finishedAt > now + 60000 || e.finishedAt < now - TTL ||
      !/^[A-Za-z0-9_-]{1,120}$/.test(e.runId || '') ||
      !Array.isArray(e.prints) || !e.prints.length || e.prints.length > 20) return false;
  const batches = new Set();
  for (const p of e.prints) {
    if (!exact(p, 'batch,receiptSha256,pdfSha256,labels,printedAt') ||
        !/^[a-f0-9]{24}$/.test(p.batch || '') || batches.has(p.batch) ||
        !hex(p.receiptSha256) || !hex(p.pdfSha256) || !Number.isSafeInteger(p.labels) || p.labels < 1 || p.labels > 1000 ||
        !Number.isSafeInteger(p.printedAt) || p.printedAt < now - TTL || p.printedAt > e.finishedAt) return false;
    batches.add(p.batch);
  }
  return e.eventId === hash(e.prints) && e.prints.every((p, i) => !i || e.prints[i-1].batch < p.batch);
}
function authorized(raw, signature, now = Date.now(), publicKey = PUBLIC_KEY) {
  try {
    if (!Buffer.isBuffer(raw) || raw.length > 8192 || !/^[A-Za-z0-9+/]{86}==$/.test(signature || '')) return null;
    const event = JSON.parse(raw.toString('utf8'));
    if (!validEvent(event, now) || !verify(null, Buffer.concat([Buffer.from('LGControlCenter/BrtMonitor/v1\n'), raw]),
      publicKey, Buffer.from(signature, 'base64'))) return null;
    return event;
  } catch (_) { return null; }
}
module.exports = { PURPOSE, TTL, PUBLIC_KEY, canonical, sha, hash, validEvent, authorized };
