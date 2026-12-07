import { JSDOM } from 'jsdom';
const {DOMParser} = new JSDOM('').window;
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


export {parseEasyfattXml, parseFraction, compQtyPerUnit, hashStr};
