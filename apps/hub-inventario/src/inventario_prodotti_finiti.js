/* ===== inventario_prodotti_finiti.js ===== */
/* Hub Inventario — Sezione Inventario Prodotti Finiti (viewFinishedInventory)
 * UI + rettifica rapida per sede.
 */
(function(){
  try {
    if (document.getElementById("viewFinishedInventory")) return;

    const html = `
<div id="viewFinishedInventory" class="view modalOverlay">
  <article class="card" id="fpStockCard">
    <div class="hd">
      <div class="overlayHeaderTitle">
        <button class="iconBtn overlayBack" id="btnBackFpInv" type="button" aria-label="Indietro">‹</button>
        <h2>Inventario PF</h2>
      </div>
      <div class="inlineRow" style="gap:8px; justify-content:flex-end;">
        <div class="pill" id="pillFpInvWarehouse">Sede unica</div>
        <div class="pill" id="pillFpStock">—</div>
        <button class="iconBtn" id="btnCloseFpInv" type="button" aria-label="Chiudi">×</button>
      </div>
    </div>
    <div class="bd">
      <div id="fpInvDetail" class="stack">
        <div class="inlineRow" style="justify-content:space-between; align-items:flex-end; gap:12px;">
          <div class="stack" style="flex:1; min-width: 220px;">
            <div class="hero-sub" id="fpInvDetailTitle">Inventario PF</div>
            <div class="muted">Sede unica • <b>Produci</b> per carico PF + scarico componenti</div>
          </div>
        </div>

        <div class="inlineRow listStickyBar" style="justify-content: space-between;">
          <div class="inlineRow" style="flex: 1 1 auto;">
            <div class="field fieldSearch" style="min-width: 220px;">
              <label for="fpInvSearch">Cerca</label>
              <input id="fpInvSearch" placeholder="Codice / nome…" />
            </div>
            <div class="field" style="min-width: 220px;">
              <label for="fpInvFilterCategory">Categoria</label>
              <select id="fpInvFilterCategory">
                <option value="">Tutte</option>
                <option value="__none">Non assegnata</option>
              </select>
            </div>
            <div class="field" style="min-width: 220px;">
              <label for="fpInvFilterAgenti">Filtro</label>
              <select id="fpInvFilterAgenti">
                <option value="">Tutti</option>
                <option value="agenti">Solo magazzino agenti</option>
              </select>
            </div>
          </div>
        </div>

        <div class="tableWrap" style="max-height: 420px; overflow:auto; margin-top: 10px;">
          <table class="dataGrid">
            <thead>
              <tr>
                <th style="width: 150px;">Codice</th>
                <th style="width: 800px;">Nome prodotto</th>
                <th style="width: 160px;">Categoria</th>
                <th class="qty">Q.tà</th>
              </tr>
            </thead>
            <tbody id="fpStockTbody">
              <tr><td class="td-muted" colspan="4">Carico inventario PF…</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </article>
</div>`;

const tpl = document.createElement("template");
    tpl.innerHTML = html;

    const anchor =
      document.getElementById("viewMovements") ||
      document.getElementById("viewFlows") ||
      document.getElementById("viewAnag") ||
      document.getElementById("toast") ||
      document.getElementById("centerPop") ||
      document.getElementById("mainModuleCode") ||
      null;

    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(tpl.content, anchor);
    else document.body.appendChild(tpl.content);
  } catch (e) {
    try { console.error("[inventario_prodotti_finiti.js] inject failed", e); } catch (_) {}
  }
})();


;
