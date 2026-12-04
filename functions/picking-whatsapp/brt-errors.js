'use strict';
const { FieldValue:F, Timestamp:T } = require('firebase-admin/firestore');
const p = require('./policy');
const protocol = require('./vendor/brt-health-protocol.cjs');
const CONFIG='pickingWhatsAppConfig/brtErrors';
const HEALTH='pickingWhatsAppConfig/brtHealth';
const STATE='pickingWhatsAppConfig/brtErrorState';
const SYSTEM='pickingWhatsAppConfig/system';
const DELIVERIES='pickingWhatsAppDeliveries';
const idFor=(uid,key,firstSeenAt)=>'brt_error_'+p.hash(uid+':'+key+':'+firstSeenAt);
const validUid=v=>typeof v==='string' && /^[A-Za-z0-9_-]{1,160}$/.test(v);
function effectiveProblems(health,config,now) {
  const activated=p.millis(config.activatedAt), snapshot=health?.snapshot;
  if (!activated || now<activated) return [];
  if (!snapshot || snapshot.observedAt<activated || now-snapshot.observedAt>protocol.STALE) {
    if (now-activated<protocol.STALE) return [];
    const problem={code:'BRT_RELAY_STALE',scope:'relay',orders:[]};
    return [{...problem,key:protocol.keyFor(problem)}];
  }
  return protocol.validEvent(snapshot,snapshot.observedAt) ? snapshot.problems : [];
}
function textFor(problem) {
  const messages={
    BRT_ADDRESS_MISMATCH:"l'indirizzo di consegna non coincide con i dati dell'ordine.",
    BRT_ADDRESS_REPAIR_REQUIRED:"l'indirizzo di consegna richiede una verifica.",
    BRT_WEIGHT_MISMATCH:'il peso non coincide con quello previsto per i prodotti.',
    SHOPIFY_WEIGHT_REQUIRED:'manca un peso verificabile per i prodotti.',
    BRT_PACKAGE_MISMATCH:'il numero di colli richiede una verifica.',
    BRT_DESTINATION_REJECTED:'BRT non ha accettato la destinazione.',
    BRT_REPAIR_REQUIRES_REVIEW:'la correzione automatica richiede una verifica.',
    BRT_ORDERS_BLOCKED:'ci sono ordini bloccati da verificare.',
    BRT_LOGIN_REQUIRED:"la sessione BRT è scaduta: serve rifare l'accesso.",
    BRT_BROWSER_UNAVAILABLE:'il portale BRT non è raggiungibile.',
    BRT_MONITOR_STALE:"il monitor dell'automazione non si aggiorna.",
    BRT_RELAY_STALE:'il PC BRT non invia più aggiornamenti da oltre cinque minuti.',
    BRT_SCHEDULE_DISABLED:'i cicli automatici BRT risultano disattivati.',
    BRT_CYCLE_STALLED:'il ciclo BRT non avanza da oltre dieci minuti.',
    BRT_PRINTER_OFFLINE:'la stampante risulta scollegata.',
    BRT_PRINTER_PAPER_OUT:'la stampante segnala carta esaurita.',
    BRT_PRINTER_BLOCKED:'la stampante segnala un blocco.',
  };
  const who=problem.orders.length ? (problem.orders.length===1?'Ordine ':'Ordini ')+problem.orders.join(', ')+': ' :
    problem.scope==='labels'?'Stampante etichette: ':problem.scope==='bordero'?'Stampante borderò: ':'';
  const detail=messages[problem.code] || 'il ciclo si è fermato e richiede una verifica ('+problem.code+').';
  return "Ciao, ti segnalo un problema nell'automazione BRT.\n"+who+detail;
}
function createBrtErrorsService({db,account,clock=Date.now}) {
  async function ingest(event) {
    if (!protocol.validEvent(event,clock())) throw Object.assign(Error('Stato BRT non valido.'),{status:400});
    return db.runTransaction(async tx=>{
      const ref=db.doc(HEALTH),old=(await tx.get(ref)).data();
      if (old?.snapshot?.observedAt>=event.observedAt) return {accepted:true,duplicate:true};
      const episodes=Object.fromEntries(event.problems.map(v=>[v.key,old?.snapshot?.problems?.some(x=>x.key===v.key)?old.episodes?.[v.key] || event.observedAt:event.observedAt]));
      tx.set(ref,{snapshot:event,episodes,receivedAt:F.serverTimestamp()});
      return {accepted:true,duplicate:false};
    });
  }
  async function enqueue() {
    const setup=(await db.doc(CONFIG).get()).data() || {};
    if (setup.enabled!==true || !validUid(setup.ownerUid)) return {queued:0};
    const a=await account(setup.ownerUid);
    return db.runTransaction(async tx=>{
      const docs=await tx.getAll(db.doc(CONFIG),db.doc(SYSTEM),db.doc(HEALTH),db.doc(STATE),
        db.doc('pickingWhatsAppRecipients/'+setup.ownerUid),db.doc('pickingEmailRecipients/'+setup.ownerUid));
      const [config,system,health,state,recipient,email]=docs.map(d=>d.data() || {}),now=clock();
      if (config.enabled!==true || config.ownerUid!==setup.ownerUid || system.enabled!==true) return {queued:0};
      const current=effectiveProblems(health,config,now),old=state.active || [];
      const active=current.map(problem=>{
        const activation=p.millis(config.activatedAt);
        const sourceSince=health.episodes?.[problem.key];
        const prior=old.find(v=>v.key===problem.key && v.ownerUid===config.ownerUid && v.activation===activation &&
          (!sourceSince || v.firstSeenAt===Math.max(sourceSince,activation)));
        return {...problem,ownerUid:config.ownerUid,activation,
          firstSeenAt:sourceSince?Math.max(sourceSince,activation):prior?.firstSeenAt || now,queued:prior?.queued===true};
      });
      const candidates=active.filter(v=>!v.queued && now-v.firstSeenAt>=protocol.DEBOUNCE);
      const eligible=p.eligible(recipient,email,a.user,a.directory,now,Math.max(p.millis(system.activatedAt),p.millis(config.activatedAt)));
      const refs=candidates.map(v=>db.doc(DELIVERIES+'/'+idFor(config.ownerUid,v.key,v.firstSeenAt)));
      const existing=refs.length?await tx.getAll(...refs):[];
      let queued=0;
      candidates.forEach((v,i)=>{
        if (existing[i].exists) {v.queued=true;return;}
        if (!eligible) return;
        tx.create(refs[i],{producer:2,kind:'notice',status:'PENDING',channel:'BRT_ERROR',noticeType:'brt-error',
          uid:config.ownerUid,phone:recipient.phone,revision:recipient.revision,
          incidentKey:v.key,firstSeenAt:v.firstSeenAt,activation:v.activation,
          code:v.code,scope:v.scope,orders:v.orders,text:textFor(v),
          occurredAt:T.fromMillis(now),expiresAt:T.fromMillis(now+p.TTL),createdAt:F.serverTimestamp()});
        v.queued=true;queued++;
      });
      if (JSON.stringify(active)!==JSON.stringify(old)) tx.set(db.doc(STATE),{active,updatedAt:F.serverTimestamp()});
      return {queued};
    });
  }
  async function sourceValid(id,d,tx) {
    if (d.producer!==2 || d.noticeType!=='brt-error' || !validUid(d.uid) ||
        id!==idFor(d.uid,d.incidentKey,d.firstSeenAt)) return false;
    const docs=await tx.getAll(db.doc(CONFIG),db.doc(HEALTH),db.doc(STATE));
    const [config,health,state]=docs.map(v=>v.data() || {});
    if (config.enabled!==true || config.ownerUid!==d.uid || p.millis(config.activatedAt)!==d.activation) return false;
    const incident=(state.active || []).find(v=>v.key===d.incidentKey && v.firstSeenAt===d.firstSeenAt && v.ownerUid===d.uid);
    return !!incident && incident.queued===true && d.text===textFor(incident) &&
      (!health.episodes?.[d.incidentKey] || d.firstSeenAt===Math.max(health.episodes[d.incidentKey],d.activation)) &&
      effectiveProblems(health,config,clock()).some(v=>v.key===d.incidentKey);
  }
  return {ingest,enqueue,sourceValid};
}
module.exports={createBrtErrorsService,CONFIG,HEALTH,STATE,idFor,effectiveProblems,textFor};
