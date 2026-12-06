/* Local snapshot adapter. No I/O, network, storage or business writes. */
(function (root) {
  'use strict';
  const TYPES = Object.freeze({A:'Avviso di parcella',B:'Vendita al banco',C:'Ordine cliente',D:'DDT',E:'Ordine fornitore',F:'Fattura accompagnatoria',G:'Rapporto intervento',H:'Arrivo merce',I:'Fattura',J:'Fattura acconto',L:'Pro-forma',M:'Autofattura',N:'Nota credito',O:'Nota debito',P:'Parcella',Q:'Preventivo',R:'Ricevuta',S:'Preventivo fornitore'});
  const MAX_BYTES = 64 * 1024 * 1024;
  const normalize = value => String(value || '').toLocaleUpperCase('it-IT').replace(/[^A-Z0-9]/g, '');
  function fail(message) { throw new Error(message); }
  function object(value) { return value && typeof value === 'object' && !Array.isArray(value); }
  function string(value, label, max = 1000, required = false) {
    if (value == null && !required) return '';
    if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fail('Campo non valido: ' + label + '.');
    return value;
  }
  function date(value, required = false) {
    if (value == null || value === '') { if (required) fail('Data documento mancante.'); return null; }
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail('Data non valida nella lettura.');
    const parsed = new Date(value + 'T12:00:00Z');
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10) !== value) fail('Data non valida nella lettura.');
    return value;
  }
  function timestamp(value) {
    if (value == null || value === '') return null;
    if (typeof value !== 'string' || value.length > 40 || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) fail('Data della copia non valida.');
    return value;
  }
  function decimal(value) {
    if (value == null || value === '') return null;
    if (!['string','number'].includes(typeof value) || String(value).length > 40 || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(String(value)) || !Number.isFinite(Number(value)) || Math.abs(Number(value)) > 1e14) fail('Importo o quantità non valido.');
    return String(value);
  }
  function bool(value) {
    if (value == null) return null;
    if (typeof value !== 'boolean') fail('Stato del pagamento non valido.');
    return value;
  }
  function parseExtended(raw) {
    function list(value,max,label) {if(!Array.isArray(value)||value.length>max)fail('Elenco non valido: '+label);return value;}
    const sources=list(raw.sources,30,'fonti').map(s=>({id:string(s.id,'fonte',100,true),file:string(s.file,'file',200,true),sha256:string(s.sha256,'impronta',64,true),exported_at:timestamp(s.exported_at),count:Number(s.count),scope:string(s.scope,'copertura',100)}));
    if(!sources.length||sources.some(s=>!s.exported_at||!Number.isInteger(s.count)||s.count<0||!/^[a-f0-9]{64}$/i.test(s.sha256)))fail('Verifica delle fonti mancante.');
    const products=list(raw.products,50000,'articoli').map(p=>{
      if(!object(p.stock)||!Array.isArray(p.prices)||p.prices.length!==7)fail('Magazzino o listini non validi.');
      const stock={};for(const k of ['on_hand','committed','available','incoming','minimum'])stock[k]=decimal(p.stock[k]);
      return {id:string(p.id,'articolo',128,true),code:string(p.code,'codice',200),description:string(p.description,'articolo',10000),kind:string(p.kind,'tipo',200),category:string(p.category,'categoria',1000),subcategory:string(p.subcategory,'categoria',1000),unit:string(p.unit,'unità',40),vat_code:string(p.vat_code,'IVA',100),barcode:string(p.barcode,'barcode',500),supplier:string(p.supplier,'fornitore',1000),supplier_code:string(p.supplier_code,'codice fornitore',200),supplier_price:decimal(p.supplier_price),managed:bool(p.managed),stock,stock_status:string(p.stock_status,'stato magazzino',200),location:string(p.location,'ubicazione',1000),prices:p.prices.map(decimal),notes:string(p.notes,'note',20000)};
    });
    const purchases=list(raw.purchases,100000,'acquisti').map(p=>({id:string(p.id,'acquisto',128,true),kind:string(p.kind,'tipo acquisto',50,true),date:date(p.date,true),document_date:date(p.document_date),number:string(p.number,'numero',200),protocol:string(p.protocol,'protocollo',200),supplier_code:string(p.supplier_code,'codice fornitore',200),supplier:string(p.supplier,'fornitore',1000),comment:string(p.comment,'commento',10000),net_total:decimal(p.net_total),vat_total:decimal(p.vat_total),total:decimal(p.total),amount_due:decimal(p.amount_due),remaining:decimal(p.remaining),adjustment:decimal(p.adjustment),last_payment_date:date(p.last_payment_date),payment_method:string(p.payment_method,'pagamento',1000)}));
    const ledger=list(raw.ledger,200000,'movimenti').map(p=>{
      if(!['in','out'].includes(p.direction))fail('Verso del movimento non valido.');
      return {id:string(p.id,'movimento',128,true),date:date(p.date,true),due_date:date(p.due_date),settled_date:date(p.settled_date),paid:bool(p.paid),direction:p.direction,amount:decimal(p.amount),resource:string(p.resource,'risorsa',1000),subject_code:string(p.subject_code,'codice soggetto',200),subject:string(p.subject,'soggetto',1000),description:string(p.description,'descrizione',10000),reference:string(p.reference,'riferimento',10000),payment_method:string(p.payment_method,'modalità pagamento',1000),document_date:date(p.document_date),document_protocol:string(p.document_protocol,'protocollo',200),document_amount:decimal(p.document_amount)};
    });
    for(const rows of [products,purchases,ledger])if(new Set(rows.map(r=>r.id)).size!==rows.length)fail('Identificativi duplicati nella lettura.');
    const periods={};for(const k of ['sales_period','ddt_period']){if(!object(raw.coverage[k]))fail('Copertura documenti mancante.');periods[k]={from:date(raw.coverage[k].from,true),to:date(raw.coverage[k].to,true)};}
    return {products,purchases,ledger,sources,source_modified_at:sources.map(s=>s.exported_at).sort()[0],coverage:{source:'verified_danea_exports',inventory:true,complete_accounting:false,warehouse_scope:'all',warehouse_count:6,price_tax_basis:'not_verified',...periods},acquisition:{scheduled:raw.acquisition?.scheduled===true,mode:string(raw.acquisition?.mode,'acquisizione',100)},paymentCount:ledger.length};
  }
  function sum(values) {
    if(values.some(v=>v==null))return null;
    return values.reduce((n,v)=>n+Math.round(Number(v)*100),0)/100;
  }
  function metrics(snapshot,period='year',now=new Date()) {
    if(!snapshot||snapshot.coverage.source!=='verified_danea_exports')return null;
    const match=value=>value&&periodMatch(value,period,now);
    const sales=snapshot.documents.filter(d=>['I','J','N'].includes(d.type)&&match(d.date));
    const purchases=snapshot.purchases.filter(d=>match(d.date));
    const movements=snapshot.ledger.filter(p=>p.paid&&match(p.settled_date));
    const pending=snapshot.ledger.filter(p=>p.paid===false);
    return {sales:sum(sales.map(d=>d.net_total)),purchases:sum(purchases.map(d=>d.net_total)),income:sum(movements.filter(p=>p.direction==='in').map(p=>p.amount)),expense:sum(movements.filter(p=>p.direction==='out').map(p=>p.amount)),expectedIncome:sum(pending.filter(p=>p.direction==='in').map(p=>p.amount)),expectedExpense:sum(pending.filter(p=>p.direction==='out').map(p=>p.amount)),customerOpen:snapshot.documents.filter(d=>d.type==='C'&&['Confermato','Parz. concluso'].includes(d.status_label)).length,supplierOpen:snapshot.documents.filter(d=>d.type==='E'&&['Confermato','Parz. concluso'].includes(d.status_label)).length,salesRemaining:sum(sales.map(d=>d.remaining)),purchaseRemaining:sum(purchases.map(d=>d.remaining))};
  }
  function ledgerRows(snapshot,{period='all',status='all',direction='',query=''}={},now=new Date()) {
    const today=dateKey(now),q=query.trim().toLocaleLowerCase('it-IT');
    return snapshot.ledger.map(p=>({...p,status:p.paid===true?'paid':p.paid===false&&p.due_date?(p.due_date<today?'overdue':'upcoming'):'unknown'})).filter(p=>(!direction||p.direction===direction)&&(status==='all'||p.status===status)&&(!p.due_date?period==='all':periodMatch(p.due_date,period,now))&&(!q||[p.subject,p.description,p.reference,p.resource].join(' ').toLocaleLowerCase('it-IT').includes(q))).sort((a,b)=>(a.due_date||'9999').localeCompare(b.due_date||'9999'));
  }
  function parseSnapshot(text) {
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > MAX_BYTES) fail('La lettura supera il limite di 64 MB.');
    let raw;
    try { raw = JSON.parse(text); } catch { fail('Il file non è un JSON valido. Seleziona latest.json del lettore General Copper.'); }
    if (!object(raw) || !object(raw.company)) fail('Identità aziendale assente.');
    if (normalize(raw.company.name) !== 'GENERALCOPPERSRL' || String(raw.company.vat).replace(/^IT/i,'').replace(/\s/g,'') !== '04558040236') fail('File rifiutato: l’azienda non è General Copper SRL. La lettura precedente è conservata.');
    if (![1,2].includes(raw.schema_version) || !object(raw.coverage) || raw.coverage.source!==(raw.schema_version===1?'document_export':'verified_danea_exports')) fail('Formato non compatibile. Usa latest.json prodotto dal lettore General Copper.');
    if (!Array.isArray(raw.documents) || raw.documents.length < 1 || raw.documents.length > 50000) fail('La lettura deve contenere da 1 a 50.000 documenti.');
    const ids = new Set(); let totalRows = 0; let totalPayments = 0;
    const documents = raw.documents.map(d => {
      if (!object(d) || !Object.hasOwn(TYPES, d.type)) fail('Tipo di documento non riconosciuto.');
      const id = string(d.id,'identificativo',128,true);
      if (ids.has(id)) fail('Sono presenti documenti duplicati. La lettura precedente è conservata.');
      ids.add(id);
      if (!Array.isArray(d.rows) || !Array.isArray(d.payments)) fail('Righe o pagamenti del documento non validi.');
      totalRows += d.rows.length; totalPayments += d.payments.length;
      if (totalRows > 250000 || totalPayments > 100000) fail('La lettura contiene troppe righe per questa vista.');
      const rows = d.rows.map((r,index) => {
        if (!object(r)) fail('Riga documento non valida.');
        return {index:index+1,code:string(r.code,'codice',200),description:string(r.description,'descrizione',10000),quantity:decimal(r.quantity),unit:string(r.unit,'unità',40),price:decimal(r.price),discounts:string(r.discounts,'sconti',100),total:decimal(r.total)};
      });
      const payments = d.payments.map(p => {
        if (!object(p)) fail('Pagamento non valido.');
        return {date:date(p.date),amount:decimal(p.amount),paid:bool(p.paid),advance:bool(p.advance)};
      });
      return {id,status:string(d.status,'stato',5000),status_label:string(d.status_label,'stato',100),expected_date:date(d.expected_date),remaining:decimal(d.remaining),amount_due:decimal(d.amount_due),agent:string(d.agent,'agente',500),price_list:string(d.price_list,'listino',500),comment:string(d.comment,'commento',10000),payment_method:string(d.payment_method,'pagamento',1000),type:d.type,date:date(d.date,true),number:string(d.number,'numero',64,true),numbering:string(d.numbering,'numerazione',100),warehouse:string(d.warehouse,'magazzino',200),customer_code:string(d.customer_code,'codice cliente',200),customer_name:string(d.customer_name,'cliente o fornitore',1000),net_total:decimal(d.net_total),vat_total:decimal(d.vat_total),total:decimal(d.total),rows,payments};
    }).sort((a,b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number,'it',{numeric:true}));
    const snapshot={company:{name:'GENERAL COPPER SRL',vat:'04558040236'},documents,imported_at:timestamp(raw.imported_at),source_modified_at:timestamp(object(raw.source)?raw.source.modified_at:null),coverage:{source:'document_export',inventory:false,complete_accounting:false},rowCount:totalRows,paymentCount:totalPayments,products:[],purchases:[],ledger:[],sources:[],acquisition:{scheduled:false}};
    if(raw.schema_version===2) Object.assign(snapshot,parseExtended(raw));
    return snapshot;
  }
  function dateKey(now) { return new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(now); }
  function periodMatch(value, period, now = new Date()) {
    if (period === 'all') return true;
    const today = dateKey(now); const year = +today.slice(0,4); const month = +today.slice(5,7);
    if (period === 'year') return value.slice(0,4) === String(year);
    if (period === 'month') return value.slice(0,7) === today.slice(0,7);
    if (period === 'previous') return value.slice(0,7) === String(month === 1 ? year-1 : year) + '-' + String(month === 1 ? 12 : month-1).padStart(2,'0');
    return false;
  }
  function filterDocuments(documents, {period='all',query='',type=''} = {}, now = new Date()) {
    const q = query.trim().toLocaleLowerCase('it-IT');
    return documents.filter(d => periodMatch(d.date,period,now) && (!type || d.type === type) && (!q || [d.number+d.numbering,d.customer_name,d.customer_code,d.warehouse,TYPES[d.type]].join(' ').toLocaleLowerCase('it-IT').includes(q)));
  }
  function deadlines(documents, {period='all',status='all'} = {}, now = new Date()) {
    const today = dateKey(now); const result=[];
    for (const d of documents) d.payments.forEach((p,index) => {
      const state = p.paid === true ? 'paid' : p.paid === false && p.date ? (p.date < today ? 'overdue' : 'upcoming') : 'unknown';
      if ((!p.date ? period === 'all' : periodMatch(p.date,period,now)) && (status === 'all' || status === state)) result.push({document:d,payment:p,index,status:state});
    });
    return result.sort((a,b) => (a.payment.date || '9999').localeCompare(b.payment.date || '9999'));
  }
  function csvCell(value) {
    let s = value == null ? '' : String(value);
    if (/^[\s\uFEFF]*[=+\-@]/.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g,'""') + '"';
  }
  function exportCSV(documents) {
    const rows=[['Tipo','Numero','Data','Cliente / fornitore','Magazzino','Righe','Totale documento (EUR)']];
    for (const d of documents) rows.push([TYPES[d.type],d.number+d.numbering,d.date,d.customer_name,d.warehouse,d.rows.length,d.total]);
    return '\uFEFF' + rows.map(row=>row.map(csvCell).join(';')).join('\r\n');
  }
  const api = Object.freeze({TYPES,MAX_BYTES,parseSnapshot,filterDocuments,periodMatch,dateKey,deadlines,exportCSV,metrics,ledgerRows,sum});
  root.GCData = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
