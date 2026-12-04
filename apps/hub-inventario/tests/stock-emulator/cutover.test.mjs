import test from 'node:test';
import assert from 'node:assert/strict';
import {Firestore} from 'firebase-admin/firestore';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:8871';
const db=new Firestore({projectId:'tabellone-produzione-liv-e313e'}),root='orgs/generalcopper/';
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'hub-cutover-test-'));
async function action(action){
 return new Promise(resolve=>{const p=spawn(process.execPath,[new URL('../../scripts/stock-cutover.mjs',import.meta.url).pathname],{env:process.env});let out='',err='';p.stdout.on('data',x=>out+=x);p.stderr.on('data',x=>err+=x);p.on('close',code=>resolve({code,out,err}));p.stdin.end(JSON.stringify({token:'emulator-only-no-live-credential',action,folder}));});
}
function backup(){const raw=fs.readFileSync(path.join(folder,'stock-seed.json'));fs.writeFileSync(path.join(folder,'stock-backup.json'),JSON.stringify({verified:true,bucket:'synthetic-backup',object:'synthetic-object',generation:'1',sha256:createHash('sha256').update(raw).digest('hex')}));}
test('cutover preserves ledgers, requires a verified backup and rejects a stale seed',async()=>{
 try{
  const initial={type:'IN',qty:10,code:'RAW',customer:'A',warehouse:'cerea'};
  await db.doc(root+'inventoryMovements/initial').set(initial);
  assert.equal((await action('prepare')).code,0);
  assert.notEqual((await action('seed')).code,0);
  backup();assert.equal((await action('seed')).code,0);
  assert.deepEqual((await db.doc(root+'inventoryMovements/initial').get()).data(),initial);
  await db.doc(root+'inventoryMovements/concurrent').set({...initial,qty:2});
  const stale=await action('activate');assert.notEqual(stale.code,0);assert.match(stale.err,/changed during preparation/);
  assert.equal((await db.doc(root+'hubStockProtocol/main').get()).data().enabled,false);
  assert.equal((await action('prepare')).code,0);backup();assert.equal((await action('seed')).code,0);
  const activated=await action('activate');assert.equal(activated.code,0,activated.err);
  assert.equal((await db.doc(root+'hubStockProtocol/main').get()).data().enabled,true);
  assert.equal((await db.doc(root+'hubDdtAutomation/main').get()).data().autoEnabled,false);
  assert.notEqual((await action('activate')).code,0);
  assert.notEqual((await action('enable')).code,0);
  await db.doc(root+'hubDdtAutomation/main').update({baselineImported:true,source:{exportedAt:new Date().toISOString()}});
  const enabled=await action('enable');assert.equal(enabled.code,0,enabled.err);
  const verified=await action('verify');assert.equal(verified.code,0,verified.err);assert.match(verified.out,/"historicalDifferences":0/);
  assert.deepEqual((await db.doc(root+'inventoryMovements/initial').get()).data(),initial);
 }finally{await db.terminate();fs.rmSync(folder,{recursive:true,force:true});}
});
