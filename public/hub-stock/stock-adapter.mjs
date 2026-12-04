import { PROTOCOL, BALANCES, ledgerOf, descriptor, mutationDeltas, validateBalances } from './stock-core.mjs?v=20261204-guard1';

const exists = snapshot => typeof snapshot.exists === 'function' ? snapshot.exists() : !!snapshot.exists;
const dataOf = snapshot => exists(snapshot) ? snapshot.data() : null;
const keyOf = reference => reference.path;
const stockFields = ['code', 'warehouse', 'site', 'magazzino', 'location', 'customer', 'supplierName', 'supplier', 'qty', 'type'];

export function nextMovement(previous, operations) {
  let value = previous ? { ...previous } : null;
  for (const op of operations) {
    if (op.kind === 'delete') { value = null; continue; }
    if (!op.data || typeof op.data !== 'object' || Array.isArray(op.data)) throw new Error('Aggiornamento movimento non riconosciuto.');
    if (op.kind === 'update' && !value) throw new Error('Movimento non più presente: aggiorna i dati.');
    if (op.options?.mergeFields) throw new Error('Modifica parziale del movimento non supportata dalla verifica giacenze.');
    value = op.kind === 'set' && !op.options?.merge ? { ...op.data } : { ...(value || {}), ...op.data };
    for (const field of stockFields) if (value[field] && typeof value[field] === 'object') throw new Error('Trasformazione della giacenza non supportata: nessun movimento salvato.');
  }
  return value;
}

function nativeWrite(target, op) {
  if (op.kind === 'delete') return target.delete(op.ref);
  if (op.kind === 'update') return target.update(op.ref, op.data, ...(op.rest || []));
  return op.options ? target.set(op.ref, op.data, op.options) : target.set(op.ref, op.data);
}

