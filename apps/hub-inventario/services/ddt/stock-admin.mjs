import {FieldValue} from 'firebase-admin/firestore';
import {createGuardedFirestore} from './stock-adapter.mjs';
import {PROTOCOL,BALANCES,LEDGERS} from './stock-core.mjs';
export {PROTOCOL,BALANCES};
const native={allowDaneaWrites:true,doc:(db,path)=>db.doc(path),serverTimestamp:()=>FieldValue.serverTimestamp(),writeBatch:db=>db.batch(),runTransaction:(db,fn,opts)=>db.runTransaction(fn,opts)};
export const {applyGuarded}=createGuardedFirestore(native);
export async function assertProtocol(tx,db){
  const snap=await tx.get(db.doc(PROTOCOL)),p=snap.data();
  if(!p?.enabled||p.ready!==true||p.version!==1)throw Error('Scarico sospeso: verifica condivisa delle giacenze non attiva');
  return p;
}
export async function loadPlanningContext(tx,db,org){
  const context={};
  for(const name of ['finishedProducts','finishedProductCategories','products','categories']){
    const snap=await tx.get(org.collection(name));context[name]=snap.docs.map(x=>({id:x.id,...x.data()}));
  }
  for(const name of LEDGERS)context[name]=[];
  const balances=await tx.get(db.collection(BALANCES));
  for(const doc of balances.docs){
    const b=doc.data();if(b.scope!=='owner'||!LEDGERS.has(b.ledger))continue;
    if(!Number.isSafeInteger(b.quantityMilli))throw Error('Giacenza non verificata: scarico sospeso');
    context[b.ledger].push({code:b.code,warehouse:b.warehouse,customer:b.customer||'',qty:Math.abs(b.quantityMilli)/1000,type:b.quantityMilli<0?'OUT':'IN'});
  }
  return context;
}
