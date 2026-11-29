'use strict';
const c = require('./vendor/core');
const SKU = value => String(value || '').trim().replace(/\s+/g, ' ').toUpperCase();
function quantity(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  let raw = String(value).trim().replace(/\s+/g, '');
  if (/^-?\d{1,3}(?:\.\d{3})+$/.test(raw)) raw = raw.replace(/\./g, '');
  const n = Number(raw);
  return Number.isSafeInteger(n) && Math.abs(n) <= 10000000 ? n : null;
}
function asin(d) {
  const value = d.asin ?? d.ASIN ?? d.amazonAsin ?? d.productAsin ?? d.asinGroupKey ??
    d.skuUnificationAsin ?? d.skuUnification?.asin ?? d.asinUnification?.asin ??
    String(d.title || d.name || '').match(/\bASIN\s*:\s*([A-Z0-9]{10})\b/i)?.[1] ?? '';
  const key = String(value).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return key.length === 10 ? key : '';
}
function productName(value, sku) {
  let text = c.productTitle(value || sku).replace(/https?:\/\/\S+|www\.\S+/gi, '').replace(/[*<>`•]/g, '').trim();
  const split = text.search(/\s*(?:\||[–—]|,\s+(?=[A-Za-zÀ-ÖØ-öø-ÿ])|\(\s*Contiene\b)/i);
  if (split > 0 && /\d+\s*(?:kg|ml|lt|l|g)\b/i.test(text.slice(0, split))) text = text.slice(0, split);
  return text.slice(0, 85).trim() || 'un prodotto';
}
function inventoryIndex(inventory) {
  const rows = inventory.map(row => ({ ...row.data, sku: SKU(row.data.sku || row.id) }));
  const bySku = new Map(), groups = new Map();
  for (const row of rows) {
    if (!row.sku) continue;
    bySku.set(row.sku, row);
    const key = asin(row) ? 'ASIN:' + asin(row) : 'SKU:' + row.sku;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const owners = new Map();
  for (const group of groups.values()) {
    const skus = new Set(group.map(row => row.sku));
    const declarations = [], invalid = [];
    for (const row of group) {
      const source = SKU(row.sharedStockSourceSku || row.authoritativeStockSku || row.stockOwnerSku);
      if (!source) continue;
      if (!skus.has(source)) { invalid.push(source); continue; }
      declarations.push({ source, revision: Math.max(Number(row.sharedStockRevisionAtClient) || 0, Number(row.stockUpdatedAtClient) || 0) });
    }
    let owner = '';
    if (declarations.length) {
      const latest = Math.max(...declarations.map(row => row.revision));
      const sources = [...new Set(declarations.filter(row => row.revision === latest).map(row => row.source))];
      if (sources.length === 1) owner = sources[0];
    } else if (!invalid.length) {
      const canonical = [...new Set(group.map(row => SKU(row.canonicalSku || row.skuGroupCanonical || row.masterSku ||
        row.parentSku || row.aliasOfSku || row.skuUnification?.canonicalSku || row.sku)).filter(key => skus.has(key)))];
      owner = canonical.length === 1 ? canonical[0] : [...skus].sort((a, b) => a.localeCompare(b))[0];
    }
    for (const row of group) owners.set(row.sku, owner ? { owner, data: bySku.get(owner), members: group } : null);
  }
  return { bySku, owners };
}
const RACKS = new Set();
for (const [rack, start, end] of [['A',1,4],['B',1,4],['C',0,4],['D',1,5],['E',1,3],['F',0,2],['G',1,3]]) {
  for (let bay = start; bay <= end; bay++) for (let level = 1; level <= (rack === 'G' ? 1 : 3); level++) {
    const two = (rack === 'A' && bay === 4) || (rack === 'C' && bay === 1) || (rack === 'D' && bay === 4) || (rack === 'E' && bay === 3);
    for (let pallet = 1; pallet <= (two ? 2 : 3); pallet++) RACKS.add(`${rack}${String(bay).padStart(2, '0')}-L${level}-P${pallet}`);
  }
}
function rackQuantity(data, physical) {
  if (physical <= 0) return 0;
  const allocations = Array.isArray(data.rackAllocations) ? data.rackAllocations : [];
  const explicit = allocations.filter(row => RACKS.has(String(row.code || row.location || row.rackLocation || row.ubicazione || '').toUpperCase().replace(/\s+/g, '')) && quantity(row.qty ?? row.quantity ?? row.pieces ?? row.qta) > 0)
    .reduce((sum, row) => sum + quantity(row.qty ?? row.quantity ?? row.pieces ?? row.qta), 0);
  if (explicit) return Math.min(physical, explicit);
  const raw = Object.hasOwn(data, 'rackLocations') ? data.rackLocations : data.rackLocation || data.shelfLocation || data.storageSlot || data.warehouseSlot || data.ubicazione || '';
  const locations = (Array.isArray(raw) ? raw : String(raw).split(/[;,\n]/)).map(value => String(value).trim().toUpperCase()).filter(Boolean);
  return locations.some(value => RACKS.has(value)) ? physical : 0;
}
function analyze(details, inventory, channel, checkedAt = Date.now()) {
  const relevant = details[channel.toLowerCase()];
  if (!relevant) return { state: 'unavailable', checkedAt };
  const index = inventoryIndex(inventory), demands = new Map(), issues = [];
  for (const category of ['FBA', 'FBM']) for (const row of details[category.toLowerCase()].products) {
    const item = index.owners.get(SKU(row.sku));
    const key = item?.owner || 'UNKNOWN:' + SKU(row.sku);
    const demand = demands.get(key) || { item, FBA: 0, FBM: 0, title: productName(row.title || item?.data?.title || item?.data?.name, row.sku) };
    demand[category] += row.qty; demands.set(key, demand);
  }
  let checkedProducts = 0, readyProducts = 0;
  const push = (code, demand, fields = {}) => issues.push({ code, product: demand.title, ...fields });
  for (const demand of demands.values()) {
    const required = demand[channel];
    if (!required) continue;
    checkedProducts++;
    const data = demand.item?.data, physical = data ? quantity(data.qty) : null;
    if (physical === null) { push('unknown', demand); continue; }
    const allRequired = demand.FBA + demand.FBM;
    if (physical < required) { push('shortage', demand, { required, physical, missing: required - physical }); continue; }
    // Pending work already includes its own reservation: never subtract it twice.
    if (physical < allRequired) { push('shared', demand, { required: allRequired, physical }); continue; }
    const reservations = demand.item.members.map(row => quantity(row.reservedQty ?? row.pendingPickQty ?? row.reservationQty ?? 0));
    if (reservations.some(value => value === null || value < 0)) { push('reservation_unknown', demand); continue; }
    const reserved = reservations.reduce((sum, value) => sum + value, 0);
    // Legacy alias counters can be mirrored: flag reconciliation, not a proven
    // shortage, when counters alone exceed the actual open-order demand.
    if (reserved > physical && reserved > allRequired) { push('reservation_check', demand); continue; }
    const located = rackQuantity(data, physical);
    const cerea = Math.min(Math.max(0, physical - located),
      (Array.isArray(data.cereaAllocations) ? data.cereaAllocations : []).reduce((sum, row) => sum + Math.max(0, quantity(row.qty) || 0), 0));
    if (physical - cerea < required) { push('cerea', demand); continue; }
    if (channel === 'FBA' && located < required) { push('location', demand); continue; }
    readyProducts++;
  }
  const priority = { shortage: 0, shared: 1, unknown: 2, reservation_unknown: 2, reservation_check: 3, cerea: 4, location: 5 };
  issues.sort((a, b) => priority[a.code] - priority[b.code] || a.product.localeCompare(b.product, 'it'));
  return { state: 'checked', checkedAt, hasWork: relevant.products.length > 0,
    pendingOrders: relevant.orderCount, checkedProducts, readyProducts, issueCount: issues.length, issues: issues.slice(0, 3) };
}

async function readOperations(db, delivery, clock = Date.now) {
  if (delivery.kind === 'test' || !['FBA', 'FBM'].includes(delivery.channel)) return null;
  return db.runTransaction(async tx => {
    const flows = db.collection('amzInventory/concamarise/logs');
    const queries = [
      flows.where('status', 'in', ['RESERVED', 'PARTIAL_PICKED', 'PRENOTATO', 'IN_ATTESA_PICKING']),
      flows.where('reservation.active', '==', true),
      flows.where('picking.managedByPicking', '==', true).select('kind', 'status', 'voided', 'cancelled', 'canceled', 'picking.flowPicked', 'picking.status'),
      db.collection('shopifyFbmOrders').where('active', '==', true)
        .select('active', 'cancelled', 'canceled', 'cancelledAt', 'canceledAt', 'voided', 'fulfillmentStatus', 'fulfillment_status',
          'linesByLineId', 'orderDetails.lineItems', 'orderId', 'orderName', 'shopifyUpdatedAtClient', 'updatedAtClient', 'updatedAt'),
      db.collection('amzInventory/concamarise/items').select('sku','qty','title','name','asin','ASIN','amazonAsin','productAsin',
        'asinGroupKey','skuUnificationAsin','skuUnification','asinUnification','sharedStockSourceSku','authoritativeStockSku','stockOwnerSku',
        'sharedStockRevisionAtClient','stockUpdatedAtClient','canonicalSku','skuGroupCanonical','masterSku','parentSku','aliasOfSku',
        'reservedQty','pendingPickQty','reservationQty','rackAllocations','rackLocations','rackLocation','shelfLocation','storageSlot',
        'warehouseSlot','ubicazione','cereaAllocations').limit(2001),
    ];
    const snapshots = await Promise.all(queries.map(query => tx.get(query)));
    if (snapshots[4].size > 2000) return { state: 'unavailable', checkedAt: clock() };
    const fba = new Map();
    for (const snapshot of snapshots.slice(0, 2)) for (const doc of snapshot.docs) fba.set(doc.id, { id: doc.id, data: doc.data() });
    const legacy = snapshots[2].docs.filter(doc => {
      if (fba.has(doc.id)) return false;
      const d = doc.data(), status = String(d.status || d.picking?.status || '').toUpperCase();
      return String(d.kind || '').toLowerCase() === 'scarica' && !d.voided && !d.cancelled && !d.canceled &&
        d.picking?.flowPicked !== true && !['PICKED','COMPLETED','CANCELLED','CANCELED','VOIDED'].includes(status);
    });
    for (let i = 0; i < legacy.length; i += 100) {
      const docs = await tx.getAll(...legacy.slice(i, i + 100).map(doc => doc.ref));
      for (const doc of docs) if (doc.exists) fba.set(doc.id, { id: doc.id, data: doc.data() });
    }
    const details = c.pendingDetails([...fba.values()], snapshots[3].docs.map(doc => ({ id: doc.id, data: doc.data() })));
    return analyze(details, snapshots[4].docs.map(doc => ({ id: doc.id, data: doc.data() })), delivery.channel, clock());
  }, { readOnly: true });
}
module.exports = { readOperations, analyze, inventoryIndex, quantity, rackQuantity };
