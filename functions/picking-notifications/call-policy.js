'use strict';
const {createHash,createHmac,timingSafeEqual}=require('node:crypto');
const TIME_ZONE='Europe/Rome';
const OWNER_UID='1iETUTqzk7b0mpNJhbUQDbbjWSD3';
const CONFIG='pickingCallConfig/system',RECIPIENTS='pickingCallRecipients',DELIVERIES='pickingCallDeliveries',TESTS='pickingCallTests';
const STATES=new Set(['DIALING','RINGING','ANSWERED','NO_ANSWER','REJECTED','BUSY','FAILED','CANCELLED','UNKNOWN']);
const TERMINAL=new Set(['NO_ANSWER','REJECTED','BUSY','FAILED','CANCELLED','UNKNOWN']);
const hash=value=>createHash('sha256').update(value).digest('hex');
const millis=value=>value?.toMillis?.() || (typeof value==='number'?value:typeof value==='string'?Date.parse(value)||0:0);
function rome(now){
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:TIME_ZONE,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(now)).map(x=>[x.type,x.value]));
 return {date:parts.year+'-'+parts.month+'-'+parts.day,window:parts.hour==='14'&&parts.minute==='00'};
}
function view(data={}){
 const x=data.lastCall;let lastCall=null;
 if(x&&typeof x.id==='string')lastCall={id:x.id,kind:x.kind==='TEST'?'TEST':'FBA',status:STATES.has(x.status)?x.status:'UNKNOWN',
  startedAt:millis(x.startedAt),answeredAt:millis(x.answeredAt),endedAt:millis(x.endedAt),
  durationSeconds:Math.max(0,Math.min(300,Math.round(Number(x.durationSeconds)||0))),
  playback:['COMPLETE','INTERRUPTED','FAILED'].includes(x.playback)?x.playback:'UNKNOWN'};
 return {enabled:data.enabled===true,revision:data.revision||0,lastCall};
}
function authorized(key,stamp,sig,raw,now=Date.now()){
 if(typeof key!=='string'||key.length<40||!/^\d{13}$/.test(stamp||'')||Math.abs(now-Number(stamp))>30000||!/^[a-f0-9]{64}$/.test(sig||''))return false;
 const expected=createHmac('sha256',key).update(stamp+'\n').update(raw).digest();
 return timingSafeEqual(expected,Buffer.from(sig,'hex'));
}
function receipt(previous,input,now){
 if(!STATES.has(input.status)||!Number.isInteger(input.sequence)||input.sequence<=previous.sequence)return null;
 if(previous.endedAt||TERMINAL.has(previous.status))return null;
 const answeredAt=millis(previous.answeredAt)|| (input.status==='ANSWERED'?now:0);
 if(answeredAt&&input.status!=='ANSWERED')return null;
 if(input.playback==='COMPLETE'&&!answeredAt)return null;
 const ended=input.ended===true||TERMINAL.has(input.status);
 return {id:previous.id,kind:previous.kind,status:input.status,startedAt:millis(previous.startedAt),answeredAt,
  endedAt:ended?now:0,durationSeconds:answeredAt&&ended?Math.max(0,Math.round((now-answeredAt)/1000)):0,
  playback:ended&&input.playback==='FAILED'?'FAILED':answeredAt&&ended?(input.playback==='COMPLETE'?'COMPLETE':'INTERRUPTED'):'UNKNOWN',sequence:input.sequence};
}
module.exports={TIME_ZONE,OWNER_UID,CONFIG,RECIPIENTS,DELIVERIES,TESTS,STATES,TERMINAL,hash,millis,rome,view,authorized,receipt};
