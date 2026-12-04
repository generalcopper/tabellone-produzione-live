import {FieldValue} from 'firebase-admin/firestore';
import {digest,plan} from './planner.mjs';
const stamp=()=>FieldValue.serverTimestamp();
export const collectionNames=['finishedProducts','finishedProductCategories','products','categories','inventoryMovements','finishedInventoryMovements'];
export class HubStore{
  constructor(db){this.db=db;this.org=db.doc('orgs/generalcopper');this.control=this.org.collection('hubDdtAutomation').doc('main');}
  col(name){return this.org.collection(name);}
  async configuration(){return (await this.control.get()).data()||{};}
  async importDocuments(documents,source,{dryRun=false}={}){
    const config=await this.configuration();if(!dryRun&&!config.importEnabled)throw Error('Importazione non attiva');
    const seen=new Set();for(const d of documents){if(seen.has(d.key))throw Error('Identità DDT ambigua');seen.add(d.key);}
    const [cached,completed]=await Promise.all([this.col('daneaDdts').get(),this.col('daneaDdtCompleted').get()]);
    const cache=new Map(cached.docs.map(x=>[x.data().key,x.data()])),done=new Map(completed.docs.map(x=>[x.data().key,x.data()]));
    const summary={total:documents.length,new:0,unchanged:0,changed:0,absent:0};
    for(const d of documents){
      const old=cache.get(d.key),history=done.get(d.key),same=old?.xmlHash===d.hash;
      if(same)summary.unchanged++;else if(old)summary.changed++;else summary.new++;
      if(dryRun)continue;
      await this.db.runTransaction(async tx=>{
        const ref=this.col('daneaDdts').doc(encodeURIComponent(d.key)),state=this.col('hubDdtState').doc(encodeURIComponent(d.key)),doneRef=this.col('daneaDdtCompleted').doc(encodeURIComponent(d.key));
        const [c,h,e]=await tx.getAll(ref,doneRef,state),prev=c.data(),complete=h.data(),exception=e.data();
        if(prev?.xmlHash!==d.hash){
          tx.set(ref,{...d,xmlHash:d.hash,rowsCount:d.rows.length,rev:(prev?.rev||0)+1,syncState:prev?'updated':'new',source:'DaneaReadOnly',sourceId:d.sourceId,updatedAt:stamp(),lastSeenAt:stamp(),...(prev?{}:{createdAt:stamp()})},{merge:true});
        }
        let status=complete?'completed':'pending',reason='';
        if(complete&&complete.xmlHash!==d.hash){status='review';reason='Documento già lavorato modificato alla fonte';}
        else if(exception?.status==='reopened'){status='review';reason='Documento riaperto manualmente';}
        else if(!prev&&!complete&&!config.baselineImported){status='review';reason='Documento precedente al passaggio: verifica scarico';}
        const content={key:d.key,status,reason,xmlHash:d.hash,sourceId:d.sourceId};
        if(digest(content)!==exception?.contentHash)tx.set(state,{...content,contentHash:digest(content),updatedAt:stamp()},{merge:true});
      });
    }
    for(const [key,old]of cache){if(seen.has(key))continue;summary.absent++;
      if(!dryRun)await this.col('hubDdtState').doc(encodeURIComponent(key)).set({key,status:'review',reason:'Documento storico assente dalla copia attuale; movimenti conservati',updatedAt:stamp()},{merge:true});
    }
    if(!dryRun)await this.control.set({baselineImported:true,source,importSummary:summary,lastImportedAt:stamp(),lastError:null},{merge:true});
    return summary;
  }
  async complete(key,{actor='hub-ddt-service',discharge=true,skipNoCode=false,reviewed=false,expectedHash,automatic=false}={}){
    const id=encodeURIComponent(key),cacheRef=this.col('daneaDdts').doc(id),doneRef=this.col('daneaDdtCompleted').doc(id),stateRef=this.col('hubDdtState').doc(id);
    return this.db.runTransaction(async tx=>{
      const [configSnap,cache,done,state]=await tx.getAll(this.control,cacheRef,doneRef,stateRef),cfg=configSnap.data()||{};
      if(!cfg.importEnabled)throw Error('Servizio DDT non attivo');
      if(automatic&&(!cfg.autoEnabled||!cfg.stockSafetyValidated))return {ok:false,reason:'Scarico automatico sospeso'};
      if(done.exists)return {ok:true,alreadyCompleted:true};
      if(!cache.exists)throw Error('DDT non trovato');
      const ddt=cache.data();
      if(expectedHash&&expectedHash!==ddt.xmlHash)throw Error('DDT aggiornato: riaprire il dettaglio');
      if(state.data()?.status==='review'&&!reviewed)return {ok:false,reason:state.data().reason};
      if(!cfg.source?.exportedAt||Date.now()-Date.parse(cfg.source.exportedAt)>90*60*1000)return {ok:false,reason:'Lettura Danea non recente'};
      const context={};
      // Server transaction queries include ledger reads in the commit boundary.
      // This does not fix a pre-existing client that submits a stale manual quantity later.
      for(const name of collectionNames){const snap=await tx.get(this.col(name));context[name]=snap.docs.map(x=>({id:x.id,...x.data()}));}
      const result=plan(ddt,context,{discharge,skipNoCode});
      if(!result.ok){tx.set(stateRef,{key,status:'blocked',reason:result.reason,code:result.code||'',required:result.required??null,available:result.available??null,updatedAt:stamp()},{merge:true});return result;}
      const operation=digest([key,ddt.xmlHash,'complete-v1']),movementIds=[],finishedMovementIds=[];
      result.movements.forEach((mv,i)=>{const mid='ddt_'+digest([operation,i]);tx.create(this.col(mv.collection).doc(mid),{...mv.data,operationId:operation,createdAt:stamp(),createdBy:actor});(mv.collection==='inventoryMovements'?movementIds:finishedMovementIds).push(mid);});
      const {hash,...fields}=ddt;
      tx.create(doneRef,{...fields,xmlHash:ddt.xmlHash,allocations:result.allocations,finishedAllocations:result.finishedAllocations,movementIds,finishedMovementIds,autoDischarge:result.autoDischarge,operationId:operation,createdAt:stamp(),createdBy:actor});
      tx.create(this.col('hubDdtOperations').doc(operation),{key,xmlHash:ddt.xmlHash,action:'complete',movementIds,finishedMovementIds,actor,createdAt:stamp()});
      tx.set(stateRef,{key,status:'completed',reason:'',updatedAt:stamp()},{merge:true});
      tx.set(this.control,{lastCompletedAt:stamp()},{merge:true});
      return {ok:true,movements:result.movements.length};
    });
  }
  async reopen(key,{actor,expectedHash}={}){
    const id=encodeURIComponent(key),ref=this.col('daneaDdtCompleted').doc(id);
    return this.db.runTransaction(async tx=>{
      const old=await tx.get(ref);if(!old.exists)return {ok:true,alreadyOpen:true};const data=old.data();
      if(expectedHash!==data.xmlHash)throw Error('Revisione del completato cambiata');
      const refs=[...(data.movementIds||[]).map(id=>this.col('inventoryMovements').doc(id)),...(data.finishedMovementIds||[]).map(id=>this.col('finishedInventoryMovements').doc(id))];
      if(refs.length>440)throw Error('Documento troppo ampio: verifica assistita necessaria');
      const snaps=refs.length?await tx.getAll(...refs):[];
      if(snaps.some(x=>!x.exists||x.data().daneaDdtKey!==key||x.data().source!=='DaneaXML'))throw Error('Riferimenti storici incompleti: nessun movimento modificato');
      const op=this.col('hubDdtOperations').doc();tx.create(op,{key,action:'reopen',previous:data,movements:snaps.map(x=>({path:x.ref.path,data:x.data()})),actor,createdAt:stamp()});
      refs.forEach(r=>tx.delete(r));tx.delete(ref);tx.set(this.col('hubDdtState').doc(id),{key,status:'reopened',reason:'Riaperto manualmente; scarico automatico escluso',updatedAt:stamp()});
      return {ok:true};
    });
  }
}
