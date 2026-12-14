import {randomUUID} from 'node:crypto';
import {FieldValue} from 'firebase-admin/firestore';
import {loadSource} from './source.mjs';
import {parseEasyfattXml} from './legacy-parser.mjs';
import {PROTOCOL} from './stock-admin.mjs';
import {configureExactProducts} from './catalog-store.mjs';
const stamp=()=>FieldValue.serverTimestamp();
export async function acquireLease(store,now=Date.now()){
  const ref=store.col('hubDdtAutomation').doc('lease'),token=randomUUID();
  const acquired=await store.db.runTransaction(async tx=>{
    const old=(await tx.get(ref)).data();if(old?.expiresAtMs>now)return false;
    tx.set(ref,{token,expiresAtMs:now+15*60*1000,startedAt:stamp()});return true;
  });
  if(!acquired)return null;
  return {
    async check(tx){const current=(await tx.get(ref)).data();if(current?.token!==token||current.expiresAtMs<=Date.now())throw Error('Ciclo DDT superato: nessuna scrittura eseguita');},
    async release(){await store.db.runTransaction(async tx=>{if((await tx.get(ref)).data()?.token===token)tx.delete(ref);});}
  };
}
export function normalizeSource(body,snapshot){
  const documents=parseEasyfattXml(body.toString('utf8')),normalized=(snapshot.documents||[]).filter(d=>d.type==='D'),identity=new Map();
  for(const d of normalized){const key=`${d.number}__${d.date}`;if(identity.has(key))throw Error('Numerazione DDT ambigua');identity.set(key,d);}
  if(!documents.length||documents.length!==normalized.length)throw Error('Copertura DDT non coerente');
  for(const d of documents){const n=identity.get(d.key);if(!n||n.warehouse!==d.warehouse)throw Error('Identità DDT non coerente');d.sourceId=n.id;}
  return documents;
}
export async function synchronize(store,bucket,{readSource=loadSource}={}){
  const config=await store.configuration();if(!config.importEnabled)return {ok:true,active:false};
  const lease=await acquireLease(store);if(!lease)return {ok:true,alreadyRunning:true};
  try{
    const {body,meta,snapshot}=await readSource(bucket),source={sha256:meta.sha256,generation:meta.generation,exportedAt:meta.modifiedTime};
    if(config.source?.generation&&BigInt(source.generation)<BigInt(config.source.generation))throw Error('Copia Danea superata: importazione annullata');
    if(config.source?.exportedAt&&Date.parse(source.exportedAt)<Date.parse(config.source.exportedAt))throw Error('Data lettura Danea precedente alla copia già verificata');
    let imported=null,documents;
    // The legacy XML hash excludes the customer. Recheck the current source
    // when an approved blank-code match is actually considered.
    const currentDocuments=()=>documents??=normalizeSource(body,snapshot);
    const sourceProof=key=>({generation:source.generation,sha256:source.sha256,
      document:currentDocuments().find(d=>d.key===key)});
    if(config.source?.sha256!==source.sha256||!config.baselineImported)imported=await store.importDocuments(currentDocuments(),source,{lease});
    else await store.recordSource(source,{},lease); // Fresh export time advances even when the XML bytes did not change.
    const latest=await store.configuration();let completed=0,blocked=0;
    if(latest.autoEnabled&&latest.stockSafetyValidated&&latest.workerOwnsDdt){
      const p=(await store.db.doc(PROTOCOL).get()).data();
      if(!p?.enabled||p.version!==1||!p.ready)throw Error('Protezione condivisa inventario non attiva');
      const states=await store.col('hubDdtState').where('status','in',['pending','blocked']).get();
      const list=states.docs.map(x=>x.data()).sort((a,b)=>(a.status==='pending'?0:1)-(b.status==='pending'?0:1)||(a.lastAttemptAt?.toMillis?.()||0)-(b.lastAttemptAt?.toMillis?.()||0)||String(a.key).localeCompare(String(b.key)));
      for(const s of list.filter(x=>x.status==='pending'||Date.now()-(x.lastAttemptAt?.toMillis?.()||0)>=5*60*1000||x.retryRevision!==p.revision).slice(0,20)){
        try{await configureExactProducts(store,s.key,{lease});const result=await store.complete(s.key,{automatic:true,sourceProof});if(result.ok)completed++;else blocked++;}
        catch(error){
          if(error.code!=null)throw error;
          await store.db.runTransaction(async tx=>{await lease.check(tx);tx.set(store.col('hubDdtState').doc(encodeURIComponent(s.key)),{key:s.key,status:'review',reason:'Scarico da verificare: '+String(error.message).slice(0,200),lastAttemptAt:stamp(),updatedAt:stamp()},{merge:true});});
          blocked++;
        }
      }
    }
    await store.db.runTransaction(async tx=>{await lease.check(tx);tx.set(store.control,{lastCheckedAt:stamp(),lastError:null,lastCycle:{completed,blocked}},{merge:true});});
    return {ok:true,imported,completed,blocked};
  }catch(error){
    await store.db.runTransaction(async tx=>{await lease.check(tx);tx.set(store.control,{lastError:String(error.message).slice(0,250),lastCheckedAt:stamp()},{merge:true});}).catch(()=>{});
    throw error;
  }finally{await lease.release();}
}
