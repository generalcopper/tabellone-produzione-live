
/* =====================================================================
   V5 — Iniezione logo mark + sottotitolo "view corrente" nell'header
   ===================================================================== */
(function(){
  'use strict';

  // Mappa view ID -> etichetta leggibile
  var VIEW_LABELS = {
    viewHome: 'Dashboard',
    viewInvCerea: 'Inventario · Cerea',
    viewInvConcamarise: 'Inventario · Concamarise',
    viewInvPrisma: 'Inventario · Prisma',
    viewSuppliers: 'Fornitori',
    viewProductsRaw: 'Materie prime',
    viewProductsPack: 'Imballaggi',
    viewFlows: 'DDT fornitori',
    viewCategories: 'Categorie IMAP',
    viewFinishedProducts: 'Associa PF',
    viewFinishedInventory: 'Inventario PF',
    viewFinishedCategories: 'Categorie PF',
    viewDaneaDdt: 'DDT clienti',
    viewRevenue: 'Fatturato',
    viewOcr: 'Carica OCR',
    viewMoveInventory: 'Sposta inventario',
    viewSupplierInvoices: 'Fatture fornitori',
    viewMovements: 'Movimenti',
    viewTrash: 'Cestino'
  };

  // SVG cube/box — icona thematica per inventario
  var BRAND_LOGO_SVG = ''
    + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    +   '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>'
    +   '<path d="M3.27 6.96 12 12.01l8.73-5.05"/>'
    +   '<path d="M12 22.08V12"/>'
    + '</svg>';

  function ensureBrandLogo(){
    var hdrLeft = document.querySelector('header.headerRow .hdrLeft');
    if (!hdrLeft) return;
    if (hdrLeft.querySelector('.hdrBrandLogo')) return;
    var hdrTitles = hdrLeft.querySelector('.hdrTitles');
    var logo = document.createElement('div');
    logo.className = 'hdrBrandLogo';
    logo.setAttribute('aria-hidden', 'true');
    logo.innerHTML = BRAND_LOGO_SVG;
    if (hdrTitles){
      hdrLeft.insertBefore(logo, hdrTitles);
    } else {
      hdrLeft.appendChild(logo);
    }
  }

  function ensureSubtitle(){
    var hdrTitles = document.querySelector('header.headerRow .hdrTitles');
    if (!hdrTitles) return;
    if (hdrTitles.querySelector('.hdrViewSubtitle')) return;
    var sub = document.createElement('div');
    sub.className = 'hdrViewSubtitle';
    sub.textContent = '';
    hdrTitles.appendChild(sub);
  }

  function findActiveViewId(){
    var views = document.querySelectorAll('.view.active');
    for (var i=0; i<views.length; i++){
      var v = views[i];
      if (v.classList.contains('modalOverlay')) continue;
      if (v.id) return v.id;
    }
    return null;
  }

  function updateSubtitle(){
    var sub = document.querySelector('.hdrViewSubtitle');
    if (!sub) return;
    var id = findActiveViewId();
    var label = (id && VIEW_LABELS[id]) || '';
    if (sub.textContent !== label){
      sub.textContent = label;
    }
  }

  function init(){
    ensureBrandLogo();
    ensureSubtitle();
    updateSubtitle();
    try {
      var mo = new MutationObserver(function(){
        ensureBrandLogo();
        ensureSubtitle();
        updateSubtitle();
      });
      mo.observe(document.body, {
        subtree: true,
        attributes: true,
        attributeFilter: ['class']
      });
    } catch(_){}
  }

  if (document.readyState === 'loading'){
    document.addEventListener('DOMContentLoaded', init);
  } else {
    setTimeout(init, 80);
  }
})();
