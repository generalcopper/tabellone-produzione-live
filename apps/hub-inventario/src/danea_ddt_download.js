/* ===== danea_ddt_download.js ===== */
/* Scarica flussi DDT (Easyfatt-Xml/Danea) + verifica distinta base + scarico automatico componenti */
(function(){
  "use strict";

  const LS_URL = "hubinv_danea_xml_url";
  const LS_AUTO_DISCH = "hubinv_danea_auto_discharge"; // 1=on, 0=off (scarico su 'Completa')
  const LS_AUTO_MODE = "hubinv_danea_auto_mode"; // 1=auto, 0=manual (scarica automaticamente i DDT verdi)
  // Default endpoint (Cloud Run proxy). If you deploy a new service, update this.
  const DEFAULT_XML_URL_BASE = "https://hub-danea-source-537555699968.europe-west8.run.app";

  const S = {
    xmlUrl: "",
    autoDischarge: true,
    autoMode: false,
    autoModeTimer: null,
    autoModeLastRun: 0,
    lastXmlHash: "",
    lastFetchedAt: "",
    ddts: [],             // from XML (solo per sync, NON per UI)
    lastParsedCount: 0,
    lastSyncError: "",
    tab: "verify",        // verify | done
    selectedKey: "",
    selected: null,
    completed: [],        // from Firestore (scaricati)
    completedMap: new Map(),
    cache: [],            // from Firestore (DDT persistenti)
    cacheMap: new Map(),
    cacheReady: false,
    finished: [],         // finishedProducts snapshot
    fpByCode: new Map(),  // codeLower -> fp
    fpCats: [],
    fpCatByKey: new Map(),
    timer: null,
    busy: false,
    hub: null,
    pendingParsed: null,  // buffer RAM (solo finché Firestore non è pronto)
    resyncQueue: new Map(),
    resyncInFlight: new Set(),
    resyncFail: new Map(),
    resyncTimer: null,
    agentiFpCodes: { all: [], verify: [], updatedAt: 0 },
    unsub: { completed:null, finished:null, cache:null, fpcats:null }
  };

  function $(id){ return document.getElementById(id); }

  function esc(s){
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  }
  function escAttr(s){ return esc(s).replace(/\n/g, " "); }

  function norm(s){ return String(s ?? "").trim().toLowerCase(); }

  function __readAutoFromLS(){
    try{
      const v = String(localStorage.getItem(LS_AUTO_DISCH) || "").trim().toLowerCase();
      if (!v) return true; // default ON
      if (v === "0" || v === "false" || v === "off" || v === "no") return false;
      return true;
    }catch(_){ return true; }
  }

  function __writeAutoToLS(on){
    try{ localStorage.setItem(LS_AUTO_DISCH, on ? "1" : "0"); }catch(_){ }
  }

  // ===== AUTO MODE (switch) — scarica automaticamente i DDT verdi che arrivano =====
  function __readAutoModeFromLS(){
    try{
      const v = String(localStorage.getItem(LS_AUTO_MODE) || "").trim().toLowerCase();
      if (!v) return false; // default: MANUALE
      if (v === "1" || v === "true" || v === "on" || v === "yes") return true;
      return false;
    }catch(_){ return false; }
  }

  function __writeAutoModeToLS(on){
    try{ localStorage.setItem(LS_AUTO_MODE, on ? "1" : "0"); }catch(_){ }
  }

  function __ensureAutoModeCss(){
    try{
      if (document.getElementById("daneaAutoModeCss")) return;
      const st = document.createElement("style");
      st.id = "daneaAutoModeCss";
      st.textContent = `
/* Danea — Auto mode switch (iOS-ish) */
.daneaAutoCtl{ display:inline-flex; align-items:center; gap:8px; height:36px; padding:0 10px; border-radius:999px; border:1px solid rgba(0,0,0,.12); background:rgba(0,0,0,.02); user-select:none; }
.daneaAutoCtl.is-on{ border-color: rgba(37,185,79,.35); background: rgba(37,185,79,.12); }
.daneaAutoCtl.is-running{ border-color: rgba(10,132,255,.28); background: rgba(10,132,255,.10); }
.daneaAutoLbl{ font-size:12px; font-weight:950; letter-spacing:.02em; color: rgba(0,0,0,.86); white-space:nowrap; }
.iosSwitch{ position:relative; width:44px; height:24px; display:inline-block; flex:0 0 auto; }
.iosSwitch input{ position:absolute; opacity:0; width:0; height:0; }
.iosSwitch .iosSlider{ position:absolute; inset:0; border-radius:999px; background: rgba(0,0,0,.22); transition: background .18s ease; }
.iosSwitch .iosSlider::before{ content:""; position:absolute; width:20px; height:20px; left:2px; top:2px; border-radius:50%; background:#fff; box-shadow:0 2px 8px rgba(0,0,0,.18); transition: transform .18s ease; }
.iosSwitch input:checked + .iosSlider{ background: rgba(37,185,79,.72); }
.iosSwitch input:checked + .iosSlider::before{ transform: translateX(20px); }
`;
      document.head.appendChild(st);
    }catch(_){ }
  }

  function __syncAutoModeUi(tmpLabel){
    const ctl = $("daneaAutoCtl");
    const lbl = $("daneaAutoLbl");
    const sw  = $("daneaAutoSwitch");
    const on = !!S.autoMode;

    try{ __ensureAutoModeCss(); }catch(_){ }

    if (sw){
      try{ sw.checked = on; }catch(_){ }
    }
    if (ctl){
      try{ ctl.classList.toggle("is-on", on); }catch(_){ }
      try{ ctl.classList.toggle("is-off", !on); }catch(_){ }
    }
    if (lbl){
      try{ lbl.textContent = tmpLabel ? String(tmpLabel) : (on ? "AUTO" : "MANUALE"); }catch(_){ }
    }
  }

  function __autoModeSetRunning(running){
    const ctl = $("daneaAutoCtl");
    if (!ctl) return;
    try{ ctl.classList.toggle("is-running", !!running); }catch(_){ }
  }

  function setAutoMode(on){
    S.autoMode = !!on;
    __writeAutoModeToLS(S.autoMode);
    __syncAutoModeUi();
    try{ window.HubInv?.renderHomeDaneaCockpit?.(); }catch(_){ }

    // stop timers
    try{ if (!S.autoMode && S.autoModeTimer) { clearTimeout(S.autoModeTimer); S.autoModeTimer = null; } }catch(_){ }

    // se accendo: prova subito a scaricare i verdi (best-effort)
    if (S.autoMode){
      try{ maybeAutoModeTick("toggleOn"); }catch(_){ }
    }
  }

  function scheduleAutoModeTick(delayMs){
    if (!S.autoMode) return;
    let d = Number(delayMs);
    if (!Number.isFinite(d) || d < 0) d = 900;
    d = Math.max(250, Math.min(60000, d));
    try{ if (S.autoModeTimer) clearTimeout(S.autoModeTimer); }catch(_){ }
    S.autoModeTimer = setTimeout(() => {
      S.autoModeTimer = null;
      autoModeTick().catch(()=>{});
    }, d);
  }

  function maybeAutoModeTick(reason){
    if (!S.autoMode) return;
    // piccolo debounce (evita loop troppo aggressivi)
    const now = Date.now();
    if (now - (S.autoModeLastRun || 0) < 500) {
      scheduleAutoModeTick(1200);
      return;
    }
    scheduleAutoModeTick(700);
  }

  async function autoModeTick(){
    if (!S.autoMode) { __syncAutoModeUi(); return; }
    if (S.busy) { scheduleAutoModeTick(1500); return; }
    if (!S.cacheReady) { scheduleAutoModeTick(1500); return; }

    // serve la configurazione prodotti finiti per sapere se un DDT è verde
    try{
      if (!(S.fpByCode instanceof Map) || S.fpByCode.size === 0){
        scheduleAutoModeTick(2000);
        return;
      }
    }catch(_){ scheduleAutoModeTick(2000); return; }

    cacheCompletedMap();

    const baseVerify = (S.cache || []);
    const verifyList = baseVerify.filter(d => d && d.key && !S.completedMap.has(d.key));
    const green = verifyList.filter(d => { try{ return !!ddtStatus(d).ok; }catch(_){ return false; } });

    if (!green.length){
      __syncAutoModeUi();
      return;
    }

    // run
    S.autoModeLastRun = Date.now();
    __autoModeSetRunning(true);
    __syncAutoModeUi(`AUTO ${green.length}`);

    try{
      await dischargeAllGreenDdts({ silent: true, fromAuto: true });
    }catch(e){
      try{ console.warn("autoModeTick discharge failed", e); }catch(_){ }
      try{ window.HubInv?.showToast?.("Auto-scarico DDT: errore", "err"); }catch(_){ }
    }finally{
      __autoModeSetRunning(false);
      __syncAutoModeUi();
      if (S.autoMode) scheduleAutoModeTick(2500);
    }
  }

  function __initAutoMode(){
    try{ __ensureAutoModeCss(); }catch(_){ }
    try{ S.autoMode = __readAutoModeFromLS(); }catch(_){ S.autoMode = false; }
    __syncAutoModeUi();
    if (S.autoMode){
      try{ maybeAutoModeTick("init"); }catch(_){ }
    }
  }

  function __bindAutoModeSwitch(){
    const sw = $("daneaAutoSwitch");
    if (!sw) return;
    if (sw.dataset && sw.dataset.bound === "1") return;
    try{ if (sw.dataset) sw.dataset.bound = "1"; }catch(_){ }

    try{ sw.addEventListener("change", () => { try{ setAutoMode(!!sw.checked); }catch(_){ } }); }catch(_){ }

    // click sul testo = toggle (più comodo)
    try{
      const lbl = $("daneaAutoLbl");
      if (lbl && !(lbl.dataset && lbl.dataset.bound === "1")){
        if (lbl.dataset) lbl.dataset.bound = "1";
        lbl.style.cursor = "pointer";
        lbl.addEventListener("click", () => {
          try{ sw.checked = !sw.checked; }catch(_){ }
          try{ setAutoMode(!!sw.checked); }catch(_){ }
        });
      }
    }catch(_){ }

    // init state
    __initAutoMode();
  }

  function __autoModeKick(reason){
    if (!S.autoMode) return;
    try{ maybeAutoModeTick(reason || "kick"); }catch(_){ }
  }

  function __syncAutoToggleUi(){
    const btn = $("btnDaneaAutoToggle");
    const on = !!S.autoDischarge;

    if (btn){
      try{ btn.setAttribute("aria-pressed", on ? "true" : "false"); }catch(_){ }
      try{ btn.textContent = on ? "Scarica DDT verdi" : "Scarica DDT verdi (scarico OFF)"; }catch(_){ }
      try{
        // Colori: verde = ON, grigio = OFF (override anche se in overlay i bottoni sono blu)
        if (on){
          btn.style.setProperty("background", "rgba(37,185,79,.14)", "important");
          btn.style.setProperty("border-color", "rgba(37,185,79,.35)", "important");
          btn.style.setProperty("color", "rgba(0,70,20,.92)", "important");
        } else {
          btn.style.setProperty("background", "rgba(0,0,0,.06)", "important");
          btn.style.setProperty("border-color", "rgba(0,0,0,.12)", "important");
          btn.style.setProperty("color", "rgba(0,0,0,.84)", "important");
        }
      }catch(_){ }
    }

    const btnSend = $("btnDaneaSend");
    if (btnSend){
      try{ btnSend.textContent = on ? "Completa (scarica)" : "Completa (senza scarico)"; }catch(_){ }
    }
  }

  function setAutoDischarge(on){
    S.autoDischarge = !!on;
    __writeAutoToLS(S.autoDischarge);
    __syncAutoToggleUi();
    // se dettaglio aperto, aggiorna footer + stato bottone
    try{
      const wrap = $("daneaDetailWrap");
      if (S.selected && wrap && wrap.style.display !== "none"){
        renderDetail(S.selected, S.tab === "done" ? "done" : "verify");
      }
    }catch(_){ }
  }

  function hashStr(str){
    // fast non-crypto hash (deterministico)
    const s = String(str || "");
    let h = 2166136261;
    for (let i=0;i<s.length;i++){
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return String((h>>>0));
  }

  function getHub(){
    try{ return globalThis.__HUB || null; }catch(_){ return null; }
  }

  function getText(el, sel){
    try{
      const n = el.querySelector(sel);
      return n ? String(n.textContent || "").trim() : "";
    }catch(_){ return ""; }
  }

  function parseEasyfattXml(xmlText){
    const text = String(xmlText || "").trim();
    if (!text) return [];

    // Parse numeri: supporta sia formato IT (1.234,56) che formato Easyfatt (1234.56)
    function __numIT(v){
      let s = String(v ?? "").trim();
      if (!s) return null;
      s = s.replace(/\s+/g, "");
      s = s.replace(/[^0-9,\.-]/g, "");
      if (!s) return null;
      if (s.includes(",") && s.includes(".")) {
        // assume "." migliaia e "," decimali
        s = s.replace(/\./g, "").replace(",", ".");
      } else if (s.includes(",")) {
        // assume "," decimale
        s = s.replace(",", ".");
      }
      const n = Number(s);
      return Number.isFinite(n) ? n : null;
    }

    function __numFrom(node, tags){
      const list = Array.isArray(tags) ? tags : [];
      for (let i=0; i<list.length; i++){
        const t = String(list[i] || "").trim();
        if (!t) continue;
        const raw = getText(node, t);
        const n = __numIT(raw);
        if (n != null && Number.isFinite(n)) return n;
      }
      return null;
    }

    function __vatPercFromVatCode(rowNode){
      try{
        const el = rowNode ? rowNode.querySelector("VatCode") : null;
        if (!el) return null;
        // Easyfatt: <VatCode Perc="22" ...>22</VatCode>
        let raw = String(el.getAttribute("Perc") || el.getAttribute("perc") || "").trim();
        let n = __numIT(raw);
        if (n != null && Number.isFinite(n)) return n;
        raw = String(el.textContent || "").trim();
        n = __numIT(raw);
        if (n != null && Number.isFinite(n)) return n;
      }catch(_){ }
      return null;
    }

    function __discountMul(raw){
      const s = String(raw || "").trim();
      if (!s) return 1;
      let mul = 1;
      const re = /(-?\d+(?:[\.,]\d+)?)\s*%/g;
      let m;
      while ((m = re.exec(s))){
        const p = __numIT(m[1]);
        if (p == null || !Number.isFinite(p)) continue;
        mul *= (1 - (p/100));
      }
      if (!Number.isFinite(mul)) return 1;
      return mul;
    }

    function __round4(v){
      const n = Number(v);
      if (!Number.isFinite(n)) return null;
      return Math.round(n * 10000) / 10000;
    }

    const dom = new DOMParser().parseFromString(text, "text/xml");
    const perr = dom.querySelector("parsererror");
    if (perr) throw new Error("XML non valido (parsererror)");

    // Supporta: <EasyfattDocuments><Documents><Document>...
    const docs = Array.from(dom.querySelectorAll("EasyfattDocuments > Documents > Document, Documents > Document"));
    const out = [];

    for (const d of docs){
      const type = getText(d, "DocumentType");
      // D = DDT (Documento di trasporto)
      if (type && String(type).trim().toUpperCase() !== "D") continue;

      const date = getText(d, "Date");     // YYYY-MM-DD
      const number = getText(d, "Number"); // numerico
      const customer = getText(d, "CustomerName") || getText(d, "Customer") || getText(d, "DeliveryName") || "";
      const warehouse = getText(d, "Warehouse") || getText(d, "Magazzino") || "";

      if (!date || !number) continue;
      const key = `${String(number).trim()}__${String(date).trim()}`;

      const rows = Array.from(d.querySelectorAll("Rows > Row")).map((r, idx) => {
        const code = getText(r, "Code");
        const desc = getText(r, "Description");
        const qtyRaw = getText(r, "Qty");
        const umRaw = getText(r, "Um") || getText(r, "UM") || getText(r, "Uom") || getText(r, "Unit") || "";

        const discountsRaw = getText(r, "Discounts") || getText(r, "Discount") || "";
        const discMul = __discountMul(discountsRaw);

        // Importi (best-effort): unitari
        let unitNet = __numFrom(r, [
          "UnitNetPrice","UnitPriceNet","NetUnitPrice",
          "UnitPrice","Price","NetPrice","PriceNet","PriceNoVat"
        ]);
        let unitGross = __numFrom(r, [
          "UnitPriceWithVat","UnitGrossPrice","GrossUnitPrice","PriceWithVat"
        ]);

        // IVA: percentuale (supporto Easyfatt <VatCode Perc="...")
        let vatPerc = __numFrom(r, [
          "VatPerc","VatPercent","VatRate","VatPercentage",
          "IvaPerc","IvaPercent","IvaRate","TaxPercent"
        ]);
        if (vatPerc == null) vatPerc = __vatPercFromVatCode(r);

        // Totali riga (se presenti)
        let net = __numFrom(r, [
          "TotalNet","TotalNoVat","NetAmount","TaxableAmount","Taxable",
          "RowNet","Net","LineNet","AmountNet",
          "TotalWithoutTax","TotalWithoutVat"
        ]);
        let vat = __numFrom(r, [
          "VatAmount","VATAmount","IvaAmount",
          "TaxAmount","TotalVat","VatTotal"
        ]);
        let gross = __numFrom(r, [
          "TotalWithVat","TotalGross","GrossAmount","RowTotalWithVat",
          "Gross","AmountWithVat","TotalAmount"
        ]);

        let qty = null;
        if (qtyRaw){
          const n = __numIT(qtyRaw);
          if (n != null && Number.isFinite(n)) qty = n;
        }

        // Derivazioni (best-effort)
        const qLine = (qty != null && Number.isFinite(Number(qty))) ? Number(qty) : null;

        const netFromXml = (net != null);
        const grossFromXml = (gross != null);

        // Sconti: in Easyfatt spesso hai Price + Discounts (senza Totals)
        if (!netFromXml && unitNet != null && discMul !== 1) unitNet = unitNet * discMul;
        if (!grossFromXml && unitGross != null && discMul !== 1) unitGross = unitGross * discMul;

        if (net == null && unitNet != null && qLine != null) net = unitNet * qLine;
        if (gross == null && unitGross != null && qLine != null) gross = unitGross * qLine;

        if (vat == null && net != null && vatPerc != null) vat = net * (vatPerc / 100);
        if (gross == null && net != null && vat != null) gross = net + vat;

        if (net == null && gross != null && vat != null) net = gross - vat;
        if (vat == null && gross != null && net != null) vat = gross - net;

        if (vatPerc == null && net != null && vat != null && net !== 0) vatPerc = (vat / net) * 100;

        // fallback: gross + vatPerc
        if (net == null && gross != null && vatPerc != null && (1 + (vatPerc/100)) !== 0){
          net = gross / (1 + (vatPerc/100));
          if (vat == null && net != null) vat = gross - net;
        }
        if (gross == null && net != null && vatPerc != null) gross = net * (1 + (vatPerc/100));

        return {
          idx,
          code: String(code || "").trim(),
          desc: String(desc || "").trim(),
          qtyRaw: String(qtyRaw || "").trim(),
          qty: (qty == null) ? null : qty,
          uom: String(umRaw || "").trim(),

          // fatturato (best-effort)
          unitNet: (unitNet == null) ? null : __round4(unitNet),
          unitGross: (unitGross == null) ? null : __round4(unitGross),
          vatPerc: (vatPerc == null) ? null : __round4(vatPerc),
          net: (net == null) ? null : __round4(net),
          vat: (vat == null) ? null : __round4(vat),
          gross: (gross == null) ? null : __round4(gross)
        };
      }).filter(r => {
        // PATCH (Scarica flussi DDT): non ignorare righe merce senza codice.
        // Se nel DDT arrivano righe con quantità ma senza <Code>, devono bloccare il completamento
        // (altrimenti il documento risulta "OK" perché quelle righe venivano filtrate via).
        const code = String(r && r.code || "").trim();
        const qtyNum = (r && r.qty != null && Number.isFinite(Number(r.qty))) ? Number(r.qty) : null;
        const hasQty = (qtyNum != null && qtyNum !== 0);
        const hasQtyRaw = !!String(r && r.qtyRaw || "").trim();

        // Scarta solo le righe "note" (senza codice e senza quantità). Le righe merce senza codice restano,
        // così diventano rosse e impediscono il completamento/scarico.
        if (!code && !hasQty && !hasQtyRaw) return false;

        // quantità esplicita 0 → inutile
        if (qtyNum != null && qtyNum === 0) return false;

        const m = `${code} ${String(r && r.desc || "")}`.toLowerCase().replace(/\s+/g, " ").trim();
        if (m.includes("rif. conferma ordine") || m.includes("rif conferma ordine")) return false;
        return true;
      });

      // Totali da righe
      const tot = rows.reduce((acc, r) => {
        const n = (r && r.net != null) ? Number(r.net) : 0;
        const v = (r && r.vat != null) ? Number(r.vat) : 0;
        const g = (r && r.gross != null) ? Number(r.gross) : (n + v);
        acc.net += (Number.isFinite(n) ? n : 0);
        acc.vat += (Number.isFinite(v) ? v : 0);
        acc.gross += (Number.isFinite(g) ? g : 0);
        return acc;
      }, { net: 0, vat: 0, gross: 0 });

      // Totali testata (Easyfatt)
      const headNet = __numFrom(d, [
        "TotalWithoutTax","TotalWithoutVat","TotalNet","TotalNoVat","TotalTaxable","TaxableAmount"
      ]);
      const headVat = __numFrom(d, [
        "VatAmount","TotalVat","VatTotal","TotalVatAmount","VATAmount","IvaAmount"
      ]);
      const headGross = __numFrom(d, [
        "TotalWithVat","TotalAmount","TotalGross","GrossTotal","GrandTotal","Total"
      ]);

      let netTotal = (headNet != null) ? headNet : tot.net;
      let vatTotal = (headVat != null) ? headVat : null;
      let grossTotal = (headGross != null) ? headGross : null;

      if (grossTotal == null){
        if (netTotal != null && vatTotal != null) grossTotal = netTotal + vatTotal;
        else grossTotal = tot.gross;
      }
      if (vatTotal == null){
        if (grossTotal != null && netTotal != null) vatTotal = grossTotal - netTotal;
        else vatTotal = tot.vat;
      }
      if (netTotal == null){
        if (grossTotal != null && vatTotal != null) netTotal = grossTotal - vatTotal;
        else netTotal = tot.net;
      }

      netTotal = __round4(netTotal);
      if (netTotal == null) netTotal = 0;
      vatTotal = __round4(vatTotal);
      if (vatTotal == null) vatTotal = 0;
      grossTotal = __round4(grossTotal);
      if (grossTotal == null) grossTotal = __round4(netTotal + vatTotal) || 0;

      // anti rumore floating
      if (vatTotal < 0 && vatTotal > -0.02) vatTotal = 0;
      if (netTotal < 0 && netTotal > -0.02) netTotal = 0;
      if (grossTotal < 0 && grossTotal > -0.02) grossTotal = 0;

      const rowsSig = rows.map(x => [
        x.code, x.desc, x.qty, x.uom,
        x.unitNet, x.unitGross, x.vatPerc,
        x.net, x.vat, x.gross
      ]);

      const hash = hashStr(JSON.stringify([String(warehouse || "").trim(), rowsSig]));

      out.push({
        key,
        date: String(date).trim(),
        number: String(number).trim(),
        customer: String(customer || "").trim(),
        warehouse: String(warehouse || "").trim(),
        rows,
        netTotal: Number(netTotal || 0),
        vatTotal: Number(vatTotal || 0),
        grossTotal: Number(grossTotal || 0),
        currency: "EUR",
        hash
      });
    }

    // latest first
    out.sort((a,b) => String(b.date || "").localeCompare(String(a.date || "")) || String(b.number||"").localeCompare(String(a.number||"")));
    return out;
  }

  function normalizeWarehouse(v){
    const s = norm(v);
    if (s.includes("conca")) return "concamarise";
    return "cerea";
  }

  function normalizeDaneaXmlUrl(u){
    u = String(u || "").trim();
    if (!u) return "";
    try{
      // add scheme if user pasted only hostname
      if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(u) && /^[\w.-]+\.[\w.-]+(\/.*)?$/.test(u)){
        u = "https://" + u;
      }
      const url = new URL(u);
      const path = String(url.pathname || "/").trim();
      const looksXml = /\.xml$/i.test(path);
      const isRoot = (path === "" || path === "/");
      if (isRoot && !looksXml){
        url.pathname = "/danea/latest.xml";
      }
      return url.toString();
    }catch(_){
      return String(u || "").trim();
    }
  }

  function fmtDateIT(iso){
    try{
      const d = new Date(String(iso || ""));
      if (Number.isNaN(d.getTime())) return String(iso || "—");
      return d.toLocaleDateString("it-IT");
    }catch(_){ return String(iso || "—"); }
  }

  function getFpForRow(row){
    const code = norm(row && row.code);
    if (!code) return null;
    return S.fpByCode.get(code) || null;
  }

  function getFpCategoryForFp(fp){
    if (!fp) return null;
    const k = norm(fp.categoryKey || fp.category || fp.catKey || fp.categoryId || "");
    if (!k) return null;
    return (S.fpCatByKey instanceof Map) ? (S.fpCatByKey.get(k) || null) : null;
  }

  function getFpComponents(fp){
    if (!fp) return [];

    // 1) Distinta dalla categoria (se presente) — prevale sul singolo
    const cat = getFpCategoryForFp(fp);
    const catBom = (cat && (cat.bom || cat.components || cat.distintaBase)) || [];
    const catArr = Array.isArray(catBom) ? catBom : [];
    if (catArr.length > 0) return catArr;

    // 2) Distinta del singolo prodotto finito
    const arr = (fp.components || fp.bom || fp.distintaBase);
    const direct = Array.isArray(arr) ? arr : [];
    if (direct.length > 0) return direct;

    // 3) fallback (categoria vuota)
    return catArr;
  }

  function rowQtyInt(row){
    try{
      const qtyLine = (row && row.qty != null && Number.isFinite(Number(row.qty))) ? Number(row.qty) : parseFraction(row && row.qtyRaw);
      const qLine = (qtyLine != null && Number.isFinite(qtyLine)) ? qtyLine : 0;
      const qi = Math.round(qLine || 0);
      return (qi > 0) ? qi : 0;
    }catch(_){ return 0; }
  }

  let __fpStockCacheSig = "";
  let __fpStockCacheMap = new Map();

  function getFinishedStockMap(){
    try{
      const H = S.hub || getHub();
      const mvs = (H && H.state && Array.isArray(H.state.finishedMovements)) ? H.state.finishedMovements : [];
      const last = (mvs && mvs.length) ? (mvs[mvs.length-1].createdAt || mvs[mvs.length-1].date || "") : "";
      const sig = String(mvs.length) + "|" + String(last);
      if (sig && sig === __fpStockCacheSig && __fpStockCacheMap) return __fpStockCacheMap;

      const map = new Map();
      for (const mv of (mvs || [])){
        const code = norm(mv && mv.code);
        if (!code) continue;
        const q = (mv && mv.qty != null && Number.isFinite(Number(mv.qty))) ? Math.round(Number(mv.qty)) : 0;
        if (!q) continue;
        const delta = (String(mv.type || "").toUpperCase() === "OUT") ? -q : q;
        map.set(code, (map.get(code) || 0) + delta);
      }

      __fpStockCacheSig = sig;
      __fpStockCacheMap = map;
      return map;
    }catch(_){ return new Map(); }
  }

  function finishedStockAvailable(code){
    const k = norm(code);
    if (!k) return 0;
    const m = getFinishedStockMap();
    const v = Number(m.get(k) || 0);
    return Number.isFinite(v) ? v : 0;
  }

  function isAgentiWarehouse(warehouse){
    const s = norm(String(warehouse || "")).replace(/\s+/g, " ").trim();
    if (!s) return false;
    if (s === "magazzino agenti") return true;
    if (s.includes("magazzino") && s.includes("agenti")) return true;
    if (s === "agenti") return true;
    return false;
  }

  function isAgentWarehouseDdt(ddt){
    try{ return isAgentiWarehouse(ddt && (ddt.warehouse || ddt.magazzino || ddt.site)); }catch(_){ return false; }
  }


  // ===== PF codes in DDT "Magazzino agenti" (per filtro inventario PF) =====
  function __computeAgentiFpCodes(){
    try{
      const doneKeys = new Set();
      for (const d of (S.completed || [])){
        const k = String((d && (d.key || d.ddtKey || d.daneaDdtKey)) || "").trim();
        if (k) doneKeys.add(k);
      }

      const allSet = new Set();
      const verifySet = new Set();

      const cacheList = Array.isArray(S.cache) ? S.cache : [];
      for (const d of cacheList){
        if (!d || !isAgentWarehouseDdt(d)) continue;
        const k = String((d && (d.key || d.ddtKey || d.daneaDdtKey)) || "").trim();
        const rows = Array.isArray(d.rows) ? d.rows : [];
        for (const r of rows){
          const c = String((r && (r.code || r.codice)) || "").trim();
          if (!c) continue;
          const low = c.toLowerCase();
          allSet.add(low);
          if (k && !doneKeys.has(k)) verifySet.add(low);
        }
      }

      // Include anche i DDT già completati (safety: nel caso non fossero nel cache)
      const doneList = Array.isArray(S.completed) ? S.completed : [];
      for (const d of doneList){
        if (!d || !isAgentWarehouseDdt(d)) continue;
        const rows = Array.isArray(d.rows) ? d.rows : [];
        for (const r of rows){
          const c = String((r && (r.code || r.codice)) || "").trim();
          if (!c) continue;
          allSet.add(c.toLowerCase());
        }
      }

      return {
        all: Array.from(allSet),
        verify: Array.from(verifySet),
        updatedAt: Date.now()
      };
    }catch(_){
      return { all: [], verify: [], updatedAt: Date.now() };
    }
  }

  function __updateAgentiFpCodes(reason){
    try{
      const payload = __computeAgentiFpCodes();
      if (reason) payload.reason = String(reason);
      S.agentiFpCodes = payload;

      // Espongo anche fuori dal modulo (serve al filtro "Solo magazzino agenti" nella view PF)
      try{
        window.HubDaneaDdt = window.HubDaneaDdt || {};
        window.HubDaneaDdt.agentiFpCodes = payload;
      }catch(_){ }

      // Notifica per aggiornamento immediato UI (es. mentre sei in "da verificare")
      try{
        window.dispatchEvent(new CustomEvent("HubDaneaAgentiFpCodesUpdated", { detail: payload }));
      }catch(_){ }
    }catch(_){ }
  }


  // DDT: per magazzini diversi da "Magazzino agenti" scarichiamo SOLO componenti
  // (imballaggi + materie prime). Per sicurezza non scarichiamo mai componenti che risultano PF.
  function __ddtIsFinishedProductCode(code){
    const low = String(code || "").trim().toLowerCase();
    if (!low) return false;
    try{ return (S.fpByCode instanceof Map) ? S.fpByCode.has(low) : false; }catch(_){ return false; }
  }

  function __ddtIsAllowedComponentCode(code){
    const c = String(code || "").trim();
    if (!c) return false;

    // extra safety: non scaricare componenti che sono PF
    if (__ddtIsFinishedProductCode(c)) return false;

    // filtra per macro-gruppo: Materie prime / Imballaggi
    try{
      const catKey = (typeof getMacroCategoryForCode === "function")
        ? String(getMacroCategoryForCode(c) || "").trim()
        : "";

      let mg = "";
      try{
        if (typeof categoryMacroGroup === "function") mg = String(categoryMacroGroup(catKey) || "").trim().toLowerCase();
      }catch(_){ mg = ""; }

      // se non riesco a determinare il macro-gruppo, non blocco (compat)
      if (!mg) return true;
      return (mg === "materie_prime" || mg === "imballaggi");
    }catch(_){
      return true;
    }
  }

  function isRowConfigured(row, ddt){
    // Righe senza codice articolo: non devono essere "completate".
    // (Tipico caso: DDT da Danea con articoli inseriti solo con descrizione.)
    const rowCode = String(row && row.code || "").trim();
    if (!rowCode) return { ok: false, why: "nocode", fp: null };

    const fp = getFpForRow(row);
    if (!fp) return { ok: false, why: "missing", fp: null };

    const qi = rowQtyInt(row);
    if (qi <= 0) return { ok: true, why: "skip", fp };

    // Regola speciale: Magazzino agenti -> SOLO scarico PF
    // + NON completabile se la giacenza PF non copre TUTTA la quantita' (somma per codice)
    if (isAgentWarehouseDdt(ddt)){
      const code = String(row && row.code || "").trim();
      let need = qi;
      try{
        const rows = Array.isArray(ddt?.rows) ? ddt.rows : [];
        const target = norm(code);
        if (target){
          need = 0;
          for (const rr of rows){
            if (!rr) continue;
            const c2 = norm(rr.code);
            if (!c2 || c2 !== target) continue;
            need += rowQtyInt(rr);
          }
        }
      }catch(_){ need = qi; }

      const stock = finishedStockAvailable(code);
      if (stock >= need) return { ok: true, why: "agent", fp, stock, need };
      return { ok: false, why: "agent_stock", fp, stock, need };
    }

    // Altri magazzini (es. Magazzino produzione):
    // - scarico SOLO componenti (imballaggi + materie prime)
    // - NON scarico prodotti finiti
    const comps = getFpComponents(fp) || [];

    let hasValid = false;
    for (const c of comps){
      const cCode = String(c && c.code || "").trim();
      if (!cCode) continue;
      if (!__ddtIsAllowedComponentCode(cCode)) continue;

      const per = compQtyPerUnit(c);
      if (per == null || !Number.isFinite(per) || per <= 0) continue;
      hasValid = true;
      break;
    }

    if (hasValid) return { ok: true, why: "ok", fp };
    return { ok: false, why: "empty", fp };
  }

  function ddtStatus(ddt){
    const rows = Array.isArray(ddt?.rows) ? ddt.rows : [];
    if (!rows.length) return { ok: false, green: 0, total: 0 };
    let green = 0;
    for (const r of rows){
      if (isRowConfigured(r, ddt).ok) green++;
    }
    return { ok: green === rows.length, green, total: rows.length };
  }

  // DDT: consenti il completamento se le uniche righe "rosse" sono senza codice (es. resi muletti/aspirapolveri).
  // In quel caso le righe senza codice NON generano movimenti ma il documento può essere marcato come completato.
  function ddtCompletionInfo(ddt){
    const rows = Array.isArray(ddt?.rows) ? ddt.rows : [];
    const total = rows.length;

    let green = 0;
    let bad = 0;
    let noCode = 0;
    const reasons = new Set();

    for (const r of rows){
      const st = isRowConfigured(r, ddt);
      if (st && st.ok) {
        green++;
      } else {
        bad++;
        const why = String(st && st.why || "").trim() || "unknown";
        reasons.add(why);
        if (why === "nocode") noCode++;
      }
    }

    const okAll = (total > 0 && bad === 0);
    const onlyNoCode = (total > 0 && bad > 0 && reasons.size === 1 && reasons.has("nocode"));
    const canComplete = okAll || onlyNoCode;

    return {
      okAll,
      onlyNoCode,
      canComplete,
      total,
      green,
      bad,
      noCode,
      reasons: Array.from(reasons)
    };
  }




  function cacheCompletedMap(){
    S.completedMap = new Map();
    for (const c of (S.completed || [])){
      const k = String(c && c.key || c && c._id || "").trim();
      if (k) S.completedMap.set(k, c);
    }
  }


  // ===== COMPLETED DDT RESYNC (se cambia alla fonte) =====
  function __ddtRowsSignature(rows){
    const rr = Array.isArray(rows) ? rows : [];
    return rr.map(x => [
      String(x?.code || "").trim(),
      String(x?.desc || "").trim(),
      (x && x.qty != null) ? x.qty : null,
      String(x?.uom || "").trim(),
      (x && x.unitNet != null) ? x.unitNet : null,
      (x && x.unitGross != null) ? x.unitGross : null,
      (x && x.vatPerc != null) ? x.vatPerc : null,
      (x && x.net != null) ? x.net : null,
      (x && x.vat != null) ? x.vat : null,
      (x && x.gross != null) ? x.gross : null
    ]);
  }

  function ddtXmlHashOf(obj){
    const h = String(obj?.xmlHash || obj?.hash || "").trim();
    if (h) return h;
    try{
      const wh = String(obj?.warehouse || "").trim();
      const sig = __ddtRowsSignature(obj?.rows);
      return hashStr(JSON.stringify([wh, sig]));
    }catch(_){
      return "";
    }
  }

  function isCompletedOutOfSync(doneRec){
    try{
      const k = String(doneRec?.key || doneRec?._id || "").trim();
      if (!k) return false;
      const cacheRec = (S.cacheMap instanceof Map) ? (S.cacheMap.get(k) || null) : null;
      if (!cacheRec) return false;
      const hDone = ddtXmlHashOf(doneRec);
      const hCache = ddtXmlHashOf(cacheRec);
      return !!(hDone && hCache && hDone !== hCache);
    }catch(_){ return false; }
  }

  function __toastDedup(token, msg, kind, ttlMs){
    ttlMs = Number(ttlMs);
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) ttlMs = 60000;
    try{
      if (!S._toastAt) S._toastAt = new Map();
      const now = Date.now();
      const last = Number(S._toastAt.get(token) || 0);
      if (now - last < ttlMs) return;
      S._toastAt.set(token, now);
      window.HubInv?.showToast?.(msg, kind);
    }catch(_){ }
  }

  function __scheduleResyncQueue(delayMs){
    delayMs = Number(delayMs);
    if (!Number.isFinite(delayMs) || delayMs < 0) delayMs = 800;
    delayMs = Math.max(250, Math.min(30000, delayMs));
    try{ if (S.resyncTimer) clearTimeout(S.resyncTimer); }catch(_){ }
    S.resyncTimer = setTimeout(() => {
      S.resyncTimer = null;
      runResyncQueue().catch(()=>{});
    }, delayMs);
  }

  function queueResyncOutOfSync(reason){
    try{
      if (!S.cacheReady) return;
      cacheCompletedMap();
      const now = Date.now();

      for (const c of (S.completed || [])){
        const k = String(c?.key || c?._id || "").trim();
        if (!k) continue;

        const cacheRec = (S.cacheMap instanceof Map) ? (S.cacheMap.get(k) || null) : null;
        if (!cacheRec) continue;

        const hDone = ddtXmlHashOf(c);
        const hCache = ddtXmlHashOf(cacheRec);
        if (!hDone || !hCache || hDone === hCache) continue;

        // evita spam se fallito recentemente sullo stesso hash
        const fail = (S.resyncFail && typeof S.resyncFail.get === "function") ? (S.resyncFail.get(k) || null) : null;
        if (fail && fail.hash === hCache && (now - (fail.at || 0)) < 10*60*1000) continue;

        if (S.resyncInFlight && S.resyncInFlight.has(k)) continue;
        const queued = (S.resyncQueue && typeof S.resyncQueue.get === "function") ? (S.resyncQueue.get(k) || null) : null;
        if (queued && queued.hash === hCache) continue;

        if (S.resyncQueue && typeof S.resyncQueue.set === "function"){
          S.resyncQueue.set(k, { key: k, hash: hCache, reason: String(reason||"") || "auto", queuedAt: now });
        }
      }

      if (S.resyncQueue && S.resyncQueue.size){
        __scheduleResyncQueue(900);
      }
    }catch(_){ }
  }

  async function runResyncQueue(){
    try{
      if (!S.resyncQueue || !S.resyncQueue.size) return;
      if (S.busy) { __scheduleResyncQueue(1500); return; }

      const H = S.hub || getHub();
      if (!H || !H.fb || !H.fb.db || !H.FS){
        __scheduleResyncQueue(2000);
        return;
      }

      if (!H.fb.user){
        __toastDedup("danea_resync_login", "DDT aggiornato alla fonte: accedi per riallineare lo scarico", "warn", 60000);
        __scheduleResyncQueue(8000);
        return;
      }

      const it = S.resyncQueue.entries().next().value;
      if (!it) return;
      const key = it[0];
      const info = it[1] || {};
      S.resyncQueue.delete(key);

      const ok = await resyncCompletedByKey(key, { silent: true, expectedHash: info.hash, reason: info.reason || "auto" });
      if (!ok){
        try{
          if (S.resyncFail && typeof S.resyncFail.set === "function"){
            S.resyncFail.set(String(key), { hash: String(info.hash || ""), at: Date.now(), msg: "failed" });
          }
        }catch(_){ }
      }

      if (S.resyncQueue.size){
        __scheduleResyncQueue(700);
      }
    }catch(e){
      try{ console.warn("runResyncQueue failed", e); }catch(_){ }
      __scheduleResyncQueue(3000);
    }
  }

  async function resyncCompletedByKey(key, opts){
    opts = (opts && typeof opts === "object") ? opts : {};
    const k = String(key || "").trim();
    if (!k) return false;

    // evita doppie esecuzioni
    if (S.resyncInFlight && S.resyncInFlight.has(k)) return false;
    if (S.busy) return false;

    const H = S.hub || getHub();
    if (!H || !H.fb || !H.fb.db || !H.FS) return false;

    cacheCompletedMap();
    const doneRec = (S.completedMap && typeof S.completedMap.get === "function") ? (S.completedMap.get(k) || null) : null;
    const cacheRec = (S.cacheMap instanceof Map) ? (S.cacheMap.get(k) || null) : null;
    if (!doneRec || !cacheRec) return false;

    const hDone = ddtXmlHashOf(doneRec);
    const hCache = ddtXmlHashOf(cacheRec);

    const expected = String(opts.expectedHash || "").trim();
    if (expected && hCache && expected !== hCache){
      // è arrivata una nuova versione mentre era in coda
      try{
        if (S.resyncQueue && typeof S.resyncQueue.set === "function"){
          S.resyncQueue.set(k, { key: k, hash: hCache, reason: "newer", queuedAt: Date.now() });
        }
      }catch(_){ }
      __scheduleResyncQueue(900);
      return false;
    }

    if (hDone && hCache && hDone === hCache && !opts.force) return true;

    const silent = !!opts.silent;
    if (!silent){
      const ok = confirm(`Il DDT ${doneRec.number || "—"} del ${fmtDateIT(doneRec.date || "")} è cambiato alla fonte.

Riallineare lo scarico aggiornando i movimenti?`);
      if (!ok) return false;
    }

    if (!H.fb.user){
      __toastDedup(`danea_resync_login_${k}`, "Accedi con Google per riallineare lo scarico", "warn", 60000);
      return false;
    }

    const actor = (H.fb.user && (H.fb.user.email || H.fb.user.uid)) || "auto";

    // Se manca la configurazione prodotti finiti, non possiamo ricalcolare
    try{
      if (!(S.fpByCode instanceof Map) || S.fpByCode.size === 0){
        __toastDedup(`danea_resync_fp_${k}`, "Riallineamento DDT: prodotti finiti non caricati", "warn", 120000);
        return false;
      }
    }catch(_){ }

    S.resyncInFlight && S.resyncInFlight.add(k);
    S.busy = true;

    let success = false;
    try{
      const { addDoc, setDoc, doc, collection, serverTimestamp, getDocs, query, orderBy, deleteDoc, getDoc } = H.FS;

      const newXmlHash = hCache || String(cacheRec.xmlHash || "") || "";
      const doneId = encodeURIComponent(String(k));
      const doneRef = doc(H.fb.db, "orgs", H.ORG_ID, "daneaDdtCompleted", doneId);

      // Se il DDT era stato completato SENZA scarico: aggiorno solo i dati (nessun movimento)
      if (!doneRec.autoDischarge){
        await setDoc(doneRef, {
          key: String(cacheRec.key || k).trim(),
          number: String(cacheRec.number || doneRec.number || "").trim(),
          date: String(cacheRec.date || doneRec.date || "").trim(),
          customer: String(cacheRec.customer || doneRec.customer || "").trim(),
          warehouse: String(cacheRec.warehouse || doneRec.warehouse || "").trim(),
          rows: (cacheRec.rows || []).map(x => ({
            idx: (x && x.idx != null) ? x.idx : null,
            code: x.code || "",
            desc: x.desc || "",
            qty: x.qty ?? null,
            qtyRaw: x.qtyRaw || "",
            uom: x.uom || "",
            unitNet: (x && x.unitNet != null) ? x.unitNet : null,
            unitGross: (x && x.unitGross != null) ? x.unitGross : null,
            vatPerc: (x && x.vatPerc != null) ? x.vatPerc : null,
            net: (x && x.net != null) ? x.net : null,
            vat: (x && x.vat != null) ? x.vat : null,
            gross: (x && x.gross != null) ? x.gross : null
          })),
          netTotal: (cacheRec && cacheRec.netTotal != null) ? cacheRec.netTotal : null,
          vatTotal: (cacheRec && cacheRec.vatTotal != null) ? cacheRec.vatTotal : null,
          grossTotal: (cacheRec && cacheRec.grossTotal != null) ? cacheRec.grossTotal : null,
          currency: String(cacheRec.currency || "EUR"),
          xmlHash: newXmlHash,
          updatedAt: serverTimestamp(),
          updatedBy: actor,
          autoDischarge: false
        }, { merge: true });

        __toastDedup(`danea_resync_ok_${k}_${newXmlHash}`, `DDT ${cacheRec.number || doneRec.number || ""}: aggiornato`, "ok", 30000);
        success = true;
        return true;
      }

      // ===== riallineamento con scarico =====
      const oldIds = Array.isArray(doneRec.movementIds) ? doneRec.movementIds : [];
      const oldFpIds = Array.isArray(doneRec.finishedMovementIds) ? doneRec.finishedMovementIds : [];
      const oldIdSet = new Set(oldIds.map(x => String(x || "").trim()).filter(Boolean));
      const oldFpIdSet = new Set(oldFpIds.map(x => String(x || "").trim()).filter(Boolean));

      // carica movimenti PF (serve per calcolare la giacenza PF)
      let fpMovs = (H.state && Array.isArray(H.state.finishedMovements)) ? H.state.finishedMovements : [];
      if (!fpMovs.length){
        try{
          const col = collection(H.fb.db, "orgs", H.ORG_ID, "finishedInventoryMovements");
          const q = query(col, orderBy("createdAt"));
          const snap = await getDocs(q);
          fpMovs = snap.docs.map(d => {
            const data = d.data() || {};
            return { id: d.id, type: data.type || "IN", code: data.code || "", qty: data.qty };
          });
          if (H.state) H.state.finishedMovements = fpMovs;
        }catch(e){ try{ console.warn("fetch finishedInventoryMovements failed", e); }catch(_){ } }
      }

      const availFp = new Map();
      for (const mv of (fpMovs || [])){
        const id = String(mv && mv.id || "").trim();
        if (id && oldFpIdSet.has(id)) continue; // escludi vecchi movimenti del DDT
        const code = String(mv && mv.code || "").trim();
        if (!code) continue;
        const low = code.toLowerCase();
        const q = (mv && mv.qty != null && Number.isFinite(Number(mv.qty))) ? Math.round(Number(mv.qty)) : 0;
        if (!q) continue;
        const delta = (String(mv.type || "").toUpperCase() === "OUT") ? -q : q;
        availFp.set(low, (availFp.get(low) || 0) + delta);
      }

      const ddt = cacheRec; // alias
      const isAgenti = isAgentWarehouseDdt(ddt);

      // 1) calcola fabbisogni
      const req = new Map();
      const reqFp = new Map();

      if (isAgenti){
        // Somma per codice (gestisce piu' righe con lo stesso PF)
        for (const r of (ddt.rows || [])){
          const code = String(r.code || "").trim();
          if (!code) continue;

          const qtyLine = (r.qty != null && Number.isFinite(Number(r.qty))) ? Number(r.qty) : parseFraction(r.qtyRaw);
          const qLine = (qtyLine != null && Number.isFinite(qtyLine)) ? qtyLine : 0;
          if (qLine <= 0) continue;

          const fp = getFpForRow(r);
          if (!fp) {
            __toastDedup(`danea_resync_missingfp_${k}_${code}`, `Riallineamento: manca prodotto finito ${code}`, "warn", 60000);
            return false;
          }

          const qInt = Math.round(qLine);
          if (qInt <= 0) continue;

          const low = code.toLowerCase();
          const name = String(fp.name || fp.nome || r.desc || code).trim() || code;
          const uom = String(fp.uom || r.uom || "pz").trim() || "pz";
          const cur = reqFp.get(low) || { code, name, uom, qtyInt: 0 };
          cur.qtyInt += qInt;
          if (!cur.name) cur.name = name;
          if (!cur.uom) cur.uom = uom;
          reqFp.set(low, cur);
        }

        // Validazione giacenza PF (non si puo' andare in negativo su Magazzino agenti)
        for (const it of Array.from(reqFp.values())){
          const low = String(it.code || "").trim().toLowerCase();
          const need = Math.max(0, Math.round(Number(it.qtyInt) || 0));
          const have = Math.max(0, Math.round(Number(availFp.get(low) || 0)));
          if (need > have){
            __toastDedup(`danea_resync_stockfp_${k}_${low}`, `Riallineamento: giacenza PF insufficiente per ${it.code}`, "err", 60000);
            return false;
          }
        }
      } else {
        // Altri magazzini: SOLO componenti (imballaggi + materie prime). NON scarica PF.
        for (const r of (ddt.rows || [])){
          const code = String(r.code || "").trim();
          if (!code) continue;

          const qtyLine = (r.qty != null && Number.isFinite(Number(r.qty))) ? Number(r.qty) : parseFraction(r.qtyRaw);
          const qLine = (qtyLine != null && Number.isFinite(qtyLine)) ? qtyLine : 0;
          if (qLine <= 0) continue;

          const fp = getFpForRow(r);
          if (!fp) {
            __toastDedup(`danea_resync_missingfp_${k}_${code}`, `Riallineamento: manca prodotto finito ${code}`, "warn", 60000);
            return false;
          }

          const qInt = Math.round(qLine);
          if (qInt <= 0) continue;

          const comps = getFpComponents(fp);
          if (!comps || !comps.length){
            __toastDedup(`danea_resync_bom_${k}_${code}`, `Riallineamento: distinta base mancante per ${code}`, "err", 60000);
            return false;
          }

          for (const c of comps){
            const cCode = String(c.code || "").trim();
            if (!cCode) continue;
            if (!__ddtIsAllowedComponentCode(cCode)) continue;

            const per = compQtyPerUnit(c);
            if (per == null || !Number.isFinite(per) || per <= 0) continue;

            const add = per * qInt;
            const clow = cCode.toLowerCase();
            let name0 = String(c.name || c.articolo || cCode).trim();
            try{
              if (typeof getDisplayNameForCode === "function"){
                const dn = getDisplayNameForCode(cCode, name0 || cCode);
                if (dn) name0 = dn;
              }
            }catch(_){}
            const cur = req.get(clow) || { code: cCode, name: name0, uom: String(c.uom || "").trim(), qty: 0 };
            cur.qty += add;
            if (!cur.name) cur.name = cCode;
            if (!cur.uom) cur.uom = String(c.uom || "").trim();
            req.set(clow, cur);
          }
        }
      }

      if (!req.size && !reqFp.size){
        __toastDedup(`danea_resync_nomov_${k}_${newXmlHash}`, "Riallineamento: nessun movimento calcolabile", "warn", 60000);
        return false;
      }

      // 2) Carica inventario componenti
      let movs = (H.state && Array.isArray(H.state.movements)) ? H.state.movements : [];
      if (!movs.length){
        try{
          const col = collection(H.fb.db, "orgs", H.ORG_ID, "inventoryMovements");
          const q = query(col, orderBy("createdAt"));
          const snap = await getDocs(q);
          movs = snap.docs.map(d => {
            const data = d.data() || {};
            return {
              id: d.id,
              type: data.type || "IN",
              code: data.code || "",
              qty: data.qty,
              warehouse: data.warehouse || "",
              customer: data.customer || "",
              daneaDdtKey: String(data.daneaDdtKey || data.daneaDdtkey || "").trim()
            };
          });
          if (H.state) H.state.movements = movs;
        }catch(e){ try{ console.warn("fetch inventoryMovements failed", e); }catch(_){ } }
      }

      const _normWh = (w) => {
        try{ if (H && typeof H.normalizeWarehouse === "function") return H.normalizeWarehouse(w); }catch(_){ }
        const ss = String(w || "").trim().toLowerCase();
        if (ss.includes("prisma")) return "prisma";
        if (ss.includes("conca") || ss.includes("concamarise")) return "concamarise";
        return "cerea";
      };
      const _safeInt = (v) => {
        const n = parseInt(String(v||"").replace(/[^0-9\-]/g,""), 10);
        return Number.isFinite(n) ? n : 0;
      };

      const avail = { cerea: new Map(), concamarise: new Map(), prisma: new Map() };
      const availCust = { cerea: new Map(), concamarise: new Map(), prisma: new Map() };
      const anyCustomerByCode = new Map();
      const _whKeys = ["cerea", "concamarise", "prisma"];
      const _whMap = (box, wh) => box[(wh === "prisma" || wh === "concamarise" || wh === "cerea") ? wh : "cerea"] || box.cerea;

      for (const mv of (movs || [])){
        const id = String(mv && mv.id || "").trim();
        if (id && oldIdSet.has(id)) continue;

        const mvKey = String(mv && (mv.daneaDdtKey || mv.daneaDdtkey) || "").trim();
        if (mvKey && mvKey === k) continue;

        const code = String(mv && mv.code || "").trim();
        if (!code) continue;
        const low = code.toLowerCase();
        const w = _normWh(mv.warehouse || mv.site || mv.magazzino || mv.location || "");
        const q = _safeInt(mv.qty);
        if (!q) continue;
        const delta = (String(mv.type || "").toUpperCase() === "OUT") ? -q : q;
        const m = _whMap(avail, w);
        m.set(low, (m.get(low) || 0) + delta);

        const custRaw = String((mv && (mv.customer || mv.supplierName || mv.supplier)) || "").trim();
        if (custRaw) anyCustomerByCode.set(low, custRaw);
        const mCust = _whMap(availCust, w);
        let byCust = mCust.get(low);
        if (!byCust){ byCust = new Map(); mCust.set(low, byCust); }
        const ck = custRaw.toLowerCase();
        const rec = byCust.get(ck) || { customer: custRaw, qty: 0 };
        rec.qty = _safeInt(rec.qty) + delta;
        if (!rec.customer && custRaw) rec.customer = custRaw;
        byCust.set(ck, rec);
      }

      const needList = Array.from(req.values()).map(it => {
        const qtyInt = Math.round(Number(it.qty) || 0);
        return Object.assign({}, it, { qtyInt });
      }).filter(x => x.qtyInt);

      // Validazione scorte componenti
      for (const it of needList){
        const low = String(it.code || "").trim().toLowerCase();
        const aC = Math.max(0, _safeInt(avail.cerea.get(low)));
        const aK = Math.max(0, _safeInt(avail.concamarise.get(low)));
        const aP = Math.max(0, _safeInt(avail.prisma.get(low)));
        const tot = aC + aK + aP;
        if (tot < it.qtyInt){
          __toastDedup(`danea_resync_stock_${k}_${low}`, `Riallineamento: scorta insufficiente per ${it.code}`, "err", 60000);
          return false;
        }
      }

      // 3) costruisci payload movimenti (senza scrivere ancora)
      const compPayloads = [];
      const allocations = [];
      const noteBaseComp = `Scarico componenti per DDT ${ddt.number} del ${fmtDateIT(ddt.date)} (DaneaXML)`;

      for (const it of needList){
        const low = String(it.code || "").trim().toLowerCase();
        let need = it.qtyInt;

        const availableByWh = {};
        _whKeys.forEach(wh => {
          availableByWh[wh] = Math.max(0, _safeInt(_whMap(avail, wh).get(low)));
        });

        const order = _whKeys.slice().sort((a,b) => ((availableByWh[b] || 0) - (availableByWh[a] || 0)) || a.localeCompare(b));
        const taken = { cerea: 0, concamarise: 0, prisma: 0 };

        const takeFrom = (wh) => {
          if (need <= 0) return 0;
          const cur = Math.max(0, _safeInt(availableByWh[wh]));
          const take = Math.min(need, cur);
          if (take <= 0) return 0;
          need -= take;
          availableByWh[wh] = cur - take;
          taken[wh] = (taken[wh] || 0) + take;
          return take;
        };

        for (const wh of order){
          if (need <= 0) break;
          takeFrom(wh);
        }

        _whKeys.forEach(wh => {
          _whMap(avail, wh).set(low, availableByWh[wh] || 0);
        });

        allocations.push({ code: it.code, name: it.name || it.code, uom: String(it.uom||"").trim(), qty: it.qtyInt, byWarehouse: { cerea: taken.cerea || 0, concamarise: taken.concamarise || 0, prisma: taken.prisma || 0 } });

        const pickCustomerForWarehouse = (wh) => {
          try{
            const mm = _whMap(availCust, wh);
            const byCust = mm.get(low);
            if (byCust && byCust.size){
              let bestKey = null;
              let bestQty = 0;
              let bestName = "";
              for (const [ck, rec] of byCust.entries()){
                const q0 = _safeInt(rec && rec.qty);
                if (q0 > bestQty){
                  bestQty = q0;
                  bestKey = ck;
                  bestName = String(rec && rec.customer || "").trim();
                }
              }
              if (bestKey != null && bestQty > 0) return { ck: bestKey, customer: bestName };
            }
          }catch(_){ }
          const fb = String(anyCustomerByCode.get(low) || "").trim();
          return { ck: fb.toLowerCase(), customer: fb };
        };

        const decAvailCust = (wh, sel, qtyOut) => {
          if (!sel || !qtyOut) return;
          const mm = _whMap(availCust, wh);
          let byCust = mm.get(low);
          if (!byCust){ byCust = new Map(); mm.set(low, byCust); }
          const ck = (sel.ck != null) ? String(sel.ck) : String(sel.customer || "").trim().toLowerCase();
          const rec0 = byCust.get(ck) || { customer: sel.customer || "", qty: 0 };
          rec0.qty = _safeInt(rec0.qty) - _safeInt(qtyOut);
          if (!rec0.customer && sel.customer) rec0.customer = sel.customer;
          byCust.set(ck, rec0);
        };

        const customerByWarehouse = {};
        _whKeys.forEach(wh => {
          const qtyTaken = taken[wh] || 0;
          if (!qtyTaken) return;
          const sel = pickCustomerForWarehouse(wh);
          customerByWarehouse[wh] = sel;
          decAvailCust(wh, sel, qtyTaken);
        });

        const makePayload = (warehouse, qtyInt, customerName) => ({
          type: "OUT",
          customer: String(customerName || "").trim(),
          code: it.code,
          item: it.name || it.code,
          uom: String(it.uom || "").trim(),
          qtyRaw: `${it.qty} ${String(it.uom||"").trim()}`.trim(),
          qty: qtyInt,
          date: String(ddt.date || "").trim(),
          note: noteBaseComp,
          source: "DaneaXML",
          rawText: "",
          warehouse: warehouse,
          docType: "DDT",
          docNum: String(ddt.number || "").trim(),
          docDateRaw: String(ddt.date || "").trim(),
          daneaDdtKey: String(ddt.key || "").trim(),
          createdAt: serverTimestamp(),
          createdBy: actor
        });

        _whKeys.forEach(wh => {
          const qtyTaken = taken[wh] || 0;
          if (qtyTaken <= 0) return;
          const sel = customerByWarehouse[wh] || { customer: "" };
          compPayloads.push({ payload: makePayload(wh, qtyTaken, (sel && sel.customer) || "") });
        });
      }

      const fpPayloads = [];
      const finishedAllocations = [];
      const noteBaseFp = `Scarico prodotti finiti per DDT ${ddt.number} del ${fmtDateIT(ddt.date)} (DaneaXML)`;
      for (const it of Array.from(reqFp.values())){
        if (!it || !it.qtyInt) continue;
        finishedAllocations.push({ code: it.code, name: it.name || it.code, uom: String(it.uom||"").trim(), qty: it.qtyInt, warehouse: "prodotti_finiti" });
        fpPayloads.push({
          payload: {
            type: "OUT",
            code: it.code,
            item: it.name || it.code,
            uom: String(it.uom || "").trim(),
            qtyRaw: `${it.qtyInt} ${String(it.uom||"").trim()}`.trim(),
            qty: it.qtyInt,
            date: String(ddt.date || "").trim(),
            note: noteBaseFp,
            source: "DaneaXML",
            warehouse: "prodotti_finiti",
            docType: "DDT",
            docNum: String(ddt.number || "").trim(),
            docDateRaw: String(ddt.date || "").trim(),
            daneaDdtKey: String(ddt.key || "").trim(),
            createdAt: serverTimestamp(),
            createdBy: actor
          }
        });
      }

      // 4) applica sostituzione movimenti: delete vecchi + create nuovi + update completato
      const hasBatch = (typeof H.FS.writeBatch === "function");
      const movementIds = [];
      const finishedMovementIds = [];

      if (hasBatch){
        const batch = H.FS.writeBatch(H.fb.db);

        // delete vecchi
        for (const id of oldIdSet){
          batch.delete(doc(H.fb.db, "orgs", H.ORG_ID, "inventoryMovements", id));
        }
        for (const id of oldFpIdSet){
          batch.delete(doc(H.fb.db, "orgs", H.ORG_ID, "finishedInventoryMovements", id));
        }

        // create nuovi (auto-id)
        const movCol = collection(H.fb.db, "orgs", H.ORG_ID, "inventoryMovements");
        const fpCol = collection(H.fb.db, "orgs", H.ORG_ID, "finishedInventoryMovements");

        for (const it of compPayloads){
          const ref = doc(movCol);
          batch.set(ref, it.payload);
          movementIds.push(ref.id);
        }
        for (const it of fpPayloads){
          const ref = doc(fpCol);
          batch.set(ref, it.payload);
          finishedMovementIds.push(ref.id);
        }

        // update completato
        const nextRev = (Number(doneRec.resyncRev || 0) + 1);
        batch.set(doneRef, {
          key: String(ddt.key || k).trim(),
          number: String(ddt.number || "").trim(),
          date: String(ddt.date || "").trim(),
          customer: String(ddt.customer || "").trim(),
          rows: (ddt.rows || []).map(x => ({
            idx: (x && x.idx != null) ? x.idx : null,
            code: x.code || "",
            desc: x.desc || "",
            qty: x.qty ?? null,
            qtyRaw: x.qtyRaw || "",
            uom: x.uom || "",
            unitNet: (x && x.unitNet != null) ? x.unitNet : null,
            unitGross: (x && x.unitGross != null) ? x.unitGross : null,
            vatPerc: (x && x.vatPerc != null) ? x.vatPerc : null,
            net: (x && x.net != null) ? x.net : null,
            vat: (x && x.vat != null) ? x.vat : null,
            gross: (x && x.gross != null) ? x.gross : null
          })),
          netTotal: (ddt && ddt.netTotal != null) ? ddt.netTotal : null,
          vatTotal: (ddt && ddt.vatTotal != null) ? ddt.vatTotal : null,
          grossTotal: (ddt && ddt.grossTotal != null) ? ddt.grossTotal : null,
          currency: String(ddt.currency || "EUR"),
          warehouse: String(ddt.warehouse || "").trim(),
          allocations: allocations,
          finishedAllocations: finishedAllocations,
          xmlHash: newXmlHash,
          movementIds: movementIds,
          finishedMovementIds: finishedMovementIds,
          autoDischarge: true,
          resyncRev: nextRev,
          updatedAt: serverTimestamp(),
          updatedBy: actor
        }, { merge: true });

        await batch.commit();
      } else {
        // fallback senza batch: best-effort (con rollback)
        const createdRefs = [];
        const oldDocs = [];
        const oldFpDocs = [];

        // leggo prima (rollback)
        for (const id of oldIdSet){
          try{
            const ref = doc(H.fb.db, "orgs", H.ORG_ID, "inventoryMovements", id);
            const snap = await getDoc(ref);
            oldDocs.push({ id, ref, data: (snap && typeof snap.exists === "function" && snap.exists()) ? snap.data() : null });
          }catch(_){
            oldDocs.push({ id, ref: doc(H.fb.db, "orgs", H.ORG_ID, "inventoryMovements", id), data: null });
          }
        }
        for (const id of oldFpIdSet){
          try{
            const ref = doc(H.fb.db, "orgs", H.ORG_ID, "finishedInventoryMovements", id);
            const snap = await getDoc(ref);
            oldFpDocs.push({ id, ref, data: (snap && typeof snap.exists === "function" && snap.exists()) ? snap.data() : null });
          }catch(_){
            oldFpDocs.push({ id, ref: doc(H.fb.db, "orgs", H.ORG_ID, "finishedInventoryMovements", id), data: null });
          }
        }

        const movCol = collection(H.fb.db, "orgs", H.ORG_ID, "inventoryMovements");
        const fpCol = collection(H.fb.db, "orgs", H.ORG_ID, "finishedInventoryMovements");

        try{
          // delete vecchi
          for (const id of oldIdSet){ await deleteDoc(doc(H.fb.db, "orgs", H.ORG_ID, "inventoryMovements", id)); }
          for (const id of oldFpIdSet){ await deleteDoc(doc(H.fb.db, "orgs", H.ORG_ID, "finishedInventoryMovements", id)); }

          // create nuovi
          for (const it of compPayloads){
            const ref = await addDoc(movCol, it.payload);
            if (ref && ref.id){ movementIds.push(ref.id); createdRefs.push({ col: "inventoryMovements", id: ref.id }); }
          }
          for (const it of fpPayloads){
            const ref = await addDoc(fpCol, it.payload);
            if (ref && ref.id){ finishedMovementIds.push(ref.id); createdRefs.push({ col: "finishedInventoryMovements", id: ref.id }); }
          }

          const nextRev = (Number(doneRec.resyncRev || 0) + 1);
          await setDoc(doneRef, {
            key: String(ddt.key || k).trim(),
            number: String(ddt.number || "").trim(),
            date: String(ddt.date || "").trim(),
            customer: String(ddt.customer || "").trim(),
            rows: (ddt.rows || []).map(x => ({
              idx: (x && x.idx != null) ? x.idx : null,
              code: x.code || "",
              desc: x.desc || "",
              qty: x.qty ?? null,
              qtyRaw: x.qtyRaw || "",
              uom: x.uom || "",
              unitNet: (x && x.unitNet != null) ? x.unitNet : null,
              unitGross: (x && x.unitGross != null) ? x.unitGross : null,
              vatPerc: (x && x.vatPerc != null) ? x.vatPerc : null,
              net: (x && x.net != null) ? x.net : null,
              vat: (x && x.vat != null) ? x.vat : null,
              gross: (x && x.gross != null) ? x.gross : null
            })),
            netTotal: (ddt && ddt.netTotal != null) ? ddt.netTotal : null,
            vatTotal: (ddt && ddt.vatTotal != null) ? ddt.vatTotal : null,
            grossTotal: (ddt && ddt.grossTotal != null) ? ddt.grossTotal : null,
            currency: String(ddt.currency || "EUR"),
            warehouse: String(ddt.warehouse || "").trim(),
            allocations: allocations,
            finishedAllocations: finishedAllocations,
            xmlHash: newXmlHash,
            movementIds: movementIds,
            finishedMovementIds: finishedMovementIds,
            autoDischarge: true,
            resyncRev: nextRev,
            updatedAt: serverTimestamp(),
            updatedBy: actor
          }, { merge: true });

        }catch(err){
          // rollback: cancello i nuovi e ripristino i vecchi
          try{
            for (const r of createdRefs){
              try{ await deleteDoc(doc(H.fb.db, "orgs", H.ORG_ID, r.col, r.id)); }catch(_){ }
            }
            for (const x of oldDocs){
              if (x && x.data) { try{ await setDoc(x.ref, x.data, { merge: false }); }catch(_){ } }
            }
            for (const x of oldFpDocs){
              if (x && x.data) { try{ await setDoc(x.ref, x.data, { merge: false }); }catch(_){ } }
            }
          }catch(_){ }
          throw err;
        }
      }

      __toastDedup(`danea_resync_ok_${k}_${newXmlHash}`, `DDT ${ddt.number || ""}: riallineato`, "ok", 30000);
      try{ render(); }catch(_){ }

      success = true;
      return true;

    }catch(e){
      try{ console.warn("resyncCompletedByKey failed", e); }catch(_){ }
      __toastDedup(`danea_resync_err_${k}`, "Errore riallineamento DDT", "err", 60000);
      return false;
    }finally{
      try{ if (!success && S.resyncFail && typeof S.resyncFail.set === "function"){ S.resyncFail.set(k, { hash: String(hCache || ""), at: Date.now(), msg: "failed" }); } }catch(_){ }
      try{ S.resyncInFlight && S.resyncInFlight.delete(k); }catch(_){ }
      S.busy = false;
      try{ __scheduleResyncQueue(1200); }catch(_){ }
    }
  }

  function setTab(tab){
    S.tab = (tab === "done") ? "done" : "verify";
    try{ setDetailOpen(false); }catch(_){}
    try{ S.selected=null; S.selectedKey=""; }catch(_){}
    try{
      $("daneaTabVerify")?.classList.toggle("active", S.tab === "verify");
      $("daneaTabDone")?.classList.toggle("active", S.tab === "done");
    }catch(_){}
    render();
  }

  function setDetailOpen(open){
    const list = $("daneaListWrap");
    const det = $("daneaDetailWrap");
    if (!list || !det) return;
    list.style.display = open ? "none" : "";
    det.style.display = open ? "" : "none";

    try{ window.__syncDockedControlsVisibility && window.__syncDockedControlsVisibility(); }catch(_){}
  }

  function backToList(){
    try{ setDetailOpen(false); }catch(_){}
    try{ S.selected=null; S.selectedKey=""; }catch(_){}
    try{ render(); }catch(_){}
  }

  function render(){
    const view = $("viewDaneaDdt");
    const isActive = !!(view && view.classList.contains("active"));

    try{ __syncAutoToggleUi(); }catch(_){ }
    try{ __syncAutoModeUi(); }catch(_){ }

    const pillCount = $("pillDaneaCount");
    const pillV = $("pillDaneaVerify");
    const pillD = $("pillDaneaDone");
    const lastMeta = $("daneaLastMeta");
    const meta = $("daneaMeta");
    const tbody = $("daneaTbody");

    const search = norm($("daneaSearch")?.value);

    cacheCompletedMap();

    const baseVerify = (S.cacheReady ? (S.cache || []) : []);
    const verifyList = baseVerify.filter(d => !S.completedMap.has(d.key));
    const doneList = (S.completed || []).slice();

    try{
      pillV && (pillV.textContent = String(verifyList.length));
      pillD && (pillD.textContent = String(doneList.length));
      pillCount && (pillCount.textContent = String(S.tab === "done" ? doneList.length : verifyList.length));
    }catch(_){}


    // Espone conteggi per cockpit (Home): DDT clienti da verificare / completati
    try{
      const sig = String(verifyList.length) + "|" + String(doneList.length);
      if (S._countsSig !== sig){
        S._countsSig = sig;
        const payload = { verify: verifyList.length, done: doneList.length, updatedAt: Date.now() };
        try{
          window.HubDaneaDdt = window.HubDaneaDdt || {};
          window.HubDaneaDdt.counts = payload;
        }catch(_){ }
        try{
          window.dispatchEvent(new CustomEvent("HubDaneaDdtCountsUpdated", { detail: payload }));
        }catch(_){ }
      }
    }catch(_){ }

    if (lastMeta){
      if (S.lastFetchedAt) {
        const d = new Date(S.lastFetchedAt);
        lastMeta.textContent = "Lettura Danea: " + (Number.isNaN(d.getTime()) ? S.lastFetchedAt : d.toLocaleString("it-IT"));
      } else {
        lastMeta.textContent = "Lettura Danea: —";
      }
    }

    // se la vista non è aperta, aggiorna solo pill e stop (evita lavoro)
    if (!isActive) return;

    // LIST rendering
    if (!tbody) return;

    if (S.tab === "done"){
      const filtered = doneList.filter(x => {
        const num = norm(x?.number || x?.docNum || x?.num);
        const date = norm(x?.date || x?.docDate || "");
        const cust = norm(x?.customer || x?.customerName || x?.client || "");
        const wh = norm(x?.warehouse || x?.magazzino || "");
        const k = norm(x?.key || x?._id || "");
        if (!search) return true;
        return (num && num.includes(search)) || (date && date.includes(search)) || (cust && cust.includes(search)) || (wh && wh.includes(search)) || (k && k.includes(search));
      });

      if (meta) meta.textContent = `${filtered.length} DDT completati`;

      tbody.innerHTML = filtered.length ? filtered.map(c => {
        const k = String(c.key || c._id || "");
        const date = String(c.date || "");
        const number = String(c.number || "");
        const cust = String(c.customer || "");
        const wh = String(c.warehouse || (S.cacheMap.get(c.key)?.warehouse) || "");
        const rows = Array.isArray(c.rows) ? c.rows : [];
        const n = rows.length;

        const outSync = isCompletedOutOfSync(c);
        const rowCls = outSync ? "daneaRowBad" : "daneaRowOk";
        const dotCls = outSync ? "bad" : "ok";
        const stText = outSync ? "AGGIORNATO" : "OK";
        const btnResync = outSync
          ? `<button class="btn btn-secondary btn-xs jsDaneaResyncDone" data-key="${escAttr(k)}" type="button">Riallinea</button>`
          : "";

        return `<tr class=\"jsDaneaRow ${rowCls}\" data-key=\"${escAttr(k)}\" data-mode=\"done\" title="Apri">
          <td data-label="Data">${esc(fmtDateIT(date) || "—")}</td>
          <td data-label="Numero"><span class="kbd">${esc(number || "—")}</span></td>
          <td data-label="Cliente">${esc(cust || "—")}</td>
          <td data-label="Magazzino">${esc((wh || "").trim() || "—")}</td>
          <td data-label="Righe" class="qty">${Number(n||0).toLocaleString("it-IT")}</td>
          <td data-label="Stato" class="qty"><span class="dot ${dotCls}"></span>${stText}</td>
          <td data-label="" style="text-align:right;">
            ${btnResync}
            <button class="btn btn-ghost btn-xs jsDaneaOpen" data-key="${escAttr(k)}" data-mode="done" type="button">Apri</button>
            <button class="btn btn-danger btn-xs jsDaneaDeleteDone" data-key="${escAttr(k)}" type="button">Elimina</button>
          </td>
        </tr>`;
      }).join("") : `<tr><td class="td-muted" colspan="7">${search ? "Nessun completato trovato." : "Nessun DDT completato."}</td></tr>`;
      return;
    }

    // verify tab
    const filtered = verifyList.filter(d => {
      const num = norm(d.number);
      const date = norm(d.date);
      const cust = norm(d.customer);
      const wh = norm(d.warehouse);
      if (!search) return true;
      return (num && num.includes(search)) || (date && date.includes(search)) || (cust && cust.includes(search)) || (wh && wh.includes(search));
    });

    if (meta) meta.textContent = `${filtered.length} DDT da verificare`;

    tbody.innerHTML = filtered.length ? filtered.map(d => {
      const st = ddtStatus(d);
      const ci = ddtCompletionInfo(d);
      const okDot = st.ok ? '<span class="dot ok"></span>' : (ci.onlyNoCode ? '<span class="dot warn"></span>' : '<span class="dot bad"></span>');
      const stTxt = `${st.green}/${st.total}`;
      const btnDisabled = ci.canComplete ? "" : "disabled";
      const rowCls = st.ok ? 'daneaRowOk' : (ci.onlyNoCode ? 'daneaRowWarn' : 'daneaRowBad');
      return `<tr class=\"jsDaneaRow ${rowCls}\" data-key=\"${escAttr(d.key)}\" data-mode=\"verify\" title="Apri">
        <td data-label="Data">${esc(fmtDateIT(d.date) || "—")}</td>
        <td data-label="Numero"><span class="kbd">${esc(d.number || "—")}</span></td>
        <td data-label="Cliente">${esc(d.customer || "—")}</td>
        <td data-label="Magazzino">${esc(String(d.warehouse || "").trim() || "—")}</td>
        <td data-label="Righe" class="qty">${Number((d.rows||[]).length||0).toLocaleString("it-IT")}</td>
        <td data-label="Stato" class="qty">${okDot} ${esc(stTxt)}</td>
        <td data-label="" style="text-align:right;">
          <button class="btn btn-secondary btn-xs jsDaneaOpen" data-key="${escAttr(d.key)}" data-mode="verify" type="button">Apri</button>
          <button class="btn btn-primary btn-xs jsDaneaSendFromList" data-key="${escAttr(d.key)}" type="button" ${btnDisabled}>Completa</button>
        </td>
      </tr>`;
    }).join("") : `<tr><td class="td-muted" colspan="7">${(!S.cacheReady) ? "Caricamento DDT da Firebase…" : (search ? "Nessun DDT trovato." : ((S.lastParsedCount > 0 && S.lastSyncError) ? ("Trovati " + Number(S.lastParsedCount||0).toLocaleString("it-IT") + " DDT nell’XML ma non salvati su Firebase (rules).") : "Nessun DDT su Firebase."))}</td></tr>`;
  }

  function renderDetail(ddt, mode){
    const title = $("daneaDetTitle");
    const sub = $("daneaDetSubtitle");
    const tbody = $("daneaItemsTbody");
    const btnSend = $("btnDaneaSend");
    const foot = $("daneaDetFooter");

    if (!ddt || !tbody) return;

    const isDone = (mode === "done");
    const rows = Array.isArray(ddt.rows) ? ddt.rows : [];

    // title + subtitle
    if (title) title.textContent = isDone ? "DDT (completato)" : "DDT (da verificare)";
    if (sub) sub.textContent = `Numero ${ddt.number || "—"} • ${fmtDateIT(ddt.date || "")} • ${ddt.customer || "—"} • ${ddt.warehouse || "—"}`;

    // send button
    if (btnSend){
      btnSend.style.display = isDone ? "none" : "";
      const st = ddtStatus(ddt);
      const ci = ddtCompletionInfo(ddt);
      btnSend.disabled = !ci.canComplete;
      btnSend.textContent = (S.autoDischarge ? "Completa (scarica)" : "Completa (senza scarico)");
    }
    tbody.innerHTML = rows.length ? rows.map(r => {
      const code = String(r.code || "").trim();
      const desc = String(r.desc || "").trim();
      const qtyDisp = (r.qty != null && Number.isFinite(Number(r.qty))) ? Number(r.qty).toLocaleString("it-IT", { maximumFractionDigits: 2 }) : (r.qtyRaw || "—");
      const uom = String(r.uom || "").trim() || "—";

      const st = isRowConfigured(r, ddt);
      const dot = st.ok ? '<span class="dot ok"></span>' : '<span class="dot bad"></span>';

      const fidRow = String(st.fp?.id || st.fp?._id || "").trim();
      const rowWhy = String(st.why || "");
      const rowCls = st.ok ? '' : ' daneaRowBad';
      const rowStyle = ' style="cursor:pointer;"';
      let rowTitle = st.ok ? "Apri distinta base" : "Configura distinta base";
      if (st.why === "nocode"){
        rowTitle = "Manca il codice articolo nell’XML (correggi in Danea/Easyfatt)";
      } else if (st.why === "agent_stock"){
        const have = Number(st.stock || 0);
        const need = Number(st.need || 0);
        rowTitle = `Scorta PF insufficiente: disponibili ${have} • richiesti ${need}`;
      } else if (st.why === "agent"){
        rowTitle = "Apri prodotto finito";
      }

      let act = "";
      if (st.why === "nocode"){
        act = `<span class="td-muted">Manca codice</span>`;
      } else if (st.why === "missing"){
        act = `<button class="btn btn-secondary btn-xs jsDaneaImportFp" data-code="${escAttr(code)}" data-desc="${escAttr(desc)}" type="button">Importa</button>`;
      } else if (st.why === "empty"){
        const fid = String(st.fp?.id || st.fp?._id || "").trim();
        act = `<button class="btn btn-secondary btn-xs jsDaneaConfigFp" data-fpid="${escAttr(fid)}" type="button">Configura</button>`;
      } else if (st.why === "agent_stock"){
        act = `<button class="btn btn-secondary btn-xs jsDaneaGoFinishedInv" data-code="${escAttr(code)}" type="button">Inventario PF</button>`;
      } else {
        const fid = String(st.fp?.id || st.fp?._id || "").trim();
        act = fid ? `<button class="btn btn-ghost btn-xs jsDaneaOpenFp" data-fpid="${escAttr(fid)}" type="button">Apri</button>` : `<span class="td-muted">OK</span>`;
      }

      return `<tr class="jsDaneaItemRow${rowCls}" data-code="${escAttr(code)}" data-desc="${escAttr(desc)}" data-fpid="${escAttr(fidRow)}" data-why="${escAttr(rowWhy)}" title="${escAttr(rowTitle)}"${rowStyle}>
        <td data-label="">${dot}</td>
        <td data-label="Codice"><span class="kbd">${esc(code || "—")}</span></td>
        <td data-label="Articolo">${esc(desc || "—")}</td>
        <td data-label="Q.tà" class="qty">${esc(qtyDisp)}</td>
        <td data-label="U.M.">${esc(uom)}</td>
        <td data-label="Azioni" style="text-align:right;">${act}</td>
      </tr>`;
    }).join("") : `<tr><td class="td-muted" colspan="6">Nessuna riga nel DDT.</td></tr>`;

    if (foot){
      const st = ddtStatus(ddt);
      const ci = ddtCompletionInfo(ddt);
      const autoOn = !!S.autoDischarge;
      const isAgenti = isAgentWarehouseDdt(ddt);
      const hasNoCode = rows.some(r => !String(r?.code || "").trim());

      let msg = "";
      if (isDone){
        msg = "Questo DDT è già stato scaricato: eliminandolo (in tab Completati) si resetta lo scarico.";
      } else if (st.ok){
        msg = autoOn
          ? (isAgenti
              ? "Tutte le righe sono OK: puoi completare e scaricare SOLO prodotti finiti (Magazzino agenti)."
              : "Tutte le righe sono configurate: puoi completare e scaricare componenti.")
          : "Tutte le righe sono configurate: puoi completare (scarico automatico DISATTIVATO).";
      } else if (ci.onlyNoCode){
        msg = autoOn
          ? "Ci sono righe senza codice articolo (es. resi muletti/aspirapolveri): puoi completare comunque. Le righe senza codice verranno ignorate nello scarico."
          : "Ci sono righe senza codice articolo (es. resi muletti/aspirapolveri): puoi completare comunque (scarico automatico DISATTIVATO).";
      } else {
        msg = isAgenti
          ? "Controlla le righe rosse: per Magazzino agenti serve il prodotto finito importato E giacenza PF sufficiente."
          : "Configura le righe rosse (distinta base) per poter completare.";
        if (hasNoCode){
          msg += " (In più: ci sono righe senza codice nell’XML — se è merce va corretto in Danea/Easyfatt.)";
        }
      }
      foot.textContent = msg;
    }
  }

  function openDetailByKey(key, mode){
    const k = String(key || "").trim();
    if (!k) return;

    if (mode === "done"){
      const c = (S.completed || []).find(x => String(x?.key || x?._id || "") === k) || null;
      if (!c) return;
      S.selectedKey = k;
      S.selected = {
        key: k,
        number: String(c.number || ""),
        date: String(c.date || ""),
        customer: String(c.customer || ""),
        rows: Array.isArray(c.rows) ? c.rows : [],
        warehouse: c.warehouse || (S.cacheMap.get(c.key)?.warehouse) || "",
        movementIds: Array.isArray(c.movementIds) ? c.movementIds : [],
        finishedMovementIds: Array.isArray(c.finishedMovementIds) ? c.finishedMovementIds : []
      };
      setDetailOpen(true);
      renderDetail(S.selected, "done");
      return;
    }

    const d = (S.cache || []).find(x => String(x?.key || "") === k) || null;
    if (!d) return;
    S.selectedKey = k;
    S.selected = d;
    setDetailOpen(true);
    renderDetail(S.selected, "verify");
  }

  async function maybeAutoImportFinishedProducts(ddts){
    const H = S.hub;
    if (!H || !H.fb || !H.fb.db || !H.FS) return;
    if (!H.fb.user) return;

    // best-effort: crea placeholder per codici nuovi (una sola volta per fetch)
    try{
      const { addDoc, collection, serverTimestamp } = H.FS;
      const col = collection(H.fb.db, "orgs", H.ORG_ID, "finishedProducts");

      const toCreate = [];
      for (const d of (ddts || [])){
        for (const r of (d.rows || [])){
          const code = String(r.code || "").trim();
          if (!code) continue;
          const low = code.toLowerCase();
          if (S.fpByCode.has(low)) continue;
          toCreate.push({ code, name: String(r.desc || code).trim(), uom: String(r.uom || "").trim() });
        }
      }

      // de-dup in-memory
      const seen = new Set();
      const uniq = [];
      for (const x of toCreate){
        const k = String(x.code || "").toLowerCase();
        if (!k || seen.has(k)) continue;
        seen.add(k);
        uniq.push(x);
      }

      for (const x of uniq){
        // ricontrollo (in caso di race con snapshot)
        if (S.fpByCode.has(String(x.code||"").toLowerCase())) continue;
        const payload = {
          name: x.name,
          nameLower: x.name.toLowerCase(),
          updatedAt: serverTimestamp(),
          updatedBy: H.fb.user.email || H.fb.user.uid || "",
          createdAt: serverTimestamp(),
          createdBy: H.fb.user.email || H.fb.user.uid || ""
        };
        if (x.code){
          payload.code = x.code;
          payload.codeLower = String(x.code).toLowerCase();
        }
        if (x.uom) payload.uom = x.uom;
        // components vuoti (non configurato)
        payload.components = [];
        await addDoc(col, payload);
      }
    }catch(e){
      // silenzioso: se regole non permettono, non bloccare la lettura XML
      try{ console.warn("auto-import finishedProducts skipped", e); }catch(_){}
    }
  }

  function parseFraction(v){
    const s = String(v || "").trim();
    if (!s) return null;
    // 1/20
    const m = s.match(/^(-?\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)$/);
    if (m){
      const a = Number(m[1].replace(",", "."));
      const b = Number(m[2].replace(",", "."));
      if (Number.isFinite(a) && Number.isFinite(b) && b !== 0) return a / b;
    }
    // number with comma
    const n = Number(s.replace(/\./g,"").replace(",", "."));
    if (Number.isFinite(n)) return n;
    return null;
  }

  function compQtyPerUnit(comp){
    const c = comp || {};
    if (c.qty != null && Number.isFinite(Number(c.qty))) return Number(c.qty);
    const raw = c.qtyRaw || c.qtaRaw || "";
    const p = parseFraction(raw);
    if (p != null && Number.isFinite(p)) return p;
    return null;
  }

    async function sendSelectedFromDetail(){
    if (S.busy) return;
    const ddt = S.selected;
    if (!ddt || !ddt.key) return;

    const H = S.hub;
    if (!H || !H.fb || !H.fb.db || !H.FS) { alert("Hub non pronto"); return; }
    if (!H.fb.user) {
      try{ window.HubInv?.showToast?.("Accedi con Google per inviare", "warn"); }catch(_){ alert("Accedi con Google"); }
      return;
    }

    cacheCompletedMap();
    if (S.completedMap.has(ddt.key)) { alert("Questo DDT risulta gia' completato."); return; }

    const st = ddtStatus(ddt);
    const ci = ddtCompletionInfo(ddt);
    if (!ci.canComplete) { alert("Non tutte le righe sono configurate (cerchi rossi)."); return; }
    const autoOn = !!S.autoDischarge;
    const noCodeRows = Number(ci.noCode || 0);
    const onlyNoCode = !!ci.onlyNoCode;
    const isAgenti = isAgentWarehouseDdt(ddt);

    
    const extraNoCode = (onlyNoCode && noCodeRows > 0)
      ? `

⚠️ Righe senza codice articolo: ${noCodeRows}
• Queste righe verranno ignorate nello scarico (tipico caso: resi muletti/aspirapolveri).`
      : "";

const msgAuto = isAgenti ? `Completare e scaricare SOLO prodotti finiti?

• Magazzino: ${ddt.warehouse || "Magazzino agenti"}
• Verranno creati SOLO movimenti su inventario PF
• NON verranno scaricati imballaggi o materie prime
• Se la giacenza PF non basta, il DDT NON viene completato

DDT ${ddt.number} del ${fmtDateIT(ddt.date)}
Righe: ${st.total}${extraNoCode}` : `Completare e scaricare?

• Magazzino: ${ddt.warehouse || "Magazzino produzione"}
• Verranno scaricati SOLO imballaggi e materie prime (distinta base/categoria)
• NON verranno scaricati prodotti finiti
• Se manca la distinta base, il DDT NON viene completato

DDT ${ddt.number} del ${fmtDateIT(ddt.date)}
Righe: ${st.total}${extraNoCode}`;

    const msgManual = `Completare SENZA scarico automatico?

• Il DDT finira' in "Completati"
• NON verranno creati movimenti di inventario

DDT ${ddt.number} del ${fmtDateIT(ddt.date)}
Righe: ${st.total}${extraNoCode}`;

    const ok = confirm(autoOn ? msgAuto : msgManual);
    if (!ok) return;

    S.busy = true;
    try{
      const { addDoc, setDoc, doc, collection, serverTimestamp, getDocs, query, orderBy } = H.FS;

      // Se lo scarico automatico e' disattivato: segna solo come completato (senza movimenti)
      if (!autoOn){
        const doneId = encodeURIComponent(String(ddt.key || '').trim());
        const doneRef = doc(H.fb.db, 'orgs', H.ORG_ID, 'daneaDdtCompleted', doneId);
        await setDoc(doneRef, {
          key: String(ddt.key || '').trim(),
          number: String(ddt.number || '').trim(),
          date: String(ddt.date || '').trim(),
          customer: String(ddt.customer || '').trim(),
          rows: (ddt.rows || []).map(x => ({
            idx: (x && x.idx != null) ? x.idx : null,
            code: x.code || '',
            desc: x.desc || '',
            qty: x.qty ?? null,
            qtyRaw: x.qtyRaw || '',
            uom: x.uom || '',
            unitNet: (x && x.unitNet != null) ? x.unitNet : null,
            unitGross: (x && x.unitGross != null) ? x.unitGross : null,
            vatPerc: (x && x.vatPerc != null) ? x.vatPerc : null,
            net: (x && x.net != null) ? x.net : null,
            vat: (x && x.vat != null) ? x.vat : null,
            gross: (x && x.gross != null) ? x.gross : null
          })),
          netTotal: (ddt && ddt.netTotal != null) ? ddt.netTotal : null,
          vatTotal: (ddt && ddt.vatTotal != null) ? ddt.vatTotal : null,
          grossTotal: (ddt && ddt.grossTotal != null) ? ddt.grossTotal : null,
          currency: String(ddt.currency || 'EUR'),
          warehouse: String(ddt.warehouse || '').trim(),
          allocations: [],
          finishedAllocations: [],
          xmlHash: String(ddt.xmlHash || ddt.hash || ''),
          movementIds: [],
          finishedMovementIds: [],
          autoDischarge: false,
          createdAt: serverTimestamp(),
          createdBy: H.fb.user.email || H.fb.user.uid
        }, { merge: true });

        try{ window.HubInv?.showToast?.('DDT completato (senza scarico)'); }catch(_){ }
        setDetailOpen(false);
        setTab('done');
        await fetchNow(true);
        return;
      }

      // 1) Carica inventario PF e crea disponibilita' (sede unica)
      let fpMovs = (H.state && Array.isArray(H.state.finishedMovements)) ? H.state.finishedMovements : [];
      if (!fpMovs.length){
        try{
          const col = collection(H.fb.db, 'orgs', H.ORG_ID, 'finishedInventoryMovements');
          const q = query(col, orderBy('createdAt'));
          const snap = await getDocs(q);
          fpMovs = snap.docs.map(d => {
            const data = d.data() || {};
            return { id: d.id, type: data.type || 'IN', code: data.code || '', qty: data.qty };
          });
          if (H.state) H.state.finishedMovements = fpMovs;
        }catch(e){ try{ console.warn('fetch finishedInventoryMovements failed', e); }catch(_){ } }
      }

      const availFp = new Map();
      for (const mv of (fpMovs || [])){
        const code = String(mv && mv.code || '').trim();
        if (!code) continue;
        const low = code.toLowerCase();
        const q = (mv && mv.qty != null && Number.isFinite(Number(mv.qty))) ? Math.round(Number(mv.qty)) : 0;
        if (!q) continue;
        const delta = (String(mv.type || '').toUpperCase() === 'OUT') ? -q : q;
        availFp.set(low, (availFp.get(low) || 0) + delta);
      }

      // 2) Calcola fabbisogni
      // - Magazzino agenti: SOLO PF (serve giacenza sufficiente, altrimenti NON completabile)
      // - Altri magazzini: SOLO componenti (imballaggi + materie prime). NON scarica PF
      const req = new Map(); // componenti: codeLower -> {code,name,uom,qtyFloat}
      const reqFp = new Map(); // PF: codeLower -> {code,name,uom,qtyInt}

      if (isAgenti){
        // Somma per codice (gestisce piu' righe con lo stesso PF)
        for (const r of (ddt.rows || [])){
          const code = String(r.code || '').trim();
          if (!code) continue;

          const qtyLine = (r.qty != null && Number.isFinite(Number(r.qty))) ? Number(r.qty) : parseFraction(r.qtyRaw);
          const qLine = (qtyLine != null && Number.isFinite(qtyLine)) ? qtyLine : 0;
          if (qLine <= 0) continue;

          const fp = getFpForRow(r);
          if (!fp) continue;

          const qInt = Math.round(qLine);
          if (qInt <= 0) continue;

          const low = code.toLowerCase();
          const name = String(fp.name || fp.nome || r.desc || code).trim() || code;
          const uom = String(fp.uom || r.uom || 'pz').trim() || 'pz';
          const cur = reqFp.get(low) || { code, name, uom, qtyInt: 0 };
          cur.qtyInt += qInt;
          if (!cur.name) cur.name = name;
          if (!cur.uom) cur.uom = uom;
          reqFp.set(low, cur);
        }

        // Validazione giacenza PF (non si puo' andare in negativo su Magazzino agenti)
        for (const it of Array.from(reqFp.values())){
          const low = String(it.code || '').trim().toLowerCase();
          const need = Math.max(0, Math.round(Number(it.qtyInt) || 0));
          const have = Math.max(0, Math.round(Number(availFp.get(low) || 0)));
          if (need > have){
            alert(`Magazzino agenti: giacenza PF insufficiente per ${it.code} — ${it.name || ''}

Richiesti: ${need.toLocaleString('it-IT')} ${String(it.uom||'').trim()}
Disponibili: ${have.toLocaleString('it-IT')}`);
            return;
          }
        }
      } else {
        // Magazzino produzione / altri: SOLO componenti (imballaggi + materie prime). Nessuno scarico PF.
        for (const r of (ddt.rows || [])){
          const code = String(r.code || '').trim();
          if (!code) continue;

          const qtyLine = (r.qty != null && Number.isFinite(Number(r.qty))) ? Number(r.qty) : parseFraction(r.qtyRaw);
          const qLine = (qtyLine != null && Number.isFinite(qtyLine)) ? qtyLine : 0;
          if (qLine <= 0) continue;

          const fp = getFpForRow(r);
          if (!fp) continue;

          const qInt = Math.round(qLine);
          if (qInt <= 0) continue;

          const comps = getFpComponents(fp);
          if (!comps || !comps.length){
            alert(`Distinta base mancante per ${code} (${fp.name || fp.nome || ''}).

Per questo magazzino vengono scaricati SOLO componenti (imballaggi/materie prime).`);
            return;
          }

          for (const c of comps){
            const cCode = String(c.code || '').trim();
            if (!cCode) continue;
            if (!__ddtIsAllowedComponentCode(cCode)) continue;

            const per = compQtyPerUnit(c);
            if (per == null || !Number.isFinite(per) || per <= 0) continue;

            const add = per * qInt;
            const clow = cCode.toLowerCase();
            let name0 = String(c.name || c.articolo || cCode).trim();
            try{
              if (typeof getDisplayNameForCode === "function"){
                const dn = getDisplayNameForCode(cCode, name0 || cCode);
                if (dn) name0 = dn;
              }
            }catch(_){}
            const cur = req.get(clow) || { code: cCode, name: name0, uom: String(c.uom || '').trim(), qty: 0 };
            cur.qty += add;
            if (!cur.name) cur.name = cCode;
            if (!cur.uom) cur.uom = String(c.uom || '').trim();
            req.set(clow, cur);
          }
        }
      }

      if (!req.size && !reqFp.size){
        // Nessun movimento calcolabile: tipico caso DDT con sole righe senza codice (es. resi muletti/aspirapolveri)
        // o righe con quantità non scaricabile. In questo caso completiamo comunque SENZA creare movimenti.
        const doneId = encodeURIComponent(String(ddt.key || '').trim());
        const doneRef = doc(H.fb.db, 'orgs', H.ORG_ID, 'daneaDdtCompleted', doneId);
        await setDoc(doneRef, {
          key: String(ddt.key || '').trim(),
          number: String(ddt.number || '').trim(),
          date: String(ddt.date || '').trim(),
          customer: String(ddt.customer || '').trim(),
          rows: (ddt.rows || []).map(x => ({
            idx: (x && x.idx != null) ? x.idx : null,
            code: x.code || '',
            desc: x.desc || '',
            qty: x.qty ?? null,
            qtyRaw: x.qtyRaw || '',
            uom: x.uom || '',
            unitNet: (x && x.unitNet != null) ? x.unitNet : null,
            unitGross: (x && x.unitGross != null) ? x.unitGross : null,
            vatPerc: (x && x.vatPerc != null) ? x.vatPerc : null,
            net: (x && x.net != null) ? x.net : null,
            vat: (x && x.vat != null) ? x.vat : null,
            gross: (x && x.gross != null) ? x.gross : null
          })),
          netTotal: (ddt && ddt.netTotal != null) ? ddt.netTotal : null,
          vatTotal: (ddt && ddt.vatTotal != null) ? ddt.vatTotal : null,
          grossTotal: (ddt && ddt.grossTotal != null) ? ddt.grossTotal : null,
          currency: String(ddt.currency || 'EUR'),
          warehouse: String(ddt.warehouse || '').trim(),
          allocations: [],
          finishedAllocations: [],
          xmlHash: String(ddt.xmlHash || ddt.hash || ''),
          movementIds: [],
          finishedMovementIds: [],
          autoDischarge: false,
          createdAt: serverTimestamp(),
          createdBy: H.fb.user.email || H.fb.user.uid
        }, { merge: true });

        try{
          const rr = Array.isArray(ddt.rows) ? ddt.rows : [];
          const allNoCode = !!(rr.length && rr.every(x => !String(x?.code || '').trim()));
          window.HubInv?.showToast?.(allNoCode ? 'DDT completato (senza prodotti finiti)' : 'DDT completato (nessun movimento)');
        }catch(_){ }

        setDetailOpen(false);
        setTab('done');
        await fetchNow(true);
        return;
      }

      // 3) Componenti: calcola disponibilita' per sede e valida scorte
      const movementIds = [];
      const allocations = [];

      if (req.size){
        let movs = (H.state && Array.isArray(H.state.movements)) ? H.state.movements : [];
        if (!movs.length){
          try{
            const col = collection(H.fb.db, 'orgs', H.ORG_ID, 'inventoryMovements');
            const q = query(col, orderBy('createdAt'));
            const snap = await getDocs(q);
            movs = snap.docs.map(d => {
              const data = d.data() || {};
              // NB: serve anche "customer" per scalare correttamente la giacenza
              // (altrimenti lo scarico finisce su un cliente fittizio e la riga reale resta invariata)
              return { id: d.id, type: data.type || 'IN', code: data.code || '', qty: data.qty, warehouse: data.warehouse || '', customer: data.customer || '' };
            });
            if (H.state) H.state.movements = movs;
          }catch(e){ try{ console.warn('fetch inventoryMovements failed', e); }catch(_){ } }
        }

        if (!movs.length){
          alert('Inventario non pronto: movimenti non caricati.');
          return;
        }

        const _normWh = (w) => {
          try{ if (H && typeof H.normalizeWarehouse === 'function') return H.normalizeWarehouse(w); }catch(_){ }
          const ss = String(w || '').trim().toLowerCase();
          if (ss.includes('prisma')) return 'prisma';
          if (ss.includes('conca') || ss.includes('concamarise')) return 'concamarise';
          return 'cerea';
        };
        const _safeInt = (v) => {
          const n = parseInt(String(v||'').replace(/[^0-9\-]/g,''), 10);
          return Number.isFinite(n) ? n : 0;
        };

        const avail = { cerea: new Map(), concamarise: new Map(), prisma: new Map() };
        // Disponibilita' per customer: ci serve per fare OUT sullo stesso "Fornitore" della giacenza
        // (cosi' la riga in inventario scende davvero, es. 7 -> 5, invece di restare 7 e creare una riga "Scarico DDT")
        const availCust = { cerea: new Map(), concamarise: new Map(), prisma: new Map() }; // codeLower -> Map(customerKey -> {customer, qty})
        const anyCustomerByCode = new Map(); // fallback best-effort: codeLower -> customer
        const _whKeys = ['cerea', 'concamarise', 'prisma'];
        const _whMap = (box, wh) => box[(wh === 'prisma' || wh === 'concamarise' || wh === 'cerea') ? wh : 'cerea'] || box.cerea;
        for (const mv of movs){
          const code = String(mv && mv.code || '').trim();
          if (!code) continue;
          const low = code.toLowerCase();
          const w = _normWh(mv.warehouse || mv.site || mv.magazzino || mv.location || '');
          const q = _safeInt(mv.qty);
          if (!q) continue;
          const delta = (String(mv.type || '').toUpperCase() === 'OUT') ? -q : q;
          const m = _whMap(avail, w);
          m.set(low, (m.get(low) || 0) + delta);

          // customer-aware availability
          const custRaw = String((mv && (mv.customer || mv.supplierName || mv.supplier)) || '').trim();
          if (custRaw) anyCustomerByCode.set(low, custRaw);
          const mCust = _whMap(availCust, w);
          let byCust = mCust.get(low);
          if (!byCust){ byCust = new Map(); mCust.set(low, byCust); }
          const ck = custRaw.toLowerCase();
          const rec = byCust.get(ck) || { customer: custRaw, qty: 0 };
          rec.qty = _safeInt(rec.qty) + delta;
          if (!rec.customer && custRaw) rec.customer = custRaw;
          byCust.set(ck, rec);
        }

        const needList = Array.from(req.values()).map(it => {
          const qtyInt = Math.round(Number(it.qty) || 0);
          return Object.assign({}, it, { qtyInt });
        }).filter(x => x.qtyInt);

        for (const it of needList){
          const low = String(it.code || '').trim().toLowerCase();
          const aC = Math.max(0, _safeInt(avail.cerea.get(low)));
          const aK = Math.max(0, _safeInt(avail.concamarise.get(low)));
          const aP = Math.max(0, _safeInt(avail.prisma.get(low)));
          const tot = aC + aK + aP;
          if (tot < it.qtyInt){
            alert(`Scorta insufficiente per ${it.code} — ${it.name || ''}\n\nRichiesti: ${it.qtyInt.toLocaleString('it-IT')} ${String(it.uom||'').trim()}\nDisponibili: ${(tot).toLocaleString('it-IT')} (Cerea ${aC.toLocaleString('it-IT')}, Concamarise ${aK.toLocaleString('it-IT')}, Prisma ${aP.toLocaleString('it-IT')})`);
            return;
          }
        }

        // 4) crea movimenti OUT componenti (split automatico tra sedi)
        const movCol = collection(H.fb.db, 'orgs', H.ORG_ID, 'inventoryMovements');
        const noteBase = `Scarico componenti per DDT ${ddt.number} del ${fmtDateIT(ddt.date)} (DaneaXML)`;

        for (const it of needList){
          const low = String(it.code || '').trim().toLowerCase();
          let need = it.qtyInt;

          const availableByWh = {};
          _whKeys.forEach(wh => {
            availableByWh[wh] = Math.max(0, _safeInt(_whMap(avail, wh).get(low)));
          });

          const order = _whKeys.slice().sort((a,b) => ((availableByWh[b] || 0) - (availableByWh[a] || 0)) || a.localeCompare(b));
          const taken = { cerea: 0, concamarise: 0, prisma: 0 };

          const takeFrom = (wh) => {
            if (need <= 0) return 0;
            const cur = Math.max(0, _safeInt(availableByWh[wh]));
            const take = Math.min(need, cur);
            if (take <= 0) return 0;
            need -= take;
            availableByWh[wh] = cur - take;
            taken[wh] = (taken[wh] || 0) + take;
            return take;
          };

          for (const wh of order){
            if (need <= 0) break;
            takeFrom(wh);
          }

          _whKeys.forEach(wh => {
            _whMap(avail, wh).set(low, availableByWh[wh] || 0);
          });

          allocations.push({ code: it.code, name: it.name || it.code, uom: String(it.uom||'').trim(), qty: it.qtyInt, byWarehouse: { cerea: taken.cerea || 0, concamarise: taken.concamarise || 0, prisma: taken.prisma || 0 } });

          const pickCustomerForWarehouse = (wh) => {
            try{
              const mm = _whMap(availCust, wh);
              const byCust = mm.get(low);
              if (byCust && byCust.size){
                let bestKey = null;
                let bestQty = 0;
                let bestName = '';
                for (const [ck, rec] of byCust.entries()){
                  const q0 = _safeInt(rec && rec.qty);
                  if (q0 > bestQty){
                    bestQty = q0;
                    bestKey = ck;
                    bestName = String(rec && rec.customer || '').trim();
                  }
                }
                if (bestKey != null && bestQty > 0) return { ck: bestKey, customer: bestName };
              }
            }catch(_){ }
            const fb = String(anyCustomerByCode.get(low) || '').trim();
            return { ck: fb.toLowerCase(), customer: fb };
          };

          // aggiorna la disponibilita' per customer (best-effort) per restare coerenti in caso di piu' righe
          const decAvailCust = (wh, sel, qtyOut) => {
            if (!sel || !qtyOut) return;
            const mm = _whMap(availCust, wh);
            let byCust = mm.get(low);
            if (!byCust){ byCust = new Map(); mm.set(low, byCust); }
            const ck = (sel.ck != null) ? String(sel.ck) : String(sel.customer || '').trim().toLowerCase();
            const rec0 = byCust.get(ck) || { customer: sel.customer || '', qty: 0 };
            rec0.qty = _safeInt(rec0.qty) - _safeInt(qtyOut);
            if (!rec0.customer && sel.customer) rec0.customer = sel.customer;
            byCust.set(ck, rec0);
          };

          const customerByWarehouse = {};
          for (const wh of _whKeys){
            const qtyTaken = taken[wh] || 0;
            if (!qtyTaken) continue;
            const sel = pickCustomerForWarehouse(wh);
            customerByWarehouse[wh] = sel;
            decAvailCust(wh, sel, qtyTaken);
          }

          const makePayload = (warehouse, qtyInt, customerName) => ({
            type: 'OUT',
            // IMPORTANT: usa il customer/fornitore della giacenza reale, cosi' la riga scende (es. 7 -> 5)
            customer: String(customerName || '').trim(),
            code: it.code,
            item: it.name || it.code,
            uom: String(it.uom || '').trim(),
            qtyRaw: `${it.qty} ${String(it.uom||'').trim()}`.trim(),
            qty: qtyInt,
            date: String(ddt.date || '').trim(),
            note: noteBase,
            source: 'DaneaXML',
            rawText: '',
            warehouse: warehouse,
            docType: 'DDT',
            docNum: String(ddt.number || '').trim(),
            docDateRaw: String(ddt.date || '').trim(),
            daneaDdtKey: String(ddt.key || '').trim(),
            createdAt: serverTimestamp(),
            createdBy: H.fb.user.email || H.fb.user.uid
          });

          for (const wh of _whKeys){
            const qtyTaken = taken[wh] || 0;
            if (qtyTaken <= 0) continue;
            const sel = customerByWarehouse[wh] || { customer: '' };
            const ref = await addDoc(movCol, makePayload(wh, qtyTaken, (sel && sel.customer) || ''));
            if (ref && ref.id) movementIds.push(ref.id);
          }
        }
      }

      // 4b) Prodotti finiti: crea movimenti OUT su sede unica
      const finishedMovementIds = [];
      const finishedAllocations = [];
      if (reqFp.size){
        const col = collection(H.fb.db, 'orgs', H.ORG_ID, 'finishedInventoryMovements');
        const noteBase = `Scarico prodotti finiti per DDT ${ddt.number} del ${fmtDateIT(ddt.date)} (DaneaXML)`;
        for (const it of Array.from(reqFp.values())){
          if (!it || !it.qtyInt) continue;
          finishedAllocations.push({ code: it.code, name: it.name || it.code, uom: String(it.uom||'').trim(), qty: it.qtyInt, warehouse: 'prodotti_finiti' });
          const payload = {
            type: 'OUT',
            code: it.code,
            item: it.name || it.code,
            uom: String(it.uom || '').trim(),
            qtyRaw: `${it.qtyInt} ${String(it.uom||'').trim()}`.trim(),
            qty: it.qtyInt,
            date: String(ddt.date || '').trim(),
            note: noteBase,
            source: 'DaneaXML',
            warehouse: 'prodotti_finiti',
            docType: 'DDT',
            docNum: String(ddt.number || '').trim(),
            docDateRaw: String(ddt.date || '').trim(),
            daneaDdtKey: String(ddt.key || '').trim(),
            createdAt: serverTimestamp(),
            createdBy: H.fb.user.email || H.fb.user.uid
          };
          const ref = await addDoc(col, payload);
          if (ref && ref.id) finishedMovementIds.push(ref.id);
        }
      }

      // 5) salva completato (id deterministico)
      const doneId = encodeURIComponent(String(ddt.key || '').trim());
      const doneRef = doc(H.fb.db, 'orgs', H.ORG_ID, 'daneaDdtCompleted', doneId);
      await setDoc(doneRef, {
        key: String(ddt.key || '').trim(),
        number: String(ddt.number || '').trim(),
        date: String(ddt.date || '').trim(),
        customer: String(ddt.customer || '').trim(),
        rows: (ddt.rows || []).map(x => ({
          idx: (x && x.idx != null) ? x.idx : null,
          code: x.code || '',
          desc: x.desc || '',
          qty: x.qty ?? null,
          qtyRaw: x.qtyRaw || '',
          uom: x.uom || '',
          unitNet: (x && x.unitNet != null) ? x.unitNet : null,
          unitGross: (x && x.unitGross != null) ? x.unitGross : null,
          vatPerc: (x && x.vatPerc != null) ? x.vatPerc : null,
          net: (x && x.net != null) ? x.net : null,
          vat: (x && x.vat != null) ? x.vat : null,
          gross: (x && x.gross != null) ? x.gross : null
        })),
        netTotal: (ddt && ddt.netTotal != null) ? ddt.netTotal : null,
        vatTotal: (ddt && ddt.vatTotal != null) ? ddt.vatTotal : null,
        grossTotal: (ddt && ddt.grossTotal != null) ? ddt.grossTotal : null,
        currency: String(ddt.currency || 'EUR'),
        warehouse: String(ddt.warehouse || "").trim(),
        allocations: allocations,
        finishedAllocations: finishedAllocations,
        xmlHash: String(ddt.xmlHash || ddt.hash || ''),
        movementIds: movementIds,
        finishedMovementIds: finishedMovementIds,
        autoDischarge: true,
        createdAt: serverTimestamp(),
        createdBy: H.fb.user.email || H.fb.user.uid
      }, { merge: true });

      try{ window.HubInv?.showToast?.('DDT completato e scaricato'); }catch(_){ }
      setDetailOpen(false);
      setTab('done');
      await fetchNow(true);

    }catch(e){
      console.error(e);
      try{ window.HubInv?.showToast?.('Errore completamento DDT', 'err'); }catch(_){ }
      alert('Errore completamento DDT');
    }finally{
      S.busy = false;
    }
  }


// ===== BULK: scarica automaticamente TUTTI i DDT verdi (OK) =====
  async function dischargeAllGreenDdts(opts){
    opts = (opts && typeof opts === "object") ? opts : {};
    const silent = !!opts.silent;

    if (S.busy) return;

    const H = S.hub;
    if (!H || !H.fb || !H.fb.db || !H.FS) {
      if (!silent) alert("Hub non pronto");
      return;
    }

    // procedi anche senza login (auto-mode), ma evita errori in rules
    const actor = (H.fb.user && (H.fb.user.email || H.fb.user.uid)) || "auto";

    cacheCompletedMap();

    if (!S.cacheReady){
      if (!silent){ try{ window.HubInv?.showToast?.("Caricamento DDT da Firebase… riprova tra un attimo", "warn"); }catch(_){ } }
      return;
    }

    const baseVerify = (S.cache || []);
    const verifyList = baseVerify.filter(d => d && d.key && !S.completedMap.has(d.key));
    const green = verifyList.filter(d => {
      try{ return !!ddtStatus(d).ok; }catch(_){ return false; }
    });

    if (!green.length){
      if (!silent){ try{ window.HubInv?.showToast?.("Nessun DDT verde da scaricare", "warn"); }catch(_){ } }
      return;
    }

    green.sort((a,b) => String(a?.date||"").localeCompare(String(b?.date||"")) || String(a?.number||"").localeCompare(String(b?.number||"")));

    if (!silent){
      const ok = confirm(`Scaricare automaticamente ${green.length} DDT verdi?\n\n• Magazzino agenti: scarico SOLO prodotti finiti (serve giacenza)\n• Altri magazzini: scarico SOLO imballaggi e materie prime (distinta base/categoria)\n• I DDT passeranno in "Completati"`);
      if (!ok) return;
    }

    const swEl = $("daneaAutoSwitch");
    const modeWord = S.autoMode ? "AUTO" : "MANUALE";
    const setProg = (n) => { try{ __syncAutoModeUi(`${modeWord} ${n}/${green.length}`); }catch(_){ } };

    S.busy = true;
    try{
      try{ __autoModeSetRunning(true); }catch(_){ }
      try{ if (swEl) swEl.disabled = true; }catch(_){ }
      setProg(0);

      const { addDoc, setDoc, doc, collection, serverTimestamp, getDocs, query, orderBy } = H.FS;

      // 1) Carica inventario componenti (una sola volta)
      let movs = (H.state && Array.isArray(H.state.movements)) ? H.state.movements : [];
      if (!movs.length){
        try{
          const col = collection(H.fb.db, "orgs", H.ORG_ID, "inventoryMovements");
          const q = query(col, orderBy("createdAt"));
          const snap = await getDocs(q);
          movs = snap.docs.map(d => {
            const data = d.data() || {};
            // NB: includo anche "customer" per scalare la giacenza corretta in caso di scarico componenti
            return { id: d.id, type: data.type || "IN", code: data.code || "", qty: data.qty, warehouse: data.warehouse || "", customer: data.customer || "" };
          });
          if (H.state) H.state.movements = movs;
        }catch(e){ try{ console.warn("fetch inventoryMovements failed", e); }catch(_){ } }
      }

      // 2) Carica inventario PF (una sola volta)
      let fpMovs = (H.state && Array.isArray(H.state.finishedMovements)) ? H.state.finishedMovements : [];
      if (!fpMovs.length){
        try{
          const col = collection(H.fb.db, "orgs", H.ORG_ID, "finishedInventoryMovements");
          const q = query(col, orderBy("createdAt"));
          const snap = await getDocs(q);
          fpMovs = snap.docs.map(d => {
            const data = d.data() || {};
            return { id: d.id, type: data.type || "IN", code: data.code || "", qty: data.qty };
          });
          if (H.state) H.state.finishedMovements = fpMovs;
        }catch(e){ try{ console.warn("fetch finishedInventoryMovements failed", e); }catch(_){ } }
      }

      const _normWh = (w) => {
        try{ if (H && typeof H.normalizeWarehouse === "function") return H.normalizeWarehouse(w); }catch(_){ }
        const ss = String(w || "").trim().toLowerCase();
        if (ss.includes("prisma")) return "prisma";
        if (ss.includes("conca") || ss.includes("concamarise")) return "concamarise";
        return "cerea";
      };
      const _safeInt = (v) => {
        const n = parseInt(String(v||"").replace(/[^0-9\-]/g,""), 10);
        return Number.isFinite(n) ? n : 0;
      };

      // Disponibilita' live componenti (cosi' non scarichi piu' del disponibile)
      const avail = { cerea: new Map(), concamarise: new Map(), prisma: new Map() };
      // Disponibilita' anche per customer (fornitore): serve per scalare la riga corretta in inventario
      const availCust = { cerea: new Map(), concamarise: new Map(), prisma: new Map() }; // codeLower -> Map(customerKey -> {customer, qty})
      const anyCustomerByCode = new Map(); // fallback best-effort: codeLower -> customer
      const _whKeys = ["cerea", "concamarise", "prisma"];
      const _whMap = (box, wh) => box[(wh === "prisma" || wh === "concamarise" || wh === "cerea") ? wh : "cerea"] || box.cerea;
      for (const mv of (movs || [])){
        const code = String(mv && mv.code || "").trim();
        if (!code) continue;
        const low = code.toLowerCase();
        const w = _normWh(mv.warehouse || mv.site || mv.magazzino || mv.location || "");
        const q = _safeInt(mv.qty);
        if (!q) continue;
        const delta = (String(mv.type || "").toUpperCase() === "OUT") ? -q : q;
        const m = _whMap(avail, w);
        m.set(low, (m.get(low) || 0) + delta);

        // customer-aware availability
        const custRaw = String((mv && (mv.customer || mv.supplierName || mv.supplier)) || "").trim();
        if (custRaw) anyCustomerByCode.set(low, custRaw);
        const mCust = _whMap(availCust, w);
        let byCust = mCust.get(low);
        if (!byCust){ byCust = new Map(); mCust.set(low, byCust); }
        const ck = custRaw.toLowerCase();
        const rec = byCust.get(ck) || { customer: custRaw, qty: 0 };
        rec.qty = _safeInt(rec.qty) + delta;
        if (!rec.customer && custRaw) rec.customer = custRaw;
        byCust.set(ck, rec);
      }

      // Disponibilita' live PF (sede unica)
      const availFp = new Map();
      for (const mv of (fpMovs || [])){
        const code = String(mv && mv.code || "").trim();
        if (!code) continue;
        const low = code.toLowerCase();
        const q = _safeInt(mv.qty);
        if (!q) continue;
        const delta = (String(mv.type || "").toUpperCase() === "OUT") ? -q : q;
        availFp.set(low, (availFp.get(low) || 0) + delta);
      }

      const movCol = collection(H.fb.db, "orgs", H.ORG_ID, "inventoryMovements");
      const fpCol = collection(H.fb.db, "orgs", H.ORG_ID, "finishedInventoryMovements");

      let doneCount = 0;
      for (let i=0; i<green.length; i++){
        const ddt = green[i];
        if (!ddt || !ddt.key) continue;
        if (S.completedMap.has(ddt.key)) continue;

        const isAgenti = isAgentWarehouseDdt(ddt);

        try{ setProg(doneCount); }catch(_){ }

        // 3) calcola fabbisogni
        // - Magazzino agenti: SOLO PF (serve giacenza sufficiente, altrimenti NON completabile)
        // - Altri magazzini: SOLO componenti (imballaggi + materie prime). NON scarica PF
        const req = new Map();
        const reqFp = new Map();

        if (isAgenti){
          // Somma per codice (gestisce piu' righe con lo stesso PF)
          for (const r of (ddt.rows || [])){
            const code = String(r.code || "").trim();
            if (!code) continue;

            const qtyLine = (r.qty != null && Number.isFinite(Number(r.qty))) ? Number(r.qty) : parseFraction(r.qtyRaw);
            const qLine = (qtyLine != null && Number.isFinite(qtyLine)) ? qtyLine : 0;
            if (qLine <= 0) continue;

            const fp = getFpForRow(r);
            if (!fp) continue;

            const qInt = Math.round(qLine);
            if (qInt <= 0) continue;

            const low = code.toLowerCase();
            const name = String(fp.name || fp.nome || r.desc || code).trim() || code;
            const uom = String(fp.uom || r.uom || "pz").trim() || "pz";
            const cur = reqFp.get(low) || { code, name, uom, qtyInt: 0 };
            cur.qtyInt += qInt;
            reqFp.set(low, cur);
          }

          // Validazione + riserva PF (non si puo' andare in negativo su Magazzino agenti)
          let stockOk = true;
          for (const it of Array.from(reqFp.values())){
            const low = String(it.code || "").trim().toLowerCase();
            const need = Math.max(0, _safeInt(it.qtyInt));
            const have = Math.max(0, _safeInt(availFp.get(low)));
            if (need > have){
              stockOk = false;
              try{ window.HubInv?.showToast?.(`DDT ${ddt.number || "?"}: PF insufficiente per ${it.code} (richiesti ${need}, disponibili ${have})`, "warn"); }catch(_){ }
              break;
            }
          }
          if (!stockOk){
            continue;
          }
          for (const it of Array.from(reqFp.values())){
            const low = String(it.code || "").trim().toLowerCase();
            const need = Math.max(0, _safeInt(it.qtyInt));
            const have = Math.max(0, _safeInt(availFp.get(low)));
            availFp.set(low, have - need);
          }
        } else {
          // Altri magazzini: SOLO componenti (imballaggi + materie prime). Non scarica PF.
          for (const r of (ddt.rows || [])){
            const code = String(r.code || "").trim();
            if (!code) continue;

            const qtyLine = (r.qty != null && Number.isFinite(Number(r.qty))) ? Number(r.qty) : parseFraction(r.qtyRaw);
            const qLine = (qtyLine != null && Number.isFinite(qtyLine)) ? qtyLine : 0;
            if (qLine <= 0) continue;

            const fp = getFpForRow(r);
            if (!fp) continue;

            const qInt = Math.round(qLine);
            if (qInt <= 0) continue;

            const comps = getFpComponents(fp);
            if (!comps || !comps.length){
              if (!silent){
                alert(`DDT ${ddt.number || "?"}: distinta base mancante per ${code}.

Per questo magazzino vengono scaricati SOLO componenti (imballaggi/materie prime).`);
              } else {
                try{ window.HubInv?.showToast?.(`DDT ${ddt.number || "?"}: distinta base mancante per ${code}`, "warn"); }catch(_){ }
              }
              // evita completamenti parziali
              try{ req.clear(); }catch(_){ }
              try{ reqFp.clear(); }catch(_){ }
              break;
            }

            for (const c of comps){
              const cCode = String(c.code || "").trim();
              if (!cCode) continue;
              if (!__ddtIsAllowedComponentCode(cCode)) continue;

              const per = compQtyPerUnit(c);
              if (per == null || !Number.isFinite(per) || per <= 0) continue;

              const add = per * qInt;
              const clow = cCode.toLowerCase();
              let name0 = String(c.name || c.articolo || cCode).trim();
            try{
              if (typeof getDisplayNameForCode === "function"){
                const dn = getDisplayNameForCode(cCode, name0 || cCode);
                if (dn) name0 = dn;
              }
            }catch(_){}
            const cur = req.get(clow) || { code: cCode, name: name0, uom: String(c.uom || "").trim(), qty: 0 };
              cur.qty += add;
              if (!cur.name) cur.name = cCode;
              if (!cur.uom) cur.uom = String(c.uom || "").trim();
              req.set(clow, cur);
            }
          }
        }

        if (!req.size && !reqFp.size){
          try{ window.HubInv?.showToast?.(`DDT ${ddt.number || "?"}: nessun movimento calcolabile`, "warn"); }catch(_){ }
          continue;
        }

        // 4) validazione scorte componenti (se necessari)
        const needList = Array.from(req.values()).map(it => {
          const qtyInt = Math.round(Number(it.qty) || 0);
          return Object.assign({}, it, { qtyInt });
        }).filter(x => x.qtyInt);

        for (const it of needList){
          const low = String(it.code || "").trim().toLowerCase();
          const aC = Math.max(0, _safeInt(avail.cerea.get(low)));
          const aK = Math.max(0, _safeInt(avail.concamarise.get(low)));
          const aP = Math.max(0, _safeInt(avail.prisma.get(low)));
          const tot = aC + aK + aP;
          if (tot < it.qtyInt){
            if (!silent){
              alert(`Scarico interrotto\n\nScorta insufficiente per ${it.code} — ${it.name || ""}\nRichiesti: ${it.qtyInt}\nDisponibili: ${tot} (Cerea ${aC}, Concamarise ${aK}, Prisma ${aP})`);
            }
            return;
          }
        }

        // 5) scrittura movimenti
        const movementIds = [];
        const finishedMovementIds = [];
        const allocations = [];
        const finishedAllocations = [];

        const noteComp = `Scarico componenti per DDT ${ddt.number} del ${fmtDateIT(ddt.date)} (DaneaXML)`;
        for (const it of needList){
          const low = String(it.code || "").trim().toLowerCase();
          let need = it.qtyInt;

          const availableByWh = {};
          _whKeys.forEach(wh => {
            availableByWh[wh] = Math.max(0, _safeInt(_whMap(avail, wh).get(low)));
          });

          const order = _whKeys.slice().sort((a,b) => ((availableByWh[b] || 0) - (availableByWh[a] || 0)) || a.localeCompare(b));
          const taken = { cerea: 0, concamarise: 0, prisma: 0 };

          const takeFrom = (wh) => {
            if (need <= 0) return 0;
            const cur = Math.max(0, _safeInt(availableByWh[wh]));
            const take = Math.min(need, cur);
            if (take <= 0) return 0;
            need -= take;
            availableByWh[wh] = cur - take;
            taken[wh] = (taken[wh] || 0) + take;
            return take;
          };

          for (const wh of order){
            if (need <= 0) break;
            takeFrom(wh);
          }

          _whKeys.forEach(wh => {
            _whMap(avail, wh).set(low, availableByWh[wh] || 0);
          });

          allocations.push({ code: it.code, name: it.name || it.code, uom: String(it.uom||"").trim(), qty: it.qtyInt, byWarehouse: { cerea: taken.cerea || 0, concamarise: taken.concamarise || 0, prisma: taken.prisma || 0 } });

          const pickCustomerForWarehouse = (wh) => {
            try{
              const mm = _whMap(availCust, wh);
              const byCust = mm.get(low);
              if (byCust && byCust.size){
                let bestKey = null;
                let bestQty = 0;
                let bestName = "";
                for (const [ck, rec] of byCust.entries()){
                  const q0 = _safeInt(rec && rec.qty);
                  if (q0 > bestQty){
                    bestQty = q0;
                    bestKey = ck;
                    bestName = String(rec && rec.customer || "").trim();
                  }
                }
                if (bestKey != null && bestQty > 0) return { ck: bestKey, customer: bestName };
              }
            }catch(_){ }
            const fb = String(anyCustomerByCode.get(low) || "").trim();
            return { ck: fb.toLowerCase(), customer: fb };
          };

          // aggiorna la disponibilita' per customer (best-effort) per restare coerenti su scarichi multipli
          const decAvailCust = (wh, sel, qtyOut) => {
            if (!sel || !qtyOut) return;
            const mm = _whMap(availCust, wh);
            let byCust = mm.get(low);
            if (!byCust){ byCust = new Map(); mm.set(low, byCust); }
            const ck = (sel.ck != null) ? String(sel.ck) : String(sel.customer || "").trim().toLowerCase();
            const rec0 = byCust.get(ck) || { customer: sel.customer || "", qty: 0 };
            rec0.qty = _safeInt(rec0.qty) - _safeInt(qtyOut);
            if (!rec0.customer && sel.customer) rec0.customer = sel.customer;
            byCust.set(ck, rec0);
          };

          const customerByWarehouse = {};
          for (const wh of _whKeys){
            const qtyTaken = taken[wh] || 0;
            if (!qtyTaken) continue;
            const sel = pickCustomerForWarehouse(wh);
            customerByWarehouse[wh] = sel;
            decAvailCust(wh, sel, qtyTaken);
          }

          const makePayload = (warehouse, qtyInt, customerName) => ({
            type: "OUT",
            // IMPORTANT: usa il customer/fornitore della giacenza reale, cosi' la riga scende (es. 7 -> 5)
            customer: String(customerName || "").trim(),
            code: it.code,
            item: it.name || it.code,
            uom: String(it.uom || "").trim(),
            qtyRaw: `${it.qty} ${String(it.uom||"").trim()}`.trim(),
            qty: qtyInt,
            date: String(ddt.date || "").trim(),
            note: noteComp,
            source: "DaneaXML",
            rawText: "",
            warehouse: warehouse,
            docType: "DDT",
            docNum: String(ddt.number || "").trim(),
            docDateRaw: String(ddt.date || "").trim(),
            daneaDdtKey: String(ddt.key || "").trim(),
            createdAt: serverTimestamp(),
            createdBy: actor
          });

          for (const wh of _whKeys){
            const qtyTaken = taken[wh] || 0;
            if (qtyTaken <= 0) continue;
            const sel = customerByWarehouse[wh] || { customer: "" };
            const ref = await addDoc(movCol, makePayload(wh, qtyTaken, (sel && sel.customer) || ""));
            if (ref && ref.id) movementIds.push(ref.id);
          }
        }

        const noteFp = `Scarico prodotti finiti per DDT ${ddt.number} del ${fmtDateIT(ddt.date)} (DaneaXML)`;
        for (const it of Array.from(reqFp.values())){
          if (!it || !it.qtyInt) continue;
          finishedAllocations.push({ code: it.code, name: it.name || it.code, uom: String(it.uom||"").trim(), qty: it.qtyInt, warehouse: "prodotti_finiti" });
          const payload = {
            type: "OUT",
            code: it.code,
            item: it.name || it.code,
            uom: String(it.uom || "").trim(),
            qtyRaw: `${it.qtyInt} ${String(it.uom||"").trim()}`.trim(),
            qty: it.qtyInt,
            date: String(ddt.date || "").trim(),
            note: noteFp,
            source: "DaneaXML",
            warehouse: "prodotti_finiti",
            docType: "DDT",
            docNum: String(ddt.number || "").trim(),
            docDateRaw: String(ddt.date || "").trim(),
            daneaDdtKey: String(ddt.key || "").trim(),
            createdAt: serverTimestamp(),
            createdBy: actor
          };
          const ref = await addDoc(fpCol, payload);
          if (ref && ref.id) finishedMovementIds.push(ref.id);
        }

        // 6) salva completato
        const doneId = encodeURIComponent(String(ddt.key || "").trim());
        const doneRef = doc(H.fb.db, "orgs", H.ORG_ID, "daneaDdtCompleted", doneId);
        await setDoc(doneRef, {
          key: String(ddt.key || "").trim(),
          number: String(ddt.number || "").trim(),
          date: String(ddt.date || "").trim(),
          customer: String(ddt.customer || "").trim(),
          rows: (ddt.rows || []).map(x => ({
            idx: (x && x.idx != null) ? x.idx : null,
            code: x.code || "",
            desc: x.desc || "",
            qty: x.qty ?? null,
            qtyRaw: x.qtyRaw || "",
            uom: x.uom || "",
            unitNet: (x && x.unitNet != null) ? x.unitNet : null,
            unitGross: (x && x.unitGross != null) ? x.unitGross : null,
            vatPerc: (x && x.vatPerc != null) ? x.vatPerc : null,
            net: (x && x.net != null) ? x.net : null,
            vat: (x && x.vat != null) ? x.vat : null,
            gross: (x && x.gross != null) ? x.gross : null
          })),
          netTotal: (ddt && ddt.netTotal != null) ? ddt.netTotal : null,
          vatTotal: (ddt && ddt.vatTotal != null) ? ddt.vatTotal : null,
          grossTotal: (ddt && ddt.grossTotal != null) ? ddt.grossTotal : null,
          currency: String(ddt.currency || "EUR"),
          warehouse: String(ddt.warehouse || "").trim(),
          allocations: allocations,
          finishedAllocations: finishedAllocations,
          xmlHash: String(ddt.xmlHash || ddt.hash || ""),
          movementIds: movementIds,
          finishedMovementIds: finishedMovementIds,
          autoDischarge: true,
          createdAt: serverTimestamp(),
          createdBy: actor
        }, { merge: true });

        try{ S.completedMap.set(String(ddt.key||"").trim(), { key: String(ddt.key||"").trim() }); }catch(_){ }

        doneCount++;
        try{ setProg(doneCount); }catch(_){ }

      }

      try{ window.HubInv?.showToast?.(`Scarico completato: ${doneCount} DDT`, "ok"); }catch(_){ }
      try{ await fetchNow(true); }catch(_){ }

    }catch(e){
      console.error(e);
      try{ window.HubInv?.showToast?.("Errore scarico automatico", "err"); }catch(_){ }
      if (!silent) alert("Errore scarico automatico");
    }finally{
      try{ if (swEl) swEl.disabled = false; }catch(_){ }
      try{ __autoModeSetRunning(false); }catch(_){ }
      try{ __syncAutoModeUi(); }catch(_){ }
      S.busy = false;
    }
  }


async function deleteCompletedByKey(key){
    const k = String(key || "").trim();
    if (!k) return;

    const H = S.hub;
    if (!H || !H.fb || !H.fb.db || !H.FS) return;
    if (!H.fb.user) { alert("Accedi con Google"); return; }

    const c = S.completedMap.get(k) || null;
    if (!c) return;

    const ok = confirm(`Eliminare questo DDT completato e resettare lo scarico?\n\nDDT ${c.number || "—"} del ${fmtDateIT(c.date || "")}`);
    if (!ok) return;

    S.busy = true;
    try{
      const { deleteDoc, doc } = H.FS;

      const ids = Array.isArray(c.movementIds) ? c.movementIds : [];
      const fpIds = Array.isArray(c.finishedMovementIds) ? c.finishedMovementIds : [];

      for (const id of ids){
        const mid = String(id || "").trim();
        if (!mid) continue;
        try{ await deleteDoc(doc(H.fb.db, "orgs", H.ORG_ID, "inventoryMovements", mid)); }
        catch(e){ console.warn("delete inventory movement failed", mid, e); }
      }

      for (const id of fpIds){
        const mid = String(id || "").trim();
        if (!mid) continue;
        try{ await deleteDoc(doc(H.fb.db, "orgs", H.ORG_ID, "finishedInventoryMovements", mid)); }
        catch(e){ console.warn("delete finished movement failed", mid, e); }
      }

      const doneId = encodeURIComponent(String(k));
      await deleteDoc(doc(H.fb.db, "orgs", H.ORG_ID, "daneaDdtCompleted", doneId));

      try{ window.HubInv?.showToast?.("DDT eliminato: scarico resettato"); }catch(_){ }
    }catch(e){
      console.error(e);
      alert("Errore eliminazione");
    }finally{
      S.busy = false;
    }
  }

function bindEvents(){
    $("btnDaneaClear")?.addEventListener("click", () => { const i=$("daneaSearch"); if (i) i.value=""; render(); });
    $("daneaSearch")?.addEventListener("input", () => render());

    $("daneaTabVerify")?.addEventListener("click", () => setTab("verify"));
    $("daneaTabDone")?.addEventListener("click", () => setTab("done"));
    $("btnDaneaSend")?.addEventListener("click", () => sendSelectedFromDetail());

    // Scarico DDT automatico (switch)
    try{ __bindAutoModeSwitch(); }catch(_){ }

    // list click
    $("daneaTbody")?.addEventListener("click", (e) => {
          const btnOpen = e.target?.closest?.("button.jsDaneaOpen");
          const btnSend = e.target?.closest?.("button.jsDaneaSendFromList");
          const btnDelDone = e.target?.closest?.("button.jsDaneaDeleteDone");
          const btnResync = e.target?.closest?.("button.jsDaneaResyncDone");
          const tr = e.target?.closest?.("tr.jsDaneaRow");

          if (btnResync){
            e.preventDefault();
            e.stopPropagation();
            const k = String(btnResync.getAttribute("data-key") || "").trim();
            if (k) resyncCompletedByKey(k, { silent: false, force: true }).catch(()=>{});
            return;
          }

          if (btnDelDone){
            e.preventDefault(); e.stopPropagation();
            const k = btnDelDone.getAttribute("data-key") || "";
            deleteCompletedByKey(k);
            return;
          }
          if (btnSend){
            e.preventDefault(); e.stopPropagation();
            const k = btnSend.getAttribute("data-key") || "";
            openDetailByKey(k, "verify");
            // auto invia solo se ok
            setTimeout(() => { try{ sendSelectedFromDetail(); }catch(_){ } }, 0);
            return;
          }
          if (btnOpen){
            e.preventDefault(); e.stopPropagation();
            const k = btnOpen.getAttribute("data-key") || "";
            const mode = btnOpen.getAttribute("data-mode") || (tr?.getAttribute("data-mode") || "verify");
            openDetailByKey(k, mode);
            return;
          }
          if (tr){
            if (typeof __shouldIgnoreDelegatedClick === "function" && __shouldIgnoreDelegatedClick(e, "tr.jsDaneaRow")) return;
            const k = tr.getAttribute("data-key") || "";
            const mode = tr.getAttribute("data-mode") || "verify";
            openDetailByKey(k, mode);
          }
        });

    // detail row actions
    if (!S._boundDetailClicks){
      S._boundDetailClicks = true;

      // delegated: funziona anche se la vista viene re-renderizzata
      document.addEventListener("click", async (e) => {
        const root = e.target?.closest?.("#viewDaneaDdt");
        if (!root) return;

        const btnImport = e.target?.closest?.("button.jsDaneaImportFp");
        const btnConfig = e.target?.closest?.("button.jsDaneaConfigFp");
        const btnOpenFp = e.target?.closest?.("button.jsDaneaOpenFp");
        const btnGoFpInv = e.target?.closest?.("button.jsDaneaGoFinishedInv");

        const prefillNewFinishedProduct = (code, desc) => {
          try{
            if (!window.openFinishedProductModal) return;
            window.openFinishedProductModal(null);
            setTimeout(() => {
              try{
                const nameEl = document.getElementById("fpName");
                const codeEl = document.getElementById("fpCode");
                if (nameEl && !String(nameEl.value || "").trim()) nameEl.value = String(desc || "").trim();
                if (codeEl && !String(codeEl.value || "").trim()) codeEl.value = String(code || "").trim();
              }catch(_){}
            }, 0);
          }catch(_){}
        };

        if (btnGoFpInv){
          e.preventDefault(); e.stopPropagation();
          const code = String(btnGoFpInv.getAttribute("data-code") || "").trim();
          try{
            if (window.HubInv && typeof window.HubInv.setView === "function"){
              window.HubInv.setView("finishedInventory");
              if (code){
                const s = document.getElementById("fpInvSearch");
                if (s) s.value = code;
              }
              try{ window.HubInv.renderAll && window.HubInv.renderAll(); }catch(_){ }
            }
          }catch(_){ }
          return;
        }

        if (btnOpenFp){
          e.preventDefault(); e.stopPropagation();
          const id = String(btnOpenFp.getAttribute("data-fpid") || "").trim();
          if (id) { try{ window.openFinishedProductModal && window.openFinishedProductModal(id); }catch(_){ } }
          return;
        }

        if (btnConfig){
          e.preventDefault(); e.stopPropagation();
          const id = String(btnConfig.getAttribute("data-fpid") || "").trim();
          if (id) { try{ window.openFinishedProductModal && window.openFinishedProductModal(id); }catch(_){ } }
          return;
        }

        if (btnImport){
          e.preventDefault(); e.stopPropagation();

          const tr = btnImport.closest("tr.jsDaneaItemRow");
          const fid = String(tr?.getAttribute("data-fpid") || "").trim();
          const code = String(btnImport.getAttribute("data-code") || tr?.getAttribute("data-code") || "").trim();
          const desc = String(btnImport.getAttribute("data-desc") || tr?.getAttribute("data-desc") || "").trim() || code;

          try{
            if (fid){
              window.openFinishedProductModal && window.openFinishedProductModal(fid);
            } else {
              prefillNewFinishedProduct(code, desc);
            }
          }catch(err){
            console.error(err);
          }
          return;
        }

        // click sulla riga (anche senza bottone): apre la distinta base
        const tr = e.target?.closest?.("tr.jsDaneaItemRow");
        if (tr){
          e.preventDefault(); e.stopPropagation();

          const why = String(tr.getAttribute("data-why") || "").trim();
          if (why === "nocode"){
            try{ window.HubInv?.showToast?.("Riga senza codice articolo: correggi in Danea/Easyfatt", "warn"); }catch(_){ }
            return;
          }

          const fid = String(tr.getAttribute("data-fpid") || "").trim();
          const code = String(tr.getAttribute("data-code") || "").trim();
          const desc = String(tr.getAttribute("data-desc") || "").trim() || code;

          try{
            if (fid){
              window.openFinishedProductModal && window.openFinishedProductModal(fid);
            } else {
              prefillNewFinishedProduct(code, desc);
            }
          }catch(err){
            console.error(err);
          }
        }
      });
    }
  }

  function ingestXml(text, force){
    const h = hashStr(text);
    if (!force && h && h === S.lastXmlHash) return;

    let ddts = [];
    try{
      ddts = parseEasyfattXml(text);
    }catch(err){
      console.warn(err);
      try{ window.HubInv?.showToast?.("XML non valido", "err"); }catch(_){}
            return;
    }

    S.lastXmlHash = h;
    S.lastFetchedAt = new Date().toISOString();
    S.ddts = ddts;
    S.lastParsedCount = Array.isArray(ddts) ? ddts.length : 0;

    // Persistenza su Firestore (nessuna cache locale)
    try{ syncParsedToFirestore(ddts).catch(()=>{}); }catch(_){ }

    // auto import placeholder (solo se loggato)
    try{ maybeAutoImportFinishedProducts(ddts); }catch(_){}

    render();
    try{ __autoModeKick("xml"); }catch(_){ }
  }

  let xmlRequest = null;
  let xmlController = null;
  let xmlGeneration = 0;
  async function fetchNow(force){
    const H = getHub();
    if (H?.fb?.sessionPhase !== "signed_in") return;
    if (xmlRequest) return xmlRequest;
    const generation = xmlGeneration;
    const url = String(S.xmlUrl || "").trim();
    if (!url) { render(); return; }

    const controller = new AbortController();
    xmlController = controller;
    const timer = setTimeout(() => controller.abort(), 12000);
    const request = (async () => {
    try{
      // NOTE: CORS is handled by the proxy. We never send cookies.
      const token = await Promise.race([
        H.fb.user.getIdToken(),
        new Promise((_, reject) => controller.signal.addEventListener("abort", () => reject(new Error("Sessione non disponibile entro il tempo previsto")), { once: true }))
      ]);
      if (generation !== xmlGeneration || H.fb.sessionPhase !== "signed_in" || controller.signal.aborted) return;
      const r = await fetch(url, { cache: "no-store", mode: "cors", credentials: "omit", headers: { Authorization: `Bearer ${token}` }, signal: controller.signal });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const body = await r.text();
      if (generation !== xmlGeneration || H.fb.sessionPhase !== "signed_in") return;
      ingestXml(body, !!force);
      S.lastFetchedAt = r.headers.get("X-Danea-Source-Time") || "";
      window.dispatchEvent(new CustomEvent("HubDaneaSourceUpdated", { detail: { ok: true, sourceAt: S.lastFetchedAt } }));
      render();
    }catch(err){
      if (generation !== xmlGeneration) return;
      console.warn("fetch Danea failed", err);
      window.dispatchEvent(new CustomEvent("HubDaneaSourceUpdated", { detail: { ok: false, sourceAt: S.lastFetchedAt } }));
      const msg = String(err && (err.message || err) || "");
      if (/Failed to fetch/i.test(msg) || /CORS/i.test(msg)){
        try{ window.HubInv?.showToast?.("Impossibile leggere XML (CORS/proxy)", "warn"); }catch(_){}
      } else {
        try{ window.HubInv?.showToast?.("Impossibile leggere XML", "warn"); }catch(_){}
      }
      try{
        if (/Failed to fetch/i.test(msg)){
          console.warn("[DANEA] Tipico errore CORS: il proxy deve rispondere con Access-Control-Allow-Origin per " + (location && location.origin ? location.origin : "questa origin") + ".");
        }
      }catch(_){}
    }finally{ clearTimeout(timer); }
    })();
    xmlRequest = request;
    try { await request; }
    finally { if (xmlRequest === request) { xmlRequest = null; xmlController = null; } }
  }


  window.addEventListener("HubInventorySession", event => {
    xmlGeneration += 1;
    xmlController?.abort(); xmlController = null; xmlRequest = null;
    S.ddts = []; S.pendingParsed = null; S.lastXmlHash = "";
    S.completed = []; S.completedMap.clear(); S.cache = []; S.cacheMap.clear(); S.cacheReady = false;
    S.finished = []; S.fpByCode.clear(); S.fpCats = []; S.fpCatByKey.clear();
    S.selectedKey = ""; S.selected = null;
    S.resyncQueue.clear(); clearTimeout(S.resyncTimer); S.resyncTimer = null;
    render();
    if (event.detail.uid) fetchNow(false);
  });

  function startPolling(){
    if (S.timer) return;
    // Check the validated cloud copy; Danea extraction remains every 30 minutes.
    S.timer = setInterval(() => fetchNow(false), 60 * 1000);
  }

  function subscribeCompleted(){
    const H = getHub();
    if (!H || !H.fb || !H.fb.db || !H.FS) return;
    if (S.unsub.completed) return;

    try{
      const { collection, query, orderBy, onSnapshot } = H.FS;
      const col = collection(H.fb.db, "orgs", H.ORG_ID, "daneaDdtCompleted");
      const q = query(col, orderBy("date", "desc"));
      S.unsub.completed = onSnapshot(q, (snap) => {
        const arr = [];
        snap.forEach(docu => {
          const d = docu.data() || {};
          arr.push(Object.assign({ _id: docu.id }, d));
        });
        S.completed = arr;
        cacheCompletedMap();
        try{ __updateAgentiFpCodes("completed"); }catch(_){ }
        render();
        try{ __autoModeKick("completed"); }catch(_){ }
        try{ queueResyncOutOfSync("completed"); }catch(_){ }
      }, (err) => {
        console.warn("completed snapshot error", err);
      });
    }catch(e){
      console.warn("subscribeCompleted failed", e);
    }
  }

  
  function keyToId(k){
    // docId deterministico: numero__data (sanitizzato)
    return encodeURIComponent(String(k || "").trim());
  }

  function rebuildCacheMap(){
    const map = new Map();
    for (const d of (S.cache || [])){
      const k = String(d.key || "").trim();
      if (!k) continue;
      map.set(k, d);
    }
    S.cacheMap = map;
  }

  function subscribeCache(){
    const H = getHub();
    if (!H || !H.fb || !H.fb.db || !H.FS) return;
    if (S.unsub.cache) return;

    try{
      const { collection, query, orderBy, onSnapshot } = H.FS;
      const col = collection(H.fb.db, "orgs", H.ORG_ID, "daneaDdts");
      const q = query(col, orderBy("date", "desc"));
      S.unsub.cache = onSnapshot(q, (snap) => {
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
        S.cache = arr;
        S.cacheReady = true;
        rebuildCacheMap();
        try{ __updateAgentiFpCodes("cache"); }catch(_){ }
        render();
        try{ __autoModeKick("cache"); }catch(_){ }
        try{ queueResyncOutOfSync("cache"); }catch(_){ }
      }, (err) => {
        console.warn("daneaDdts snapshot error", err);
        S.cacheReady = true;
        try{ __updateAgentiFpCodes("cache_err"); }catch(_){ }
        render();
        try{ __autoModeKick("cache_err"); }catch(_){ }
      });
    }catch(e){
      console.warn("subscribeCache failed", e);
      S.cacheReady = true;
    }
  }

  async function syncParsedToFirestore(parsed){
    const arr = Array.isArray(parsed) ? parsed : [];
    if (!arr.length) return;

    const H = S.hub || getHub();
    if (!H || !H.fb || !H.fb.db || !H.FS) {
      S.pendingParsed = arr;
      return;
    }

    const { doc, setDoc, serverTimestamp } = H.FS;

    // Upsert solo per NEW/UPDATED (hash diverso o doc mancante)
    for (const d of arr){
      if (!d || !d.key) continue;
      const k = String(d.key).trim();
      if (!k) continue;

      const newHash = String(d.hash || "");
      const existing = (S.cacheMap instanceof Map) ? S.cacheMap.get(k) : null;
      const oldHash = String(existing?.xmlHash || existing?.hash || "");

      // se identico, non scriviamo (niente spam). Il sistema lo sa perché hash uguale.
      if (oldHash && newHash && oldHash === newHash) continue;

      const isNew = !existing;
      const payload = {
        key: k,
        number: String(d.number || "").trim(),
        date: String(d.date || "").trim(),
        customer: String(d.customer || "").trim(),
        warehouse: String(d.warehouse || "").trim(),
        rows: (d.rows || []).map(x => ({
          idx: (x && x.idx != null) ? x.idx : null,
          code: String(x?.code || "").trim(),
          desc: String(x?.desc || "").trim(),
          qty: (x && x.qty != null) ? x.qty : null,
          qtyRaw: String(x?.qtyRaw || "").trim(),
          uom: String(x?.uom || "").trim(),

          // fatturato (best-effort)
          unitNet: (x && x.unitNet != null) ? x.unitNet : null,
          unitGross: (x && x.unitGross != null) ? x.unitGross : null,
          vatPerc: (x && x.vatPerc != null) ? x.vatPerc : null,
          net: (x && x.net != null) ? x.net : null,
          vat: (x && x.vat != null) ? x.vat : null,
          gross: (x && x.gross != null) ? x.gross : null
        })),
        rowsCount: Array.isArray(d.rows) ? d.rows.length : 0,
        netTotal: (d && d.netTotal != null) ? d.netTotal : null,
        vatTotal: (d && d.vatTotal != null) ? d.vatTotal : null,
        grossTotal: (d && d.grossTotal != null) ? d.grossTotal : null,
        currency: String(d.currency || "EUR"),
        xmlHash: newHash,
        syncState: isNew ? "new" : "updated",
        updatedAt: serverTimestamp(),
        lastSeenAt: serverTimestamp()
      };

      if (isNew){
        payload.createdAt = serverTimestamp();
        payload.rev = 1;
      } else {
        const prev = Number(existing?.rev || 1);
        payload.rev = (Number.isFinite(prev) ? prev : 1) + 1;
      }

      try{
        const ref = doc(H.fb.db, "orgs", H.ORG_ID, "daneaDdts", keyToId(k));
        await setDoc(ref, payload, { merge: true });
        S.lastSyncError = "";
      }catch(e){
        const msg = String(e?.code || e?.message || e || "");
        S.lastSyncError = msg;
        console.warn("sync daneaDdts failed", msg);
        try{ window.HubInv?.showToast?.("Permessi Firebase: non posso salvare i DDT (rules)", "err"); }catch(_){}
        if (/permission|insufficient|PERMISSION_DENIED/i.test(msg)) return;
      }
    }
  }
function subscribeFinishedProducts(){
    const H = getHub();
    if (!H || !H.fb || !H.fb.db || !H.FS) return;
    if (S.unsub.finished) return;

    try{
      const { collection, onSnapshot, query, orderBy } = H.FS;
      const col = collection(H.fb.db, "orgs", H.ORG_ID, "finishedProducts");
      const q = query(col, orderBy("nameLower", "asc"));
      S.unsub.finished = onSnapshot(q, (snap) => {
        const arr = [];
        const map = new Map();
        snap.forEach(docu => {
          const d = docu.data() || {};
          const id = docu.id;
          const obj = Object.assign({ id }, d);
          arr.push(obj);
          const code = String(obj.code || "").trim();
          if (code) map.set(code.toLowerCase(), obj);
        });
        S.finished = arr;
        S.fpByCode = map;
        render();
        try{ __autoModeKick("fp"); }catch(_){ }
        try{ queueResyncOutOfSync("fp"); }catch(_){ }
        // se dettaglio aperto, re-render
        if (S.selected && $("daneaDetailWrap")?.style.display !== "none"){
          renderDetail(S.selected, "verify");
        }
      }, (err) => {
        console.warn("finishedProducts snapshot error", err);
      });
    }catch(e){
      console.warn("subscribeFinishedProducts failed", e);
    }
  }

  

function subscribeFinishedProductCategories(){
    const H = getHub();
    if (!H || !H.fb || !H.fb.db || !H.FS) return;
    if (S.unsub.fpcats) return;

    try{
      const { collection, onSnapshot, query, orderBy } = H.FS;
      const col = collection(H.fb.db, "orgs", H.ORG_ID, "finishedProductCategories");
      const q = query(col, orderBy("nameLower", "asc"));
      S.unsub.fpcats = onSnapshot(q, (snap) => {
        const arr = [];
        const map = new Map();
        snap.forEach(docu => {
          const d = docu.data() || {};
          let key = String(d.key || "").trim();
          if (!key) {
            try{ key = decodeURIComponent(String(docu.id||"")); }catch(_){ key = String(docu.id||""); }
          }
          key = String(key||"").trim().toLowerCase();
          if (!key) return;
          const obj = Object.assign({ key }, d);
          arr.push(obj);
          map.set(key, obj);
        });
        S.fpCats = arr;
        S.fpCatByKey = map;
        render();
        try{ __autoModeKick("fpcats"); }catch(_){ }
        if (S.selected && $("daneaDetailWrap")?.style.display !== "none"){
          renderDetail(S.selected, "verify");
        }
      }, (err) => {
        console.warn("finishedProductCategories snapshot error", err);
      });
    }catch(e){
      console.warn("subscribeFinishedProductCategories failed", e);
    }
  }
function waitForHub(attempt){
    attempt = attempt || 0;
    const H = getHub();
    if (H && H.fb && H.fb.db && H.FS){
      S.hub = H;
      subscribeCompleted();
      subscribeCache();
      subscribeFinishedProducts();
      subscribeFinishedProductCategories();

      // se abbiamo parsato XML prima che Firestore fosse pronto, sincronizza ora
      try{
        if (Array.isArray(S.pendingParsed) && S.pendingParsed.length){
          const p = S.pendingParsed;
          S.pendingParsed = null;
          syncParsedToFirestore(p).catch(()=>{});
        }
      }catch(_){ }
      return;
    }
    if (attempt > 200) return;
    setTimeout(() => waitForHub(attempt+1), 100);
  }

  function init(){
    const root = $("viewDaneaDdt");
    if (!root) return;

    // Storage may be denied while the session survives in IndexedDB.
    let storedUrl = "";
    try{ storedUrl = String(localStorage.getItem(LS_URL) || "").trim(); }catch(_){}
    S.xmlUrl = normalizeDaneaXmlUrl(DEFAULT_XML_URL_BASE);
    try{ localStorage.setItem(LS_URL, S.xmlUrl); }catch(_){}

    // restore toggle (default ON)
    try{ setAutoDischarge(__readAutoFromLS()); }catch(_){ }

    bindEvents();
    render();

    // Polling fetches only after the authenticated session is ready
    startPolling();
    fetchNow(false);

    // subscribe Firestore (when hub ready)
    waitForHub(0);

    // expose hook (called by menu click)
    window.HubDaneaDdt = window.HubDaneaDdt || {};
    window.HubDaneaDdt.refresh = function(){
      try{ render(); }catch(_){}
      try{ fetchNow(true); }catch(_){}
    };
    window.HubDaneaDdt.backToList = function(){
      try{ backToList(); }catch(_){}
    };
  }

  if (document.readyState === "loading"){
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();




;
