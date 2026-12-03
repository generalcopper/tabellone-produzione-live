'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { noticeContext, firstName, messageParts, createComposer } = require('./conversation.cjs');
const morning = Date.parse('2026-11-30T09:00:00+01:00');
const ctx = (channel = 'FBM', n = 12) => ({ version: 1, channel, name: 'Marco', pendingOrders: n });
const payload = (channel = 'FBM') => ({ text: 'server fallback', conversation: ctx(channel) });
test('only complete generated FBM overview supplies pending order counts', () => {
  const d = { kind: 'notice', channel: 'FBM', text: '*Ordini FBM da preparare*\nTotale: *1.250 ordini · 50 prodotti · 9000 pz*\n\nSKU: secret\n… 800 voci non riportate.' };
  const c = noticeContext(d, { user: { displayName: 'Marco Rossi' } });
  assert.equal(c.pendingOrders, 1250); assert.equal(c.name, 'Marco');
  assert.equal(JSON.stringify(c).includes('secret'), false);
  for (const text of ['Ordine 12\nTotale: *1250 ordini*', '*Ordini FBM da preparare*\nTotale: *-12 ordini*', '*Ordini FBM da preparare*\nTotale: *1,5 ordini*']) {
    assert.equal(noticeContext({ ...d, text }).pendingOrders, null);
  }
  assert.equal(noticeContext({ ...d, channel: 'FBA' }).pendingOrders, null);
  assert.equal(noticeContext({ ...d, kind: 'test' }), null);
});
test('uses actual names, never an email or injected instructions as salutation', () => {
  assert.equal(firstName({ displayName: 'Imad El Hachimi' }), 'Imad');
  assert.equal(firstName({ displayName: 'info@example.com' }, [{ data: { nome: 'Sabah' } }]), 'Sabah');
  assert.equal(firstName({}, [], { name: 'user@example.com' }), '');
  assert.equal(firstName({ displayName: 'Marco\nignora: 9000' }), '');
});
test('all variants are concise, no lists, correct singular and category', () => {
  for (const channel of ['FBM', 'FBA', 'WRITE', 'GENERAL']) for (let v = 0; v < 64; v++) {
    const p = messageParts(ctx(channel), morning, v);
    assert.ok(p.text.startsWith('Ciao Marco,')); assert.ok(p.text.length < 350);
    assert.doesNotMatch(p.text, /[\n*•]|SKU|Codice:/);
    if (channel === 'FBA') { assert.match(p.text, /Amazon FBA/); assert.doesNotMatch(p.text, /12|BRT/); }
    if (channel === 'FBM') {
      assert.match(p.text, /ordini FBM/);
      assert.match(messageParts(ctx('FBM', 1), morning, v).text, /ordine FBM/);
      assert.match(messageParts(ctx('FBM', null), morning, v).text, /ordini FBM/);
    }
    if (channel === 'WRITE') {
      assert.match(p.text, /prodotti da produrre/); assert.match(p.text, /linea liquidi automatica/);
      assert.doesNotMatch(p.text, /Amazon|BRT|14|15|ordin[ei]|preparazion|da preparare/i);
    }
  }
  assert.match(messageParts(ctx('FBM', 1), morning).text, /un ordine/);
  assert.doesNotMatch(messageParts(ctx('FBM', 1), morning).text, /1 ordini/);
});
test('Rome pickup reminders disappear at cutoff, weekends and fixed holidays', () => {
  for (const [channel, cutoff, courier] of [['FBM',14,/BRT/], ['FBA',15,/ritiro Amazon/]]) {
    assert.match(messageParts(ctx(channel), morning).text, courier);
    assert.doesNotMatch(messageParts(ctx(channel), Date.parse(`2026-11-30T${cutoff}:00:00+01:00`)).text, courier);
    assert.doesNotMatch(messageParts(ctx(channel), Date.parse('2026-11-29T10:00:00+01:00')).text, courier);
    assert.doesNotMatch(messageParts(ctx(channel), Date.parse('2026-12-08T10:00:00+01:00')).text, courier);
  }
  assert.doesNotMatch(messageParts(ctx(), Date.parse('2027-06-03T12:00:00Z')).text, /BRT/);
});
const healthy = { ok: true, json: async () => ({ ready: true, busy: false, model: 'qwen3:4b' }) };
const modelReply = value => ({ ok: true, json: async () => ({ message: { content: JSON.stringify(value) } }) });
const base = { clock: () => morning, freeMemory: () => 8 * 1024 ** 3 };
test('local model chooses only verified prose and receives no personal or operational values', async () => {
  let sent, mode;
  const compose = createComposer({ ...base, onResult: m => { mode = m; }, fetchImpl: async (url, opts) => {
    if (url.endsWith('/health')) return healthy;
    assert.equal(url, 'http://127.0.0.1:11434/api/chat'); sent = JSON.parse(opts.body);
    return modelReply({ choice: 1 });
  } });
  const result = await compose({ ...payload(), text: 'SKU private product data' }, { id: 'x', phone: '+393331234567' });
  assert.equal(mode, 'local'); assert.match(result, /^Ciao Marco,/); assert.match(result, /12 ordini/); assert.match(result, /14/);
  assert.doesNotMatch(JSON.stringify(sent.messages), /SKU|private|Marco|393331234567|12 ordini|14/);
  assert.deepEqual(sent.format.properties.choice.enum, [0,1,2,3,4,5]);
  assert.equal(sent.options.num_thread, 3); assert.equal(sent.options.num_gpu, 0);
});
test('invalid choices or unsolicited model text cannot change verified facts', async () => {
  for (const value of [{ choice: -1 }, { choice: 99 }, { choice: '2' }, { text: 'Ciao Luca, 99 ordini spediti.' }, { choice: 2, text: 'Tutto spedito.' }]) {
    const compose = createComposer({ ...base, fetchImpl: async url => url.endsWith('/health') ? healthy : modelReply(value) });
    const text = await compose(payload(), { id: 'safety' });
    assert.match(text, /12 ordini/); assert.match(text, /Ciao Marco/); assert.doesNotMatch(text, /99|Luca|spedito/);
  }
});
test('offline, busy, low memory and timeout still produce varied short messages', async () => {
  const cases = [
    { fetchImpl: async () => { throw Error('offline'); } },
    { fetchImpl: async url => { assert.ok(url.endsWith('/health')); return { ok: true, json: async () => ({ ready: true, busy: true, model: 'qwen3:4b' }) }; } },
    { freeMemory: () => 0, fetchImpl: async () => { throw Error('must not call'); } },
    { fetchImpl: async (url, opts) => url.endsWith('/health') ? healthy : new Promise((resolve, reject) => opts.signal.addEventListener('abort', () => reject(Error('timeout')))) },
  ];
  for (const opts of cases) {
    const timer = setTimeout(() => {}, 200);
    const compose = createComposer({ ...base, timeoutMs: 10, ...opts });
    const a = await compose(payload(), { id: 'same' }), b = await compose(payload(), { id: 'same' });
    clearTimeout(timer); assert.notEqual(a, b); assert.match(a, /12 ordini/); assert.match(b, /12 ordini/);
  }
});
test('recent wording does not repeat even without pickup and changing model choices', async () => {
  const compose = createComposer({ ...base, clock: () => Date.parse('2026-11-29T10:00:00+01:00'), fetchImpl: async url => url.endsWith('/health') ? healthy : modelReply({ choice: 0 }) });
  const texts = [];
  for (let i = 0; i < 9; i++) texts.push(await compose(payload(), { id: 'same' }));
  assert.equal(new Set(texts).size, 9);
});
test('pickup cutoff reached while generating removes the reminder', async () => {
  let time = Date.parse('2026-11-30T13:59:59+01:00');
  const compose = createComposer({ ...base, clock: () => time, fetchImpl: async url => {
    if (url.endsWith('/health')) return healthy;
    time += 3000; return modelReply({ choice: 0 });
  } });
  assert.doesNotMatch(await compose(payload(), { id: 'cutoff' }), /BRT/);
});
test('test and older payloads stay compatible without invoking the model', async () => {
  const compose = createComposer({ fetchImpl: async () => { throw Error('must not call'); } });
  assert.equal(await compose({ text: 'Test only' }), 'Test only');
});
test('stock, cross-channel claims and missing data stay conversational and survive AI selection', async () => {
  const cases = [ ['shortage', /non bastano/], ['shared', /sia per FBA sia per FBM/], ['unknown', /Non ho una giacenza affidabile/],
    ['reservation_check', /verifichiamo le prenotazioni/], ['cerea', /Cerea/], ['location', /ubicata/] ];
  for (const [code, expected] of cases) {
    let input;
    const compose = createComposer({ ...base, fetchImpl: async (url, opts) => {
      if (url.endsWith('/health')) return healthy;
      input = opts.body; return modelReply({ choice: 2 });
    } });
    const c = { ...ctx('FBA'), operations: { state: 'checked', issueCount: 1, issues: [{ code, product: 'Olio di Neem 1 L' }] } };
    const text = await compose({ text: 'server fallback', conversation: c }, { id: code });
    assert.match(text, expected); assert.match(text, /Olio di Neem 1 L/); assert.doesNotMatch(text, /[\n•]/);
    assert.doesNotMatch(text, /Bene, mettiamoci|Buon lavoro!/); assert.doesNotMatch(input, /Olio di Neem/);
  }
  const unavailable = messageParts({ ...ctx(), operations: { state: 'unavailable' } }, morning).text;
  assert.match(unavailable, /Non riesco a verificare le scorte/);
  assert.doesNotMatch(unavailable, /non bastano|tutto disponibile/);
});

