import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {deleteApp} from 'firebase-admin/app';
import {openDdtAdminSession} from './ddt-admin-session.mjs';
const {app,db}=openDdtAdminSession(),org=db.doc('orgs/generalcopper'),key='1577__2026-12-07';
const out='ddt-piece-proof';await fs.mkdir(out,{recursive:true});
const token=execFileSync('gcloud',['auth','print-access-token','--account='+process.env.GC_DDT_GCLOUD_ACCOUNT],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
async function api(url,body){const r=await fetch(url,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});if(!r.ok)throw Error('Cloud API HTTP '+r.status);return r.json();}
const wait=()=>new Promise(r=>setTimeout(r,2000));
const done=()=>org.collection('daneaDdtCompleted').doc(key).get();
try{
 const original1576=(await org.collection('daneaDdtCompleted').doc('1576__2026-12-07').get()).data();
 const service=await api('https://run.googleapis.com/v2/projects/tabellone-produzione-liv-e313e/locations/europe-west8/services/hub-ddt-automation');
 const origins=new Set([service.uri,...service.urls||[]]);
 const jobs=await api('https://cloudscheduler.googleapis.com/v1/projects/tabellone-produzione-liv-e313e/locations/europe-west8/jobs?pageSize=500');
 const matching=jobs.jobs.filter(j=>[...origins].some(url=>j.httpTarget?.uri===url+'/scheduled'));
 assert.equal(matching.length,1);assert.equal(matching[0].state,'ENABLED');
 const run=()=>api('https://cloudscheduler.googleapis.com/v1/'+matching[0].name+':run',{});
 if(!(await done()).exists){
  await db.runTransaction(async tx=>{
   const refs=[org.collection('hubDdtState').doc(key),org.collection('finishedProducts').doc('D6fqLBq0VWN3tuNbaJYS'),org.collection('daneaDdtCompleted').doc(key)];
   const [state,fp,complete]=await tx.getAll(...refs);if(complete.exists)return;
   assert(fp.data().ddtConsumption?.approved);assert.equal(state.data().status,'blocked');
   tx.update(refs[0],{status:'pending',reason:'Regola confermata e verificata; nuovo tentativo richiesto',retryRequestedAt:new Date().toISOString()});
  });
  await run();console.log(JSON.stringify({requestedNormalCycle:true}));
  for(let i=0;i<60&&!(await done()).exists;i++)await wait();
 }
 const first=(await done()).data();assert(first?.autoDischarge);assert.equal(first.xmlHash,'1856829321');assert.equal(first.movementIds.length,3);assert.equal(first.consumptionPolicies.length,1);
 const check=async()=>{
  const record=(await done()).data();assert.deepEqual(record,first);
  const movements=await org.collection('inventoryMovements').where('daneaDdtKey','==',key).get();assert.equal(movements.size,3);
  assert.deepEqual(Object.fromEntries(movements.docs.map(d=>[d.data().code,d.data().qty])),{S63570017:8,'05020067':30,'61210068':30});
  for(const d of movements.docs){assert(first.movementIds.includes(d.id));assert.equal(d.data().operationId,first.operationId);assert.equal(d.data().type,'OUT');}
  assert.equal((await org.collection('hubDdtOperations').where('key','==',key).get()).size,1);
  assert.deepEqual((await org.collection('daneaDdtCompleted').doc('1576__2026-12-07').get()).data(),original1576);
 };
 await check();const controlRef=org.collection('hubDdtAutomation').doc('main'),before=(await controlRef.get()).data().lastCheckedAt;
 await run();let control;
 for(let i=0;i<60;i++){control=(await controlRef.get()).data();if(!control.lastCheckedAt.isEqual(before))break;await wait();}
 assert(!control.lastCheckedAt.isEqual(before),'Repeated cycle was not observed');await check();
 const state=(await org.collection('hubDdtState').doc(key).get()).data();assert.equal(state.status,'completed');assert(!state.reason&&!state.diagnostic);
 const pending=(await org.collection('hubDdtState').where('status','in',['pending','blocked','review']).get()).docs.map(d=>({key:d.id,status:d.data().status,reason:d.data().reason}));
 const proof={at:new Date().toISOString(),key,status:state.status,operationId:first.operationId,completedAt:first.createdAt.toDate().toISOString(),consumption:{S63570017:8,'05020067':30,'61210068':30},movements:3,operations:1,repeatedNormalCycleNoDuplicates:true,previous1576Unchanged:true,pending,lastError:control.lastError,source:control.source};
 await fs.writeFile(out+'/recovered-1577.json',JSON.stringify(proof,null,2));console.log(JSON.stringify(proof));
}finally{await db.terminate();await deleteApp(app);}
