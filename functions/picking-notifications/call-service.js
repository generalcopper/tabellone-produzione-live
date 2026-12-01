'use strict';
const {randomUUID}=require('node:crypto');
const {Timestamp:T,FieldValue:F}=require('firebase-admin/firestore');
const c=require('./core'),p=require('./call-policy');
const WA='pickingWhatsAppRecipients',DIR=['powderUsers','amzInventoryDirectory','payrollDirectory'];
const error=(status,message)=>Object.assign(Error(message),{status});
const validId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(x);
function createCallService({db,auth,clock=Date.now}){
 async function account(uid){
  let user;try{user=await auth.getUser(uid);}catch(e){if(e.code==='auth/user-not-found')return null;throw e;}
  const refs=DIR.flatMap(name=>[db.doc(name+'/'+uid),...(c.validEmail(user.email)?[db.doc(name+'/'+c.email(user.email))]:[])]);
  const snaps=await db.getAll(...refs),directory=snaps.filter(x=>x.exists).map(x=>({id:x.id,data:x.data()}));
  return {user,refs,directory};
 }
 function eligible(a,r,contact,directory=a?.directory){
  return !!a&&r?.enabled===true&&c.accessFor(a.user,directory).member&&a.user.emailVerified===true&&
   !!a.user.metadata?.lastSignInTime&&r.accountEmail===c.email(a.user.email)&&
   contact?.accountEmail===c.email(a.user.email)&&!!c.notificationPhone(contact?.phone);
 }
 async function pending(reader=db){
  const logs=db.collection('amzInventory/concamarise/logs');
  const snapshots=await Promise.all([
   reader.get?reader.get(logs.where('status','in',['RESERVED','PARTIAL_PICKED','PRENOTATO','IN_ATTESA_PICKING'])):null,
   reader.get?reader.get(logs.where('reservation.active','==',true)):null,
   reader.get?reader.get(logs.where('picking.managedByPicking','==',true).select('status','picking.flowPicked','kind')):null
  ]);
  const all=new Map();for(const snap of snapshots.slice(0,2))for(const d of snap.docs)all.set(d.id,d);
  const legacy=snapshots[2].docs.filter(d=>!all.has(d.id)&&!d.data().picking?.flowPicked&&!['PICKED','COMPLETED','CANCELLED','CANCELED','VOIDED'].includes(String(d.data().status||'').toUpperCase()));
  for(let i=0;i<legacy.length;i+=100){
   const full=await reader.getAll(...legacy.slice(i,i+100).map(d=>d.ref));
   for(const d of full)if(d.exists)all.set(d.id,d);
  }
  return [...all.values()].filter(d=>c.isFba(d.data())&&c.summarizeFba(d.data(),d.id)).length;
 }
 // Firestore and Transaction have different query entry points.
 const outside={get:q=>q.get(),getAll:(...refs)=>db.getAll(...refs)};
 async function poll(body){
  const now=clock(),ready=body.ready===true;
  const ref=db.doc(p.CONFIG);
  const cfg=(await ref.get()).data()||{};
  if(now-p.millis(cfg.heartbeatAt)>60000||cfg.state!==(ready?'READY':'ERROR'))await ref.set({
   state:ready?'READY':'ERROR',heartbeatAt:T.fromMillis(now),transport:'WHATSAPP_WEB',voice:'im_nicola',
   ...(!Object.hasOwn(cfg,'enabled')?{enabled:false}:{})
  },{merge:true});
  const tests=(await db.collection(p.TESTS).where('consumed','==',false).limit(10).get()).docs
   .filter(d=>d.data().uid===p.OWNER_UID&&p.millis(d.data().expiresAt)>now&&p.millis(d.data().notBefore)<=now)
   .map(d=>({kind:'TEST',requestId:d.id,uid:p.OWNER_UID}));
  const candidates=[];
  if(ready&&cfg.enabled===true&&p.rome(now).window&&(await pending(outside))>0){
   const selected=(await db.collection(p.RECIPIENTS).where('enabled','==',true).get()).docs;
   for(const r of selected){
    const [a,contact]=await Promise.all([account(r.id),db.doc(WA+'/'+r.id).get()]);
    if(eligible(a,r.data(),contact.data()))candidates.push({kind:'FBA',uid:r.id,revision:r.data().revision});
   }
  }
  return {enabled:cfg.enabled===true,candidates:ready?[...tests,...candidates]:[],serverTime:now};
 }
 async function target(body){
  if(!validId(body.uid))throw error(400,'Destinatario non valido.');
  const now=clock(),test=body.kind==='TEST';
  if(!test&&!p.rome(now).window)return {allowed:false};
  const [a,r,contact,cfg,testDoc]=await Promise.all([account(body.uid),db.doc(p.RECIPIENTS+'/'+body.uid).get(),db.doc(WA+'/'+body.uid).get(),db.doc(p.CONFIG).get(),
   test&&validId(body.requestId)?db.doc(p.TESTS+'/'+body.requestId).get():Promise.resolve(null)]);
  const x=testDoc?.data(),config=cfg.data()||{},selected=r.data()||{};
  const testOkay=test&&body.uid===p.OWNER_UID&&x?.uid===p.OWNER_UID&&x.consumed===false&&p.millis(x.expiresAt)>now&&p.millis(x.notBefore)<=now;
  const ok=eligible(a,testOkay?{...selected,enabled:true,accountEmail:c.email(a?.user?.email)}:selected,contact.data());
  if(!ok||config.state!=='READY'||now-p.millis(config.heartbeatAt)>180000||
    (test?!testOkay:config.enabled!==true))return {allowed:false};
  return {allowed:true,phone:contact.data().phone,contactRevision:contact.data().revision||0,revision:selected.revision||0};
 }
 async function begin(body){
  if(!validId(body.uid)||!Number.isInteger(body.contactRevision)||!Number.isInteger(body.revision)||
   !/^[a-f0-9]{64}$/.test(body.audioHash||''))throw error(400,'Richiesta chiamata non valida.');
  const now=clock(),test=body.kind==='TEST',a=await account(body.uid);
  if(!a)return {allowed:false};
  const day=p.rome(now),id=test?'test_'+p.hash(body.requestId||''):'fba_'+p.hash(day.date+':'+body.uid);
  if(test&&(!validId(body.requestId)||body.uid!==p.OWNER_UID))throw error(403,'Le prove sono riservate al titolare.');
  const nonce=randomUUID(),ref=db.doc(p.DELIVERIES+'/'+id),rRef=db.doc(p.RECIPIENTS+'/'+body.uid);
  return db.runTransaction(async tx=>{
   const [prior,r,contact,cfg,...directorySnaps]=await tx.getAll(ref,rRef,db.doc(WA+'/'+body.uid),db.doc(p.CONFIG),...a.refs);
   if(prior.exists)return {allowed:false,alreadyAttempted:true};
   const config=cfg.data()||{},selected=r.data()||{},w=contact.data()||{};
   const directory=directorySnaps.filter(s=>s.exists).map(s=>({id:s.id,data:s.data()}));
   let testRef,testData;
   if(test){testRef=db.doc(p.TESTS+'/'+body.requestId);testData=(await tx.get(testRef)).data();}
   const testOkay=test&&testData?.uid===p.OWNER_UID&&testData.consumed===false&&p.millis(testData.expiresAt)>clock()&&p.millis(testData.notBefore)<=clock();
   if(config.state!=='READY'||clock()-p.millis(config.heartbeatAt)>180000||(!test&&(config.enabled!==true||!p.rome(clock()).window))||
    (test&&!testOkay)||(selected.revision||0)!==body.revision||(w.revision||0)!==body.contactRevision||
    !eligible(a,testOkay?{...selected,enabled:true,accountEmail:c.email(a.user.email)}:selected,w,directory))return {allowed:false};
   if(!test&&(await pending(tx))===0)return {allowed:false,completed:true};
   const phoneRef=db.doc('pickingCallPhoneAttempts/'+p.hash((test?body.requestId:day.date)+':'+w.phone));
   if((await tx.get(phoneRef)).exists)return {allowed:false,alreadyAttempted:true};
   // Recheck the minute after the fresh source reads, before issuing the one-use grant.
   if(!test&&!p.rome(clock()).window)return {allowed:false};
   const startedAt=clock(),lastCall={id,kind:test?'TEST':'FBA',status:'DIALING',startedAt,answeredAt:0,endedAt:0,durationSeconds:0,playback:'UNKNOWN',sequence:0};
   tx.create(ref,{...lastCall,uid:body.uid,nonceHash:p.hash(nonce),revision:body.revision,contactRevision:body.contactRevision,
    audioHash:body.audioHash,createdAt:T.fromMillis(startedAt),grantExpiresAt:T.fromMillis(startedAt+5000)});
   tx.create(phoneRef,{id,createdAt:T.fromMillis(startedAt)});
   tx.set(rRef,{lastCall},{merge:true});
   if(test)tx.update(testRef,{consumed:true,consumedAt:T.fromMillis(startedAt),callId:id});
   return {allowed:true,id,nonce,phone:w.phone,expiresAt:startedAt+5000,kind:test?'TEST':'FBA'};
  });
 }
 async function result(body){
  if(!validId(body.id)||typeof body.nonce!=='string'||body.nonce.length>80)throw error(400,'Esito non valido.');
  const ref=db.doc(p.DELIVERIES+'/'+body.id);
  return db.runTransaction(async tx=>{
   const d=await tx.get(ref),old=d.data();
   if(!old||p.hash(body.nonce)!==old.nonceHash)throw error(403,'Esito non autorizzato.');
   const rRef=db.doc(p.RECIPIENTS+'/'+old.uid),r=await tx.get(rRef);
   const next=p.receipt(old,body,clock());if(!next)return {accepted:false};
   tx.set(ref,next,{merge:true});
   if(r.data()?.lastCall?.id===body.id)tx.set(rRef,{lastCall:next},{merge:true});
   return {accepted:true};
  });
 }
 async function recover(){
  const stale=(await db.collection(p.DELIVERIES).where('endedAt','==',0).limit(50).get()).docs.filter(x=>clock()-p.millis(x.data().startedAt)>180000);
  for(const d of stale)await db.runTransaction(async tx=>{
   const now=await tx.get(d.ref),old=now.data();if(!old||old.endedAt)return;
   const rRef=db.doc(p.RECIPIENTS+'/'+old.uid),r=await tx.get(rRef);
   const next={...p.view({lastCall:old}).lastCall,status:old.answeredAt?'ANSWERED':'UNKNOWN',endedAt:clock(),durationSeconds:0,
    playback:'UNKNOWN',sequence:(old.sequence||0)+1};
   tx.set(d.ref,next,{merge:true});if(r.data()?.lastCall?.id===old.id)tx.set(rRef,{lastCall:next},{merge:true});
  });
 }
 async function worker(body){
  if(!body||typeof body!=='object'||Array.isArray(body))throw error(400,'Richiesta non valida.');
  if(body.action==='poll'){await recover();return poll(body);}
  if(body.action==='target')return target(body);
  if(body.action==='begin')return begin(body);
  if(body.action==='result')return result(body);
  throw error(400,'Richiesta non valida.');
 }
 return {worker,pending:()=>pending(outside)};
}
module.exports={createCallService};
