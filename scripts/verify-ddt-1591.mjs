import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {deleteApp} from 'firebase-admin/app';
import {openDdtAdminSession} from './ddt-admin-session.mjs';
import {HubStore,sourceRecent} from '../services/hub-ddt-automation/store.mjs';
import {buildBalances,PROTOCOL,BALANCES} from '../services/hub-ddt-automation/stock-core.mjs';
import {loadPlanningContext} from '../services/hub-ddt-automation/stock-admin.mjs';
import {packagingPlan,packagingKey} from '../services/hub-ddt-automation/uncoded-packaging.mjs';
import {bomSignature} from '../services/hub-ddt-automation/consumption-policy.mjs';
import {key,operation,categoryKey,sourceSha,expected,repairId,bag,box} from './resolve-ddt-1591.mjs';
assert(!process.env.FIRESTORE_EMULATOR_HOST);
const {app,db}=openDdtAdminSession(),store=new HubStore(db);
const out='docs/releases/hub-ddt-packaging-2026-12-14';
const ref=(c,k)=>store.col(c).doc(k);
try{
  const verified=await db.runTransaction(async tx=>{
    const refs=[store.control,db.doc(PROTOCOL),ref('daneaDdts',key),ref('daneaDdtCompleted',key),ref('hubDdtState',key),
      ref('hubDdtReconciliations',repairId),ref('hubDdtConfigurationBackups',repairId),ref('finishedProductCategories',categoryKey),
      ref('daneaDdtCompleted','1354__2026-09-09')];
    const [cfg,protocol,ddt,done,state,receipt,backup,category,historical]=(await tx.getAll(...refs)).map(doc=>doc.data());
    assert(protocol.enabled&&protocol.ready&&protocol.workerOwnsDdt&&cfg.autoEnabled&&cfg.workerOwnsDdt&&cfg.stockSafetyValidated);
    assert(!cfg.lastError&&sourceRecent(cfg.source));
    assert(cfg.lastCheckedAt.toMillis()>receipt.createdAt.toMillis(),'Wait for first scheduled cycle after activation');
    const rule=cfg.uncodedPackaging;assert(rule.enabled&&rule.sourceSha===sourceSha&&rule.match===packagingKey(ddt));
    assert.equal(rule.sourceBomHash,bomSignature(category.bom));
    assert.deepEqual(category.bom.map(b=>b.qtyRaw),['1/10','1/20']);assert.equal(backup.previousCategory.bom[1].qtyRaw,'10/20');
    assert.equal(done.operationId,operation);assert.equal(done.operationId,backup.previousCompleted.operationId);
    assert(done.createdAt.isEqual(backup.previousCompleted.createdAt));assert.equal(done.createdBy,backup.previousCompleted.createdBy);
    assert.deepEqual(done.rows,ddt.rows);assert.equal(done.rows[0].code,'');assert.equal(state.status,'completed');
    assert.equal(state.completionSequence,1);assert.equal(state.reconciliationId,repairId);
    assert.equal(done.reconciliations.length,1);assert.equal(done.reconciliations[0].id,repairId);
    assert(done.autoDischarge);assert.deepEqual(done.allocations.map(a=>[a.code,a.qty]),expected);
    assert.equal(historical.autoDischarge,false);assert.deepEqual(historical.movementIds,[]);
    const ops=await tx.get(store.col('hubDdtOperations').where('key','==',key));
    assert.equal(ops.size,1);assert.equal(ops.docs[0].id,operation);
    assert.deepEqual(ops.docs[0].data().movementIds,done.movementIds);
    assert.deepEqual(receipt.movementIds,done.movementIds);
    const all=async name=>(await tx.get(store.col(name))).docs.map(d=>({...d.data(),id:d.id}));
    const inventoryMovements=await all('inventoryMovements'),finishedInventoryMovements=await all('finishedInventoryMovements');
    const relevant=m=>m.daneaDdtKey===key||m.operationId===operation||m.reconciliationId===repairId;
    const movements=inventoryMovements.filter(relevant);
    assert.equal(movements.length,2);assert.equal(finishedInventoryMovements.filter(relevant).length,0);
    assert.deepEqual(movements.map(m=>m.id).sort(),[...done.movementIds].sort());
    assert(movements.every(m=>m.type==='OUT'&&m.daneaDdtKey===key&&m.operationId===operation&&m.reconciliationId===repairId&&m.warehouse==='cerea'));
    assert.deepEqual(Object.fromEntries(movements.map(m=>[m.code,m.qty])),Object.fromEntries(expected));
    const recomputed=buildBalances({inventoryMovements,finishedInventoryMovements});
    const balances=new Map((await tx.get(db.collection(BALANCES))).docs.map(b=>[b.id,b.data()]));
    const relevantIds=[...new Set([...recomputed.keys(),...balances.keys()])].filter(id=>[bag.toLowerCase(),box.toLowerCase()].includes((recomputed.get(id)||balances.get(id)).codeKey));
    assert(relevantIds.length>=4);
    for(const id of relevantIds)assert.equal(recomputed.get(id)?.quantityMilli||0,balances.get(id)?.quantityMilli||0);
    const stock=relevantIds.map(id=>balances.get(id)).filter(b=>b?.scope==='warehouse'&&b.warehouse==='cerea')
      .map(b=>({code:b.code,warehouse:b.warehouse,quantity:b.quantityMilli/1000}));
    assert.deepEqual(Object.fromEntries(stock.map(x=>[x.code,x.quantity])),{[bag]:3700,[box]:7764});
    const context=await loadPlanningContext(tx,db,store.org);
    const future={...ddt,number:'TEST',date:'2026-12-15',key:'TEST__2026-12-15',sourceId:'test',xmlHash:'test',hash:'test',rows:[{...ddt.rows[0],qty:300,qtyRaw:'300'}]};
    const plan=packagingPlan(future,context,cfg,{generation:cfg.source.generation,sha256:cfg.source.sha256,document:future});
    assert(plan.ok);assert.deepEqual(plan.allocations.map(a=>[a.code,a.qty]),[[bag,30],[box,15]]);
    const active=(await tx.get(store.col('hubDdtState').where('status','in',['pending','blocked','review','reopened','error']))).docs.map(x=>[x.id,x.data().status]);
    const old=(await tx.get(store.col('hubDdtState').where('status','==','historical'))).size;
    return {checkedAt:new Date(),key,completedAt:done.createdAt.toDate(),reconciledAt:receipt.createdAt.toDate(),operationPreserved:true,operations:ops.size,
      inventoryMovements:movements.map(x=>({code:x.code,qty:x.qty,warehouse:x.warehouse,type:x.type})),stock,balancesReconciled:relevantIds.length,
      verifiedCategory:categoryKey,formula:category.bom.map(b=>b.qtyRaw),sourceSha,ruleEnabled:rule.enabled,exportedAt:cfg.source.exportedAt,
      scheduledAt:cfg.lastCheckedAt.toDate(),lastCycle:cfg.lastCycle,lastError:cfg.lastError,remaining:active,historical:old,
      previous1354Unchanged:true,readOnlyFutureSimulation:{kg:300,bags:30,boxes:15},stockRevision:protocol.revision};
  },{readOnly:true});
  console.log(JSON.stringify(verified));
  await fs.writeFile(out+'/final-verification.json',JSON.stringify(verified,null,2)+'\n');
}finally{await db.terminate();await deleteApp(app);}
