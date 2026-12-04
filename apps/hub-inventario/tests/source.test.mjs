import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {loadSource,sha256} from '../services/ddt/source.mjs';
function fixture(change={}){
 const body=Buffer.from('<EasyfattDocuments/>'),hash=sha256(body),source={object:`hub/ddt/${hash}.xml.gz`,sha256:hash,exported_at:new Date().toISOString(),...change},data=Buffer.from(JSON.stringify({hub_ddt_source:source}));
 const bucket={file(name,options){return {name,async getMetadata(){return [{generation:'7',metadata:{sha256:sha256(data)}}]},async download(){if(name==='state/latest.json.gz'){assert.equal(options.generation,'7');return [gzipSync(data)]}return [gzipSync(body)]}}}};return bucket;
}
test('copia verificata legata alla generazione immutabile',async()=>{const r=await loadSource(fixture());assert.equal(r.meta.source,'DaneaReadOnly');assert.equal(r.meta.generation,'7');assert.equal(r.meta.frequencyMinutes,30);});
test('copia vecchia non sostituisce dati validi',async()=>{await assert.rejects(loadSource(fixture({exported_at:'2020-01-01T00:00:00Z'})),/non recente/);});
test('hash e percorso allegato verificati',async()=>{await assert.rejects(loadSource(fixture({sha256:'bad'})),/non verificati/);await assert.rejects(loadSource(fixture({object:'other/data.gz'})),/non ancora disponibile/);});
