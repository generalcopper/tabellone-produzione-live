const {chromium}=require('playwright');
const http=require('node:http'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const staleTitle='La copia Danea è da aggiornare.';
const updatedTitle='È disponibile una nuova copia Danea.';
(async()=>{
 const server=http.createServer(async(req,res)=>{
  try{
   const url=new URL(req.url,'http://local');
   const file=path.join(root,decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));
   if(!file.startsWith(root+path.sep))throw Error('path');
   res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.woff2':'font/woff2'})[path.extname(file)]||'application/octet-stream');
   res.end(await fs.readFile(file));
  }catch{res.writeHead(404);res.end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader']});
 const passed=[];
 try{
  async function setup(){
   // The separate kiosk-browser test covers real WebGL at three resolutions.
   // Notice timing needs the real DOM and timers, without rendering thousands of simulated frames.
   const page=await browser.newPage({viewport:{width:1920,height:1080},reducedMotion:'reduce'});
   await page.route('**/avatar.js',route=>route.fulfill({contentType:'text/javascript',body:''}));
   const errors=[];page.on('pageerror',error=>errors.push(error.message));
   await page.clock.install({time:new Date('2026-12-06T19:00:00Z')});
   await page.goto('http://127.0.0.1:'+server.address().port+'/?display=1');
   await page.waitForFunction(()=>window.GCKiosk&&document.querySelector('[data-thread]'));
   async function data(at){
    await page.evaluate(at=>{
     const snapshot=at?{documents:[],products:[],sources:[],rowCount:0,source_modified_at:at,company:{name:'GENERAL COPPER SRL',vat:'04558040236'},acquisition:{scheduled:true},coverage:{source:'verified_danea_exports',ddt_period:{from:'2026-01-01',to:'2026-12-06'},sales_period:{from:'2026-01-01',to:'2026-12-06'}}}:null;
     window.dispatchEvent(new CustomEvent('gc:data',{detail:{snapshot}}));
    },at);
   }
   return{page,errors,data,text:()=>page.locator('[data-thread]').innerText()};
  }
  {
   const t=await setup();await t.data('2026-12-06T17:00:00Z');await t.page.clock.runFor(25000);
   assert((await t.text()).includes(staleTitle));assert((await t.text()).includes('Ultima copia valida'));
   assert.equal(await t.page.locator('[data-danea]').evaluate(el=>el.classList.contains('is-late')),true);
   await t.data('2026-12-06T18:55:00Z');await t.page.clock.runFor(12000);
   assert((await t.text()).includes(updatedTitle));assert(!/lettura Danea è (ferma|ripartita)/.test(await t.text()));
   assert.equal(await t.page.locator('[data-danea]').evaluate(el=>el.classList.contains('is-late')),false);
   assert.deepEqual(t.errors,[]);await t.page.close();passed.push('Real delay remains visible; fresh copy clears warning');
  }
  for(const delay of [0,4000]){
   const t=await setup();await t.data('2026-12-06T17:00:00Z');
   if(delay)await t.page.clock.runFor(delay);
   await t.data('2026-12-06T18:55:00Z');await t.page.clock.runFor(25000);
   assert(!(await t.text()).includes(staleTitle));assert((await t.text()).includes(updatedTitle));
   assert.deepEqual(t.errors,[]);await t.page.close();passed.push(delay?'Superseded notice is dropped during typing':'Superseded notice is removed from queue');
  }
  {
   const t=await setup();await t.data('2026-12-06T17:00:00Z');await t.page.clock.runFor(4000);
   await t.data(null);await t.page.clock.runFor(12000);
   assert(!(await t.text()).includes(staleTitle));assert(!(await t.text()).includes(updatedTitle));
   assert.deepEqual(t.errors,[]);await t.page.close();passed.push('Cleared snapshot cannot publish an obsolete notice');
  }
  console.log(JSON.stringify({passed:passed.length,tests:passed}));
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
