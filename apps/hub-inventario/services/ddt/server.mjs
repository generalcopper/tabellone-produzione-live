import express from 'express';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,FieldValue} from 'firebase-admin/firestore';
import {Storage} from '@google-cloud/storage';
import {OAuth2Client} from 'google-auth-library';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {parseEasyfattXml} from './legacy-parser.mjs';
import {HubStore} from './store.mjs';
const project=process.env.GC_PROJECT,bucketName=process.env.GC_BUCKET;
initializeApp({projectId:project});const db=getFirestore(),store=new HubStore(db),storage=new Storage({projectId:project}),oauth=new OAuth2Client();
const app=express();app.disable('x-powered-by');app.use(express.json({limit:'16kb'}));
const origins=new Set([`https://${project}.firebaseapp.com`,`https://${project}.web.app`]);
app.use((req,res,next)=>{res.set('Cache-Control','no-store').set('X-Content-Type-Options','nosniff');const origin=req.get('Origin');if(origin&&origins.has(origin))res.set('Access-Control-Allow-Origin',origin).set('Vary','Origin');if(req.method==='OPTIONS'){if(!origins.has(origin))return res.sendStatus(403);res.set('Access-Control-Allow-Headers','Authorization,Content-Type').set('Access-Control-Allow-Methods','GET,POST,OPTIONS');return res.sendStatus(204);}next();});
app.get('/health',(_req,res)=>res.json({ok:true}));
async function member(req){
  const token=(req.get('Authorization')||'').replace(/^Bearer /,'');if(!token)throw Error('unauthorized');
  const user=await getAuth().verifyIdToken(token,true);const keys=[user.uid];if(user.email)keys.push(user.email.toLowerCase());
  const docs=await db.getAll(...keys.map(k=>db.collection('powderUsers').doc(k)));const allowed=docs.filter(d=>d.exists&&d.data().enabled!==false);if(!allowed.length)throw Error('unauthorized');
  return {actor:user.email||user.uid,admin:allowed.some(d=>d.data().isAdmin===true)};
}
let running=null;
async function synchronize(){
  if(running)return running;
  running=(async()=>{
    const config=await store.configuration();if(!config.importEnabled)return {ok:true,active:false};
    const bucket=storage.bucket(bucketName),file=bucket.file('state/latest.json.gz');const [meta]=await file.getMetadata();
    const [raw]=await bucket.file(file.name,{generation:meta.generation}).download({decompress:false});const decoded=gunzipSync(raw),sha=createHash('sha256').update(decoded).digest('hex');if(sha!==meta.metadata?.sha256)throw Error('Snapshot non verificato');
    const snapshot=JSON.parse(decoded),source=snapshot.hub_ddt_source;
    if(!source?.object||!/^hub\/ddt\/[a-f0-9]{64}\.xml\.gz$/.test(source.object))throw Error('Proiezione DDT non ancora disponibile');
    if(Date.now()-Date.parse(source.exported_at)>90*60*1000)throw Error('Lettura Danea non recente');
    let imported=null;
    if(config.source?.sha256!==source.sha256){
      const [compressed]=await bucket.file(source.object).download(),xml=gunzipSync(compressed);
      if(createHash('sha256').update(xml).digest('hex')!==source.sha256)throw Error('Sorgente DDT non verificata');
      const documents=parseEasyfattXml(xml.toString('utf8')),normalized=(snapshot.documents||[]).filter(d=>d.type==='D'),identity=new Map();
      for(const d of normalized){const key=`${d.number}__${d.date}`;if(identity.has(key))throw Error('Numerazione DDT ambigua');identity.set(key,d);}
      if(documents.length!==normalized.length)throw Error('Copertura DDT non coerente');
      for(const d of documents){const n=identity.get(d.key);if(!n||n.warehouse!==d.warehouse)throw Error('Identità DDT non coerente');d.sourceId=n.id;}
      imported=await store.importDocuments(documents,{sha256:source.sha256,generation:meta.generation,exportedAt:source.exported_at});
    }
    const latest=await store.configuration();let completed=0,blocked=0;
    if(latest.autoEnabled&&latest.stockSafetyValidated){
      const states=await store.col('hubDdtState').where('status','in',['pending','blocked']).limit(30).get();
      for(const s of states.docs){const result=await store.complete(s.data().key,{automatic:true});if(result.ok)completed++;else blocked++;}
    }
    await store.control.set({lastCheckedAt:FieldValue.serverTimestamp(),lastError:null},{merge:true});return {ok:true,imported,completed,blocked};
  })().catch(async error=>{await store.control.set({lastError:String(error.message).slice(0,200),lastCheckedAt:FieldValue.serverTimestamp()},{merge:true});throw error;}).finally(()=>running=null);
  return running;
}
app.post('/scheduled',async(req,res)=>{try{const token=(req.get('Authorization')||'').replace(/^Bearer /,'');const ticket=await oauth.verifyIdToken({idToken:token,audience:process.env.GC_SERVICE_URL});if(ticket.getPayload().email!==process.env.GC_SCHEDULER_EMAIL||!ticket.getPayload().email_verified)return res.sendStatus(403);res.json(await synchronize());}catch(_){res.status(403).json({error:'Richiesta non autorizzata o fonte non disponibile'});}});
app.get('/status',async(req,res)=>{try{const user=await member(req);res.json({...await store.configuration(),canManage:user.admin});}catch(_){res.status(401).json({error:'Accesso Hub richiesto'});}});
app.post('/command',async(req,res)=>{
  let user;try{user=await member(req);}catch(_){return res.status(401).json({error:'Accesso Hub richiesto'});}
  try{
    const {action,key,expectedHash}=req.body||{};let result;
    if(action==='refresh')result=await synchronize();
    else if(action==='complete'){if(typeof key!=='string'||key.length>300||typeof expectedHash!=='string')throw Error('DDT non valido');result=await store.complete(key,{actor:user.actor,expectedHash,discharge:req.body.discharge!==false,skipNoCode:req.body.skipNoCode===true,reviewed:req.body.reviewed===true});}
    else if(action==='reopen'){if(!user.admin)return res.sendStatus(403);result=await store.reopen(key,{actor:user.actor,expectedHash});}
    else if(action==='mode'){
      if(!user.admin)return res.sendStatus(403);const cfg=await store.configuration();
      if(req.body.enabled===true&&!cfg.stockSafetyValidated)throw Error('Scarico automatico in collaudo: protezione movimenti condivisi da completare');
      await store.control.set({autoEnabled:req.body.enabled===true,updatedBy:user.actor,updatedAt:FieldValue.serverTimestamp()},{merge:true});result={ok:true};
    }else throw Error('Comando non riconosciuto');
    res.json(result);
  }catch(error){res.status(409).json({error:String(error.message).slice(0,200)});}
});
app.listen(Number(process.env.PORT)||8080);
