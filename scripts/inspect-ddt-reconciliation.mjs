/* Read-only forensic comparison of the previously identified historical anomalies. */
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {deleteApp} from 'firebase-admin/app';
import {openDdtAdminSession} from './ddt-admin-session.mjs';
const {app,db}=openDdtAdminSession(),org=db.doc('orgs/generalcopper'),out='ddt-reconciliation-proof';
const hash=s=>createHash('sha256').update(String(s??'')).digest('hex').slice(0,12);
const stamp=x=>x?.toDate?.().toISOString()||x||null;
const clean=m=>({id:m.id,code:m.code,qty:m.qty,type:m.type,warehouse:m.warehouse||'',uom:m.uom||'',owner:hash(m.customer||m.supplierName||m.supplier||''),source:m.source,date:m.date,docType:m.docType,docNum:m.docNum,createdAt:stamp(m.createdAt),updatedAt:stamp(m.updatedAt),actor:hash(m.createdBy),daneaDdtKey:m.daneaDdtKey,operationId:m.operationId,note:m.note,reversesMovementId:m.reversesMovementId});
try{
 await fs.mkdir(out,{recursive:true});
 const prior=JSON.parse(await fs.readFile('ddt-piece-proof/historical-rules-audit.json','utf8')),keys=prior.ledgerDetails.map(d=>d.key);
 const data={};for(const name of ['daneaDdtCompleted','inventoryMovements','finishedInventoryMovements','products','hubStockBalances'])data[name]=(await org.collection(name).get()).docs.map(d=>({id:d.id,...d.data()}));
 const all=[...data.inventoryMovements,...data.finishedInventoryMovements],byId=new Map(all.map(m=>[m.id,m]));
 const documents=[];
 for(const key of keys){
  const d=data.daneaDdtCompleted.find(d=>d.key===key);if(!d){documents.push({key,missingCompleted:true});continue;}
  const ids=[...(d.movementIds||[]),...(d.finishedMovementIds||[])],linked=all.filter(m=>m.daneaDdtKey===key);
  const state=(await org.collection('hubDdtState').doc(key).get()).data();
  documents.push({key,autoDischarge:d.autoDischarge,createdAt:stamp(d.createdAt),updatedAt:stamp(d.updatedAt),actor:hash(d.createdBy),warehouse:d.warehouse,rows:d.rows.map(r=>({code:r.code,qty:r.qty,uom:r.uom})),allocations:d.allocations,finishedAllocations:d.finishedAllocations,missingIds:ids.filter(id=>!byId.has(id)),linked:linked.map(m=>({...clean(m),listed:ids.includes(m.id),otherReferences:data.daneaDdtCompleted.filter(other=>other.key!==key&&[...(other.movementIds||[]),...(other.finishedMovementIds||[])].includes(m.id)).map(x=>x.key)})),state:state?{status:state.status,reason:state.reason,historyIssue:state.historyIssue}:null});
 }
 const relatedCodes=new Set(['scat.560x370x26','41790401','ep3 spray','ep3tappo']);
 const relatedProducts=data.products.filter(p=>relatedCodes.has(String(p.code||'').toLowerCase())).map(p=>({id:p.id,code:p.code,name:p.name,category:p.category,uom:p.uom,alias:p.alias,aliases:p.aliases,createdAt:stamp(p.createdAt),updatedAt:stamp(p.updatedAt)}));
 const relatedMovements=all.filter(m=>relatedCodes.has(String(m.code||'').toLowerCase())).map(clean);
 const collections=(await org.listCollections()).map(c=>c.id).sort();
 const rootCollections=(await db.listCollections()).map(c=>c.id).filter(c=>/audit|backup|history|trash|archive/i.test(c));
 const report={at:new Date().toISOString(),collections,rootCollections,documents,relatedProducts,relatedMovements};
 await fs.writeFile(out+'/inspection.json',JSON.stringify(report,null,2));
 console.log(JSON.stringify({at:report.at,collections,rootCollections,relatedProducts,documents:documents.map(d=>({key:d.key,missingIds:d.missingIds,linked:d.linked?.length,extras:d.linked?.filter(m=>!m.listed),state:d.state})),relatedMovements:relatedMovements.length}));
}finally{await db.terminate();await deleteApp(app);}
