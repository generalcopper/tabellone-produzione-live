import {FieldValue} from 'firebase-admin/firestore';
import {exactCatalogMatches,matchedProduct} from './catalog-match.mjs';
import {digest} from './planner.mjs';
import {sourceRecent} from './store.mjs';
const stamp=()=>FieldValue.serverTimestamp();
export async function configureExactProducts(store,key,{lease}={}){
 return store.db.runTransaction(async tx=>{
  if(lease)await lease.check(tx);
  const [control,cache,done,state]=await tx.getAll(store.control,store.col('daneaDdts').doc(encodeURIComponent(key)),store.col('daneaDdtCompleted').doc(encodeURIComponent(key)),store.col('hubDdtState').doc(encodeURIComponent(key)));
  const cfg=control.data(),setting=cfg?.catalogAutoMatch;
  if(!cfg?.importEnabled||!cfg.autoEnabled||!cfg.stockSafetyValidated||!cfg.workerOwnsDdt||setting?.enabled!==true||setting.version!==1||setting.mode!=='exact-description-unit'||!setting.sourceSha||!sourceRecent(cfg.source)||!cache.exists||done.exists||!['pending','blocked'].includes(state.data()?.status)||state.data()?.historyAcknowledgement)return {configured:0};
  if(state.data().status==='blocked'&&state.data().reason!=='Prodotto finito da configurare')return {configured:0};
  const context={};for(const col of ['finishedProducts','finishedProductCategories','products']){const snap=await tx.get(store.col(col));context[col]=snap.docs.map(d=>({id:d.id,...d.data()}));}
  const {matches,unmatched}=exactCatalogMatches(cache.data(),context);if(!matches.length)return {configured:0,unmatched};
  const at=new Date().toISOString();
  for(const match of matches){
   const id='ddt_'+digest(match.code.trim().toLowerCase()).slice(0,40),product=matchedProduct(match,{at,sourceSha:setting.sourceSha});
   delete product.ddtConsumption.backup;
   tx.create(store.col('finishedProducts').doc(id),{...product,createdAt:stamp(),updatedAt:stamp(),createdBy:'hub-ddt-service',updatedBy:'hub-ddt-service'});
   tx.create(store.col('hubDdtCatalogMatches').doc(id),{version:1,key,xmlHash:match.xmlHash,code:match.code,productId:id,categoryKey:match.categoryKey,referenceProductIds:match.referenceIds,referenceCodes:match.referenceCodes,definitionHash:match.definitionHash,descriptionHash:match.descriptionHash,sourceSha:setting.sourceSha,mode:'exact-description-unit',createdAt:stamp()});
  }
  tx.set(store.control,{lastCatalogMatchAt:stamp(),lastCatalogMatch:{key,codes:matches.map(m=>m.code)}},{merge:true});
  return {configured:matches.length,unmatched};
 });
}
