import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const modules=JSON.parse(fs.readFileSync(path.join(root,'scripts/modules.json')));
fs.writeFileSync(path.join(root,'public/hub_app.js'),modules.map(n=>{
  let code=fs.readFileSync(path.join(root,'src',n),'utf8');
  code=code.replace(/\/\* HUB_TEMPLATE:([\w.-]+) \*\//g,(_match,name)=>JSON.stringify(fs.readFileSync(path.join(root,'templates',name),'utf8')));
  return code;
}).join(''));
console.log(`Hub: ${modules.length} moduli, bundle hub_app.js generato.`);
