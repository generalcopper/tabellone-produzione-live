'use strict';
const { createHash } = require('node:crypto');
const os = require('node:os');
const { wasteTypes, wasteWords } = require('./waste-calendar.cjs');

const VERSION = '2026-12-03-liquid-product-notices';
const LOCAL_AI = 'http://127.0.0.1:11434/api/chat';
const LOCAL_HEALTH = 'http://127.0.0.1:11435/health';
const VARIANTS = 64;
const clean = value => typeof value === 'string' ? value.normalize('NFC').trim() : '';
const integer = value => {
  const n = Number(String(value).replace(/\./g, ''));
  return Number.isSafeInteger(n) && n > 0 && n <= 1000000 ? n : null;
};
function firstName(user = {}, directory = [], settings = {}) {
  const profiles = directory.map(row => row.data || {});
  const candidates = [user.displayName, ...profiles.flatMap(p => [p.firstName, p.nome, p.displayName, p.name]), settings.name];
  for (const candidate of candidates) {
    const name = clean(candidate);
    if (!name || /[@\d\r\n:<>/]/.test(name) || !/^[\p{L}\p{M} '’.-]+$/u.test(name)) continue;
    const first = name.split(/\s+/)[0];
    if (first.length >= 2 && first.length <= 32 && !/^(utente|dipendente|admin|amministratore|test|info)$/i.test(first)) {
      return first[0].toLocaleUpperCase('it-IT') + first.slice(1);
    }
  }
  return '';
}
function productionSummary(overview) {
  const match = /^Totale: \*(.+)\*$/.exec(overview);
  if (!match) return null;
  let productCount = null, undefinedQuantity = 0;
  const totals = [];
  for (const part of match[1].split(' · ')) {
    const products = /^(\d[\d.]*) prodott[oi]$/.exec(part);
    if (products) {
      if (productCount !== null) return null;
      productCount = integer(products[1]);
      if (!productCount) return null;
      continue;
    }
    if (/^\d[\d.]* ordin[ei]$/.test(part)) continue;
    const missing = /^(\d[\d.]*) quantità da definire$/.exec(part);
    if (missing) {
      if (undefinedQuantity || !integer(missing[1])) return null;
      undefinedQuantity = integer(missing[1]); continue;
    }
    const total = /^(\d+(?:\.\d{3})*(?:,\d{1,3})?) ([\p{L}][\p{L} ./%-]{0,29})$/u.exec(part);
    if (!total) return null;
    const qty = Number(total[1].replace(/\./g, '').replace(',', '.'));
    if (!Number.isFinite(qty) || qty < 0 || qty > Number.MAX_SAFE_INTEGER) return null;
    totals.push({ qty, unit: total[2] });
  }
  return productCount && (totals.length || undefinedQuantity) ? { productCount, totals, undefinedQuantity } : null;
}
function productionWords(summary) {
  if (!summary || !integer(summary.productCount)) return null;
  const n = integer(summary.productCount);
  const number = value => new Intl.NumberFormat('it-IT', { maximumFractionDigits: 3, useGrouping: true }).format(value);
  const amounts = new Map();
  for (const row of summary.totals || []) {
    if (!Number.isFinite(row.qty) || row.qty < 0) continue;
    // Linea liquidi: the owner confirmed that its legacy kg label represents
    // pieces in this production overview. This changes wording only, not data.
    const unit = row.unit === 'kg' ? 'pz' : String(row.unit || 'unità');
    amounts.set(unit, (amounts.get(unit) || 0) + row.qty);
  }
  const totals = [...amounts].map(([unit, qty]) => {
    const label = unit === 'pz' ? (qty === 1 ? 'pezzo' : 'pezzi') : unit === 'l' ? (qty === 1 ? 'litro' : 'litri') : unit;
    return number(qty) + ' ' + label;
  });
  const joined = totals.length > 1 ? totals.slice(0, -1).join(', ') + ' e ' + totals.at(-1) : totals[0];
  const missing = integer(summary.undefinedQuantity);
  return {
    one: n === 1, products: n === 1 ? 'un prodotto' : number(n) + ' prodotti',
    total: joined ? ', per un totale' + (missing ? ' già definito' : '') + ' di ' + joined : '',
    missing: missing ? (missing === 1 ? 'Una quantità è ancora da definire.' : 'Restano ' + number(missing) + ' quantità da definire.') : '',
  };
}
// The producer always includes the affected row, even when the queue is
// shortened. Read only its explicit marker; other rows are never new work.
function productionChange(lines, expectedKind) {
  const matches = lines.map(line => /^\d+\. \*([^*\r\n]+)\* — \*([^*\r\n]+)\* · \*(NUOVO|QUANTITÀ AGGIORNATA)\*$/.exec(line)).filter(Boolean);
  if (matches.length !== 1) return null;
  const [, title, amount, marker] = matches[0];
  const kind = marker === 'NUOVO' ? 'added' : 'quantity';
  if (expectedKind && expectedKind !== kind) return null;
  if (!title.trim() || title.length > 150 || /https?:\/\/|www\.|[\x00-\x1f<>]/i.test(title)) return null;
  const number = /^(\d+(?:\.\d{3})*(?:,\d{1,3})?)(?: ([\p{L}][\p{L} ./%-]{0,29}))?$/u.exec(amount);
  const qty = number ? Number(number[1].replace(/\./g, '').replace(',', '.')) : null;
  if (qty !== null && (!Number.isFinite(qty) || qty <= 0 || qty > Number.MAX_SAFE_INTEGER)) return null;
  return { kind, title: title.trim(), qty, unit: number?.[2] || '' };
}
function productionChangeWords(change) {
  if (!change || !['added', 'quantity'].includes(change.kind) || typeof change.title !== 'string' || !change.title.trim()) return null;
  const title = change.title.replace(/[\r\n<>*\x60•]/g, ' ').trim().slice(0, 150);
  let amount = 'quantità da definire';
  if (Number.isFinite(change.qty) && change.qty > 0) {
    const unit = String(change.unit || '').toLowerCase().replace(/\.$/, '');
    // Keep the owner's liquid-line kg-as-pieces convention for this row too.
    const pieces = /^(?:pz|pezzo|pezzi|pc|pcs|nr|n|numero|kg|kgs|kilo|chilogrammo|chilogrammi|kilogrammo|kilogrammi)$/.test(unit);
    const litres = /^(?:l|lt|litro|litri)$/.test(unit);
    const label = pieces ? (change.qty === 1 ? 'pezzo' : 'pezzi') :
      litres ? (change.qty === 1 ? 'litro' : 'litri') : unit;
    amount = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 3, useGrouping: true }).format(change.qty) + (label ? ' ' + label : '');
  }
  return { kind: change.kind, title, amount };
}
function noticeContext(delivery, account = {}, settings = {}) {
  if (delivery.kind === 'test') return null;
  const channel = ['FBM', 'FBA', 'WRITE', 'BRT', 'RIFIUTI'].includes(delivery.channel) ? delivery.channel : 'GENERAL';
  const lines = String(delivery.text || '').replace(/\r/g, '').split('\n');
  const headings = { FBM: '*Ordini FBM da preparare*', FBA: '*FBA da preparare*', WRITE: '*Linea liquidi · Da produrre*' };
  // Only the generated overview is authoritative: never count truncated list rows,
  // product quantities, shipment references or numbers embedded in product names.
  const overview = lines[0] === headings[channel] && /^Totale: \*/.test(lines[1] || '') ? lines[1] : '';
  const match = channel === 'FBM' ? overview.match(/^Totale: \*(\d[\d.]*) ordin[ei](?: ·|\*)/) : null;
  return { version: 1, channel, name: firstName(account.user, account.directory, settings),
    pendingOrders: match ? integer(match[1]) : null,
    ...(channel === 'BRT' ? { printedLabels: integer(delivery.printedLabels) } : {}),
    ...(channel === 'RIFIUTI' ? { wasteTypes: wasteTypes(delivery.wasteTypes) } : {}),
    ...(channel === 'WRITE' ? { production: productionSummary(overview),
      productionChange: overview ? productionChange(lines.slice(2), delivery.changeKind) : null } : {}) };
}
function selectIndex(seed, length) {
  return createHash('sha256').update(String(seed)).digest().readUInt32BE(0) % length;
}
function operationalNote(context) {
  const operations = context.operations;
  if (!operations) return '';
  if (operations.state !== 'checked') return 'Non riesco a verificare le scorte in questo momento: controlliamo le disponibilità prima di confermare le spedizioni.';
  const issues = Array.isArray(operations.issues) ? operations.issues : [];
  const target = context.channel === 'FBA' ? 'queste preparazioni Amazon FBA' : 'questi ordini FBM';
  const notes = issues.slice(0, 2).map(issue => {
    const product = String(issue.product || 'un prodotto').replace(/[\r\n<>*`•]/g, ' ').slice(0, 85);
    if (issue.code === 'shortage') return `Attenzione: le scorte di ${product} non bastano per completare ${target}.`;
    if (issue.code === 'shared') return `Attenzione: ${product} serve sia per FBA sia per FBM e la scorta non copre tutte le preparazioni.`;
    if (issue.code === 'reservation_check') return `Per ${product} risultano più pezzi impegnati di quelli a magazzino: verifichiamo le prenotazioni.`;
    if (issue.code === 'reservation_unknown') return `Per ${product} gli impegni di magazzino non sono chiari: verifichiamoli prima di confermare la disponibilità.`;
    if (issue.code === 'cerea') return `Per ${product} una parte della merce risulta a Cerea: verifichiamo il trasferimento per completare la preparazione.`;
    if (issue.code === 'location') return `Per ${product} la scorta c’è, ma non risulta tutta ubicata per il prelievo FBA: controlliamo dove si trova.`;
    return `Non ho una giacenza affidabile per ${product}: verifichiamola prima di confermare la disponibilità.`;
  });
  if (operations.issueCount > notes.length) notes.push('Ci sono anche altri prodotti da verificare prima di completare le spedizioni.');
  return notes.join(' ');
}
function messageParts(context, now = Date.now(), variant = 0) {
  const name = firstName({ displayName: context.name });
  const greeting = name ? `Ciao ${name},` : 'Ciao,';
  if (context.channel === 'RIFIUTI') {
    const waste = wasteWords(context.wasteTypes);
    if (!waste) return { text:'', facts:[] };
    const phrases = [
      `ricordati di mettere fuori ${waste} questa sera.`,
      `ti ricordo che stasera c’è da mettere fuori ${waste}.`,
      `un promemoria per oggi: questa sera metti fuori ${waste}.`,
      `per stasera, ricordati di portare fuori ${waste}.`,
      `oggi è il giorno di preparare ${waste} da mettere fuori stasera.`,
      `ti lascio un promemoria per stasera: ricordati di mettere fuori ${waste}.`,
      `questa sera c’è da portare fuori ${waste}, ricordati.`,
      `per la raccolta di domani, ricordati di mettere fuori ${waste} questa sera.`,
    ];
    const closing = ['Grazie!', 'Grazie mille!', 'Ti ringrazio!', 'Grazie e buona serata!',
      'Grazie, buon proseguimento!', 'Grazie per la mano!', 'Grazie, a dopo!', 'Buon proseguimento e grazie!'][Math.floor(variant / 8) % 8];
    const facts = [greeting, phrases[variant % 8]];
    return { text:[...facts,closing].join(' '), facts };
  }
  if (context.channel === 'BRT') {
    const labels = integer(context.printedLabels);
    if (!labels) throw Error('BRT_LABEL_COUNT_REQUIRED');
    const quantity = new Intl.NumberFormat('it-IT').format(labels) + (labels === 1 ? ' etichetta' : ' etichette');
    const phrases = [
      `ho appena stampato ${quantity} per BRT.`,
      `ti aggiorno: ho appena stampato ${quantity} per BRT.`,
      `stampa BRT completata: ${quantity}.`,
      `ho terminato la stampa di ${quantity} per BRT.`,
      `ti avviso che ho stampato ${quantity} per BRT.`,
      `appena stampate le etichette BRT: ${labels === 1 ? 'una in totale' : labels + ' in totale'}.`,
      `aggiornamento BRT: ho stampato ${quantity}.`,
      `ho completato la stampa BRT, in tutto ${quantity}.`,
      `per BRT ho appena finito di stampare ${quantity}.`,
      `ti confermo la stampa di ${quantity} per BRT.`,
      `la stampa di ${quantity} per BRT è terminata.`,
      `ho stampato le etichette BRT: ${labels === 1 ? 'una in totale' : labels + ' in totale'}.`,
      `ti aggiorno sulla stampa BRT: ${quantity}, stampa completata.`,
      `finita la stampa per BRT: ${quantity}.`,
      `stampa etichette BRT conclusa: ${quantity} in tutto.`,
      `le etichette per BRT sono stampate: ${labels === 1 ? 'una' : labels} in tutto.`,
    ];
    const facts = [greeting, phrases[variant % phrases.length]];
    return { text: facts.join(' '), facts };
  }
  const n = integer(context.pendingOrders);
  const count = n ? new Intl.NumberFormat('it-IT').format(n) : '';
  const production = productionWords(context.production);
  const changed = context.channel === 'WRITE' ? productionChangeWords(context.productionChange) : null;
  if (changed) {
    const { title, amount } = changed;
    const introductions = changed.kind === 'added' ? [
      'appena aggiunto alla linea liquidi automatica: ' + title + ', ' + amount + '.',
      'c’è una nuova aggiunta sulla linea liquidi automatica: ' + title + ', ' + amount + '.',
      'è entrato in coda sulla linea liquidi automatica ' + title + ': ' + amount + '.',
      'ti aggiorno sulla linea liquidi automatica: appena aggiunto ' + title + ', ' + amount + '.',
      'in coda sulla linea liquidi automatica trovi ora anche ' + title + ': ' + amount + '.',
      'nuovo prodotto da produrre sulla linea liquidi automatica: ' + title + ', ' + amount + '.',
      'aggiunto alla coda della linea liquidi automatica ' + title + ': ' + amount + '.',
      'sulla linea liquidi automatica è appena entrato in coda ' + title + ': ' + amount + '.',
    ] : [
      'quantità aggiornata sulla linea liquidi automatica per ' + title + ': ora ' + amount + '.',
      'ti aggiorno sulla linea liquidi automatica: per ' + title + ' la quantità è ora ' + amount + '.',
      'per ' + title + ', sulla linea liquidi automatica, la quantità da produrre è stata aggiornata a ' + amount + '.',
      'c’è un aggiornamento sulla linea liquidi automatica: ' + title + ', ora ' + amount + ' da produrre.',
      'aggiornata la quantità di ' + title + ' sulla linea liquidi automatica: ora ' + amount + '.',
      'sulla linea liquidi automatica è cambiata la quantità di ' + title + ': ora ' + amount + '.',
      'per ' + title + ' è stata aggiornata la coda della linea liquidi automatica: ora ' + amount + '.',
      'aggiornamento quantità sulla linea liquidi automatica: ' + title + ', ora ' + amount + '.',
    ];
    const totals = production ? [
      'In tutto ci sono ' + production.products + ' da produrre' + production.total + '.',
      'Il riepilogo della linea è di ' + production.products + production.total + '.',
      'La coda ora comprende ' + production.products + production.total + '.',
      'Complessivamente restano ' + production.products + ' da produrre' + production.total + '.',
    ] : ['Il totale della linea non è verificato.'];
    const facts = [greeting, introductions[variant % 8], totals[Math.floor(variant / 8) % totals.length],
      ...(production?.missing ? [production.missing] : [])];
    return { text: [...facts, ...(Math.floor(variant / 32) % 2 ? ['Buon lavoro!'] : [])].join(' '), facts };
  }
  const work = {
    FBM: n === 1 ? [
      'c’è un ordine FBM in sospeso da preparare.', 'abbiamo ancora un ordine FBM da preparare.',
      'ti aggiorno: resta un ordine FBM da preparare.', 'c’è un ordine FBM in attesa di preparazione.',
    ] : n ? [
      `ci sono ${count} ordini FBM in sospeso da preparare.`, `abbiamo ${count} ordini FBM che aspettano di essere preparati.`,
      `ti aggiorno: ci sono ${count} ordini FBM da preparare.`, `restano ${count} ordini FBM in attesa di preparazione.`,
    ] : [
      'ci sono ordini FBM in sospeso da preparare.', 'abbiamo ordini FBM in attesa di preparazione.',
      'ti aggiorno sugli ordini FBM: c’è lavoro da preparare.', 'ci sono ordini FBM che aspettano di essere preparati.',
    ],
    FBA: [
      'ci sono spedizioni Amazon FBA da preparare.', 'abbiamo delle spedizioni Amazon FBA da preparare.',
      'ti aggiorno: c’è lavoro da preparare per le spedizioni Amazon FBA.', 'ci aspettano delle spedizioni Amazon FBA da preparare.',
    ],
    WRITE: production ? [
      (production.one ? 'c’è ' : 'ci sono ') + production.products + ' da produrre sulla linea liquidi automatica' + production.total + '.',
      'ti aggiorno sulla linea liquidi automatica: ' + (production.one ? 'c’è ' : 'ci sono ') + production.products + ' da produrre' + production.total + '.',
      'abbiamo ' + production.products + ' da produrre sulla linea liquidi automatica' + production.total + '.',
      'sulla linea liquidi automatica ' + (production.one ? 'ci aspetta ' : 'ci aspettano ') + production.products + ' da produrre' + production.total + '.',
    ] : [
      'ci sono prodotti da produrre sulla linea liquidi automatica.',
      'ti aggiorno sulla linea liquidi automatica: ci sono prodotti da produrre.',
      'abbiamo prodotti da produrre sulla linea liquidi automatica.',
      'sulla linea liquidi automatica ci aspettano prodotti da produrre.',
    ],
    GENERAL: [
      'ti aggiorno: c’è lavoro in sospeso da preparare.', 'abbiamo del lavoro in sospeso da preparare.',
      'ci sono preparazioni in sospeso.', 'c’è del lavoro in attesa di preparazione.',
    ],
  };
  const channel = Object.hasOwn(work, context.channel) ? context.channel : 'GENERAL';
  const values = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome',
    weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', month: '2-digit', day: '2-digit' })
    .formatToParts(now).map(part => [part.type, part.value]));
  const minutes = Number(values.hour) * 60 + Number(values.minute);
  const holiday = ['01-01','01-06','04-25','05-01','06-02','08-15','11-01','12-08','12-25','12-26'].includes(`${values.month}-${values.day}`);
  const workingDay = !['Sat', 'Sun'].includes(values.weekday) && !holiday;
  let pickup = '';
  if (workingDay && channel === 'FBM' && minutes < 14 * 60) pickup = Math.floor(variant / 4) % 2
    ? 'BRT passa di solito verso le 14, organizziamoci per quell’ora.'
    : 'Ti ricordo che BRT passa di solito verso le 14.';
  if (workingDay && channel === 'FBA' && minutes < 15 * 60) pickup = Math.floor(variant / 4) % 2
    ? 'Per il ritiro Amazon teniamo come riferimento le 15.'
    : 'Ti ricordo l’orario abituale del ritiro Amazon, verso le 15.';
  let closing = ['Procediamo con il lavoro, grazie!', 'Buon lavoro!', 'Portiamoci avanti con le preparazioni, grazie.', 'Grazie, procediamo con le preparazioni.', 'Bene, mettiamoci al lavoro.', 'Procediamo con le preparazioni. Buon lavoro!', 'Possiamo portare avanti il lavoro, grazie.', 'Proseguiamo con il lavoro. Grazie!'][Math.floor(variant / 8) % 8];
  if (channel === 'WRITE') closing = ['Procediamo con la produzione, grazie!', 'Buon lavoro!', 'Portiamoci avanti con la produzione, grazie.', 'Grazie, procediamo con la produzione.', 'Bene, mettiamoci al lavoro.', 'Procediamo con la produzione. Buon lavoro!', 'Possiamo portare avanti la produzione, grazie.', 'Proseguiamo con la produzione. Grazie!'][Math.floor(variant / 8) % 8];
  const operational = operationalNote(context);
  if (operational) closing = ['Teniamone conto prima di confermare le spedizioni.', 'Verifichiamo questi punti prima di completare le preparazioni.', 'Facciamo queste verifiche prima di confermare la spedizione.', 'Controlliamo questi punti e organizziamo il lavoro di conseguenza.'][Math.floor(variant / 8) % 4];
  const productionNote = channel === 'WRITE' ? (production ? production.missing : 'Non ho un totale verificato di prodotti e quantità.') : '';
  const facts = [greeting, work[channel][variant % 4], ...(productionNote ? [productionNote] : []), ...(operational ? [operational] : []), ...(pickup ? [pickup] : [])];
  return { text: [...facts, closing].join(' '), facts };
}
function fallbackText(context, now = Date.now(), seed = '') {
  return messageParts(context, now, selectIndex(seed, VARIANTS)).text;
}
function createComposer({ fetchImpl = fetch, clock = Date.now, freeMemory = os.freemem, timeoutMs = 14000, onResult = () => {} } = {}) {
  const recent = new Map();
  return async function compose(payload, job = {}) {
    if (!payload.conversation || payload.conversation.version !== 1) return payload.text;
    const context = payload.conversation;
    const key = createHash('sha256').update(String(job.phone || '') + ':' + context.channel).digest('hex');
    const history = recent.get(key) || [];
    let variant = selectIndex(job.id || String(clock()), VARIANTS);
    const recentTexts = new Set(history.map(v => messageParts(context, clock(), v).text));
    for (let attempts = 0; attempts < VARIANTS && recentTexts.has(messageParts(context, clock(), variant).text); attempts++) variant = (variant + 1) % VARIANTS;
    const choices = [], choiceTexts = new Set();
    for (let step = 0; choices.length < 6 && step < VARIANTS; step++) {
      const choice = (variant + step * 17) % VARIANTS;
      const text = messageParts(context, clock(), choice).text;
      if (!recentTexts.has(text) && !choiceTexts.has(text)) { choices.push(choice); choiceTexts.add(text); }
    }
    let mode = 'fallback';
    try {
      if (freeMemory() >= 3 * 1024 ** 3) {
        const health = await fetchImpl(LOCAL_HEALTH, { signal: AbortSignal.timeout(1500) });
        const state = health.ok ? await health.json() : null;
        if (state?.ready === true && state.busy === false && state.model === 'qwen3:4b') {
          // Use the installed model with its existing CPU/thread limits. A tiny
          // constrained choice prevents this small model from inventing any fact.
          // No employee name, telephone, product, order number or quantity is sent.
          const styles = choices.map((choice, id) => ({ id, testo: messageParts({ ...context, name: 'Nome', pendingOrders: null, printedLabels: context.channel === 'BRT' ? 2 : undefined, production: context.productionChange ? { productCount: 2, totals: [{ qty: 100, unit: 'pz' }], undefinedQuantity: 0 } : undefined, productionChange: context.productionChange ? { kind: context.productionChange.kind, title: 'Nome prodotto', qty: 10, unit: 'pz' } : undefined, operations: context.operations ? { ...context.operations, issues: (context.operations.issues || []).map(issue => ({ code: issue.code, product: 'un prodotto' })) } : undefined }, clock(), choice).text.replace(/\d+/g, 'ORARIO') }));
          const response = await fetchImpl(LOCAL_AI, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(timeoutMs), body: JSON.stringify({
              model: 'qwen3:4b', stream: false, think: false, keep_alive: -1,
              format: { type: 'object', properties: { choice: { type: 'integer', enum: styles.map(s => s.id) } }, required: ['choice'], additionalProperties: false },
              options: { temperature: .8, top_p: .9, num_ctx: 2048, num_predict: 20, num_thread: 3, num_gpu: 0 },
              messages: [
                { role: 'system', content: 'Scegli una formulazione per un breve WhatsApp di un assistente di magazzino: colloquiale, cordiale, concreto, come un collega al servizio del dipendente. Varia il ritmo. Le proposte sono gia verificate. Restituisci soltanto JSON con choice, l’id della frase scelta.' },
                { role: 'user', content: JSON.stringify({ proposte: styles }) },
              ],
            }) });
          const result = response.ok ? await response.json() : null;
          const selected = JSON.parse(result?.message?.content || '{}').choice;
          if (Number.isInteger(selected) && selected >= 0 && selected < choices.length) {
            variant = choices[selected]; mode = 'local';
          }
        }
      }
    } catch (_) { /* Local model unavailable: keep the concise verified message. */ }
    // Recalculate against current Rome time, including after a slow model call.
    const current = messageParts(context, clock(), variant);
    recent.set(key, [...history, variant].slice(-8));
    if (recent.size > 150) recent.delete(recent.keys().next().value);
    onResult(mode);
    return current.text;
  };
}
module.exports = { VERSION, firstName, noticeContext, messageParts, fallbackText, operationalNote, createComposer };