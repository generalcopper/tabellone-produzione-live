/* ===== fp_categories.js ===== */
/* Hub Inventario — Sezione Categorie prodotti finiti
   - CRUD categorie (collection: finishedProductCategories)
   - BOM per categoria
   - Assegnazione prodotti finiti (field su finishedProducts: categoryKey)
*/
(function(){
  "use strict";

  const S = {
    ready:false,
    cats:[],
    catMap:new Map(),
    products:[],
    prodMap:new Map(),
    finished:[],
    fpByCode:new Map(),
    fpById:new Map(),

    // dettaglio: può essere "category" o "product" (singolo)
    detailMode:"category",
    selectedKey:"",
    selectedFpId:"",
    draft:null,

    // edit state (nome + chiave)
    keyManual:false,

    unsub:{ cats:null, products:null, finished:null }
  };
  window.addEventListener("HubInventorySession", () => {
    S.cats = []; S.products = []; S.finished = [];
    S.selectedKey = ""; S.selectedFpId = ""; S.draft = null;
    rebuildMaps(); renderDatalists(); if (isActive()) renderList();
  });

  function H(){ try{ return globalThis.__HUB || null; }catch(_){ return null; } }
  function $(id){ return document.getElementById(id); }
  function esc(s){ return String(s ?? "").replace(/[&<>"']/g, (c)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
  function norm(s){ return String(s ?? "").trim().toLowerCase(); }
  function keyToId(k){ return encodeURIComponent(String(k||"")); }

  function slugKey(name){
    return String(name||"")
      .toLowerCase()
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .replace(/_+/g, "_")
      .slice(0, 64);
  }

  function showToast(msg, kind){
    try{ window.HubInv?.showToast?.(msg, kind); return; }catch(_){ }
    try{ alert(String(msg||"")); }catch(_){ }
  }

  function closeSideMenuSafe(){
    try{ window.HubInv?.closeSideMenu?.(); }catch(_){ }
    try{ H()?.closeSideMenu?.(); }catch(_){ }
  }

  function setViewSafe(key){
    try{ window.HubInv?.setView?.(key); return; }catch(_){ }
    try{ H()?.setView?.(key); }catch(_){ }
  }

  // UI patch: modal categoria prodotti finiti
  // - niente aggiunta prodotti finiti qui (si fa da sezione Prodotti finiti)
  // - input componenti: niente datalist infinito (solo ricerca intelligente)
  // - modal full-screen con margini
  function __fpCatPatchModalUI(){
    try{
      const modal = $("modalFPCategory");
      if (!modal) return;

      // CSS full screen (desktop: con margini del backdrop, mobile: full)
      try{
        if (!document.getElementById("fpCatFullCss")){
          const st = document.createElement("style");
          st.id = "fpCatFullCss";
          st.textContent = `
#modalFPCategory .modalProductContent{\n  width: calc(100vw - 32px) !important;\n  max-width: none !important;\n  height: calc(100dvh - var(--header-h) - 32px) !important;\n  max-height: calc(100dvh - var(--header-h) - 32px) !important;\n}\n@media (max-width: 768px){\n  #modalFPCategory .modalProductContent{\n    width: 100vw !important;\n    height: calc(100dvh - var(--header-h)) !important;\n    max-height: none !important;\n  }\n}`;
          document.head.appendChild(st);
        }
      }catch(_){ }

      // CSS: header/footer fissi, body scroll (tasti sempre visibili)
      try{
        if (!document.getElementById("fpCatDockCss")){
          const st2 = document.createElement("style");
          st2.id = "fpCatDockCss";
          st2.textContent = `
#modalFPCategory .modalProductContent{
  padding: 0 !important;
  display: flex !important;
  flex-direction: column !important;
  gap: 0 !important;
  overflow: hidden !important;
}
#modalFPCategory .fpCatModalHeader{
  flex: 0 0 auto;
  padding: 18px 18px 12px;
  background: #fff;
  border-bottom: 1px solid rgba(0,0,0,.08);
}
#modalFPCategory .fpCatModalBody{
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 16px 18px;
  -webkit-overflow-scrolling: touch;
}
#modalFPCategory .fpCatModalFooter{
  flex: 0 0 auto;
  padding: 12px 18px calc(12px + var(--safe-bot));
  background: #fff;
  border-top: 1px solid rgba(0,0,0,.08);
}
@media (max-width: 768px){
  #modalFPCategory .fpCatModalHeader{ padding: 14px 14px 10px; }
  #modalFPCategory .fpCatModalBody{ padding: 12px 14px; }
  #modalFPCategory .fpCatModalFooter{ padding: 10px 14px calc(10px + var(--safe-bot)); }
}
`;
          document.head.appendChild(st2);
        }
      }catch(_){ }

      // CSS: tabella componenti (BOM) senza righe azzurre, identica alle altre dataGrid
      try{
        if (!document.getElementById("fpCatBomTableCss")){
          const st3 = document.createElement("style");
          st3.id = "fpCatBomTableCss";
          st3.textContent = `
#modalFPCategory #fpCatCompTable tbody tr td{ background: transparent !important; }
#modalFPCategory #fpCatCompTable tbody tr:hover td{ background: rgba(11,31,58,.04) !important; }
`;
          document.head.appendChild(st3);
        }
      }catch(_){ }

      // Subtitle coerente col nuovo workflow
      try{
        const sub = $("fpCatModalSub");
        if (sub) sub.textContent = "Crea la distinta base (componenti) e visualizza i prodotti finiti associati. I prodotti si aggiungono da sezione Prodotti finiti.";
      }catch(_){ }

      // Rimuovi datalist infinito su componenti (solo ricerca intelligente)
      try{
        const comp = $("fpCatCompPick");
        if (comp) comp.removeAttribute("list");
      }catch(_){ }
      try{ const dl = $("fpCatComponentList"); if (dl) dl.innerHTML = ""; }catch(_){ }

      // Nascondi UI aggiunta prodotti finiti (si aggiungono altrove)
      try{
        const inp = $("fpCatMemberPick");
        if (inp){
          const row = inp.closest?.(".inlineRow") || inp.parentElement;
          if (row) row.style.display = "none";
          inp.disabled = true;
        }
      }catch(_){ }
      try{ const btn = $("btnFpCatMemberAdd"); if (btn){ const r = btn.closest?.(".inlineRow") || btn.parentElement; if (r) r.style.display = "none"; btn.disabled = true; } }catch(_){ }
      try{ const w = $("fpCatMemberSuggestWrap"); if (w) w.style.display = "none"; }catch(_){ }
      try{ const dlm = $("fpCatMemberList"); if (dlm) dlm.innerHTML = ""; }catch(_){ }

// Collassa lista prodotti finiti: visibile solo cliccando "Prodotti: X · BOM: Y"
try{
  const meta = $("fpCatDetailMeta");
  const membersTable = $("fpCatMembersTable");
  const membersStack = membersTable ? membersTable.closest(".stack") : null;
  if (meta && membersStack){
    // default: chiuso
    membersStack.style.display = "none";
    meta.style.cursor = "pointer";
    meta.title = "Clicca per mostrare/nascondere i prodotti finiti";
    meta.setAttribute("role","button");
    meta.setAttribute("tabindex","0");

    if (!(meta.dataset && meta.dataset.fpToggleBound === "1")){
      if (meta.dataset) meta.dataset.fpToggleBound = "1";
      const toggle = () => {
        try{
          if (meta && meta.dataset && meta.dataset.fpMode === "product") return;
        }catch(_){}
        const open = membersStack.style.display !== "none";
        membersStack.style.display = open ? "none" : "";
      };
      meta.addEventListener("click", (e)=>{
        try{ e.preventDefault(); e.stopPropagation(); }catch(_){}
        toggle();
      });
      meta.addEventListener("keydown", (e)=>{
        if (!e) return;
        if (e.key === "Enter" || e.key === " "){
          e.preventDefault();
          toggle();
        }
      });
    }
  }
}catch(_){ }

    }catch(_){ }
  }


  function parseQty(v){
    const s = String(v || "").trim();
    if (!s) return { num:null, raw:"" };
    const m = s.match(/^(-?\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)$/);
    if (m){
      const a = Number(m[1].replace(",","."));
      const b = Number(m[2].replace(",","."));
      if (Number.isFinite(a) && Number.isFinite(b) && b !== 0) return { num: a/b, raw: s };
    }
    const n = Number(s.replace(/\./g,"").replace(",","."));
    if (Number.isFinite(n)) return { num:n, raw:s };
    return { num:null, raw:s };
  }

  // ===== Smart qty parsing/conversion (componenti in distinta base) =====
  // Permette di scrivere nel campo di ricerca: "... 20 gr" / "... 0,02 kg" / "... 250 ml".
  // Se il componente è in kg e scrivi "20 gr", verrà precompilato automaticamente "0,02" nella Q.tà.
  let __fpCatPendingCompQty = null; // { qty:Number, uom:"g|kg|ton|ml|lt|pz|nr" }

  function __fpCatNormUom(v){
    try{ if (typeof __normalizeUom === "function") return __normalizeUom(v); }catch(_){ }
    const raw = String(v ?? "").trim().toLowerCase();
    if (!raw) return "";
    let k = raw.replace(/\s+/g, "").replace(/[,;:]/g, "").replace(/\.+$/g, "");
    k = k.replace(/º/g, "°");

    if (k === "pz" || k === "p.z" || k === "p.z." || k === "pc" || k === "pcs" || k === "pezzi") return "pz";
    if (k === "nr" || k === "n" || k === "n°" || k === "no") return "nr";

    if (k === "kg" || k === "kgs" || k === "k" || k === "kilo" || k === "kilogrammi" || k === "kilogrammo") return "kg";
    if (k === "g" || k === "gr" || k === "grammi" || k === "grammo") return "g";
    if (k === "ton" || k === "tons" || k === "tonn" || k === "tonne" || k === "t" || k === "tonnellate" || k === "tonnellata") return "ton";

    if (k === "l" || k === "lt" || k === "ltri" || k === "litri" || k === "litro" || k === "litri." || k === "litro.") return "lt";
    if (k === "ml" || k === "millilitri" || k === "millilitro") return "ml";

    return "";
  }

  function __fpCatParseNumPart(v){
    let s = String(v ?? "").trim().replace(/\s+/g, "");
    if (!s) return null;
    // se ho sia . che , assumo . come separatore migliaia e , come decimale
    if (s.includes(",") && s.includes(".")) s = s.replace(/\./g, "").replace(",", ".");
    else if (s.includes(",")) s = s.replace(",", ".");
    // solo . => decimale
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  function __fpCatParseNumSmart(v){
    const s0 = String(v ?? "").trim();
    if (!s0) return null;
    const s = s0.replace(/\s+/g, "");
    if (s.includes("/")){
      const parts = s.split("/");
      if (parts.length === 2){
        const a = __fpCatParseNumPart(parts[0]);
        const b = __fpCatParseNumPart(parts[1]);
        if (Number.isFinite(a) && Number.isFinite(b) && b !== 0) return a / b;
      }
      return null;
    }
    return __fpCatParseNumPart(s);
  }

  function __fpCatExtractTrailingQty(raw){
    const s0 = String(raw || "").trim();
    if (!s0) return { clean:"", qty:null, uom:"", qtyRaw:"" };

    // cattura solo se c'è l'unità in coda (kg/gr/ml/lt/ton/pz/nr)
    const m = s0.match(/^(.*?)(?:\s+|^)(-?\d+(?:[\.,]\d+)?|-?\d+\s*\/\s*\d+(?:[\.,]\d+)?)\s*(nr\.?|n\.?|n°|pz\.?|p\.?z\.?|pcs?|kg(?:s)?\.?|g(?:r|rammi|rammo)?\.?|ml\.?|l(?:t|itri|itro)?\.?|lt\.?|ton(?:nellate|nellata|ne|n|s)?\.?|t)\s*$/i);
    if (!m) return { clean:s0, qty:null, uom:"", qtyRaw:"" };

    const clean = String(m[1] || "").trim();
    const qtyStr = String(m[2] || "").trim();
    const uom = __fpCatNormUom(m[3] || "");
    const qty = __fpCatParseNumSmart(qtyStr);

    if (!uom || !Number.isFinite(qty)) return { clean:s0, qty:null, uom:"", qtyRaw:"" };
    return { clean, qty, uom, qtyRaw: qtyStr };
  }

  function __fpCatExtractQtyOnly(raw){
    const s0 = String(raw || "").trim();
    if (!s0) return { qty:null, uom:"", qtyRaw:"" };
    const m = s0.match(/^(-?\d+(?:[\.,]\d+)?|-?\d+\s*\/\s*\d+(?:[\.,]\d+)?)\s*(nr\.?|n\.?|n°|pz\.?|p\.?z\.?|pcs?|kg(?:s)?\.?|g(?:r|rammi|rammo)?\.?|ml\.?|l(?:t|itri|itro)?\.?|lt\.?|ton(?:nellate|nellata|ne|n|s)?\.?|t)\s*$/i);
    if (!m) return { qty:null, uom:"", qtyRaw:"" };
    const qtyStr = String(m[1] || "").trim();
    const uom = __fpCatNormUom(m[2] || "");
    const qty = __fpCatParseNumSmart(qtyStr);
    if (!uom || !Number.isFinite(qty)) return { qty:null, uom:"", qtyRaw:"" };
    return { qty, uom, qtyRaw: qtyStr };
  }

  function __fpCatConvertQty(qty, fromUom, toUom){
    const a = __fpCatNormUom(fromUom);
    const b = __fpCatNormUom(toUom);
    const q = Number(qty);
    if (!a || !b || !Number.isFinite(q)) return null;
    if (a === b) return q;

    // pezzi: nr <-> pz
    if ((a === "pz" || a === "nr") && (b === "pz" || b === "nr")) return q;

    // massa: g <-> kg <-> ton
    const mass = new Set(["g","kg","ton"]);
    if (mass.has(a) && mass.has(b)){
      const toG = (u, v) => (u === "g") ? v : (u === "kg") ? (v * 1000) : (v * 1000 * 1000);
      const fromG = (u, g) => (u === "g") ? g : (u === "kg") ? (g / 1000) : (g / (1000 * 1000));
      const g = toG(a, q);
      return fromG(b, g);
    }

    // volume: ml <-> lt
    const vol = new Set(["ml","lt"]);
    if (vol.has(a) && vol.has(b)){
      const toMl = (u, v) => (u === "ml") ? v : (v * 1000);
      const fromMl = (u, ml) => (u === "ml") ? ml : (ml / 1000);
      const ml = toMl(a, q);
      return fromMl(b, ml);
    }

    return null;
  }

  function __fpCatFmtNum(v){
    try{
      const n = Number(v);
      if (!Number.isFinite(n)) return "";
      return n.toLocaleString("it-IT", { maximumFractionDigits: 6 });
    }catch(_){
      return String(v ?? "");
    }
  }

  function __fpCatUpdatePendingFromPick(rawAll){
    const parsed = __fpCatExtractTrailingQty(rawAll);
    if (parsed && parsed.qty != null && parsed.uom){
      __fpCatPendingCompQty = { qty: Number(parsed.qty), uom: String(parsed.uom) };
      return String(parsed.clean || "").trim();
    }
    __fpCatPendingCompQty = null;
    return String(rawAll || "").trim();
  }

  function __fpCatAutofillQtyFromPending(code, uomHint){
    try{
      const pend = __fpCatPendingCompQty;
      if (!pend || pend.qty == null || !pend.uom) { __fpCatPendingCompQty = null; return; }

      const qtyEl = $("fpCatCompQty");
      if (qtyEl && String(qtyEl.value || "").trim()) { __fpCatPendingCompQty = null; return; }

      // target uom: dal suggerimento o dal prodotto
      let targetUom = __fpCatNormUom(uomHint);
      if (!targetUom){
        const p = S && S.prodMap ? (S.prodMap.get(norm(code)) || null) : null;
        targetUom = __fpCatNormUom(p && (p.uom || p.um || ""));
      }
      if (!targetUom) { __fpCatPendingCompQty = null; return; }

      const conv = __fpCatConvertQty(pend.qty, pend.uom, targetUom);
      if (conv == null) { __fpCatPendingCompQty = null; return; }

      if (qtyEl) qtyEl.value = __fpCatFmtNum(conv);
    }catch(_){ }
    __fpCatPendingCompQty = null;
  }

  function __fpCatParseQtyForTarget(rawQty, targetUom){
    const s0 = String(rawQty || "").trim();
    if (!s0) return { num:null, raw:"" };

    const target = __fpCatNormUom(targetUom) || "";

    // se l'utente ha scritto anche l'unità (es. "20 gr"), converti
    const pu = __fpCatExtractQtyOnly(s0);
    if (pu && pu.qty != null && pu.uom && target){
      const conv = __fpCatConvertQty(pu.qty, pu.uom, target);
      if (conv != null) return { num: conv, raw: __fpCatFmtNum(conv) };
    }

    // fallback: numero/frazione senza unità
    const n = __fpCatParseNumSmart(s0);
    if (Number.isFinite(n)) return { num: n, raw: s0 };

    // ultimo fallback (vecchia logica)
    try{ return parseQty(s0); }catch(_){ return { num:null, raw:s0 }; }
  }


  function isActive(){
    const v = $("viewFPCategories");
    return !!(v && v.classList.contains("active"));
  }

  function setCreateOpen(open){
    const row = $("fpCatCreateRow");
    if (!row) return;
    row.style.display = open ? "" : "none";
    if (open){
      try{ $("fpCatNewName")?.focus(); }catch(_){ }
    } else {
      try{ $("fpCatNewName").value = ""; }catch(_){ }
    }
  }

  function setDetailOpen(open){
    const modal = $("modalFPCategory");
    if (!modal) return;
    if (open){
      modal.classList.add("open");
      try{ __fpCatPatchModalUI(); }catch(_){ }
      document.body.classList.add("modal-open");
      try{ setTimeout(()=>$("fpCatEditName")?.focus(), 0); }catch(_){ }
    } else {
      modal.classList.remove("open");
      try{ if (!document.querySelector(".modal.open")) document.body.classList.remove("modal-open"); }catch(_){ document.body.classList.remove("modal-open"); }
      S.detailMode = "category";
      S.selectedKey = "";
      S.selectedFpId = "";
      S.draft = null;
      S.keyManual = false;
    }
  }

  function rebuildMaps(){
    S.catMap = new Map();
    for (const c of (S.cats || [])){
      const k = norm(c && (c.key || c.id || ""));
      if (k) S.catMap.set(k, c);
    }
    S.prodMap = new Map();
    for (const p of (S.products || [])){
      const code = norm(p && (p.code || ""));
      const id = norm(p && (p.id || ""));
      if (code) S.prodMap.set(code, p);
      if (id && !S.prodMap.has(id)) S.prodMap.set(id, p);
    }
    S.fpByCode = new Map();
    S.fpById = new Map();
    for (const fp of (S.finished || [])){
      const code = norm(fp && (fp.code || ""));
      if (code) S.fpByCode.set(code, fp);
      const fid = String(fp && fp.id || "").trim();
      if (fid) S.fpById.set(fid, fp);
    }
  }

  function membersForKey(key){
    const k = norm(key);
    if (!k) return [];
    return (S.finished || []).filter(fp => {
      const v = norm(fp?.categoryKeyLower || fp?.categoryKey || fp?.category || fp?.catKey || "");
      return v === k;
    });
  }

  function renderDatalists(){
    const dlComp = $("fpCatComponentList");
    if (dlComp){
      const opts = (S.products || []).slice(0, 2500).map(p => {
        const code = String(p.code || "").trim();
        const name0 = String(p.name || p.nome || "").trim();
        const alias = String(p.alias || p.aliasName || "").trim();
        const name = alias || name0;
        const label = (code && name) ? (code + " — " + name) : (name || code);
        return `<option value="${esc(label)}"></option>`;
      });
      dlComp.innerHTML = opts.join("");
    }

    const dlMem = $("fpCatMemberList");
    if (dlMem){
      const opts = (S.finished || []).slice(0, 2500).map(fp => {
        const code = String(fp.code || "").trim();
        const name = String(fp.name || fp.nome || "").trim();
        const label = (code && name) ? (code + " — " + name) : (name || code);
        return `<option value="${esc(label)}"></option>`;
      });
      dlMem.innerHTML = opts.join("");
    }
  }

  // ===== Smart search (ricerca intelligente) =====
  function __fpCatKey(v){
    return String(v || "")
      .toLowerCase()
      .trim()
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function __fpCatBuildLabel(code, name){
    const c = String(code || "").trim();
    const n = String(name || "").trim();
    return (c && n) ? (c + " — " + n) : (n || c);
  }

  function __fpCatScore(code, name, qKey){
    const c = __fpCatKey(code).replace(/\s+/g, "");
    const n = __fpCatKey(name);
    const q = String(qKey || "");
    const qNo = q.replace(/\s+/g, "");
    if (!qNo) return -1;
    if (c && c.startsWith(qNo)) return 100;
    if (n && n.startsWith(q)) return 80;
    const hay = (c + " " + n).trim();
    if (hay.includes(qNo) || hay.includes(q)) return 60;
    const toks = q.split(" ").filter(Boolean);
    if (toks.length){
      for (const t of toks){
        if (!hay.includes(t)) return -1;
      }
      return 40;
    }
    return -1;
  }

  function __fpCatGetMatchList(kind, raw){
    const qRaw = String(raw || "").trim();

    // Components: support "categoria + dettagli" (es. "scatola 20 kg", "bobina 480")
    // - se la prima parola sembra una categoria, filtra subito su quella
    // - il resto del testo restringe ulteriormente i risultati
    let compCat = "";
    let compRest = qRaw;

    if (kind !== "member"){
      try{
        const toks = __fpCatKey(qRaw).split(" ").filter(Boolean);
        if (toks.length){
          const stem = (w)=>{
            let s = String(w||"").toLowerCase().trim().replace(/[^a-z0-9]+/g,"");
            if (!s) return "";
            if (/[aeiou]$/.test(s) && s.length > 3) s = s.slice(0,-1); // scatola->scatol, bobina->bobin
            return s;
          };

          const getProdCat = (it)=>{
            try{
              const code = String(it?.code || "").trim().toLowerCase();
              let cat = "";
              if (typeof window.getMacroCategoryForCode === "function"){
                cat = String(window.getMacroCategoryForCode(code) || "").trim().toLowerCase();
              }
              if (!cat){
                cat = String(it?.categoryKey || it?.category || it?.catKey || it?.cat || it?.macroCategory || it?.macro || "").trim().toLowerCase();
              }
              cat = cat.replace(/\s+/g,"_")
                .replace(/[^a-z0-9_]+/g,"_")
                .replace(/_+/g,"_")
                .replace(/^_+|_+$/g,"");
              return cat;
            }catch(_){ return ""; }
          };

          // elenco categorie presenti sui prodotti
          const catsSet = new Set();
          const list0 = (S.products || []);
          for (let i=0; i<list0.length; i++){
            const c = getProdCat(list0[i]);
            if (c) catsSet.add(c);
          }
          const cats = Array.from(catsSet);

          const matchTokToCat = (tok)=>{
            const t0 = stem(tok);
            if (!t0) return "";
            for (const c of cats){
              const parts = String(c||"").split("_").filter(Boolean);
              for (const w of parts){
                const ws = stem(w);
                if (!ws) continue;
                if (ws === t0 || ws.startsWith(t0) || t0.startsWith(ws)) return c;
              }
            }
            return "";
          };

          let usedIdx = -1;
          compCat = matchTokToCat(toks[0]) || "";
          if (compCat) usedIdx = 0;

          if (!compCat){
            for (let i=0; i<toks.length; i++){
              const c = matchTokToCat(toks[i]);
              if (c){ compCat = c; usedIdx = i; break; }
            }
          }

          if (compCat && usedIdx >= 0){
            const rest = toks.filter((_,i)=> i !== usedIdx);
            compRest = rest.join(" ").trim();
          }
        }
      }catch(_){}
    }

    const qKey = __fpCatKey(compRest);
    const qNo = qKey.replace(/\s+/g, "");
    // se ho riconosciuto la categoria, posso mostrare tutto anche senza dettagli
    const wantAllInCat = !!(kind !== "member" && compCat && !qNo);

    if (!qNo && !wantAllInCat) return [];

    const list = (kind === "member") ? (S.finished || []) : (S.products || []);
    const already = (kind === "member" && S.selectedKey)
      ? new Set(membersForKey(S.selectedKey).map(x => norm(x?.code || "")))
      : null;

    const cap = (kind !== "member" && compCat) ? 300 : 40;

    const getProdCat2 = (it)=>{
      try{
        const code = String(it?.code || "").trim().toLowerCase();
        let cat = "";
        if (typeof window.getMacroCategoryForCode === "function"){
          cat = String(window.getMacroCategoryForCode(code) || "").trim().toLowerCase();
        }
        if (!cat){
          cat = String(it?.categoryKey || it?.category || it?.catKey || it?.cat || it?.macroCategory || it?.macro || "").trim().toLowerCase();
        }
        cat = cat.replace(/\s+/g,"_")
          .replace(/[^a-z0-9_]+/g,"_")
          .replace(/_+/g,"_")
          .replace(/^_+|_+$/g,"");
        return cat;
      }catch(_){ return ""; }
    };

	  const out = [];
	  for (const it of list){
	    const code = String(it?.code || "").trim();
	    const nameRaw = String(it?.name || it?.nome || "").trim();
	    const alias = (kind !== "member") ? String(it?.alias || it?.aliasName || "").trim() : "";
	    const aliasKey = (kind !== "member" && alias) ? __fpCatKey(alias) : "";
      const nameDisp = (kind !== "member") ? (alias || nameRaw) : nameRaw;
      const nameScore = (kind !== "member" && alias && nameRaw && alias !== nameRaw) ? (alias + " " + nameRaw) : (nameDisp || "");
      if (!code && !nameDisp) continue;

      if (kind !== "member" && compCat){
        const ccat = getProdCat2(it);
        if (ccat !== compCat) continue;
      }

      let sc = 0;
      if (wantAllInCat){
        sc = 50;
      } else {
        sc = __fpCatScore(code, nameScore, qKey);
        if (sc < 0) continue;
      }

      const uom = String(it?.uom || it?.um || it?.unit || "").trim();
      const disabled = !!(already && code && already.has(norm(code)));

	    out.push({ code, name: nameDisp, alias, __aliasKey: aliasKey, uom, score: sc, disabled, __cat: compCat || "" });
    }

	  let finalList = out;
	  if (kind !== "member"){
	    const gmap = new Map();
	    for (const m of out){
	      const c = String(m && m.code || "").trim();
	      if (!c) continue;
	      const ak = String(m && m.__aliasKey || "").trim();
	      const u = __fpCatNormUom(m && m.uom || "") || "";
	      const gk = ak ? (`a:${ak}|u:${u}`) : (`c:${norm(c)}`);
	      let g = gmap.get(gk);
	      if (!g){
	        g = Object.assign({}, m);
	        g.__codes = [c];
	        if (ak){
	          const lbl = String(m.alias || m.name || "").trim();
	          if (lbl) g.__label = lbl;
	        }
	        gmap.set(gk, g);
	      } else {
	        g.__codes.push(c);
	        g.disabled = !!(g.disabled || m.disabled);
	        if ((m.score || 0) > (g.score || 0)){
	          g.code = m.code;
	          g.name = m.name;
	          g.alias = m.alias;
	          g.__aliasKey = m.__aliasKey;
	          g.uom = m.uom;
	          g.score = m.score;
	          g.__cat = m.__cat;
	        }
	        if (ak && !g.__label){
	          const lbl = String(g.alias || m.alias || g.name || m.name || "").trim();
	          if (lbl) g.__label = lbl;
	        }
	      }
	    }
	    finalList = Array.from(gmap.values()).map(g => {
	      if (Array.isArray(g.__codes)){
	        const uniq = Array.from(new Set(g.__codes.map(x => String(x).trim()).filter(Boolean)));
	        uniq.sort((a,b) => String(a).localeCompare(String(b), "it", { sensitivity:"base" }));
	        g.__codes = uniq;
	      }
	      return g;
	    });
	  }

	  finalList.sort((a,b) => (b.score - a.score) || String(a.name||a.code||"").localeCompare(String(b.name||b.code||""), "it", { sensitivity:"base" }));
	  return finalList.slice(0, cap);
  }

  function __fpCatHideSuggest(kind){
    const wrap = $(kind === "member" ? "fpCatMemberSuggestWrap" : "fpCatCompSuggestWrap");
    const list = $(kind === "member" ? "fpCatMemberSuggest" : "fpCatCompSuggest");
    if (wrap) wrap.style.display = "none";
    if (list) list.innerHTML = "";
  }

  function __fpCatRenderSuggest(kind){
    const input = $(kind === "member" ? "fpCatMemberPick" : "fpCatCompPick");
    const wrap = $(kind === "member" ? "fpCatMemberSuggestWrap" : "fpCatCompSuggestWrap");
    const listEl = $(kind === "member" ? "fpCatMemberSuggest" : "fpCatCompSuggest");
    if (!input || !wrap || !listEl) return;

    const rawAll = String(input.value || "").trim();
    const raw = (kind !== "member") ? __fpCatUpdatePendingFromPick(rawAll) : rawAll;
    const qNo = __fpCatKey(raw).replace(/\s+/g, "");
    if (!qNo){
      __fpCatHideSuggest(kind);
      return;
    }

    const matches = __fpCatGetMatchList(kind, raw);
    if (!matches.length){
      __fpCatHideSuggest(kind);
      return;
    }

    const __cat = (kind !== "member" && matches[0] && matches[0].__cat) ? String(matches[0].__cat||"") : "";
    const __catLabel = __cat ? __cat.replace(/_/g," ") : "";
    const __head = __catLabel ? ('<div class="td-muted" style="padding:8px 10px; font-weight:900;">Categoria: ' + esc(__catLabel) + '</div>') : '';
	    listEl.innerHTML = __head + matches.map(m => {
	      const label = String(m.__label || __fpCatBuildLabel(m.code, m.name));
	      const nCodes = (kind !== "member" && Array.isArray(m.__codes)) ? m.__codes.length : 0;
	      const right = (
	        (kind !== "member" && nCodes > 1) ? ('<span class="kbd" style="margin-left:10px;">' + esc(nCodes + ' codici') + '</span>') : ''
	      ) + (m.uom ? ('<span class="kbd" style="margin-left:10px;">' + esc('U.M. ' + m.uom) + '</span>') : '');
      const sub = m.disabled ? '<span class="td-muted" style="font-size:12px; font-weight:900; margin-left:10px;">Già in categoria</span>' : '';
      const dis = m.disabled ? 'disabled' : '';
      const op = m.disabled ? 'opacity:.55;' : '';
      return (
	        '<button class="btn btn-ghost mini jsFpCatSuggestPick" type="button" ' +
	        'data-kind="' + esc(kind) + '" data-code="' + esc(m.code) + '" data-name="' + esc(m.name) + '" data-uom="' + esc(m.uom) + '" data-pick="' + esc(label) + '" ' + dis +
        ' style="width:100%; justify-content:space-between; border-radius: 12px; box-shadow:none; ' + op + '">' +
          '<span style="text-align:left; flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' + esc(label) + '</span>' +
          '<span style="display:flex; align-items:center;">' + sub + right + '</span>' +
        '</button>'
      );
    }).join('');

    wrap.style.display = '';
  }

  function __fpCatResolveUnique(kind, raw){
    const s0 = String(raw || "").trim();
    if (!s0) return null;

    const pickedCode = pickCodeFromLabel(s0);
    if (pickedCode){
      if (kind === "member"){
        const fp = S.fpByCode.get(norm(pickedCode)) || null;
        if (fp) return { code: String(fp.code || pickedCode).trim(), name: String(fp.name || fp.nome || "").trim(), uom: String(fp.uom || "").trim() };
      } else {
        const p = S.prodMap.get(norm(pickedCode)) || null;
        if (p) {
          const code = String(p.code || pickedCode).trim();
          const alias = String(p.alias || p.aliasName || "").trim();
          const name0 = String(p.name || p.nome || "").trim();
          const name = alias || name0 || code;
          return { code, name, uom: String(p.uom || p.um || "").trim() };
        }
      }
    }

    const key = __fpCatKey(s0);
    const keyNo = key.replace(/\s+/g, "");
    const src = (kind === "member") ? (S.finished || []) : (S.products || []);

    const byCode = keyNo ? src.filter(it => __fpCatKey(it?.code || "").replace(/\s+/g, "") === keyNo) : [];
    if (byCode.length === 1){
      const it = byCode[0] || {};
      const code = String(it.code || "").trim();
      const name0 = String(it.name || it.nome || "").trim();
      const alias = (kind === "member") ? "" : String(it.alias || it.aliasName || "").trim();
      const name = (kind === "member") ? (name0 || code) : (alias || name0 || code);
      return { code, name, uom: String(it.uom || it.um || "").trim() };
    }

    const byName = src.filter(it => {
      if (kind === "member") return __fpCatKey(it?.name || it?.nome || "") === key;
      const nm = __fpCatKey(it?.name || it?.nome || "");
      const al = __fpCatKey(it?.alias || it?.aliasName || "");
      return (nm && nm === key) || (al && al === key);
    });
    if (byName.length === 1){
      const it = byName[0] || {};
      const code = String(it.code || "").trim();
      const name0 = String(it.name || it.nome || "").trim();
      const alias = (kind === "member") ? "" : String(it.alias || it.aliasName || "").trim();
      const name = (kind === "member") ? (name0 || code) : (alias || name0 || code);
      return { code, name, uom: String(it.uom || it.um || "").trim() };
    }

    const matches = __fpCatGetMatchList(kind, s0);
    if (matches.length === 1){
      const m = matches[0];
      return { code: String(m.code || "").trim(), name: String(m.name || "").trim(), uom: String(m.uom || "").trim() };
    }

    return null;
  }


  function renderList(){
    const tbody = $("fpCatTbody");
    const pill = $("pillFPCategoriesCount");
    if (!tbody) return;

    const qRaw = String($("fpCatSearch")?.value || "");
    const q = norm(qRaw);

    const list = (S.cats || []).slice().sort((a,b)=>String(a?.name||"").localeCompare(String(b?.name||""), "it", {sensitivity:"base"}));

    // match "categoria + dettagli" (es. "scatola 20 kg", "bobina 480")
    const qKey = __fpCatKey(qRaw);
    const toks = qKey.split(" ").filter(Boolean);

    const stem = (w)=>{
      let s = String(w||"").toLowerCase().trim().replace(/[^a-z0-9]+/g,"");
      if (!s) return "";
      if (/[aeiou]$/.test(s) && s.length > 3) s = s.slice(0,-1);
      return s;
    };

    function catMatchesToken(cat, tok){
      const t = stem(tok);
      if (!t) return false;

      const nm = __fpCatKey(cat?.name || cat?.key || "");
      const words = nm.split(" ").filter(Boolean);

      for (const w of words){
        const ws = stem(w);
        if (!ws) continue;
        if (ws === t || ws.startsWith(t) || t.startsWith(ws)) return true;
      }

      // prova anche sulla key (underscore)
      const kk = __fpCatKey(String(cat?.key || "").replace(/_/g," "));
      const kws = kk.split(" ").filter(Boolean);
      for (const w of kws){
        const ws = stem(w);
        if (!ws) continue;
        if (ws === t || ws.startsWith(t) || t.startsWith(ws)) return true;
      }

      return false;
    }

    function memberMatchesTokens(fp, tokens){
      if (!tokens || !tokens.length) return true;
      const code = String(fp?.code || "").trim();
      const name = String(fp?.name || fp?.nome || "").trim();
      const hay = __fpCatKey(code + " " + name);
      for (const t of tokens){
        if (t && !hay.includes(t)) return false;
      }
      return true;
    }

    let modeCat = false;
    let catTok = "";
    let restToks = [];
    let filtered = [];

    if (toks.length){
      catTok = toks[0];
      const byCatToken = list.filter(c => catMatchesToken(c, catTok));
      if (byCatToken.length){
        modeCat = true;
        restToks = toks.slice(1);
        filtered = byCatToken;
      }
    }

    // fallback: filtro classico (categoria o prodotti finiti)
    if (!q){
      filtered = list;
      modeCat = false;
    } else if (!modeCat){
      filtered = list.filter(c => {
        const nm = norm(c?.name || c?.key || "");
        if (nm.includes(q)) return true;
        const k = norm(c?.key || "");
        if (!k) return false;
        const mem = membersForKey(k);
        for (const fp of mem){
          const s = (String(fp?.code||"") + " " + String(fp?.name||fp?.nome||"")).toLowerCase();
          if (s.includes(q)) return true;
        }
        return false;
      });
    }

    if (pill) pill.textContent = String(filtered.length || 0);

    if (!filtered.length){
      tbody.innerHTML = '<tr><td class="td-muted" colspan="4">Nessuna categoria.</td></tr>';
      return;
    }

    const rows = [];
    for (const c of filtered){
      const key = norm(c?.key || c?.id || "");
      const name = String(c?.name || key || "").trim() || key;
      const memAll = membersForKey(key);
      const memCount = memAll.length;
      const bom = Array.isArray(c?.bom) ? c.bom : (Array.isArray(c?.components) ? c.components : []);
      const bomCount = bom.length;

      // Categoria (sempre)
      rows.push(`<tr class="jsFpCatRow" data-key="${esc(key)}">
        <td>${esc(name)}</td>
        <td class="qty">${esc(memCount)}</td>
        <td class="qty">${esc(bomCount)}</td>
        <td style="text-align:right;">
          <button class="btn btn-ghost mini jsFpCatOpen" type="button">Apri</button>
        </td>
      </tr>`);

      // Se l'utente sta cercando "categoria + dettagli", mostra la lista prodotti finiti sotto
      if (modeCat){
        const memSorted = memAll.slice().sort((a,b)=>String(a?.name||"").localeCompare(String(b?.name||""), "it", {sensitivity:"base"}));
        const memFiltered = restToks.length ? memSorted.filter(fp => memberMatchesTokens(fp, restToks)) : memSorted;

        if (!memFiltered.length){
          rows.push(`<tr class="jsFpCatRow" data-key="${esc(key)}">
            <td class="td-muted" colspan="4" style="padding-left: 22px;">Nessun prodotto finito corrispondente.</td>
          </tr>`);
        } else {
          for (const fp of memFiltered){
            const code = String(fp?.code || "").trim();
            const nm = String(fp?.name || fp?.nome || "").trim();
            const label = (code && nm) ? (code + " — " + nm) : (nm || code || "—");
            rows.push(`<tr class="jsFpCatRow" data-key="${esc(key)}">
              <td style="padding-left: 22px;">
                <span class="td-muted" style="font-weight:900;">↳</span>
                <span class="kbd" style="margin-left:6px;">${esc(code || "—")}</span>
                <span style="margin-left:8px;">${esc(nm || "")}</span>
              </td>
              <td class="qty"></td>
              <td class="qty"></td>
              <td></td>
            </tr>`);
          }
        }
      }
    }

    tbody.innerHTML = rows.join("");
  }

  function __fpCatSetFieldLabel(inputId, label){
    try{
      const el = $(inputId);
      const lbl = el ? (el.closest(".field") ? el.closest(".field").querySelector("label") : null) : null;
      if (lbl) lbl.textContent = String(label || "");
    }catch(_){ }
  }

  function __fpCatApplyDetailModeUi(){
    const isProd = S.detailMode === "product";

    try{
      const title = $("fpCatModalTitle");
      const sub = $("fpCatModalSub");
      if (title) title.textContent = isProd ? "Distinta base prodotto finito" : "Categoria prodotto finito";
      if (sub){
        if (isProd){
          sub.textContent = "Modifica la distinta base del prodotto singolo (fuori categoria).";
        } else {
          sub.textContent = "Crea la distinta base (componenti) e visualizza i prodotti finiti associati. I prodotti si aggiungono da sezione Prodotti finiti.";
        }
      }
    }catch(_){ }

    // meta: usato per toggle membri (disabilita in modo prodotto)
    try{
      const meta = $("fpCatDetailMeta");
      if (meta && meta.dataset){
        meta.dataset.fpMode = isProd ? "product" : "category";
        meta.style.cursor = isProd ? "default" : "pointer";
      }
    }catch(_){ }

    // labels + readonly
    try{
      __fpCatSetFieldLabel("fpCatEditName", isProd ? "Nome prodotto" : "Nome categoria");
      __fpCatSetFieldLabel("fpCatEditKey", isProd ? "Codice" : "Chiave");
    }catch(_){ }

    try{
      const nameEl = $("fpCatEditName");
      const keyEl = $("fpCatEditKey");
      if (nameEl) nameEl.readOnly = !!isProd;
      if (keyEl) keyEl.readOnly = !!isProd;
    }catch(_){ }

    // members stack: forzata nascosta per prodotto singolo
    try{
      const membersTable = $("fpCatMembersTable");
      const membersStack = membersTable ? membersTable.closest(".stack") : null;
      if (membersStack){
        if (isProd){
          membersStack.style.display = "none";
          membersStack.dataset.fpForceHidden = "1";
        } else if (membersStack.dataset && membersStack.dataset.fpForceHidden === "1"){
          // torna in modalità categoria: chiusa di default, ma sbloccabile dal toggle
          delete membersStack.dataset.fpForceHidden;
          membersStack.style.display = "none";
        }
      }
    }catch(_){ }

    // pulsanti
    try{
      const btnDel = $("btnFpCatDelete");
      if (btnDel) btnDel.style.display = isProd ? "none" : "";
    }catch(_){ }
  }

  function renderDetailProduct(){
    const d = S.draft || null;
    __fpCatApplyDetailModeUi();

    const activeEl = (typeof document !== "undefined") ? document.activeElement : null;
    const elKey = $("fpCatEditKey");
    const elName = $("fpCatEditName");

    if (elKey){
      const v = String((d && d.key) ? d.key : "");
      if (activeEl !== elKey) elKey.value = v;
    }
    if (elName && d){
      const v = String(d.name || "");
      if (activeEl !== elName) elName.value = v;
    }

    const bom0 = (d && Array.isArray(d.bom)) ? d.bom : [];
    const bom = __fpCatNormalizeBom(bom0);
    if (d) d.bom = bom;
    if ($("fpCatBomCount")) $("fpCatBomCount").value = String(bom.length) + "";

    // BOM table
    const tb = $("fpCatCompTbody");
    if (tb){
      if (!bom.length){
        tb.innerHTML = '<tr><td class="td-muted" colspan="5">Nessun componente.</td></tr>';
      } else {
        tb.innerHTML = bom.map((c, idx) => {
          const code = String(c?.code||"").trim();
          const codeDisp = __fpCatBomDisplayCode(code);
          const name0 = String(c?.name||"").trim();
          let name = name0;
          if (code){
            try{
              if (typeof getDisplayNameForCode === "function"){
                const dn = getDisplayNameForCode(code, name0 || code);
                if (dn) name = dn;
              }
            }catch(_){ }
          }
          const qtyRaw = String(c?.qtyRaw||"").trim();
          const qty = (c?.qty != null) ? String(c.qty) : (qtyRaw || "");
          const uom = String(c?.uom||"").trim();
          return `<tr class="jsFpCatCompRow" data-idx="${idx}">
            <td>${esc(codeDisp || code)}</td>
            <td>${esc(name || codeDisp || code)}</td>
            <td class="qty">${esc(qty)}</td>
            <td>${esc(uom)}</td>
            <td style="text-align:right;"><button class="btn btn-ghost mini jsFpCatCompDel" type="button">–</button></td>
          </tr>`;
        }).join("");
      }
    }

    // Members: nascosti (ma pulisco conteggi per coerenza)
    if ($("fpCatMembersCount")) $("fpCatMembersCount").textContent = "0";
    const mtb = $("fpCatMembersTbody");
    if (mtb) mtb.innerHTML = '<tr><td class="td-muted" colspan="3">—</td></tr>';

    const meta = $("fpCatDetailMeta");
    if (meta){
      meta.textContent = `BOM: ${bom.length}`;
    }
    const delHint = $("fpCatDeleteHint");
    if (delHint) delHint.textContent = "";
  }

  function renderDetail(){
    if (S.detailMode === "product"){
      renderDetailProduct();
      return;
    }
    const key = norm(S.selectedKey);
    const cat = key ? (S.catMap.get(key) || null) : null;
    const d = S.draft || null;

    __fpCatApplyDetailModeUi();

    const activeEl = (typeof document !== "undefined") ? document.activeElement : null;
    const elKey = $("fpCatEditKey");
    const elName = $("fpCatEditName");

    if (elKey){
      const v = String((d && d.key) ? d.key : (key || ""));
      if (activeEl !== elKey) elKey.value = v;
    }
    if (elName && d){
      const v = String(d.name || "");
      if (activeEl !== elName) elName.value = v;
    }

    const bom0 = (d && Array.isArray(d.bom)) ? d.bom : [];
    const bom = __fpCatNormalizeBom(bom0);
    if (d) d.bom = bom;
    if ($("fpCatBomCount")) $("fpCatBomCount").value = String(bom.length) + "";

    // BOM table
    const tb = $("fpCatCompTbody");
    if (tb){
      if (!bom.length){
        tb.innerHTML = '<tr><td class="td-muted" colspan="5">Nessun componente.</td></tr>';
      } else {
        tb.innerHTML = bom.map((c, idx) => {
          const code = String(c?.code||"").trim();
          const codeDisp = __fpCatBomDisplayCode(code);
          const name0 = String(c?.name||"").trim();
          let name = name0;
          if (code){
            try{
              if (typeof getDisplayNameForCode === "function"){
                const dn = getDisplayNameForCode(code, name0 || code);
                if (dn) name = dn;
              }
            }catch(_){ }
          }
          const qtyRaw = String(c?.qtyRaw||"").trim();
          const qty = (c?.qty != null) ? String(c.qty) : (qtyRaw || "");
          const uom = String(c?.uom||"").trim();
          return `<tr class="jsFpCatCompRow" data-idx="${idx}">
            <td>${esc(codeDisp || code)}</td>
            <td>${esc(name || codeDisp || code)}</td>
            <td class="qty">${esc(qty)}</td>
            <td>${esc(uom)}</td>
            <td style="text-align:right;"><button class="btn btn-ghost mini jsFpCatCompDel" type="button">–</button></td>
          </tr>`;
        }).join("");
      }
    }

    // Members
    const members = membersForKey(key);
    if ($("fpCatMembersCount")) $("fpCatMembersCount").textContent = String(members.length);
    const mtb = $("fpCatMembersTbody");
    if (mtb){
      if (!members.length){
        mtb.innerHTML = '<tr><td class="td-muted" colspan="3">Nessun prodotto finito nella categoria.</td></tr>';
      } else {
        const rows = members.slice().sort((a,b)=>String(a?.name||"").localeCompare(String(b?.name||""),"it",{sensitivity:"base"})).map(fp => {
          const id = String(fp?.id||"");
          const code = String(fp?.code||"").trim();
          const name = String(fp?.name||fp?.nome||"").trim();
          return `<tr class="jsFpCatMemberRow" data-id="${esc(id)}">
            <td>${esc(code)}</td>
            <td>${esc(name || code)}</td>
            <td style="text-align:right;"><button class="btn btn-ghost mini jsFpCatMemberDel" type="button">Rimuovi</button></td>
          </tr>`;
        });
        mtb.innerHTML = rows.join("");
      }
    }

    const meta = $("fpCatDetailMeta");
    if (meta){
      const bomCount = bom.length;
      const memCount = members.length;
      meta.textContent = `Prodotti: ${memCount} · BOM: ${bomCount}`;
    }

    const delHint = $("fpCatDeleteHint");
    if (delHint){
      delHint.textContent = members.length ? `Nota: eliminando la categoria verrà rimossa da ${members.length} prodotti finiti.` : "";
    }
  }

  function openDetail(key){
    S.detailMode = "category";
    S.selectedFpId = "";
    S.selectedKey = norm(key);
    S.keyManual = false;
    const cat = S.catMap.get(S.selectedKey) || null;
    const nm = String(cat?.name || cat?.key || "").trim() || S.selectedKey;
    S.draft = {
      key: S.selectedKey,
      name: nm,
      bom: __fpCatNormalizeBom(Array.isArray(cat?.bom) ? cat.bom.slice() : (Array.isArray(cat?.components) ? cat.components.slice() : []))
    };
    setDetailOpen(true);
    renderDatalists();
    renderDetail();

    // reset barre di ricerca + suggerimenti
    try{ if ($("fpCatCompPick")) $("fpCatCompPick").value = ""; }catch(_){ }
    try{ if ($("fpCatCompQty")) $("fpCatCompQty").value = ""; }catch(_){ }
    try{ if ($("fpCatMemberPick")) $("fpCatMemberPick").value = ""; }catch(_){ }
    try{ __fpCatHideSuggest("comp"); __fpCatHideSuggest("member"); }catch(_){ }
  }

  function __fpCatGetFinishedById(id){
    const fid = String(id || "").trim();
    if (!fid) return null;
    try{
      if (S.fpById && S.fpById.has && S.fpById.has(fid)) return S.fpById.get(fid) || null;
    }catch(_){ }
    try{
      return (S.finished || []).find(x => String(x && x.id || "") === fid) || null;
    }catch(_){ return null; }
  }

  function __fpCatGetFinishedBom(fp){
    try{
      if (!fp) return [];
      const arr = Array.isArray(fp && (fp.components || fp.bom || fp.distintaBase)) ? (fp.components || fp.bom || fp.distintaBase) : [];
      return Array.isArray(arr) ? arr : [];
    }catch(_){ return []; }
  }

  function openSingleProduct(fpId){
    const fp = __fpCatGetFinishedById(fpId);
    if (!fp){ showToast("Prodotto finito non trovato", "warn"); return; }

    S.detailMode = "product";
    S.selectedFpId = String(fpId || "").trim();
    S.selectedKey = "";
    S.keyManual = true;

    const code = String(fp?.code || "").trim();
    const nm = String(fp?.name || fp?.nome || "").trim() || code || "Prodotto finito";
    const bom0 = __fpCatGetFinishedBom(fp);

    const prevCat = norm(fp?.categoryKeyLower || fp?.categoryKey || fp?.category || fp?.catKey || "");
    S.draft = {
      key: code,
      name: nm,
      bom: __fpCatNormalizeBom(Array.isArray(bom0) ? bom0.slice() : []),
      __prevCat: prevCat
    };

    setDetailOpen(true);
    renderDatalists();
    renderDetail();

    // reset barre di ricerca + suggerimenti
    try{ if ($("fpCatCompPick")) $("fpCatCompPick").value = ""; }catch(_){ }
    try{ if ($("fpCatCompQty")) $("fpCatCompQty").value = ""; }catch(_){ }
    try{ if ($("fpCatMemberPick")) $("fpCatMemberPick").value = ""; }catch(_){ }
    try{ __fpCatHideSuggest("comp"); __fpCatHideSuggest("member"); }catch(_){ }

    // focus componente
    try{ setTimeout(() => $("fpCatCompPick")?.focus(), 0); }catch(_){ }
  }

  function openForFinishedProduct(fpId){
    const fp = __fpCatGetFinishedById(fpId);
    if (!fp){ showToast("Prodotto finito non trovato", "warn"); return; }

    // Se ha una BOM propria => è singolo
    const direct = __fpCatGetFinishedBom(fp);
    if (direct && direct.length){
      openSingleProduct(fpId);
      return;
    }

    const catKey = norm(fp?.categoryKeyLower || fp?.categoryKey || fp?.category || fp?.catKey || "");
    if (catKey && catKey !== "singolo" && S.catMap && S.catMap.has(catKey)){
      openDetail(catKey);
      return;
    }

    // nessuna categoria: usa modalità prodotto singolo
    openSingleProduct(fpId);
  }

  async function createCategory(){
    const h = H();
    if (!h || !h.fb || !h.fb.db || !h.FS) { showToast("Firebase non pronto", "warn"); return; }
    if (!h.fb.user) { showToast("Accedi con Google", "warn"); return; }

    const name = String($("fpCatNewName")?.value || "").trim();
    if (!name) { showToast("Inserisci un nome categoria", "warn"); return; }

    let key = slugKey(name);
    if (!key) key = "cat";

    // avoid collisions
    const exists = new Set((S.cats||[]).map(c => norm(c?.key || "")));
    if (exists.has(key)){
      let i=2;
      while (exists.has(key + "_" + i)) i++;
      key = key + "_" + i;
    }

    try{
      const { doc, setDoc, serverTimestamp } = h.FS;
      const ref = doc(h.fb.db, "orgs", h.ORG_ID, "finishedProductCategories", keyToId(key));
      await setDoc(ref, {
        key,
        name,
        nameLower: name.toLowerCase(),
        bom: [],
        createdAt: serverTimestamp(),
        createdBy: h.fb.user.email || h.fb.user.uid || "",
        updatedAt: serverTimestamp(),
        updatedBy: h.fb.user.email || h.fb.user.uid || ""
      }, { merge: true });
      showToast("Categoria creata");
      setCreateOpen(false);
      openDetail(key);
    }catch(e){
      console.warn("create finishedProductCategories failed", e);
      showToast("Errore creazione categoria", "err");
    }
  }

  function __cleanKey(v){
    return slugKey(String(v || ""));
  }

  async function __renameCategoryKey(oldKey, newKey, name, bom){
    const h = H();
    if (!h || !h.fb || !h.fb.db || !h.FS) { showToast("Firebase non pronto", "warn"); return false; }
    if (!h.fb.user) { showToast("Accedi con Google", "warn"); return false; }

    const fromKey = norm(oldKey);
    const toKey = norm(newKey);
    if (!fromKey || !toKey) return false;
    if (fromKey == toKey) return true;

    // collision guard
    if (S.catMap && S.catMap.has(toKey)) {
      showToast("Esiste già una categoria con questa chiave", "warn");
      return false;
    }

    const { doc, setDoc, getDoc, deleteDoc, updateDoc, serverTimestamp } = h.FS;
    const actor = (h.fb.user && (h.fb.user.email || h.fb.user.uid)) || "";

    // Leggi doc sorgente (così preservi eventuali campi extra)
    let src = null;
    try{
      const snap = await getDoc(doc(h.fb.db, "orgs", h.ORG_ID, "finishedProductCategories", keyToId(fromKey)));
      if (!snap || !snap.exists || !snap.exists()) {
        showToast("Categoria non trovata", "err");
        return false;
      }
      src = snap.data() || {};
    }catch(e){
      console.warn("rename category getDoc failed", e);
      showToast("Errore lettura categoria", "err");
      return false;
    }

    // 1) Crea (o aggiorna) nuovo doc
    const dstRef = doc(h.fb.db, "orgs", h.ORG_ID, "finishedProductCategories", keyToId(toKey));
    const payload = Object.assign({}, src, {
      key: toKey,
      name: String(name || "").trim(),
      nameLower: String(name || "").trim().toLowerCase(),
      bom: Array.isArray(bom) ? bom : [],
      updatedAt: serverTimestamp(),
      updatedBy: actor
    });
    if (!payload.createdAt) payload.createdAt = serverTimestamp();
    if (!payload.createdBy) payload.createdBy = actor;

    try{
      await setDoc(dstRef, payload, { merge: true });
    }catch(e){
      console.warn("rename category setDoc failed", e);
      showToast("Errore creazione nuova categoria", "err");
      return false;
    }

    // 2) Aggiorna tutti i prodotti finiti collegati
    const mem = membersForKey(fromKey);
    let okN = 0, failN = 0;

    for (const fp of (mem || [])){
      const id = String(fp?.id || "").trim();
      if (!id) continue;
      try{
        await updateDoc(doc(h.fb.db, "orgs", h.ORG_ID, "finishedProducts", id), {
          categoryKey: toKey,
          categoryKeyLower: toKey,
          updatedAt: serverTimestamp(),
          updatedBy: actor
        });
        okN++;
      }catch(e){
        console.warn("rename category update finishedProducts failed", id, e);
        failN++;
      }
    }

    // 3) Elimina il doc vecchio SOLO se tutti i prodotti sono stati aggiornati
    if (failN === 0){
      try{
        await deleteDoc(doc(h.fb.db, "orgs", h.ORG_ID, "finishedProductCategories", keyToId(fromKey)));
      }catch(e){
        console.warn("rename category delete old failed", e);
        showToast("Categoria rinominata, ma non riesco a eliminare la vecchia (permessi)", "warn");
      }
      showToast("Categoria rinominata");
      return true;
    }

    showToast(`Categoria rinominata, ma ${failN} prodotti non aggiornati (ho lasciato anche la vecchia categoria)`, "warn");
    return true;
  }

  async function saveSingleProductBom(){
    const h = H();
    if (!h || !h.fb || !h.fb.db || !h.FS) { showToast("Firebase non pronto", "warn"); return; }
    if (!h.fb.user) { showToast("Accedi con Google", "warn"); return; }

    const fid = String(S.selectedFpId || "").trim();
    if (!fid){ showToast("Prodotto finito non valido", "warn"); return; }

    const bom0 = __fpCatNormalizeBom((S.draft && Array.isArray(S.draft.bom)) ? S.draft.bom : []);
    const bom = bom0.map(c => {
      const code = String(c?.code || "").trim();
      if (!code) return null;
      const name = String(c?.name || "").trim();
      const uom = String(c?.uom || "").trim();
      const qtyRaw = String(c?.qtyRaw || "").trim();
      const qtyNum = (c && c.qty != null && Number.isFinite(Number(c.qty))) ? Number(c.qty) : (c?.qty != null ? Number(c.qty) : null);
      const productId = String(c?.productId || "").trim() || keyToId(code.toLowerCase());
      return { productId, code, name, qty: (Number.isFinite(qtyNum) ? qtyNum : null), qtyRaw, uom };
    }).filter(Boolean);

    try{
      const { doc, setDoc, serverTimestamp, deleteField } = h.FS;
      const ref = doc(h.fb.db, "orgs", h.ORG_ID, "finishedProducts", fid);

      const payload = {
        components: bom,
        updatedAt: serverTimestamp(),
        updatedBy: h.fb.user.email || h.fb.user.uid || ""
      };

      if (bom.length){
        payload.categoryKey = "singolo";
        payload.categoryKeyLower = "singolo";
      } else {
        const prev = norm(S.draft && S.draft.__prevCat || "");
        if (prev === "singolo"){
          payload.categoryKey = deleteField();
          payload.categoryKeyLower = deleteField();
        }
      }

      await setDoc(ref, payload, { merge: true });
      showToast("Distinta salvata");
    }catch(e){
      console.warn("save finishedProduct BOM failed", e);
      showToast("Errore salvataggio distinta", "err");
    }
  }

  async function saveCategory(){
    if (S.detailMode === "product"){
      await saveSingleProductBom();
      return;
    }
    const h = H();
    if (!h || !h.fb || !h.fb.db || !h.FS) { showToast("Firebase non pronto", "warn"); return; }
    if (!h.fb.user) { showToast("Accedi con Google", "warn"); return; }

    const oldKey = norm(S.selectedKey);
    if (!oldKey) return;

    const name = String($("fpCatEditName")?.value || "").trim();
    if (!name) { showToast("Nome categoria non valido", "warn"); return; }

    const bom = __fpCatNormalizeBom((S.draft && Array.isArray(S.draft.bom)) ? S.draft.bom : []);
    try{ if (S.draft) S.draft.bom = bom; }catch(_){ }

    // key può essere editata: se vuota, la rigenero dal nome
    const keyRaw = String($("fpCatEditKey")?.value || "").trim();
    let newKey = __cleanKey(keyRaw) || __cleanKey(name);
    newKey = norm(newKey);

    if (!newKey){ showToast("Chiave non valida", "warn"); return; }

    // collision (se cambio chiave)
    if (newKey !== oldKey && (S.catMap && S.catMap.has(newKey))){
      showToast("Esiste già una categoria con questa chiave", "warn");
      return;
    }

    // Rinominare anche la chiave = cambia docId + aggiorna i prodotti finiti
    if (newKey !== oldKey){
      const memCount = membersForKey(oldKey).length;
      const ok = confirm(`Rinominare la categoria?

Da: ${oldKey}
A: ${newKey}
Prodotti collegati: ${memCount}

Verrà aggiornata anche la chiave su tutti i prodotti finiti.`);
      if (!ok) return;

      // allinea draft
      if (S.draft){
        S.draft.name = name;
        S.draft.key = newKey;
        S.draft.bom = bom;
      }

      const done = await __renameCategoryKey(oldKey, newKey, name, bom);
      if (done){
        S.selectedKey = newKey;
        S.keyManual = false;
        if (S.draft) S.draft.key = newKey;
        try{ const elKey = $("fpCatEditKey"); if (elKey) elKey.value = newKey; }catch(_){ }
        try{ renderList(); renderDetail(); }catch(_){ }
      }
      return;
    }

    // Salvataggio normale (chiave invariata)
    try{
      const { doc, setDoc, serverTimestamp } = h.FS;
      const ref = doc(h.fb.db, "orgs", h.ORG_ID, "finishedProductCategories", keyToId(oldKey));
      await setDoc(ref, {
        key: oldKey,
        name,
        nameLower: name.toLowerCase(),
        bom,
        updatedAt: serverTimestamp(),
        updatedBy: h.fb.user.email || h.fb.user.uid || ""
      }, { merge: true });
      showToast("Categoria salvata");
    }catch(e){
      console.warn("save finishedProductCategories failed", e);
      showToast("Errore salvataggio categoria", "err");
    }
  }

  async function deleteCategory(){
    if (S.detailMode === "product"){
      showToast("Operazione non disponibile sul prodotto singolo", "warn");
      return;
    }
    const h = H();
    if (!h || !h.fb || !h.fb.db || !h.FS) { showToast("Firebase non pronto", "warn"); return; }
    if (!h.fb.user) { showToast("Accedi con Google", "warn"); return; }

    const key = norm(S.selectedKey);
    if (!key) return;

    const mem = membersForKey(key);
    const ok = confirm(mem.length
      ? `Eliminare questa categoria?\n\nVerrà rimossa da ${mem.length} prodotti finiti.`
      : "Eliminare questa categoria?");
    if (!ok) return;

    try{
      const { doc, deleteDoc, updateDoc, deleteField } = h.FS;

      // remove category from finished products (best effort)
      for (const fp of mem.slice(0, 500)){
        const id = String(fp?.id || "");
        if (!id) continue;
        try{
          await updateDoc(doc(h.fb.db, "orgs", h.ORG_ID, "finishedProducts", id), {
            categoryKey: deleteField(),
            categoryKeyLower: deleteField()
          });
        }catch(e){
          console.warn("unassign fp from category failed", e);
        }
      }

      await deleteDoc(doc(h.fb.db, "orgs", h.ORG_ID, "finishedProductCategories", keyToId(key)));
      showToast("Categoria eliminata");
      setDetailOpen(false);
      renderList();
    }catch(e){
      console.warn("delete finishedProductCategories failed", e);
      showToast("Errore eliminazione categoria", "err");
    }
  }

  function pickCodeFromLabel(label){
    const s = String(label || "").trim();
    if (!s) return "";
    const parts = s.split(" — ");
    return String(parts[0] || "").trim();
  }

  function __fpCatBomGroupKey(code){
    const c = String(code || "").trim();
    if (!c) return "";

    // Se in passato è stato salvato direttamente l'alias come "code",
    // lo tratto come gruppo alias (se è un alias condiviso)
    try{
      const akTxt = __fpCatAliasKey(c);
      if (akTxt && S.sharedAliasKeys && S.sharedAliasKeys.has(akTxt)) return "alias:" + akTxt;
    }catch(_){ }

    const low = norm(c);
    const ak = (S.codeToSharedAliasKey && S.codeToSharedAliasKey.get(low)) ? String(S.codeToSharedAliasKey.get(low) || "") : "";
    if (ak) return "alias:" + ak;
    return "code:" + low;
  }

  function __fpCatNormalizeBom(bom){
    const arr = Array.isArray(bom) ? bom : [];
    const out = [];
    const pos = new Map();

    for (const it of arr){
      if (!it) continue;
      const code = String(it.code || it.productCode || it.codice || "").trim();
      if (!code) continue;
      const gk = __fpCatBomGroupKey(code) || ("code:" + norm(code));
      const idx = pos.get(gk);
      const rec = Object.assign({}, it, { code });
      if (idx == null){
        pos.set(gk, out.length);
        out.push(rec);
      } else {
        // last wins (così l'ultima modifica prevale)
        out[idx] = rec;
      }
    }
    return out;
  }

  function __fpCatBomDisplayCode(code){
    const c = String(code || "").trim();
    if (!c) return "";
    try{
      const p = S.prodMap.get(norm(c)) || null;
      const a = String(p?.alias || p?.aliasName || "").trim();
      if (a) return a;
    }catch(_){ }
    try{
      if (typeof getAliasForCode === "function"){
        const a2 = String(getAliasForCode(c) || "").trim();
        if (a2) return a2;
      }
    }catch(_){ }
    return c;
  }

  function addBomItem(){
    if (!S.draft) return;

    // Supporto: quantità scritta direttamente nel campo ricerca (es. "SOLFATO 20 gr")
    let rawPickAll = "";
    let rawPickClean = "";
    try{
      rawPickAll = String($("fpCatCompPick")?.value || "");
      rawPickClean = __fpCatUpdatePendingFromPick(rawPickAll);
    }catch(_){ rawPickAll = String($("fpCatCompPick")?.value || ""); rawPickClean = rawPickAll; }

    // risoluzione unica (supporta anche alias condivisi)
    let resolved = null;
    try{
      resolved = __fpCatResolveUnique("comp", rawPickClean);
      if (resolved && resolved.code){
        const lbl = String(resolved.__label || __fpCatBuildLabel(resolved.code, resolved.name) || "");
        if (lbl) $("fpCatCompPick").value = lbl;
        // se avevo una qty nel campo ricerca, precompila (solo se Q.tà vuota)
        try{ __fpCatAutofillQtyFromPending(String(resolved.code||""), String(resolved.uom||"")); }catch(_){ }
      }
    }catch(_){ }

    if (!resolved || !resolved.code){
      try{ resolved = __fpCatResolveUnique("comp", String($("fpCatCompPick")?.value || "")); }catch(_){ resolved = null; }
    }

    const code = String(resolved && resolved.code || "").trim();
    if (!code) { showToast("Seleziona un componente", "warn"); return; }

    // prodotto + U.M. target
    const p = S.prodMap.get(norm(code)) || null;
    const alias = String(p?.alias || p?.aliasName || "").trim();
    const name0 = String(p?.name || p?.nome || "").trim();
    const name = alias || name0 || code;
    const uomTarget = __fpCatNormUom(p?.uom || p?.um || "") || "pz";

    // quantità: 1) campo Q.tà, 2) fallback dal campo ricerca (pending)
    let q = String($("fpCatCompQty")?.value || "").trim();
    if (!q && __fpCatPendingCompQty && __fpCatPendingCompQty.qty != null && __fpCatPendingCompQty.uom){
      const conv = __fpCatConvertQty(__fpCatPendingCompQty.qty, __fpCatPendingCompQty.uom, uomTarget);
      if (conv != null){
        q = __fpCatFmtNum(conv);
        try{ $("fpCatCompQty").value = q; }catch(_){ }
      }
      __fpCatPendingCompQty = null;
    }

    if (!q) { showToast("Inserisci una quantità", "warn"); return; }

    const pq = __fpCatParseQtyForTarget(q, uomTarget);

    const bom0 = Array.isArray(S.draft.bom) ? S.draft.bom : [];
    const bom = __fpCatNormalizeBom(bom0);
    const gkNew = __fpCatBomGroupKey(code);
    const existingIdx = bom.findIndex(x => __fpCatBomGroupKey(x?.code) === gkNew);

    const item = {
      productId: String(p?.id || "").trim() || keyToId(norm(code)),
      code: String(code).trim(),
      name,
      qty: (pq.num != null) ? Number(pq.num) : null,
      qtyRaw: String(pq.raw || "").trim(),
      uom: uomTarget
    };

    if (existingIdx >= 0) bom[existingIdx] = item; else bom.push(item);
    S.draft.bom = bom;

    try{ $("fpCatCompPick").value = ""; }catch(_){ }
    try{ __fpCatHideSuggest("comp"); }catch(_){ }
    try{ $("fpCatCompQty").value = ""; }catch(_){ }
    try{ __fpCatPendingCompQty = null; }catch(_){ }

    renderDetail();
  }


  function removeBomIdx(idx){
    if (!S.draft) return;
    const bom = Array.isArray(S.draft.bom) ? S.draft.bom : [];
    const i = Number(idx);
    if (!Number.isFinite(i) || i < 0 || i >= bom.length) return;
    bom.splice(i, 1);
    S.draft.bom = bom;
    renderDetail();
  }

  async function addMember(){
    if (S.detailMode === "product"){
      showToast("Funzione disponibile solo per categorie", "warn");
      return;
    }
    const h = H();
    if (!h || !h.fb || !h.fb.db || !h.FS) { showToast("Firebase non pronto", "warn"); return; }
    if (!h.fb.user) { showToast("Accedi con Google", "warn"); return; }

    const key = norm(S.selectedKey);

    // prova risoluzione automatica se l'utente ha scritto solo il nome/codice
    try{
      const raw = String($("fpCatMemberPick")?.value || "");
      const resolved = __fpCatResolveUnique("member", raw);
      if (resolved && resolved.code){
        $("fpCatMemberPick").value = __fpCatBuildLabel(resolved.code, resolved.name);
      }
    }catch(_){ }

    const code = pickCodeFromLabel($("fpCatMemberPick")?.value || "");
    if (!key) return;
    if (!code) { showToast("Seleziona un prodotto finito", "warn"); return; }

    const fp = S.fpByCode.get(norm(code)) || null;
    if (!fp || !fp.id){ showToast("Prodotto finito non trovato", "warn"); return; }

    try{
      const { doc, updateDoc, deleteField } = h.FS;
      await updateDoc(doc(h.fb.db, "orgs", h.ORG_ID, "finishedProducts", fp.id), {
        categoryKey: key,
        categoryKeyLower: key,
        // Se era "Singolo", quando lo assegno a una categoria deve ereditare la distinta base della categoria
        components: deleteField(),
        bom: deleteField(),
        distintaBase: deleteField()
      });
      showToast("Prodotto finito assegnato");
      try{ $("fpCatMemberPick").value = ""; }catch(_){ }
      try{ __fpCatHideSuggest("member"); }catch(_){ }
    }catch(e){
      console.warn("assign finishedProduct failed", e);
      showToast("Errore assegnazione prodotto finito", "err");
    }
  }

  async function removeMemberById(id){
    if (S.detailMode === "product"){
      showToast("Funzione disponibile solo per categorie", "warn");
      return;
    }
    const h = H();
    if (!h || !h.fb || !h.fb.db || !h.FS) { showToast("Firebase non pronto", "warn"); return; }
    if (!h.fb.user) { showToast("Accedi con Google", "warn"); return; }

    const fid = String(id || "").trim();
    if (!fid) return;

    try{
      const { doc, updateDoc, deleteField } = h.FS;
      await updateDoc(doc(h.fb.db, "orgs", h.ORG_ID, "finishedProducts", fid), {
        categoryKey: deleteField(),
        categoryKeyLower: deleteField()
      });
      showToast("Prodotto finito rimosso");
    }catch(e){
      console.warn("remove member failed", e);
      showToast("Errore rimozione", "err");
    }
  }

  function subscribe(){
    const h = H();
    if (!h || !h.fb || !h.fb.db || !h.FS) return false;
    if (S.unsub.cats) return true;

    try{
      const { collection, query, orderBy, onSnapshot } = h.FS;

      // categories
      S.unsub.cats = onSnapshot(
        query(collection(h.fb.db, "orgs", h.ORG_ID, "finishedProductCategories"), orderBy("nameLower", "asc")),
        (snap) => {
          const arr = [];
          snap.forEach(d => {
            const data = d.data() || {};
            let key = String(data.key || "").trim();
            if (!key){
              try{ key = decodeURIComponent(String(d.id||"")); }catch(_){ key = String(d.id||""); }
            }
            key = norm(key);
            if (!key) return;
            arr.push(Object.assign({ key }, data));
          });
          S.cats = arr;
          rebuildMaps();
          if (isActive()) renderList();
          if (S.selectedKey) renderDetail();
        },
        (err) => console.warn("finishedProductCategories watch error", err)
      );

      // finished products
      S.unsub.finished = onSnapshot(
        query(collection(h.fb.db, "orgs", h.ORG_ID, "finishedProducts"), orderBy("nameLower", "asc")),
        (snap) => {
          const arr = [];
          snap.forEach(d => arr.push(Object.assign({ id:d.id }, (d.data()||{}))));
          S.finished = arr;
          rebuildMaps();
          if (isActive()) renderList();
          if (S.selectedKey) renderDetail();
          renderDatalists();
        },
        (err) => console.warn("finishedProducts watch error", err)
      );

      // products (components)
      S.unsub.products = onSnapshot(
        query(collection(h.fb.db, "orgs", h.ORG_ID, "products"), orderBy("nameLower", "asc")),
        (snap) => {
          const arr = [];
          snap.forEach(d => arr.push(Object.assign({ id:d.id }, (d.data()||{}))));
          S.products = arr;
          rebuildMaps();
          renderDatalists();
          if (S.selectedKey) renderDetail();
        },
        (err) => console.warn("products watch error", err)
      );

      return true;
    }catch(e){
      console.warn("subscribe fp_categories failed", e);
      return false;
    }
  }

  function bindEvents(){
    // menu
    $("menuGoFinishedCategories")?.addEventListener("click", (e) => {
      e.preventDefault();
      closeSideMenuSafe();
      setViewSafe("fpCategories");
      setCreateOpen(false);
      renderDatalists();
      renderList();
    });

    // close/back
    $("btnBackFPCategories")?.addEventListener("click", ()=>{ setCreateOpen(false); try{ setDetailOpen(false); }catch(_){ } setViewSafe("home"); });
    $("btnCloseFPCategories")?.addEventListener("click", ()=>{ setCreateOpen(false); try{ setDetailOpen(false); }catch(_){ } setViewSafe("home"); });

    // list actions
    $("fpCatSearch")?.addEventListener("input", ()=>{ if (isActive()) renderList(); });
    $("btnFpCatNew")?.addEventListener("click", ()=> setCreateOpen(true));
    $("btnFpCatCancelCreate")?.addEventListener("click", ()=> setCreateOpen(false));
    $("btnFpCatCreate")?.addEventListener("click", ()=> createCategory());

    $("fpCatTbody")?.addEventListener("click", (e) => {
      if (typeof __shouldIgnoreDelegatedClick === "function" && __shouldIgnoreDelegatedClick(e, "tr.jsFpCatRow")) return;
      const tr = e.target?.closest?.("tr.jsFpCatRow");
      if (!tr) return;
      const key = String(tr.getAttribute("data-key") || "").trim();
      if (!key) return;
      e.preventDefault(); e.stopPropagation();
      openDetail(key);
    });

    // modal close
    $("btnFpCatDone")?.addEventListener("click", ()=> setDetailOpen(false));
    $("fpCatModalClose")?.addEventListener("click", ()=> setDetailOpen(false));
    $("modalFPCategory")?.addEventListener("click", (e)=>{
      const modalEl = $("modalFPCategory");
      if (typeof __isSafeBackdropClick === "function" ? __isSafeBackdropClick(e, modalEl) : (e.target === modalEl)) setDetailOpen(false);
    });

    // edit: nome + chiave (rinomina anche docId)
    try{
      const nameEl = $("fpCatEditName");
      const keyEl  = $("fpCatEditKey");

      if (nameEl && !(nameEl.dataset && nameEl.dataset.boundFpCatName === "1")){
        if (nameEl.dataset) nameEl.dataset.boundFpCatName = "1";
        nameEl.addEventListener("input", () => {
          if (!S.draft) return;
          const nm = String(nameEl.value || "").trim();
          S.draft.name = nm;
          if (!S.keyManual){
            const autoKey = slugKey(nm);
            if (autoKey){
              S.draft.key = autoKey;
              try{ if (keyEl && document.activeElement !== keyEl) keyEl.value = autoKey; }catch(_){ }
            }
          }
        });
      }

      if (keyEl && !(keyEl.dataset && keyEl.dataset.boundFpCatKey === "1")){
        if (keyEl.dataset) keyEl.dataset.boundFpCatKey = "1";

        keyEl.addEventListener("focus", () => { S.keyManual = true; });

        keyEl.addEventListener("input", () => {
          if (!S.draft) return;
          S.keyManual = true;
          const clean = slugKey(String(keyEl.value || ""));
          S.draft.key = clean || "";
        });

        keyEl.addEventListener("blur", () => {
          if (!S.draft) return;
          const clean = slugKey(String(keyEl.value || ""));
          if (clean){
            keyEl.value = clean;
            S.draft.key = clean;
            S.keyManual = true;
          } else {
            // se svuota: torna in auto dal nome
            S.keyManual = false;
            const nm = String(nameEl && nameEl.value || "").trim();
            const autoKey = slugKey(nm);
            if (autoKey){
              keyEl.value = autoKey;
              S.draft.key = autoKey;
            } else {
              keyEl.value = "";
              S.draft.key = "";
            }
          }
        });
      }
    }catch(_){ }

    // smart search bars (componenti + prodotti finiti)
    $("fpCatCompPick")?.addEventListener("input", ()=>{ try{ __fpCatRenderSuggest("comp"); }catch(_){ } });
    $("fpCatCompPick")?.addEventListener("focus", ()=>{ try{ __fpCatRenderSuggest("comp"); }catch(_){ } });
    $("fpCatMemberPick")?.addEventListener("input", ()=>{ try{ __fpCatRenderSuggest("member"); }catch(_){ } });
    $("fpCatMemberPick")?.addEventListener("focus", ()=>{ try{ __fpCatRenderSuggest("member"); }catch(_){ } });

    // click sui suggerimenti
    $("fpCatCompSuggestWrap")?.addEventListener("click", (e)=>{
      const btn = e.target?.closest?.("button.jsFpCatSuggestPick");
      if (!btn || btn.disabled) return;
      e.preventDefault(); e.stopPropagation();
      const code = String(btn.getAttribute("data-code") || "").trim();
      const name = String(btn.getAttribute("data-name") || "").trim();
      const uom  = String(btn.getAttribute("data-uom") || "").trim();
      const pick = String(btn.getAttribute("data-pick") || "").trim();
      if (!code) return;
      try{ $("fpCatCompPick").value = pick || __fpCatBuildLabel(code, name); }catch(_){ }
      try{ __fpCatHideSuggest("comp"); }catch(_){ }
      // se nel campo ricerca avevo scritto una quantità (es. "20 gr"), la converte e la mette in Q.tà
      try{ __fpCatAutofillQtyFromPending(code, uom); }catch(_){ }
      try{ $("fpCatCompQty")?.focus(); }catch(_){ }
    });

    $("fpCatMemberSuggestWrap")?.addEventListener("click", (e)=>{
      const btn = e.target?.closest?.("button.jsFpCatSuggestPick");
      if (!btn || btn.disabled) return;
      e.preventDefault(); e.stopPropagation();
      const code = String(btn.getAttribute("data-code") || "").trim();
      const name = String(btn.getAttribute("data-name") || "").trim();
      const pick = String(btn.getAttribute("data-pick") || "").trim();
      if (!code) return;
      try{ $("fpCatMemberPick").value = pick || __fpCatBuildLabel(code, name); }catch(_){ }
      try{ __fpCatHideSuggest("member"); }catch(_){ }
      try{ $("btnFpCatMemberAdd")?.focus(); }catch(_){ }
    });

    // esc = chiudi suggerimenti
    $("modalFPCategory")?.addEventListener("keydown", (e)=>{
      if (e.key === "Escape"){
        try{ __fpCatHideSuggest("comp"); __fpCatHideSuggest("member"); }catch(_){ }
      }
    });

    // modal actions
    $("btnFpCatCompAdd")?.addEventListener("click", ()=> addBomItem());
    $("btnFpCatMemberAdd")?.addEventListener("click", ()=> addMember());
    $("btnFpCatSave")?.addEventListener("click", ()=> saveCategory());
    $("btnFpCatDelete")?.addEventListener("click", ()=> deleteCategory());

    $("fpCatCompTbody")?.addEventListener("click", (e) => {
      const btn = e.target?.closest?.("button.jsFpCatCompDel");
      const tr = e.target?.closest?.("tr.jsFpCatCompRow");
      if (!btn || !tr) return;
      const idx = tr.getAttribute("data-idx");
      removeBomIdx(idx);
    });

    $("fpCatMembersTbody")?.addEventListener("click", (e) => {
      const btn = e.target?.closest?.("button.jsFpCatMemberDel");
      const tr = e.target?.closest?.("tr.jsFpCatMemberRow");
      if (!btn || !tr) return;
      const id = tr.getAttribute("data-id");
      removeMemberById(id);
    });

    // enter to add + risoluzione smart
    $("fpCatCompPick")?.addEventListener("keydown", (e)=>{
      if (e.key !== "Enter") return;
      e.preventDefault();
      try{
        const rawAll = String($("fpCatCompPick")?.value || "");
        const raw = __fpCatUpdatePendingFromPick(rawAll);
        const resolved = __fpCatResolveUnique("comp", raw);
        if (resolved && resolved.code){
          $("fpCatCompPick").value = __fpCatBuildLabel(resolved.code, resolved.name);
          __fpCatHideSuggest("comp");
          try{ __fpCatAutofillQtyFromPending(String(resolved.code||""), String(resolved.uom||"")); }catch(_){ }
          $("fpCatCompQty")?.focus();
          return;
        }
      }catch(_){ }
      try{ __fpCatRenderSuggest("comp"); }catch(_){ }
    });

    $("fpCatCompQty")?.addEventListener("keydown", (e)=>{ if (e.key === "Enter") { e.preventDefault(); addBomItem(); } });

    $("fpCatMemberPick")?.addEventListener("keydown", (e)=>{
      if (e.key !== "Enter") return;
      e.preventDefault();
      try{
        const raw = String($("fpCatMemberPick")?.value || "");
        const resolved = __fpCatResolveUnique("member", raw);
        if (resolved && resolved.code){
          $("fpCatMemberPick").value = __fpCatBuildLabel(resolved.code, resolved.name);
          __fpCatHideSuggest("member");
        }
      }catch(_){ }
      addMember();
    });
  }

  function refresh(){
    bindEvents();
    subscribe();
    renderDatalists();
    if (isActive()) renderList();
    S.ready = true;
  }

  function waitForHub(attempt){
    attempt = attempt || 0;
    const h = H();
    if (h && h.fb && h.fb.db && h.FS){
      refresh();
      return;
    }
    if (attempt > 200) return;
    setTimeout(()=>waitForHub(attempt+1), 100);
  }

  if (document.readyState === "loading"){
    document.addEventListener("DOMContentLoaded", ()=>waitForHub(0));
  } else {
    waitForHub(0);
  }

  // expose (optional)
  window.HubFPCategories = window.HubFPCategories || {};
  window.HubFPCategories.render = function(){ try{ renderList(); }catch(_){ } };
  window.HubFPCategories.openDetail = function(key){ try{ openDetail(key); }catch(_){ } };
  window.HubFPCategories.openSingleProduct = function(fpId){ try{ openSingleProduct(fpId); }catch(_){ } };
  window.HubFPCategories.openForFinishedProduct = function(fpId){ try{ openForFinishedProduct(fpId); }catch(_){ } };
})();
;
