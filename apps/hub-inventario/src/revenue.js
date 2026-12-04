/* ===== revenue.js ===== */
/* Sezione: Fatturato
   - Mostra il fatturato per DDT COMPLETATI con movimenti creati
   - Dati letti da Firestore:
     • orgs/{ORG_ID}/daneaDdtCompleted
     • orgs/{ORG_ID}/daneaDdts (fallback/importi riga)
*/
(function(){
  "use strict";

  const S = {
    ready: false,
    hub: null,
    completed: [],
    completedMap: new Map(),
    cacheMap: new Map(),
    selectedKey: "",
    unsub: { done: null, cache: null }
  };

  function H(){ try{ return globalThis.__HUB || null; }catch(_){ return null; } }
  function $(id){ return document.getElementById(id); }

  function esc(s){
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  }
  function escAttr(s){ return esc(s).replace(/\n/g, " "); }
  function norm(s){ return String(s ?? "").trim().toLowerCase(); }

  function fmtDateIT(iso){
    try{
      const d = new Date(String(iso || ""));
      if (Number.isNaN(d.getTime())) return String(iso || "—");
      return d.toLocaleDateString("it-IT");
    }catch(_){ return String(iso || "—"); }
  }

  function toNum(v){
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function fmtMoney(v, cur){
    const n = toNum(v);
    if (n == null) return "—";
    const c = String(cur || "EUR").trim() || "EUR";
    try{ return n.toLocaleString("it-IT", { style: "currency", currency: c }); }catch(_){
      try{ return "€ " + n.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }catch(__){
        return String(n);
      }
    }
  }

  function fmtQty(q, raw){
    const n = toNum(q);
    if (n == null) return String(raw || "—");
    try{ return n.toLocaleString("it-IT", { maximumFractionDigits: 3 }); }catch(_){ return String(n); }
  }

  function isMovementsCreated(d){
    try{
      const ids = Array.isArray(d && d.movementIds) ? d.movementIds : [];
      const fpIds = Array.isArray(d && d.finishedMovementIds) ? d.finishedMovementIds : [];
      return ids.length > 0 || fpIds.length > 0;
    }catch(_){ return false; }
  }

  function rebuildCompletedMap(){
    const m = new Map();
    for (const c of (S.completed || [])){
      const k = String(c && (c.key || c._id) || "").trim();
      if (k) m.set(k, c);
    }
    S.completedMap = m;
  }

  function rebuildCacheMap(list){
    const m = new Map();
    for (const d of (list || [])){
      const k = String(d && d.key || "").trim();
      if (k) m.set(k, d);
    }
    S.cacheMap = m;
  }

  function setDetailOpen(open){
    const list = $("revListWrap");
    const det = $("revDetailWrap");
    if (list) list.style.display = open ? "none" : "";
    if (det) det.style.display = open ? "" : "none";
    try{ window.__syncDockedControlsVisibility && window.__syncDockedControlsVisibility(); }catch(_){ }
  }

  function computeTotalsFromRows(rows){
    const out = { net: 0, vat: 0, gross: 0 };
    const arr = Array.isArray(rows) ? rows : [];
    for (const r of arr){
      const net = toNum(r && r.net);
      const vat = toNum(r && r.vat);
      const gross = toNum(r && r.gross);
      const n = (net == null) ? 0 : net;
      const v = (vat == null) ? 0 : vat;
      const g = (gross == null) ? (n + v) : gross;
      out.net += n;
      out.vat += v;
      out.gross += g;
    }
    return out;
  }

  function getDdtModel(key){
    const k = String(key || "").trim();
    if (!k) return null;

    const done = S.completedMap.get(k) || null;
    const cached = S.cacheMap.get(k) || null;

    // Fonte principale: cache (daneaDdts) perché è l’ultimo parse dell’XML
    const base = cached || done;
    if (!base) return null;

    const currency = String((cached && cached.currency) || (done && done.currency) || "EUR");
    const rows = (cached && Array.isArray(cached.rows) && cached.rows.length)
      ? cached.rows
      : (done && Array.isArray(done.rows) ? done.rows : []);

    const tDone = {
      net: toNum(done && done.netTotal),
      vat: toNum(done && done.vatTotal),
      gross: toNum(done && done.grossTotal)
    };
    const tCache = {
      net: toNum(cached && cached.netTotal),
      vat: toNum(cached && cached.vatTotal),
      gross: toNum(cached && cached.grossTotal)
    };

    // Preferisci i totali della cache (aggiornabili anche per DDT già completati)
    let netTotal = (tCache.net != null) ? tCache.net : (tDone.net != null) ? tDone.net : null;
    let vatTotal = (tCache.vat != null) ? tCache.vat : (tDone.vat != null) ? tDone.vat : null;
    let grossTotal = (tCache.gross != null) ? tCache.gross : (tDone.gross != null) ? tDone.gross : null;

    if (netTotal == null || vatTotal == null || grossTotal == null){
      const tr = computeTotalsFromRows(rows);
      if (netTotal == null) netTotal = tr.net;
      if (vatTotal == null) vatTotal = tr.vat;
      if (grossTotal == null) grossTotal = tr.gross;
    }

    return {
      key: k,
      number: String(base.number || "").trim(),
      date: String(base.date || "").trim(),
      customer: String(base.customer || "").trim(),
      currency,
      rows,
      netTotal: netTotal || 0,
      vatTotal: vatTotal || 0,
      grossTotal: grossTotal || 0,
      __done: done
    };
  }

  function listDdts(){
    const list = (S.completed || []).filter(isMovementsCreated);
    // ordina: più recenti prima (data, numero)
    return list.slice().sort((a,b) => {
      const da = String(a?.date || "");
      const db = String(b?.date || "");
      const na = String(a?.number || "");
      const nb = String(b?.number || "");
      return db.localeCompare(da) || nb.localeCompare(na);
    });
  }

  

  /* =========================================================
     HOME — Cockpit fatturato (Dashboard)
     - usa i DDT completati con movimenti creati
     - KPI: Oggi / 7g / Mese / IVA mese
     ========================================================= */
  let __homeRevBound = false;
  let __homeRevLockedTileH = 0;
  // Dashboard cockpit: nessun toggle giorno/settimana/mese nel box.
  // Manteniamo la vista mensile (12 mesi). I dettagli si vedono nella sezione "Fatturato".
  let __homeRevPeriod = "month";

  function __pad2(n){ return String(n).padStart(2, "0"); }
  function __todayISO(){
    const d = new Date();
    return `${d.getFullYear()}-${__pad2(d.getMonth()+1)}-${__pad2(d.getDate())}`;
  }


  function __addDays(iso, delta){
    const d = new Date(String(iso||"") + "T00:00:00");
    if (Number.isNaN(d.getTime())) return "";
    d.setDate(d.getDate() + (Number(delta)||0));
    return `${d.getFullYear()}-${__pad2(d.getMonth()+1)}-${__pad2(d.getDate())}`;
  }
  
  function __isoFromDate(d){
    try{
      if (!d || Number.isNaN(d.getTime())) return "";
      return `${d.getFullYear()}-${__pad2(d.getMonth()+1)}-${__pad2(d.getDate())}`;
    }catch(_){ return ""; }
  }

  function __weekStartISO(iso){
    try{
      const d = new Date(String(iso||"") + "T00:00:00");
      if (Number.isNaN(d.getTime())) return "";
      const dow = d.getDay();
      const diff = (dow === 0 ? -6 : 1 - dow);
      d.setDate(d.getDate() + diff);
      return __isoFromDate(d);
    }catch(_){ return ""; }
  }

  function __fmtEuro0(v){
    const n = toNum(v);
    if (n == null) return "—";
    const x = Math.round(n);
    try{ return "€ " + x.toLocaleString("it-IT"); }catch(_){ return "€ " + String(x); }
  }

  function __lockHomeRevenueCockpitHeight(){
    const el = $("homeRevenueCockpit");
    if (!el) return (__homeRevLockedTileH || 0);
    const ref = document.getElementById("btnGoCategories");
    const r = ref && ref.getBoundingClientRect ? ref.getBoundingClientRect() : null;

    // Altezza cockpit = come prima (stessa scala del tile "Categorie")
    // (+30%: leggibilita' KPI senza far "saltare" la dashboard)
    const baseH = Math.round((r && r.height) || 0);
    const h = Math.round(baseH * 1.30);

    if (h > 10){
      if (h !== __homeRevLockedTileH){
        __homeRevLockedTileH = h;
        el.style.height = h + "px";
        el.style.minHeight = h + "px";
        el.style.maxHeight = h + "px";
      }
      return h;
    }
    return (__homeRevLockedTileH || 0);
  }
  function renderHomeCockpit(){
    const boxTotal = $("homeRevenueTotalCockpit");
    const boxPack  = $("homeRevenuePackCockpit");
    if (!boxTotal && !boxPack) return;

    const elTotal = $("homeRevTotal");
    const elMeta  = $("homeRevMeta");
    const elTopPack     = $("homeRevTopPackaging");
    const elTopPackMeta = $("homeRevTopPackagingMeta");

    const today = __todayISO();
    const weekStart = __addDays(today, -6);
    const monthStart = today ? (today.slice(0,8) + "01") : "";

    // Periodo (best-effort): default mese corrente.
    let pickedLabel = "Mese corrente";
    let fromISO = monthStart;
    let toISO = today;
    if (__homeRevPeriod === "day"){
      pickedLabel = "Oggi";
      fromISO = today;
      toISO = today;
    } else if (__homeRevPeriod === "week"){
      pickedLabel = "Ultimi 7 giorni";
      fromISO = weekStart;
      toISO = today;
    } else {
      __homeRevPeriod = "month";
      pickedLabel = "Mese corrente";
      fromISO = monthStart;
      toISO = today;
    }

    function __isIsoDate(s){ return /^\d{4}-\d{2}-\d{2}$/.test(String(s||"")); }
    function __inRange(day){
      const d = String(day||"").trim();
      if (!__isIsoDate(d)) return false;
      if (!fromISO || !toISO) return true;
      return d >= fromISO && d <= toISO;
    }

    function __macroGroup(code){
      try{
        // getMacroCategoryForCode ritorna la *categoria* (es. "scatole", "flaconi", "materie_prime")
        const catKey = (typeof getMacroCategoryForCode === "function")
          ? String(getMacroCategoryForCode(code) || "").trim()
          : "";
        if (!catKey) return "";

        // categoryMacroGroup ritorna il macro-gruppo ("imballaggi" / "materie_prime")
        if (typeof categoryMacroGroup === "function") {
          return String(categoryMacroGroup(catKey) || "").trim().toLowerCase();
        }

        // fallback tradizionale: se non abbiamo info di macro-group
        const low = catKey.toLowerCase();
        if (low === "materie_prime") return "materie_prime";
        return "imballaggi";
      }catch(_){ }
      return "";
    }

    // Aggregazioni (solo DDT nel periodo)
    let sumGross = 0;
    let ddtCount = 0;
    const packAgg = new Map(); // codeLower -> {code,name,uom,qty}

    const list = listDdts();
    for (const d of (Array.isArray(list) ? list : [])){
      const k = String(d?.key || d?._id || "").trim();
      const m = getDdtModel(k);
      if (!m) continue;

      const day = String(m.date || "").trim();
      if (!__inRange(day)) continue;

      const grossTot = Number(toNum(m.grossTotal) || 0);
      sumGross += grossTot;
      ddtCount++;

      // Imballaggi movimentati (allocazioni componenti)
      const done = m.__done || null;
      const allocs = (done && Array.isArray(done.allocations)) ? done.allocations : [];
      for (const a of allocs){
        const code = String(a?.code || "").trim();
        if (!code) continue;
        if (__macroGroup(code) !== "imballaggi") continue;

        const qty = Number(a?.qty || 0);
        if (!Number.isFinite(qty) || qty <= 0) continue;

        const low = code.toLowerCase();
        const name = String(a?.name || a?.item || "").trim() || code;
        const uom = String(a?.uom || "").trim();

        const rec = packAgg.get(low) || { code, name, uom, qty: 0 };
        rec.qty += qty;
        if ((!rec.name || rec.name === rec.code) && name) rec.name = name;
        if (!rec.uom && uom) rec.uom = uom;
        packAgg.set(low, rec);
      }
    }

    function __pickTop(map, cmp){
      let best = null;
      for (const v of map.values()){
        if (!best) { best = v; continue; }
        if (cmp(v, best) > 0) best = v;
      }
      return best;
    }

    const topPack = __pickTop(packAgg, (a,b) => {
      const qa = Number(a?.qty || 0);
      const qb = Number(b?.qty || 0);
      if (qa !== qb) return qa - qb;
      return String(a?.name || a?.code || "").localeCompare(String(b?.name || b?.code || ""), "it", { sensitivity:"base" });
    });

    // UI: fatturato totale
    if (elTotal) elTotal.textContent = __fmtEuro0(sumGross);
    if (elMeta) elMeta.textContent = `${pickedLabel} · ${Number(ddtCount || 0).toLocaleString("it-IT")} DDT`;

    // UI: imballaggio più movimentato
    if (elTopPack) elTopPack.textContent = topPack ? String(topPack.name || topPack.code || "—") : "—";
    if (elTopPackMeta){
      if (!topPack) {
        elTopPackMeta.textContent = "—";
      } else {
        const q = Number(topPack.qty || 0);
        const u = String(topPack.uom || "").trim();
        elTopPackMeta.textContent = q ? (q.toLocaleString("it-IT") + (u ? (" " + u) : "")) : "—";
      }
    }

    // Tooltip (riassunto)
    const tip = "Cockpit fatturato — " + [
      `${pickedLabel}: ${__fmtEuro0(sumGross)} (${Number(ddtCount||0).toLocaleString("it-IT")} DDT)`,
      topPack ? (`Imballaggio: ${String(topPack.name || topPack.code || "—")} · ${Number(topPack.qty||0).toLocaleString("it-IT")}${topPack.uom ? (" " + String(topPack.uom)) : ""}`) : "Imballaggio: —"
    ].join(" — ");
    try{ if (boxTotal) boxTotal.title = tip; }catch(_){ }
    try{ if (boxPack) boxPack.title = tip; }catch(_){ }

    // Bind una sola volta: click -> apri sezione Fatturato
    if (!__homeRevBound){
      __homeRevBound = true;

      function openRevenue(e){
        try{ e && e.preventDefault && e.preventDefault(); }catch(_){ }
        try{ e && e.stopPropagation && e.stopPropagation(); }catch(_){ }
        try{
          if (window.HubInv && typeof window.HubInv.setView === "function") window.HubInv.setView("revenue");
          if (window.HubRevenue && typeof window.HubRevenue.refresh === "function") window.HubRevenue.refresh();
        }catch(_){ }
      }

      const bindBox = (el) => {
        if (!el) return;
        el.addEventListener("pointerdown", (e) => {
          try{ e.stopPropagation(); e.stopImmediatePropagation && e.stopImmediatePropagation(); }catch(_){ }
        }, true);
        el.addEventListener("click", openRevenue, true);
        el.addEventListener("keydown", (e) => {
          if (!e) return;
          if (e.key !== "Enter" && e.key !== " ") return;
          try{ e.preventDefault(); e.stopPropagation(); }catch(_){ }
          openRevenue(e);
        });
      };

      bindBox(boxTotal);
      bindBox(boxPack);
    }
  }
function renderList(){
    const view = $("viewRevenue");
    const isActive = !!(view && view.classList.contains("active"));

    const list = listDdts();
    try{ const pill = $("pillRevenueCount"); if (pill) pill.textContent = String(list.length); }catch(_){ }

    if (!isActive) return;

    const q = norm($("revSearch")?.value);
    const meta = $("revMeta");
    const tbody = $("revTbody");
    if (!tbody) return;

    const filtered = q ? list.filter(d => {
      const k = String(d?.key || d?._id || "").trim();
      const base = [d?.number, d?.date, d?.customer, k].map(x => norm(x)).join(" ");
      if (base.includes(q)) return true;
      // include codici/articoli (solo se cache disponibile)
      const m = getDdtModel(k);
      if (!m) return false;
      try{
        for (const r of (m.rows || [])){
          const hay = norm((r?.code || "") + " " + (r?.desc || r?.item || ""));
          if (hay.includes(q)) return true;
        }
      }catch(_){ }
      return false;
    }) : list;

    try{ if (meta) meta.textContent = `${filtered.length} DDT completati`; }catch(_){ }

    if (!filtered.length){
      tbody.innerHTML = `<tr><td class="td-muted" colspan="7">${q ? "Nessun DDT trovato." : "Nessun DDT completato (movimenti creati)."}</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map(d => {
      const k = String(d?.key || d?._id || "").trim();
      const m = getDdtModel(k) || { key:k, number: d?.number, date: d?.date, customer: d?.customer, currency:"EUR", netTotal:0, vatTotal:0, grossTotal:0 };
      const cur = m.currency || "EUR";

      return `<tr class="jsRevRow" data-key="${escAttr(k)}" title="Apri">
        <td data-label="Data">${esc(fmtDateIT(m.date) || "—")}</td>
        <td data-label="Numero"><span class="kbd">${esc(m.number || "—")}</span></td>
        <td data-label="Cliente">${esc(m.customer || "—")}</td>
        <td data-label="Imponibile" class="qty" style="text-align:right;">${esc(fmtMoney(m.netTotal, cur))}</td>
        <td data-label="IVA" class="qty" style="text-align:right;">${esc(fmtMoney(m.vatTotal, cur))}</td>
        <td data-label="Totale" class="qty" style="text-align:right;">${esc(fmtMoney(m.grossTotal, cur))}</td>
        <td data-label="" style="text-align:right;">
          <button class="btn btn-ghost btn-xs jsRevOpen" type="button" data-key="${escAttr(k)}">Apri</button>
        </td>
      </tr>`;
    }).join("");
  }

  function renderDetail(key){
    const m = getDdtModel(key);
    const rows = m ? (m.rows || []) : [];

    const title = $("revDetTitle");
    const sub = $("revDetSubtitle");
    const netP = $("revDetNet");
    const vatP = $("revDetVat");
    const groP = $("revDetGross");
    const foot = $("revDetFooter");
    const tbody = $("revItemsTbody");

    if (!m || !tbody){
      if (tbody) tbody.innerHTML = '<tr><td class="td-muted" colspan="6">DDT non trovato.</td></tr>';
      return;
    }

    const cur = m.currency || "EUR";
    if (title) title.textContent = "Dettaglio DDT";
    if (sub) sub.textContent = [
      (m.customer || "—"),
      (m.number ? ("DDT " + m.number) : ("DDT " + m.key)),
      (fmtDateIT(m.date) || "—")
    ].join(" · ");

    if (netP) netP.textContent = "Imponibile: " + fmtMoney(m.netTotal, cur);
    if (vatP) vatP.textContent = "IVA: " + fmtMoney(m.vatTotal, cur);
    if (groP) groP.textContent = "Totale: " + fmtMoney(m.grossTotal, cur);

    if (!rows.length){
      tbody.innerHTML = '<tr><td class="td-muted" colspan="6">Nessuna riga nel DDT.</td></tr>';
    } else {
      tbody.innerHTML = rows.map(r => {
        const code = String(r?.code || "").trim();
        const desc = String(r?.desc || r?.item || "").trim();
        const qtyDisp = fmtQty(r?.qty, r?.qtyRaw);

        // importi riga (fallback in UI)
        let net = toNum(r?.net);
        let vat = toNum(r?.vat);
        let gross = toNum(r?.gross);
        const q = toNum(r?.qty);
        const unitNet = toNum(r?.unitNet);
        const unitGross = toNum(r?.unitGross);
        const vatPerc = toNum(r?.vatPerc);

        if (net == null && unitNet != null && q != null) net = unitNet * q;
        if (gross == null && unitGross != null && q != null) gross = unitGross * q;
        if (vat == null && net != null && vatPerc != null) vat = net * (vatPerc/100);
        if (gross == null && net != null && vat != null) gross = net + vat;
        if (net == null && gross != null && vat != null) net = gross - vat;
        if (vat == null && gross != null && net != null) vat = gross - net;

        return `<tr>
          <td data-label="Codice"><span class="kbd">${esc(code || "—")}</span></td>
          <td data-label="Articolo">${esc(desc || code || "—")}</td>
          <td data-label="Q.tà" class="qty" style="text-align:right;">${esc(qtyDisp || "—")}</td>
          <td data-label="Imponibile" class="qty" style="text-align:right;">${esc(fmtMoney(net, cur))}</td>
          <td data-label="IVA" class="qty" style="text-align:right;">${esc(fmtMoney(vat, cur))}</td>
          <td data-label="Totale" class="qty" style="text-align:right;">${esc(fmtMoney(gross, cur))}</td>
        </tr>`;
      }).join("");
    }

    if (foot){
      const hasMoney = (toNum(m.netTotal) || 0) > 0 || (toNum(m.grossTotal) || 0) > 0;
      foot.textContent = hasMoney
        ? "Valori letti dall’XML (imponibile + IVA)."
        : "Nell’XML non trovo i campi importo (imponibile/IVA) per queste righe.";
    }
  }

  function openDetail(key){
    const k = String(key || "").trim();
    if (!k) return;
    S.selectedKey = k;
    setDetailOpen(true);
    renderDetail(k);
  }

  function backToList(){
    S.selectedKey = "";
    setDetailOpen(false);
    renderList();
    try{ renderHomeCockpit(); }catch(_){ }
  }

  function bindEvents(){
    if (S.ready) return;
    S.ready = true;

    $("btnRevClear")?.addEventListener("click", () => {
      const i = $("revSearch");
      if (i) i.value = "";
      renderList();
      try{ i && i.focus && i.focus(); }catch(_){ }
    });
    $("revSearch")?.addEventListener("input", () => renderList());

    $("btnRevBackList")?.addEventListener("click", (e) => {
      try{ e.preventDefault(); e.stopPropagation(); }catch(_){ }
      backToList();
    });

    $("revTbody")?.addEventListener("click", (e) => {
      const btn = e.target?.closest?.("button.jsRevOpen");
      const tr = e.target?.closest?.("tr.jsRevRow");
      if (!btn && typeof __shouldIgnoreDelegatedClick === "function" && __shouldIgnoreDelegatedClick(e, "tr.jsRevRow")) return;
      const key = String(btn?.getAttribute("data-key") || tr?.getAttribute("data-key") || "").trim();
      if (!key) return;
      if (btn){ try{ e.preventDefault(); e.stopPropagation(); }catch(_){ } }
      openDetail(key);
    });
  }

  function subscribe(){
    const h = H();
    if (!h || !h.fb || !h.fb.db || !h.FS) return false;
    if (S.unsub.done && S.unsub.cache) return true;

    try{
      const { collection, query, orderBy, onSnapshot } = h.FS;

      // completed
      S.unsub.done = onSnapshot(
        query(collection(h.fb.db, "orgs", h.ORG_ID, "daneaDdtCompleted"), orderBy("date", "desc")),
        (snap) => {
          const arr = [];
          snap.forEach(docu => {
            const d = docu.data() || {};
            arr.push(Object.assign({ _id: docu.id }, d));
          });
          S.completed = arr;
          rebuildCompletedMap();
          renderList();
          if (S.selectedKey) renderDetail(S.selectedKey);
          try{ renderHomeCockpit(); }catch(_){ }
        },
        (err) => { try{ console.warn("revenue completed snapshot error", err); }catch(_){ } }
      );

      // cache ddts (importi)
      S.unsub.cache = onSnapshot(
        query(collection(h.fb.db, "orgs", h.ORG_ID, "daneaDdts"), orderBy("date", "desc")),
        (snap) => {
          const arr = [];
          snap.forEach(docu => {
            const d = docu.data() || {};
            let key = String(d.key || d.ddtKey || "").trim();
            if (!key){
              try{ key = decodeURIComponent(String(docu.id||"")); }catch(_){ key = String(docu.id||""); }
              key = String(key||"").trim();
            }
            if (!key) return;
            arr.push(Object.assign({ _id: docu.id, key }, d));
          });
          rebuildCacheMap(arr);
          renderList();
          if (S.selectedKey) renderDetail(S.selectedKey);
          try{ renderHomeCockpit(); }catch(_){ }
        },
        (err) => { try{ console.warn("revenue daneaDdts snapshot error", err); }catch(_){ } }
      );

      return true;
    }catch(e){
      try{ console.warn("revenue subscribe failed", e); }catch(_){ }
      return false;
    }
  }

  function refresh(){
    bindEvents();
    subscribe();
    // se riapro la vista, default su lista
    if (!S.selectedKey) setDetailOpen(false);
    renderList();
    try{ renderHomeCockpit(); }catch(_){ }
  }

  function stop(){
    try{ S.unsub.done && S.unsub.done(); }catch(_){ }
    try{ S.unsub.cache && S.unsub.cache(); }catch(_){ }
    S.unsub.done = null;
    S.unsub.cache = null;
    S.completed = [];
    S.completedMap = new Map();
    S.cacheMap = new Map();
    S.selectedKey = "";
    try{ renderHomeCockpit(); }catch(_){ }
  }

  function waitForHub(attempt){
    attempt = attempt || 0;
    const h = H();
    // Network subscription is deferred by the shared authenticated stream manager.
    if (h && h.fb && h.fb.db && h.FS){
      refresh();
      return;
    }
    const delay = (attempt < 40) ? 100 : (attempt < 120) ? 250 : 500;
    setTimeout(() => waitForHub(attempt+1), delay);
  }

  // expose
  window.HubRevenue = window.HubRevenue || {};
  window.HubRevenue.refresh = refresh;
  window.HubRevenue.stop = stop;
  window.HubRevenue.backToList = backToList;
  window.HubRevenue.openDetail = openDetail;
  window.HubRevenue.renderHomeCockpit = renderHomeCockpit;

  if (document.readyState === "loading"){
    document.addEventListener("DOMContentLoaded", () => waitForHub(0));
  } else {
    waitForHub(0);
  }
})();

