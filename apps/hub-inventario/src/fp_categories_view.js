/* ===== fp_categories_view.js ===== */
// Inject "Categorie prodotti finiti" view markup into #viewFPCategories
(function(){
  try{
    var root = document.getElementById("viewFPCategories");
    if (!root) return;
    if (root.dataset && root.dataset.injected === "1") return;
    if (root.dataset) root.dataset.injected = "1";

    root.innerHTML = /* HUB_TEMPLATE:fp_categories.html */;
  }catch(e){
    try{ console.warn("fp_categories_view inject failed", e); }catch(_){ }
  }
})();

