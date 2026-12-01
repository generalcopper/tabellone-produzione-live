'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync, sign } = require('node:crypto');
const p = require('./vendor/brt-protocol.cjs');
const now = Date.now(), pair = generateKeyPairSync('ed25519');
const fixture = () => {
  const prints = [{ batch: 'a'.repeat(24), receiptSha256: 'b'.repeat(64), pdfSha256: 'c'.repeat(64), labels: 10, printedAt: now - 1000 }];
  return { version: 1, purpose: p.PURPOSE, eventId: p.hash(prints), issuedAt: now, runId: '2026-12-01_1300', finishedAt: now, prints };
};
const signed = e => { const raw = Buffer.from(JSON.stringify(e)); return { raw, signature: sign(null, Buffer.concat([Buffer.from('LGControlCenter/BrtMonitor/v1\n'), raw]), pair.privateKey).toString('base64') }; };
test('BRT authenticates exact signed fresh print facts with a distinct purpose', () => {
  const event = fixture(), { raw, signature } = signed(event);
  assert.deepEqual(p.authorized(raw, signature, now, pair.publicKey), event);
  assert.equal(p.authorized(Buffer.from(raw.toString().replace('"labels":10','"labels":11')), signature, now, pair.publicKey), null);
  assert.equal(p.authorized(raw, signature, now), null);
  for (const change of [{ purpose: 'monitor' }, { issuedAt: now - 60001 }, { issuedAt: now + 60001 }, { extra: 'unexpected' }]) {
    const bad = signed({ ...fixture(), ...change });
    assert.equal(p.authorized(bad.raw, bad.signature, now, pair.publicKey), null);
  }
});
test('BRT rejects stale, zero, duplicate, inconsistent and unbounded counts', () => {
  for (const labels of [0, -1, 1.5, '10', 1001]) {
    const e = fixture(); e.prints[0].labels = labels; e.eventId = p.hash(e.prints);
    assert.equal(p.validEvent(e, now), false);
  }
  for (const patch of [{ printedAt: now - p.TTL - 1 }, { printedAt: now + 1 }, { receiptSha256: 'bad' }]) {
    const e = fixture(); Object.assign(e.prints[0], patch); e.eventId = p.hash(e.prints); assert.equal(p.validEvent(e, now), false);
  }
  const duplicate = fixture(); duplicate.prints.push(duplicate.prints[0]); duplicate.eventId = p.hash(duplicate.prints);
  assert.equal(p.validEvent(duplicate, now), false);
  const mismatch = fixture(); mismatch.eventId = 'd'.repeat(64); assert.equal(p.validEvent(mismatch, now), false);
});
