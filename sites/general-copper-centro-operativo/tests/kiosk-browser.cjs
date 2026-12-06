const {chromium}=require('playwright');
const http=require('node:http'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
(async()=>{
 const server=http.createServer(async(req,res)=>{try{const u=new URL(req.url,'http://local');const p=path.join(root,decodeURIComponent(u.pathname==='/'?'/index.html':u.pathname));if(!p.startsWith(root+path.sep))throw Error();const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.woff2':'font/woff2'};res.setHeader('Content-Type',mime[path.extname(p)]||'application/octet-stream');res.end(await fs.readFile(p));}catch{res.writeHead(404);res.end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader']});const results=[];
 try{
  for(const [width,height]of [[1366,768],[1920,1080],[3840,2160]]){
   const page=await browser.newPage({viewport:{width,height}}),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.goto('http://127.0.0.1:'+server.address().port+'/?display=1');
   await page.waitForFunction(()=>window.GCAvatar?.ready||document.querySelector('[data-avatar].is-fallback'));
   const initial=await page.locator('#kiosk').innerText();assert.match(initial,/in attesa/i);
   await page.evaluate(()=>{
    const now=new Date(),date=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome'}).format(now);
    const docs=['C','D','E','H'].map((type,i)=>({id:type+i,type,number:String(100+i),numbering:'/CLIENTE_RISERVATO_ALFA',date,expected_date:date,customer_name:'CLIENTE_RISERVATO_ALFA',status_label:'Confermato',rows:[{code:'CU1',description:'Rame',quantity:12.5,unit:'kg',price:987654.32}]}));
    window.fixture={documents:docs,products:[],sources:[],rowCount:4,source_modified_at:now.toISOString(),company:{name:'GENERAL COPPER SRL',vat:'04558040236'},acquisition:{scheduled:true},coverage:{source:'verified_danea_exports',ddt_period:{from:'2026-01-01',to:date},sales_period:{from:'2026-01-01',to:date}}};
    window.dispatchEvent(new CustomEvent('gc:data',{detail:{snapshot:window.fixture}}));
    window.dispatchEvent(new CustomEvent('gc:pulse',{detail:{ok:true,security:{expiresAt:new Date(Date.now()+120000).toISOString(),items:[{id:'wazuh-nuc',state:'down',value:'Non connesso',detail:'Server non raggiungibile'},{id:'voip',state:'ok',value:'Registrata',detail:'Linea disponibile'}]}}}));
   });
   await page.waitForTimeout(1200);
   const live=await page.locator('#kiosk').innerText();assert(!live.includes('CLIENTE_RISERVATO_ALFA'));assert(!live.includes('987654'));assert(live.includes('Giovanni'));
   const layout=await page.evaluate(()=>({w:document.documentElement.scrollWidth,h:document.documentElement.scrollHeight,vw:innerWidth,vh:innerHeight,avatar:window.GCAvatar.ready,live:document.querySelector('[data-avatar]').classList.contains('is-live')}));
   assert(layout.w<=width+1);assert(layout.h<=height+1);assert(layout.avatar);assert(layout.live);
   await page.evaluate(()=>{window.dispatchEvent(new CustomEvent('gc:pulse',{detail:{ok:false}}));});
   await page.waitForTimeout(100);
   assert(!(await page.locator('#kiosk').innerText()).includes('CLIENTE_RISERVATO_ALFA'));
   assert.deepEqual(errors,[]);results.push({width,height,privacy:true,layout:true,avatar:true,errors:0});
   await page.close();
  }
  console.log(JSON.stringify({passed:results.length,results}));
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
