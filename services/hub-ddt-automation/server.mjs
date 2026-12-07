import express from 'express';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,FieldValue} from 'firebase-admin/firestore';
import {Storage} from '@google-cloud/storage';
import {OAuth2Client} from 'google-auth-library';
import {HubStore} from './store.mjs';
import {synchronize as runCycle} from './synchronize.mjs';
import {PROTOCOL} from './stock-admin.mjs';
import {installMonitor} from './monitor.mjs';
const project=process.env.GC_PROJECT,bucketName=process.env.GC_BUCKET;
initializeApp({projectId:project});const db=getFirestore(),store=new HubStore(db),storage=new Storage({projectId:project}),oauth=new OAuth2Client();
const app=express();app.disable('x-powered-by');app.use(express.json({limit:'16kb'}));
const origins=new Set([`https://${project}.firebaseapp.com`,`https://${project}.web.app`]);
app.use((req,res,next)=>{res.set('Cache-Control','no-store').set('X-Content-Type-Options','nosniff');const origin=req.get('Origin');if(origin&&origins.has(origin))res.set('Access-Control-Allow-Origin',origin).set('Vary','Origin');if(req.method==='OPTIONS'){if(!origins.has(origin))return res.sendStatus(403);res.set('Access-Control-Allow-Headers','Authorization,Content-Type').set('Access-Control-Allow-Methods','GET,POST,OPTIONS');return res.sendStatus(204);}next();});
installMonitor(app,{db,bucket:storage.bucket(bucketName),oauth,audience:process.env.GC_SERVICE_URL});
app.get('/health',(_req,res)=>res.json({ok:true}));
async function member(req){
  const token=(req.get('Authorization')||'').replace(/^Bearer /,'');if(!token)throw Error('unauthorized');
  const user=await getAuth().verifyIdToken(token,true);const keys=[user.uid];if(user.email)keys.push(user.email.toLowerCase());
  const docs=await db.getAll(...keys.map(k=>db.collection('powderUsers').doc(k)));const allowed=docs.filter(d=>d.exists&&d.data().enabled!==false);if(!allowed.length)throw Error('unauthorized');
  return {actor:user.email||user.uid,admin:allowed.some(d=>d.data().isAdmin===true)};
}
let running=null;
async function synchronize(){
  if(!running)running=runCycle(store,storage.bucket(bucketName)).finally(()=>running=null);
  return running;
}
app.post('/scheduled',async(req,res)=>{
  try{const token=(req.get('Authorization')||'').replace(/^Bearer /,'');const ticket=await oauth.verifyIdToken({idToken:token,audience:process.env.GC_SERVICE_URL});if(ticket.getPayload().email!==process.env.GC_SCHEDULER_EMAIL||!ticket.getPayload().email_verified)return res.sendStatus(403);}catch(_){return res.sendStatus(403);}
  try{res.json(await synchronize());}catch(_){res.status(503).json({error:'Ciclo DDT sospeso. Storico conservato; consultare lo stato nell’Hub.'});}
});
app.get('/status',async(req,res)=>{try{const user=await member(req);res.json({...await store.configuration(),canManage:user.admin});}catch(_){res.status(401).json({error:'Accesso Hub richiesto'});}});
app.post('/command',async(req,res)=>{
  let user;try{user=await member(req);}catch(_){return res.status(401).json({error:'Accesso Hub richiesto'});}
  try{
    const {action,key,expectedHash}=req.body||{};let result;
    if(action==='refresh'){if(!user.admin)return res.sendStatus(403);result=await synchronize();}
    else if(action==='complete'){if(typeof key!=='string'||key.length>300||typeof expectedHash!=='string')throw Error('DDT non valido');result=await store.complete(key,{actor:user.actor,expectedHash,discharge:req.body.discharge!==false,skipNoCode:req.body.skipNoCode===true,reviewed:req.body.reviewed===true});}
    else if(action==='reopen'){if(!user.admin)return res.sendStatus(403);result=await store.reopen(key,{actor:user.actor,expectedHash});}
    else if(action==='mode'){
      if(!user.admin)return res.sendStatus(403);const cfg=await store.configuration();
      const protocol=(await db.doc(PROTOCOL).get()).data();
      if(req.body.enabled===true&&(!cfg.stockSafetyValidated||!cfg.workerOwnsDdt||!protocol?.enabled||!protocol.ready))throw Error('Scarico automatico in collaudo: protezione movimenti condivisi da completare');
      await store.control.set({autoEnabled:req.body.enabled===true,updatedBy:user.actor,updatedAt:FieldValue.serverTimestamp()},{merge:true});result={ok:true};
    }else throw Error('Comando non riconosciuto');
    res.json(result);
  }catch(error){res.status(409).json({error:String(error.message).slice(0,200)});}
});
app.listen(Number(process.env.PORT)||8080);
