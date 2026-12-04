
/* =====================================================================
   V6 — Robust dashboard-active sync (release lock under modal overlays)
   ===================================================================== */
(function(){
  'use strict';

  function syncDashboardClassRobust(){
    try{
      var view = document.getElementById('viewHome');
      if (!view) return;
      var isHomeActive = view.classList.contains('active');
      // Se c'è un overlay modale aperto, l'utente non sta vedendo la dashboard:
      // libera lo scroll lock per evitare scroll bloccato sull'overlay.
      var hasModalOverlay = !!document.querySelector('.view.modalOverlay.active');
      var shouldLock = isHomeActive && !hasModalOverlay;
      var prev = document.body.classList.contains('dashboard-active');
      if (prev !== shouldLock){
        document.body.classList.toggle('dashboard-active', shouldLock);
      }
    }catch(_){}
  }

  function init(){
    syncDashboardClassRobust();
    try{
      var mo = new MutationObserver(syncDashboardClassRobust);
      mo.observe(document.body, {
        subtree: true,
        attributes: true,
        attributeFilter: ['class']
      });
    }catch(_){}
  }

  if (document.readyState === 'loading'){
    document.addEventListener('DOMContentLoaded', init);
  } else {
    setTimeout(init, 100);
  }
})();
