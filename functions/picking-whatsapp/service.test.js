'use strict';
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore, Timestamp: T, FieldValue: F } = require('firebase-admin/firestore');
const { createService, CONFIG, RECIPIENTS, DELIVERIES } = require('./service');
const p = require('./policy');
if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8794') throw Error('Integration tests require isolated local emulator 127.0.0.1:8794');
const projectId = 'demo-picking-whatsapp-tests';
const app = initializeApp({ projectId }, 'whatsapp-tests'), db = getFirestore(app);
const base = 'http://127.0.0.1:8794/emulator/v1/projects/' + projectId + '/databases/(default)/documents';
let offset = 0;
const users = new Map();
const auth = {
  async getUser(uid) { if (!users.has(uid)) throw Object.assign(Error('Missing'), { code: 'auth/user-not-found' }); return users.get(uid); },
  async verifyIdToken(token) {
    if (!['admin-token', 'worker-token'].includes(token)) throw Error('Invalid');
    return { uid: token.split('-')[0], email_verified: true };
  },
};
const service = createService({ db, auth, clock: () => Date.now() + offset });
const admin = body => service.admin('Bearer admin-token', body);
const poll = () => service.worker({ action: 'poll', state: 'READY' });
before(async () => { await fetch(base, { method: 'DELETE' }); });
beforeEach(async () => {
  await fetch(base, { method: 'DELETE' }); users.clear(); offset = 0;
  for (const uid of ['admin', 'worker', 'other']) {
    users.set(uid, { uid, email: uid + '@example.com', emailVerified: true, metadata: { lastSignInTime: new Date().toISOString() } });
    await db.doc('powderUsers/' + uid).set({ enabled: true, isAdmin: uid === 'admin' });
    await db.doc('pickingEmailRecipients/' + uid).set({ enabled: true, email: uid + '@example.com', enabledAt: T.fromMillis(Date.now() - 60000) });
  }
  await db.doc(CONFIG).set({ enabled: true, activatedAt: T.fromMillis(Date.now() - 30000), state: 'READY', heartbeatAt: T.now() });
  await db.doc(RECIPIENTS + '/worker').set({ enabled: true, phone: '+393331234567', revision: 1, enabledAt: T.fromMillis(Date.now() - 60000) });
  await db.doc('pickingWhatsAppPhones/' + p.hash('+393331234567')).set({ uid: 'worker' });
});
after(async () => { await db.terminate(); await deleteApp(app); });
async function notice(id = 'fixture', patch = {}) {
  const mailId = p.PREFIX + id;
  const mail = { to: 'worker@example.com', from: p.MAIL_FROM, replyTo: 'info@generalcoppersrl.com',
    kind: p.KIND, message: { subject: 'Test summary', text: 'Only test data' },
    picking: { uid: 'worker', channel: 'RIEPILOGO', eventId: id, noticeType: 'manual' } };
  await db.doc('email/' + mailId).set(mail);
  await db.doc('pickingEmailDeliveries/' + mailId).set({ uid: 'worker', noticeType: 'manual', channel: 'RIEPILOGO',
    occurredAt: T.now(), createdAt: F.serverTimestamp(), envelopeHash: p.envelopeHash(mail), lastStatus: 'SUCCESS', ...patch });
  return mailId;
}
test('begin returns personalized concise wording and safe facts without changing the source or email', async () => {
  users.get('worker').displayName = 'Marco Rossi';
  await Promise.all(Array.from({ length: 12 }, (_, i) => db.doc('shopifyFbmOrders/order-' + i).set({ active: true, orderId: String(i), linesByLineId: { one: { sku: 'PRODUCT', reservedQty: 1 } } })));
  await db.doc('amzInventory/concamarise/items/PRODUCT').set({ sku: 'PRODUCT', qty: 20, reservedQty: 12 });
  const id = p.PREFIX + 'conversation';
  const raw = '*Ordini FBM da preparare*\nTotale: *12 ordini · 15 prodotti · 200 pz*\n\nSKU: private-catalogue';
  await db.doc(DELIVERIES + '/' + id).set({ producer: 2, kind: 'notice', status: 'PENDING', uid: 'worker',
    phone: '+393331234567', revision: 1, text: raw, channel: 'FBM', noticeType: 'daily',
    occurredAt: T.now(), expiresAt: T.fromMillis(Date.now() + p.TTL) });
  const job = (await poll()).jobs[0];
  const result = await service.worker({ action: 'begin', ...job });
  assert.equal(result.conversation.name, 'Marco'); assert.equal(result.conversation.pendingOrders, 12);
  assert.equal(result.conversation.operations.state, 'checked'); assert.equal(result.conversation.operations.issueCount, 0);
  assert.match(result.text, /^Ciao Marco,/); assert.match(result.text, /12 ordini/);
  assert.doesNotMatch(result.text, /SKU|private|prodotti|200|\n/);
  assert.ok(result.expiresAt > Date.now());
  assert.equal((await db.doc(DELIVERIES + '/' + id).get()).data().text, raw);
  assert.equal((await db.collection('email').get()).size, 0);
});
test('API denies unauthenticated callers and non-admin role aliases', async () => {
  await assert.rejects(service.admin('', { action: 'status' }), e => e.status === 401);
  await db.doc('powderUsers/worker').update({ admin: true, role: 'admin' });
  await assert.rejects(service.admin('Bearer worker-token', { action: 'status' }), e => e.status === 403);
});
test('current stock shortage is included, partial FBM fulfillment deducted, and inventory stays untouched', async () => {
  const order = { active: true, orderId: 'partial', linesByLineId: { a: { sku: 'PRODUCT', title: 'Olio di Neem 1 L', reservedQty: 20, shippedQty: 5, inventoryAppliedQty: 7 } } };
  const stock = { sku: 'PRODUCT', qty: 10, reservedQty: 13 };
  await db.doc('shopifyFbmOrders/partial').set(order);
  await db.doc('amzInventory/concamarise/items/PRODUCT').set(stock);
  await db.doc(DELIVERIES + '/stock-check').set({ producer: 2, kind: 'notice', status: 'PENDING', uid: 'worker', phone: '+393331234567',
    revision: 1, text: '*Ordini FBM da preparare*\nTotale: *99 ordini · 1 prodotto · 99 pz*', channel: 'FBM', noticeType: 'daily', occurredAt: T.now(), expiresAt: T.fromMillis(Date.now() + p.TTL) });
  const job = (await poll()).jobs[0], result = await service.worker({ action: 'begin', ...job });
  assert.equal(result.conversation.pendingOrders, 1);
  assert.equal(result.conversation.operations.issues[0].missing, 3);
  assert.match(result.text, /Olio di Neem 1 L/); assert.match(result.text, /non bastano/);
  assert.doesNotMatch(result.text, /99 ordini|SKU:/);
  assert.deepEqual((await db.doc('amzInventory/concamarise/items/PRODUCT').get()).data(), stock);
  assert.deepEqual((await db.doc('shopifyFbmOrders/partial').get()).data(), order);
});
test('a queued summary is cancelled when its current channel has no pending work', async () => {
  await db.doc(DELIVERIES + '/finished-check').set({ producer: 2, kind: 'notice', status: 'PENDING', uid: 'worker', phone: '+393331234567',
    revision: 1, text: '*Ordini FBM da preparare*\nTotale: *1 ordine · 1 prodotto · 1 pz*', channel: 'FBM', noticeType: 'daily', occurredAt: T.now(), expiresAt: T.fromMillis(Date.now() + p.TTL) });
  const job = (await poll()).jobs[0];
  assert.equal((await service.worker({ action: 'begin', ...job })).cancelled, true);
});
test('recipient saves use optimistic revisions and prevent duplicate numbers', async () => {
  await assert.rejects(admin({ action: 'setRecipient', uid: 'worker', phone: '+393331234567', enabled: true, revision: 0 }), e => e.status === 409);
  await assert.rejects(admin({ action: 'setRecipient', uid: 'other', phone: '+393331234567', enabled: true, revision: 0 }), e => e.status === 409);
  await admin({ action: 'setRecipient', uid: 'worker', phone: '+393331234567', enabled: false, revision: 1 });
  await admin({ action: 'setRecipient', uid: 'other', phone: '+393331234567', enabled: true, revision: 0 });
  assert.equal((await db.doc(RECIPIENTS + '/other').get()).data().enabled, true);
});
test('concurrent polling and begin create a single dispatch; completion is idempotent', async () => {
  const id = await notice();
  const results = await Promise.all([poll(), poll()]);
  const jobs = results.flatMap(r => r.jobs); assert.equal(jobs.length, 1);
  const job = jobs[0];
  const started = await Promise.allSettled([service.worker({ action: 'begin', ...job }), service.worker({ action: 'begin', ...job })]);
  assert.equal(started.filter(r => r.status === 'fulfilled').length, 1);
  const done = { action: 'complete', ...job, outcome: 'SENT', messageId: 'test-provider-id' };
  await service.worker(done); await service.worker(done);
  assert.equal((await db.doc(DELIVERIES + '/' + id).get()).data().status, 'SENT');
  assert.equal((await poll()).jobs.length, 0);
  assert.equal((await db.doc('email/' + id).get()).data().message.text, 'Only test data');
});
test('disabling employee or changing phone after claim cancels dispatch', async () => {
  for (const change of ['employee', 'phone']) {
    await db.doc('pickingEmailRecipients/worker').update({ enabled: true });
    await db.doc('powderUsers/worker').update({ enabled: true });
    await db.doc(RECIPIENTS + '/worker').update({ revision: 1 });
    await notice(change); const job = (await poll()).jobs[0]; assert.ok(job);
    if (change === 'email') await db.doc('pickingEmailRecipients/worker').update({ enabled: false });
    if (change === 'employee') await db.doc('powderUsers/worker').update({ enabled: false });
    if (change === 'phone') await db.doc(RECIPIENTS + '/worker').update({ revision: 2 });
    assert.equal((await service.worker({ action: 'begin', ...job })).cancelled, true);
  }
});
test('activation cutoff and expiry exclude old mail even if the source ledger is inserted later', async () => {
  await notice('old', { occurredAt: T.fromMillis(Date.now() - 60000) });
  await notice('expired', { occurredAt: T.fromMillis(Date.now() - p.TTL - 1000) });
  assert.equal((await poll()).jobs.length, 0);
  assert.equal((await db.collection(DELIVERIES).get()).size, 0);
});
test('a SENDING lease that expires becomes UNKNOWN and is not sent again', async () => {
  const id = await notice(); const job = (await poll()).jobs[0];
  await service.worker({ action: 'begin', ...job }); offset = 121000;
  assert.equal((await poll()).jobs.length, 0);
  assert.equal((await db.doc(DELIVERIES + '/' + id).get()).data().status, 'UNKNOWN');
  await service.worker({ action: 'complete', ...job, outcome: 'SENT', messageId: 'delayed-receipt' });
  assert.equal((await db.doc(DELIVERIES + '/' + id).get()).data().status, 'SENT');
});
test('global pause blocks operational sends; explicit test is deduplicated and unlocks activation', async () => {
  await admin({ action: 'setEnabled', enabled: false });
  await assert.rejects(admin({ action: 'setEnabled', enabled: true }), e => e.status === 409);
  await notice('paused'); assert.equal((await poll()).jobs.length, 0);
  const request = { action: 'sendTest', uid: 'worker', requestId: '12345678-1234-1234-1234-123456789012' };
  await admin(request); await admin(request);
  const job = (await poll()).jobs[0]; assert.ok(job.id.startsWith('test_'));
  await service.worker({ action: 'begin', ...job });
  await service.worker({ action: 'complete', ...job, outcome: 'SENT', messageId: 'test-receipt' });
  await admin({ action: 'setEnabled', enabled: true });
  assert.equal((await poll()).jobs.length, 0);
  assert.equal((await db.doc(CONFIG).get()).data().enabled, true);
});
test('tampered mail envelope and pre-selection mail cannot be sent', async () => {
  const id = await notice('tampered'); await db.doc('email/' + id).update({ 'message.text': 'Changed' });
  await notice('before-selection', { occurredAt: T.fromMillis(Date.now() - 20000) });
  await db.doc(RECIPIENTS + '/worker').update({ enabledAt: T.now() });
  assert.equal((await poll()).jobs.length, 0);
});
test('new channel-separated producer ledgers cannot be imported again as a combined WhatsApp', async () => {
  await notice('direct-producer', { whatsappProducer: 2 });
  assert.equal((await poll()).jobs.length, 0);
  assert.equal((await db.collection(DELIVERIES).get()).size, 0);
  assert.ok((await db.doc(CONFIG).get()).data().cursor);
});
test('cancelling operational FBA work between claim and begin prevents dispatch', async () => {
  const sourcePath = 'amzInventory/concamarise/logs/fba-test';
  await db.doc(sourcePath).set({ kind: 'scarica', status: 'CANCELLED', fileName: 'FBA123456', lines: [{ sku: 'SKU', qty: 4 }] });
  await notice('fba', { sourcePath, noticeType: 'fba' });
  const job = (await poll()).jobs[0]; assert.ok(job);
  assert.equal((await service.worker({ action: 'begin', ...job })).cancelled, true);
});

