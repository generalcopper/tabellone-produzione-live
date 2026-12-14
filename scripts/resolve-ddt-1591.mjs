// One transaction for a manual completion with no original movements.
// The automatic worker never reopens a completed document. Do not copy this
// approval to any other DDT, category, stock level or movement.
import assert from 'node:assert/strict';
import {FieldValue} from 'firebase-admin/firestore';
import {digest,norm} from '../services/hub-ddt-automation/planner.mjs';
import {sourceRecent} from '../services/hub-ddt-automation/store.mjs';
import {assertProtocol,loadPlanningContext,applyGuarded} from '../services/hub-ddt-automation/stock-admin.mjs';
import {bomSignature} from '../services/hub-ddt-automation/consumption-policy.mjs';
import {packagingKey,packagingPlan} from '../services/hub-ddt-automation/uncoded-packaging.mjs';

export const key='1591__2026-12-14', categoryKey='sacco_10_kg_preformato';
export const operation='e11a77ac645e90fdd4d8d50ba88dd4bc1de0df2335a33bdba9c783bd7ae586a4';
export const sourceSha='023b8d5315b13064b4029f6f680eb6c33e40f220';
export const repairId='packaging_'+digest([key,operation,'packaging-v1']);
export const bag='sacco 40 x 70 bianco', box='SCAT.560X370X26';
export const expected=[[bag,100],[box,50]];
const expectedHash='1988829835',actor='owner-approved-ddt-packaging';
const approval='Confezionamento da 10 kg. Un sacco ogni 10 kg e una scatola ogni 20 kg. Integrare lo scarico mancante sul DDT 1591 dopo il reintegro dei sacchi.';
const stamp=()=>FieldValue.serverTimestamp();
const set=(ref,data,merge=false)=>({kind:'set',ref,data,...(merge?{options:{merge:true}}:{})});

