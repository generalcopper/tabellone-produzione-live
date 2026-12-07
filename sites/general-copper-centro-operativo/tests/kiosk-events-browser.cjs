const {chromium}=require('playwright');
const http=require('node:http'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
(async()=>{
 const server=http.createServer(async(req,res)=>{try{const u=new URL(req.url,'http://local'),p=path.join(root,decodeURIComponent(u.pathname==='/'?'/index.html':u.pathname));if(!p.startsWith(root+path.sep))throw Error();res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.woff2':'font/woff2'})[path.extname(p)]||'application/octet-stream');res.end(await fs.readFile(p));}catch{res.writeHead(404);res.end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader']});const passed=[];
 try{
 const page=await browser.newPage({viewport:{width:1920,height:1080},reducedMotion:'reduce'}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));await page.route('**/avatar.js',route=>route.fulfill({contentType:'text/javascript',body:''}));
 await page.clock.install({time:new Date('2026-12-07T08:00:00Z')});await page.goto('http://127.0.0.1:'+server.address().port+'/?display=1');
 await page.evaluate(()=>{
  const day='2026-12-07';window.messages=[];
  new MutationObserver(list=>{for(const r of list)for(const n of r.addedNodes)if(n.nodeType===1&&n.matches('.k-item:not(.k-typing-item)'))window.messages.push({title:n.querySelector('.m-title')?.textContent,text:n.textContent});}).observe(document.querySelector('[data-thread]'),{childList:true});
  window.makeDoc=(type,number)=>({id:type+number,type,number,numbering:'/2026/CLIENTE_RISERVATO',date:day,expected_date:day,status_label:'Confermato',customer_name:'CLIENTE_RISERVATO',warehouse:'PRODOTTO_RISERVATO',rows:[{code:'PRODOTTO_RISERVATO',description:'PRODOTTO_RISERVATO',quantity:'12.5',unit:'kg',price:'987654'}]});
  window.docs=[];window.hubRaw={};
  window.emitData=()=>{window.dispatchEvent(new CustomEvent('gc:data',{detail:{snapshot:{documents:structuredClone(window.docs),products:[],sources:[],rowCount:window.docs.length,source_modified_at:new Date().toISOString(),company:{name:'GENERAL COPPER SRL',vat:'04558040236'},acquisition:{scheduled:true},coverage:{source:'verified_danea_exports',ddt_period:{from:'2026-01-01',to:day},sales_period:{from:'2026-01-01',to:day}}}}}));};
  window.emitHub=()=>{const input={};for(const col of GCHub.COLLECTIONS)input[col]=(window.hubRaw[col]||[]).map(([id,r])=>GCHub.project(col,id,r));input.automation=GCHub.project('hubDdtAutomation','main',{autoEnabled:true,importEnabled:true,workerOwnsDdt:true,lastCheckedAt:new Date().toISOString(),source:{exportedAt:new Date().toISOString()}});window.dispatchEvent(new CustomEvent('gc:hub',{detail:{model:GCHub.build(input,null,Date.now()),state:'live',verifiedAt:Date.now(),reason:'hub'}}));};
  window.makeRow=(extra={})=>({type:'IN',source:'OCR',qty:5,uom:'kg',date:day,createdAt:new Date().toISOString(),item:'PRODOTTO_RISERVATO',code:'PRODOTTO_RISERVATO',customer:'CLIENTE_RISERVATO',warehouse:'cerea',...extra});
  emitData();emitHub();
 });
 await page.clock.runFor(40000);
 const messages=()=>page.evaluate(()=>window.messages);
 const reset=()=>page.evaluate(()=>window.messages=[]);
 const check=async()=>{const m=await messages();assert.doesNotMatch(JSON.stringify(m),/CLIENTE_RISERVATO|PRODOTTO_RISERVATO|987654/);assert.doesNotMatch(await page.locator('#kiosk').innerText(),/CLIENTE_RISERVATO|PRODOTTO_RISERVATO|987654/);assert.deepEqual(errors,[]);return m;};
 assert(!(await messages()).some(x=>/^Nuovo /.test(x.title)));passed.push('Initial read is a baseline, not a burst of new activity');await reset();
 await page.evaluate(()=>{window.docs=['C','D','E','H'].map((t,i)=>makeDoc(t,String(100+i)));emitData();});await page.clock.runFor(22000);
 let m=await check();for(const title of ['Nuovo ordine aggiunto: 100/2026.','Nuovo DDT emesso: 101/2026.','Nuovo ordine fornitore: 102/2026.','Nuovo arrivo merce registrato: 103/2026.'])assert(m.some(x=>x.title===title),title);assert(m.some(x=>x.text.includes('12,5')));assert(!m.some(x=>/Partito|scarico confermato/.test(x.title)));passed.push('All document types appear, with safe quantities and no invented shipment');await reset();
 await page.evaluate(()=>emitData());await page.clock.runFor(6000);assert(!(await check()).some(x=>/^Nuovo /.test(x.title)));passed.push('Repeated reads do not repeat announcements');
 await page.evaluate(()=>{docs[0].expected_date='2026-12-10';docs[0].rows[0].quantity='20';docs[2].status_label='Annullato';emitData();});await page.clock.runFor(12000);m=await check();assert(m.some(x=>x.title==='Ordine 100/2026: documento aggiornato.'&&x.text.includes('10/12')));assert(m.some(x=>x.title.includes('Annullato')));passed.push('Edited dates, quantities and cancellation appear');await reset();
 await page.evaluate(()=>{hubRaw.daneaDdts=[['cache',{key:'101__2026-12-07'}]];emitHub();});await page.clock.runFor(10000);m=await check();assert(m.some(x=>/DDT 101: acquisito/.test(x.title)));assert(!m.some(x=>/Nuovo DDT emesso|scarico confermato/.test(x.title)));passed.push('Hub acquisition is separate from document issuance');await reset();
 await page.evaluate(()=>{hubRaw.inventoryMovements=[['out',makeRow({type:'OUT',source:'DaneaXML',daneaDdtKey:'101__2026-12-07'})]];hubRaw.daneaDdtCompleted=[['complete',{key:'101__2026-12-07',createdAt:new Date().toISOString(),autoDischarge:true,movementIds:['out']}]];hubRaw.hubDdtState=[['state',{key:'101__2026-12-07',status:'completed',updatedAt:new Date().toISOString()}]];emitHub();});await page.clock.runFor(10000);m=await check();assert(m.some(x=>x.title==='DDT 101: scarico confermato.'));assert(!m.some(x=>/Nuovo DDT emesso/.test(x.title)));passed.push('One confirmed Hub discharge, no second DDT issued');await reset();
 await page.evaluate(()=>{hubRaw.inventoryMovements.push(['load',makeRow()]);emitHub();});await page.clock.runFor(8000);assert((await check()).some(x=>x.title==='Carico registrato nell’Hub.'));await reset();
 await page.evaluate(()=>{hubRaw.inventoryMovements[1][1].qty=9;emitHub();});await page.clock.runFor(8000);assert((await check()).some(x=>x.title==='Carico aggiornato nell’Hub.'));await reset();
 await page.evaluate(()=>{hubRaw.inventoryMovements.pop();emitHub();});await page.clock.runFor(8000);assert((await check()).some(x=>x.title==='Carico: registrazione non più presente nell’Hub.'));passed.push('Hub additions, corrections and removals retain their actual meaning');await reset();
 await page.evaluate(()=>{docs.push(...Array.from({length:20},(_,i)=>makeDoc('C',String(200+i))));emitData();});await page.clock.runFor(40000);m=await check();assert.equal(m.filter(x=>/^Nuovo ordine aggiunto: 20/.test(x.title)).length,7);assert(m.some(x=>x.title==='13 altri aggiornamenti rilevati.'&&x.text.includes('+9')));passed.push('Large batches preserve total counts rather than silently dropping changes');
 for(const [width,height]of [[1366,768],[1920,1080],[3840,2160]]){await page.setViewportSize({width,height});const layout=await page.evaluate(()=>({w:document.documentElement.scrollWidth,h:document.documentElement.scrollHeight}));assert(layout.w<=width+1);assert(layout.h<=height+1);}
 passed.push('Operational messages preserve the three display layouts');
 console.log(JSON.stringify({passed:passed.length,tests:passed,errors}));await page.close();
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