test('email flag is independent from WhatsApp and direct producer jobs need no email ledger', async () => {
  await db.doc('pickingEmailRecipients/worker').update({ enabled: false });
  await db.doc(RECIPIENTS + '/worker').update({ accountEmail: 'worker@example.com' });
  await db.doc(DELIVERIES + '/direct').set({ producer: 2, kind: 'notice', status: 'PENDING', uid: 'worker',
    phone: '+393331234567', revision: 1, noticeType: 'manual', sourcePath: '', text: 'Test only',
    occurredAt: T.now(), expiresAt: T.fromMillis(Date.now() + 60000) });
  const job = (await poll()).jobs[0]; assert.equal(job.id, 'direct');
  const message = await service.worker({ action: 'begin', ...job });
  assert.match(message.text, /^Ciao,/);
  assert.equal(message.conversation.channel, 'GENERAL');
  assert.equal((await db.collection('email').get()).size, 0);
});
test('read receipts are authenticated, monotonic, and apply only to the latest message', async () => {
  await notice('receipt'); const job = (await poll()).jobs[0];
  await service.worker({ action: 'begin', ...job });
  await service.worker({ action: 'complete', ...job, outcome: 'SENT', messageId: 'msg-1' });
  const deliveredAt = Date.now(), readAt = deliveredAt + 10;
  const receipt = { action: 'receipt', ...job, messageId: 'msg-1', ack: 3, deliveredAt, readAt };
  await assert.rejects(service.worker({ ...receipt, token: '00000000-0000-0000-0000-000000000000' }), e => e.status === 409);
  await service.worker({ ...receipt, ack: 2, deliveredAt: deliveredAt + 20 });
  await service.worker(receipt);
  await service.worker({ ...receipt, ack: 2 });
  assert.equal((await db.doc(RECIPIENTS + '/worker').get()).data().lastReadAt.toMillis(), readAt);
  assert.equal((await db.doc(RECIPIENTS + '/worker').get()).data().lastDeliveredAt.toMillis(), deliveredAt);
  await db.doc(RECIPIENTS + '/worker').update({ lastMessageId: 'newer', lastReadAt: F.delete() });
  await service.worker(receipt);
  assert.equal((await db.doc(RECIPIENTS + '/worker').get()).data().lastReadAt, undefined);
});

