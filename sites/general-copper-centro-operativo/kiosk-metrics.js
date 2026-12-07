/* Monitor direzionale · calcoli di sola consultazione sulla copia validata.
   Nessun importo monetario. Un dato assente o fuori copertura resta null, mai zero.
   Nessun I/O, nessuna rete, nessuna scrittura. */
(function (root) {
  'use strict';
  const D = root.GCData || (typeof require === 'function' ? require('./data.js') : null);
  const OPEN = Object.freeze(['Confermato', 'Parz. concluso']);
  const UNDER = Object.freeze(['Sotto scorta minima', 'Da ordinare']);
  const OUT = 'Esaurito';
  const DAY = 864e5;
  const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
  const MONTHS_LONG = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];

  const t = key => Date.parse(key + 'T12:00:00Z');
  const addDays = (key, n) => new Date(t(key) + n * DAY).toISOString().slice(0, 10);
  const diffDays = (a, b) => Math.round((t(a) - t(b)) / DAY);
  const weekday = key => new Date(t(key)).getUTCDay();
  const weekStart = key => addDays(key, -((weekday(key) + 6) % 7));
  const monthKey = key => key.slice(0, 7);
  const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const num = v => (v == null || v === '' ? null : Number(v));
  const round3 = v => Math.round(v * 1000) / 1000;
  const name = v => (v && String(v).trim()) || 'Non indicato';
  const unitOf = u => String(u || '').trim().toLocaleLowerCase('it-IT');
  const documentTypes = new Set(['C', 'D', 'E', 'H']);
  const safeStatus = value => ['Da confermare', 'Confermato', 'Parz. concluso', 'Concluso', 'Annullato'].includes(value) ? value : 'Non indicato';
  const safeNumber = value => (String(value || '').match(/^\s*(\d+(?:[\/.\-]\d+)*)/) || [null, '—'])[1];
  const safeUnit = value => ({ kg: 'kg', g: 'g', gr: 'g', t: 't', ton: 't', l: 'l', lt: 'l', litri: 'l', ml: 'ml', pz: 'pz', pezzi: 'pz', nr: 'pz', n: 'pz', m: 'm', mt: 'm', mq: 'm²', m2: 'm²', mc: 'm³', m3: 'm³' })[unitOf(value)] || 'unità non indicata';

  function isoWeek(key) {
    const d = new Date(t(key));
    const day = (d.getUTCDay() + 6) % 7;
    d.setUTCDate(d.getUTCDate() - day + 3);
    const first = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
    return 1 + Math.round(((d - first) / DAY - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
  }

  function count(map, key, n = 1) { map.set(key, (map.get(key) || 0) + n); }
  function ranked(map, limit) {
    return [...map].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, 'it')).slice(0, limit);
  }

  /* Quantità per unità: mai sommare kg, litri e pezzi fra loro. */
  function addUnits(map, rows) {
    for (const r of rows) {
      const q = num(r.quantity);
      if (q === null || !Number.isFinite(q) || q === 0) continue;
      const u = unitOf(r.unit);
      const entry = map.get(u) || { unit: u, qty: 0, rows: 0 };
      entry.qty += q; entry.rows += 1; map.set(u, entry);
    }
  }
  function unitList(map) {
    return [...map.values()].map(e => ({ unit: e.unit, qty: round3(e.qty), rows: e.rows }))
      .sort((a, b) => (a.unit === '') - (b.unit === '') || b.rows - a.rows || a.unit.localeCompare(b.unit, 'it'));
  }

  function docRow(d) {
    // Il monitor pubblico identifica i documenti solo per numero: nessun nominativo.
    const rawNumber = String(d.number || '') + (d.numbering || '');
    // Alcuni archivi usano il nominativo come suffisso della numerazione.
    // Il monitor conserva soltanto il riferimento numerico iniziale.
    const units = new Map(); addUnits(units, d.rows || []);
    return { id: d.id, type: d.type, number: safeNumber(rawNumber), date: d.date, expected: d.expected_date, status: safeStatus(d.status_label), rows: (d.rows || []).length,
      quantities: unitList(units).map(x => ({ qty: x.qty, unit: safeUnit(x.unit) })) };
  }

  function compute(snapshot, now = new Date()) {
    if (!snapshot || !Array.isArray(snapshot.documents)) return null;
    const today = D.dateKey(now);
    const extended = snapshot.coverage && snapshot.coverage.source === 'verified_danea_exports';
    const copyAt = snapshot.source_modified_at || null;
    const copyDay = copyAt ? D.dateKey(new Date(copyAt)) : null;
    const through = copyDay && copyDay < today ? copyDay : today; // ultimo giorno coperto dalla copia
    const todayCovered = !!copyDay && copyDay >= today;
    const ageMin = copyAt ? Math.max(0, (now.getTime() - Date.parse(copyAt)) / 60000) : null;

    const docs = snapshot.documents;
    const byType = { C: [], D: [], E: [], H: [] };
    for (const d of docs) if (byType[d.type]) byType[d.type].push(d);

    /* ---------- Copertura DDT ---------- */
    let ddtFrom = null, ddtTo = null;
    if (extended && snapshot.coverage.ddt_period) { ddtFrom = snapshot.coverage.ddt_period.from; ddtTo = snapshot.coverage.ddt_period.to; }
    else if (byType.D.length) { ddtFrom = byType.D.reduce((m, d) => (d.date < m ? d.date : m), byType.D[0].date); ddtTo = through; }
    const ddtEnd = ddtTo && ddtTo < through ? ddtTo : through;
    const ddtCovered = day => !!ddtFrom && day >= ddtFrom && day <= ddtEnd && (day < today || todayCovered);
    const rangeCovered = (from, to) => !!ddtFrom && from >= ddtFrom && to <= ddtEnd && (to < today || todayCovered);

    const ddtDay = new Map();
    for (const d of byType.D) count(ddtDay, d.date);
    const ddtCount = (from, to) => { let n = 0; for (const d of byType.D) if (d.date >= from && d.date <= to) n++; return n; };
    const ddtIn = (from, to) => (rangeCovered(from, to) ? ddtCount(from, to) : null);
    /* Periodo "da inizio a oggi": conteggiato fino all'ultima copia, se l'inizio è coperto. */
    const ddtSince = from => (ddtFrom && from >= ddtFrom && from <= ddtEnd ? ddtCount(from, ddtEnd) : null);

    const y = +today.slice(0, 4), m = +today.slice(5, 7), dom = +today.slice(8, 10);
    const mStart = today.slice(0, 8) + '01';
    const pm = m === 1 ? 12 : m - 1, py = m === 1 ? y - 1 : y;
    const pmStart = py + '-' + String(pm).padStart(2, '0') + '-01';
    const pmSame = py + '-' + String(pm).padStart(2, '0') + '-' + String(Math.min(dom, daysInMonth(py, pm))).padStart(2, '0');
    const yStart = y + '-01-01';
    const wStart = weekStart(today);
    const yesterday = addDays(today, -1);

    const days30 = [];
    for (let i = 29; i >= 0; i--) {
      const day = addDays(today, -i);
      days30.push({ day, value: ddtCovered(day) ? (ddtDay.get(day) || 0) : null, weekend: [0, 6].includes(weekday(day)), today: day === today });
    }
    const months = [];
    for (let i = 1; i <= m; i++) {
      const s = y + '-' + String(i).padStart(2, '0') + '-01';
      const e = i === m ? today : y + '-' + String(i).padStart(2, '0') + '-' + String(daysInMonth(y, i)).padStart(2, '0');
      const end = e > ddtEnd ? ddtEnd : e;
      const known = !!ddtFrom && end >= s && s >= ddtFrom;
      months.push({ key: s.slice(0, 7), label: MONTHS[i - 1], value: known ? ddtCount(s, end) : null, current: i === m });
    }

    const ddtMonthDocs = byType.D.filter(d => d.date >= mStart && d.date <= today);
    const wh = new Map(), uMonth = new Map(), uToday = new Map(), u7 = new Map();
    const d7 = addDays(today, -6);
    let rowsToday = 0, rowsMonth = 0;
    for (const d of ddtMonthDocs) { count(wh, name(d.warehouse)); addUnits(uMonth, d.rows); rowsMonth += d.rows.length; }
    for (const d of byType.D) {
      if (d.date === today) { addUnits(uToday, d.rows); rowsToday += d.rows.length; }
      if (d.date >= d7 && d.date <= today) addUnits(u7, d.rows);
    }
    const monthOk = !!ddtFrom && mStart >= ddtFrom && mStart <= ddtEnd;

    /* Serie giornaliera per unità (ultimi 14 giorni), sempre separata per unità. */
    const unitDays = new Map(), unitRows = new Map();
    const d14 = addDays(today, -13);
    for (const d of byType.D) {
      if (d.date < d14 || d.date > today) continue;
      for (const r of d.rows) {
        const q = num(r.quantity); if (q === null || !Number.isFinite(q) || q === 0) continue;
        const u = unitOf(r.unit); if (!u) continue;
        if (!unitDays.has(u)) unitDays.set(u, new Map());
        count(unitDays.get(u), d.date, q); count(unitRows, u);
      }
    }
    function unitSeries() {
      return ranked(unitRows, 3).map(({ label: u }) => {
        const days = [];
        for (let i = 13; i >= 0; i--) {
          const day = addDays(today, -i);
          days.push({ day, value: ddtCovered(day) ? round3(unitDays.get(u).get(day) || 0) : null, today: day === today, weekend: [0, 6].includes(weekday(day)) });
        }
        return { unit: u, days };
      });
    }

    const ddt = {
      available: !!ddtFrom,
      coverage: ddtFrom ? { from: ddtFrom, to: ddtEnd } : null,
      today: ddtIn(today, today), yesterday: ddtIn(yesterday, yesterday),
      week: ddtSince(wStart), month: ddtSince(mStart),
      monthPrev: ddtFrom && pmStart >= ddtFrom && pmSame <= ddtEnd ? ddtCount(pmStart, pmSame) : null,
      monthPrevLabel: MONTHS_LONG[pm - 1], monthLabel: MONTHS_LONG[m - 1], year: y,
      ytd: ddtFrom ? ddtSince(ddtFrom > yStart ? ddtFrom : yStart) : null,
      ytdFrom: ddtFrom && ddtFrom > yStart ? ddtFrom : yStart,
      rowsToday: todayCovered && ddtFrom ? rowsToday : null,
      rowsMonth: monthOk ? rowsMonth : null,
      days30, months,
      warehouses: monthOk ? ranked(wh, 6) : [],
      unitsToday: todayCovered && ddtFrom ? unitList(uToday) : null,
      unitsWeek: ddtFrom && d7 >= ddtFrom ? unitList(u7) : null,
      unitsMonth: monthOk ? unitList(uMonth) : null,
      unitSeries: unitSeries(),
      latest: byType.D.slice(0, 12).map(docRow)
    };

    /* ---------- Ordini clienti ---------- */
    const C = byType.C;
    const statusC = new Map(); let unknownC = 0;
    for (const d of C) { if (d.status_label) count(statusC, d.status_label); else unknownC++; }
    const openC = C.filter(d => OPEN.includes(d.status_label));
    const late = openC.filter(d => d.expected_date && d.expected_date < today).sort((a, b) => a.expected_date.localeCompare(b.expected_date) || a.date.localeCompare(b.date));
    const due7End = addDays(today, 6);
    const dueToday = openC.filter(d => d.expected_date === today);
    const due7 = openC.filter(d => d.expected_date && d.expected_date >= today && d.expected_date <= due7End).sort((a, b) => a.expected_date.localeCompare(b.expected_date));
    const aging = [{ label: 'Fino a 7 giorni', min: 0, max: 7 }, { label: '8–30 giorni', min: 8, max: 30 }, { label: '31–90 giorni', min: 31, max: 90 }, { label: 'Oltre 90 giorni', min: 91, max: Infinity }]
      .map(b => ({ label: b.label, value: openC.filter(d => { const a = diffDays(today, d.date); return a >= b.min && a <= b.max; }).length }));
    const cDay = new Map(); for (const d of C) count(cDay, d.date);
    const ordersDays30 = [];
    for (let i = 29; i >= 0; i--) { const day = addDays(today, -i); ordersDays30.push({ day, value: day <= through && (day < today || todayCovered) ? (cDay.get(day) || 0) : null, weekend: [0, 6].includes(weekday(day)), today: day === today }); }
    const cCount = (from, to) => C.filter(d => d.date >= from && d.date <= to).length;
    const orders = {
      available: true,
      all: C.length, open: openC.length,
      confirmed: openC.filter(d => d.status_label === 'Confermato').length,
      partial: openC.filter(d => d.status_label === 'Parz. concluso').length,
      toConfirm: C.filter(d => d.status_label === 'Da confermare').length,
      late: late.length, dueToday: dueToday.length, due7: due7.length,
      noDate: openC.filter(d => !d.expected_date).length,
      newToday: todayCovered ? cCount(today, today) : null,
      newWeek: cCount(wStart, through),
      newMonth: cCount(mStart, through),
      newMonthPrev: cCount(pmStart, pmSame),
      aging, statuses: ranked(statusC, 8), unknownStatus: unknownC,
      lateList: late.slice(0, 10).map(d => Object.assign(docRow(d), { daysLate: diffDays(today, d.expected_date) })),
      dueList: due7.slice(0, 10).map(docRow),
      oldestOpen: openC.length ? openC.reduce((m2, d) => (d.date < m2.date ? d : m2)).date : null,
      days30: ordersDays30
    };

    /* ---------- Ordini fornitori (merce in arrivo) ---------- */
    const E = byType.E;
    const openE = E.filter(d => OPEN.includes(d.status_label));
    const lateE = openE.filter(d => d.expected_date && d.expected_date < today);
    const listE = openE.slice().sort((a, b) => (a.expected_date || '9999').localeCompare(b.expected_date || '9999') || b.date.localeCompare(a.date));
    const supply = {
      open: openE.length,
      partial: openE.filter(d => d.status_label === 'Parz. concluso').length,
      late: lateE.length,
      dueToday: openE.filter(d => d.expected_date === today).length,
      due7: openE.filter(d => d.expected_date && d.expected_date >= today && d.expected_date <= due7End).length,
      noDate: openE.filter(d => !d.expected_date).length,
      all: E.length,
      list: listE.slice(0, 10).map(d => Object.assign(docRow(d), { daysLate: d.expected_date && d.expected_date < today ? diffDays(today, d.expected_date) : 0 }))
    };

    /* ---------- Arrivi merce (carico): solo se presenti nella copia ---------- */
    const H = byType.H;
    let arrivals = { available: false };
    if (H.length) {
      const hFrom = H.reduce((mm, d) => (d.date < mm ? d.date : mm), H[0].date);
      const hDay = new Map(); for (const d of H) count(hDay, d.date);
      const uT = new Map(), uM = new Map(), u7h = new Map();
      for (const d of H) {
        if (d.date === today) addUnits(uT, d.rows);
        if (d.date >= mStart && d.date <= today) addUnits(uM, d.rows);
        if (d.date >= d7 && d.date <= today) addUnits(u7h, d.rows);
      }
      arrivals = {
        available: true, from: hFrom,
        today: todayCovered ? (hDay.get(today) || 0) : null,
        week: todayCovered ? H.filter(d => d.date >= wStart && d.date <= today).length : null,
        month: todayCovered ? H.filter(d => d.date >= mStart && d.date <= today).length : null,
        unitsToday: todayCovered ? unitList(uT) : null, unitsWeek: unitList(u7h), unitsMonth: todayCovered ? unitList(uM) : null,
        latest: H.slice(0, 8).map(docRow), byDay: hDay
      };
    }

    /* ---------- Flusso merce: 14 giorni effettivi + 14 previsti ---------- */
    const openCDay = new Map(), openEDay = new Map();
    for (const d of openC) if (d.expected_date && d.expected_date >= today) count(openCDay, d.expected_date);
    for (const d of openE) if (d.expected_date && d.expected_date >= today) count(openEDay, d.expected_date);
    const flowDays = [];
    for (let i = -13; i <= 14; i++) {
      const day = addDays(today, i);
      const past = i <= 0;
      flowDays.push({
        day, offset: i, today: i === 0, weekend: [0, 6].includes(weekday(day)),
        outActual: past ? (ddtCovered(day) ? (ddtDay.get(day) || 0) : null) : null,
        outPlanned: i >= 0 ? (openCDay.get(day) || 0) : null,
        inActual: past && arrivals.available ? (day < arrivals.from || (day === today && !todayCovered) ? null : (arrivals.byDay.get(day) || 0)) : null,
        inPlanned: i >= 0 ? (openEDay.get(day) || 0) : null
      });
    }
    const flow = { days: flowDays, overdueOut: late.length, overdueIn: lateE.length, inActualAvailable: arrivals.available };
    if (arrivals.byDay) delete arrivals.byDay;

    /* ---------- Magazzino ---------- */
    const products = snapshot.products || [];
    let stock = { available: false };
    if (extended && products.length) {
      const managed = products.filter(p => p.managed === true);
      const st = new Map(); for (const p of managed) count(st, p.stock_status || 'Non indicato');
      const critical = [];
      let uncovered = 0, uncoveredNet = 0, withStock = 0, incoming = 0, under = 0, out = 0, knownAvail = 0;
      for (const p of managed) {
        const s = p.stock, av = num(s.available), inc = num(s.incoming), com = num(s.committed), oh = num(s.on_hand), mn = num(s.minimum);
        if (av !== null) { knownAvail++; if (av > 0) withStock++; }
        if (inc !== null && inc > 0) incoming++;
        const isUnder = UNDER.includes(p.stock_status), isOut = p.stock_status === OUT;
        if (isUnder) under++;
        if (isOut) out++;
        let severity = null;
        if (av !== null && av < 0) { uncovered++; const net = av + (inc || 0); if (net < 0) uncoveredNet++; severity = net < 0 ? 0 : 1; }
        else if (isOut && com !== null && com > 0) severity = 2;
        else if (isOut) severity = 3;
        else if (isUnder) severity = 4;
        if (severity !== null) critical.push({ id: p.id, code: p.code, description: p.description || 'Articolo senza descrizione', unit: p.unit, onHand: oh, committed: com, available: av, incoming: inc, minimum: mn, status: p.stock_status || '', severity, gap: com && av !== null && av < 0 ? -av / com : 0 });
      }
      critical.sort((a, b) => a.severity - b.severity || b.gap - a.gap || a.description.localeCompare(b.description, 'it'));
      stock = {
        available: true, articles: products.length, managed: managed.length, unmanaged: products.filter(p => p.managed === false).length,
        withStock, knownAvail, under, out, uncovered, uncoveredNet, incoming,
        statuses: ranked(st, 8), critical: critical.slice(0, 12), criticalCount: critical.length,
        warehouses: snapshot.coverage.warehouse_count || null
      };
    }

    /* ---------- Integrità e continuità della copia ---------- */
    const sources = (snapshot.sources || []).map(s => ({ id: s.id, file: s.file, scope: s.scope, count: s.count, at: s.exported_at, sha: s.sha256 }));
    const security = {
      extended,
      company: snapshot.company ? { name: snapshot.company.name, vat: snapshot.company.vat } : null,
      sources, sourceCount: sources.length,
      copyAt, importedAt: snapshot.imported_at || null, ageMin,
      state: !copyAt ? 'unknown' : ageMin > 60 ? 'late' : 'ok',
      scheduled: !!(snapshot.acquisition && snapshot.acquisition.scheduled),
      docCount: docs.length, rowCount: snapshot.rowCount || 0,
      productCount: products.length,
      salesPeriod: extended && snapshot.coverage.sales_period ? snapshot.coverage.sales_period : null
    };

    /* ---------- Prodotti più venduti (DDT) e più acquistati (ordini fornitori) ----------
       Solo quantità, mai importi. Classifica per numero di documenti in cui compare il prodotto:
       non confronta kg con litri o pezzi. La quantità resta nell'unità del prodotto. */
    const names = new Map();
    for (const p of products) if (p.code) names.set(p.code.trim().toLocaleUpperCase('it-IT'), p.description);
    const P_DAYS = 90;
    const pFrom = addDays(today, -(P_DAYS - 1));
    function top(list, from) {
      const map = new Map();
      for (const d of list) {
        if (d.date < from || d.date > through) continue;
        const seen = new Set();
        for (const r of d.rows) {
          const q = num(r.quantity); if (q === null || !Number.isFinite(q) || q <= 0) continue;
          const code = String(r.code || '').trim();
          const key = code ? 'c:' + code.toLocaleUpperCase('it-IT') : 'd:' + String(r.description || '').trim().toLocaleLowerCase('it-IT');
          if (key === 'd:') continue;
          let e = map.get(key);
          if (!e) { e = { code, name: (code && names.get(code.toLocaleUpperCase('it-IT'))) || String(r.description || '').trim() || code, docs: 0, rows: 0, units: new Map() }; map.set(key, e); }
          if (!seen.has(key)) { e.docs++; seen.add(key); }
          e.rows++;
          const u = unitOf(r.unit); const ue = e.units.get(u) || { unit: u, qty: 0, rows: 0 }; ue.qty += q; ue.rows++; e.units.set(u, ue);
        }
      }
      return [...map.values()].sort((a, b) => b.docs - a.docs || b.rows - a.rows || a.name.localeCompare(b.name, 'it')).slice(0, 10).map(e => {
        const us = [...e.units.values()].sort((a, b) => b.rows - a.rows);
        return { code: e.code, name: e.name.replace(/\s+/g, ' '), docs: e.docs, rows: e.rows, unit: us[0].unit, qty: round3(us[0].qty), otherUnits: us.length - 1 };
      });
    }
    const soldFrom = ddtFrom ? (ddtFrom > pFrom ? ddtFrom : pFrom) : null;
    const topProducts = {
      days: P_DAYS,
      sold: soldFrom ? top(byType.D, soldFrom) : null, soldFrom,
      bought: top(E.filter(d => d.status_label !== 'Annullato'), pFrom), boughtFrom: pFrom,
      soldDocs: soldFrom ? byType.D.filter(d => d.date >= soldFrom && d.date <= through).length : null,
      boughtDocs: E.filter(d => d.status_label !== 'Annullato' && d.date >= pFrom && d.date <= through).length
    };

    /* Ultimi documenti operativi (per data documento; nessun orario inventato). */
    const recent = docs.filter(d => d.type === 'C' || d.type === 'D' || d.type === 'E' || d.type === 'H').slice(0, 10).map(docRow);

    return { today, through, week: isoWeek(today), copy: { at: copyAt, day: copyDay, ageMin, todayCovered, extended }, ddt, orders, supply, arrivals, flow, stock, security, products: topProducts, recent };
  }

  /* Confronto fra due copie: eventi reali rilevati al cambio di versione. */
  function diff(prev, next) {
    if (!prev || !next) return [];
    // An older copy is not a new business action. Expanding/narrowing export
    // coverage must not turn historical records into additions/deletions.
    if (prev.source_modified_at && next.source_modified_at && Date.parse(next.source_modified_at) < Date.parse(prev.source_modified_at)) return [];
    const covered = (snapshot, doc) => {
      if (snapshot.coverage?.source !== 'verified_danea_exports') return true;
      const period = snapshot.coverage[doc.type === 'D' ? 'ddt_period' : 'sales_period'];
      return !!period && doc.date >= period.from && doc.date <= period.to;
    };
    const before = new Map(prev.documents.map(d => [d.id, d])), afterIds = new Set(next.documents.map(d => d.id));
    const events = [], seen = new Set();
    // Reader IDs include date and warehouse. Only an unambiguous document
    // reference can connect a correction to its earlier version.
    const identity = d => JSON.stringify([d.type, d.number, d.numbering || '', String(d.date || '').slice(0, 4)]);
    const group = list => { const map = new Map(); for (const d of list) { const k = identity(d); map.set(k, [...(map.get(k) || []), d]); } return map; };
    const oldKeys = group(prev.documents), newKeys = group(next.documents);
    const changed = (a, b) => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
    for (const d of next.documents) {
      if (!documentTypes.has(d.type)) continue;
      const k = identity(d), candidates = oldKeys.get(k) || [];
      const old = before.get(d.id) || (candidates.length === 1 && newKeys.get(k)?.length === 1 ? candidates[0] : null);
      if (!old) {
        const afterPreviousCopy = prev.source_modified_at && d.date > D.dateKey(new Date(prev.source_modified_at));
        if ((covered(prev, d) || afterPreviousCopy) && covered(next, d)) events.push({ kind: 'new', type: d.type, doc: docRow(d) });
        continue;
      }
      seen.add(old.id);
      const fields = [];
      if (changed(old.status_label, d.status_label)) fields.push('stato');
      if (changed(old.expected_date, d.expected_date)) fields.push('consegna prevista');
      if (changed(old.date, d.date)) fields.push('data documento');
      if (changed(old.number, d.number) || changed(old.numbering, d.numbering)) fields.push('riferimento documento');
      if (changed(old.warehouse, d.warehouse)) fields.push('magazzino');
      if (changed((old.rows || []).map(r => [r.code, r.description, r.quantity, r.unit]), (d.rows || []).map(r => [r.code, r.description, r.quantity, r.unit]))) fields.push('righe e quantità');
      if (changed([old.customer_code, old.customer_name, old.comment, old.agent, old.payment_method], [d.customer_code, d.customer_name, d.comment, d.agent, d.payment_method])) fields.push('dettagli documento');
      if (fields.length) events.push({ kind: fields.length === 1 && fields[0] === 'stato' ? 'status' : 'updated', type: d.type, doc: docRow(d), fields, from: safeStatus(old.status_label), to: safeStatus(d.status_label) });
    }
    for (const d of prev.documents) if (documentTypes.has(d.type) && !seen.has(d.id) && !afterIds.has(d.id) && covered(next, d) && covered(prev, d)) events.push({ kind: 'removed', type: d.type, doc: docRow(d) });
    const oldP = new Map((prev.products || []).map(p => [p.id, p]));
    for (const p of next.products || []) {
      const o = oldP.get(p.id);
      if (o && p.managed && o.stock_status !== p.stock_status && (p.stock_status === OUT || UNDER.includes(p.stock_status))) events.push({ kind: 'stock', product: { status: p.stock_status } });
    }
    return events;
  }

  const api = Object.freeze({ compute, diff, safeNumber, safeUnit, safeStatus, OPEN, UNDER, addDays, diffDays, isoWeek, MONTHS, MONTHS_LONG });
  root.GCKiosk = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
