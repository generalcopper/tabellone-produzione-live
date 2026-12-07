'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHmac,createHash}=require('node:crypto');
const transport=require('./transport.cjs');
const voice={id:'qwen3_ryan',engine:'qwen3-tts'};
const root=__dirname,data=path.join(root,'data'),endpoint='https://europe-west1-tabellone-produzione-liv-e313e.cloudfunctions.net/pickingCallApi';
const key=fs.readFileSync(path.join(root,'worker.key'),'utf8').trim();
if(!/^[a-f0-9]{64}$/.test(key))throw Error('Invalid call credential');
fs.mkdirSync(data,{recursive:true});
const ledgerFile=path.join(data,'journal.json'),statusFile=path.join(data,'status.json'),lock=path.join(data,'worker.lock');
let journal={attempted:{},receipts:[]},stopping=false,draining=false,lastSuccess=0;
try{journal=JSON.parse(fs.readFileSync(ledgerFile,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
function persist(){fs.writeFileSync(ledgerFile+'.tmp',JSON.stringify(journal));fs.renameSync(ledgerFile+'.tmp',ledgerFile);}
function log(event){const file=path.join(data,'events.log');if(fs.existsSync(file)&&fs.statSync(file).size>500000){fs.copyFileSync(file,file+'.previous');fs.truncateSync(file,0);}fs.appendFileSync(file,JSON.stringify({at:new Date().toISOString(),event})+'\n');}
function rome(){const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).map(x=>[x.type,x.value]));return {date:parts.year+'-'+parts.month+'-'+parts.day,window:parts.hour==='14'&&parts.minute==='00'};}
async function api(body){
 const raw=JSON.stringify(body),stamp=String(Date.now()),signature=createHmac('sha256',key).update(stamp+'\n'+raw).digest('hex');
 const res=await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json','x-picking-call-time':stamp,'x-picking-call-signature':signature},body:raw,signal:AbortSignal.timeout(15000)});
 if(!res.ok)throw Object.assign(Error('Call bridge unavailable'),{status:res.status});lastSuccess=Date.now();return res.json();
}
async function drain(){
 if(draining)return;draining=true;
 try{while(journal.receipts.length){const record=journal.receipts[0];await api(record);journal.receipts.shift();persist();}}finally{draining=false;}
}
function ready(){
 try{
  const w=JSON.parse(fs.readFileSync(path.join(root,'../PickingWhatsApp/data/status.json'),'utf8'));
  return w.state==='READY'&&Date.now()-Date.parse(w.updatedAt)<180000&&['test','fba'].every(n=>fs.existsSync(path.join(data,n+'.wav')));
 }catch{return false;}
}
async function run(candidate){
 const localKey=candidate.kind==='TEST'?'test:'+candidate.requestId:rome().date+':'+candidate.uid;
 if(journal.attempted[localKey]||(candidate.kind!=='TEST'&&!rome().window))return;
 let browser,page,prepared,grant,permission,sequence=0;
 try{
  const target=await api({action:'target',...candidate});if(!target.allowed)return;
  const name=candidate.kind==='TEST'?'test':'fba',audio=fs.readFileSync(path.join(data,name+'.wav'));
  const hash=createHash('sha256').update(audio).digest('hex'),meta=JSON.parse(fs.readFileSync(path.join(data,name+'.json'),'utf8'));
  if(hash!==meta.sha256||meta.voice!==voice.id||meta.engine!==voice.engine||meta.local!==true)throw Error('Local voice integrity failed');
  const conn=await transport.connect();browser=conn.browser;page=conn.page;
  prepared=await transport.prepare(page,audio,target.phone,async state=>{
   if(!grant?.allowed)return;
   journal.receipts.push({action:'result',id:grant.id,nonce:grant.nonce,sequence:++sequence,...state});persist();
   void drain().catch(()=>log('receipt_pending'));
  });
  permission=await transport.permitSyntheticMic(page);
  // Persist before the request: an ambiguous response must never redial.
  journal.attempted[localKey]=Date.now();persist();
  grant=await api({action:'begin',...candidate,revision:target.revision,contactRevision:target.contactRevision,audioHash:hash});
  if(!grant.allowed)return;
  if(Date.now()>grant.expiresAt){journal.receipts.push({action:'result',id:grant.id,nonce:grant.nonce,sequence:++sequence,status:'CANCELLED',ended:true});persist();return;}
  log('call_started_'+candidate.kind.toLowerCase());
  const result=await page.evaluate(grant=>window.__lgPickingCall.start(grant),{expiresAt:grant.expiresAt,kind:grant.kind});
  const record=JSON.stringify({at:new Date().toISOString(),id:grant.id,uid:candidate.uid,kind:grant.kind,...result});
  const results=path.join(data,'results');fs.mkdirSync(results,{recursive:true});
  fs.writeFileSync(path.join(results,grant.id+'.json'),record);fs.writeFileSync(path.join(data,'last-result.json'),record);
  log('call_finished_'+result.status.toLowerCase());
 }catch(e){
  log('call_attempt_error');
  if(grant?.allowed){journal.receipts.push({action:'result',id:grant.id,nonce:grant.nonce,sequence:++sequence,status:'UNKNOWN',ended:true});persist();}
 }finally{
  if(page){try{await transport.restoreMicPermission(page,permission);}catch{}try{await transport.close(page,prepared);}catch{}}
  if(browser)await browser.disconnect();
  try{await drain();}catch{log('receipt_pending');}
 }
}
function status(){fs.writeFileSync(statusFile,JSON.stringify({pid:process.pid,state:ready()?'READY':'ERROR',updatedAt:new Date().toISOString(),bridgeLastSuccessAt:lastSuccess?new Date(lastSuccess).toISOString():null,transport:'WHATSAPP_WEB',voice:voice.id,version:'2026-12-07-audio',schedule:'14:00 Europe/Rome; once per day',pendingReceipts:journal.receipts.length}));}
async function main(){
 if(fs.existsSync(lock)){const old=JSON.parse(fs.readFileSync(lock,'utf8'));try{process.kill(old.pid,0);throw Error('Call worker already running');}catch(e){if(e.code!=='ESRCH')throw e;}fs.unlinkSync(lock);}
 fs.writeFileSync(lock,JSON.stringify({pid:process.pid}),{flag:'wx'});
 for(const key of Object.keys(journal.attempted))if(Date.now()-journal.attempted[key]>8*86400000)delete journal.attempted[key];
 try{
  while(!stopping){
   try{await drain();const poll=await api({action:'poll',ready:ready()});for(const candidate of poll.candidates||[]){if(stopping)break;await run(candidate);}}
   catch{log('bridge_unavailable');}
   status();
   if(process.argv.includes('--once'))break;
   await new Promise(resolve=>setTimeout(resolve,rome().window?1000:30000));
  }
 }finally{if(fs.existsSync(lock)&&JSON.parse(fs.readFileSync(lock,'utf8')).pid===process.pid)fs.unlinkSync(lock);}
}
process.on('SIGINT',()=>{stopping=true;});process.on('SIGTERM',()=>{stopping=true;});
main().catch(e=>{log('worker_stopped');console.error(e.message);process.exitCode=1;});
