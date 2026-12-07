/* Verify exact scripts executed by the owned General Copper kiosk; reload only if needed. */
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
const root='C:/Users/GCMonitor/AppData/Local/GeneralCopper';
const expected=JSON.parse(await fs.readFile(root+'/label-expected.json','utf8'));
const origin='https://general-copper-centro-operativo.web.app';
const port=(await fs.readFile(root+'/ChromeProfile/DevToolsActivePort','utf8')).split(/\r?\n/)[0];
if(!/^\d+$/.test(port))throw Error('Invalid diagnostic port');
const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(10000)})).json();
const tab=tabs.find(t=>t.type==='page'&&t.url.startsWith(origin+'/')&&new URL(t.url).searchParams.get('display')==='1');
if(!tab)throw Error('Owned display target unavailable');
const ws=new WebSocket(tab.webSocketDebuggerUrl);await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true});});
let seq=0;const pending=new Map(),scripts=new Map(),errors=[];
ws.addEventListener('message',e=>{const x=JSON.parse(e.data);if(x.id&&pending.has(x.id)){const p=pending.get(x.id);clearTimeout(p.timer);pending.delete(x.id);x.error?p.no(Error(x.error.message)):p.ok(x.result);return;}if(x.method==='Debugger.scriptParsed'&&x.params.url.startsWith(origin+'/')){const name=new URL(x.params.url).pathname;if(expected[name])scripts.set(name,x.params.scriptId);}if(x.method==='Runtime.exceptionThrown')errors.push(x.params.exceptionDetails.text);});
function rpc(method,params={}){return new Promise((ok,no)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);no(Error('Timeout '+method));},15000);pending.set(id,{ok,no,timer});ws.send(JSON.stringify({id,method,params}));});}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function ev(expression){const r=await rpc('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error('Evaluation failed');return r.result.value;}
async function hashes(){const until=Date.now()+20000;while(scripts.size<Object.keys(expected).length&&Date.now()<until)await pause(250);const out={};for(const [name,id]of scripts){const source=(await rpc('Debugger.getScriptSource',{scriptId:id})).scriptSource;out[name]=crypto.createHash('sha256').update(source).digest('hex');}return out;}
const matches=value=>Object.entries(expected).every(([name,sha])=>value[name]===sha);
const proof={started:new Date().toISOString(),device:'NUC_GEN_COPPER',origin,mode:'actual loaded scripts via existing local diagnostic channel',expected,reloaded:false,businessWrites:0};
try{
 await rpc('Runtime.enable');await rpc('Page.enable');await rpc('Debugger.enable');proof.before=await hashes();
 if(!matches(proof.before)){scripts.clear();await rpc('Page.reload',{ignoreCache:true});proof.reloaded=true;}
 proof.loaded=await hashes();if(!matches(proof.loaded))throw Error('Loaded scripts do not match the published candidate');
 const until=Date.now()+75000;let state;
 do{state=await ev("({connection:document.documentElement.dataset.connection,authenticated:document.querySelector('.auth-panel')?.hidden===true,hub:document.querySelector('[data-bind=liveLabel]')?.innerText,display:!document.querySelector('#kiosk')?.hidden,hasDocumentEvents:typeof window.GCKiosk?.safeNumber==='function',caption:document.querySelector('.k-feed-head>span')?.textContent,width:innerWidth,height:innerHeight,moneyVisible:document.querySelector('#kiosk')?.innerText.includes('€')||false})");if(state.authenticated&&state.connection==='online'&&state.hub==='Hub live')break;await pause(1000);}while(Date.now()<until);
 proof.page=state;proof.monitor=String(await fs.readFile(root+'/monitor-status.txt','utf8')).trim();
 if(state.caption!=='Assistente General Copper')throw Error('Visible caption was not updated');
 if(!state.authenticated||state.connection!=='online'||state.hub!=='Hub live'||!state.display||!state.hasDocumentEvents||state.moneyVisible)throw Error('Display readiness check failed');
 if(!/fullscreen=True/.test(proof.monitor))throw Error('Native fullscreen not confirmed');
 proof.errors=errors;if(errors.length)throw Error('Browser script error');proof.ok=true;
}catch(e){proof.ok=false;proof.error=e.message;process.exitCode=1;}
finally{proof.completed=new Date().toISOString();await fs.writeFile(root+'/label-published-proof.json',JSON.stringify(proof,null,2));console.log(JSON.stringify(proof));await rpc('Debugger.disable').catch(()=>{});ws.close();for(const p of pending.values())clearTimeout(p.timer);}
