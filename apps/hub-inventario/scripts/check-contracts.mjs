import fs from 'node:fs';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
const root=new URL('../',import.meta.url),read=p=>fs.readFileSync(new URL(p,root),'utf8');
const html=read('public/hub_inventario.html'),dom=new JSDOM(html).window.document;
for(const id of ['viewDaneaDdt','viewMovements','inventoryStartupStatus','btnLoginGoogle'])assert.ok(dom.getElementById(id),id);
for(const el of dom.querySelectorAll('script[src],link[rel=stylesheet]')){const src=el.getAttribute('src')||el.getAttribute('href');if(src.startsWith('./'))assert.ok(fs.existsSync(new URL('public/'+src.slice(2).split('?')[0],root)),src);}
assert.equal(dom.querySelectorAll('style').length,0);
const js=read('public/hub_app.js');
for(const contract of ['HubInventorySession','HubDaneaAgentiFpCodesUpdated','HubDaneaDdtCountsUpdated','daneaDdtCompleted','finishedInventoryMovements','inventoryMovements'])assert.ok(js.includes(contract),contract);
assert.ok(!js.includes('danea-xml-proxy-537555699968'));
assert.ok(js.includes('hub-danea-source-537555699968'));
assert.ok(js.includes('headers: { Authorization: `Bearer ${token}` }'));
console.log('Contratti UI, riferimenti locali, autenticazione sorgente e nodi condivisi: OK');