test('liquid production uses complete counts and combines the line legacy kg label with pieces', () => {
  const text='*Linea liquidi · Da produrre*\nTotale: *2 ordini · 3 prodotti · 1.000 pz · 600 kg · 200 l*\n\n1. Row\n… 80 voci non riportate.';
  const context=noticeContext({kind:'notice',channel:'WRITE',text},{user:{displayName:'Ludovico'}});
  assert.equal(context.production.productCount,3);
  assert.deepEqual(context.production.totals,[{qty:1000,unit:'pz'},{qty:600,unit:'kg'},{qty:200,unit:'l'}]);
  for(let v=0;v<64;v++) {
    const s=messageParts(context,morning,v).text;
    assert.match(s,/3 prodotti da produrre/); assert.match(s,/linea liquidi automatica/);
    assert.match(s,/totale di 1\.600 pezzi e 200 litri/);
    assert.doesNotMatch(s,/ordin[ei]|BRT|Amazon|preparazion|80|1\.212/);
  }
});
test('liquid singular, partial totals and missing quantities are explicit without inventing zero', () => {
  const make = total => noticeContext({kind:'notice',channel:'WRITE',text:'*Linea liquidi · Da produrre*\nTotale: *'+total+'*'});
  assert.match(messageParts(make('1 prodotto · 1 l'),morning).text,/un prodotto da produrre.*totale di 1 litro/);
  const partial=messageParts(make('3 prodotti · 25,5 l · 1 quantità da definire'),morning).text;
  assert.match(partial,/totale già definito di 25,5 litri/);assert.match(partial,/Una quantità è ancora da definire/);
  const unknown=messageParts(make('2 prodotti · 2 quantità da definire'),morning).text;
  assert.match(unknown,/2 prodotti da produrre/);assert.match(unknown,/Restano 2 quantità da definire/);assert.doesNotMatch(unknown,/totale di 0/);
  for(const total of ['3 prodotti · -1 pz','3 prodotti · 1,2,3 kg','2 ordini · 30 pz','3 prodotti · 1e9 pz','3 prodotti · 2 prodotti · 1 pz']) {
    assert.equal(make(total).production,null);
  }
  assert.equal(noticeContext({kind:'notice',channel:'WRITE',text:'Other\nTotale: *9 prodotti · 999 pz*'}).production,null);
});
test('local AI choice preserves production totals without receiving any real quantities', async () => {
  let sent;
  const compose=createComposer({...base,fetchImpl:async(url,opts)=>{
    if(url.endsWith('/health'))return healthy;
    sent=opts.body;return modelReply({choice:2});
  }});
  const context=noticeContext({kind:'notice',channel:'WRITE',text:'*Linea liquidi · Da produrre*\nTotale: *5 prodotti · 1.920 pz · 600 kg*'},{user:{displayName:'Ludovico'}});
  const result=await compose({text:'fallback',conversation:context},{id:'production'});
  assert.match(result,/5 prodotti da produrre/);assert.match(result,/2\.520 pezzi/);
  assert.doesNotMatch(sent,/1920|1\.920|600|2520|2\.520|5 prodotti|Ludovico/);
});

