'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const p = require('./protocol.cjs');
const { fromReport, collect } = require('./collector.cjs');
async function fixture(t, counts = [4, 6]) {
  const root = await fs.mkdtemp(join(tmpdir(), 'brt-notice-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const now = Date.now(), runId = '2026-12-01_1300', events = [];
  let previous = '0'.repeat(64);
  const add = (step, detail) => { const body = { seq: events.length + 1, previous, at: new Date(now - 100).toISOString(), step, detail };
    previous = p.hash(body); events.push({ ...body, hash: previous }); };
  const batches = [];
  for (const [i, count] of counts.entries()) {
    const batch = String.fromCharCode(97 + i).repeat(24), folder = join(root, 'batches', batch);
    await fs.mkdir(join(folder,'picking'),{recursive:true}); batches.push(folder);
    const pdf = Buffer.from('%PDF-1.7 fixture ' + i), sha256 = p.sha(pdf), filename = 'labels.pdf';
    const proof = { batch, kind:'labels', pages:count, sha256, state:'verified', verifiedAt:new Date(now-3000).toISOString() };
    const receipt = { batch,kind:'labels',copies:1,format:{verified:true,paperName:'100mm x 200mm[300DPI]'},filename,
      sha256,printer:'VEVOR Y428BT',at:new Date(now-2000).toISOString(),finishedAt:new Date(now-1000).toISOString(),
      state:'submitted_to_spooler',driverExitCode:0,physicalPrintConfirmed:false };
    await fs.writeFile(join(folder,'picking',filename),pdf);
    for(const [name,data] of Object.entries({
      'labels-print.json':receipt,'labels-pdf-verified.json':proof,'labels-export.json':{shipments:[{packages:count}]},
      'picking.json':{batch,filename,outputSha256:sha256}
    })) await fs.writeFile(join(folder,name),JSON.stringify(data));
    add('picking_pdf_verified',proof);
    add('labels_spooler_drained',{print:receipt,printer:{id:'labels',name:'VEVOR Y428BT',state:'ready',queuedJobs:0}});
  }
  const body = {version:1,runId,finishedAt:new Date(now).toISOString(),state:'completed',events,chainSha256:previous};
  const report = {...body,sha256:p.hash(body)};
  await fs.mkdir(join(root,'cycles',runId),{recursive:true});
  await fs.writeFile(join(root,'cycles',runId,'report.json'),JSON.stringify(report));
  return {root,now,report,batches};
}
test('real PDF page/package proofs combine multiple batches into one exact label count',async t=>{
  const f=await fixture(t); const event=await fromReport(f.root,f.report,f.now-5000,f.now);
  assert.equal(event.prints.reduce((n,v)=>n+v.labels,0),10); assert.equal(p.validEvent(event,f.now),true);
  assert.equal((await collect(f.root,f.now-5000,f.now)).length,1);
  assert.equal(await fromReport(f.root,f.report,f.now,f.now),null);
  assert.equal(await fromReport(f.root,f.report,f.now-5000,f.now+p.TTL+1),null);
});
test('a PDF export without spooler completion never emits a print notification',async t=>{
  const f=await fixture(t,[]); assert.equal(await fromReport(f.root,f.report,f.now-5000,f.now),null);
});
test('mutated journal, PDF, count or print receipt fails closed',async t=>{
  for(const kind of ['journal','pdf','count','receipt']){
    const f=await fixture(t,[3]);
    if(kind==='journal') f.report.events[0].detail.pages=99;
    if(kind==='pdf') await fs.writeFile(join(f.batches[0],'picking','labels.pdf'),'%PDF-changed');
    if(kind==='count') await fs.writeFile(join(f.batches[0],'labels-export.json'),JSON.stringify({shipments:[{packages:99}]}));
    if(kind==='receipt') await fs.writeFile(join(f.batches[0],'labels-print.json'),JSON.stringify({state:'submitted_to_spooler'}));
    await assert.rejects(fromReport(f.root,f.report,f.now-5000,f.now));
  }
});
test('backend and relay share identical protocol and public key',async()=>{
  assert.equal(await fs.readFile(join(__dirname,'protocol.cjs'),'utf8'),
    await fs.readFile(join(__dirname,'../../functions/picking-whatsapp/vendor/brt-protocol.cjs'),'utf8'));
});
