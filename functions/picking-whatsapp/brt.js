'use strict';
const { FieldValue: F, Timestamp: T } = require('firebase-admin/firestore');
const p = require('./policy');
const protocol = require('./vendor/brt-protocol.cjs');
const CONFIG = 'pickingWhatsAppConfig/system';
const RECIPIENTS = 'pickingWhatsAppRecipients';
const DELIVERIES = 'pickingWhatsAppDeliveries';
const eventId = id => 'brt_event_' + id;
const deliveryId = (id, uid) => 'brt_' + p.hash(id + ':' + uid);
const problem = (status, message) => Object.assign(Error(message), { status });
function createBrtService({ db, account, clock = Date.now }) {
  async function ingest(event) {
    if (!protocol.validEvent(event, clock())) throw problem(400, 'Evento BRT non valido.');
    const recipients = await db.collection(RECIPIENTS).where('enabled', '==', true).limit(101).get();
    if (recipients.size > 100) throw problem(503, 'Destinatari da verificare.');
    const accounts = await Promise.all(recipients.docs.map(d => account(d.id)));
    return db.runTransaction(async tx => {
      const sourceRef = db.doc(DELIVERIES + '/' + eventId(event.eventId));
      const receiptRefs = event.prints.map(v => db.doc(DELIVERIES + '/brt_receipt_' + v.batch));
      const emailRefs = recipients.docs.map(d => db.doc('pickingEmailRecipients/' + d.id));
      const docs = await tx.getAll(db.doc(CONFIG), sourceRef, ...receiptRefs, ...recipients.docs.map(d => d.ref), ...emailRefs);
      const config = docs[0].data() || {};
      if (docs[1].exists) return { accepted: true, duplicate: true, queued: docs[1].data().queued || 0 };
      const receipts = docs.slice(2, 2 + receiptRefs.length);
      const current = docs.slice(2 + receiptRefs.length, 2 + receiptRefs.length + recipients.size);
      const emails = docs.slice(2 + receiptRefs.length + recipients.size);
      const activation = Math.max(p.millis(config.activatedAt), p.millis(config.brtLabelsActivatedAt));
      if (!p.millis(config.brtLabelsActivatedAt)) throw problem(503, 'Avvisi BRT non ancora attivi.');
      const fresh = event.prints.filter((v, i) => {
        if (receipts[i].exists) {
          const old = receipts[i].data();
          if (old.receiptSha256 !== v.receiptSha256 || old.pdfSha256 !== v.pdfSha256 || old.labels !== v.labels) {
            throw problem(409, 'Conferma BRT diversa da quella registrata.');
          }
          return false;
        }
        return true;
      });
      // Consume old/disabled events as well: activation or recipient changes never replay them.
      const prints = fresh.filter(v => v.printedAt >= activation);
      const labels = prints.reduce((sum, v) => sum + v.labels, 0);
      const occurredAt = prints.length ? Math.min(...prints.map(v => v.printedAt)) : event.finishedAt;
      const expiresAt = occurredAt + protocol.TTL;
      const eligible = current.map((doc, i) => {
        const a = accounts[i], r = doc.data();
        return config.enabled === true && labels > 0 && expiresAt > clock() &&
          p.eligible(r, emails[i].data(), a.user, a.directory, occurredAt, activation);
      });
      const queued = eligible.filter(Boolean).length;
      tx.create(sourceRef, { kind: 'brt-source', eventId: event.eventId, runId: event.runId, prints,
        labels, occurredAt: T.fromMillis(occurredAt), queued, receivedAt: F.serverTimestamp() });
      event.prints.forEach((v, i) => {
        if (!receipts[i].exists) tx.create(receiptRefs[i], { kind: 'brt-receipt', ...v, eventId: event.eventId, recordedAt: F.serverTimestamp() });
      });
      current.forEach((doc, i) => {
        if (!eligible[i]) return;
        const r = doc.data(), uid = doc.id;
        tx.create(db.doc(DELIVERIES + '/' + deliveryId(event.eventId, uid)), {
          producer: 2, kind: 'notice', status: 'PENDING', channel: 'BRT', noticeType: 'brt-labels',
          uid, phone: r.phone, revision: r.revision, eventId: event.eventId, printedLabels: labels,
          sourcePath: sourceRef.path, occurredAt: T.fromMillis(occurredAt), expiresAt: T.fromMillis(expiresAt),
          text: 'Ho appena stampato ' + labels + (labels === 1 ? ' etichetta' : ' etichette') + ' per BRT.',
          createdAt: F.serverTimestamp(),
        });
      });
      return { accepted: true, duplicate: false, queued, labels };
    });
  }
  async function sourceValid(id, d) {
    if (d.producer !== 2 || d.noticeType !== 'brt-labels' || !/^[a-f0-9]{64}$/.test(d.eventId || '') ||
        d.sourcePath !== DELIVERIES + '/' + eventId(d.eventId) || id !== deliveryId(d.eventId, d.uid)) return false;
    const source = (await db.doc(d.sourcePath).get()).data();
    return source?.kind === 'brt-source' && source.eventId === d.eventId && source.labels > 0 &&
      source.labels === d.printedLabels && p.millis(source.occurredAt) === p.millis(d.occurredAt);
  }
  return { ingest, sourceValid };
}
module.exports = { createBrtService, eventId, deliveryId };
