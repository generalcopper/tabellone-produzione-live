'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),os=require('node:os');
const {createHash}=require('node:crypto');
const manifest=require('./voice-assets.json');
const root=__dirname,assets=path.join(root,'voice-assets');
const phrases={
 test:'Ciao Ludovico, sono l’assistente di LG Trading. Questa è una prova della chiamata WhatsApp con la voce maschile locale.',
 fba:'Ciao, sono l’assistente di LG Trading. Sono le due e ci sono ancora preparazioni Amazon effe bi a da completare. Controlla Picking, grazie.'
};
function wav(pcm,rate=24000){
 if(!(pcm instanceof Float32Array)||pcm.length<rate*2||pcm.length>rate*35||!pcm.every(Number.isFinite))throw Error('Invalid local speech');
 let first=0,last=pcm.length-1,peak=0;for(const x of pcm)peak=Math.max(peak,Math.abs(x));
 if(peak<.02)throw Error('Silent local speech');
 while(first<last&&Math.abs(pcm[first])<.004)first++;
 while(last>first&&Math.abs(pcm[last])<.004)last--;
 first=Math.max(0,first-Math.round(rate*.05));last=Math.min(pcm.length,last+Math.round(rate*.2));
 const data=pcm.subarray(first,last),out=Buffer.alloc(44+data.length*2),gain=Math.min(1,.95/peak);
 out.write('RIFF',0);out.writeUInt32LE(out.length-8,4);out.write('WAVEfmt ',8);out.writeUInt32LE(16,16);
 out.writeUInt16LE(1,20);out.writeUInt16LE(1,22);out.writeUInt32LE(rate,24);out.writeUInt32LE(rate*2,28);
 out.writeUInt16LE(2,32);out.writeUInt16LE(16,34);out.write('data',36);out.writeUInt32LE(data.length*2,40);
 for(let i=0;i<data.length;i++)out.writeInt16LE(Math.round(Math.max(-1,Math.min(1,data[i]*gain))*32767),44+i*2);
 return out;
}
async function generate(){
 if(os.freemem()<3*1024**3)throw Error('Not enough free memory for local voice');
 for(const item of manifest){
  const data=fs.readFileSync(path.join(assets,item.url.slice(1)));
  if(data.length!==item.size||createHash('sha256').update(data).digest('hex')!==item.sha256)throw Error('Voice asset changed');
 }
 const pp=require('../PickingWhatsApp/browser.cjs'),allowed=new Set(manifest.map(x=>x.url));
 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');
  if(req.method!=='GET'){res.writeHead(405);return res.end();}
  if(url.pathname==='/'){res.setHeader('content-type','text/html');return res.end('<!doctype html><title>Local speech worker</title>');}
  if(!allowed.has(url.pathname)){res.writeHead(404);return res.end();}
  res.setHeader('content-type',url.pathname.endsWith('.js')||url.pathname.endsWith('.mjs')?'application/javascript':url.pathname.endsWith('.wasm')?'application/wasm':'application/octet-stream');
  fs.createReadStream(path.join(assets,url.pathname.slice(1))).pipe(res);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await pp.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,
   timeout:90000,args:['--disable-extensions','--disable-background-networking','--no-first-run','--disable-sync','--js-flags=--max-old-space-size=384']});
  const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port);
  const started=Date.now();
  await page.evaluate(async({items})=>{
   const worker=new Worker('/minimal/warehouse-assets/warehouse-speech-worker-BXqSE0nb.js');
   window.localVoiceWorker=worker;window.voicePending=new Map();
   worker.onmessage=({data})=>{
    if(data.kind==='ready'){window.voiceReady?.resolve();return;}
    if(data.kind==='error'){window.voiceReady?.reject(Error(data.message));return;}
    if(['audio','failed'].includes(data.kind)){const p=window.voicePending.get(data.id);if(!p)return;window.voicePending.delete(data.id);data.kind==='failed'?p.reject(Error(data.message)):p.resolve(data);}
   };
   const model=items.find(x=>x.url.endsWith('.onnx')),style=items.find(x=>x.url.endsWith('.bin')),config=items.find(x=>x.url.endsWith('v1.0.json'));
   await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Local voice warmup timed out')),180000);
    window.voiceReady={resolve(){clearTimeout(timer);resolve();},reject(e){clearTimeout(timer);reject(e);}};
    worker.postMessage({kind:'init',engine:'kokoro',rate:1,modelUrl:model.url,sha256:model.sha256,configUrl:config.url,configSha256:config.sha256,styleUrl:style.url,styleSha256:style.sha256});
   });
  },{items:manifest});
  console.log('Nicola ready locally in '+(Date.now()-started)+' ms');
  const dir=path.join(root,'data');fs.mkdirSync(dir,{recursive:true});
  for(const [name,text] of Object.entries(phrases)){
   const result=await page.evaluate(async({text,id})=>{
    const data=await new Promise((resolve,reject)=>{
     const timer=setTimeout(()=>reject(Error('Local synthesis timed out')),180000);
     window.voicePending.set(id,{resolve(v){clearTimeout(timer);resolve(v);},reject(e){clearTimeout(timer);reject(e);}});
     window.localVoiceWorker.postMessage({kind:'speak',id,text});
    });
    let binary='';const bytes=new Uint8Array(data.pcm.buffer);
    for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
    return {sampleRate:data.sampleRate,pcm:btoa(binary)};
   },{text,id:name==='test'?1:2});
   if(result.sampleRate!==24000)throw Error('Unexpected sample rate');
   const bytes=Buffer.from(result.pcm,'base64'),floats=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4);
   const audio=wav(floats),dest=path.join(dir,name+'.wav');
   fs.writeFileSync(dest+'.tmp',audio);fs.renameSync(dest+'.tmp',dest);
   fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify({voice:'im_nicola',engine:'kokoro',local:true,text,sha256:createHash('sha256').update(audio).digest('hex'),durationSeconds:(audio.length-44)/48000,createdAt:new Date().toISOString()}));
   console.log(name+': generated '+((audio.length-44)/48000).toFixed(2)+' s, local only');
  }
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
}
module.exports={wav,phrases,generate};
if(require.main===module)generate().catch(e=>{console.error(e.message);process.exitCode=1;});