/** Adds stock validation to the existing SDK. Unrelated paths use the native SDK unchanged. */
export function createGuardedFirestore(native) {
  const nativeBatch = native.writeBatch.bind(native);
  const nativeTransaction = native.runTransaction.bind(native);

  async function applyGuarded(tx, db, operations, expectations = [], reads = new Map()) {
    const stockOps = operations.filter(op => ledgerOf(keyOf(op.ref)));
    if (!stockOps.length) { operations.forEach(op => nativeWrite(tx, op)); return; }
    const protocolRef = native.doc(db, PROTOCOL);
    const protocol = dataOf(await tx.get(protocolRef));
    // Phase-one rollout: ordinary application writes continue while the server worker is disabled.
    if (!protocol?.enabled) { operations.forEach(op => nativeWrite(tx, op)); return; }
    if (protocol.version !== 1 || protocol.ready !== true || !Number.isSafeInteger(protocol.revision) || protocol.revision < 0) throw new Error('Verifica inventario in corso. Riprova tra pochi secondi.');
    const groups = new Map();
    for (const op of stockOps) {
      const path = keyOf(op.ref), group = groups.get(path) || [];
      group.push(op); groups.set(path, group);
    }
    const changes = [];
    for (const [path, ops] of groups) {
      const snap = reads.get(path) || await tx.get(ops[0].ref);
      const before = dataOf(snap), after = nextMovement(before, ops);
      if (protocol.workerOwnsDdt && native.allowDaneaWrites !== true && [before, after].some(value => value?.source === 'DaneaXML')) throw new Error('Questo scarico è gestito dai DDT. Riapri il documento dalla sezione DDT per modificarlo.');
      changes.push({ ledger: ledgerOf(path), before, after });
    }
    const deltas = mutationDeltas(changes);
    const ids = new Set(deltas.keys());
    for (const item of expectations) ids.add(descriptor(item.ledger, item.code, item.warehouse, item.customer, item.scope || 'warehouse').id);
    const balances = new Map();
    for (const id of ids) {
      const value = dataOf(await tx.get(native.doc(db, BALANCES + '/' + id)));
      if (value) balances.set(id, value);
    }
    // Existing ledger records must have seeded balances; never silently reconstruct them while writing.
    for (const change of changes) if (change.before && change.before.qty) {
      const prior = mutationDeltas([{ ledger: change.ledger, before: null, after: change.before }]);
      for (const id of prior.keys()) if (!balances.has(id)) throw new Error('Riferimento giacenza mancante: operazione bloccata, verifica necessaria.');
    }
    const updates = validateBalances(deltas, balances, expectations);
    if (operations.length + updates.size + 1 > 500) throw new Error('Operazione troppo ampia per un salvataggio unico. Nessun movimento salvato: verifica necessaria.');
    for (const op of operations) nativeWrite(tx, op);
    for (const [id, balance] of updates) tx.set(native.doc(db, BALANCES + '/' + id), { ...balance, updatedAt: native.serverTimestamp() });
    tx.update(protocolRef, { revision: protocol.revision + 1, updatedAt: native.serverTimestamp() });
  }

  function writeBatch(db) {
    const batch = nativeBatch(db), operations = [], expectations = [];
    const wrapper = {
      set(ref, data, options) { operations.push({ kind: 'set', ref, data, options }); nativeWrite(batch, operations.at(-1)); return wrapper; },
      update(ref, data, ...rest) {
        // Field/value overloads are kept native for non-stock data.
        if (ledgerOf(keyOf(ref)) && (typeof data !== 'object' || rest.length)) throw new Error('Modifica movimento non riconosciuta.');
        operations.push({ kind: 'update', ref, data, rest }); batch.update(ref, data, ...rest); return wrapper;
      },
      delete(ref) { operations.push({ kind: 'delete', ref }); batch.delete(ref); return wrapper; },
      stockExpected(value) { expectations.push(value); return wrapper; },
      commit() {
        if (!operations.some(op => ledgerOf(keyOf(op.ref)))) return batch.commit();
        return nativeTransaction(db, tx => applyGuarded(tx, db, operations, expectations));
      }
    };
    return wrapper;
  }

  async function single(kind, reference, data, options, expectations = []) {
    const db = reference.firestore;
    const op = { kind, ref: reference, data, options };
    await nativeTransaction(db, tx => applyGuarded(tx, db, [op], expectations));
  }

  function setDoc(ref, data, options) {
    if (!ledgerOf(keyOf(ref))) return native.setDoc(ref, data, options);
    return single('set', ref, data, options);
  }
  function updateDoc(ref, data, ...rest) {
    if (!ledgerOf(keyOf(ref))) return native.updateDoc(ref, data, ...rest);
    if (typeof data !== 'object' || rest.length) throw new Error('Modifica movimento non riconosciuta.');
    return single('update', ref, data);
  }
  function deleteDoc(ref) {
    if (!ledgerOf(keyOf(ref))) return native.deleteDoc(ref);
    return single('delete', ref);
  }
  async function addDoc(ref, data, stockExpectation) {
    if (!ledgerOf(keyOf(ref) + '/new')) return native.addDoc(ref, data);
    const document = native.doc(ref);
    await single('set', document, data, undefined, stockExpectation ? [stockExpectation] : []);
    return document;
  }

  function runTransaction(db, callback, options) {
    return nativeTransaction(db, async tx => {
      const operations = [], expectations = [], reads = new Map();
      const wrapper = {
        async get(ref) { const result = await tx.get(ref); reads.set(keyOf(ref), result); return result; },
        set(ref, data, options) { operations.push({ kind: 'set', ref, data, options }); return wrapper; },
        update(ref, data, ...rest) {
          if (ledgerOf(keyOf(ref)) && (typeof data !== 'object' || rest.length)) throw new Error('Modifica movimento non riconosciuta.');
          operations.push({ kind: 'update', ref, data, rest }); return wrapper;
        },
        delete(ref) { operations.push({ kind: 'delete', ref }); return wrapper; },
        stockExpected(value) { expectations.push(value); return wrapper; }
      };
      const result = await callback(wrapper);
      await applyGuarded(tx, db, operations, expectations, reads);
      return result;
    }, options);
  }
  return { writeBatch, setDoc, addDoc, updateDoc, deleteDoc, runTransaction, applyGuarded };
}
