/* ===== movimenti.js ===== */
(function(){
  "use strict";

  var api = null;
  var els = {};

  function $(id){ return document.getElementById(id); }

  function esc(s){
    return String(s ?? "").replace(/[&<>"']/g, function(ch){
      return ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" })[ch] || ch;
    });
  }

  function norm(s){ return String(s ?? "").trim().toLowerCase(); }

  function isDocLike(mv){
    try{
      var src = String(mv.source || "").toUpperCase();
      if (src === "OCR") return true;

      // Produzione PF: ha docNum (batch) ma NON è un documento da aprire
      if (src.indexOf("PRODUZIONE") >= 0) return false;
      var dt = String(mv.docType || "").trim().toUpperCase();
      if (dt === "PRODUZIONE") return false;

      var note = String(mv.note || "");
      if (/\bDDT\b|DOCUMENTO|TRASPORTO|BOLLA|FATTURA/i.test(note)) return true;
      if (String(mv.docNum || "").trim()) return true;
      return false;
    }catch(_){ return false; }
  }

  function buildDocKeyFromMovement(mv){
    if (!api || !mv) return "";
    try{
      var meta = {
        customer: mv.customer || "",
        date: mv.date || "",
        source: mv.source || "OCR",
        note: mv.note || "",
        docNum: mv.docNum || "",
        vatNorm: mv.supplierVat || mv.vatNorm || mv.vat || ""
      };
      if (typeof api.docKeyFromMeta === "function") return String(api.docKeyFromMeta(meta) || "");
    }catch(_){}
    return "";
  }

  function getAllMovements(){
    try{
      var inv = (api && api.state && Array.isArray(api.state.movements)) ? api.state.movements : [];
      var fp  = (api && api.state && Array.isArray(api.state.finishedMovements)) ? api.state.finishedMovements : [];

      var out = inv.slice();

      // Mappa i movimenti PF nello stesso schema (Movimenti) + marca la collezione
      (Array.isArray(fp) ? fp : []).forEach(function(mv){
        if (!mv) return;
        var src = String(mv.source || "").trim();
        var srcLow = src.toLowerCase();
        var cust = srcLow.indexOf("produzione") >= 0 ? "Produzione PF" : "Prodotti finiti";
        var wh = (api && typeof api.normalizeWarehouse === "function") ? api.normalizeWarehouse(mv.warehouse || "") : String(mv.warehouse || "").trim().toLowerCase();
        out.push(Object.assign({}, mv, {
          customer: String(mv.customer || cust || "").trim() || cust,
          warehouse: wh,
          __collection: "finishedInventoryMovements"
        }));
      });

      return out;
    }catch(_){ return []; }
  }

  // ===== DaneaXML (Scarica flussi DDT): raggruppo i movimenti OUT per DDT =====
  var __daneaGroupsByKey = Object.create(null);

  function __normWh(v){
    try{
      if (api && typeof api.normalizeWarehouse === "function") return api.normalizeWarehouse(v || "");
    }catch(_){ }
    return String(v || "").trim().toLowerCase();
  }

  function isDaneaXmlOut(mv){
    try{
      if (!mv) return false;
      if (String(mv.type || "").toUpperCase() !== "OUT") return false;
      var src = String(mv.source || "").trim().toLowerCase();
      if (src !== "daneaxml") return false;
      // Nel realtime mapping alcune proprietà custom (es. daneaDdtKey) potrebbero
      // non essere presenti su mv. Consideriamo valido se riusciamo a derivare
      // una chiave di raggruppamento dal numero documento.
      var k = String(mv.daneaDdtKey || mv.docNum || "").trim();
      return !!k;
    }catch(_){ return false; }
  }

  // ===== Produzione PF: nascondo le righe componenti in tabella movimenti
  // (mostro solo il carico del prodotto finito, e nel dettaglio apro i componenti)
  function isPfProductionComponent(mv){
    try{
      if (!mv) return false;
      if (String(mv.type || "").toUpperCase() !== "OUT") return false;
      var src = String(mv.source || "").trim().toLowerCase();
      if (src !== "produzione pf") return false;
      var num = String(mv.docNum || "").trim();
      if (!num) return false;
      var dt = String(mv.docType || "").trim().toUpperCase();
      if (dt && dt !== "PRODUZIONE") return false;
      var wh = __normWh(mv.warehouse || "");
      if (wh === "prodotti_finiti") return false;
      return true;
    }catch(_){ return false; }
  }

  function getDaneaGroupKey(mv){
    // Priorità: chiave completa salvata dal flusso DaneaXML (numero__data)
    var k = String((mv && mv.daneaDdtKey) || "").trim();
    if (k) return k;

    // Fallback robusto: ricostruisci da docNum + docDateRaw/date
    var num = String((mv && mv.docNum) || "").trim();
    var date = String((mv && (mv.docDateRaw || mv.date)) || "").trim();
    if (num && date && /^\d{4}-\d{2}-\d{2}$/.test(date)) return num + "__" + date;

    // Ultimo fallback: solo numero (potrebbe non permettere drill-down righe DDT)
    return String((mv && mv.docNum) || "").trim();
  }

  function getDaneaGroupByKey(k){
    var key = String(k || "").trim();
    if (!key) return null;
    try{ return __daneaGroupsByKey[key] || null; }catch(_){ return null; }
  }

  function buildDaneaGroups(allMovements){
    var byKey = Object.create(null);
    (Array.isArray(allMovements) ? allMovements : []).forEach(function(mv){
      if (!isDaneaXmlOut(mv)) return;
      var k = getDaneaGroupKey(mv);
      if (!k) return;
      var g = byKey[k];
      if (!g){
        var ca0 = String(mv.createdAt || mv.createdAtIso || "").trim();
        g = byKey[k] = {
          __kind: "danea_ddt",
          key: k,
          id: "danea__" + encodeURIComponent(k),
          type: "OUT",
          source: "DaneaXML",
          customer: "Scarico DDT",
          code: "",
          item: "",
          qty: 0,
          uom: "",
          qtyRaw: "",
          date: String(mv.date || "").trim() || "",
          note: String(mv.note || "").trim() || "",
          docType: String(mv.docType || "DDT").trim() || "DDT",
          docNum: String(mv.docNum || "").trim() || "",
          docDateRaw: String(mv.docDateRaw || mv.date || "").trim() || "",
          warehouse: "",
          _warehouses: [],
          createdAtMax: ca0,
          createdAt: ca0,
          movements: []
        };
      }

      g.movements.push(mv);

      // warehouses list (unique)
      var w = __normWh(mv.warehouse || "");
      if (w && g._warehouses.indexOf(w) < 0) g._warehouses.push(w);

      var ca = String(mv.createdAt || mv.createdAtIso || "").trim();
      if (ca && (!g.createdAtMax || ca.localeCompare(g.createdAtMax) > 0)) g.createdAtMax = ca;

      if (!g.date && mv.date) g.date = String(mv.date || "").trim();
      if (!g.docNum && mv.docNum) g.docNum = String(mv.docNum || "").trim();
      if (!g.docDateRaw && (mv.docDateRaw || mv.date)) g.docDateRaw = String(mv.docDateRaw || mv.date || "").trim();
      if (!g.note && mv.note) g.note = String(mv.note || "").trim();
    });

    __daneaGroupsByKey = byKey;

    var groups = [];
    Object.keys(byKey).forEach(function(k){
      var g = byKey[k];
      if (!g) return;
      g.qty = (g.movements || []).length;
      g.qtyRaw = g.qty + " righe";
      g.code = (g.docNum ? ("DDT " + g.docNum) : ("DDT " + g.key));
      g.item = "Scarico DDT · " + g.qty + " righe";
      g.createdAt = g.createdAtMax || g.createdAt || "";
      if (g._warehouses.length === 1) g.warehouse = g._warehouses[0];
      else if (g._warehouses.length > 1) g.warehouse = "split";
      else g.warehouse = "";
      groups.push(g);
    });

    return groups;
  }

  function buildUiRows(allMovements){
    var all = Array.isArray(allMovements) ? allMovements : [];
    var groups = buildDaneaGroups(all);

    // ids to skip (movimenti "figli" del DDT)
    var skip = Object.create(null);
    groups.forEach(function(g){
      (g.movements || []).forEach(function(mv){
        var id = String(mv && mv.id || "").trim();
        if (id) skip[id] = 1;
      });
    });

    // ids to skip (righe componenti Produzione PF)
    var skipProd = Object.create(null);
    all.forEach(function(mv){
      if (!mv) return;
      if (!isPfProductionComponent(mv)) return;
      var id = String(mv.id || "").trim();
      if (id) skipProd[id] = 1;
    });

    var rows = [];
    all.forEach(function(mv){
      if (!mv) return;
      var id = String(mv.id || "").trim();
      if (id && (skip[id] || skipProd[id])) return;
      rows.push(mv);
    });

    // add groups
    rows.push.apply(rows, groups);
    return rows;
  }

  function applyFilters(list){
    var q = norm(els.movSearch && els.movSearch.value);
    var t = String(els.movTypeFilter && els.movTypeFilter.value || "").trim().toUpperCase();
    var wh = String(els.movWhFilter && els.movWhFilter.value || "").trim().toLowerCase();
    var from = String(els.movFrom && els.movFrom.value || "").trim();
    var to   = String(els.movTo && els.movTo.value || "").trim();

    return (Array.isArray(list) ? list : []).filter(function(mv){
      if (!mv) return false;

      var isGroup = (mv && mv.__kind === "danea_ddt");

      if (t && String(mv.type || "").toUpperCase() !== t) return false;

      if (wh){
        if (isGroup){
          var ws = Array.isArray(mv._warehouses) ? mv._warehouses : [];
          if (ws.indexOf(wh) < 0) return false;
        } else {
          var w = (api && typeof api.normalizeWarehouse === "function")
            ? api.normalizeWarehouse(mv.warehouse || "")
            : String(mv.warehouse || "").trim().toLowerCase();
          if (w !== wh) return false;
        }
      }

      // Date filter uses mv.date (YYYY-MM-DD). If missing, fall back to createdAt ISO date.
      var d = String(mv.date || "").trim();
      if (!d){
        var ca = String(mv.createdAt || "").trim();
        if (ca && ca.length >= 10) d = ca.slice(0,10);
      }
      if (from && d && d < from) return false;
      if (to && d && d > to) return false;

      if (q){
        var hay = [
          mv.customer, mv.code, mv.item, mv.note, mv.source, mv.docNum, mv.docType, mv.daneaDdtKey
        ].map(norm).join(" ");

        // group: include anche righe interne (codici/articoli)
        if (isGroup){
          try{
            (mv.movements || []).forEach(function(x){
              hay += " " + [x.code, x.item, x.qtyRaw, x.uom, x.warehouse].map(norm).join(" ");
            });
          }catch(_){ }
        }

        if (hay.indexOf(q) < 0) return false;
      }

      return true;
    });
  }

  function applySort(list){
    var s = String(els.movSort && els.movSort.value || "createdAtDesc");

    function cmpStr(a,b){
      a = String(a || "");
      b = String(b || "");
      if (a && b && a !== b) return a.localeCompare(b);
      if (a !== b) return (a ? 1 : 0) - (b ? 1 : 0);
      return 0;
    }

    function cmpNum(a,b){
      a = Number(a || 0);
      b = Number(b || 0);
      if (a !== b) return a - b;
      return 0;
    }

    list.sort(function(A,B){
      var a = A || {}, b = B || {};

      if (s === "createdAtAsc" || s === "createdAtDesc"){
        var ca = String(a.createdAt || a.createdAtIso || "");
        var cb = String(b.createdAt || b.createdAtIso || "");
        var c = cmpStr(ca, cb);
        if (s === "createdAtDesc") c = -c;
        if (c !== 0) return c;
      }

      if (s === "dateAsc" || s === "dateDesc"){
        var da = String(a.date || "");
        var db = String(b.date || "");
        var c2 = cmpStr(da, db);
        if (s === "dateDesc") c2 = -c2;
        if (c2 !== 0) return c2;
      }

      if (s === "customerAsc"){
        var c3 = cmpStr(a.customer, b.customer);
        if (c3 !== 0) return c3;
      }

      if (s === "codeAsc"){
        var c4 = cmpStr(a.code, b.code);
        if (c4 !== 0) return c4;
      }

      // stable-ish fallback
      var cc = cmpStr(a.customer, b.customer); if (cc !== 0) return cc;
      var cd = cmpStr(a.code, b.code); if (cd !== 0) return cd;
      var ci = cmpStr(a.item, b.item); if (ci !== 0) return ci;
      return cmpNum(a.qty, b.qty);
    });

    return list;
  }

  function badgeHtml(type){
    var t = String(type || "").toUpperCase() === "OUT" ? "OUT" : "IN";
    var cls = (t === "OUT") ? "badge out" : "badge in";
    var label = (t === "OUT") ? "OUT" : "IN";
    return '<span class="'+cls+'">'+label+'</span>';
  }

  function whLabel(v){
    if (api && typeof api.warehouseLabel === "function") return api.warehouseLabel(v);
    var s = String(v || "").toLowerCase();
    if (s === "prodotti_finiti" || s === "pf" || s.includes("finit")) return "Prodotti finiti";
    if (s.includes("prisma")) return "Prisma";
    if (s.includes("conca")) return "Concamarise";
    return "Cerea";
  }

  function shortWh(v){
    var s = (api && typeof api.normalizeWarehouse === "function") ? api.normalizeWarehouse(v) : String(v || "").toLowerCase();
    s = String(s || "").trim().toLowerCase();
    if (s === "split") return "Split";
    if (s === "prodotti_finiti" || s === "pf" || s.includes("finit")) return "PF";
    if (s === "prisma" || s.includes("prisma")) return "Prisma";
    if (s === "concamarise" || s.includes("conca")) return "Conca";
    return "Cerea";
  }

  function whGroupLabel(g){
    try{
      if (g && g.warehouse === "split"){
        var ws = Array.isArray(g._warehouses) ? g._warehouses.filter(Boolean) : [];
        if (ws.length) return ws.map(function(w){ return whLabel(w); }).join(" + ");
        return "Più sedi";
      }
      return whLabel(g && g.warehouse || "");
    }catch(_){
      return (g && g.warehouse === "split") ? "Più sedi" : whLabel(g && g.warehouse || "");
    }
  }

  function renderTable(list, totalCount){
    if (!els.movementsAllTbody) return;

    // pills / meta
    try{
      if (els.pillMovementsCount) els.pillMovementsCount.textContent = String(totalCount || 0);
      if (els.movementsMeta) {
        var shown = (Array.isArray(list) ? list.length : 0);
        els.movementsMeta.textContent = (shown === totalCount)
          ? (shown.toLocaleString("it-IT") + " righe")
          : ("Mostrate " + shown.toLocaleString("it-IT") + " su " + (totalCount||0).toLocaleString("it-IT"));
      }
    }catch(_){ }

    if (!list || !list.length){
      els.movementsAllTbody.innerHTML = '<tr><td class="td-muted" colspan="9">Nessun movimento.</td></tr>';
      return;
    }

    // safety cap (UI)
    var cap = 2000;
    var sliced = list;
    var capped = false;
    if (list.length > cap){
      sliced = list.slice(0, cap);
      capped = true;
    }

    els.movementsAllTbody.innerHTML = sliced.map(function(mv){
      var isGroup = (mv && mv.__kind === "danea_ddt");

      var id = String(mv.id || "");
      var date = String(mv.date || "").trim();
      if (!date){
        var ca = String(mv.createdAt || "");
        if (ca && ca.length >= 10) date = ca.slice(0,10);
      }

      var customer = String(mv.customer || "");
      var code = String(mv.code || "");
      var item = String(mv.item || "");
      var qty = (api && typeof api.safeInt === "function") ? api.safeInt(mv.qty) : (Number(mv.qty)||0);
      var uom = String(mv.uom || "").trim();

      var wh = shortWh(mv.warehouse || "");
      var src = String(mv.source || "");
      var showDoc = (!isGroup) && isDocLike(mv);

      var attrs = 'data-mvid="'+esc(id)+'"';
      if (isGroup){
        attrs += ' data-kind="danea" data-daneakey="'+esc(String(mv.key || ""))+'"';
      }

      return '' +
        '<tr '+attrs+' title="Dettagli">' +
          '<td data-label="Data">'+esc(date || "—")+'</td>' +
          '<td data-label="Tipo">'+badgeHtml(mv.type)+'</td>' +
          '<td data-label="Fornitore">'+esc(customer)+'</td>' +
          '<td data-label="Codice" class="td-muted"><span class="kbd">'+esc(code || "—")+'</span></td>' +
          '<td data-label="Articolo">'+esc(item)+'</td>' +
          '<td data-label="Q.tà" class="qty">'+Number(qty).toLocaleString("it-IT")+'</td>' +
          '<td data-label="Sede" class="colHideSm">'+esc(wh)+'</td>' +
          '<td data-label="Fonte" class="colHideSm">'+esc(src)+'</td>' +
          '<td data-label="">' +
            (isGroup
              ? '<button class="btn btn-ghost mini jsOpenDaneaDdt" type="button" data-daneakey="'+esc(String(mv.key || ""))+'" title="Dettagli DDT">Dettagli</button>'
              : (showDoc ? '<button class="btn btn-ghost mini jsOpenDoc" type="button" data-mvid="'+esc(id)+'" title="Apri documento">Doc</button>' : '')
            ) +
          '</td>' +
        '</tr>';
    }).join("");

    if (capped){
      els.movementsAllTbody.insertAdjacentHTML("beforeend",
        '<tr><td class="td-muted" colspan="9">Mostrate le prime '+cap.toLocaleString("it-IT")+' righe. Usa i filtri per restringere.</td></tr>');
    }
  }

    var __detailCtx = { id:"", docKey:"" };

  function __setVal(el, v){
    if (!el) return;
    var s = (v == null) ? "" : String(v);
    try{
      // input/textarea => .value, altrimenti testo (div/span/pre)
      if (typeof el.value !== "undefined") el.value = s;
      else el.textContent = s;
    }catch(_){
      try{ el.textContent = s; }catch(__){}
    }
  }

  function __openDetailModal(){
    if (!els.modalMovementDetail) return;
    try{ els.modalMovementDetail.classList.add("open"); }catch(_){}
    try{ (typeof __syncBodyLockFromModals === "function") && __syncBodyLockFromModals(); }catch(_){}
  }

  function __closeDetailModal(){
    if (!els.modalMovementDetail) return;
    try{ els.modalMovementDetail.classList.remove("open"); }catch(_){}
    try{ (typeof __syncBodyLockFromModals === "function") && __syncBodyLockFromModals(); }catch(_){}
  }

  
  // ===== Dettaglio DDT (DaneaXML) — ordinato + drill-down per prodotto =====
  var __ddtDetailCtx = { key: "", group: null, done: null, rows: [], selectedIdx: -1 };

  var __fpCache = { loaded: false, loading: null, fpByCode: new Map(), catByKey: new Map() };

  function __resetDdtDetailCtx(){
    __ddtDetailCtx = { key: "", group: null, done: null, rows: [], selectedIdx: -1 };
    try{ if (els.movDetDdtProdWrap) els.movDetDdtProdWrap.style.display = "none"; }catch(_){ }
    try{ if (els.movDetDdtProdTbody) els.movDetDdtProdTbody.innerHTML = '<tr><td class="td-muted" colspan="5">Seleziona una riga prodotto sopra.</td></tr>'; }catch(_){ }
    try{
      if (els.movDetDdtRowsTbody){
        var sel = els.movDetDdtRowsTbody.querySelectorAll('tr.is-selected');
        sel && sel.forEach && sel.forEach(function(tr){ try{ tr.classList.remove('is-selected'); }catch(_){ } });
      }
    }catch(_){ }
  }

  function __setDdtMode(on){
    try{ if (els.movDetDdtWrap) els.movDetDdtWrap.style.display = on ? "" : "none"; }catch(_){ }
    if (!on) __resetDdtDetailCtx();
  }

  // ===== Dettaglio Produzione PF (solo elenco componenti scaricati)
  function __setProdMode(on){
    try{ if (els.movDetProdWrap) els.movDetProdWrap.style.display = on ? "" : "none"; }catch(_){ }
    if (!on){
      try{ if (els.movDetProdCompsTbody) els.movDetProdCompsTbody.innerHTML = '<tr><td class="td-muted" colspan="8">—</td></tr>'; }catch(_){ }
      try{ if (els.movDetProdHint) els.movDetProdHint.textContent = "Componenti scaricati per questa produzione."; }catch(_){ }
    }
  }

  function __getHub(){
    try{ return (window && window.__HUB) ? window.__HUB : null; }catch(_){ return null; }
  }

  async function __fetchDaneaCompletedByKey(key){
    var k = String(key || "").trim();
    if (!k) return null;
    var H = __getHub();
    if (!H || !H.fb || !H.fb.db || !H.FS) return null;
    if (typeof H.FS.doc !== "function" || typeof H.FS.getDoc !== "function") return null;
    try{
      var doneId = encodeURIComponent(k);
      var ref = H.FS.doc(H.fb.db, "orgs", H.ORG_ID, "daneaDdtCompleted", doneId);
      var snap = await H.FS.getDoc(ref);
      if (!snap || !snap.exists || !snap.exists()) return null;
      var data = (typeof snap.data === "function") ? (snap.data() || {}) : (snap.data || {});
      data._id = snap.id || doneId;
      return data;
    }catch(e){
      try{ console.warn("fetch daneaDdtCompleted failed", e); }catch(_){ }
      return null;
    }
  }

  // Fallback: se manca il record "completato", prova a leggere il DDT dalla cache daneaDdts
  // (dove vengono salvate le righe parse dell'XML). Così nel dettaglio Movimenti riesci
  // comunque a vedere le righe DDT.
  async function __fetchDaneaCacheByKey(key){
    var k = String(key || "").trim();
    if (!k) return null;
    var H = __getHub();
    if (!H || !H.fb || !H.fb.db || !H.FS) return null;
    if (typeof H.FS.doc !== "function" || typeof H.FS.getDoc !== "function") return null;
    try{
      var id = encodeURIComponent(k);
      var ref = H.FS.doc(H.fb.db, "orgs", H.ORG_ID, "daneaDdts", id);
      var snap = await H.FS.getDoc(ref);
      if (!snap || !snap.exists || !snap.exists()) return null;
      var data = (typeof snap.data === "function") ? (snap.data() || {}) : (snap.data || {});
      data._id = snap.id || id;
      return data;
    }catch(e){
      try{ console.warn("fetch daneaDdts failed", e); }catch(_){ }
      return null;
    }
  }

  function __parseFraction(v){
    var s = String(v || "").trim();
    if (!s) return null;
    // 1/20
    var m = s.match(/^(-?\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)$/);
    if (m){
      var a = Number(String(m[1]).replace(",", "."));
      var b = Number(String(m[2]).replace(",", "."));
      if (Number.isFinite(a) && Number.isFinite(b) && b !== 0) return a / b;
    }
    // number with comma
    var n = Number(s.replace(/\./g, "").replace(",", "."));
    if (Number.isFinite(n)) return n;
    return null;
  }

  function __compQtyPerUnit(comp){
    var c = comp || {};
    if (c.qty != null && Number.isFinite(Number(c.qty))) return Number(c.qty);
    var raw = c.qtyRaw || c.qtaRaw || "";
    var p = __parseFraction(raw);
    if (p != null && Number.isFinite(p)) return p;
    return null;
  }

  async function __ensureFinishedProductsCache(){
    if (__fpCache.loaded) return true;
    if (__fpCache.loading) {
      try{ await __fpCache.loading; }catch(_){ }
      return !!__fpCache.loaded;
    }

    var H = __getHub();
    if (!H || !H.fb || !H.fb.db || !H.FS) return false;
    if (typeof H.FS.collection !== "function" || typeof H.FS.getDocs !== "function") return false;

    __fpCache.loading = (async function(){
      try{
        var fpByCode = new Map();
        var catByKey = new Map();

        // finishedProducts
        var colFp = H.FS.collection(H.fb.db, "orgs", H.ORG_ID, "finishedProducts");
        var snapFp = await H.FS.getDocs(colFp);
        var docsFp = (snapFp && snapFp.docs) ? snapFp.docs : [];
        docsFp.forEach(function(d){
          try{
            var data = d.data ? (d.data() || {}) : {};
            var code = String(data.code || data.codeLower || "").trim();
            var codeLower = String(data.codeLower || code).trim().toLowerCase();
            if (!codeLower) return;
            data.id = d.id;
            fpByCode.set(codeLower, data);
          }catch(_){ }
        });

        // finishedProductCategories
        var colCat = H.FS.collection(H.fb.db, "orgs", H.ORG_ID, "finishedProductCategories");
        var snapCat = await H.FS.getDocs(colCat);
        var docsCat = (snapCat && snapCat.docs) ? snapCat.docs : [];
        docsCat.forEach(function(d){
          try{
            var data = d.data ? (d.data() || {}) : {};
            var key = String(data.key || data.name || d.id || "").trim();
            var keyLower = String(key).toLowerCase();
            if (!keyLower) return;
            data.id = d.id;
            catByKey.set(keyLower, data);
          }catch(_){ }
        });

        __fpCache.fpByCode = fpByCode;
        __fpCache.catByKey = catByKey;
        __fpCache.loaded = true;
      }catch(e){
        __fpCache.loaded = false;
        try{ console.warn("ensureFinishedProductsCache failed", e); }catch(_){ }
      }finally{
        __fpCache.loading = null;
      }
    })();

    try{ await __fpCache.loading; }catch(_){ }
    return !!__fpCache.loaded;
  }

  function __getFpForCode(code){
    var low = norm(code || "");
    if (!low) return null;
    try{ return __fpCache.fpByCode.get(low) || null; }catch(_){ return null; }
  }

  function __getFpCategoryForFp(fp){
    if (!fp) return null;
    var k = norm(fp.categoryKey || fp.category || fp.catKey || fp.categoryId || "");
    if (!k) return null;
    try{ return __fpCache.catByKey.get(k) || null; }catch(_){ return null; }
  }

  function __getFpComponents(fp){
    if (!fp) return [];
    var arr = (fp.components || fp.bom || fp.distintaBase);
    var direct = Array.isArray(arr) ? arr : [];
    if (direct.length) return direct;
    var cat = __getFpCategoryForFp(fp);
    var bom = (cat && (cat.bom || cat.components || cat.distintaBase)) || [];
    return Array.isArray(bom) ? bom : [];
  }

  function __macroGroupForCode(code){
    var catKey = "";
    try{ catKey = (api && typeof api.getMacroCategoryForCode === "function") ? String(api.getMacroCategoryForCode(code) || "") : ""; }catch(_){ catKey = ""; }
    catKey = String(catKey || "").trim().toLowerCase();

    // prova a risalire al macro group della categoria
    var mg = "";
    try{
      var cats = (api && typeof api.getCategories === "function") ? (api.getCategories() || []) : [];
      if (catKey && Array.isArray(cats)){
        for (var i=0;i<cats.length;i++){
          var c = cats[i];
          if (!c) continue;
          if (String(c.key || "").trim().toLowerCase() === catKey){
            mg = String(c.macro || c.macroGroup || c.group || "").trim().toLowerCase();
            break;
          }
        }
      }
    }catch(_){ }

    if (mg !== "materie_prime" && mg !== "imballaggi"){
      if (catKey === "materie_prime") mg = "materie_prime";
      else if (catKey === "imballaggi") mg = "imballaggi";
      else mg = "";
    }
    return mg;
  }

  function __macroGroupLabel(mg){
    if (mg === "materie_prime") return "Materie prime";
    if (mg === "imballaggi") return "Imballaggi";
    return "—";
  }

  function __aggComponentsFromMovements(movs){
    var map = new Map();
    (Array.isArray(movs) ? movs : []).forEach(function(mv){
      try{
        var code = String(mv && mv.code || "").trim();
        if (!code) return;
        var low = code.toLowerCase();
        var item = String(mv.item || mv.name || mv.articolo || code).trim();
        var uom = String(mv.uom || "").trim();
        var q = (api && typeof api.safeInt === "function") ? api.safeInt(mv.qty) : (Number(mv.qty) || 0);
        if (!q) return;
        var wh = __normWh(mv.warehouse || "");

        var rec = map.get(low) || { code: code, item: item || code, uom: uom, total: 0, cerea: 0, concamarise: 0, prisma: 0 };
        rec.total += q;
        if (wh === "prisma") rec.prisma += q;
        else if (wh === "concamarise") rec.concamarise += q;
        else rec.cerea += q;
        if (!rec.item) rec.item = item || code;
        if (!rec.uom) rec.uom = uom;
        map.set(low, rec);
      }catch(_){ }
    });
    return Array.from(map.values());
  }

  function __renderDdtRows(rows){
    if (!els.movDetDdtRowsTbody) return;
    var arr = Array.isArray(rows) ? rows : [];
    if (!arr.length){
      els.movDetDdtRowsTbody.innerHTML = '<tr><td class="td-muted" colspan="4">Nessuna riga nel DDT.</td></tr>';
      return;
    }

    els.movDetDdtRowsTbody.innerHTML = arr.map(function(r, idx){
      var code = String(r && r.code || "").trim();
      var desc = String(r && (r.desc || r.item || r.articolo) || "").trim();
      var uom = String(r && r.uom || "").trim();

      var qtyN = (r && r.qty != null && Number.isFinite(Number(r.qty))) ? Number(r.qty) : __parseFraction(r && r.qtyRaw);
      var qtyDisp = (qtyN != null && Number.isFinite(qtyN)) ? qtyN.toLocaleString("it-IT") : String(r && r.qtyRaw || "").trim();
      if (!qtyDisp) qtyDisp = "—";

      return '<tr class="jsMovDetDdtRow" data-ddt-idx="'+idx+'">'
        + '<td data-label="Codice"><span class="kbd">'+esc(code || "—")+'</span></td>'
        + '<td data-label="Articolo">'+esc(desc || code || "—")+'</td>'
        + '<td data-label="Q.tà" class="qty" style="text-align:right;">'+esc(qtyDisp)+'</td>'
        + '<td data-label="U.M.">'+esc(uom || "")+'</td>'
        + '</tr>';
    }).join("");
  }

  function __renderDdtComponentsTable(comps){
    if (!els.movDetDdtCompsTbody) return;
    var arr = Array.isArray(comps) ? comps.slice() : [];
    if (!arr.length){
      els.movDetDdtCompsTbody.innerHTML = '<tr><td class="td-muted" colspan="8">Nessun componente scaricato.</td></tr>';
      return;
    }

    // sort: Materie prime -> Imballaggi -> altri, poi codice
    function typeRank(mg){
      if (mg === "materie_prime") return 1;
      if (mg === "imballaggi") return 2;
      return 3;
    }

    arr.sort(function(a,b){
      var ra = typeRank(__macroGroupForCode(a.code));
      var rb = typeRank(__macroGroupForCode(b.code));
      if (ra !== rb) return ra - rb;
      var ca = String(a.code||"");
      var cb = String(b.code||"");
      if (ca !== cb) return ca.localeCompare(cb);
      return String(a.item||"").localeCompare(String(b.item||""));
    });

    els.movDetDdtCompsTbody.innerHTML = arr.map(function(it){
      var mg = __macroGroupForCode(it.code);
      var tipo = __macroGroupLabel(mg);
      var code = String(it.code || "").trim();
      var item = String(it.item || code).trim();
      var uom = String(it.uom || "").trim();
      var tot = Number(it.total || 0);
      var c = Number(it.cerea || 0);
      var k = Number(it.concamarise || 0);
      var p = Number(it.prisma || 0);
      return '<tr>'
        + '<td data-label="Tipo">'+esc(tipo)+'</td>'
        + '<td data-label="Codice"><span class="kbd">'+esc(code || "—")+'</span></td>'
        + '<td data-label="Articolo">'+esc(item || "—")+'</td>'
        + '<td data-label="Totale" class="qty" style="text-align:right;">'+tot.toLocaleString("it-IT")+'</td>'
        + '<td data-label="Cerea" class="qty" style="text-align:right;">'+c.toLocaleString("it-IT")+'</td>'
        + '<td data-label="Concamarise" class="qty" style="text-align:right;">'+k.toLocaleString("it-IT")+'</td>'
        + '<td data-label="Prisma" class="qty" style="text-align:right;">'+p.toLocaleString("it-IT")+'</td>'
        + '<td data-label="U.M.">'+esc(uom)+'</td>'
        + '</tr>';
    }).join("");
  }

  function __renderProdComponentsTable(comps){
    if (!els.movDetProdCompsTbody) return;
    var arr = Array.isArray(comps) ? comps.slice() : [];
    if (!arr.length){
      els.movDetProdCompsTbody.innerHTML = '<tr><td class="td-muted" colspan="8">Nessun componente scaricato.</td></tr>';
      return;
    }

    // sort: Materie prime -> Imballaggi -> altri, poi codice
    function typeRank(mg){
      if (mg === "materie_prime") return 1;
      if (mg === "imballaggi") return 2;
      return 3;
    }

    arr.sort(function(a,b){
      var ra = typeRank(__macroGroupForCode(a.code));
      var rb = typeRank(__macroGroupForCode(b.code));
      if (ra !== rb) return ra - rb;
      var ca = String(a.code||"");
      var cb = String(b.code||"");
      if (ca !== cb) return ca.localeCompare(cb);
      return String(a.item||"").localeCompare(String(b.item||""));
    });

    els.movDetProdCompsTbody.innerHTML = arr.map(function(it){
      var mg = __macroGroupForCode(it.code);
      var tipo = __macroGroupLabel(mg);
      var code = String(it.code || "").trim();
      var item = String(it.item || code).trim();
      var uom = String(it.uom || "").trim();
      var tot = Number(it.total || 0);
      var c = Number(it.cerea || 0);
      var k = Number(it.concamarise || 0);
      var p = Number(it.prisma || 0);
      return '<tr>'
        + '<td data-label="Tipo">'+esc(tipo)+'</td>'
        + '<td data-label="Codice"><span class="kbd">'+esc(code || "—")+'</span></td>'
        + '<td data-label="Articolo">'+esc(item || "—")+'</td>'
        + '<td data-label="Totale" class="qty" style="text-align:right;">'+tot.toLocaleString("it-IT")+'</td>'
        + '<td data-label="Cerea" class="qty" style="text-align:right;">'+c.toLocaleString("it-IT")+'</td>'
        + '<td data-label="Concamarise" class="qty" style="text-align:right;">'+k.toLocaleString("it-IT")+'</td>'
        + '<td data-label="Prisma" class="qty" style="text-align:right;">'+p.toLocaleString("it-IT")+'</td>'
        + '<td data-label="U.M.">'+esc(uom)+'</td>'
        + '</tr>';
    }).join("");
  }

  function __renderDdtProdPlaceholder(msg){
    try{ if (els.movDetDdtProdWrap) els.movDetDdtProdWrap.style.display = ""; }catch(_){ }
    if (!els.movDetDdtProdTbody) return;
    els.movDetDdtProdTbody.innerHTML = '<tr><td class="td-muted" colspan="5">'+esc(msg || "Seleziona una riga prodotto sopra.")+'</td></tr>';
  }

  function __selectDdtRow(idx){
    idx = (idx == null) ? -1 : Number(idx);
    if (!Number.isFinite(idx) || idx < 0) return;

    if (!__ddtDetailCtx || !Array.isArray(__ddtDetailCtx.rows) || !__ddtDetailCtx.rows[idx]) return;

    __ddtDetailCtx.selectedIdx = idx;

    // highlight
    try{
      if (els.movDetDdtRowsTbody){
        var trs = els.movDetDdtRowsTbody.querySelectorAll('tr.jsMovDetDdtRow');
        trs && trs.forEach && trs.forEach(function(tr){ try{ tr.classList.remove('is-selected'); }catch(_){ } });
        var trSel = els.movDetDdtRowsTbody.querySelector('tr[data-ddt-idx="'+idx+'"]');
        if (trSel) trSel.classList.add('is-selected');
      }
    }catch(_){ }

    var r = __ddtDetailCtx.rows[idx];
    var code = String(r && r.code || "").trim();
    var desc = String(r && (r.desc || r.item || r.articolo) || "").trim();

    var qtyN = (r && r.qty != null && Number.isFinite(Number(r.qty))) ? Number(r.qty) : __parseFraction(r && r.qtyRaw);
    var qLine = (qtyN != null && Number.isFinite(qtyN)) ? qtyN : 0;
    if (qLine <= 0){
      try{ if (els.movDetDdtProdTitle) els.movDetDdtProdTitle.textContent = "Dettaglio prodotto"; }catch(_){ }
      __renderDdtProdPlaceholder("Quantità non valida per questa riga.");
      return;
    }

    try{
      if (els.movDetDdtProdTitle){
        var title = (code ? (code + (desc ? (" — " + desc) : "")) : (desc || "Prodotto"));
        var qlbl = qLine.toLocaleString("it-IT");
        els.movDetDdtProdTitle.textContent = title + " (Q.tà " + qlbl + ")";
      }
    }catch(_){ }

    __renderDdtProdPlaceholder("Calcolo componenti…");

    // calcolo async (best effort)
    (async function(){
      try{
        var ok = await __ensureFinishedProductsCache();
        if (!ok) {
          __renderDdtProdPlaceholder("Non riesco a caricare la distinta base (permessi / rete).");
          return;
        }

        // se nel frattempo hai aperto un altro DDT
        if (!__ddtDetailCtx || __ddtDetailCtx.selectedIdx !== idx) return;

        var fp = __getFpForCode(code);
        if (!fp){
          __renderDdtProdPlaceholder("Prodotto finito non trovato per questo codice.");
          return;
        }

        var comps = __getFpComponents(fp);
        if (!comps || !comps.length){
          __renderDdtProdPlaceholder("Distinta base vuota per questo prodotto.");
          return;
        }

        var out = [];
        for (var i=0;i<comps.length;i++){
          var c = comps[i] || {};
          var cCode = String(c.code || "").trim();
          if (!cCode) continue;
          var per = __compQtyPerUnit(c);
          if (per == null || !Number.isFinite(per) || per <= 0) continue;
          var qty = per * qLine;
          var qtyInt = Math.round(qty);
          if (!qtyInt) continue;
          var item0 = String(c.name || c.articolo || cCode).trim();
          try{
            if (typeof getDisplayNameForCode === "function"){
              var dn = getDisplayNameForCode(cCode, item0 || cCode);
              if (dn) item0 = dn;
            }
          }catch(_){}
          out.push({
            code: cCode,
            item: item0,
            uom: String(c.uom || "").trim(),
            qty: qtyInt,
            mg: __macroGroupForCode(cCode)
          });
        }

        if (!out.length){
          __renderDdtProdPlaceholder("Nessun componente calcolabile (quantità 0). Controlla la distinta base.");
          return;
        }

        // sort
        out.sort(function(a,b){
          var ra = (a.mg === "materie_prime") ? 1 : (a.mg === "imballaggi") ? 2 : 3;
          var rb = (b.mg === "materie_prime") ? 1 : (b.mg === "imballaggi") ? 2 : 3;
          if (ra !== rb) return ra - rb;
          var ca = String(a.code||"");
          var cb = String(b.code||"");
          if (ca !== cb) return ca.localeCompare(cb);
          return String(a.item||"").localeCompare(String(b.item||""));
        });

        if (!els.movDetDdtProdTbody) return;
        try{ if (els.movDetDdtProdWrap) els.movDetDdtProdWrap.style.display = ""; }catch(_){ }

        els.movDetDdtProdTbody.innerHTML = out.map(function(it){
          var tipo = __macroGroupLabel(it.mg);
          return '<tr>'
            + '<td data-label="Tipo">'+esc(tipo)+'</td>'
            + '<td data-label="Codice"><span class="kbd">'+esc(String(it.code||""))+'</span></td>'
            + '<td data-label="Articolo">'+esc(String(it.item||it.code||"—"))+'</td>'
            + '<td data-label="Q.tà" class="qty" style="text-align:right;">'+Number(it.qty||0).toLocaleString("it-IT")+'</td>'
            + '<td data-label="U.M.">'+esc(String(it.uom||""))+'</td>'
            + '</tr>';
        }).join("");

      }catch(e){
        try{ console.warn("DDT per-prodotto calc failed", e); }catch(_){ }
        __renderDdtProdPlaceholder("Errore calcolo dettaglio prodotto.");
      }
    })();
  }

  function openDaneaGroupDetails(g){
    if (!api || !g) return;

    cacheEls();
    try{ __setProdMode(false); }catch(_){ }
    __setDdtMode(true);

    var rows = Array.isArray(g.movements) ? g.movements.slice() : [];
    try{
      rows.sort(function(a,b){
        var wa = __normWh(a && a.warehouse || "");
        var wb = __normWh(b && b.warehouse || "");
        if (wa && wb && wa !== wb) return wa.localeCompare(wb);
        var ca = String(a && a.code || "");
        var cb = String(b && b.code || "");
        if (ca && cb && ca !== cb) return ca.localeCompare(cb);
        var ia = String(a && a.item || "");
        var ib = String(b && b.item || "");
        return ia.localeCompare(ib);
      });
    }catch(_){ }

    // aggiorna ctx
    __ddtDetailCtx.key = String(g.key || "").trim();
    __ddtDetailCtx.group = g;
    __ddtDetailCtx.done = null;
    __ddtDetailCtx.rows = [];
    __ddtDetailCtx.selectedIdx = -1;

    // titolo + sub (prima passata)
    try{
      if (els.movDetTitle) els.movDetTitle.textContent = "Dettaglio DDT (DaneaXML)";
      if (els.movDetSubtitle){
        var whSum = whGroupLabel(g);
        els.movDetSubtitle.textContent = [
          ("DDT " + (g.docNum || g.key || "—")),
          (String(g.date || "").trim() || "—"),
          (whSum || "—"),
          ((g.qty || 0) + " righe")
        ].join(" · ");
      }
    }catch(_){ }

    // campi base (KV)
    __setVal(els.movDetDate, String(g.date || "").trim() || "—");
    __setVal(els.movDetType, "OUT (scarico)");
    __setVal(els.movDetWarehouse, whGroupLabel(g));
    __setVal(els.movDetSource, "DaneaXML");
    __setVal(els.movDetCustomer, "—");
    __setVal(els.movDetCode, String(g.code || "").trim() || "—");
    __setVal(els.movDetItem, "Scarico DDT · " + (g.qty || 0) + " righe");
    __setVal(els.movDetQty, String(g.qty || 0) + " righe");
    __setVal(els.movDetUom, "righe");
    __setVal(els.movDetNote, String(g.note || "").trim() || "—");
    __setVal(els.movDetDocType, "DDT");
    __setVal(els.movDetDocNum, String(g.docNum || "").trim() || "—");
    __setVal(els.movDetDocDateRaw, String(g.docDateRaw || g.date || "").trim() || "—");
    __setVal(els.movDetLineIndex, "—");
    __setVal(els.movDetVat, "—");
    __setVal(els.movDetTriplet, String(g.key || "").trim() || "—");
    __setVal(els.movDetCreatedAt, (api && typeof api.formatDateIT === "function") ? api.formatDateIT(g.createdAt || "") : (String(g.createdAt || "").trim() || "—"));
    __setVal(els.movDetId, String(g.id || "").trim() || "—");

    // RawText nascosto (ora c'è la tabella)
    try{ if (els.movDetRawWrap) els.movDetRawWrap.style.display = "none"; }catch(_){ }

    // bottoni: in DDT non apro doc e non annullo singola riga
    try{ if (els.movDetOpenDoc) els.movDetOpenDoc.style.display = "none"; }catch(_){ }
    try{ if (els.movDetUndo) els.movDetUndo.disabled = true; }catch(_){ }

    // Tabelle
    try{
      if (els.movDetDdtRowsTbody) els.movDetDdtRowsTbody.innerHTML = '<tr><td class="td-muted" colspan="4">Carico dettagli…</td></tr>';
      if (els.movDetDdtCompsTbody) els.movDetDdtCompsTbody.innerHTML = '<tr><td class="td-muted" colspan="8">Carico…</td></tr>';
      if (els.movDetDdtProdWrap) els.movDetDdtProdWrap.style.display = "none";
    }catch(_){ }

    // 1) Scarico componenti (dai movimenti effettivi)
    var compsAgg = __aggComponentsFromMovements(rows);
    __renderDdtComponentsTable(compsAgg);

    // 2) Righe DDT
    (async function(){
      var k = String(g.key || "").trim();
      if (!k) { __renderDdtRows([]); return; }
      // Prova prima da "completati" (contiene anche allocations), poi fallback su cache DDT
      var done = await __fetchDaneaCompletedByKey(k);
      var ddtSrc = done || (await __fetchDaneaCacheByKey(k));
      // se nel frattempo hai aperto un altro DDT
      if (!__ddtDetailCtx || __ddtDetailCtx.key !== k) return;

      if (!ddtSrc){
        __renderDdtRows([]);
        try{ __setVal(els.movDetCustomer, "—"); }catch(_){ }
        return;
      }

      __ddtDetailCtx.done = done || null;
      __ddtDetailCtx.rows = Array.isArray(ddtSrc.rows) ? ddtSrc.rows : [];
      __renderDdtRows(__ddtDetailCtx.rows);

      // aggiorna cliente/subtitle (seconda passata)
      try{
        var cust = String(ddtSrc.customer || "").trim();
        if (cust) __setVal(els.movDetCustomer, cust);
        if (els.movDetSubtitle){
          var whSum = whGroupLabel(g);
          els.movDetSubtitle.textContent = [
            (cust || "—"),
            ("DDT " + (ddtSrc.number || g.docNum || g.key || "—")),
            (String(ddtSrc.date || g.date || "").trim() || "—"),
            (whSum || "—")
          ].join(" · ");
        }
      }catch(_){ }

    })();

    // hint: tradizionale e chiaro
    try{
      if (els.movDetHint) els.movDetHint.textContent = "Questo DDT ha generato uno scarico automatico di componenti (distinta base).";
    }catch(_){ }

    __openDetailModal();
  }



  
  function openDetails(mv){
    if (!api || !mv) return;

    cacheEls();

    // DaneaXML group row
    if (mv && mv.__kind === "danea_ddt") { openDaneaGroupDetails(mv); return; }

    // modal standard: nascondi sezioni DDT
    try{ __setDdtMode(false); }catch(_){ }
    try{ __setProdMode(false); }catch(_){ }

    // Se non abbiamo il modale dedicato, fallback alla modale testuale legacy
    if (!els.modalMovementDetail){
      var lines = [];
      function push(k,v){
        var s = String(v ?? "").trim();
        if (!s) s = "—";
        lines.push(k + ": " + s);
      }
      push("Tipo", (String(mv.type || "").toUpperCase() === "OUT") ? "OUT (scarico)" : "IN (carico)");
      push("Data documento", mv.date);
      push("Creato il", mv.createdAt);
      push("Fornitore", mv.customer);
      push("Codice", mv.code);
      push("Articolo", mv.item);
      push("Q.tà", String(String(mv.qtyRaw || "").trim() || (((api.safeInt ? api.safeInt(mv.qty) : mv.qty) ?? "") + (String(mv.uom||"").trim() ? (" " + String(mv.uom||"").trim()) : ""))));
      push("Sede", whLabel(mv.warehouse || ""));
      push("Fonte", mv.source);
      push("Note", mv.note);
      if (mv.docType || mv.docNum || mv.docDateRaw){
        push("Doc tipo", mv.docType);
        push("Doc n.", mv.docNum);
        push("Doc data (raw)", mv.docDateRaw);
      }
      if (mv.lineIndex != null && String(mv.lineIndex).trim() !== "") push("Riga", mv.lineIndex);
      if (mv.rawText) push("RawText", String(mv.rawText).slice(0, 800) + (String(mv.rawText).length > 800 ? "…" : ""));
      try{ api.openModal("Dettaglio movimento", lines.join("\n")); }catch(_){ }
      return;
    }

    // Doc key (se presente)
    var docKey = "";
    try{ docKey = buildDocKeyFromMovement(mv) || ""; }catch(_){ docKey = ""; }
    __detailCtx.id = String(mv.id || "");
    __detailCtx.docKey = String(docKey || "");
    try{ __detailCtx.kind = ""; __detailCtx.batch = ""; __detailCtx.counts = null; }catch(_){ }

    // Titolo + sub
    try{
      if (els.movDetTitle) els.movDetTitle.textContent = "Dettaglio movimento";
      if (els.movDetSubtitle){
        var d = String(mv.date || "").trim();
        var wh = whLabel(mv.warehouse || "");
        var cust = String(mv.customer || "").trim();
        els.movDetSubtitle.textContent = [cust || "—", (d || "—"), (wh || "—")].join(" · ");
      }
    }catch(_){ }

    // Campi (ordine)
    var typeLbl = (String(mv.type || "").toUpperCase() === "OUT") ? "OUT (scarico)" : "IN (carico)";
    var uom = String(mv.uom || "").trim();
    var qty = (api && typeof api.safeInt === "function") ? api.safeInt(mv.qty) : (Number(mv.qty)||0);
    var qtyRaw = String(mv.qtyRaw || "").trim();
    if (!qtyRaw) qtyRaw = Number(qty).toLocaleString("it-IT") + (uom ? (" " + uom) : "");

    __setVal(els.movDetDate, String(mv.date || "").trim() || "—");
    __setVal(els.movDetType, typeLbl);
    __setVal(els.movDetWarehouse, whLabel(mv.warehouse || ""));
    __setVal(els.movDetSource, String(mv.source || "").trim() || "—");
    __setVal(els.movDetCustomer, String(mv.customer || "").trim() || "—");
    __setVal(els.movDetCode, String(mv.code || "").trim() || "—");
    __setVal(els.movDetItem, String(mv.item || "").trim() || "—");
    __setVal(els.movDetQty, String(qtyRaw || "").trim() || "—");
    __setVal(els.movDetUom, uom || "—");
    __setVal(els.movDetNote, String(mv.note || "").trim() || "—");
    __setVal(els.movDetDocType, String(mv.docType || "").trim() || "—");
    __setVal(els.movDetDocNum, String(mv.docNum || "").trim() || "—");
    __setVal(els.movDetDocDateRaw, String(mv.docDateRaw || "").trim() || "—");
    __setVal(els.movDetLineIndex, (mv.lineIndex != null && String(mv.lineIndex).trim() !== "") ? String(mv.lineIndex) : "—");
    __setVal(els.movDetVat, String(mv.supplierVat || mv.vatNorm || mv.vat || "").trim() || "—");
    __setVal(els.movDetTriplet, String(mv.ddtTripletKey || mv.ddtKey || "").trim() || "—");
    __setVal(els.movDetCreatedAt, (api && typeof api.formatDateIT === "function") ? api.formatDateIT(mv.createdAt) : (String(mv.createdAt || "").trim() || "—"));
    __setVal(els.movDetId, String(mv.id || "").trim() || "—");

    var raw = String(mv.rawText || "").trim();
    __setVal(els.movDetRawText, raw || "");
    try{ if (els.movDetRawWrap) els.movDetRawWrap.style.display = raw ? "" : "none"; }catch(_){ }

    // Bottone documento
    try{
      var show = !!(__detailCtx.docKey && typeof api.openDocDetail === "function");
      if (els.movDetOpenDoc) els.movDetOpenDoc.style.display = show ? "" : "none";
    }catch(_){ }

    // Bottone annulla (richiede API)
    try{
      if (els.movDetUndo) els.movDetUndo.disabled = !(api && typeof api.deleteMovement === "function" && __detailCtx.id);
    }catch(_){ }

    // Produzione PF: mostra elenco componenti scaricati (batch docNum)
    var __isFinished = (String(mv && mv.__collection || "").trim() === "finishedInventoryMovements");
    var __srcLow = String(mv && mv.source || "").trim().toLowerCase();
    var __docTypeU = String(mv && mv.docType || "").trim().toUpperCase();
    var __batch = String(mv && mv.docNum || "").trim();
    var __isProd = !!(
      __batch &&
      (__docTypeU === "PRODUZIONE" || __srcLow === "produzione pf" || __srcLow.indexOf("produzione") >= 0) &&
      (__normWh(mv.warehouse || "") === "prodotti_finiti" || __isFinished)
    );

    // Movimenti PF (collezione finishedInventoryMovements):
    // - di default non permetto annullo singola riga da qui
    // - eccezione: Produzione PF => annullo per batch (carico PF + scarico componenti)
    if (__isFinished && !__isProd){
      try{ if (els.movDetUndo) els.movDetUndo.disabled = true; }catch(_){ }
      try{ if (els.movDetOpenDoc) els.movDetOpenDoc.style.display = "none"; }catch(_){ }
    }

    if (__isProd){
      try{ if (els.movDetTitle) els.movDetTitle.textContent = "Produzione PF"; }catch(_){ }
      try{ __setVal(els.movDetCustomer, "Produzione PF"); }catch(_){ }

      // Sottotitolo più informativo
      try{
        if (els.movDetSubtitle){
          var lab = [String(mv.code||"").trim(), String(mv.item||"").trim()].filter(Boolean).join(" — ");
          var wh = whLabel(mv.warehouse || "");
          els.movDetSubtitle.textContent = [lab || "Prodotto finito", (qtyRaw || "—"), (String(mv.date||"").trim() || "—"), (wh || "—")].join(" · ");
        }
      }catch(_){ }

      // Carico componenti dalla collezione inventarioMovements
      var compsMovs = [];
      try{
        var inv = (api && api.state && Array.isArray(api.state.movements)) ? api.state.movements : [];
        compsMovs = inv.filter(function(x){
          if (!x) return false;
          if (String(x.docNum || "").trim() !== __batch) return false;
          return isPfProductionComponent(x);
        });
      }catch(_){ compsMovs = []; }

      var compsAgg = __aggComponentsFromMovements(compsMovs);
      try{ __setProdMode(true); }catch(_){ }
      __renderProdComponentsTable(compsAgg);

      try{
        if (els.movDetProdHint){
          var n = Array.isArray(compsMovs) ? compsMovs.length : 0;
          els.movDetProdHint.textContent = n ? ("Componenti scaricati: " + n + " righe") : "Componenti non trovati per questa produzione.";
        }
      }catch(_){ }

      // Context per annullo produzione (batch)
      // NOTE: l'annullo deve eliminare:
      //   - carico PF (finishedInventoryMovements)
      //   - scarichi componenti (inventoryMovements)
      var __finCount = 1;
      var __compCount = 0;
      try{
        // conta righe reali che verranno eliminate (usa la stessa logica di deletePfProduction)
        var _invAll = (api && api.state && Array.isArray(api.state.movements)) ? api.state.movements : [];
        var _finAll = (api && api.state && Array.isArray(api.state.finishedMovements)) ? api.state.finishedMovements : [];
        var _isProdAny = function(x){
          try{
            if (!x) return false;
            if (String(x.docNum || "").trim() !== __batch) return false;
            var dt = String(x.docType || "").trim().toUpperCase();
            var src = String(x.source || "").trim().toLowerCase();
            return (dt === "PRODUZIONE") || (src.indexOf("produzione") >= 0);
          }catch(_){ return false; }
        };
        __compCount = _invAll.filter(_isProdAny).length;
        __finCount  = _finAll.filter(_isProdAny).length;
        if (!__finCount) __finCount = 1;
      }catch(_){
        __finCount = 1;
        __compCount = Array.isArray(compsMovs) ? compsMovs.length : 0;
      }

      try{
        __detailCtx.kind = "prod_pf";
        __detailCtx.batch = __batch;
        __detailCtx.counts = { components: __compCount, finished: __finCount };
      }catch(_){ }

      // No doc per produzione
      try{ if (els.movDetOpenDoc) els.movDetOpenDoc.style.display = "none"; }catch(_){ }

      // Annulla movimento (produzione) => abilita solo se API presente
      try{
        if (els.movDetUndo) els.movDetUndo.disabled = !(api && typeof api.deletePfProduction === "function" && __batch);
      }catch(_){ }

      // hint produzione
      try{
        if (els.movDetHint){
          els.movDetHint.textContent = "Questa riga rappresenta una produzione PF. Puoi annullarla con \"Annulla movimento\": verranno rimossi il carico del prodotto finito e gli scarichi dei componenti (ripristino inventario).";
        }
      }catch(_){ }
    } else {
      // hint standard
      try{
        if (els.movDetHint) {
          els.movDetHint.textContent = __isFinished
            ? "Movimento prodotti finiti: annullamento non disponibile da questa schermata."
            : "Annulla movimento = elimina questa riga e ripristina lo stock come prima.";
        }
      }catch(_){ }
    }

    __openDetailModal();
  }


  function bindEvents(){
    var inputs = [els.movSearch, els.movTypeFilter, els.movWhFilter, els.movSort, els.movFrom, els.movTo];
    inputs.forEach(function(el){
      if (!el) return;
      el.addEventListener("input", render);
      el.addEventListener("change", render);
    });

    if (els.btnMovExport){
      els.btnMovExport.addEventListener("click", function(){
        try{
          api.exportMovementsCSV();
          api.showToast && api.showToast("CSV movimenti scaricato");
        }catch(e){
          try{ api.openModal("Export fallito", String(e && (e.message || e) || e)); }catch(_){}
        }
      });
    }

    if (els.movementsAllTbody){
      els.movementsAllTbody.addEventListener("click", function(e){
        var btnDanea = e.target && e.target.closest ? e.target.closest("button.jsOpenDaneaDdt") : null;
        if (btnDanea){
          e.preventDefault(); e.stopPropagation();
          var k0 = btnDanea.getAttribute("data-daneakey") || "";
          var g0 = getDaneaGroupByKey(k0);
          if (g0) openDaneaGroupDetails(g0);
          return;
        }

        var btn = e.target && e.target.closest ? e.target.closest("button.jsOpenDoc") : null;
        if (btn){
          e.preventDefault(); e.stopPropagation();
          var id = btn.getAttribute("data-mvid") || "";
          var mv = (getAllMovements().find(function(x){ return String(x && x.id || "") === String(id); })) || null;
          if (!mv) return;
          var key = buildDocKeyFromMovement(mv);
          if (key && typeof api.openDocDetail === "function") {
            api.openDocDetail(key);
            return;
          }
          // fallback: show details
          openDetails(mv);
          return;
        }

        if (typeof __shouldIgnoreDelegatedClick === "function" && __shouldIgnoreDelegatedClick(e, "tr[data-mvid]")) return;

        var tr = e.target && e.target.closest ? e.target.closest("tr[data-mvid]") : null;
        if (!tr) return;

        // DaneaXML group row
        var kind = String(tr.getAttribute("data-kind") || "").trim().toLowerCase();
        if (kind === "danea"){
          var k1 = tr.getAttribute("data-daneakey") || "";
          var g1 = getDaneaGroupByKey(k1);
          if (g1) openDaneaGroupDetails(g1);
          return;
        }

        var id2 = tr.getAttribute("data-mvid") || "";
        var mv2 = (getAllMovements().find(function(x){ return String(x && x.id || "") === String(id2); })) || null;
        if (mv2) openDetails(mv2);
      });
    }
    // Detail modal controls (bind once)
    try{
      cacheEls();
      if (els.modalMovementDetail && !(els.modalMovementDetail.dataset && els.modalMovementDetail.dataset.bound === "1")){
        if (els.modalMovementDetail.dataset) els.modalMovementDetail.dataset.bound = "1";

        // click fuori = chiudi
        els.modalMovementDetail.addEventListener("click", function(ev){
          if (typeof __isSafeBackdropClick === "function" ? __isSafeBackdropClick(ev, els.modalMovementDetail) : (ev && ev.target === els.modalMovementDetail)) __closeDetailModal();
        });

        if (els.movDetClose) els.movDetClose.addEventListener("click", function(e){ try{ e.preventDefault(); e.stopPropagation(); }catch(_){}
          __closeDetailModal();
        });
        if (els.movDetDone) els.movDetDone.addEventListener("click", function(e){ try{ e.preventDefault(); e.stopPropagation(); }catch(_){}
          __closeDetailModal();
        });

        // Click su riga prodotto (DDT) => dettaglio componenti per quel prodotto
        try{
          if (els.movDetDdtRowsTbody && !(els.movDetDdtRowsTbody.dataset && els.movDetDdtRowsTbody.dataset.bound === "1")){
            if (els.movDetDdtRowsTbody.dataset) els.movDetDdtRowsTbody.dataset.bound = "1";
            els.movDetDdtRowsTbody.addEventListener("click", function(ev){
              var tr = ev && ev.target && ev.target.closest ? ev.target.closest("tr[data-ddt-idx]") : null;
              if (!tr) return;
              try{ ev.preventDefault(); ev.stopPropagation(); }catch(_){ }
              var idx = parseInt(tr.getAttribute("data-ddt-idx") || "", 10);
              if (!Number.isFinite(idx)) return;
              try{ __selectDdtRow(idx); }catch(_){ }
            });
          }
        }catch(_){ }


        if (els.movDetOpenDoc) els.movDetOpenDoc.addEventListener("click", function(e){
          try{ e.preventDefault(); e.stopPropagation(); }catch(_){}
          if (!api || typeof api.openDocDetail !== "function") return;
          var k = String(__detailCtx.docKey || "").trim();
          if (!k) return;
          try{ api.openDocDetail(k); }catch(_){}
          __closeDetailModal();
        });

                if (els.movDetUndo) els.movDetUndo.addEventListener("click", async function(e){
                  try{ e.preventDefault(); e.stopPropagation(); }catch(_){}

                  // Produzione PF (batch): elimina carico PF + scarico componenti
                  var kind = String((__detailCtx && __detailCtx.kind) || "").trim();
                  if (kind === "prod_pf"){
                    if (!api || typeof api.deletePfProduction !== "function") {
                      try{ api && api.openModal && api.openModal("Operazione non disponibile", "Per annullare una produzione PF serve l'API deletePfProduction."); }catch(_){}
                      return;
                    }

                    var batch = String(__detailCtx.batch || "").trim();
                    if (!batch) return;

                    var counts = (__detailCtx && __detailCtx.counts) ? __detailCtx.counts : {};
                    var nComp = Number(counts.components || 0) || 0;
                    var nFin  = Number(counts.finished || 1) || 1;

                    var msgP = "Annullare questa produzione PF?\n\n"
                      + ("Verranno eliminati: " + nFin + " carico PF + " + nComp + " scarichi componenti.\n")
                      + "L'inventario verrà ripristinato.";
                    var okP = confirm(msgP);
                    if (!okP) return;

                    try{ els.movDetUndo.disabled = true; }catch(_){}
                    try{ await api.deletePfProduction(batch); }catch(err){
                      try{ api.openModal && api.openModal("Errore", String(err && (err.message || err) || err)); }catch(_){}
                      try{ els.movDetUndo.disabled = false; }catch(_){}
                      return;
                    }

                    try{ api.showToast && api.showToast("Produzione PF annullata"); }catch(_){}
                    __closeDetailModal();
                    return;
                  }

                  // Movimento standard
                  if (!api || typeof api.deleteMovement !== "function") {
                    try{ api && api.openModal && api.openModal("Operazione non disponibile", "Per annullare un movimento serve l'API deleteMovement."); }catch(_){}
                    return;
                  }
                  var id = String(__detailCtx.id || "").trim();
                  if (!id) return;

                  var ok = confirm("Annullare questo movimento?\n\nVerrà eliminata questa riga e lo stock tornerà come prima.");
                  if (!ok) return;

                  try{ els.movDetUndo.disabled = true; }catch(_){}
                  try{ await api.deleteMovement(id); }catch(err){
                    try{ api.openModal && api.openModal("Errore", String(err && (err.message || err) || err)); }catch(_){}
                    try{ els.movDetUndo.disabled = false; }catch(_){}
                    return;
                  }

                  try{ api.showToast && api.showToast("Movimento annullato"); }catch(_){}
                  __closeDetailModal();
                });
      }
    }catch(_){}

  }

  function cacheEls(){
    els.viewMovements = $("viewMovements");
    els.movSearch = $("movSearch");
    els.movTypeFilter = $("movTypeFilter");
    els.movWhFilter = $("movWhFilter");
    els.movSort = $("movSort");
    els.movFrom = $("movFrom");
    els.movTo = $("movTo");
    els.btnMovExport = $("btnMovExport");
    els.pillMovementsCount = $("pillMovementsCount");
    els.movementsAllTbody = $("movementsAllTbody");
    els.movementsMeta = $("movementsMeta");

    // Dettaglio movimento (modal)
    els.modalMovementDetail = $("modalMovementDetail");
    els.movDetTitle = $("movDetTitle");
    els.movDetSubtitle = $("movDetSubtitle");
    els.movDetClose = $("movDetClose");
    els.movDetDone = $("movDetDone");
    els.movDetOpenDoc = $("movDetOpenDoc");
    els.movDetUndo = $("movDetUndo");

    els.movDetDate = $("movDetDate");
    els.movDetType = $("movDetType");
    els.movDetWarehouse = $("movDetWarehouse");
    els.movDetSource = $("movDetSource");
    els.movDetCustomer = $("movDetCustomer");
    els.movDetCode = $("movDetCode");
    els.movDetItem = $("movDetItem");
    els.movDetQty = $("movDetQty");
    els.movDetUom = $("movDetUom");
    els.movDetNote = $("movDetNote");
    els.movDetDocType = $("movDetDocType");
    els.movDetDocNum = $("movDetDocNum");
    els.movDetDocDateRaw = $("movDetDocDateRaw");
    els.movDetLineIndex = $("movDetLineIndex");
    els.movDetVat = $("movDetVat");
    els.movDetTriplet = $("movDetTriplet");
    els.movDetCreatedAt = $("movDetCreatedAt");
    els.movDetId = $("movDetId");
    els.movDetRawText = $("movDetRawText");

    // DDT (DaneaXML) dettaglio ordinato
    els.movDetRawWrap = $("movDetRawWrap");
    els.movDetKvGrid = $("movDetKvGrid");
    els.movDetDdtWrap = $("movDetDdtWrap");
    els.movDetDdtRowsTbody = $("movDetDdtRowsTbody");
    els.movDetDdtCompsTbody = $("movDetDdtCompsTbody");
    els.movDetDdtProdWrap = $("movDetDdtProdWrap");
    els.movDetDdtProdTitle = $("movDetDdtProdTitle");
    els.movDetDdtProdTbody = $("movDetDdtProdTbody");

    // Produzione PF (componenti scaricati)
    els.movDetProdWrap = $("movDetProdWrap");
    els.movDetProdCompsTbody = $("movDetProdCompsTbody");
    els.movDetProdHint = $("movDetProdHint");

  }

  function render(){
    if (!api) return;

    cacheEls();

    // Se la vista non esiste, stop
    if (!els.viewMovements) return;

    var all = getAllMovements();
    var total = all.length;

    // se la pagina non è aperta, aggiorna solo il contatore (evita lavoro)
    if (!els.viewMovements.classList.contains("active")){
      try{
        if (els.pillMovementsCount) els.pillMovementsCount.textContent = String(total);
      }catch(_){}
      return;
    }

    var ui = buildUiRows(all);
    var totalRows = ui.length;

    var filtered = applyFilters(ui);
    applySort(filtered);
    renderTable(filtered, totalRows);
  }

  function refresh(){
    try{
      // default: apri sui più recenti
      cacheEls();
      if (els.movSort && !els.movSort.value) els.movSort.value = "createdAtDesc";
    }catch(_){}
    render();
  }

  function init(_api){
    api = _api || (window && window.HubInv) || null;
    if (!api) return;
    cacheEls();
    bindEvents();
    // prima render
    render();
  }

  // Public hook used by main module
  window.HubMovements = {
    init: init,
    render: render,
    refresh: refresh
  };

  // Wait for app
  window.addEventListener("HubInvReady", function(ev){
    try{ init(ev && ev.detail); }catch(_){}
  });

  // If already there (hot reload)
  if (window.HubInv){
    try{ init(window.HubInv); }catch(_){}
  }
})();


;
