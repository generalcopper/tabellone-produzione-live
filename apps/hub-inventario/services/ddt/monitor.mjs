import {createHash} from 'node:crypto';
const CALLER='crm-api@cedoly-crm-prod.iam.gserviceaccount.com';
const ROOT='orgs/generalcopper/';
const iso=value=>typeof value?.toDate==='function'?value.toDate().toISOString():typeof value==='string'?value:null;
export async function authorizeMonitor(req,oauth,audience){
  try{
    const raw=req.get('Authorization')||'';
    if(!/^Bearer [^ ]+$/.test(raw)||!audience)return false;
    const ticket=await oauth.verifyIdToken({idToken:raw.slice(7),audience}),p=ticket.getPayload();
    return p?.email===CALLER&&p.email_verified===true;
  }catch{return false;}
}
const fingerprint=r=>createHash('sha256').update(JSON.stringify([r.status,r.xmlHash??'',r.reason??'',r.historyIssue??''])).digest('hex');
export async function collectMonitor(db,bucket,now=Date.now()){
  const settle=p=>p.catch(()=>null);
  const [metadata,controlSnap,protocolSnap,queueSnap]=await Promise.all([
    settle(bucket.file('state/latest.json.gz').getMetadata()),
    settle(db.doc(ROOT+'hubDdtAutomation/main').get()),
    settle(db.doc(ROOT+'hubStockProtocol/main').get()),
    settle(db.collection(ROOT+'hubDdtState').where('status','in',['pending','blocked','review']).select('status','reason','historyIssue','xmlHash','updatedAt').limit(101).get())
  ]);
  const m=metadata?.[0],c=controlSnap?.data(),p=protocolSnap?.data();
  return {version:1,project:'tabellone-produzione-liv-e313e',observedAt:new Date(now).toISOString(),expiresAt:new Date(now+90_000).toISOString(),
    source:m?{bucket:m.bucket,name:m.name,generation:m.generation,updated:m.updated,metadata:{sha256:m.metadata?.sha256??null,company_vat:m.metadata?.company_vat??null}}:null,
    control:c?{importEnabled:c.importEnabled===true,autoEnabled:c.autoEnabled===true,workerOwnsDdt:c.workerOwnsDdt===true,stockSafetyValidated:c.stockSafetyValidated===true,
      lastCheckedAt:iso(c.lastCheckedAt),lastCompletedAt:iso(c.lastCompletedAt),lastError:c.lastError?String(c.lastError).slice(0,200):null,
      source:{generation:c.source?.generation??null,exportedAt:c.source?.exportedAt??null}}:null,
    protocol:p?{version:p.version??null,enabled:p.enabled===true,ready:p.ready===true,workerOwnsDdt:p.workerOwnsDdt===true}:null,
    queue:queueSnap?queueSnap.docs.map(d=>{const r=d.data();return {id:d.id,status:r.status,updatedAt:iso(r.updatedAt),fingerprint:fingerprint(r)};}):null};
}
export function installMonitor(app,{db,bucket,oauth,audience}){
  let pending=null,cached=null;
  app.get('/internal/control-center',async(req,res)=>{
    if(!await authorizeMonitor(req,oauth,audience))return res.sendStatus(403);
    try{
      if(cached&&Date.now()-cached.at<30_000)return res.json(cached.value);
      if(!pending)pending=collectMonitor(db,bucket).then(value=>{cached={at:Date.now(),value};return value;}).finally(()=>pending=null);
      return res.json(await pending);
    }catch{return res.status(503).json({error:'Monitoraggio Danea temporaneamente non disponibile'});}
  });
}