const brtProtocol = require('./vendor/brt-protocol.cjs');
async function brtEvent(labels = 10, key = 'a') {
  await db.doc(CONFIG).set({ brtLabelsActivatedAt: T.fromMillis(Date.now() - 30000) }, { merge: true });
  const now = Date.now() + offset;
  const prints = [{ batch: key.repeat(24), receiptSha256: 'b'.repeat(64), pdfSha256: 'c'.repeat(64), labels, printedAt: now - 1000 }];
  return { version: 1, purpose: brtProtocol.PURPOSE, eventId: brtProtocol.hash(prints), issuedAt: now, runId: '2026-12-01_1300', finishedAt: now, prints };
}
test('BRT queues once concurrently, uses actual labels and only WhatsApp enabled recipients independently of email', async () => {
  users.get('worker').displayName = 'Marco Rossi';
  await db.doc('pickingEmailRecipients/worker').update({ enabled: false });
  const event = await brtEvent(10);
  const answers = await Promise.all([service.brt(event), service.brt(event)]);
  assert.equal(answers.filter(x => x.duplicate).length, 1);
  assert.equal((await db.collection(DELIVERIES).where('status','==','PENDING').get()).size, 1);
  const job = (await poll()).jobs[0], result = await service.worker({ action: 'begin', ...job });
  assert.equal(result.conversation.channel, 'BRT'); assert.equal(result.conversation.printedLabels, 10);
  assert.match(result.text, /^Ciao Marco,/); assert.match(result.text, /10/); assert.match(result.text, /BRT/);
  assert.doesNotMatch(result.text, /ordine|ordini|14|ritiro|scorte/);
  await service.worker({ action: 'complete', ...job, outcome: 'SENT', messageId: 'brt-proof-test' });
  assert.equal((await service.brt(event)).duplicate, true);
  assert.equal((await poll()).jobs.length, 0);
  assert.equal((await db.collection('email').get()).size, 0);
});
test('BRT event spanning old and new receipts only counts the newly printed labels', async () => {
  const one = await brtEvent(4, 'a'); await service.brt(one);
  const two = await brtEvent(6, 'd'); two.prints.unshift(one.prints[0]); two.eventId = brtProtocol.hash(two.prints);
  assert.equal((await service.brt(two)).labels, 6);
  assert.equal((await service.brt({ ...two, runId: 'recovery' })).duplicate, true);
});
test('BRT never backfills old prints, disabled recipients, or globally paused notifications', async () => {
  const old = await brtEvent();
  await db.doc(CONFIG).update({ brtLabelsActivatedAt: T.now() });
  assert.equal((await service.brt(old)).queued, 0);
  const disabled = await brtEvent(2, 'd');
  await db.doc(RECIPIENTS + '/worker').update({ enabled: false });
  assert.equal((await service.brt(disabled)).queued, 0);
  await db.doc(RECIPIENTS + '/worker').update({ enabled: true });
  assert.equal((await service.brt(disabled)).duplicate, true);
  const paused = await brtEvent(3, 'e'); await db.doc(CONFIG).update({ enabled: false });
  assert.equal((await service.brt(paused)).queued, 0);
  assert.equal((await db.collection(DELIVERIES).where('status','==','PENDING').get()).size, 0);
});
test('BRT invalid proofs, changed count, disabled account and changed phone cannot dispatch', async () => {
  const event = await brtEvent(); await service.brt(event);
  const changed = structuredClone(event); changed.prints[0].labels = 11; changed.eventId = brtProtocol.hash(changed.prints);
  await assert.rejects(service.brt(changed), e => e.status === 409);
  const job = (await poll()).jobs[0]; await db.doc(RECIPIENTS + '/worker').update({ revision: 2 });
  assert.equal((await service.worker({ action:'begin', ...job })).cancelled, true);
  const next = await brtEvent(3, 'd'); await service.brt(next);
  const second = (await poll()).jobs[0];
  await db.doc(DELIVERIES + '/' + second.id).update({ printedLabels: 90 });
  assert.equal((await service.worker({ action:'begin', ...second })).cancelled, true);
  const final = await brtEvent(2, 'e'); await db.doc('powderUsers/worker').update({ enabled: false });
  assert.equal((await service.brt(final)).queued, 0);
});
test('BRT is inactive until explicitly configured and rejects stale events', async () => {
  const event = await brtEvent(); await db.doc(CONFIG).update({ brtLabelsActivatedAt: F.delete() });
  await assert.rejects(service.brt(event), e => e.status === 503);
  offset = brtProtocol.TTL + 60001;
  await assert.rejects(service.brt(event), e => e.status === 400);
});

