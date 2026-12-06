import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {chromium} from 'playwright';
const root=resolve('public'),origin='https://tabellone-produzione-liv-e313e.firebaseapp.com';
const file='/minimal-originale/warehouse-assets/warehouse-DAXf6-td.js';
const bundle=await readFile(root+file,'utf8');
const mount='(0,u.createRoot)(document.getElementById(`root`)).render((0,H.jsx)(Tl,{}));';
assert.equal(bundle.split(mount).length,2);
const now=Date.now(),iso=new Date(now).toISOString(),expiry=new Date(now+900000).toISOString(),day=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
const payroll={version:1,state:'ok',date:day,generatedAt:iso,expiresAt:expiry,activeCompanies:20,activeAccounts:20,sentToday:0,recipientsToday:0,todayCompanies:[],companies:Array.from({length:20},(_,i)=>({id:'test-'+i,name:'Azienda collaudo '+(i+1),employees:100-i})),userPlatforms:{state:'ok',android:55,ios:28,web:86,unknown:97,total:266,excludedDemo:2}};
const check=(id,state='ok')=>({id,label:id,state,checkedAt:iso,detail:'Parametro di collaudo'});
const data={version:1,generatedAt:iso,sha256:'f'.repeat(64),refreshSeconds:60,sections:[],services:['Amazon','Bionee','Cedoly','iLovePaghe','LG Trading','Picking','Commander','Shopify','Instagram'].map((name,i)=>({id:name.toLowerCase().replace(/ /g,''),glyph:name[0],name,state:'ok',checkedAt:iso,expiresAt:expiry,checks:[check('API'),check('connessione')]})),activity:{visits:[],volumes:[]},inventory:null};
for(const s of data.services){ const labels={picking:['NUC · WhatsApp Picking','NUC · voce capannone'],bionee:['Folia · generatore locale'],lgtrading:['Centralino · Asterisk','Centralino · linea','Centralino · telefoni']}[s.id]??[];s.checks.push(...labels.map(label=>check(label)));}
const security={state:'ok',generatedAt:iso,expiresAt:expiry,coverage:'Controlli verificati',devices:['PC Windows','PC BRT','Mac mini','MacBook'].map((name,i)=>({id:'device-'+i,name,state:'ok',observedAt:iso,expiresAt:expiry,checks:['firewall','wazuh-agent','antivirus','backup','aggiornamenti','disco','accessi','rete'].map(id=>check(id))})),checks:[check('wazuh-server'),check('backup-server')],wazuh:{connected:4,total:4,expiresAt:expiry},notifications:{state:'ok',checkedAt:iso}};
const underground={version:1,project:'underground-studio-dev-2026',generatedAt:iso,expiresAt:expiry,requestedMonth:'2026-11',checks:[],metrics:[],activity:[],monthly:{metrics:[]},github:null};

