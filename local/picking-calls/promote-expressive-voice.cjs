'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const data=path.join(__dirname,'data'),candidate=path.join(data,'voice-candidate'),backup=path.join(data,'voice-backup');
const prepared=[];
for(const name of ['test','fba']){
 const wav=fs.readFileSync(path.join(candidate,name+'.wav')),meta=JSON.parse(fs.readFileSync(path.join(candidate,name+'.json'),'utf8'));
 if(meta.voice!=='qwen3_ryan'||meta.engine!=='qwen3-tts'||meta.local!==true||meta.sha256!==createHash('sha256').update(wav).digest('hex')||
  wav.toString('ascii',0,4)!=='RIFF'||wav.toString('ascii',36,40)!=='data'||wav.readUInt32LE(24)!==24000||wav.readUInt16LE(22)!==1||wav.readUInt16LE(34)!==16||
  wav.length-44!==wav.readUInt32LE(40)||meta.durationSeconds<2||meta.durationSeconds>35)throw Error('Voice candidate validation failed');
 prepared.push({name,wav,meta});}
fs.mkdirSync(backup,{recursive:true});
for(const {name,wav,meta} of prepared){
 for(const ext of ['wav','json']){const src=path.join(data,name+'.'+ext),dest=path.join(backup,name+'.'+ext);if(!fs.existsSync(dest))fs.copyFileSync(src,dest);}
 fs.writeFileSync(path.join(data,name+'.wav'),wav);
 fs.writeFileSync(path.join(data,name+'.json'),JSON.stringify(meta));
}
console.log(JSON.stringify({promoted:'qwen3_ryan',local:true,clips:prepared.map(x=>({name:x.name,durationSeconds:x.meta.durationSeconds})),backupSaved:true}));
