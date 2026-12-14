import {FieldValue} from 'firebase-admin/firestore';
import {digest,plan} from './planner.mjs';
import {packagingKey,packagingPlan} from './uncoded-packaging.mjs';
import {blockedDetails,failureSignature} from './consumption-policy.mjs';
import {applyGuarded,assertProtocol,loadPlanningContext} from './stock-admin.mjs';
const stamp=()=>FieldValue.serverTimestamp();
// Owner-approved legacy anomalies are acknowledged without rewriting any stock.
// The acknowledgement applies only to the exact cached/completed source pair.
export function acceptedHistory(state,key,sourceHash,completed,{absent=false}={}){
  const a=state?.historyAcknowledgement;
  return !!(completed && state?.status==='historical' && a?.version===1 && a.approval==='owner-2026-12-07'
    && a.key===key && /^.+__2026-\d\d-\d\d$/.test(key) && key.slice(-10)<'2026-12-04'
    && a.sourceAbsent===absent && typeof sourceHash==='string' && a.sourceHash===sourceHash
    && typeof completed.xmlHash==='string' && a.completedHash===completed.xmlHash);
}
export const collectionNames=['finishedProducts','finishedProductCategories','products','categories','inventoryMovements','finishedInventoryMovements'];
const set=(ref,data,merge=false)=>({kind:'set',ref,data,...(merge?{options:{merge:true}}:{})});
export function sourceRecent(source,now=Date.now()){
  const time=Date.parse(source?.exportedAt);return Number.isFinite(time)&&time<=now+300000&&now-time<=90*60*1000;
}
export class HubStore{
  constructor(db){this.db=db;this.org=db.doc('orgs/generalcopper');this.control=this.org.collection('hubDdtAutomation').doc('main');}
  col(name){return this.org.collection(name);}
  async configuration(){return (await this.control.get()).data()||{};}
  async importDocuments(documents,source,{dryRun=false,lease}={}){
    const config=await this.configuration();if(!dryRun&&!config.importEnabled)throw Error('Importazione non attiva');
    const seen=new Set();for(const d of documents){if(seen.has(d.key))throw Error('Identità DDT ambigua');seen.add(d.key);}
    const [cached,completed,states]=await Promise.all([this.col('daneaDdts').get(),this.col('daneaDdtCompleted').get(),this.col('hubDdtState').get()]);
    const cache=new Map(cached.docs.map(x=>[x.data().key,x.data()])),done=new Map(completed.docs.map(x=>[x.data().key,x.data()])),currentStates=new Map(states.docs.map(x=>[x.data().key,x.data()]));
    const summary={total:documents.length,new:0,unchanged:0,changed:0,absent:0};
    for(const d of documents){
      const old=cache.get(d.key),history=done.get(d.key),previousState=currentStates.get(d.key),same=old?.xmlHash===d.hash;
      if(same)summary.unchanged++;else if(old)summary.changed++;else summary.new++;
      if(dryRun)continue;
      if(same&&previousState&&(acceptedHistory(previousState,d.key,d.hash,history)||
        (previousState.status!=='historical'&&(!history||history.xmlHash===d.hash||previousState.status==='review'))))continue;
      await this.db.runTransaction(async tx=>{
        if(lease)await lease.check(tx);
        const ref=this.col('daneaDdts').doc(encodeURIComponent(d.key)),state=this.col('hubDdtState').doc(encodeURIComponent(d.key)),doneRef=this.col('daneaDdtCompleted').doc(encodeURIComponent(d.key));
        const [c,h,e]=await tx.getAll(ref,doneRef,state),prev=c.data(),complete=h.data(),exception=e.data();
        if(prev?.xmlHash!==d.hash){
          tx.set(ref,{...d,xmlHash:d.hash,rowsCount:d.rows.length,rev:(prev?.rev||0)+1,syncState:prev?'updated':'new',source:'DaneaReadOnly',sourceId:d.sourceId||'',updatedAt:stamp(),lastSeenAt:stamp(),...(prev?{}:{createdAt:stamp()})},{merge:true});
        }
        let status=complete?'completed':'pending',reason='';
        if(acceptedHistory(exception,d.key,d.hash,complete)){status='historical';}
        else if(exception?.status==='historical'){status='review';reason='Documento modificato dopo il riconoscimento storico. Movimenti conservati';}
        else if(complete&&complete.xmlHash!==d.hash){status='review';reason='Documento già lavorato modificato alla fonte. Scarico precedente conservato';}
        else if(exception?.historyIssue){status='review';reason=exception.historyIssue;}
        else if(exception?.status==='reopened'){status='review';reason='Documento riaperto manualmente';}
        else if(!prev&&!complete&&(!config.baselineImported||(config.cutoverDate&&d.date<config.cutoverDate))){status='review';reason='Documento precedente al passaggio: verifica scarico';}
        else if(same&&exception?.status==='blocked'){status='blocked';reason=exception.reason||'';}
        const content={key:d.key,status,reason,xmlHash:d.hash,sourceId:d.sourceId||''};
        if(digest(content)!==exception?.contentHash)tx.set(state,{...content,contentHash:digest(content),updatedAt:stamp()},{merge:true});
      });
    }
    for(const [key]of cache){if(seen.has(key))continue;summary.absent++;
      if(!dryRun)await this.db.runTransaction(async tx=>{
        if(lease)await lease.check(tx);
        const state=this.col('hubDdtState').doc(encodeURIComponent(key));
        const [s,c,h]=await tx.getAll(state,this.col('daneaDdts').doc(encodeURIComponent(key)),this.col('daneaDdtCompleted').doc(encodeURIComponent(key)));
        if(acceptedHistory(s.data(),key,c.data()?.xmlHash,h.data(),{absent:true}))return;
        const reason='Documento storico assente dalla copia attuale; movimenti conservati';
        if(s.data()?.status!=='review'||s.data()?.reason!==reason)tx.set(state,{key,status:'review',reason,updatedAt:stamp()},{merge:true});
      });
    }
    if(!dryRun)await this.recordSource(source,{baselineImported:true,importSummary:summary,lastImportedAt:stamp()},lease);
    return summary;
  }
  async recordSource(source,extra={},lease){
    if(!sourceRecent(source))throw Error('Lettura Danea non recente');
    return this.db.runTransaction(async tx=>{
      if(lease)await lease.check(tx);
      const cfg=(await tx.get(this.control)).data()||{};
      if(cfg.source?.generation&&BigInt(source.generation)<BigInt(cfg.source.generation))throw Error('Copia Danea superata: importazione annullata');
      tx.set(this.control,{...extra,source,lastError:null},{merge:true});
    });
  }
  async complete(key,{actor='hub-ddt-service',discharge=true,skipNoCode=false,reviewed=false,expectedHash,automatic=false,sourceProof}={}){
    const id=encodeURIComponent(key),cacheRef=this.col('daneaDdts').doc(id),doneRef=this.col('daneaDdtCompleted').doc(id),stateRef=this.col('hubDdtState').doc(id);
    return this.db.runTransaction(async tx=>{
      const [configSnap,cache,done,state]=await tx.getAll(this.control,cacheRef,doneRef,stateRef),cfg=configSnap.data()||{};
      if(!cfg.importEnabled||!cfg.workerOwnsDdt)throw Error('Servizio DDT non attivo');
      if(automatic&&(!cfg.autoEnabled||!cfg.stockSafetyValidated))return {ok:false,reason:'Scarico automatico sospeso'};
      if(done.exists)return {ok:true,alreadyCompleted:true};
      if(state.data()?.historyAcknowledgement)return {ok:false,reason:'DDT storico riconosciuto: nuovo scarico escluso'};
      if(!cache.exists)throw Error('DDT non trovato');
      const protocol=await assertProtocol(tx,this.db);
      const ddt=cache.data();
      if(expectedHash&&expectedHash!==ddt.xmlHash)throw Error('DDT aggiornato: riaprire il dettaglio');
      if(['review','reopened'].includes(state.data()?.status)&&(!reviewed||automatic))return {ok:false,reason:state.data().reason||'Verifica manuale necessaria'};
      if(!sourceRecent(cfg.source))return {ok:false,reason:'Lettura Danea non recente: scarico sospeso'};
      const context=await loadPlanningContext(tx,this.db,this.org);
      const eligible=automatic && discharge && !skipNoCode && cfg.uncodedPackaging?.enabled===true &&
        ['pending','blocked'].includes(state.data()?.status) && state.data().xmlHash===ddt.xmlHash &&
        state.data().sourceId===ddt.sourceId && packagingKey(ddt)===cfg.uncodedPackaging.match;
      const matched=eligible?packagingPlan(ddt,context,cfg,sourceProof?.(key)):null;
      const result=matched??plan(ddt,context,{discharge,skipNoCode});
      const packaging=result.packaging?{packaging:result.packaging}:{};
      if(!result.ok){
        const signature=failureSignature(ddt,result,context,protocol.revision);
        if(state.data()?.status!=='blocked'||state.data()?.failureSignature!==signature)tx.set(stateRef,{key,status:'blocked',reason:result.reason,code:result.code||'',required:result.required??null,available:result.available??null,diagnostic:blockedDetails(result,ddt),failureSignature:signature,retryRevision:protocol.revision,lastAttemptAt:stamp(),updatedAt:stamp()},{merge:true});
        return result;
      }
      const sequence=Number(state.data()?.completionSequence||0),operation=digest([key,ddt.xmlHash,'complete-v2',sequence]);
      const movementIds=[],finishedMovementIds=[],writes=[];
      result.movements.forEach((mv,i)=>{const mid='ddt_'+digest([operation,i]);writes.push(set(this.col(mv.collection).doc(mid),{...mv.data,operationId:operation,createdAt:stamp(),createdBy:actor}));(mv.collection==='inventoryMovements'?movementIds:finishedMovementIds).push(mid);});
      const opRef=this.col('hubDdtOperations').doc(operation),prior=await tx.getAll(opRef,...writes.map(x=>x.ref));
      if(prior.some(s=>s.exists))throw Error('Riferimenti di scarico già presenti: verifica necessaria, nessun movimento riscritto');
      const {hash,...fields}=ddt;
      writes.push(set(doneRef,{...fields,xmlHash:ddt.xmlHash,allocations:result.allocations,finishedAllocations:result.finishedAllocations,movementIds,finishedMovementIds,autoDischarge:result.autoDischarge,...packaging,...(result.consumptionPolicies?{consumptionPolicies:result.consumptionPolicies}:{}),operationId:operation,createdAt:stamp(),createdBy:actor}));
      writes.push(set(opRef,{key,xmlHash:ddt.xmlHash,action:'complete',...packaging,...(result.consumptionPolicies?{consumptionPolicies:result.consumptionPolicies}:{}),movementIds,finishedMovementIds,actor,createdAt:stamp()}));
      writes.push(set(stateRef,{key,status:'completed',reason:'',code:'',required:null,available:null,diagnostic:null,failureSignature:null,completionSequence:sequence+1,lastAttemptAt:stamp(),updatedAt:stamp()},true));
      writes.push(set(this.control,{lastCompletedAt:stamp()},true));
      await applyGuarded(tx,this.db,writes);
      return {ok:true,movements:result.movements.length};
    });
  }
  async reopen(key,{actor,expectedHash}={}){
    const id=encodeURIComponent(key),ref=this.col('daneaDdtCompleted').doc(id),op=this.col('hubDdtOperations').doc();
    return this.db.runTransaction(async tx=>{
      await assertProtocol(tx,this.db);
      const state=await tx.get(this.col('hubDdtState').doc(encodeURIComponent(key)));
      if(state.data()?.historyAcknowledgement)throw Error('DDT storico riconosciuto: movimenti conservati');
      const old=await tx.get(ref);if(!old.exists)return {ok:true,alreadyOpen:true};const data=old.data();
      if(expectedHash!==data.xmlHash)throw Error('Revisione del completato cambiata');
      const refs=[...(data.movementIds||[]).map(id=>this.col('inventoryMovements').doc(id)),...(data.finishedMovementIds||[]).map(id=>this.col('finishedInventoryMovements').doc(id))];
      if(refs.length>150||new Set(refs.map(x=>x.path)).size!==refs.length)throw Error('Riferimenti scarico da verificare');
      const snaps=refs.length?await tx.getAll(...refs):[];
      if(snaps.some(x=>!x.exists||x.data().daneaDdtKey!==key||x.data().source!=='DaneaXML'))throw Error('Riferimenti storici incompleti: nessun movimento modificato');
      const writes=[set(op,{key,action:'reopen',previous:data,movements:snaps.map(x=>({path:x.ref.path,data:x.data()})),actor,createdAt:stamp()}),...refs.map(ref=>({kind:'delete',ref})),{kind:'delete',ref},set(this.col('hubDdtState').doc(id),{key,status:'reopened',reason:'Riaperto manualmente; scarico automatico escluso',updatedAt:stamp()},true)];
      await applyGuarded(tx,this.db,writes);return {ok:true};
    });
  }
}
