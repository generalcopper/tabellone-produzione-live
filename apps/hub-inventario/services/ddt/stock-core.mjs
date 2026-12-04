/* Shared, exact stock accounting. This module has no network or persistence. */
export const ORGANIZATION = 'orgs/generalcopper';
export const PROTOCOL = ORGANIZATION + '/hubStockProtocol/main';
export const BALANCES = ORGANIZATION + '/hubStockBalances';
export const LEDGERS = new Set(['inventoryMovements', 'finishedInventoryMovements']);
export const text = value => String(value ?? '').trim();
export const normalized = value => text(value).toLowerCase();
export function milli(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Quantità non valida: nessuna operazione eseguita.');
  const scaled = value * 1000, result = Math.round(scaled);
  if (!Number.isSafeInteger(result) || Math.abs(scaled - result) > 0.000001) throw new Error('Quantità con precisione superiore al millesimo: verifica necessaria.');
  return result;
}
export function ledgerOf(path) {
  const parts = text(path).split('/');
  return parts.length === 4 && parts[0] === 'orgs' && parts[1] === 'generalcopper' && LEDGERS.has(parts[2]) ? parts[2] : null;
}
export function warehouseOf(data, ledger) {
  if (ledger === 'finishedInventoryMovements') return 'prodotti_finiti';
  const value = normalized(data.warehouse || data.site || data.magazzino || data.location);
  if (!value || value === 'cerea' || value.includes('cerea')) return 'cerea';
  if (value.includes('conca')) return 'concamarise';
  if (value.includes('prisma')) return 'prisma';
  throw new Error('Sede inventario non riconosciuta: ' + value);
}
export function descriptor(ledger, code, warehouse, customer = '', scope = 'owner') {
  const codeKey = normalized(code);
  const owner = ledger === 'finishedInventoryMovements' || scope === 'warehouse' ? '' : normalized(customer);
  const key = JSON.stringify([ledger, codeKey, warehouse, scope, owner]);
  const id = encodeURIComponent(key);
  if (!codeKey || id.length > 1400) throw new Error('Codice articolo non valido per la verifica giacenze.');
  return { id, key, ledger, code: text(code), codeKey, warehouse, scope, customer: scope === 'owner' ? text(customer) : '', owner };
}
export function movementEntries(ledger, data, { legacy = false } = {}) {
  if (!data) return [];
  const amount = milli(data.qty), kind = text(data.type).toUpperCase();
  if (!['IN', 'OUT'].includes(kind)) throw new Error('Tipo movimento non valido.');
  if (!legacy && amount < 0) throw new Error('Quantità negativa: verifica necessaria.');
  if (!amount) return [];
  const warehouse = warehouseOf(data, ledger), customer = text(data.customer || data.supplierName || data.supplier);
  const signed = kind === 'OUT' ? -amount : amount;
  return ['owner', 'warehouse'].map(scope => ({ ...descriptor(ledger, data.code, warehouse, customer, scope), amount: signed }));
}
export function buildBalances(context) {
  const balances = new Map();
  for (const ledger of LEDGERS) for (const movement of context[ledger] || []) {
    for (const entry of movementEntries(ledger, movement, { legacy: true })) {
      const current = balances.get(entry.id) || { ...entry, quantityMilli: 0 };
      current.quantityMilli += entry.amount;
      if (!Number.isSafeInteger(current.quantityMilli)) throw new Error('Giacenza fuori intervallo.');
      delete current.amount; balances.set(entry.id, current);
    }
  }
  return balances;
}
export function mutationDeltas(changes) {
  const deltas = new Map();
  for (const { ledger, before, after } of changes) {
    for (const [data, sign, legacy] of [[before, -1, true], [after, 1, false]]) {
      for (const entry of movementEntries(ledger, data, { legacy })) {
        const row = deltas.get(entry.id) || { ...entry, deltaMilli: 0 };
        row.deltaMilli += entry.amount * sign;
        if (!Number.isSafeInteger(row.deltaMilli)) throw new Error('Variazione fuori intervallo.');
        delete row.amount; deltas.set(entry.id, row);
      }
    }
  }
  return deltas;
}
export function validateBalances(deltas, existing, expectations = []) {
  for (const expected of expectations) {
    const key = descriptor(expected.ledger, expected.code, expected.warehouse, expected.customer, expected.scope || 'warehouse');
    if ((existing.get(key.id)?.quantityMilli || 0) !== milli(expected.quantity)) {
      throw new Error('La giacenza è cambiata durante l’operazione. Aggiorna i dati e riprova.');
    }
  }
  const updates = new Map();
  for (const [id, delta] of deltas) {
    const old = existing.get(id), before = old?.quantityMilli || 0;
    if (!Number.isSafeInteger(before) || (old && old.key !== delta.key)) throw new Error('Verifica giacenza non coerente: operazione bloccata.');
    const next = before + delta.deltaMilli;
    if (!Number.isSafeInteger(next)) throw new Error('Giacenza fuori intervallo.');
    // Historical negative stock is preserved. New operations cannot make it worse.
    if (delta.deltaMilli < 0 && next < 0) throw new Error('Giacenza insufficiente o cambiata per ' + delta.code + ' (' + delta.warehouse + '). Nessun movimento salvato.');
    if (delta.deltaMilli) { const row = { ...delta, quantityMilli: next }; delete row.deltaMilli; updates.set(id, row); }
  }
  return updates;
}
