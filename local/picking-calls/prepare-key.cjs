'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHmac}=require('node:crypto');
const source=fs.readFileSync(path.join(__dirname,'../PickingWhatsApp/worker.key'),'utf8').trim();
if(source.length<40)throw Error('Missing local worker credential');
const key=createHmac('sha256',source).update('lg-picking-whatsapp-calls-v1').digest('hex');
fs.writeFileSync(path.join(__dirname,'worker.key'),key,{flag:'wx'});
console.log('Scoped call credential ready');
