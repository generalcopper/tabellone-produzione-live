
/* =====================================================================
   V2 runtime helpers — dashboard footer + active menu state
   ===================================================================== */
(function(){
  'use strict';

  // -------- Footer "Ultimo aggiornamento" sotto la dashboard --------
  function refreshDashboardFooter(){
    try{
      var wrap = document.querySelector('.wrap');
      if (!wrap) return;
      var lastEl = document.getElementById('statLastUpdate');
      var lastTxt = (lastEl && lastEl.textContent || '').trim();
      var parts = ['HUB INVENTARIO'];
      if (lastTxt && lastTxt !== '—') parts.push('· Ultimo aggiornamento: ' + lastTxt);
      wrap.setAttribute('data-dash-footer', parts.join(' '));
    }catch(_){}
  }

  // -------- Active menu state (evidenzia voce corrispondente alla view) --------
  // Mappa id voce menu -> id view target (dove possibile)
  var MENU_TO_VIEW = {
    menuGoHome: 'viewHome',
    menuGoInvCerea: 'viewInvCerea',
    menuGoInvConcamarise: 'viewInvConcamarise',
    menuGoInvPrisma: 'viewInvPrisma',
    menuGoSuppliers: 'viewSuppliers',
    menuGoProductsRaw: 'viewProductsRaw',
    menuGoProductsPack: 'viewProductsPack',
    menuGoFlows: 'viewFlows',
    menuGoCategories: 'viewCategories',
    menuGoFinishedProducts: 'viewFinishedProducts',
    menuGoFinishedInventory: 'viewFinishedInventory',
    menuGoFinishedCategories: 'viewFinishedCategories',
    menuGoDaneaDdt: 'viewDaneaDdt',
    menuGoRevenue: 'viewRevenue',
    menuGoOcr: 'viewOcr',
    menuGoMoveInventory: 'viewMoveInventory',
    menuGoSupplierInvoices: 'viewSupplierInvoices',
    menuGoMovements: 'viewMovements',
    menuGoTrash: 'viewTrash'
  };

  function findActiveViewId(){
    var views = document.querySelectorAll('.view.active');
    for (var i=0; i<views.length; i++){
      var v = views[i];
      // Scarta gli overlay modali — vogliamo la view "principale"
      if (v.classList.contains('modalOverlay')) continue;
      if (v.id) return v.id;
    }
    return null;
  }

  function refreshMenuActiveState(){
    try{
      var activeViewId = findActiveViewId();
      Object.keys(MENU_TO_VIEW).forEach(function(menuId){
        var btn = document.getElementById(menuId);
        if (!btn) return;
        var isActive = (MENU_TO_VIEW[menuId] === activeViewId);
        btn.classList.toggle('is-active-menu', isActive);
      });
    }catch(_){}
  }

  // -------- Setup --------
  var pollInterval = null;
  function startFooterPoll(){
    if (pollInterval) return;
    refreshDashboardFooter();
    pollInterval = setInterval(refreshDashboardFooter, 3000);
  }

  function init(){
    startFooterPoll();
    refreshMenuActiveState();

    var view = document.getElementById('viewHome');
    if (view){
      try{
        var mo = new MutationObserver(function(){
          refreshMenuActiveState();
          refreshDashboardFooter();
        });
        mo.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
      }catch(_){}
    }

    var lastEl = document.getElementById('statLastUpdate');
    if (lastEl){
      try{
        var moTxt = new MutationObserver(refreshDashboardFooter);
        moTxt.observe(lastEl, { childList: true, characterData: true, subtree: true });
      }catch(_){}
    }
  }

  if (document.readyState === 'loading'){
    document.addEventListener('DOMContentLoaded', init);
  } else {
    setTimeout(init, 80);
  }
})();
