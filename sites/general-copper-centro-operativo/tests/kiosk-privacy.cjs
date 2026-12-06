'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('../kiosk-metrics.js');
const now = new Date('2026-12-06T12:00:00Z');
const privateNames = ['CLIENTE_RISERVATO_ALFA', 'FORNITORE_RISERVATO_BETA'];
function doc(type, number, status = 'Confermato') {
  return { id: type + number, type, number, numbering: '/26', date: '2026-12-05', expected_date: '2026-12-04', customer_name: privateNames[type === 'E' || type === 'H' ? 1 : 0], status_label: status, warehouse: 'Magazzino centrale', rows: [{ code: 'CU01', description: 'Rame granulato', quantity: 12.5, unit: 'kg' }] };
}
function snapshot(documents) {
  return { documents, products: [], sources: [], rowCount: documents.length, source_modified_at: now.toISOString(), company: { name: 'GENERAL COPPER SRL', vat: '04558040236' }, acquisition: { scheduled: true }, coverage: { source: 'verified_danea_exports', ddt_period: { from: '2026-01-01', to: '2026-12-06' }, sales_period: { from: '2026-01-01', to: '2026-12-06' } } };
}
function assertPrivate(value) {
  const text = JSON.stringify(value);
  for (const name of privateNames) assert.equal(text.includes(name), false);
}
test('Ordini, DDT, arrivi e merce attesa espongono numeri senza nominativi', () => {
  const result = K.compute(snapshot(['C', 'D', 'E', 'H'].map((type, i) => doc(type, String(i + 100)))), now);
  assertPrivate(result);
  assert.equal(result.orders.open, 1);
  assert.equal(result.orders.late, 1);
  assert.equal(result.supply.open, 1);
  assert.equal(result.ddt.month, 1);
  assert.equal(result.ddt.unitsMonth[0].qty, 12.5);
  assert.equal(result.orders.lateList[0].number, '100/26');
  assert.equal(result.ddt.latest[0].number, '101/26');
  assert.equal(result.supply.list[0].number, '102/26');
  assert.equal(result.arrivals.latest[0].number, '103/26');
  assert.equal(result.products.sold[0].name, 'Rame granulato');
});
test('Gli avvisi di nuovi documenti non riportano clienti o fornitori', () => {
  const result = K.diff(snapshot([]), snapshot(['C', 'D', 'E', 'H'].map((type, i) => doc(type, String(i + 200)))));
  assert.equal(result.length, 4);
  assertPrivate(result);
  assert.deepEqual(result.map(e => e.doc.number), ['200/26', '201/26', '202/26', '203/26']);
});
test('Gli avvisi di cambio stato conservano numeri e stati senza nominativi', () => {
  const previous = snapshot([doc('C', '300'), doc('E', '301')]);
  const next = snapshot([doc('C', '300', 'Concluso'), doc('E', '301', 'Parz. concluso')]);
  const result = K.diff(previous, next);
  assert.equal(result.length, 2);
  assertPrivate(result);
  assert.deepEqual(result.map(e => e.to), ['Concluso', 'Parz. concluso']);
});
test('La proiezione del monitor non modifica la copia gestionale originale', () => {
  const source = snapshot([doc('C', '400'), doc('D', '401'), doc('E', '402')]);
  const before = JSON.stringify(source);
  K.compute(source, now);
  K.diff(snapshot([]), source);
  assert.equal(JSON.stringify(source), before);
  assert.equal(source.documents[0].customer_name, privateNames[0]);
});
test('Una copia assente o vecchia non diventa un conteggio di oggi pari a zero', () => {
  assert.equal(K.compute(null, now), null);
  const source = snapshot([doc('D', '500')]);
  source.source_modified_at = '2026-12-05T12:00:00Z';
  const result = K.compute(source, now);
  assert.equal(result.ddt.today, null);
  assert.equal(result.orders.newToday, null);
  assertPrivate(result);
});
test('Nominativi nei suffissi della numerazione non compaiono nel monitor o negli avvisi', () => {
  const source = snapshot([doc('C', '20260076'), doc('E', '208')]);
  source.documents[0].numbering = '/' + privateNames[0];
  source.documents[1].numbering = '/2026/' + privateNames[1];
  const result = K.compute(source, now);
  const updates = K.diff(snapshot([]), source);
  assertPrivate(result);
  assertPrivate(updates);
  assert.deepEqual(updates.map(e => e.doc.number), ['20260076', '208/2026']);
  assert.equal(source.documents[0].numbering, '/' + privateNames[0]);
});
