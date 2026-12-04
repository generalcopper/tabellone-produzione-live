/* ===== revenue_view.js ===== */
// Inject "Fatturato" view markup into #viewRevenue
(function(){
  try{
    var root = document.getElementById("viewRevenue");
    if (!root) return;
    if (root.dataset && root.dataset.injected === "1") return;
    if (root.dataset) root.dataset.injected = "1";

    root.innerHTML = /* HUB_TEMPLATE:revenue.html */;
  }catch(e){
    try{ console.warn("revenue view inject failed", e); }catch(_){ }
  }
})();


;