test('liquid dispatch retains the specific added product and aggregate without changing production or creating messages', async () => {
  const w = require('./vendor/write-queue');
  const { renderWhatsApp } = require('./vendor/whatsapp-template');
  users.get('worker').displayName = 'Marco Rossi';
  const rows = [
    { id: 'liquid-a', product: 'Olio di Neem 1 L', code: 'NEEM-1', qty: 600, unit: 'pz', source: 'manual_finished_product' },
    { id: 'liquid-b', product: 'Sapone molle 500 ml', code: 'SOAP-500', qty: 600, unit: 'pz', source: 'manual_finished_product' },
    { id: 'liquid-c', product: 'Olio di lino 500 ml', code: 'LIN-500', qty: 600, unit: 'pz', source: 'manual_finished_product' },
    { id: 'liquid-d', product: 'Olio di cocco 500 ml', code: 'COCO-500', qty: 600, unit: 'pz', source: 'manual_finished_product' },
  ];
  const batch = db.batch();
  for (const row of rows) batch.set(db.doc(w.QUEUE + '/' + row.id), row);
  await batch.commit();
  const snapshots = await db.collection(w.QUEUE).get();
  const details = w.details(snapshots.docs.map(doc => ({ id: doc.id, data: doc.data() })));
  for (const source of snapshots.docs) {
    const text = renderWhatsApp({ type: 'write', channel: 'WRITE', changeKind: 'added', sourceId: source.id, details });
    await db.doc(DELIVERIES + '/' + source.id).set({ producer: 2, kind: 'notice', status: 'PENDING', uid: 'worker',
      phone: '+393331234567', revision: 1, text, channel: 'WRITE', noticeType: 'write', changeKind: 'added',
      sourceId: source.id, sourcePath: source.ref.path, sourceIncarnation: w.incarnation(source.createTime),
      sourceQuantity: w.quantitySignature(source.data()), occurredAt: T.now(), expiresAt: T.fromMillis(Date.now() + p.TTL) });
  }
  const seen = new Set();
  for (let i = 0; i < 4; i++) {
    const job = (await poll()).jobs[0], result = await service.worker({ action: 'begin', ...job });
    const row = rows.find(row => row.id === job.id); seen.add(row.id);
    assert.equal(result.conversation.productionChange.title, row.product);
    assert.equal(result.conversation.productionChange.qty, 600);
    assert.ok(result.text.includes(row.product)); assert.match(result.text, /600 pezzi/); assert.match(result.text, /2\.400 pezzi/);
  }
  assert.equal(seen.size, 4);
  assert.equal((await poll()).jobs.length, 0);
  assert.equal((await db.collection('email').get()).size, 0);
  for (const row of rows) assert.deepEqual((await db.doc(w.QUEUE + '/' + row.id).get()).data(), row);
});
