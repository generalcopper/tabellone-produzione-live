/* ===== supplier_invoices_view.js ===== */
/* Inject viewSupplierInvoices (Fatture fornitori) */
(function(){
  try{
    const root = document.getElementById("viewSupplierInvoices");
    if (!root) return;
    try{ if (root.dataset && root.dataset.injected === "1") return; }catch(_){}
    try{ if (root.dataset) root.dataset.injected = "1"; }catch(_){}

    root.innerHTML = /* HUB_TEMPLATE:supplier_invoices.html */;
  }catch(e){
    try{ console.warn("supplierInvoices view inject failed", e); }catch(_){}
  }
})();