export async function resolve1591(store,proof,{apply=false}={}) {
  const ref=(c,id)=>store.col(c).doc(id);
  const cache=ref('daneaDdts',key),done=ref('daneaDdtCompleted',key),state=ref('hubDdtState',key);
  const category=ref('finishedProductCategories',categoryKey),op=ref('hubDdtOperations',operation);
  const backup=ref('hubDdtConfigurationBackups',repairId),receipt=ref('hubDdtReconciliations',repairId);
  const mids=expected.map(([code])=>'ddt_'+digest([operation,repairId,code]));
  const moveRefs=mids.map(id=>ref('inventoryMovements',id));
  return store.db.runTransaction(async tx=>{
    const docs=await tx.getAll(store.control,cache,done,state,category,op,backup,receipt,...moveRefs);
    const [cfg,ddt,prior,s,cat,operationData,saved,record,...existing]=docs.map(d=>d.data());
    assert.equal(ddt.key,key);assert.equal(prior.operationId,operation);
    assert.equal(operationData.key,key);assert.equal(operationData.action,'complete');
    assert.equal(operationData.actor,prior.createdBy);
    assert.equal(s.status,'completed');assert(!s.historyAcknowledgement&&!s.historyIssue);
    for(const entry of [ddt,s,prior,operationData]) assert.equal(entry.xmlHash,expectedHash);
    assert.equal(ddt.sourceId,prior.sourceId);assert.equal(s.sourceId,ddt.sourceId);
    assert.equal(ddt.number,'1591');assert.equal(ddt.date,'2026-12-14');
    assert.equal(ddt.warehouse,'Produzione');assert.equal(ddt.rows.length,1);
    assert.equal(ddt.rows[0].desc,'CONFEZIONAMENTO PRODOTTO FLOCCULANTE DRYFLOC 2802 MT IN SACCHI DA 10 KG');
    assert.equal(ddt.rows[0].qty,1000);assert.equal(ddt.rows[0].uom,'kg');assert.equal(ddt.rows[0].code,'');
    assert(packagingKey(ddt));assert.equal(packagingKey(ddt),packagingKey(prior));assert.equal(prior.rows[0].qty,1000);
    if(record){
      assert(saved&&prior.autoDischarge&&prior.reconciliations?.some(x=>x.id===repairId));
      assert.deepEqual(prior.movementIds,mids);assert.deepEqual(operationData.movementIds,mids);
      assert.deepEqual(record.movementIds,mids);assert.equal(record.originalOperationId,operation);
      assert(existing.every((m,i)=>m&&m.reconciliationId===repairId&&m.operationId===operation&&m.daneaDdtKey===key&&
        m.code===expected[i][0]&&m.qty===expected[i][1]&&m.type==='OUT'));
      return {key,alreadyReconciled:true,repairId,stockWrites:0};
    }
    assert(!saved&&!existing.some(Boolean),'Unpaired repair records');
    assert(!cfg.uncodedPackaging,'A packaging rule already exists');
    assert(cfg.importEnabled&&cfg.workerOwnsDdt&&cfg.autoEnabled&&cfg.stockSafetyValidated&&sourceRecent(cfg.source)&&!cfg.lastError);
    assert.equal(prior.autoDischarge,false);assert.equal(s.completionSequence,1);
    for(const x of [prior,operationData]){
      assert.deepEqual(x.movementIds,[]);assert.deepEqual(x.finishedMovementIds,[]);assert(!x.reconciliations?.length);
    }
    assert.deepEqual(prior.allocations,[]);assert.deepEqual(prior.finishedAllocations,[]);
    const ops=await tx.get(store.col('hubDdtOperations').where('key','==',key));
    assert.equal(ops.size,1);assert.equal(ops.docs[0].id,operation);
    for(const col of ['inventoryMovements','finishedInventoryMovements']){
      for(const [field,value] of [['daneaDdtKey',key],['operationId',operation]]){
        assert((await tx.get(store.col(col).where(field,'==',value).limit(1))).empty,'Existing DDT movement');
      }
    }
    const protocol=await assertProtocol(tx,store.db);
    const changes=(await tx.get(store.col('inventoryMovements').where('createdAt','>',prior.createdAt))).docs
      .map(x=>({id:x.id,...x.data()})).filter(m=>[norm(bag),norm(box)].includes(norm(m.code)));
    assert.equal(changes.length,1,'Review intervening inventory changes');
    const restock=changes[0];
    assert.equal(restock.code,bag);assert.equal(restock.type,'IN');assert.equal(restock.qty,3762);
    assert.equal(restock.source,'Rettifica rapida');assert.equal(restock.warehouse,'cerea');
    assert(!restock.daneaDdtKey);
    assert.equal(cat.key,categoryKey);
    assert.deepEqual(cat.bom.map(b=>[b.code,b.qty,b.qtyRaw,b.uom]),[[bag,0.1,'1/10','pz'],[box,0.5,'10/20','pz']]);
    const nextBom=cat.bom.map(p=>p.code!==box?p:{...p,qty:0.05,qtyRaw:'1/20'});
    const context=await loadPlanningContext(tx,store.db,store.org);
    assert(!context.finishedProducts.some(p=>norm(p.categoryKey)===categoryKey),'Category already shared by another product');
    context.finishedProductCategories=context.finishedProductCategories.map(c=>c.id!==categoryKey?c:{...c,bom:nextBom});
    const at=new Date().toISOString();
    const rule={version:1,enabled:true,approvedAt:at,approvedBy:actor,referenceKey:key,validFrom:ddt.date,sourceSha,
      match:packagingKey(ddt),categoryKey,sourceBomHash:bomSignature(nextBom),backupPath:backup.path};
    const result=packagingPlan(ddt,context,{...cfg,uncodedPackaging:rule},proof);
    assert(result?.ok,result?.reason||'No matching service');
    assert.deepEqual(result.allocations.map(a=>[a.code,a.qty]),expected);
    assert.deepEqual(result.movements.map(m=>[m.data.code,m.data.qty]),expected);
    assert(result.movements.every(m=>m.collection==='inventoryMovements'&&m.data.warehouse==='cerea'&&
      m.data.daneaDdtKey===key&&m.data.type==='OUT'&&m.data.uom==='pz'));
    const expectations=[[bag,3800],[box,7814]].map(([code,quantity])=>({ledger:'inventoryMovements',code,quantity,warehouse:'cerea',scope:'warehouse'}));
    for (const e of expectations) {
      const balance=context.inventoryMovements.filter(x=>norm(x.code)===norm(e.code)&&x.warehouse===e.warehouse)
        .reduce((n,x)=>n+(x.type==='OUT'?-x.qty:x.qty),0);
      assert.equal(balance,e.quantity);
    }
    const summary={key,repairId,sourceSha,categoryKey,sourceBomHash:rule.sourceBomHash,originalOperationId:operation,
      expectedXmlHash:expectedHash,restockId:restock.id,previousRevision:protocol.revision,backupPath:backup.path,
      movementIds:mids,quantities:Object.fromEntries(expected),originalCompletionRetained:true};
    if(!apply)return {...summary,dryRun:true,stockWrites:0};
    const evidence={id:repairId,at,sourceSha,reason:approval};
    const extra={movementIds:mids,consumptionPolicies:result.consumptionPolicies,packaging:result.packaging,reconciliations:[evidence]};
    const writes=[
      set(backup,{key,sourceSha,approval,previousCategory:cat,previousCompleted:prior,previousOperation:operationData,
        previousState:s,previousRule:null,createdAt:stamp()}),
      set(category,{bom:nextBom,updatedAt:stamp(),updatedBy:actor},true),
      set(store.control,{uncodedPackaging:rule},true),
      ...result.movements.map((m,i)=>set(moveRefs[i],{...m.data,operationId:operation,reconciliationId:repairId,
        createdAt:stamp(),createdBy:actor,note:'Integrazione scarico confezionamento DDT 1591 del 14/12/2026'})),
      set(done,{...extra,autoDischarge:true,allocations:result.allocations},true),
      set(op,extra,true),
      set(state,{reconciliationId:repairId,updatedAt:stamp()},true),
      set(receipt,{...summary,approval,actor,createdAt:stamp()})
    ];
    await applyGuarded(tx,store.db,writes,expectations);
    return {...summary,dryRun:false,stockWrites:2};
  },apply?{}:{readOnly:true});
}