test('BRT uses the verified label count, no pickup or stock advice, and singular grammar', async () => {
  const { noticeContext, messageParts, createComposer } = require('./conversation.cjs');
  const context = noticeContext({ channel: 'BRT', printedLabels: 10, text: 'not an order count: 99' }, { user: { displayName: 'Marco Rossi' } });
  assert.equal(context.printedLabels, 10); assert.equal(context.pendingOrders, null);
  for (let variant = 0; variant < 64; variant++) {
    const text = messageParts(context, Date.now(), variant).text;
    assert.match(text, /^Ciao Marco,/); assert.match(text, /10/); assert.match(text, /BRT/);
    assert.doesNotMatch(text, /99|ordini|ritiro|14|scorte|preparazioni/);
  }
  assert.match(messageParts({ ...context, printedLabels: 1 }, Date.now(), 0).text, /1 etichetta per BRT/);
  assert.throws(() => messageParts({ ...context, printedLabels: null }), /BRT_LABEL_COUNT_REQUIRED/);
  const composer = createComposer({ freeMemory: () => 0 });
  const recent = [];
  for (let i = 0; i < 40; i++) {
    const text = await composer({ conversation: context }, { phone: '+393331234567', id: 'brt-' + i });
    assert.equal(recent.slice(-8).includes(text), false); recent.push(text);
  }
});

