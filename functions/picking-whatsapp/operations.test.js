'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { analyze, inventoryIndex } = require('./operations');
const details = (fba = [], fbm = []) => ({ fba: { products: fba, orderCount: fba.length ? 1 : 0 }, fbm: { products: fbm, orderCount: fbm.length ? 1 : 0 } });
const product = (sku, qty) => ({ sku, qty, title: 'Prodotto ' + sku });
const item = (sku, qty, extra = {}) => ({ id: sku, data: { sku, qty, rackLocation: 'A01-L1-P1', ...extra } });
test('physical shortage is verified against current unfinished channel work', () => {
  const result = analyze(details([product('A', 20)]), [item('A', 12)], 'FBA');
  assert.equal(result.issues[0].code, 'shortage'); assert.equal(result.issues[0].missing, 8);
  assert.equal(result.readyProducts, 0);
});
test('own reservation is not subtracted twice from the physical stock', () => {
  const result = analyze(details([], [product('A', 20)]), [item('A', 20, { reservedQty: 20 })], 'FBM');
  assert.equal(result.issueCount, 0); assert.equal(result.readyProducts, 1);
});
test('FBA and FBM sharing one physical owner compete without adding alias stock', () => {
  const inventory = [item('FBA', 10, { asin: 'B012345678', sharedStockSourceSku: 'FBA', sharedStockRevisionAtClient: 2 }),
    item('FBM', 500, { asin: 'B012345678', sharedStockSourceSku: 'FBA', sharedStockRevisionAtClient: 2 })];
  for (const channel of ['FBA', 'FBM']) {
    const r = analyze(details([product('FBA', 7)], [product('FBM', 6)]), inventory, channel);
    assert.equal(r.issues[0].code, 'shared'); assert.equal(r.issues[0].physical, 10);
  }
});
test('same-category aliases aggregate before checking available physical stock', () => {
  const inv = [item('A', 10, { asin: 'B012345678', sharedStockSourceSku: 'A' }), item('B', 99, { asin: 'B012345678', sharedStockSourceSku: 'A' })];
  const r = analyze(details([product('A', 6), product('B', 6)]), inv, 'FBA');
  assert.equal(r.issues[0].missing, 2); assert.equal(r.checkedProducts, 1);
});
test('different ASINs never merge through stale aliases or similar product titles', () => {
  const inv = [item('A', 1, { asin: 'B012345678', skuAliases: ['B'] }), item('B', 100, { asin: 'B087654321', skuAliases: ['A'] })];
  const r = analyze(details([], [product('A', 2)]), inv, 'FBM');
  assert.equal(r.issues[0].code, 'shortage'); assert.equal(r.issues[0].physical, 1);
});
test('conflicting owners or unknown quantities are unverified, never zero-stock claims', () => {
  const inv = [item('A', 1, { asin: 'B012345678', sharedStockSourceSku: 'A', sharedStockRevisionAtClient: 2 }),
    item('B', 100, { asin: 'B012345678', sharedStockSourceSku: 'B', sharedStockRevisionAtClient: 2 })];
  assert.equal(inventoryIndex(inv).owners.get('A'), null);
  for (const rows of [inv, [], [item('A', null)], [item('A', 'unknown')]]) {
    assert.equal(analyze(details([product('A', 2)]), rows, 'FBA').issues[0].code, 'unknown');
  }
});
test('latest cloud stock owner wins over a cyclic older alias', () => {
  const inv = [item('OWNER', 45, { asin: 'B0DJ68X3BG', canonicalSku: 'CHILD', sharedStockSourceSku: 'CHILD', sharedStockRevisionAtClient: 1 }),
    item('CHILD', 6, { asin: 'B0DJ68X3BG', canonicalSku: 'CHILD', sharedStockSourceSku: 'OWNER', sharedStockRevisionAtClient: 2 })];
  assert.equal(inventoryIndex(inv).owners.get('CHILD').owner, 'OWNER');
});
test('excess legacy reservation counters trigger verification rather than an invented shortage', () => {
  const r = analyze(details([], [product('A', 4)]), [item('A', 10, { reservedQty: 15 })], 'FBM');
  assert.equal(r.issues[0].code, 'reservation_check');
});
test('off-site stock and missing FBA rack locations are distinct from physical shortage', () => {
  const noRacks = { rackLocation: '', rackAllocations: [] };
  const cerea = analyze(details([product('A', 10)]), [item('A', 10, { ...noRacks, cereaAllocations: [{ qty: 10 }] })], 'FBA');
  assert.equal(cerea.issues[0].code, 'cerea');
  const location = analyze(details([product('A', 10)]), [item('A', 10, noRacks)], 'FBA');
  assert.equal(location.issues[0].code, 'location');
});
test('an empty current channel cancels outdated work even if the other channel is busy', () => {
  const r = analyze(details([], [product('A', 1)]), [item('A', 10)], 'FBA');
  assert.equal(r.hasWork, false); assert.equal(r.issueCount, 0);
});
