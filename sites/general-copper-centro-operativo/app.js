(function () {
  'use strict';
  const D = window.GCData;
  const $ = id => document.getElementById(id);
  const BASE = 'https://tabellone-produzione-liv-e313e.firebaseapp.com/';
  const APPS = Object.freeze({inventory:{name:'Hub inventario',desc:'Articoli e disponibilità',file:'hub_inventario.html',icon:'box'},agents:{name:'Ordini agenti',desc:'Raccolta ordini',file:'hub_ordini_agenti.html',icon:'users'},write:{name:'Tabellone Write',desc:'Gestione della produzione',file:'tabellone_write.html',icon:'monitor'},kiosk:{name:'Monitor polveri',desc:'Vista del reparto',file:'hub_linea_polveri_kiosk.html',icon:'powder'}});
  const LINES = [{name:'Liquidi',desc:'Miscelazione e confezionamento',icon:'drop',file:'hub_linea_liquidi.html'},{name:'Polveri',desc:'Lavorazione e confezionamento',icon:'powder',file:'hub_linea_polveri.html'},{name:'Granulari',desc:'Lavorazione e confezionamento',icon:'grain',file:'hub_granulari.html'}];
  const VIEWS = {
    panoramica:{title:'Centro operativo',label:'Panoramica',description:'Produzione, ordini e gestione aziendale. In un unico spazio.'},
    produzione:{title:'Produzione',label:'Produzione',description:'Le tre linee General Copper e gli strumenti del reparto.'},
    documenti:{title:'Ordini e documenti',label:'Ordini e documenti',description:'Consulta i documenti disponibili nella lettura aziendale.'},
    magazzino:{title:'Magazzino',label:'Magazzino',description:'Articoli, disponibilità e fabbisogni per la produzione.'},
    commerciale:{title:'Vendite e acquisti',label:'Vendite e acquisti',description:'La vista economica dell’azienda, con fonti distinte e verificate.'},
    scadenze:{title:'Scadenze',label:'Scadenze',description:'Incassi, pagamenti e impegni da seguire.'}
  };
  const displayMode = new URLSearchParams(location.search).get('display') === '1';
  const state = {view:'panoramica',snapshot:null,fileName:'',period:'year',query:'',type:'',orderStatus:'',page:0,inventoryPage:0,inventoryQuery:'',inventoryStock:'',purchasePage:0,purchaseQuery:'',dueDirection:'',dueQuery:'',dueStatus:'upcoming',duePage:0,dueTab:'receipts',importId:0};
  const PAGE_SIZE = 25;
  const fmtNumber = new Intl.NumberFormat('it-IT',{maximumFractionDigits:4});
  const fmtEuro = new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR'});
  const fmtUnitPrice = new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR',minimumFractionDigits:2,maximumFractionDigits:6});
  const fmtDate = new Intl.DateTimeFormat('it-IT',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Europe/Rome'});
  const fmtDateTime = new Intl.DateTimeFormat('it-IT',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Rome'});
  const icon = name => '<svg aria-hidden="true"><use href="#i-' + name + '"/></svg>';
  const external = (file, label, cls='button') => '<a class="' + cls + '" href="' + BASE + file + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
  const number = value => value == null ? '—' : fmtNumber.format(Number(value));
  const euro = value => value == null ? '—' : fmtEuro.format(Number(value));
  const unitPrice = value => value == null ? '—' : fmtUnitPrice.format(Number(value));
  const date = value => value ? fmtDate.format(new Date(value.length === 10 ? value + 'T12:00:00Z' : value)) : '—';
  const dateTime = value => value ? fmtDateTime.format(new Date(value)) : 'Non disponibile';
  const docs = () => state.snapshot ? state.snapshot.documents : [];
  const periodDocs = () => D.filterDocuments(docs(),{period:state.period});
  const filteredDocs = () => D.filterDocuments(docs(),state).filter(d=>!state.orderStatus||(state.orderStatus==='open'?['Confermato','Parz. concluso'].includes(d.status_label):d.status_label===state.orderStatus));
  const isExtended=()=>state.snapshot?.coverage.source==='verified_danea_exports';
  const filteredDue = () => isExtended()?D.ledgerRows(state.snapshot,{period:state.period,status:state.dueStatus,direction:state.dueDirection,query:state.dueQuery}):D.deadlines(docs(),{period:state.period,status:state.dueStatus});
  const financial=()=>D.metrics(state.snapshot,state.period);
  const valueMetric=(label,iconName,desc,value,money=true)=>metric(label,iconName,desc,'','').replace('>—</div>','>'+(money?euro(value):number(value))+'</div>');
  function node(tag, text, cls) { const n=document.createElement(tag); if (text != null) n.textContent=text; if (cls) n.className=cls; return n; }
  function metric(label, iconName, description, id, tag='Da collegare') {
    return '<article class="metric-card"><div class="metric-top"><span>'+label+'</span><span class="metric-icon">'+icon(iconName)+'</span></div><div class="metric-value"'+(id?' id="'+id+'"':'')+'>—</div><div class="metric-bottom"><span>'+description+'</span>'+(tag?'<span class="mini-tag">'+tag+'</span>':'')+'</div></article>';
  }
  function financialMetrics() {
    const m=financial();
    return '<div class="metric-grid">'+valueMetric('Vendite nette','chart','Fatture e note di credito · IVA esclusa',m?.sales)+valueMetric('Acquisti registrati','cart','Data registrazione · IVA esclusa',m?.purchases)+valueMetric('Entrate saldate','wallet','Movimenti Danea · data del saldo',m?.income)+valueMetric('Uscite saldate','bank','Movimenti Danea · data del saldo',m?.expense)+'</div>';
  }
  function empty(iconName,title,description,action=false) {
    return '<div class="empty-state"><span class="empty-symbol">'+icon(iconName)+'</span><h3>'+title+'</h3><p>'+description+'</p>'+(action?'<button class="button small" type="button" data-action="source">Stato dei dati</button>':'')+'</div>';
  }
  function lines(wide=false) {
    return '<div class="production-grid'+(wide?' wide-lines':'')+'">'+LINES.map((l,i)=>'<article class="line-card"><div class="line-top"><span class="line-icon">'+icon(l.icon)+'</span><span class="line-number">0'+(i+1)+'</span></div><h3>'+l.name+'</h3><p class="line-desc">'+(wide?l.desc:'Linea di produzione')+'</p>'+(wide?'<div class="line-metrics"><div><span>Da produrre</span><strong>—</strong></div><div><span>In lavorazione</span><strong>—</strong></div></div>':'')+'<div class="line-status"><span class="status-dot"></span><span>Dati da collegare</span></div>'+external(l.file,'Apri linea','line-link')+'</article>').join('')+'</div>';
  }
  function displayStatus() { return '<div class="display-status"><div><span>Fonte gestionale</span><strong>Danea · General Copper</strong></div><div><span>Ultima copia disponibile</span><strong id="display-copy-date">—</strong></div><div><span>Aggiornamento automatico</span><strong id="display-automation-state">Da attivare</strong></div><p>Se una lettura non riesce, il centro operativo deve conservare l’ultima copia valida e indicarne la data.</p></div>'; }
  function quickApps() { return Object.values(APPS).map(a=>external(a.file,icon(a.icon)+'<span>'+a.name+'</span><small>'+a.desc+'</small>','quick-app')).join(''); }
  function documentsTable(id,compact=false) {
    return '<div class="table-wrap"><table><caption class="sr-only">Documenti della copia General Copper</caption><thead><tr><th>Documento</th><th>Cliente / fornitore</th><th>Data</th>'+(compact?'':'<th>Stato</th><th>Magazzino</th>')+'<th class="numeric">Totale</th></tr></thead><tbody id="'+id+'"></tbody></table></div>';
  }
  function renderOverview() {
    return financialMetrics()+'<div class="dashboard-grid">'+
      '<section class="panel production-panel"><div class="panel-header"><div><h2>Il reparto, a colpo d’occhio</h2><p>Le linee di produzione General Copper</p></div><a class="text-button" href="#produzione">Apri reparto</a></div><div class="panel-body">'+lines()+'<p class="production-foot">'+icon('layers')+'Le app di reparto si aprono con il loro accesso abituale.</p></div></section>'+
      '<section class="panel scadenze-panel"><div class="panel-header"><div><h2>Scadenze</h2><p>Importi non saldati · tutte le scadenze</p></div><span class="metric-icon">'+icon('calendar')+'</span></div><div class="panel-body"><div class="segmented" aria-label="Tipo di scadenza"><button type="button" data-due-tab="receipts" aria-pressed="'+(state.dueTab==='receipts')+'">Da incassare</button><button type="button" data-due-tab="payments" aria-pressed="'+(state.dueTab==='payments')+'">Da pagare</button></div><div class="due-summary"><strong id="overview-pending">—</strong><span id="due-direction">'+(state.dueTab==='receipts'?'Incassi previsti':'Pagamenti previsti')+'</span></div><div class="empty-compact" id="overview-due-details">'+icon('calendar')+'<div><strong>Scadenzario da collegare</strong><p>Gli importi compariranno dopo la verifica della fonte contabile.</p></div></div><a class="text-button due-link" href="#scadenze">Consulta le scadenze</a></div></section>'+
      '<section class="panel documents-panel"><div class="panel-header"><div><h2>Ordini e documenti</h2><p id="recent-subtitle">Gli ultimi documenti disponibili</p></div><a class="text-button" href="#documenti">Vedi tutti</a></div>'+documentsTable('recent-documents',true)+'<div id="recent-empty">'+empty('document','Il prossimo ordine parte da qui','La lettura Danea porterà in questa vista ordini e documenti dell’azienda.')+'</div></section>'+
      '<section class="panel quick-panel"><div class="panel-header"><div><h2>'+(displayMode?'Stato delle letture':'Accessi rapidi')+'</h2><p>'+(displayMode?'Qualità e aggiornamento dei dati':'Gli strumenti che usi ogni giorno')+'</p></div></div><div class="panel-body">'+(displayMode?displayStatus():'<div class="quick-grid">'+quickApps()+'</div>')+'</div></section></div>';
  }
  function renderProduction() {
    return lines(true)+'<section class="panel section-space"><div class="panel-header"><div><h2>Strumenti del reparto</h2><p>Accessi alle applicazioni esistenti</p></div></div><div class="panel-body"><div class="app-list">'+[APPS.write,APPS.kiosk,APPS.inventory].map(a=>external(a.file,icon(a.icon)+'<div><strong>'+a.name+'</strong><span>'+a.desc+'</span></div>','app-row')).join('')+'</div><p class="section-note">'+icon('info')+'Quantità, avanzamento e stato delle lavorazioni saranno visibili quando le letture di produzione saranno collegate e verificate.</p></div></section>';
  }
  function renderDocuments() {
    return '<div class="metric-grid">'+metric('Documenti letti','document','Nel periodo selezionato','document-count','Nella copia')+metric('Ordini clienti','users','Documenti di tipo ordine','customer-orders','Nella copia')+metric('Ordini fornitori','cart','Documenti di tipo ordine','supplier-orders','Nella copia')+metric('Ultimo documento','clock','Data del documento più recente','last-document','')+'</div>'+
      '<section class="panel"><div class="data-toolbar"><label class="search-field">'+icon('search')+'<input type="search" id="document-search" placeholder="Cerca numero, cliente o fornitore" aria-label="Cerca documenti"></label><div class="toolbar-right"><label class="select-shell"><select id="document-type" aria-label="Tipo documento"><option value="">Tutti i documenti</option></select></label><label class="select-shell"><select id="order-status" aria-label="Stato ordine"><option value="">Tutti gli stati</option><option value="open">Ordini aperti</option><option>Da confermare</option><option>Concluso</option><option>Annullato</option></select></label><button class="button" id="export-documents" type="button">'+icon('download')+'Esporta elenco</button></div></div>'+documentsTable('document-rows')+'<div id="documents-empty"></div><div class="pagination"><span id="document-result-count" aria-live="polite"></span><div><button class="button small" id="previous-page" type="button">Precedenti</button><button class="button small" id="next-page" type="button">Successivi</button></div></div><p class="table-caption">Il totale appartiene al singolo documento. Ordini, DDT e fatture non vengono sommati tra loro.</p></section>';
  }
  function renderInventory() {
    const items=state.snapshot?.products||[],managed=items.filter(p=>p.managed);
    return '<div class="metric-grid">'+valueMetric('Articoli','box','Anagrafica completa',isExtended()?items.length:null,false)+valueMetric('Gestiti a magazzino','layers','Giacenze aggregate dei 6 magazzini',isExtended()?managed.length:null,false)+valueMetric('Con disponibilità','check','Articoli con quantità disponibile > 0',isExtended()?managed.filter(p=>Number(p.stock.available)>0).length:null,false)+valueMetric('Sottoscorta','info','Stato indicato da Danea',isExtended()?managed.filter(p=>p.stock_status==='Sotto scorta minima'||p.stock_status==='Da ordinare').length:null,false)+'</div><section class="panel"><div class="panel-header"><div><h2>Articoli, disponibilità e listini</h2><p>Apri un articolo per prezzi, fornitore e dettagli.</p></div></div><div class="data-toolbar"><label class="search-field">'+icon('search')+'<input id="inventory-search" type="search" placeholder="Cerca codice, articolo, categoria o fornitore" aria-label="Cerca articolo"></label><label class="select-shell"><select id="inventory-stock" aria-label="Filtro magazzino"><option value="">Tutti gli articoli</option><option value="available">Disponibili</option><option value="empty">Esauriti</option><option value="managed">Gestiti a magazzino</option><option value="no-code">Senza codice</option></select></label></div><div class="table-wrap"><table><thead><tr><th>Articolo</th><th>Unità</th><th class="numeric">Giacenza</th><th class="numeric">Impegnato</th><th class="numeric">Disponibile</th><th class="numeric">In arrivo</th><th>Stato</th></tr></thead><tbody id="inventory-rows"></tbody></table></div><div class="pagination"><span id="inventory-result-count"></span><div><button class="button small" id="inventory-previous">Precedenti</button><button class="button small" id="inventory-next">Successivi</button></div></div><p class="table-caption">Quantità espresse nell’unità del singolo articolo. Nessuna somma fra kg, pezzi e litri. Le disponibilità comprendono tutti i magazzini.</p></section>';
  }
  function renderCommercial() {
    const m=financial();
    return financialMetrics()+'<div class="metric-grid">'+valueMetric('Ordini clienti aperti','users','Confermati o parzialmente conclusi · tutto lo storico',m?.customerOpen,false)+valueMetric('Ordini fornitori aperti','cart','Confermati · tutto lo storico',m?.supplierOpen,false)+valueMetric('Residuo fatture clienti','wallet','Saldo documenti del periodo in Danea',m?.salesRemaining)+valueMetric('Residuo fornitori','bank','Saldo registrazioni del periodo in Danea',m?.purchaseRemaining)+'</div><div class="coverage-note"><strong>Copertura delle vendite: '+(isExtended()?date(state.snapshot.coverage.sales_period.from)+' – '+date(state.snapshot.coverage.sales_period.to):'da verificare')+'.</strong>Acquisti per data di registrazione. Entrate e uscite comprendono i movimenti saldati presenti in Danea, inclusi movimenti manuali e giroconti; non sono una riconciliazione bancaria.</div><section class="panel section-space"><div class="panel-header"><div><h2>Documenti fornitori</h2><p>Fatture e note di credito registrate · IVA e residui separati</p></div></div><div class="data-toolbar"><label class="search-field">'+icon('search')+'<input id="purchase-search" type="search" placeholder="Cerca fornitore, numero o protocollo" aria-label="Cerca documenti fornitori"></label></div><div class="table-wrap"><table><thead><tr><th>Documento / protocollo</th><th>Fornitore</th><th>Registrazione</th><th class="numeric">Imponibile</th><th class="numeric">Totale</th><th class="numeric">Residuo</th></tr></thead><tbody id="purchase-rows"></tbody></table></div><div class="pagination"><span id="purchase-result-count"></span><div><button class="button small" id="purchase-previous">Precedenti</button><button class="button small" id="purchase-next">Successivi</button></div></div></section>';
  }
  function renderDeadlines() {
    const m=financial();
    return '<div class="metric-grid">'+valueMetric('Entrate da saldare','wallet','Tutte le scadenze, anche fuori periodo',m?.expectedIncome)+valueMetric('Uscite da saldare','bank','Tutte le scadenze, anche fuori periodo',m?.expectedExpense)+metric('Movimenti nel periodo','calendar','Filtro per data di scadenza','due-count','')+metric('Scaduti nel periodo','clock','Non saldati in Danea','overdue-count','')+'</div><section class="panel"><div class="panel-header"><div><h2>Scadenzario e pagamenti</h2><p>Scadenza e saldo effettivo sono indicati separatamente.</p></div></div><div class="data-toolbar"><label class="search-field">'+icon('search')+'<input id="due-search" type="search" placeholder="Cerca soggetto, documento o risorsa" aria-label="Cerca movimenti"></label><div class="toolbar-right"><label class="select-shell"><select id="due-direction-filter" aria-label="Verso movimento"><option value="">Entrate e uscite</option><option value="in">Entrate</option><option value="out">Uscite</option></select></label><label class="select-shell"><select id="due-status" aria-label="Stato scadenza"><option value="all">Tutti gli stati</option><option value="overdue">Scaduti</option><option value="upcoming">Da saldare, non scaduti</option><option value="paid">Saldati</option><option value="unknown">Da verificare</option></select></label></div></div><div class="table-wrap"><table><thead><tr><th>Scadenza / saldo</th><th>Documento / risorsa</th><th>Soggetto</th><th>Stato</th><th class="numeric">Importo</th></tr></thead><tbody id="due-rows"></tbody></table></div><div id="due-empty"></div><div class="pagination"><span id="due-result-count" aria-live="polite"></span><div><button class="button small" id="due-previous">Precedenti</button><button class="button small" id="due-next">Successivi</button></div></div><p class="table-caption">Stati e movimenti della copia Danea. La data di saldo è presente solo per i movimenti segnati come saldati.</p></section>';
  }
  const renderers={panoramica:renderOverview,produzione:renderProduction,documenti:renderDocuments,magazzino:renderInventory,commerciale:renderCommercial,scadenze:renderDeadlines};
  /* Il monitor direzionale (kiosk.js) riceve la copia già validata, senza rileggerla. */
  function publish(){window.dispatchEvent(new CustomEvent('gc:data',{detail:{snapshot:state.snapshot}}));}
  function render() {
    if(displayMode){renderConnection();publish();return;} // sul monitor è visibile solo il kiosk: nessun dato economico nel DOM
    const v=VIEWS[state.view];
    $('page-title').textContent=v.title; $('page-description').textContent=v.description; $('breadcrumb-view').textContent=v.label;
    document.title='General Copper · '+v.label;
    document.querySelectorAll('nav a').forEach(a=>{if(a.dataset.view===state.view)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});
    $('view-content').innerHTML=renderers[state.view]();
    $('period').disabled=['produzione','magazzino'].includes(state.view);
    renderConnection();
    if(state.view==='panoramica') {
      const recent=periodDocs(); fillDocuments($('recent-documents'),recent.slice(0,displayMode?(window.innerHeight<850?2:3):6),true);
      $('recent-empty').hidden=recent.length>0;
      if(state.snapshot){$('recent-subtitle').textContent=number(recent.length)+' documenti nella copia · periodo selezionato'; if(!recent.length)$('recent-empty').innerHTML=empty('search','Nessun documento nel periodo','Seleziona un altro periodo per consultare i documenti caricati.');}
    }
    if(state.view==='documenti') {
      $('document-search').value=state.query;
      const select=$('document-type');
      Object.entries(D.TYPES).forEach(([key,label])=>{const option=node('option',label);option.value=key;select.append(option);}); select.value=state.type;
      $('order-status').value=state.orderStatus;updateDocuments();
    }
    if(state.view==='scadenze'){$('due-status').value=state.dueStatus;$('due-direction-filter').value=state.dueDirection;$('due-search').value=state.dueQuery;updateDeadlines();}
    if(state.view==='magazzino'){$('inventory-search').value=state.inventoryQuery;$('inventory-stock').value=state.inventoryStock;updateInventory();}
    if(state.view==='commerciale'){$('purchase-search').value=state.purchaseQuery;updatePurchases();}
    if(state.view==='panoramica')updateOverviewDue();
    if(displayMode){
      document.querySelectorAll('a[href],button,input,select').forEach(el=>{if(el.closest('.auth-panel'))return;el.setAttribute('tabindex','-1');el.setAttribute('aria-disabled','true');if('disabled' in el)el.disabled=true;});
      if($('display-copy-date'))$('display-copy-date').textContent=state.snapshot?dateTime(state.snapshot.source_modified_at):'In attesa della prima lettura';
      if($('display-automation-state'))$('display-automation-state').textContent=state.snapshot?.acquisition.scheduled?'Ogni 30 minuti':'Su estrazione verificata';
    }
    updateFreshness();
    publish();
  }
  function renderConnection() {
    const banner=$('connection-banner');
    if(!state.snapshot){banner.innerHTML='<span class="status-dot amber"></span><p><strong>In attesa dei dati Danea.</strong> Le informazioni aziendali saranno disponibili dopo l’attivazione della lettura.</p><span class="banner-badge">Sola consultazione</span>';$('source-footer').textContent='Lettura automatica da attivare';}
    else {
      banner.replaceChildren(); banner.append(node('span',null,'status-dot blue'));
      const p=node('p');p.append(node('strong','Lettura Danea verificata. '),document.createTextNode(number(state.snapshot.documents.length)+' documenti · '+number(state.snapshot.products.length)+' articoli · estrazioni del '+dateTime(state.snapshot.source_modified_at)+'.'));
      const sourceInfo=document.querySelector('.source-card p');if(sourceInfo)sourceInfo.textContent='Ultima copia: '+dateTime(state.snapshot.source_modified_at);
      banner.append(p,node('span','Sola consultazione','banner-badge'));
      $('source-footer').textContent='Copia letta il '+dateTime(state.snapshot.imported_at);
    }
  }
  function updateFreshness() {
    if(!state.snapshot)return;
    const late=Date.now()-Date.parse(state.snapshot.source_modified_at)>60*60*1000;
    const banner=$('connection-banner'),title=banner.querySelector('strong'),dot=banner.querySelector('.status-dot');
    const label=late?'Copia da aggiornare. ':'Lettura Danea verificata. ';
    if(title&&title.textContent!==label)title.textContent=label;
    if(dot){dot.classList.toggle('amber',late);dot.classList.toggle('blue',!late);}
    const automation=$('display-automation-state');
    if(automation){const text=state.snapshot.acquisition.scheduled?(late?'Ogni 30 minuti · in ritardo':'Ogni 30 minuti'):'Su estrazione verificata';if(automation.textContent!==text)automation.textContent=text;}
  }
  function fillDocuments(target, list, compact=false) {
    const fragment=document.createDocumentFragment();
    for(const d of list) {
      const tr=node('tr'); const td=node('td'); const button=node('button',d.number+d.numbering,'document-link');button.type='button';button.dataset.documentId=d.id;button.setAttribute('aria-label','Apri '+D.TYPES[d.type]+' '+d.number+d.numbering);td.append(button,node('span',D.TYPES[d.type],'cell-secondary'));
      tr.append(td,node('td',d.customer_name||'Non indicato','customer-cell'),node('td',date(d.date),'muted'));
      if(!compact)tr.append(node('td',d.status_label||d.status||'—','status-cell'),node('td',d.warehouse||'—','muted'));
      tr.append(node('td',euro(d.total),'numeric'));fragment.append(tr);
    }
    target.replaceChildren(fragment);
  }
  function updateDocuments() {
    const available=periodDocs(); const list=filteredDocs(); const loaded=!!state.snapshot;
    $('document-count').textContent=loaded?number(available.length):'—';$('customer-orders').textContent=loaded?number(available.filter(d=>d.type==='C').length):'—';$('supplier-orders').textContent=loaded?number(available.filter(d=>d.type==='E').length):'—';$('last-document').textContent=available.length?date(available[0].date):'—';$('last-document').classList.add('date-value');
    state.page=Math.max(0,Math.min(state.page,Math.ceil(list.length/PAGE_SIZE)-1));const start=state.page*PAGE_SIZE;
    fillDocuments($('document-rows'),list.slice(start,start+PAGE_SIZE));
    $('documents-empty').hidden=list.length>0;
    $('documents-empty').innerHTML=loaded?empty('search','Nessun documento corrispondente','Prova un altro periodo, un altro tipo o una ricerca diversa.'):empty('document','Il tuo archivio, in un solo posto','I documenti compariranno con una lettura Danea. Puoi già consultare una copia locale dal pannello Stato dei dati.',true);
    $('document-result-count').textContent=list.length?(start+1)+'–'+Math.min(start+PAGE_SIZE,list.length)+' di '+number(list.length)+' documenti':loaded?'0 documenti nel filtro':'Nessuna lettura caricata';
    $('previous-page').disabled=state.page===0;$('next-page').disabled=start+PAGE_SIZE>=list.length;$('export-documents').disabled=!list.length;
  }
  function updateDeadlines() {
    if(isExtended()){updateLedger();return;}
    const loaded=!!state.snapshot;const all=D.deadlines(docs(),{period:state.period});const list=filteredDue();
    $('due-count').textContent=loaded?number(all.length):'—';$('overdue-count').textContent=loaded?number(all.filter(d=>d.status==='overdue').length):'—';
    state.duePage=Math.max(0,Math.min(state.duePage,Math.ceil(list.length/PAGE_SIZE)-1));const start=state.duePage*PAGE_SIZE;
    const fragment=document.createDocumentFragment();
    for(const item of list.slice(start,start+PAGE_SIZE)){
      const tr=node('tr');const td=node('td');const button=node('button',item.document.number+item.document.numbering,'document-link');button.type='button';button.dataset.documentId=item.document.id;td.append(button,node('span',D.TYPES[item.document.type],'cell-secondary'));
      const status=node('td');status.append(node('span',statusLabel(item.status),'status-badge '+item.status));
      tr.append(node('td',date(item.payment.date)),td,node('td',item.document.customer_name||'Non indicato','customer-cell'),status,node('td',euro(item.payment.amount),'numeric'));fragment.append(tr);
    }
    $('due-rows').replaceChildren(fragment);$('due-empty').hidden=list.length>0;
    $('due-empty').innerHTML=!loaded?empty('calendar','In attesa delle scadenze','La vista raccoglierà le scadenze disponibili nei documenti letti da Danea.'):empty('calendar',state.snapshot.paymentCount?'Nessuna scadenza nel filtro':'Questa copia non contiene scadenze',state.snapshot.paymentCount?'Prova un altro periodo o un altro stato.':'L’assenza di scadenze nel file non significa che l’azienda non abbia importi da incassare o da pagare.');
    $('due-result-count').textContent=list.length?(start+1)+'–'+Math.min(start+PAGE_SIZE,list.length)+' di '+number(list.length)+' scadenze':loaded?'0 scadenze nel filtro':'Nessuna lettura caricata';
    $('due-previous').disabled=state.duePage===0;$('due-next').disabled=start+PAGE_SIZE>=list.length;
  }
  function statusLabel(status){return {overdue:'Scaduta',upcoming:'Da saldare',paid:'Pagata',unknown:'Da verificare'}[status];}
  function pageRows(list,key,prefix) {
    state[key]=Math.max(0,Math.min(state[key],Math.ceil(list.length/PAGE_SIZE)-1));const start=state[key]*PAGE_SIZE;
    $(prefix+'-result-count').textContent=list.length?(start+1)+'–'+Math.min(start+PAGE_SIZE,list.length)+' di '+number(list.length):'Nessuna voce nel filtro';
    $(prefix+'-previous').disabled=state[key]===0;$(prefix+'-next').disabled=start+PAGE_SIZE>=list.length;
    return list.slice(start,start+PAGE_SIZE);
  }
  function updateInventory() {
    const q=state.inventoryQuery.toLocaleLowerCase('it-IT');
    const list=(state.snapshot?.products||[]).filter(p=>(!q||[p.code,p.description,p.category,p.supplier,p.barcode].join(' ').toLocaleLowerCase('it-IT').includes(q))&&(!state.inventoryStock||(state.inventoryStock==='available'?p.managed&&Number(p.stock.available)>0:state.inventoryStock==='empty'?p.managed&&p.stock_status==='Esaurito':state.inventoryStock==='managed'?p.managed:!p.code)));
    const fragment=document.createDocumentFragment();for(const p of pageRows(list,'inventoryPage','inventory')){
      const tr=node('tr'),td=node('td'),b=node('button',p.description||'Articolo senza descrizione','document-link');b.type='button';b.dataset.productId=p.id;td.append(b,node('span',p.code||'Codice non presente','cell-secondary'));tr.append(td,node('td',p.unit||'—'));
      for(const k of ['on_hand','committed','available','incoming'])tr.append(node('td',number(p.stock[k]),'numeric'));
      tr.append(node('td',p.stock_status||p.kind,'muted'));fragment.append(tr);
    }$('inventory-rows').replaceChildren(fragment);
  }
  function showProduct(id) {
    const p=state.snapshot?.products.find(p=>p.id===id);if(!p)return;
    $('detail-type').textContent='ARTICOLO · '+(p.code||'SENZA CODICE');$('detail-title').textContent=p.description;
    const body=$('detail-content');body.replaceChildren();const dl=node('dl',null,'detail-summary');
    for(const [label,value]of [['Categoria',[p.category,p.subcategory].filter(Boolean).join(' · ')],['Tipologia',p.kind],['Unità',p.unit],['IVA',p.vat_code],['Fornitore',p.supplier],['Ubicazione',p.location],['Stato',p.stock_status]])addDefinition(dl,label,value||'—');body.append(dl);
    body.append(node('h3','Disponibilità complessiva','detail-section'),simpleTable(['Giacenza','Impegnato','Disponibile','In arrivo','Scorta minima'],[['on_hand','committed','available','incoming','minimum'].map(k=>number(p.stock[k]))],[0,1,2,3,4]));
    body.append(node('h3','Listini di vendita','detail-section'),simpleTable(['Listino','Prezzo'],p.prices.map((v,i)=>['Listino '+(i+1),unitPrice(v)]),[1]));
    body.append(node('p','Prezzi riportati dall’esportazione prodotti. Nomi personalizzati dei listini e inclusione IVA sono ancora da verificare. Nessun prezzo viene modificato.','section-note'));
    if(p.supplier_price!==null)body.append(node('p','Prezzo fornitore: '+unitPrice(p.supplier_price),'section-note'));if(p.notes)body.append(node('p',p.notes,'section-note'));
    $('detail-dialog').showModal();
  }
  function updatePurchases() {
    const q=state.purchaseQuery.toLocaleLowerCase('it-IT');const list=(state.snapshot?.purchases||[]).filter(p=>D.periodMatch(p.date,state.period)&&(!q||[p.supplier,p.number,p.protocol].join(' ').toLocaleLowerCase('it-IT').includes(q))).sort((a,b)=>b.date.localeCompare(a.date)||b.protocol.localeCompare(a.protocol,'it',{numeric:true}));
    const fragment=document.createDocumentFragment();for(const p of pageRows(list,'purchasePage','purchase')){const tr=node('tr'),td=node('td'),b=node('button',p.number||p.protocol,'document-link');b.type='button';b.dataset.purchaseId=p.id;td.append(b,node('span',(p.kind==='credit'?'Nota di credito':'Fattura')+' · prot. '+p.protocol,'cell-secondary'));tr.append(td,node('td',p.supplier,'customer-cell'),node('td',date(p.date)),node('td',euro(p.net_total),'numeric'),node('td',euro(p.total),'numeric'),node('td',euro(p.remaining),'numeric'));fragment.append(tr);} $('purchase-rows').replaceChildren(fragment);
  }
  function showPurchase(id) {
    const p=state.snapshot?.purchases.find(p=>p.id===id);if(!p)return;
    $('detail-type').textContent=p.kind==='credit'?'NOTA DI CREDITO FORNITORE':'FATTURA FORNITORE';$('detail-title').textContent=p.number||p.protocol;
    const body=$('detail-content');body.replaceChildren();const dl=node('dl',null,'detail-summary');
    for(const [label,value]of [['Fornitore',p.supplier],['Data documento',date(p.document_date)],['Data registrazione',date(p.date)],['Protocollo',p.protocol],['Pagamento',p.payment_method],['Ultimo pagamento',date(p.last_payment_date)],['Imponibile',euro(p.net_total)],['IVA',euro(p.vat_total)],['Totale registrazione',euro(p.total)],['Importo dovuto',euro(p.amount_due)],['Residuo',euro(p.remaining)],['Abbuono',euro(p.adjustment)]])addDefinition(dl,label,value||'—');body.append(dl);if(p.comment)body.append(node('p',p.comment,'section-note'));body.append(node('p','L’esportazione delle registrazioni fornitori contiene la testata contabile. Le righe di acquisto non sono incluse in questa fonte.','section-note'));$('detail-dialog').showModal();
  }
  function updateLedger() {
    const all=D.ledgerRows(state.snapshot,{period:state.period});const list=filteredDue();$('due-count').textContent=number(all.length);$('overdue-count').textContent=number(all.filter(p=>p.status==='overdue').length);
    state.duePage=Math.max(0,Math.min(state.duePage,Math.ceil(list.length/PAGE_SIZE)-1));const start=state.duePage*PAGE_SIZE,fragment=document.createDocumentFragment();
    for(const p of list.slice(start,start+PAGE_SIZE)){const tr=node('tr'),dates=node('td',date(p.due_date)),description=node('td',p.description),status=node('td');dates.append(node('span',p.settled_date?'Saldo '+date(p.settled_date):'Non saldato','cell-secondary'));description.append(node('span',[p.resource,p.payment_method].filter(Boolean).join(' · '),'cell-secondary'));status.append(node('span',p.paid?'Saldato':statusLabel(p.status),'status-badge '+p.status));const amount=node('td',euro(p.amount),'numeric');amount.append(node('span',p.direction==='in'?'Entrata':'Uscita','cell-secondary'));tr.append(dates,description,node('td',p.subject||'Non indicato','customer-cell'),status,amount);fragment.append(tr);} $('due-rows').replaceChildren(fragment);$('due-empty').hidden=!!list.length;$('due-empty').innerHTML=empty('calendar','Nessun movimento nel filtro','Cambia periodo, verso o stato per consultare lo storico.');$('due-result-count').textContent=list.length?(start+1)+'–'+Math.min(start+PAGE_SIZE,list.length)+' di '+number(list.length):'Nessun movimento';$('due-previous').disabled=!state.duePage;$('due-next').disabled=start+PAGE_SIZE>=list.length;
  }
  function updateOverviewDue() {
    if(!isExtended())return;const m=financial(),incoming=state.dueTab==='receipts';$('overview-pending').textContent=euro(incoming?m.expectedIncome:m.expectedExpense);
    const pending=D.ledgerRows(state.snapshot,{direction:incoming?'in':'out'}).filter(p=>p.paid===false),overdue=pending.filter(p=>p.status==='overdue');
    const target=$('overview-due-details');target.replaceChildren();const div=node('div');div.append(node('strong',number(pending.length)+' movimenti da saldare'),node('p',number(overdue.length)+' scaduti · '+euro(D.sum(overdue.map(p=>p.amount)))));target.append(div);
  }
  function showSource() {
    if(displayMode)return;
    const coverage=$('source-coverage');coverage.replaceChildren();
    const rows=[['Documenti',state.snapshot?number(state.snapshot.documents.length)+' nella copia':'Nessuna copia caricata'],['Articoli e listini',isExtended()?number(state.snapshot.products.length)+' articoli · 7 listini':'Da collegare'],['Documenti fornitori',isExtended()?number(state.snapshot.purchases.length)+' registrazioni':'Da collegare'],['Scadenzario',isExtended()?number(state.snapshot.ledger.length)+' movimenti':'Da collegare'],['Aggiornamento Danea',state.snapshot?.acquisition.scheduled?'Automatico':'Su estrazione verificata']];
    if(isExtended())for(const source of state.snapshot.sources)rows.push([source.file,number(source.count)+' voci · '+dateTime(source.exported_at)]);
    for(const [label,value]of rows){const row=node('div',null,'coverage-row');row.append(node('span',label),node('strong',value));coverage.append(row);}
    const setup=document.querySelector('.setup-status');setup.querySelector('h3').textContent=state.snapshot?'Dati disponibili in sola lettura':'In attesa della lettura';setup.querySelector('p').textContent=state.snapshot?'Le date riportate indicano le esportazioni Danea effettivamente validate.':'Accedi all’area aziendale oppure carica una copia locale.';
    $('loaded-file').hidden=!state.snapshot;
    if(state.snapshot){$('loaded-file-name').textContent=state.fileName;$('loaded-file-info').textContent=number(state.snapshot.documents.length)+' documenti · '+number(state.snapshot.rowCount)+' righe · solo in questa finestra';}
    $('import-error').hidden=true;
    if(!$('source-dialog').open)$('source-dialog').showModal();
  }
  function addDefinition(dl,label,value) { const wrapper=node('div');wrapper.append(node('dt',label),node('dd',value));dl.append(wrapper); }
  function simpleTable(headers, rows, numericColumns=[]) {
    const wrap=node('div',null,'table-wrap');const table=node('table');const thead=node('thead');const tr=node('tr');headers.forEach((h,i)=>tr.append(node('th',h,numericColumns.includes(i)?'numeric':'')));thead.append(tr);const tbody=node('tbody');
    rows.forEach(row=>{const r=node('tr');row.forEach((v,i)=>r.append(node('td',v,numericColumns.includes(i)?'numeric':i===1?'description':'')));tbody.append(r);});table.append(thead,tbody);wrap.append(table);return wrap;
  }
  function showDocument(id) {
    const d=docs().find(item=>item.id===id);if(!d)return;
    $('detail-type').textContent=D.TYPES[d.type];$('detail-title').textContent='Documento '+d.number+d.numbering;
    const body=$('detail-content');body.replaceChildren();const dl=node('dl',null,'detail-summary');addDefinition(dl,'Cliente / fornitore',d.customer_name||'Non indicato');addDefinition(dl,'Data documento',date(d.date));addDefinition(dl,'Magazzino',d.warehouse||'Non indicato');addDefinition(dl,'Stato Danea',d.status||'Non indicato');addDefinition(dl,'Conclusione prevista',date(d.expected_date));addDefinition(dl,'Agente',d.agent||'—');addDefinition(dl,'Listino',d.price_list||'—');if(d.remaining!==null)addDefinition(dl,'Residuo da saldare',euro(d.remaining));body.append(dl);if(d.comment)body.append(node('p',d.comment,'section-note'));
    body.append(node('h3','Righe documento ('+number(d.rows.length)+')','detail-section'));
    const showRows=d.rows.slice(0,200);
    if(showRows.length)body.append(simpleTable(['Codice','Descrizione','Quantità','Unità','Prezzo','Totale'],showRows.map(r=>[r.code||'—',r.description||'—',number(r.quantity),r.unit||'—',unitPrice(r.price),euro(r.total)]),[2,4,5]));
    else body.append(node('p','Nessuna riga presente nella copia.','section-note'));
    if(d.rows.length>200)body.append(node('p','Mostrate le prime 200 righe di '+number(d.rows.length)+'. Consulta il documento originale per l’elenco completo.','section-note'));
    const totals=node('dl',null,'detail-totals');addDefinition(totals,'Imponibile',euro(d.net_total));addDefinition(totals,'IVA',euro(d.vat_total));addDefinition(totals,'Totale documento',euro(d.total));body.append(totals);
    if(d.payments.length){body.append(node('h3','Scadenze presenti nel documento','detail-section'));body.append(simpleTable(['Data','Stato nella copia','Acconto','Importo'],d.payments.slice(0,200).map(p=>[date(p.date),p.paid===true?'Pagata':p.paid===false?'Non pagata':'Da verificare',p.advance===true?'Sì':p.advance===false?'No':'Non indicato',euro(p.amount)]),[3]));if(d.payments.length>200)body.append(node('p','Mostrate le prime 200 scadenze del documento.','section-note'));}
    body.append(node('p','Dati della copia caricata. Il totale del documento non viene usato come saldo contabile o giacenza.','section-note'));
    $('detail-dialog').showModal();
  }
  let toastTimer;
  function toast(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>{$('toast').hidden=true;},5000);}
  async function importFile(file) {
    if(displayMode||!file)return;
    const requestId=++state.importId;const button=$('import-button');button.disabled=true;button.textContent='Verifica della lettura…';$('import-error').hidden=true;
    try{
      if(file.size>D.MAX_BYTES)throw new Error('Il file supera il limite di 64 MB.');
      const text=await file.text();if(requestId!==state.importId)return;
      const snapshot=D.parseSnapshot(text);state.snapshot=snapshot;state.fileName=file.name;state.page=0;state.duePage=0;
      render();showSource();toast('Lettura General Copper caricata. I dati restano in questa finestra.');
    }catch(error){if(requestId===state.importId){$('import-error').textContent=error.message||'La lettura non è utilizzabile.';$('import-error').hidden=false;}}
    finally{if(requestId===state.importId){button.disabled=false;button.innerHTML=icon('upload')+'Carica lettura';$('file-input').value='';}}
  }
  function exportDocuments(){const list=filteredDocs();if(!list.length)return;const blob=new Blob([D.exportCSV(list)],{type:'text/csv;charset=utf-8'});const url=URL.createObjectURL(blob);const a=node('a');a.href=url;a.download='general-copper-documenti.csv';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);toast('Elenco esportato: '+number(list.length)+' documenti nel filtro.');}
  function readTheme(){try{return localStorage.getItem('gc.controlcenter.ui.v1.theme')||'light';}catch{return 'light';}}
  function setTheme(theme){const dark=theme==='dark';document.documentElement.dataset.theme=dark?'dark':'light';$('theme-toggle').innerHTML=icon(dark?'sun':'moon');$('theme-toggle').setAttribute('aria-label',dark?'Attiva tema chiaro':'Attiva tema scuro');try{localStorage.setItem('gc.controlcenter.ui.v1.theme',dark?'dark':'light');}catch{}}
  function clock(){const now=new Date();$('clock').dateTime=now.toISOString();$('clock').textContent=new Intl.DateTimeFormat('it-IT',{weekday:'short',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Rome'}).format(now);updateFreshness();}
  function navigate(){const key=displayMode?'panoramica':location.hash.slice(1);state.view=Object.hasOwn(VIEWS,key)?key:'panoramica';render();window.scrollTo({top:0,behavior:'instant'});}
  $('period').addEventListener('change',()=>{state.period=$('period').value;state.page=0;state.duePage=0;render();});
  $('theme-toggle').addEventListener('click',()=>{if(!displayMode)setTheme(document.documentElement.dataset.theme==='dark'?'light':'dark');});
  $('wall-toggle').addEventListener('click',()=>{if(displayMode)return;$('wall-toggle').setAttribute('aria-pressed','true');window.dispatchEvent(new CustomEvent('gc:kiosk',{detail:{open:true}}));});
  window.addEventListener('gc:kiosk-closed',()=>{$('wall-toggle').setAttribute('aria-pressed','false');toast('Monitor chiuso. Navigazione ripristinata.');});
  document.addEventListener('click',e=>{
    if(displayMode&&!e.target.closest('.auth-panel')){e.preventDefault();return;}
    const close=e.target.closest('[data-close]');if(close){close.closest('dialog').close();return;}
    if(e.target.closest('[data-action="source"]')){showSource();return;}
    const productButton=e.target.closest('[data-product-id]');if(productButton){showProduct(productButton.dataset.productId);return;}
    const purchaseButton=e.target.closest('[data-purchase-id]');if(purchaseButton){showPurchase(purchaseButton.dataset.purchaseId);return;}
    const documentButton=e.target.closest('[data-document-id]');if(documentButton){showDocument(documentButton.dataset.documentId);return;}
    const filter=e.target.closest('[data-filter]');if(filter){state.type=filter.dataset.filter;state.query='';state.page=0;location.hash='documenti';return;}
    const tab=e.target.closest('[data-due-tab]');if(tab){state.dueTab=tab.dataset.dueTab;document.querySelectorAll('[data-due-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b===tab)));$('due-direction').textContent=state.dueTab==='receipts'?'Incassi previsti':'Pagamenti previsti';updateOverviewDue();return;}
    const id=e.target.closest('button')?.id;
    if(id==='previous-page'){state.page--;updateDocuments();}if(id==='next-page'){state.page++;updateDocuments();}if(id==='due-previous'){state.duePage--;updateDeadlines();}if(id==='due-next'){state.duePage++;updateDeadlines();}if(id==='export-documents')exportDocuments();if(id==='inventory-previous'){state.inventoryPage--;updateInventory();}if(id==='inventory-next'){state.inventoryPage++;updateInventory();}if(id==='purchase-previous'){state.purchasePage--;updatePurchases();}if(id==='purchase-next'){state.purchasePage++;updatePurchases();}
  });
  $('view-content').addEventListener('input',e=>{if(e.target.id==='document-search'){state.query=e.target.value;state.page=0;updateDocuments();}if(e.target.id==='inventory-search'){state.inventoryQuery=e.target.value;state.inventoryPage=0;updateInventory();}if(e.target.id==='purchase-search'){state.purchaseQuery=e.target.value;state.purchasePage=0;updatePurchases();}if(e.target.id==='due-search'){state.dueQuery=e.target.value;state.duePage=0;updateDeadlines();}});
  $('view-content').addEventListener('change',e=>{if(e.target.id==='document-type'){state.type=e.target.value;state.page=0;updateDocuments();}if(e.target.id==='order-status'){state.orderStatus=e.target.value;state.page=0;updateDocuments();}if(e.target.id==='inventory-stock'){state.inventoryStock=e.target.value;state.inventoryPage=0;updateInventory();}if(e.target.id==='due-direction-filter'){state.dueDirection=e.target.value;state.duePage=0;updateDeadlines();}if(e.target.id==='due-status'){state.dueStatus=e.target.value;state.duePage=0;updateDeadlines();}});
  $('import-button').addEventListener('click',()=>{if(!displayMode)$('file-input').click();});$('file-input').addEventListener('change',()=>importFile($('file-input').files[0]));
  $('clear-data').addEventListener('click',()=>{if(displayMode)return;state.importId++;state.snapshot=null;state.fileName='';state.page=0;state.duePage=0;render();showSource();toast('Copia rimossa dalla vista. Il file originale resta invariato.');});
  window.addEventListener('hashchange',navigate);document.addEventListener('visibilitychange',()=>{if(!document.hidden)clock();});
  if(displayMode){document.body.classList.add('wall-mode','display-mode');document.querySelector('.workspace').setAttribute('aria-label','Monitor General Copper in sola lettura');}
  window.addEventListener('gc:snapshot',e=>{try{const next=D.parseSnapshot(e.detail.text);state.snapshot=next;state.fileName=e.detail.name||'Lettura aziendale';render();}catch(err){window.dispatchEvent(new CustomEvent('gc:invalid',{detail:err.message}));}});
  window.addEventListener('gc:logout',()=>{state.snapshot=null;state.fileName='';render();});
  $('period').value=state.period;setTheme(readTheme());clock();setInterval(clock,30000);navigate();
})();
