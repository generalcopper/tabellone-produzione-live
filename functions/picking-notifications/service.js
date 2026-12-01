'use strict';

const { FieldValue, Timestamp } = require('firebase-admin/firestore');
const c = require('./core');
const callPolicy = require('./call-policy');
const w = require('./write-queue');
const { renderWriteMessage } = require('./write-mail-template');
const { renderWhatsAppNotices } = require('./whatsapp-template');
const CONFIG = 'pickingEmailConfig/system';
const RECIPIENTS = 'pickingEmailRecipients';
const EVENTS = 'pickingEmailEvents';
const DELIVERIES = 'pickingEmailDeliveries';
const WA_CONFIG = 'pickingWhatsAppConfig/system';
const WA_RECIPIENTS = 'pickingWhatsAppRecipients';
const WA_DELIVERIES = 'pickingWhatsAppDeliveries';
const CALL_CONFIG = 'pickingCallConfig/system';
const CALL_RECIPIENTS = 'pickingCallRecipients';
const DIRECTORY_COLLECTIONS = ['powderUsers', 'amzInventoryDirectory', 'payrollDirectory'];

function problem(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function createService({ db, auth, scheduleRetry, logger = console, clock = Date.now }) {
  async function readDirectory() {
    const snapshots = await Promise.all(DIRECTORY_COLLECTIONS.map(name => db.collection(name).get()));
    return snapshots.flatMap((snap, i) => snap.docs.map(doc => ({
      collection: DIRECTORY_COLLECTIONS[i], id: doc.id, data: doc.data(),
    })));
  }

  async function verifyAdmin(bearer) {
    if (!/^Bearer [A-Za-z0-9_.-]+$/.test(bearer || '')) throw problem(401, 'Accedi a Picking per continuare.');
    let token;
    try { token = await auth.verifyIdToken(bearer.slice(7), true); }
    catch (_) { throw problem(401, 'Sessione scaduta. Accedi di nuovo.'); }
    if (!token.uid || token.email_verified !== true) throw problem(403, 'Operazione riservata agli amministratori.');
    const refs = DIRECTORY_COLLECTIONS.flatMap(name => [
      db.doc(name + '/' + token.uid),
      ...(c.validEmail(token.email) ? [db.doc(name + '/' + c.email(token.email))] : []),
    ]);
    const snaps = await db.getAll(...refs);
    const directory = snaps.filter(s => s.exists).map(s => ({ id: s.id, data: s.data() }));
    const access = c.accessFor({ uid: token.uid, email: token.email, emailVerified: true }, directory);
    if (!access.admin) throw problem(403, 'Operazione riservata agli amministratori.');
    return token;
  }

  async function getRegisteredUsers(directory) {
    const identifiers = new Map();
    for (const row of directory) {
      const key = row.id;
      if (c.validEmail(key)) identifiers.set('email:' + c.email(key), { email: c.email(key) });
      else if (/^[^/]{1,128}$/.test(key)) identifiers.set('uid:' + key, { uid: key });
    }
    const values = [...identifiers.values()];
    const users = new Map();
    for (let i = 0; i < values.length; i += 100) {
      const result = await auth.getUsers(values.slice(i, i + 100));
      for (const user of result.users) users.set(user.uid, user);
    }
    return [...users.values()];
  }

  function userRow(user, directory, settings = {}, whatsapp = {}, calls = {}) {
    const access = c.accessFor(user, directory);
    const profile = directory.find(row => row.id === user.uid)?.data ||
      directory.find(row => row.id === c.email(user.email))?.data || {};
    const available = access.member && user.emailVerified === true && !!user.metadata?.lastSignInTime;
    return {
      uid: user.uid, name: c.clean(user.displayName || profile.displayName || profile.name || user.email),
      email: Object.hasOwn(settings, 'email') ? settings.email : c.email(user.email), loginEmail: c.email(user.email),
      whatsapp: whatsappRow(whatsapp), calls: callRow(calls), available,
      reason: !access.member ? 'Utente non abilitato' : user.emailVerified !== true ? 'Email da verificare' :
        settings.enabled && c.email(settings.accountEmail || settings.email) !== c.email(user.email) ? 'Email cambiata: disattiva e riattiva le notifiche.' :
        !user.metadata?.lastSignInTime ? 'Primo accesso da completare' : '',
      enabled: settings.enabled === true, revision: settings.revision || 0,
      lastAccessAt: c.millis(user.metadata?.lastSignInTime),
      lastSentAt: c.millis(settings.lastSentAt), lastChannel: settings.lastSentChannel || '',
      lastStatus: settings.lastStatus || '', lastQueuedAt: c.millis(settings.lastQueuedAt),
    };
  }

  function whatsappRow(d = {}) {
    return { phone: d.phone || '', enabled: d.enabled === true, revision: d.revision || 0,
      lastSentAt: c.millis(d.lastSentAt), lastDeliveredAt: c.millis(d.lastDeliveredAt),
      lastReadAt: c.millis(d.lastReadAt), lastStatus: d.lastStatus || '', lastChannel: d.lastChannel || '' };
  }
  function callRow(d = {}) {
    return callPolicy.view(d);
  }
  function callSystem(d = {}) {
    return { enabled: d.enabled === true, state: d.state || 'NOT_CONFIGURED',
      online: clock() - c.millis(d.heartbeatAt) < 180000 };
  }
  function whatsappSystem(d = {}) {
    return { enabled: d.enabled === true, state: d.state || 'UNPAIRED',
      online: clock() - c.millis(d.heartbeatAt) < 420000, lastTestSentAt: c.millis(d.lastTestSentAt) };
  }
  async function listRecipients() {
    const [directory, settings, config, waSettings, waConfig, callSettings, callConfig] = await Promise.all([
      readDirectory(), db.collection(RECIPIENTS).get(), db.doc(CONFIG).get(),
      db.collection(WA_RECIPIENTS).get(), db.doc(WA_CONFIG).get(),
      db.collection(CALL_RECIPIENTS).get(), db.doc(CALL_CONFIG).get(),
    ]);
    const users = await getRegisteredUsers(directory);
    const byUid = new Map(settings.docs.map(s => [s.id, s.data()]));
    const byWa = new Map(waSettings.docs.map(s => [s.id, s.data()]));
    const byCalls = new Map(callSettings.docs.map(s => [s.id, s.data()]));
    const rows = users.filter(user => c.validEmail(user.email) &&
        (c.accessFor(user, directory).member || byUid.get(user.uid)?.enabled || byWa.get(user.uid)?.enabled || byCalls.get(user.uid)?.enabled))
      .map(user => userRow(user, directory, byUid.get(user.uid), byWa.get(user.uid), byCalls.get(user.uid)))
      .sort((a, b) => a.name.localeCompare(b.name, 'it', { sensitivity: 'base' }));
    for (const uid of new Set([...byUid.keys(), ...byWa.keys(), ...byCalls.keys()])) {
      const data = byUid.get(uid) || {}, wa = byWa.get(uid) || {}, calls = byCalls.get(uid) || {};
      if ((data.enabled || wa.enabled || calls.enabled) && !users.some(user => user.uid === uid)) rows.push({
        uid, name: data.name || data.email || 'Utente non disponibile', email: data.email || '', loginEmail: '',
        available: false, reason: 'Account non disponibile', lastAccessAt: 0,
        enabled: data.enabled === true, revision: data.revision || 0, lastSentAt: c.millis(data.lastSentAt),
        lastChannel: data.lastSentChannel || '', lastStatus: data.lastStatus || '', whatsapp: whatsappRow(wa), calls: callRow(calls),
      });
    }
    return { users: rows, ready: config.exists && !!config.data().activatedAt, whatsapp: whatsappSystem(waConfig.data()), calls: callSystem(callConfig.data()) };
  }
  async function status() {
    const [snap, wa, cfg, callSnap, callCfg] = await Promise.all([
      db.collection(RECIPIENTS).get(), db.collection(WA_RECIPIENTS).get(), db.doc(WA_CONFIG).get(),
      db.collection(CALL_RECIPIENTS).get(), db.doc(CALL_CONFIG).get(),
    ]);
    const mail = new Map(snap.docs.map(d => [d.id, d.data()]));
    const whatsapp = new Map(wa.docs.map(d => [d.id, d.data()]));
    const calls = new Map(callSnap.docs.map(d => [d.id, d.data()]));
    return { whatsapp: whatsappSystem(cfg.data()), calls: callSystem(callCfg.data()), users: [...new Set([...mail.keys(), ...whatsapp.keys(), ...calls.keys()])].map(uid => {
      const d = mail.get(uid) || {};
      return { uid, ...(Object.hasOwn(d, 'email') ? { email: d.email } : {}),
        enabled: d.enabled === true, revision: d.revision || 0,
        lastSentAt: c.millis(d.lastSentAt), lastChannel: d.lastSentChannel || '',
        lastStatus: d.lastStatus || '', lastQueuedAt: c.millis(d.lastQueuedAt), whatsapp: whatsappRow(whatsapp.get(uid)), calls: callRow(calls.get(uid)) };
    }) };
  }

  async function saveRecipient(actor, input) {
    const { uid, enabled, whatsappEnabled, revision, whatsappRevision } = input;
    const updatesCalls = Object.hasOwn(input, 'callEnabled');
    if (updatesCalls && (typeof input.callEnabled !== 'boolean' || !Number.isInteger(input.callRevision) || input.callRevision < 0)) {
      throw problem(400, 'Selezione chiamata non valida.');
    }
    const email = typeof input.email === 'string' ? c.email(input.email) : '';
    const phone = input.phone === '' ? '' : c.notificationPhone(input.phone);
    if (typeof uid !== 'string' || !/^[^/]{1,128}$/.test(uid) || typeof enabled !== 'boolean' ||
        typeof whatsappEnabled !== 'boolean' || !Number.isInteger(revision) || revision < 0 ||
        !Number.isInteger(whatsappRevision) || whatsappRevision < 0 || typeof input.email !== 'string' ||
        input.email.length > 254 || (email && !c.validEmail(email)) || (enabled && !email) ||
        (input.phone !== '' && !phone) || ((whatsappEnabled || input.callEnabled === true) && !phone)) {
      throw problem(400, 'Controlla email e numero telefonico, completo di prefisso internazionale.');
    }
    const directory = await readDirectory();
    let user = null;
    try { user = await auth.getUser(uid); } catch (e) { if (e.code !== 'auth/user-not-found') throw e; }
    if ((enabled || whatsappEnabled || input.callEnabled === true) && (!user || !userRow(user, directory).available)) {
      throw problem(400, 'Questo utente non può ricevere notifiche.');
    }
    const mailRef = db.doc(RECIPIENTS + '/' + uid), waRef = db.doc(WA_RECIPIENTS + '/' + uid);
    const callRef = db.doc(CALL_RECIPIENTS + '/' + uid);
    await db.runTransaction(async tx => {
      const [mail, wa, cfg, call] = await tx.getAll(mailRef, waRef, db.doc(CONFIG), callRef);
      const m = mail.data() || {}, w = wa.data() || {}, currentCall = call.data() || {};
      if (updatesCalls && (currentCall.revision || 0) !== input.callRevision) throw problem(409, 'Selezione chiamata cambiata. Aggiorna e riprova.');
      if (!cfg.data()?.activatedAt) throw problem(503, 'Servizio in attivazione.');
      if ((m.revision || 0) !== revision || (w.revision || 0) !== whatsappRevision) throw problem(409, 'Dati cambiati. Aggiorna e riprova.');
      const nextIndex = phone ? db.doc('pickingWhatsAppPhones/' + c.hash(phone)) : null;
      const oldIndex = w.phone ? db.doc('pickingWhatsAppPhones/' + c.hash(w.phone)) : null;
      const [next, old] = await Promise.all([nextIndex ? tx.get(nextIndex) : null, oldIndex ? tx.get(oldIndex) : null]);
      if (whatsappEnabled && next?.exists && next.data().uid !== uid) throw problem(409, 'Numero WhatsApp già associato a un altro dipendente.');
      const accountEmail = user ? c.email(user.email) : (m.accountEmail || m.email || w.accountEmail || '');
      const audit = { updatedAt: FieldValue.serverTimestamp(), updatedByUid: actor.uid };
      const mailChanged = m.enabled !== enabled || m.email !== email || (m.accountEmail || m.email) !== accountEmail;
      const waChanged = w.enabled !== whatsappEnabled || w.phone !== phone || w.accountEmail !== accountEmail;
      const callChanged = updatesCalls && (currentCall.enabled !== input.callEnabled || currentCall.accountEmail !== accountEmail);
      if (callChanged) tx.set(callRef, { ...audit, enabled: input.callEnabled, accountEmail, revision: input.callRevision + 1,
        ...(input.callEnabled ? { enabledAt: FieldValue.serverTimestamp() } : {}),
      }, { merge: true });
      if (mailChanged) tx.set(mailRef, { ...audit, email, accountEmail, enabled, revision: revision + 1,
        ...(user ? { name: userRow(user, directory).name } : {}),
        ...(enabled ? { enabledAt: FieldValue.serverTimestamp() } : {}),
        ...(m.email !== email ? { lastSentAt: FieldValue.delete(), lastStatus: '', lastSentChannel: '' } : {}),
      }, { merge: true });
      if (oldIndex && old?.data()?.uid === uid && (!whatsappEnabled || w.phone !== phone)) tx.delete(oldIndex);
      if (whatsappEnabled) tx.set(nextIndex, { uid });
      if (waChanged) tx.set(waRef, { ...audit, phone, accountEmail, enabled: whatsappEnabled, revision: whatsappRevision + 1,
        ...(whatsappEnabled ? { enabledAt: FieldValue.serverTimestamp() } : {}),
        ...(w.phone !== phone ? { lastSentAt: FieldValue.delete(), lastReadAt: FieldValue.delete(),
          lastDeliveredAt: FieldValue.delete(), lastMessageId: FieldValue.delete(), lastStatus: '', lastChannel: '' } : {}),
      }, { merge: true });
    });
    return listRecipients();
  }
  async function setRecipient(actor, input) {
    const { uid, enabled, revision } = input;
    if (typeof uid !== 'string' || !/^[^/]{1,128}$/.test(uid) ||
        typeof enabled !== 'boolean' || !Number.isInteger(revision) || revision < 0) {
      throw problem(400, 'Selezione non valida.');
    }
    let user, directory;
    if (enabled) {
      directory = await readDirectory();
      try { user = await auth.getUser(uid); }
      catch (error) {
        if (error.code === 'auth/user-not-found') throw problem(400, 'Account non disponibile.');
        throw error;
      }
      if (!userRow(user, directory).available) throw problem(400, 'Questo utente non può ricevere notifiche.');
    }
    const ref = db.doc(RECIPIENTS + '/' + uid);
    await db.runTransaction(async tx => {
      const [snap, config] = await tx.getAll(ref, db.doc(CONFIG));
      if (!config.exists || !config.data().activatedAt) throw problem(503, 'Servizio in attivazione. Riprova tra poco.');
      const previous = snap.data() || {};
      if ((previous.revision || 0) !== revision) throw problem(409, 'La selezione è cambiata. Aggiorna e riprova.');
      if (previous.enabled === enabled && (!enabled || c.email(previous.accountEmail || previous.email) === c.email(user.email))) return;
      tx.set(ref, {
        enabled, revision: revision + 1, updatedAt: FieldValue.serverTimestamp(), updatedByUid: actor.uid,
        ...(enabled ? { email: previous.email || c.email(user.email), accountEmail: c.email(user.email), name: c.clean(user.displayName || user.email),
          enabledAt: FieldValue.serverTimestamp() } : {}),
      }, { merge: true });
    });
    return status();
  }

  async function api(bearer, body) {
    const actor = await verifyAdmin(bearer);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw problem(400, 'Richiesta non valida.');
    if (body.action === 'list') return listRecipients();
    if (body.action === 'status') return status();
    if (body.action === 'setRecipient') return setRecipient(actor, body);
    if (body.action === 'saveRecipient') return saveRecipient(actor, body);
    if (body.action === 'previewWriteNotice') {
      const result = await db.runTransaction(async tx => {
        const details = await readWriteSummary(tx);
        if (!details.products.length) throw problem(400, 'Nessun prodotto da produrre.');
        const sources = [];
        for (let i = 0; i < details.products.length; i += 100) sources.push(...await tx.getAll(
          ...details.products.slice(i, i + 100).map(row => db.doc(w.QUEUE + '/' + row.id))));
        const source = sources.filter(s => s.exists).sort((a, b) => c.millis(b.createTime) - c.millis(a.createTime))[0];
        if (!source) throw problem(409, 'Coda modificata. Riprova.');
        const product = details.products.find(row => row.id === source.id);
        return { sourceId: source.id, sourceIncarnation: w.incarnation(source.createTime),
          sourceQuantity: w.quantitySignature(source.data()), product,
          text: c.renderWhatsApp({ type: 'write', channel: 'WRITE', changeKind: 'added', sourceId: source.id, details, generatedAt: clock() }) };
      }, { readOnly: true });
      return { ...result, ...(await listRecipients()) };
    }
    if (body.action === 'sendWriteNotice') {
      if (typeof body.requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(body.requestId) || typeof body.sourceId !== 'string' ||
          !/^[^/\x00-\x1f]{1,1500}$/.test(body.sourceId) || ['.', '..'].includes(body.sourceId) ||
          typeof body.sourceIncarnation !== 'string' || body.sourceIncarnation.length > 80 ||
          typeof body.sourceQuantity !== 'string' || body.sourceQuantity.length > 400) throw problem(400, 'Avviso non valido.');
      const config = (await db.doc(WA_CONFIG).get()).data();
      if (!config?.enabled || config.state !== 'READY' || clock() - c.millis(config.heartbeatAt) > 420000) {
        throw problem(409, 'WhatsApp non disponibile per questo invio.');
      }
      const result = await queueNotice({ type: 'write', key: 'MANUAL_WRITE:' + actor.uid + ':' + body.requestId,
        channel: 'WRITE', label: 'Avviso manuale nuovo prodotto', sourcePath: w.QUEUE + '/' + body.sourceId,
        sourceId: body.sourceId, sourceIncarnation: body.sourceIncarnation, sourceQuantity: body.sourceQuantity,
        changeKind: 'added', occurredAt: clock(), actorUid: actor.uid, whatsappOnly: true });
      return { ...result, ...(await status()) };
    }
    if (body.action === 'sendSummary') {
      if (typeof body.requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(body.requestId)) {
        throw problem(400, 'Richiesta di invio non valida.');
      }
      const result = await queueNotice({
        type: 'manual', key: 'MANUAL:' + actor.uid + ':' + body.requestId,
        channel: 'RIEPILOGO', label: 'Riepilogo manuale', occurredAt: clock(), actorUid: actor.uid,
      });
      return { ...result, ...(await status()) };
    }
    throw problem(400, 'Richiesta non valida.');
  }

  async function onNewWork(event, channel) {
    // FBM arrives through the 08:00 schedule only, never per order.
    if (channel !== 'FBA') return;
    const after = event.data?.after;
    const before = event.data?.before;
    if (!after?.exists) return;
    const occurredAt = c.millis(after.updateTime) || c.millis(event.time);
    const id = channel === 'FBA' ? event.params.flowId : event.params.orderId;
    const config = await db.doc(CONFIG).get();
    const activatedAt = c.millis(config.data()?.activatedAt);
    const work = c.newWork(before?.exists ? before.data() : null, after.data(), id, channel,
      occurredAt, activatedAt, c.millis(after.createTime));
    if (!work) return;
    return queueNotice({ type: 'fba', key: work.key, channel: 'FBA', label: work.label,
      sourcePath: after.ref.path, sourceId: id, occurredAt });
  }

  async function onDaily(event) {
    const slot = c.dailySlot(event.scheduleTime, clock());
    if (!slot) return { outcome: 'outside_schedule' };
    return queueNotice({ ...slot, type: 'daily', channel: 'RIEPILOGO', label: 'Riepilogo delle 08:00' });
  }

  async function onWriteWork(event) {
    const after = event.data?.after, before = event.data?.before;
    if (!after?.exists) return;
    const id = event.params.queueId;
    const work = w.summarize(after.data(), id);
    const sourceQuantity = w.quantitySignature(after.data());
    const changeKind = before?.exists ? 'quantity' : 'added';
    // Reorder, timestamps and resync alone must never send operational emails.
    if (!work || (before?.exists && w.quantitySignature(before.data()) === sourceQuantity)) return;
    const config = await db.doc(CONFIG).get();
    const activatedAt = c.millis(config.data()?.writeActivatedAt);
    const occurredAt = c.millis(after.updateTime) || c.millis(event.time);
    if (!activatedAt || occurredAt < activatedAt ||
        (changeKind === 'added' && c.millis(after.createTime) < activatedAt)) return;
    const sourceIncarnation = w.incarnation(after.createTime);
    const key = changeKind === 'added' ? 'WRITE:' + id + ':' + sourceIncarnation :
      'WRITE_QUANTITY:' + id + ':' + sourceIncarnation + ':' + w.incarnation(after.updateTime);
    return queueNotice({ type: 'write', key,
      channel: 'WRITE', label: work.title, sourcePath: after.ref.path, sourceId: id,
      sourceIncarnation, sourceQuantity, changeKind, occurredAt });
  }

  async function readWriteSummary(tx) {
    const [snapshot, allowlist] = await Promise.all([
      tx.get(db.collection(w.QUEUE)), tx.get(db.doc(w.ALLOWLIST)),
    ]);
    const allowedKeys = new Set((allowlist.data()?.keys || []).filter(Boolean).map(String));
    const docs = snapshot.docs.map(doc => ({ id: doc.id, data: doc.data() }));
    const pending = docs.filter(doc => w.summarize(doc.data, doc.id) && w.isAllowed(doc.data, allowedKeys));
    const doneIds = new Set(), concludedKeys = new Set();
    for (let i = 0; i < pending.length; i += 100) {
      const done = await tx.getAll(...pending.slice(i, i + 100).map(doc => db.doc(w.DONE + '/' + doc.id)));
      for (const doc of done) if (doc.exists) doneIds.add(doc.id);
    }
    const lineKeys = [...new Set(pending.map(doc => doc.data.lineKey).filter(Boolean))];
    for (let i = 0; i < lineKeys.length; i += 30) {
      const history = await tx.get(db.collection('liquidProdHistory')
        .where('concludedLineKeys', 'array-contains-any', lineKeys.slice(i, i + 30)));
      for (const doc of history.docs) for (const key of doc.data().concludedLineKeys || []) concludedKeys.add(key);
    }
    return w.details(docs, doneIds, concludedKeys, allowedKeys);
  }

  async function readPendingSummary(transaction = null, detailed = false) {
    const flows = db.collection('amzInventory/concamarise/logs');
    // Legacy reservations and current flows can use different managed/status fields.
    // Merge their IDs before counting; Shopify mirror logs are excluded by core.
    const queries = [
      flows.where('status', 'in', ['RESERVED', 'PARTIAL_PICKED', 'PRENOTATO', 'IN_ATTESA_PICKING']),
      flows.where('reservation.active', '==', true),
      flows.where('picking.managedByPicking', '==', true)
        .select('kind', 'status', 'voided', 'cancelled', 'canceled', 'picking.flowPicked', 'picking.status'),
      db.collection('shopifyFbmOrders').where('active', '==', true),
    ];
    const snapshots = await Promise.all(queries.map(query => transaction ? transaction.get(query) : query.get()));
    const fba = new Map();
    for (const snap of snapshots.slice(0, 2)) for (const doc of snap.docs) fba.set(doc.id, { id: doc.id, data: doc.data() });
    // Most managed documents are history. Read only their tiny status projection;
    // fetch full legacy documents only when they can still have pending lines.
    const legacy = snapshots[2].docs.filter(doc => {
      if (fba.has(doc.id)) return false;
      const d = doc.data(), status = String(d.status || d.picking?.status || '').toUpperCase();
      return String(d.kind || '').toLowerCase() === 'scarica' && !d.voided && !d.cancelled && !d.canceled &&
        d.picking?.flowPicked !== true && !['PICKED', 'COMPLETED', 'CANCELLED', 'CANCELED', 'VOIDED'].includes(status);
    });
    for (let i = 0; i < legacy.length; i += 100) {
      const refs = legacy.slice(i, i + 100).map(doc => doc.ref);
      const docs = transaction ? await transaction.getAll(...refs) : await db.getAll(...refs);
      for (const doc of docs) if (doc.exists) fba.set(doc.id, { id: doc.id, data: doc.data() });
    }
    const details = c.pendingDetails([...fba.values()], snapshots[3].docs.map(doc => ({ id: doc.id, data: doc.data() })));
    if (!detailed) return { fba: details.fba.orderCount, fbm: details.fbm.orderCount };
    // Names normally come from the order itself. Missing legacy names can be
    // resolved from the physical inventory, without reading customer information.
    const products = [...details.fba.products, ...details.fbm.products];
    const missing = [...new Set(products.filter(p => !p.title && p.sku && !p.sku.includes('/') &&
      !['.', '..'].includes(p.sku)).map(p => p.sku))];
    const titles = new Map();
    for (let i = 0; i < missing.length; i += 100) {
      const refs = missing.slice(i, i + 100).map(sku => db.doc('amzInventory/concamarise/items/' + sku));
      const docs = transaction ? await transaction.getAll(...refs) : await db.getAll(...refs);
      for (const doc of docs) {
        const data = doc.data();
        if (data && c.skuKey(data.sku || doc.id) === doc.id) titles.set(doc.id, c.productTitle(data.title || data.name));
      }
    }
    for (const product of products) if (!product.title) product.title = titles.get(product.sku) || '';
    return details;
  }

  async function queueNotice(notice) {
    const { occurredAt, channel } = notice;
    const eventId = c.hash(notice.key), eventRef = db.doc(EVENTS + '/' + eventId);
    const [selected, selectedWa] = await Promise.all([
      notice.whatsappOnly ? Promise.resolve({ docs: [] }) : db.collection(RECIPIENTS).where('enabled', '==', true).get(),
      db.collection(WA_RECIPIENTS).where('enabled', '==', true).get(),
    ]);
    const ids = [...new Set([...selected.docs, ...selectedWa.docs].map(d => d.id))];
    const directory = ids.length ? await readDirectory() : [];
    const authUsers = [];
    for (let i = 0; i < ids.length; i += 100) {
      const batch = await auth.getUsers(ids.slice(i, i + 100).map(uid => ({ uid })));
      authUsers.push(...batch.users);
    }
    const byUid = new Map(authUsers.map(user => [user.uid, user]));
    const candidates = selected.docs.filter(doc => c.selectedForEvent(doc.data(), byUid.get(doc.id), directory, occurredAt));
    const waCandidates = selectedWa.docs.filter(doc => c.selectedForWhatsApp(doc.data(), byUid.get(doc.id), directory, occurredAt));
    const now = clock();
    return db.runTransaction(async tx => {
      const refs = [eventRef, db.doc(CONFIG), db.doc(WA_CONFIG), ...(notice.sourcePath ? [db.doc(notice.sourcePath)] : []),
        ...candidates.map(s => s.ref), ...waCandidates.map(s => s.ref)];
      const [ledger, config, waConfig, ...remaining] = await tx.getAll(...refs);
      if (ledger.exists) return { queuedCount: (ledger.data().recipientUids || []).length,
        totals: ledger.data().totals || null, summaryCounts: ledger.data().summaryCounts || null, alreadyQueued: true };
      if (!config.exists || !config.data().activatedAt) throw problem(503, 'Servizio in attivazione.');
      if (occurredAt < c.millis(config.data().activatedAt)) return { queuedCount: 0, outcome: 'before_activation' };
      if (notice.type === 'write' && (!config.data().writeActivatedAt ||
          occurredAt < c.millis(config.data().writeActivatedAt))) return { queuedCount: 0, outcome: 'before_activation' };
      if (notice.type === 'manual' && now - c.millis(config.data().lastManualAt) < 60000) {
        throw problem(429, 'Un riepilogo è già stato richiesto. Attendi un minuto.');
      }
      const source = notice.sourcePath ? remaining.shift() : null;
      const isWrite = notice.type === 'write';
      const current = source ? (isWrite ? w.summarize(source.data(), notice.sourceId) :
        c.summarizeFba(source.data(), notice.sourceId)) : null;
      let active = (!['fba', 'write'].includes(notice.type) || current) &&
        (!isWrite || (w.incarnation(source?.createTime) === notice.sourceIncarnation &&
          w.quantitySignature(source?.data()) === notice.sourceQuantity)) && now - occurredAt < 6 * 60 * 60 * 1000;
      const mailDocs = remaining.slice(0, candidates.length), waDocs = remaining.slice(candidates.length);
      let eligible = active ? mailDocs.filter((doc, i) => doc.exists &&
        doc.data().revision === candidates[i].data().revision &&
        c.selectedForEvent(doc.data(), byUid.get(doc.id), directory, occurredAt)) : [];
      const wc = waConfig.data() || {};
      if (notice.whatsappOnly && now - c.millis(wc.lastManualWriteAt) < 60000) {
        throw problem(429, 'Avviso già richiesto. Attendi un minuto.');
      }
      let waEligible = active && wc.enabled === true && c.millis(wc.activatedAt) > 0 &&
        occurredAt >= c.millis(wc.activatedAt) && now - occurredAt < 15 * 60000 ? waDocs.filter((doc, i) =>
          doc.exists && doc.data().revision === waCandidates[i].data().revision &&
          c.selectedForWhatsApp(doc.data(), byUid.get(doc.id), directory, occurredAt)) : [];
      if (notice.type === 'manual' && !eligible.length && !waEligible.length) throw problem(400, 'Seleziona almeno un utente abilitato.');
      const details = eligible.length || waEligible.length ? (isWrite ? await readWriteSummary(tx) : await readPendingSummary(tx, true)) : null;
      if (isWrite && details && !details.products.some(row => row.id === notice.sourceId)) { active = false; eligible = []; waEligible = []; }
      if (notice.whatsappOnly && !active) throw problem(409, 'Il prodotto è stato modificato o non è più da produrre.');
      if (notice.whatsappOnly && !waEligible.length) throw problem(400, 'Nessun destinatario WhatsApp abilitato.');
      const totals = details ? (isWrite ? { write: details.rowCount } :
        { fba: details.fba.orderCount, fbm: details.fbm.orderCount }) : null;
      const summaryCounts = details ? (isWrite ? { writeProducts: details.rowCount, writeQuantities: details.totals } :
        { fbaPieces: details.fba.totalQty, fbaProducts: details.fba.skuCount,
          fbmOrders: details.fbm.orderCount, fbmPieces: details.fbm.totalQty, fbmProducts: details.fbm.skuCount }) : null;
      const waMessages = details && waEligible.length ? renderWhatsAppNotices({ ...notice, details, generatedAt: now }) : [];
      if (!waMessages.length) waEligible = [];
      const deliveryId = uid => c.PREFIX + c.hash(eventId + ':' + uid);
      const mailRefs = eligible.map(doc => db.doc('email/' + deliveryId(doc.id)));
      const waJobs = waEligible.flatMap(recipient => waMessages.map((message, i) => ({ recipient, message,
        ref: db.doc(WA_DELIVERIES + '/' + (i === 0 ? deliveryId(recipient.id) :
          c.PREFIX + c.hash(eventId + ':' + recipient.id + ':' + message.channel))) })));
      const waRefs = waJobs.map(job => job.ref);
      const existing = mailRefs.length + waRefs.length ? await tx.getAll(...mailRefs, ...waRefs) : [];
      if (existing.some(doc => doc.exists)) throw problem(500, 'Collisione nella coda notifiche.');
      const metadata = { eventId, channel, label: notice.label, sourcePath: notice.sourcePath || '', sourceId: notice.sourceId || '',
        noticeType: notice.type, sourceIncarnation: notice.sourceIncarnation || '',
        sourceQuantity: notice.sourceQuantity || '', changeKind: notice.changeKind || '',
        occurredAt: Timestamp.fromMillis(occurredAt), createdAt: FieldValue.serverTimestamp() };
      const messages = new Map();
      function messageFor(uid) {
        if (!messages.has(uid)) {
          const recipientName = userRow(byUid.get(uid), directory).name;
          messages.set(uid, isWrite ? renderWriteMessage({ ...notice, details, generatedAt: now, recipientName,
            url: w.URL, timeZone: c.TIME_ZONE }) : c.buildMessage({ ...notice, details, generatedAt: now, recipientName }));
        }
        return messages.get(uid);
      }
      for (let i = 0; i < eligible.length; i++) {
        const recipient = eligible[i], data = recipient.data(), mailRef = mailRefs[i];
        const mail = { to: data.email, from: isWrite ? w.MAIL_FROM : c.MAIL_FROM, replyTo: 'info@generalcoppersrl.com',
          message: messageFor(recipient.id), kind: c.KIND,
          picking: { uid: recipient.id, eventId, channel, label: notice.label,
            sourcePath: notice.sourcePath || '', noticeType: notice.type }, createdAt: FieldValue.serverTimestamp() };
        tx.create(mailRef, mail);
        tx.create(db.doc(DELIVERIES + '/' + mailRef.id), { ...metadata, uid: recipient.id, email: data.email,
          recipientRevision: data.revision, envelopeHash: c.envelopeHash(mail), lastStatus: 'PENDING', whatsappProducer: 2 });
        if (occurredAt >= c.millis(data.lastQueuedAt)) tx.set(recipient.ref, {
          lastQueuedAt: Timestamp.fromMillis(occurredAt), lastMailId: mailRef.id, lastStatus: 'PENDING',
        }, { merge: true });
      }
      for (const { recipient, message, ref } of waJobs) {
        const data = recipient.data();
        tx.create(ref, { ...metadata, channel: message.channel, producer: 2, uid: recipient.id, phone: data.phone,
          revision: data.revision, kind: 'notice', status: 'PENDING',
          text: message.text, expiresAt: Timestamp.fromMillis(occurredAt + 15 * 60000) });
      }
      const recipients = [...new Set([...eligible, ...waEligible].map(doc => doc.id))];
      tx.create(eventRef, { key: notice.key, channel, sourcePath: notice.sourcePath || '',
        noticeType: notice.type, totals, summaryCounts, ...(notice.actorUid ? { actorUid: notice.actorUid } : {}),
        occurredAt: Timestamp.fromMillis(occurredAt), processedAt: FieldValue.serverTimestamp(),
        recipientUids: recipients, emailRecipientUids: eligible.map(d => d.id), whatsappRecipientUids: waEligible.map(d => d.id),
        outcome: !active ? 'no_longer_pending' : recipients.length ? 'queued' : 'no_selected_recipients' });
      if (notice.type === 'manual') tx.update(db.doc(CONFIG), { lastManualAt: FieldValue.serverTimestamp() });
      if (notice.whatsappOnly) tx.update(db.doc(WA_CONFIG), { lastManualWriteAt: FieldValue.serverTimestamp() });
      return { queuedCount: recipients.length, totals, summaryCounts, alreadyQueued: false };
    });
  }

  async function onDelivery(event) {
    const after = event.data?.after;
    const mailId = event.params.mailId;
    if (!mailId?.startsWith(c.PREFIX) || !after?.exists) return;
    const mail = after.data();
    if (mail.kind !== c.KIND || !mail.delivery) return;
    const ref = db.doc(DELIVERIES + '/' + mailId);
    const ledger = await ref.get();
    if (!ledger.exists || ledger.data().envelopeHash !== c.envelopeHash(mail)) return;
    const data = ledger.data();
    const recipientRef = db.doc(RECIPIENTS + '/' + data.uid);
    const outcome = c.deliveryOutcome(mail.delivery, data.email);
    const delay = c.retryDelay(mail.delivery);
    const attempt = Math.max(1, c.number(mail.delivery.attempts));
    const completion = c.millis(mail.delivery.endTime);
    await db.runTransaction(async tx => {
      const [current, recipient, currentMail] = await tx.getAll(ref, recipientRef, after.ref);
      if (!current.exists || !currentMail.exists || current.data().envelopeHash !== c.envelopeHash(currentMail.data())) return;
      // Eventarc may deliver old delivery events after more recent ones.
      if (!currentMail.updateTime.isEqual(after.updateTime)) return;
      tx.set(ref, { lastStatus: outcome, attempts: attempt, updatedAt: FieldValue.serverTimestamp(),
        ...(outcome === 'SUCCESS' && completion ? { sentAt: Timestamp.fromMillis(completion) } : {}),
      }, { merge: true });
      if (recipient.exists && c.email(recipient.data().email) === c.email(data.email)) {
        const previous = recipient.data();
        const patch = {};
        if (previous.lastMailId === mailId) patch.lastStatus = outcome;
        if (outcome === 'SUCCESS' && completion > c.millis(previous.lastSentAt)) {
          patch.lastSentAt = Timestamp.fromMillis(completion);
          patch.lastSentChannel = data.channel;
        }
        if (Object.keys(patch).length) tx.set(recipientRef, patch, { merge: true });
      }
    });
    if (delay) {
      await scheduleRetry({ mailId, attempt }, { scheduleDelaySeconds: delay });
    }
  }

  async function retryEmail(request) {
    const { mailId, attempt } = request.data || {};
    if (typeof mailId !== 'string' || !/^picking_email_[a-f0-9]{64}$/.test(mailId) ||
        !Number.isInteger(attempt) || attempt < 1 || attempt >= 3) return;
    const ledgerRef = db.doc(DELIVERIES + '/' + mailId);
    const ledger = await ledgerRef.get();
    if (!ledger.exists) return;
    const data = ledger.data();
    let user;
    try { user = await auth.getUser(data.uid); }
    catch (error) { if (error.code !== 'auth/user-not-found') throw error; }
    const directory = user ? await readDirectory() : [];
    const mailRef = db.doc('email/' + mailId), recipientRef = db.doc(RECIPIENTS + '/' + data.uid);
    await db.runTransaction(async tx => {
      const [mailSnap, recipient, source] = await tx.getAll(mailRef, recipientRef,
        ...(data.sourcePath ? [db.doc(data.sourcePath)] : []));
      if (!mailSnap.exists || !recipient.exists) return;
      const mail = mailSnap.data(), prefs = recipient.data();
      if (c.envelopeHash(mail) !== data.envelopeHash || !c.retryDelay(mail.delivery) ||
          Math.max(1, c.number(mail.delivery.attempts)) !== attempt) return;
      const recent = clock() - c.millis(data.occurredAt) < 6 * 60 * 60 * 1000;
      const summary = ['manual', 'daily'].includes(data.noticeType);
      // Old per-order FBM messages are not retried after the schedule migration.
      let pending = recent && (summary || (data.channel === 'FBA' && c.summarizeFba(source?.data(), data.sourceId)) ||
        (data.channel === 'WRITE' && w.summarize(source?.data(), data.sourceId) &&
          w.incarnation(source?.createTime) === data.sourceIncarnation));
      let writeDetails;
      if (pending && data.channel === 'WRITE') {
        writeDetails = await readWriteSummary(tx);
        pending = writeDetails.products.some(row => row.id === data.sourceId) &&
          (!data.sourceQuantity || w.quantitySignature(source?.data()) === data.sourceQuantity);
      }
      if (!pending || prefs.revision !== data.recipientRevision ||
          !c.selectedForEvent(prefs, user, directory, c.millis(data.occurredAt))) {
        tx.set(ledgerRef, { lastStatus: 'CANCELLED' }, { merge: true });
        if (prefs.lastMailId === mailId) tx.set(recipientRef, { lastStatus: 'CANCELLED' }, { merge: true });
        return;
      }
      // A failed Write message must not retry an old snapshot of the queue.
      const refreshed = writeDetails ? {
        from: w.MAIL_FROM,
        message: renderWriteMessage({ details: writeDetails, sourceId: data.sourceId,
          changeKind: data.changeKind || 'added', generatedAt: clock(), url: w.URL, timeZone: c.TIME_ZONE }),
      } : {};
      tx.update(mailRef, { ...refreshed, 'delivery.state': 'RETRY' });
      tx.set(ledgerRef, { lastStatus: 'RETRY', retriedAt: FieldValue.serverTimestamp(),
        ...(writeDetails ? { envelopeHash: c.envelopeHash({ ...mail, ...refreshed }) } : {}),
      }, { merge: true });
      if (prefs.lastMailId === mailId) tx.set(recipientRef, { lastStatus: 'RETRY' }, { merge: true });
    });
  }

  return { api, onNewWork, onWriteWork, onDaily, onDelivery, retryEmail, listRecipients, verifyAdmin, readPendingSummary, readWriteSummary };
}

module.exports = { createService, CONFIG, RECIPIENTS, EVENTS, DELIVERIES };
