import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {generalCopperState,createServiceMonitorDetails} from '../public/minimal-originale/warehouse-assets/warehouse-service-monitors.js';
import {restoreGeneralCopperGlobal,GLOBAL_LIVE_BASELINE} from './warehouse-general-copper-global-compat.mjs';
const now=Date.now(),at=new Date(now).toISOString(),expiry=new Date(now+90000).toISOString();
const general={id:'generalcopper',name:'General Copper NUC',glyph:'GC',state:'ok',checkedAt:at,expiresAt:expiry,sourceSha256:'c'.repeat(64),checks:Array.from({length:34},(_,i)=>({label:'Controllo privato '+i,detail:'Dettaglio riservato',state:'ok',checkedAt:at,sha256:'a'.repeat(64)}))};
assert.equal(generalCopperState(general,now),'ok');
for(const edit of [v=>v.state='warn',v=>v.state='down',v=>v.state='unknown',v=>v.expiresAt=at,v=>v.sourceSha256=null,v=>v.checks=[],v=>v.checks=v.checks.slice(0,3),v=>v.checks[20].state='unknown',v=>v.checkedAt=new Date(now-90001).toISOString()]){const v=structuredClone(general);edit(v);assert.equal(generalCopperState(v,now),'down');}
const root=resolve('public'),origin='https://tabellone-produzione-liv-e313e.firebaseapp.com',file='/minimal-originale/warehouse-assets/warehouse-DAXf6-td.js';
const bundle=await readFile(root+file,'utf8');restoreGeneralCopperGlobal(bundle);
const mount='(0,u.createRoot)(document.getElementById(`root`)).render((0,H.jsx)(Tl,{}));';assert.equal(bundle.split(mount).length,2);
const source=bundle.replace(mount,'var __fixtureUser={getIdToken:async()=>"fixture-token"};(0,u.createRoot)(document.getElementById(`root`)).render((0,H.jsx)(Sl,{...window.__globalFixture,ilpUser:__fixtureUser,onRefresh:()=>{},onExit:()=>{}}));');
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');const browser=await chromium.launch({headless:true,channel:'chrome'});let cases=0;
try{
 for(const [width,height]of [[390,844],[1440,900],[1920,1080],[3440,1440],[5120,1440]])for(const state of ['ok','down','unknown','expired']){
  const service=structuredClone(general);if(state==='expired')service.expiresAt=at;else service.state=state;
  if(state!=='ok')service.checks[7].state='unknown';
  const data={version:1,generatedAt:at,sha256:'f'.repeat(64),refreshSeconds:60,sections:[],services:['Amazon','Bionee','Cedoly','iLovePaghe','LG Trading','Picking','Commander','Shopify','Instagram','BRT','Forex'].map(name=>({id:name.toLowerCase().replace(/ /g,''),glyph:name[0],name,state:'ok',checkedAt:at,expiresAt:expiry,checks:[{label:'API',state:'ok',detail:'Verified',checkedAt:at}]})).concat(service),activity:{visits:[],volumes:[]},inventory:null};
  const page=await browser.newPage({viewport:{width,height},colorScheme:'dark',serviceWorkers:'block'}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(f=>{window.__globalFixture=f;},{data,now,security:null});
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());if(url.origin!==origin)return route.fulfill({status:503,body:'Unavailable fixture'});
   const path=resolve(root,'.'+url.pathname);assert.ok(path.startsWith(root+'/'));
   try{await route.fulfill({status:200,contentType:{'.html':'text/html','.js':'application/javascript','.css':'text/css','.woff2':'font/woff2','.png':'image/png'}[extname(path)]||'application/octet-stream',body:url.pathname===file?source:await readFile(path)});}catch{await route.fulfill({status:404,body:''});}
  });
  await page.goto(origin+'/minimal-originale/capannone_3d.html');const tile=page.locator('.services [data-global-service="generalcopper"]');await tile.waitFor();await page.evaluate(()=>document.fonts.ready);
  assert.equal(await tile.count(),1);assert.equal(await page.locator('main.grid > .zone').count(),5);assert.equal(await tile.locator('small,button,.wsm-tag,dialog').count(),0);
  assert.equal(await tile.innerText(),'GC\nGeneral Copper NUC\n'+(state==='ok'?'Operativo':'Problema'));
  assert.equal(await tile.evaluate(el=>el.tagName),'DIV');assert.equal(await page.locator('.service-issues [data-global-service]').count(),0);
  const box=await tile.boundingBox(),card=await page.locator('.services').boundingBox();assert.ok(box.x>=card.x-1&&box.x+box.width<=card.x+card.width+1);assert.ok(box.y>=card.y&&box.y+box.height<=card.y+card.height+1,'General must fit existing card');
  assert.ok(await tile.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'No tile overflow');assert.deepEqual(errors,[]);
  await page.close();cases++;
 }
}finally{await browser.close();}
console.log(JSON.stringify({passed:true,cases,states:'green or Problema',extraCards:0,details:0,counters:0,extraReads:0,liveBaseline:GLOBAL_LIVE_BASELINE}));
