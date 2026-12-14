import {execFileSync} from 'node:child_process';
import fs from 'node:fs/promises';
import {Storage} from '@google-cloud/storage';
import {OAuth2Client} from 'google-auth-library';
import assert from 'node:assert/strict';
import {deleteApp} from 'firebase-admin/app';
import {openDdtAdminSession} from './ddt-admin-session.mjs';
import {HubStore} from '../services/hub-ddt-automation/store.mjs';
import {loadSource} from '../services/hub-ddt-automation/source.mjs';
import {normalizeSource} from '../services/hub-ddt-automation/synchronize.mjs';
import {packagingKey} from '../services/hub-ddt-automation/uncoded-packaging.mjs';
import {resolve1591,key,sourceSha} from './resolve-ddt-1591.mjs';

assert(!process.env.FIRESTORE_EMULATOR_HOST);
assert(process.env.GC_DDT_GCLOUD_ACCOUNT);
const apply=process.argv.includes('--apply-confirmed-1591');
const out='docs/releases/hub-ddt-packaging-2026-12-14';
const release=JSON.parse(await fs.readFile(out+'/runtime-deployment.json','utf8'));
assert.equal(release.sourceSha,sourceSha);
const projectId='tabellone-produzione-liv-e313e';
const access_token=execFileSync('gcloud',['auth','print-access-token','--account='+process.env.GC_DDT_GCLOUD_ACCOUNT],
  {encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const client=new OAuth2Client();
client.setCredentials({access_token,expiry_date:Date.now()+45*60*1000});
const api=async(url)=>{
  const reply=await fetch(url,{headers:{Authorization:'Bearer '+access_token}});
  assert(reply.ok,'Cloud service response '+reply.status);
  return reply.json();
};
const service=await api('https://run.googleapis.com/v2/projects/'+projectId+'/locations/europe-west8/services/hub-ddt-automation');
assert.equal(service.trafficStatuses.filter(t=>t.revision===release.revision).reduce((n,t)=>n+t.percent,0),100);
const bucket=service.template.containers[0].env.find(x=>x.name==='GC_BUCKET').value;
const storage=new Storage({projectId,authClient:client});
const {body,meta,snapshot}=await loadSource(storage.bucket(bucket));
const docs=normalizeSource(body,snapshot),document=docs.find(d=>d.key===key);
assert(document&&packagingKey(document));
const matched=docs.filter(d=>packagingKey(d)===packagingKey(document));
assert.deepEqual(matched.filter(d=>d.date>=document.date).map(d=>d.key),[key]);
assert(matched.some(d=>d.key==='1354__2026-09-09'));
const {app,db}=openDdtAdminSession(),store=new HubStore(db);
try {
  const proof={generation:meta.generation,sha256:meta.sha256,document};
  const result=await resolve1591(store,proof,{apply});
  if(apply&&!result.alreadyReconciled){
    const repeat=await resolve1591(store,proof,{apply:true});
    assert(repeat.alreadyReconciled&&repeat.stockWrites===0);
    result.repeatedWithoutWrites=true;
  }
  const audit={at:new Date().toISOString(),documents:docs.length,uncoded:docs.filter(d=>d.rows.some(r=>!r.code)).length,
    matching:matched.map(d=>d.key),exportedAt:meta.modifiedTime,result};
  const dest=result.alreadyReconciled?'repeat-check':apply?'activation':'planning';
  await fs.writeFile(out+'/'+dest+'.json',JSON.stringify(audit,null,2)+'\n');
  console.log(JSON.stringify(audit));
} finally {await db.terminate();await deleteApp(app);}
