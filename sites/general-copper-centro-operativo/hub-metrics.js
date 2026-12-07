/* General Copper: read-only projection of the existing Hub ledgers.
   A DDT is identified once by its Hub key; quantities come ONLY from Hub rows.
   Internal projected rows may hold transfer matching keys. The returned model
   never includes customer/supplier/product names, free notes, prices or financial data. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GCHub = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const LEDGERS = ['inventoryMovements', 'finishedInventoryMovements'];
  const COLLECTIONS = [...LEDGERS, 'daneaDdtCompleted', 'hubDdtState', 'daneaDdts'];
  const text = (v, max = 180) => typeof v === 'string' ? v.trim().slice(0, max) : '';
  const day = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) ? v : null;
  const numeric = v => typeof v === 'number' && Number.isFinite(v) ? v : null;
  const time = v => {
    if (v && typeof v.toMillis === 'function') v = v.toMillis();
    if (typeof v === 'string') v = Date.parse(v);
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };
  const iso = v => { const t = time(v); return t === null ? null : new Date(t).toISOString(); };
  const dateAt = v => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' }).format(new Date(v));
  const warehouse = v => ({ cerea: 'Cerea', concamarise: 'Concamarise', prisma: 'Prisma', prodotti_finiti: 'Prodotti finiti' })[text(v).toLowerCase()] || 'Sede non indicata';
  const unit = v => { const s = text(v, 20).toLowerCase(); return ({ pz: 'pz', pezzi: 'pz', nr: 'pz', n: 'pz', kg: 'kg', lt: 'l', l: 'l', litri: 'l', t: 't', ton: 't', gr: 'g', g: 'g' })[s] || s || 'unità non indicata'; };
  function key(number, date) { const n = text(number, 100), d = day(date); return n && d ? n + '__' + d : null; }
  function keyParts(k) { const m = /^(.*)__(\d{4}-\d{2}-\d{2})$/.exec(text(k, 120)); return m && key(m[1], m[2]) ? { key: key(m[1], m[2]), number: m[1], date: m[2] } : null; }
  function documentIdentity(raw, id) { return keyParts(raw.key) || keyParts(id) || keyParts(key(String(raw.number || ''), raw.date)); }
  const refs = value => Array.isArray(value) ? value.filter(v => typeof v === 'string' && v && v.length < 500) : [];
  function project(collection, id, raw) {
    raw = raw && typeof raw === 'object' ? raw : {};
    if (LEDGERS.includes(collection)) {
      const source = text(raw.source).toLowerCase(), docType = text(raw.docType).toUpperCase();
      const kind = raw.estrusoreSync === true || docType === 'ESTRUSORE_SPOSTAMENTO_SYNC' || source.includes('→ estrusore') ? 'mirror'
        : source === 'daneaxml' ? 'ddt' : source === 'spostamento' || docType === 'SPOSTAMENTO_HUB' ? 'transfer'
        : source === 'produzione pf' || docType === 'PRODUZIONE' ? 'production'
        : source.includes('rettifica') ? 'adjustment' : 'movement';
      const doc = keyParts(raw.daneaDdtKey || raw.daneaDdtkey) || keyParts(key(String(raw.docNum || ''), raw.docDateRaw || raw.date));
      const qty = numeric(raw.qty), type = ['IN', 'OUT'].includes(raw.type) ? raw.type : null;
      return {
        id: collection + '/' + id, localId: id, collection, kind, type, qty, unit: unit(raw.uom),
        code: text(raw.code), item: text(raw.item) || text(raw.code) || 'Articolo',
        date: day(raw.date), at: iso(raw.createdAt) || iso(raw.createdAtIso), warehouse: warehouse(raw.warehouse),
        ddtKey: kind === 'ddt' && doc ? doc.key : null,
        group: text(raw.moveInvGroupId), line: text(raw.lineNo), from: warehouse(raw.fromWarehouse), to: warehouse(raw.toWarehouse),
        production: kind === 'production' ? text(raw.productionBatchId || raw.docNum) : '',
        // Only used internally to match unambiguous legacy transfer pairs.
        legacyMatch: kind === 'transfer' && !raw.moveInvGroupId ? JSON.stringify([text(raw.customer, 1000), text(raw.note, 2000), text(raw.code), qty, unit(raw.uom), day(raw.date)]) : null,
        valid: qty !== null && qty >= 0 && !!type && !!day(raw.date)
      };
    }
    let decodedId = id;
    try { decodedId = decodeURIComponent(id); } catch (_) {}
    const identity = documentIdentity(raw, decodedId);
    if (collection === 'daneaDdts') return { id, identity: keyParts(raw.key) || keyParts(raw.ddtKey) || identity, xmlHash: text(raw.xmlHash) };
    if (collection === 'daneaDdtCompleted') return {
      id, identity, xmlHash: text(raw.xmlHash), at: iso(raw.createdAt), autoDischarge: raw.autoDischarge === true,
      references: [...refs(raw.movementIds).map(x => LEDGERS[0] + '/' + x), ...refs(raw.finishedMovementIds).map(x => LEDGERS[1] + '/' + x)]
    };
    if (collection === 'hubDdtState') {
      const a = raw.historyAcknowledgement;
      return { id, identity, status: ['completed', 'review', 'blocked', 'reopened', 'pending', 'processing', 'ready', 'historical'].includes(raw.status) ? raw.status : 'unknown', at: iso(raw.updatedAt),
        history: raw.status === 'historical' && a?.version === 1 && a.approval === 'owner-2026-12-07' && a.key === identity?.key && identity.date < '2026-12-04'
          ? { sourceHash: text(a.sourceHash), completedHash: text(a.completedHash) } : null };
    }
    if (collection === 'hubDdtAutomation') return {
      exists: raw.exists !== false, auto: raw.autoEnabled === true, imported: raw.importEnabled === true, worker: raw.workerOwnsDdt === true,
      checkedAt: iso(raw.lastCheckedAt), sourceAt: iso(raw.source && raw.source.exportedAt), error: !!raw.lastError
    };
    throw new Error('Unsupported Hub source');
  }
  const rowsFrom = v => v instanceof Map ? [...v.values()] : Array.isArray(v) ? v : [];
  const unique = values => [...new Set(values)];
  // Change detection only, not a security or authentication primitive.
  function fingerprint(value) { const str = JSON.stringify(value); let a = 2166136261, b = 3335557771; for (let i=0;i<str.length;i++) { a=Math.imul(a^str.charCodeAt(i),16777619); b=Math.imul(b^str.charCodeAt(i),2246822519); } return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0'); }
  const publicNumber = value => (String(value || '').match(/^\s*(\d+(?:[\/.\-]\d+)*)/) || [null, '—'])[1];
  const publicUnit = value => ['kg','g','t','l','ml','pz','m','mt','mq','mc','m2','m3'].includes(value) ? value : 'unità non indicata';
  function quantities(rows, predicate = () => true) {
    const totals = new Map();
    for (const r of rows) if (r.valid && r.qty > 0 && predicate(r)) totals.set(r.unit, (totals.get(r.unit) || 0) + r.qty);
    return [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([unit, qty]) => ({ unit: publicUnit(unit), qty: Math.round(qty * 1e6) / 1e6 }));
  }
  function operation(id, kind, rows, extra = {}) {
    rows = [...new Map(rows.map(r => [r.id, r])).values()];
    return Object.assign({ id, kind, date: rows.map(r => r.date).filter(Boolean).sort().at(-1) || null,
      at: rows.map(r => r.at).filter(Boolean).sort().at(-1) || null, status: 'recorded',
      rowCount: rows.filter(r => r.valid && r.qty > 0).length, recordCount: rows.length, warehouses: unique(rows.map(r => r.warehouse)),
      articleCount: unique(rows.map(r => r.code || r.item)).length, quantities: quantities(rows),
      contentSignature: fingerprint(rows.map(r => [r.id,r.type,r.qty,r.unit,r.code,r.item,r.date,r.warehouse,r.from,r.to]).sort((a,b)=>a[0].localeCompare(b[0]))),
      invalidRows: rows.filter(r => !r.valid).length }, extra);
  }
  function signature(op) {
    return JSON.stringify([op.kind, op.status, op.date, op.rowCount, op.quantities, op.warehouses, op.contentSignature, op.missingReferences, op.invalidRows, op.completed, op.pending, op.inHub, op.workflowStatus]);
  }
  function build(input, danea, now = Date.now()) {
    const today = dateAt(now), month = today.slice(0, 7);
    const rows = new Map();
    for (const col of LEDGERS) for (const row of rowsFrom(input[col])) rows.set(row.id, row);
    const completions = rowsFrom(input.daneaDdtCompleted), states = rowsFrom(input.hubDdtState), cached = rowsFrom(input.daneaDdts), auto = input.automation;
    // Same queue as Hub's "Da verificare" tab: cached DDTs without completion.
    // Structural problems on already completed historical records are a separate audit.
    const completedKeys = new Set(completions.filter(c => c.identity).map(c => c.identity.key));
    const cachedKeys = new Set(cached.filter(c => c.identity).map(c => c.identity.key));
    const cachedByKey = new Map(cached.filter(c => c.identity).map(c => [c.identity.key,c]));
    const queueKnown = Array.isArray(input.daneaDdts) || input.daneaDdts instanceof Map;
    const queueInvalid = [...cached, ...completions].some(c => !c.identity);
    const pendingKeys = new Set([...cachedKeys].filter(k => !completedKeys.has(k)));
    const documents = new Map(), claimed = new Map(), consumed = new Set(), operations = [];
    let invalidDocuments = 0;
    function ensure(identity) {
      if (!identity) { invalidDocuments++; return null; }
      let d = documents.get(identity.key);
      if (!d) { d = { ...identity, completions: [], states: [], rows: new Map(), source: false }; documents.set(identity.key, d); }
      return d;
    }
    // Danea provides metadata, never another stock row or another operation.
    for (const d of danea && danea.documents || []) if (d.type === 'D') { const x = ensure(keyParts(key(d.number, d.date))); if (x) x.source = true; }
    for (const c of cached) ensure(c.identity);
    for (const c of completions) { const d = ensure(c.identity); if (d) { d.completions.push(c); for (const ref of c.references) { const owners = claimed.get(ref) || new Set(); owners.add(d.key); claimed.set(ref, owners); } } }
    for (const s of states) { const d = ensure(s.identity); if (d) d.states.push(s); }
    for (const r of rows.values()) if (r.kind === 'ddt') { const d = ensure(keyParts(r.ddtKey)); if (d) d.rows.set(r.id, r); else consumed.add(r.id); }
    for (const d of documents.values()) {
      const references = unique(d.completions.flatMap(c => c.references));
      let missingReferences = 0, conflict = d.completions.length > 1;
      for (const ref of references) {
        const r = rows.get(ref);
        if (!r) { missingReferences++; continue; }
        if (claimed.get(ref).size > 1 || r.type !== 'OUT' || r.kind !== 'ddt' || (r.ddtKey && r.ddtKey !== d.key)) { conflict = true; continue; }
        d.rows.set(ref, r);
      }
      const movementRows = [...d.rows.values()];
      for (const r of movementRows) consumed.add(r.id);
      const unreferenced = movementRows.filter(r => !references.includes(r.id)).length;
      const latestState = d.states.slice().sort((a,b)=>(b.at||'').localeCompare(a.at||''))[0];
      const ack = latestState?.history;
      const historical = latestState?.status === 'historical' && ack?.sourceHash && ack.completedHash && d.completions.length === 1
        && cachedByKey.get(d.key)?.xmlHash === ack.sourceHash && d.completions[0].xmlHash === ack.completedHash;
      let status = 'acquired';
      if (d.states.some(s => s.status === 'blocked')) status = 'blocked';
      else if (historical && !d.states.some(s => ['review', 'reopened', 'unknown'].includes(s.status))) status = 'historical';
      else if (d.states.some(s => s.status === 'historical')) status = 'review';
      else if (conflict || missingReferences || movementRows.some(r => !r.valid) || unreferenced || d.states.some(s => ['review', 'reopened', 'unknown'].includes(s.status))) status = 'review';
      else if (references.length && movementRows.some(r => r.qty > 0) && d.completions.every(c => c.autoDischarge)) status = 'discharged';
      else if (d.completions.length) status = movementRows.some(r => r.qty > 0) ? 'review' : 'no-stock';
      const op = operation('ddt:' + fingerprint(d.key), 'ddt', movementRows, { number: publicNumber(d.number), date: d.date, status, missingReferences, unreferenced, completed: completedKeys.has(d.key), pending: pendingKeys.has(d.key),
        inHub: cachedKeys.has(d.key) || d.completions.length > 0 || d.states.length > 0 || movementRows.length > 0, workflowStatus: latestState?.status || null,
        at: [...movementRows.map(r => r.at), ...d.completions.map(c => c.at)].filter(Boolean).sort().at(-1) || null });
      operations.push(op);
    }
    const transferGroups = new Map(), productionGroups = new Map(), legacy = [];
    for (const r of rows.values()) {
      if (consumed.has(r.id) || r.qty === 0) continue;
      if (r.kind === 'transfer') {
        if (r.group) { const list = transferGroups.get(r.group) || []; list.push(r); transferGroups.set(r.group, list); }
        else legacy.push(r);
      } else if (r.kind === 'production' && r.production) {
        const id = r.production + '__' + r.date, list = productionGroups.get(id) || []; list.push(r); productionGroups.set(id, list);
      } else operations.push(operation('row:' + r.id, r.kind, [r], { direction: r.type, status: r.valid ? 'recorded' : 'review' }));
    }
    function transfer(id, list) {
      const bins = new Map(); let valid = true;
      for (const r of list) {
        if (!r.valid || r.warehouse === 'Sede non indicata') valid = false;
        const k = JSON.stringify([r.code, r.unit, r.line]), b = bins.get(k) || { in: 0, out: 0, iw: new Set(), ow: new Set() };
        if (r.type === 'IN') { b.in += r.qty || 0; b.iw.add(r.warehouse); }
        else if (r.type === 'OUT') { b.out += r.qty || 0; b.ow.add(r.warehouse); }
        bins.set(k, b);
      }
      if ([...bins.values()].some(b => b.in <= 0 || Math.abs(b.in - b.out) > 1e-6 || [...b.iw].some(w => b.ow.has(w)))) valid = false;
      return operation('transfer:' + id, 'transfer', list, { status: valid ? 'recorded' : 'review', quantities: quantities(list, r => r.type === 'OUT'),
        from: unique(list.filter(r => r.type === 'OUT').map(r => r.warehouse)), to: unique(list.filter(r => r.type === 'IN').map(r => r.warehouse)) });
    }
    for (const [id, list] of transferGroups) operations.push(transfer(id, list));
    // Legacy pairs: unique in both directions, same item/owner/note/quantity/day,
    // different warehouses and <=2s apart. Ambiguity never invents a transfer.
    const byMatch = new Map();
    for (const r of legacy) { const list = byMatch.get(r.legacyMatch) || []; list.push(r); byMatch.set(r.legacyMatch, list); }
    const paired = new Set();
    for (const list of byMatch.values()) {
      const candidates = r => list.filter(x => x.id !== r.id && x.type !== r.type && x.valid && r.valid && x.warehouse !== r.warehouse && time(x.at) !== null && time(r.at) !== null && Math.abs(time(x.at) - time(r.at)) <= 2000);
      for (const r of list) if (r.type === 'OUT' && !paired.has(r.id)) {
        const matches = candidates(r); if (matches.length !== 1 || candidates(matches[0]).length !== 1 || paired.has(matches[0].id)) continue;
        paired.add(r.id); paired.add(matches[0].id); operations.push(transfer('legacy:' + r.id + '|' + matches[0].id, [r, matches[0]]));
      }
    }
    const unmatched = legacy.filter(r => !paired.has(r.id));
    // Unidentified legs remain accounted as rows, not two fictitious operations.
    for (const [id, list] of productionGroups) operations.push(operation('production:' + id, 'production', list, { quantities: quantities(list, r => r.type === 'IN'), status: list.every(r => r.valid) ? 'recorded' : 'review' }));
    for (const op of operations) op.signature = signature(op);
    operations.sort((a, b) => (b.at || b.date || '').localeCompare(a.at || a.date || '') || a.id.localeCompare(b.id));
    const all = [...rows.values()], todayRows = all.filter(r => r.date === today && r.valid && r.qty > 0 && !['transfer', 'mirror'].includes(r.kind));
    const ddt = operations.filter(o => o.kind === 'ddt'), transfers = operations.filter(o => o.kind === 'transfer');
    let automation = 'unknown';
    if (auto && auto.exists) automation = auto.error ? 'error' : !auto.worker || !auto.auto || !auto.imported ? 'paused'
      : !time(auto.checkedAt) || now - time(auto.checkedAt) > 15 * 60000 || !time(auto.sourceAt) || now - time(auto.sourceAt) > 90 * 60000 || time(auto.sourceAt) > now + 600000 ? 'stale' : 'ok';
    return { today, operations, automation, sourceAt: auto && auto.sourceAt, checkedAt: auto && auto.checkedAt,
      counts: { rows: rows.size, materials: rowsFrom(input[LEDGERS[0]]).length, finished: rowsFrom(input[LEDGERS[1]]).length,
        inToday: todayRows.filter(r => r.type === 'IN').length, outToday: todayRows.filter(r => r.type === 'OUT').length,
        ddtToday: ddt.filter(o => o.status === 'discharged' && o.date === today).length,
        ddtMonth: ddt.filter(o => o.status === 'discharged' && o.date && o.date.startsWith(month)).length,
        ddtDischarged: ddt.filter(o => o.status === 'discharged').length,
        ddtReview: ddt.filter(o => ['review', 'blocked'].includes(o.status)).length,
        ddtPending: queueKnown && !queueInvalid ? pendingKeys.size : null,
        ddtPendingAlerts: queueKnown && !queueInvalid ? unique(states.filter(s => s.identity && pendingKeys.has(s.identity.key) && ['blocked', 'review', 'reopened'].includes(s.status)).map(s => s.identity.key)).length : null,
        ddtCompleted: completedKeys.size, ddtCached: cachedKeys.size,
        ddtNoStock: ddt.filter(o => o.status === 'no-stock').length, ddtAcquired: ddt.filter(o => o.status === 'acquired').length,
        transferToday: unmatched.some(r => r.date === today) || transfers.some(o => o.date === today && o.status === 'review') ? null : transfers.filter(o => o.date === today && o.status === 'recorded').length,
        transfers: transfers.filter(o => o.status === 'recorded').length, transferReview: transfers.filter(o => o.status === 'review').length,
        unmatchedTransferRows: unmatched.length, unmatchedTransferToday: unmatched.filter(r => r.date === today).length,
        invalidRows: all.filter(r => !r.valid).length, zeroQuantityRows: all.filter(r => r.qty === 0).length, invalidDocuments, duplicateReferenceOwners: [...claimed.values()].filter(s => s.size > 1).length },
      lastMovement: all.map(r => r.at).filter(Boolean).sort().at(-1) || null,
      recent: operations.filter(o => o.kind !== 'ddt' || o.status !== 'acquired').slice(0, 8)
    };
  }
  function diff(before, after) {
    if (!before || !after) return [];
    const old = new Map(before.operations.map(x => [x.id, x])), next = new Map(after.operations.map(x => [x.id, x])), changes = [];
    for (const op of next.values()) if (!old.has(op.id)) changes.push({ kind: 'added', operation: op }); else if (old.get(op.id).signature !== op.signature) changes.push({ kind: 'updated', operation: op });
    for (const op of old.values()) if (!next.has(op.id)) changes.push({ kind: 'removed', operation: op });
    return changes;
  }
  return Object.freeze({ COLLECTIONS, LEDGERS, project, build, diff, key });
});
