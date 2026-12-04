import express from 'express';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
import {Storage} from '@google-cloud/storage';
import {loadSource} from './source.mjs';
const project=process.env.GC_PROJECT;initializeApp({projectId:project});
const db=getFirestore(),bucket=new Storage({projectId:project}).bucket(process.env.GC_BUCKET),app=express();
const origins=new Set([`https://${project}.firebaseapp.com`,`https://${project}.web.app`]);
app.disable('x-powered-by');
app.use((req,res,next)=>{const origin=req.get('Origin');res.set('Cache-Control','no-store').set('X-Content-Type-Options','nosniff');if(origins.has(origin))res.set('Access-Control-Allow-Origin',origin).set('Vary','Origin');if(req.method==='OPTIONS'){if(!origins.has(origin))return res.sendStatus(403);res.set('Access-Control-Allow-Methods','GET,OPTIONS').set('Access-Control-Allow-Headers','Authorization,Content-Type');return res.sendStatus(204);}next();});
app.get('/health',async(_req,res)=>{try{await current();res.json({ok:true,ready:true});}catch(_){res.status(503).json({ok:false,ready:false});}});
app.use(async(req,res,next)=>{
  try{
    const header=req.get('Authorization')||'';if(!header.startsWith('Bearer '))return res.sendStatus(401);
    const claims=await getAuth().verifyIdToken(header.slice(7));
    const keys=[claims.uid];if(claims.email)keys.push(claims.email.toLowerCase());
    const docs=await db.getAll(...keys.map(k=>db.collection('powderUsers').doc(k)));
    if(!docs.some(x=>x.exists&&x.data().enabled!==false))return res.sendStatus(403);next();
  }catch(_){res.sendStatus(401);}
});
let cache=null,pending=null;
async function current(){
  if(cache&&Date.now()-cache.at<30000)return cache;
  if(pending)return pending;
  pending=loadSource(bucket).then(({body,meta})=>(cache={body,meta,at:Date.now()})).finally(()=>pending=null);return pending;
}
app.get('/danea/meta',async(_req,res)=>{try{const out=await current();res.json({ok:true,meta:out.meta,cachedAt:out.at,cacheTtlMs:30000});}catch(_){res.status(503).json({ok:false,error:'Lettura Danea non disponibile. Storico conservato.'});}});
app.get('/danea/latest.xml',async(_req,res)=>{try{const out=await current();res.set('Content-Type','application/xml; charset=utf-8').set('Access-Control-Expose-Headers','X-Danea-Source-Time,X-Danea-Source').set('X-Danea-Source','DaneaReadOnly').set('X-Danea-Source-Time',out.meta.modifiedTime).send(out.body);}catch(_){res.status(503).json({error:'Lettura Danea non disponibile. Storico conservato.'});}});
app.listen(Number(process.env.PORT)||8080);