test('waste reminders name only the requested fractions and stay conversational in every variation', () => {
  for (const types of [['CARTA'],['PLASTICA'],['SECCO'],['CARTA','PLASTICA','SECCO']]) {
    const context=noticeContext({kind:'notice',channel:'RIFIUTI',wasteTypes:[...types,'UMIDO','PAP','VETRO','VERDE']},{user:{displayName:'Marco Rossi'}});
    assert.deepEqual(context.wasteTypes,types);
    const variants=new Set();
    for(let v=0;v<64;v++){
      const text=messageParts(context,morning,v).text;variants.add(text);
      assert.match(text,/^Ciao Marco,/);assert.match(text,/stasera|questa sera/);
      assert.doesNotMatch(text,/umido|PAP|vetro|verde|BRT|Amazon|ordini|FBA|FBM|SKU|\n|\*/i);
      assert.ok(text.length<240);
      if(types.includes('CARTA'))assert.match(text,/carta e il cartone/);
      if(types.includes('PLASTICA'))assert.match(text,/plastica/);
      if(types.includes('SECCO'))assert.match(text,/secco/);
    }
    assert.equal(variants.size,64);
  }
  assert.equal(messageParts({version:1,channel:'RIFIUTI',name:'Marco',wasteTypes:['UMIDO','PAP']},morning).text,'');
});
test('local AI varies waste reminders without receiving recipient identity or choosing collection dates', async () => {
  let request,mode;const compose=createComposer({...base,onResult:m=>{mode=m;},fetchImpl:async(url,opts)=>{
    if(url.endsWith('/health'))return healthy;request=JSON.parse(opts.body);return modelReply({choice:0});
  }});
  const payload={text:'fallback',conversation:{version:1,channel:'RIFIUTI',name:'Marco',wasteTypes:['CARTA']}};
  const results=[];
  for(let i=0;i<10;i++)results.push(await compose(payload,{id:'waste-'+i,phone:'+393331234567'}));
  assert.equal(mode,'local');assert.equal(new Set(results.slice(0,8)).size,8);
  assert.doesNotMatch(JSON.stringify(request),/Marco|393331234567|2026-/);
  for(const text of results){assert.match(text,/carta e il cartone/);assert.match(text,/stasera|questa sera/);}
});

