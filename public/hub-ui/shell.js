/* =====================================================================
   Hub Inventario — Shell dell'interfaccia
   Sostituisce le patch layout-5…layout-8. Solo comportamento di
   presentazione: nessuna lettura o scrittura di dati Firestore.
   - titolo e percorso della pagina attiva nella barra superiore
   - stato "vista aperta" su <html data-view> per gli stili
   - area sfumata sotto la linea del grafico andamento
   - utente e uscita replicati nel piede del menu laterale
   - scorciatoie dalla dashboard (DDT da verificare, fatturato)
   - contatore DDT da verificare nel menu (dato reale dell'evento Danea)
   ===================================================================== */
(function(){
  'use strict';

  var $ = function(id){ return document.getElementById(id); };

  var GROUP = {
    home: 'Panoramica',
    ops: 'Operazioni',
    imap: 'Imballaggi e materie prime',
    pf: 'Prodotti finiti',
    archive: 'Archivio'
  };

  var VIEWS = {
    viewHome:             { title: 'Dashboard',          group: GROUP.home },
    viewOcr:              { title: 'Carica OCR',         group: GROUP.ops },
    viewMoveInventory:    { title: 'Sposta inventario',  group: GROUP.ops },
    viewMovements:        { title: 'Movimenti',          group: GROUP.ops },
    viewInventory:        { title: 'Inventario',         group: GROUP.imap },
    viewFlows:            { title: 'DDT fornitori',      group: GROUP.imap },
    viewSupplierInvoices: { title: 'Fatture fornitori',  group: GROUP.imap },
    viewCategories:       { title: 'Categorie IMAP',     group: GROUP.imap },
    viewAnag:             { title: 'Anagrafica',         group: GROUP.imap },
    viewFinishedInventory:{ title: 'Inventario PF',      group: GROUP.pf },
    viewFPCategories:     { title: 'Categorie PF',       group: GROUP.pf },
    viewDaneaDdt:         { title: 'DDT clienti',        group: GROUP.pf },
    viewRevenue:          { title: 'Fatturato',          group: GROUP.pf },
    viewTrash:            { title: 'Cestino',            group: GROUP.archive }
  };

  var SITE_LABEL = { cerea: 'Cerea', concamarise: 'Concamarise', prisma: 'Prisma' };

  function activeViewId(){
    var overlay = document.querySelector('.view.modalOverlay.active');
    if (overlay && overlay.id) return overlay.id;
    return 'viewHome';
  }

  function inventorySite(){
    var view = $('viewInventory');
    var site = view && view.dataset ? String(view.dataset.inventorySite || '') : '';
    if (SITE_LABEL[site]) return SITE_LABEL[site];
    var pill = $('pillInvWarehouse');
    var text = String((pill && pill.textContent) || '').toLowerCase();
    if (text.indexOf('prisma') !== -1) return 'Prisma';
    if (text.indexOf('conca') !== -1) return 'Concamarise';
    if (text.indexOf('cerea') !== -1) return 'Cerea';
    return '';
  }

  function anagInfo(){
    var el = $('anagHeaderTitle');
    var raw = String((el && el.textContent) || '').trim();
    var t = raw.toLowerCase();
    if (t.indexOf('associa') !== -1 || t.indexOf('finiti') !== -1) return { title: 'Associa PF', group: GROUP.pf };
    if (t.indexOf('materie prime') !== -1) return { title: 'Materie prime', group: GROUP.imap };
    if (t.indexOf('imballaggi') !== -1) return { title: 'Imballaggi', group: GROUP.imap };
    if (t.indexOf('fornitori') !== -1) return { title: 'Fornitori', group: GROUP.imap };
    return { title: raw || 'Anagrafica', group: GROUP.imap };
  }

  function describe(id){
    var base = VIEWS[id] || VIEWS.viewHome;
    if (id === 'viewInventory'){
      var site = inventorySite();
      return { title: site ? ('Inventario ' + site) : base.title, group: base.group };
    }
    if (id === 'viewAnag') return anagInfo();
    return base;
  }

  /* ---------- Titolo, percorso e stato vista ---------- */
  var lastSig = '';
  function syncChrome(){
    try{
      var id = activeViewId();
      var info = describe(id);
      var sig = id + '|' + info.title + '|' + info.group;
      if (sig === lastSig) return;
      lastSig = sig;

      var title = $('hubPageTitle');
      var crumb = $('hubCrumb');
      if (title && title.textContent !== info.title) title.textContent = info.title;
      if (crumb && crumb.textContent !== info.group) crumb.textContent = info.group;

      if (id === 'viewInventory'){
        var h2 = document.querySelector('#viewInventory .overlayHeaderTitle h2');
        if (h2 && h2.textContent !== info.title) h2.textContent = info.title;
      }

      document.documentElement.setAttribute('data-view', id);
      document.documentElement.classList.toggle('has-view', id !== 'viewHome');

      var docTitle = (id === 'viewHome' ? 'Hub Inventario' : info.title) + ' · General Copper';
      if (document.title !== docTitle) document.title = docTitle;
    }catch(_){ }
  }

  /* ---------- Grafico andamento: area sotto la linea ---------- */
  function enhanceTrendChart(){
    var svg = $('invTrendChart');
    if (!svg) return;
    var line = svg.querySelector('path.trendLine');
    if (!line) return;
    var d = line.getAttribute('d');
    if (!d) return;
    var ns = 'http://www.w3.org/2000/svg';
    var vb = String(svg.getAttribute('viewBox') || '0 0 480 180').split(/\s+/).map(parseFloat);
    var H = vb[3] || 180;
    var m = d.match(/^\s*M\s*([-\d.]+)[\s,]+([-\d.]+)/);
    if (!m) return;
    var firstX = parseFloat(m[1]);
    var dot = svg.querySelector('circle.trendDot:not(.trendDotFocus)');
    var lastX = dot ? parseFloat(dot.getAttribute('cx')) : NaN;
    if (!isFinite(lastX)){
      try{ var bb = line.getBBox(); lastX = bb.x + bb.width; }catch(_){ return; }
    }
    var gridLines = svg.querySelectorAll('g.trendGrid line');
    var bottomY = H;
    if (gridLines.length){
      var y = parseFloat(gridLines[gridLines.length - 1].getAttribute('y1'));
      if (isFinite(y)) bottomY = y;
    }
    var areaD = d + ' L ' + lastX.toFixed(2) + ' ' + bottomY + ' L ' + firstX.toFixed(2) + ' ' + bottomY + ' Z';

    if (!svg.querySelector('#trendAreaGradient')){
      var defs = document.createElementNS(ns, 'defs');
      defs.id = 'trendDefs';
      defs.innerHTML = '<linearGradient id="trendAreaGradient" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0%" stop-color="#B4612F" stop-opacity="0.22"/>' +
        '<stop offset="100%" stop-color="#B4612F" stop-opacity="0"/></linearGradient>';
      svg.insertBefore(defs, svg.firstChild);
    }
    var area = svg.querySelector('path.trendArea');
    if (!area){
      area = document.createElementNS(ns, 'path');
      area.setAttribute('class', 'trendArea');
      area.setAttribute('fill', 'url(#trendAreaGradient)');
      line.parentNode.insertBefore(area, line);
    }
    if (area.getAttribute('d') !== areaD) area.setAttribute('d', areaD);
  }

  /* ---------- Utente nel menu laterale ---------- */
  function syncUser(){
    try{
      var pill = $('pillUser');
      var txt = $('pillUserText');
      var box = $('sideUser');
      if (!box) return;
      var visible = !!pill && pill.style.display !== 'none';
      var name = String((txt && txt.textContent) || '').trim();
      box.hidden = !visible;
      if (!visible) return;
      var nameEl = $('sideUserName');
      if (nameEl && nameEl.textContent !== name) nameEl.textContent = name;
      var av = $('sideUserAvatar');
      var initial = name ? name.charAt(0).toUpperCase() : '';
      if (av && av.textContent !== initial) av.textContent = initial;
    }catch(_){ }
  }

  /* ---------- Stato sincronizzazione (classe per stile) ---------- */
  function syncStatus(){
    try{
      var dot = $('dotSync');
      var pill = $('pillSync');
      if (!dot || !pill) return;
      var state = dot.classList.contains('bad') ? 'bad' : (dot.classList.contains('ok') ? 'ok' : 'warn');
      if (pill.getAttribute('data-state') !== state) pill.setAttribute('data-state', state);
      var label = String(($('pillSyncText') || {}).textContent || '').trim();
      if (label && pill.getAttribute('title') !== label) pill.setAttribute('title', label);
    }catch(_){ }
  }

  /* ---------- Scorciatoie dashboard ---------- */
  function bindShortcut(el, targetId){
    if (!el || el.dataset.shellBound === '1') return;
    el.dataset.shellBound = '1';
    var go = function(){ var t = $(targetId); if (t) t.click(); };
    el.addEventListener('click', go);
    el.addEventListener('keydown', function(e){
      if (e.key === 'Enter' || e.key === ' '){ e.preventDefault(); go(); }
    });
  }

  /* ---------- Contatore DDT da verificare nel menu ---------- */
  function setDaneaCount(n){
    var badge = $('navCountDanea');
    if (!badge) return;
    var v = Number(n) || 0;
    badge.hidden = v <= 0;
    badge.textContent = v > 99 ? '99+' : String(v);
  }

  function init(){
    syncChrome();
    syncUser();
    syncStatus();
    bindShortcut($('statDdtTile'), 'menuGoDaneaDdt');
    bindShortcut($('homeRevenueTotalCockpit'), 'menuGoRevenue');

    var logout = $('sideUserLogout');
    if (logout) logout.addEventListener('click', function(){ var b = $('btnLogout'); if (b) b.click(); });

    window.addEventListener('HubDaneaDdtCountsUpdated', function(ev){
      setDaneaCount(ev && ev.detail ? ev.detail.verify : 0);
    });
    window.addEventListener('HubInventorySession', function(){ setDaneaCount(0); });
    try{ if (window.HubDaneaDdt && window.HubDaneaDdt.counts) setDaneaCount(window.HubDaneaDdt.counts.verify); }catch(_){ }

    var pending = false;
    var schedule = function(){
      if (pending) return;
      pending = true;
      requestAnimationFrame(function(){
        pending = false;
        syncChrome();
        syncUser();
        syncStatus();
      });
    };
    try{
      new MutationObserver(schedule).observe(document.body, {
        subtree: true, attributes: true, attributeFilter: ['class', 'style', 'data-inventory-site']
      });
      ['anagHeaderTitle', 'pillInvWarehouse', 'pillUserText'].forEach(function(id){
        var el = $(id);
        if (el) new MutationObserver(schedule).observe(el, { childList: true, characterData: true, subtree: true });
      });
    }catch(_){ }

    var chartPending = false;
    var svg = $('invTrendChart');
    if (svg){
      try{
        new MutationObserver(function(){
          if (chartPending) return;
          chartPending = true;
          requestAnimationFrame(function(){ chartPending = false; try{ enhanceTrendChart(); }catch(_){ } });
        }).observe(svg, { childList: true, subtree: true, attributes: true, attributeFilter: ['d', 'cx', 'cy'] });
      }catch(_){ }
      try{ enhanceTrendChart(); }catch(_){ }
    }

    // Le viste iniettate dal bundle arrivano dopo: ricontrolla quando l'app è pronta.
    window.addEventListener('HubInvReady', schedule);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
