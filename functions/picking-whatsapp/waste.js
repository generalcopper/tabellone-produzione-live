'use strict';
const { FieldValue:F, Timestamp:T } = require('firebase-admin/firestore');
const p = require('./policy');
const { calendarTypes, dayPlan, dateValid } = require('./vendor/waste-calendar.cjs');
const CONFIG = 'pickingWhatsAppConfig/system', RECIPIENTS = 'pickingWhatsAppRecipients', DELIVERIES = 'pickingWhatsAppDeliveries';
const calendarPath = date => 'amzInventoryProducts/wasteCalendar_concamarise_' + date;
const eventId = date => 'waste_day_' + date;
const deliveryId = (date, uid) => 'waste_' + p.hash(date + ':' + uid);
function active(config, plan) {
  const at = p.millis(config.wasteActivatedAt), general = p.millis(config.activatedAt);
  return config.enabled === true && config.wasteRemindersEnabled === true && at > 0 && general > 0 &&
    Math.max(at, general) <= plan.scheduledAt;
}
function createWasteService({ db, account, clock = Date.now }) {
  async function enqueue(config) {
    const plan = dayPlan(clock());
    if (!plan.enqueueWindow || !active(config, plan)) return { skipped:true };
    const sourceRef = db.doc(calendarPath(plan.collectionDate)), eventRef = db.doc(DELIVERIES + '/' + eventId(plan.exposureDate));
    if ((await eventRef.get()).exists) return { duplicate:true };
    const recipients = await db.collection(RECIPIENTS).where('enabled','==',true).limit(101).get();
    if (recipients.size > 100) throw Error('Too many waste reminder recipients');
    const accounts = await Promise.all(recipients.docs.map(d => account(d.id)));
    return db.runTransaction(async tx => {
      const rows = await tx.getAll(db.doc(CONFIG), eventRef, sourceRef, ...recipients.docs.map(d => d.ref),
        ...recipients.docs.map(d => db.doc('pickingEmailRecipients/' + d.id)));
      const cfg = rows[0].data() || {};
      if (rows[1].exists) return { duplicate:true };
      if (!dayPlan(clock()).enqueueWindow || dayPlan(clock()).exposureDate !== plan.exposureDate || !active(cfg, plan)) return { skipped:true };
      const types = calendarTypes(rows[2].data(), plan.collectionDate);
      const current = rows.slice(3, 3 + recipients.size), emails = rows.slice(3 + recipients.size);
      const eligible = current.map((d,i) => types.length > 0 && p.eligible(d.data(), emails[i].data(),
        accounts[i].user, accounts[i].directory, plan.scheduledAt, Math.max(p.millis(cfg.activatedAt), p.millis(cfg.wasteActivatedAt))));
      const queued = eligible.filter(Boolean).length;
      const state = !rows[2].exists ? 'NO_CALENDAR' : !types.length ? 'NO_SELECTED_TYPES' : queued ? 'QUEUED' : 'NO_RECIPIENTS';
      tx.create(eventRef, { kind:'waste-source', exposureDate:plan.exposureDate, collectionDate:plan.collectionDate,
        sourcePath:sourceRef.path, wasteTypes:types, state, queued, occurredAt:T.fromMillis(plan.scheduledAt), checkedAt:F.serverTimestamp() });
      current.forEach((doc,i) => {
        if (!eligible[i]) return;
        const r = doc.data();
        tx.create(db.doc(DELIVERIES + '/' + deliveryId(plan.exposureDate, doc.id)), {
          producer:2, kind:'notice', status:'PENDING', channel:'RIFIUTI', noticeType:'waste-reminder',
          uid:doc.id, phone:r.phone, revision:r.revision, eventId:eventRef.id, sourcePath:sourceRef.path,
          exposureDate:plan.exposureDate, collectionDate:plan.collectionDate, wasteTypes:types,
          occurredAt:T.fromMillis(plan.scheduledAt), expiresAt:T.fromMillis(plan.expiresAt), createdAt:F.serverTimestamp(),
        });
      });
      return { queued, state, exposureDate:plan.exposureDate, collectionDate:plan.collectionDate, types };
    });
  }
  async function sourceValid(id, d, tx, config) {
    const now = clock(), plan = dayPlan(now);
    if (d.producer !== 2 || d.kind !== 'notice' || d.noticeType !== 'waste-reminder' || d.channel !== 'RIFIUTI' ||
      !dateValid(d.exposureDate) || !dateValid(d.collectionDate) || d.exposureDate !== plan.exposureDate ||
      d.collectionDate !== plan.collectionDate || id !== deliveryId(d.exposureDate, d.uid) ||
      d.eventId !== eventId(d.exposureDate) || d.sourcePath !== calendarPath(d.collectionDate) ||
      p.millis(d.occurredAt) !== plan.scheduledAt || p.millis(d.expiresAt) !== plan.expiresAt ||
      now < plan.scheduledAt || now >= plan.expiresAt || !active(config, plan)) return false;
    const source = await tx.get(db.doc(calendarPath(d.collectionDate)));
    const types = calendarTypes(source.data(), d.collectionDate);
    return types.length > 0 && JSON.stringify(types) === JSON.stringify(d.wasteTypes);
  }
  return { enqueue, sourceValid };
}
module.exports = { createWasteService, calendarPath, eventId, deliveryId, active };