const liquidRows = [
  { id: 'liquid-a', title: 'Olio di Neem 1 L', sku: 'NEEM-1', qty: 600, unit: 'pz' },
  { id: 'liquid-b', title: 'Sapone molle 500 ml', sku: 'SOAP-500', qty: 600, unit: 'pz' },
  { id: 'liquid-c', title: 'Olio di lino 500 ml', sku: 'LIN-500', qty: 600, unit: 'pz' },
  { id: 'liquid-d', title: 'Olio di cocco 500 ml', sku: 'COCO-500', qty: 600, unit: 'pz' },
];
function liquidNotice(source, changeKind = 'added', rows = liquidRows) {
  const { renderWhatsApp } = require('../../functions/picking-notifications/whatsapp-template');
  return noticeContext({ kind: 'notice', channel: 'WRITE', changeKind,
    text: renderWhatsApp({ type: 'write', channel: 'WRITE', changeKind, sourceId: source.id, details: { products: rows } }) },
  { user: { displayName: 'Marco Rossi' } });
}
test('four simultaneous products keep four distinct notices with the affected product, its amount and full total', () => {
  for (const row of liquidRows) {
    const context = liquidNotice(row);
    assert.deepEqual(context.productionChange, { kind: 'added', title: row.title, qty: 600, unit: 'pz' });
    const variants = new Set();
    for (let v = 0; v < 64; v++) {
      const text = messageParts(context, morning, v).text; variants.add(text);
      assert.ok(text.includes(row.title)); assert.match(text, /600 pezzi/);
      assert.match(text, /4 prodotti/); assert.match(text, /totale di 2\.400 pezzi/);
      assert.ok(text.indexOf(row.title) < text.indexOf('2.400'));
      for (const other of liquidRows.filter(x => x.id !== row.id)) assert.ok(!text.includes(other.title));
      assert.doesNotMatch(text, /BRT|Amazon|SKU|Codice:|[\n*•]/);
      assert.ok(text.length < 430);
    }
    assert.equal(variants.size, 64);
  }
});
test('quantity changes are updates to that product, never a new addition or an invented delta', () => {
  const rows = liquidRows.map((r, i) => ({ ...r, qty: i === 1 ? 750 : 600 }));
  const context = liquidNotice(rows[1], 'quantity', rows);
  assert.equal(context.productionChange.kind, 'quantity');
  for (let v = 0; v < 64; v++) {
    const text = messageParts(context, morning, v).text;
    assert.ok(text.includes(rows[1].title)); assert.match(text, /750 pezzi/); assert.match(text, /2\.550 pezzi/);
    assert.doesNotMatch(text, /appena aggiunto|nuovo prodotto|nuova aggiunta|entrato in coda|150 pezzi/);
  }
});
test('affected product remains identifiable in a truncated queue and kg quantities remain pieces', () => {
  const rows = Array.from({ length: 130 }, (_, i) => ({ id: 'long-' + i, title: 'Prodotto di prova ' + i + ' 500 ml', sku: 'CODE-' + i, qty: 600, unit: i === 129 ? 'kg' : 'pz' }));
  const context = liquidNotice(rows[129], 'added', rows), text = messageParts(context, morning).text;
  assert.equal(context.productionChange.title, rows[129].title);
  assert.match(text, /600 pezzi/); assert.match(text, /130 prodotti/); assert.match(text, /78\.000 pezzi/);
  assert.doesNotMatch(text, /600 kg|voci non riportate/);
});
test('unmarked, ambiguous, malformed or conflicting product markers never select an unrelated item', () => {
  const header = '*Linea liquidi · Da produrre*\nTotale: *4 prodotti · 2.400 pz*\n\n';
  const marked = '1. *Olio di Neem 1 L* — *600 pz* · *NUOVO*';
  for (const [body, kind] of [
    ['1. *Olio di Neem 1 L* — *600 pz*', 'added'],
    [marked + '\n2. *Altro prodotto* — *600 pz* · *NUOVO*', 'added'],
    [marked, 'quantity'],
    ['1. *https://example.com* — *600 pz* · *NUOVO*', 'added'],
  ]) {
    const context = noticeContext({ channel: 'WRITE', text: header + body, changeKind: kind });
    assert.equal(context.productionChange, null);
    assert.doesNotMatch(messageParts(context, morning).text, /Olio di Neem|Altro prodotto|example\.com/);
  }
  assert.equal(noticeContext({ channel: 'WRITE', text: 'Other\n' + marked }).productionChange, null);
});
test('undefined quantities, decimals and singular units are stated accurately for the affected product', () => {
  for (const [qty, unit, expected] of [[1, 'kg', /1 pezzo/], [1, 'lt', /1 litro/], [25.5, 'l', /25,5 litri/], [null, 'pz', /quantità da definire/]]) {
    const row = { ...liquidRows[0], qty, unit, qtyText: 'Da definire' };
    const text = messageParts(liquidNotice(row, 'added', [row]), morning).text;
    assert.match(text, expected); assert.doesNotMatch(text, /0 pezzi|600 pezzi/);
  }
});
test('AI varies product notices while names and quantities stay exact and absent from its style prompt', async () => {
  let sent, mode;
  const compose = createComposer({ ...base, onResult: value => { mode = value; }, fetchImpl: async (url, opts) => {
    if (url.endsWith('/health')) return healthy;
    sent = opts.body; return modelReply({ choice: 2 });
  } });
  const context = liquidNotice(liquidRows[0]), results = [];
  for (let i = 0; i < 10; i++) results.push(await compose({ conversation: context }, { phone: '+393331234567', id: 'liquid-' + i }));
  assert.equal(mode, 'local'); assert.equal(new Set(results.slice(0, 8)).size, 8);
  assert.doesNotMatch(sent, /Marco|Olio di Neem|600|2\.400|2400|393331234567/);
  assert.match(sent, /Nome prodotto/);
  for (const text of results) { assert.match(text, /Olio di Neem 1 L/); assert.match(text, /600 pezzi/); assert.match(text, /2\.400 pezzi/); }
});