data.services.push({id:'generalcopper',name:'General Copper NUC',glyph:'GC',state:'ok',checkedAt:iso,expiresAt:expiry,sourceSha256:'c'.repeat(64),checks:Array.from({length:34},(_,i)=>check('Parametro '+i))});
const browser=await chromium.launch({headless:true});let layouts=0,resumeCases=0;
async function routePage(page,source){
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/v1/control-center/ilovepaghe'||url.pathname==='/v1/control-center/underground')return route.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'*'},contentType:'application/json',body:JSON.stringify(url.pathname.endsWith('/underground')?underground:payroll)});
  if(url.origin!==origin)return route.fulfill({status:503,body:'Unavailable fixture'});
  const path=resolve(root,'.'+url.pathname);assert.ok(path.startsWith(root+'/'));
  try{return route.fulfill({status:200,contentType:{'.html':'text/html','.js':'application/javascript','.css':'text/css','.woff2':'font/woff2','.png':'image/png'}[extname(path)]||'application/octet-stream',body:url.pathname===file?source:await readFile(path)});}catch{return route.fulfill({status:404,body:''});}
 });
}
try{
 for(const [width,height]of [[1100,600],[1280,690],[1366,650],[1536,730],[1920,1080],[3840,2160],[390,844],[820,1180]])for(const colorScheme of ['light','dark'])for(const state of ['normal','alerts']){
  const snapshot=structuredClone(data),sec=structuredClone(security);
  if(state==='alerts'){sec.state='down';for(const d of sec.devices){d.state='down';d.checks[0].state='down';d.checks[0].label='Backup aziendale da verificare';}snapshot.services.at(-1).state='down';}
  const page=await browser.newPage({viewport:{width,height},colorScheme,serviceWorkers:'block'}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(f=>{window.__layoutFixture=f;},{data:snapshot,security:sec,now});
  const source=bundle.replace(mount,'var __fixtureUser={getIdToken:async()=>"fixture-token"};(0,u.createRoot)(document.getElementById(`root`)).render((0,H.jsx)(Sl,{...window.__layoutFixture,ilpUser:__fixtureUser,onRefresh:()=>{},onExit:()=>{}}));');
  await routePage(page,source);await page.goto(origin+'/minimal-originale/capannone_3d.html');
  await page.locator('.ilp-platform-kpis').waitFor({state:'attached'});await page.evaluate(()=>document.fonts.ready);
  await page.addStyleTag({content:'*,*:before,*:after{animation:none!important;transition:none!important}'});
  const geometry=await page.evaluate(()=>({w:document.documentElement.scrollWidth,h:document.documentElement.scrollHeight,panels:[...document.querySelectorAll('.zone-body,.card')].filter(e=>['auto','scroll'].includes(getComputedStyle(e).overflowY)&&e.scrollHeight>e.clientHeight+2).map(e=>e.className)}));
  assert(geometry.w<=width+2,JSON.stringify({width,height,geometry}));
  if(width>=1100){assert(geometry.h<=height+2,JSON.stringify({width,height,geometry}));assert.deepEqual(geometry.panels,[]);}
  assert.equal(await page.locator('.costs-card').count(),1);assert.equal(await page.locator('[data-global-service="generalcopper"]').count(),1);
  assert.equal(await page.locator('[data-global-service="generalcopper"]').innerText(),'GC\nGeneral Copper NUC\n'+(state==='normal'?'Operativo':'Problema'));
  assert.deepEqual(errors,[]);layouts++;await page.close();
 }
 console.log(JSON.stringify({singleScreenLayoutCases:layouts,errors:0}));
 const resumeMount=`function __ResumeFixture(){const [value,setValue]=l.useState(10),[feeds,setFeeds]=l.useState([[{},false],[{},false],[{},false],[{},false]]);window.__setValue=setValue;window.__reply=(index,error=false)=>setFeeds(f=>f.map((row,i)=>i===index?[error?row[0]:{},error]:row));const view=__useResumeHold({value},feeds);return H.jsx('output',{id:'resume-result',children:JSON.stringify(view)});}u.createRoot(document.getElementById('root')).render(H.jsx(__ResumeFixture,{}));`;
 const page=await browser.newPage({serviceWorkers:'block'}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.clock.install({time:new Date('2026-12-06T20:00:00Z')});
 await page.addInitScript(()=>{window.__visibility='visible';Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>window.__visibility});});
 await routePage(page,bundle.replace(mount,resumeMount));await page.goto(origin+'/minimal-originale/capannone_3d.html');await page.locator('#resume-result').waitFor();
 const value=async()=>JSON.parse(await page.locator('#resume-result').textContent());
 const visible=async state=>{await page.evaluate(state=>{window.__visibility=state;document.dispatchEvent(new Event('visibilitychange'));},state);await page.clock.runFor(1);};
 const update=async n=>{await page.evaluate(n=>window.__setValue(n),n);await page.clock.runFor(1);};
 await visible('hidden');await page.clock.fastForward(35000);await update(20);await visible('visible');
 assert.deepEqual(await value(),{value:10,holding:true});
 for(let i=0;i<3;i++){await page.evaluate(i=>window.__reply(i),i);await page.clock.runFor(1);}
 assert.equal((await value()).holding,true);await page.evaluate(()=>window.__reply(3));await page.clock.runFor(1);assert.deepEqual(await value(),{value:20,holding:false});resumeCases++;
 await visible('hidden');await page.clock.fastForward(35000);await update(30);await visible('visible');await page.clock.fastForward(14900);assert.equal((await value()).holding,true);await page.clock.fastForward(200);assert.deepEqual(await value(),{value:30,holding:false});resumeCases++;
 await visible('hidden');await page.clock.fastForward(2000);await update(40);await visible('visible');assert.deepEqual(await value(),{value:40,holding:false});resumeCases++;
 await visible('hidden');await page.clock.fastForward(35000);await update(50);await visible('visible');for(let i=0;i<4;i++){await page.evaluate(i=>window.__reply(i,true),i);await page.clock.runFor(1);}assert.deepEqual(await value(),{value:50,holding:false});resumeCases++;
 assert.deepEqual(errors,[]);await page.close();console.log(JSON.stringify({resumeCases,errors:0}));
}finally{await browser.close();}
