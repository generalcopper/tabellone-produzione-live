'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const manifest=require('./voice-assets.json');
const root=path.join(__dirname,'voice-assets');
const cache='C:/Users/ludov/AppData/Local/LGTrading/CapannoneKiosk/chrome-profile/Default/Service Worker/CacheStorage/18b27664a4acdc192010e61026cc574ef85103e3/e2eb5e9e-7222-4333-9147-393c12724329';
const valid=(data,item)=>data.length===item.size&&createHash('sha256').update(data).digest('hex')===item.sha256;
(async()=>{
 for(const item of manifest){
  const dest=path.join(root,item.url.slice(1));fs.mkdirSync(path.dirname(dest),{recursive:true});
  if(fs.existsSync(dest)&&valid(fs.readFileSync(dest),item)){console.log(path.basename(dest)+': verified');continue;}
  let data;
  if(item.cache&&fs.existsSync(path.join(cache,item.cache))){
   const entry=fs.readFileSync(path.join(cache,item.cache));
   const offset=entry.indexOf(Buffer.from(item.prefix,'hex'));
   if(offset<0)throw Error('Missing cached payload '+item.url);
   data=entry.subarray(offset,offset+item.size);
  }else{
   const response=await fetch('https://tabellone-produzione-liv-e313e.firebaseapp.com'+item.url,{signal:AbortSignal.timeout(90000)});
   if(!response.ok)throw Error('Asset not available '+response.status+' '+item.url);
   data=Buffer.from(await response.arrayBuffer());
  }
  if(!valid(data,item))throw Error('Voice asset integrity check failed '+item.url);
  fs.writeFileSync(dest+'.tmp',data);fs.renameSync(dest+'.tmp',dest);console.log(path.basename(dest)+': installed and verified');
 }
})().catch(e=>{console.error(e.message);process.exitCode=1;});
