/* ===== danea_ddt_download_view.js ===== */
// Inject "Scarica flussi DDT" view markup into #viewDaneaDdt
(function(){
  try{
    var root = document.getElementById("viewDaneaDdt");
    if (!root) return;
    if (root.dataset && root.dataset.injected === "1") return;
    if (root.dataset) root.dataset.injected = "1";

    root.innerHTML = /* HUB_TEMPLATE:danea_ddt_download.html */;
  }catch(e){
    try{ console.warn("danea view inject failed", e); }catch(_){ }
  }
})();
;

