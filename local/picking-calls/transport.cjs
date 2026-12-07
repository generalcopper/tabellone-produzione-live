'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {installAudioStream}=require('./audio-stream.cjs');
const {installCallAudioClock}=require('./call-audio-clock.cjs');
const {installCallMicrophone}=require('./call-microphone.cjs');
async function connect(){
 const pp=require('../PickingWhatsApp/browser.cjs');
 const port=fs.readFileSync(path.join(__dirname,'../PickingWhatsApp/data/session/session-lg-picking/DevToolsActivePort'),'utf8').trim().split(/\r?\n/);
 if(!/^\d+$/.test(port[0])||!/^\/devtools\/browser\/[a-f0-9-]+$/.test(port[1]))throw Error('WhatsApp endpoint invalid');
 const browser=await pp.connect({browserWSEndpoint:'ws://127.0.0.1:'+port[0]+port[1]});
 const page=(await browser.pages()).find(x=>x.url().startsWith('https://web.whatsapp.com/'));
 if(!page){await browser.disconnect();throw Error('WhatsApp unavailable');}
 return {browser,page};
}
async function prepare(page,wav,phone,onState){
 const callback='lgCall_'+randomUUID().replace(/-/g,'');
 await page.exposeFunction(callback,onState);
 let ownsAudio=false;
 try{
  await page.evaluate(()=>{const c=window.require('WAWebCallCollection'),a=c.lastActiveCall;if((a&&a.getState?.()!==0)||c.pendingOutgoingCall||window.__lgPickingCall)throw Error('WHATSAPP_BUSY');});
  await page.evaluate(installCallAudioClock);ownsAudio=true;
  await page.evaluate(installAudioStream,wav.toString('base64'));
  await page.evaluate(installCallMicrophone);
  return await page.evaluate(async({phone,callback})=>{
   const collection=window.require('WAWebCallCollection');
   const ongoing=()=>{const x=collection.lastActiveCall;return x&&x.getState?.()!==0?x:null;};
   if(ongoing()||collection.pendingOutgoingCall||window.__lgPickingCall)throw Error('WHATSAPP_BUSY');
   const getMedia=window.require('WAGetUserMedia'),original=getMedia.getUserMedia;
   if(typeof original!=='function')throw Error('LOCAL_AUDIO_UNAVAILABLE');
   const stack=await window.require('WAWebVoipStackInterface').getVoipStackInterface();
   if(typeof stack?.endCall!=='function')throw Error('WHATSAPP_CALL_UNAVAILABLE');
   const audio=window.__lgPickingAudio,nativeAudio=window.require('WAWebVoipAudioCaptureAndPlayback');
   if(typeof nativeAudio.waitForPlaybackStart!=='function')throw Error('NATIVE_AUDIO_READINESS_UNAVAILABLE');
   if(!audio?.stats().ready)throw Error('PCM_STREAM_NOT_READY');
   let wid=null;
   if(phone){
    const target=await window.require('WAWebQueryExistsJob').queryPhoneExists(phone);
    if(!target?.wid){await audio.close();throw Error('NUMBER_NOT_ON_WHATSAPP');}
    wid=target.wid;
   }
   const state={callback,started:false,finished:false,callId:null,answerAt:0,audioAt:0,micMutedAtAnswer:null,source:null,restored:false,accepted:false,callStates:[],credibleSignal:null,playbackReady:false,playbackMicRequests:0,audioIssue:null};
   const samePeer=call=>!!wid&&call?.outgoing===true&&
    (call.peerJid?._serialized===wid._serialized||call.peerJid?.user===wid.user);
   const report=(status,extra={})=>{void window[callback]({status,...extra}).catch(()=>{});};
   async function restore(){
    if(state.restored)return;state.restored=true;
    if(getMedia.getUserMedia===replacement)getMedia.getUserMedia=original;
    window.__lgPickingMicrophone?.restore();await audio.close();window.__lgPickingAudioClock?.restore();
    if(window.__lgPickingCall===handle)delete window.__lgPickingCall;
   }
   function replacement(constraints){
    if(state.restored||ongoing()&&!samePeer(ongoing()))return original(constraints);
    if(state.finished)throw Error('Call is closing');
    if(constraints?.video)throw Error('Picking voice calls cannot access camera');
    return Promise.resolve(audio.stream());
   }
   async function endOwned(){
    const active=ongoing();
    if(active&&state.callId&&active.id===state.callId&&samePeer(active)){
     await stack.endCall(state.callId,window.require('WAWebWamEnumCallTermReason').CALL_TERM_REASON.ENDED_BY_USER);
    }
   }
   async function start(grant){
    if(state.started||!wid)throw Error('INVALID_CALL_STATE');
    if(Date.now()>grant.expiresAt||Date.now()+10000<grant.expiresAt)throw Error('CALL_GRANT_EXPIRED');
    if(grant.kind==='FBA'){
     const hour=new Intl.DateTimeFormat('it-IT',{timeZone:'Europe/Rome',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());
     if(hour!=='14:00')throw Error('OUTSIDE_1400');
    }
    if(ongoing()||collection.pendingOutgoingCall)throw Error('WHATSAPP_BUSY');
    state.started=true;getMedia.getUserMedia=replacement;
    let playbackDone=false,timeout=false,setupFailed=false,audioFailed=false;
    const began=Date.now(),beforeId=collection.lastActiveCall?.id;
    const observer=setInterval(()=>{
     const current=ongoing();
     if(!state.callId&&current&&current.id!==beforeId&&samePeer(current))state.callId=current.id;
     if(!current||current.id!==state.callId)return;
     const nativeState=current.getState?.();
     if(state.callStates.at(-1)!==nativeState)state.callStates.push(nativeState);
     if(nativeState===5||nativeState===6)state.accepted=true;
     const mic=window.require('WAWebVoipMicrophoneInputState');
     if(typeof mic?.getMicrophoneInputHasCredibleSignal==='function')state.credibleSignal=state.credibleSignal===true||mic.getMicrophoneInputHasCredibleSignal()===true;
     // A created outgoing offer does not prove that the recipient is ringing.
     if(collection.isInConnectedCall===true&&!state.answerAt){
      state.answerAt=Date.now();state.micMutedAtAnswer=current.selfMicMuted===true;report('ANSWERED');
     }
     const requests=window.__lgPickingMicrophone.stats().nativeStreamRequests;
     if(state.audioAt){
      if(requests!==state.playbackMicRequests)state.audioIssue='NATIVE_CAPTURE_RESTART';
      else if(current.selfMicMuted===true||nativeAudio.isCurrentAudioInputTrackLive()!==true)state.audioIssue='NATIVE_INPUT_LOST';
      else if(Date.now()-state.audioAt>audio.stats().durationSeconds*1000+2500)state.audioIssue='AUDIO_CLOCK_STALLED';
     }
     if(state.answerAt&&!state.audioAt&&state.playbackReady&&current.selfMicMuted!==true&&audio.stats().ready&&requests>0&&nativeAudio.isCurrentAudioInputTrackLive()===true){
      state.audioAt=Date.now();state.playbackMicRequests=requests;audio.play();
     }
    },25);
    try{
     const launch=window.require('WAWebVoipStartCall').startWAWebVoipCall(wid,false,
      window.require('WAWebWamEnumCallFromUi').CALL_FROM_UI.CONVERSATION,
      window.require('WAWebWamEnumLobbyEntryPointType').LOBBY_ENTRY_POINT_TYPE.NOT_OPENED,null,{entryTrust:'user_gesture'});
     void Promise.resolve(launch).catch(()=>{setupFailed=true;});
     while(Date.now()-began<60000){
      if(state.answerAt&&!state.audioAt&&!state.playbackReady)state.playbackReady=await nativeAudio.waitForPlaybackStart(100)===true;
      playbackDone=audio.stats().completedAt>0&&Date.now()-audio.stats().completedAt>=1000;
      if(state.audioIssue||playbackDone)break;
      if(state.answerAt&&!state.audioAt&&Date.now()-state.answerAt>5000){audioFailed=true;state.audioIssue='NATIVE_AUDIO_NOT_READY';break;}
      if(state.callId&&!ongoing())break;
      if(setupFailed&&!state.callId)break;
      if(!state.answerAt&&Date.now()-began>=35000){timeout=true;break;}
      await new Promise(resolve=>setTimeout(resolve,25));
     }
     const ended=collection.lastEndedCall,observed=ended?.id===state.callId?ended.callLogResult:null;
     const mapping={1:'CANCELLED',2:'NO_ANSWER',3:'FAILED',4:'REJECTED',6:'CANCELLED',7:'FAILED',9:'CANCELLED'};
     const status=state.answerAt?'ANSWERED':setupFailed||state.accepted||ended?.callFailedReason?'FAILED':mapping[observed]||(timeout&&state.callId?'NO_ANSWER':'UNKNOWN');
     const stats=audio.stats();
     audioFailed=audioFailed||!!state.answerAt&&(!state.audioAt||stats.voiceFrames===0||state.credibleSignal===false);
     // Local buffer completion cannot prove delivery after a native capture restart.
     const restarted=state.audioAt&&window.__lgPickingMicrophone.stats().nativeStreamRequests!==state.playbackMicRequests;
     if(restarted)state.audioIssue='NATIVE_CAPTURE_RESTART';
     const playback=state.answerAt?(state.audioAt&&state.audioIssue?'INTERRUPTED':audioFailed?'FAILED':playbackDone?'COMPLETE':'INTERRUPTED'):'UNKNOWN';
     const nativeAudioClocks=window.__lgPickingAudioClock?.stats(),nativeMicrophone=window.__lgPickingMicrophone?.stats();
     state.finished=true;
     await endOwned();report(status,{ended:true,playback});
     return {status,playback,answered:!!state.answerAt,accepted:state.accepted,callStates:state.callStates,credibleSignal:state.credibleSignal,nativeAudioClocks,nativeMicrophone,
      observedOutcome:observed,audioFailed,audioIssue:state.audioIssue,nativePlaybackReady:state.playbackReady,audioStream:audio.stats(),micMutedAtAnswer:state.micMutedAtAnswer,audioStarted:!!state.audioAt,answerToAudioMs:state.audioAt?state.audioAt-state.answerAt:null,
      callFields:ended?.id===state.callId?Object.keys(ended).filter(k=>!/peer|jid|contact|participant|phone/i.test(k)):[]};
    }finally{clearInterval(observer);state.finished=true;try{await endOwned();}finally{await restore();}}
   }
   const handle={start,owns:samePeer,cancel:async()=>{if(state.started&&!state.finished)await endOwned();await restore();}};
   getMedia.getUserMedia=replacement;window.__lgPickingCall=handle;
   return {ready:true,durationSeconds:audio.stats().durationSeconds,callback};
  },{phone,callback});
 }catch(e){try{if(ownsAudio)await page.evaluate(async()=>{await window.__lgPickingCall?.cancel();window.__lgPickingMicrophone?.restore();await window.__lgPickingAudio?.close();window.__lgPickingAudioClock?.restore();});}catch{}try{await page.removeExposedFunction(callback);}catch{}throw e;}
}
async function close(page,prepared){
 try{await page.evaluate(async()=>{await window.__lgPickingCall?.cancel();});}finally{
  if(prepared?.callback)try{await page.removeExposedFunction(prepared.callback);}catch{}
 }
}
async function permitSyntheticMic(page){
 if(!await page.evaluate(()=>!!window.__lgPickingCall))throw Error('Synthetic audio must be installed before permission');
 const previous=await page.evaluate(()=>navigator.permissions.query({name:'microphone'}).then(x=>x.state));
 const session=page.createCDPSession?await page.createCDPSession():await page.context().newCDPSession(page);
 try{
  await session.send('Browser.setPermission',{permission:{name:'microphone'},setting:'granted',origin:'https://web.whatsapp.com'});
  return {previous,session};
 }catch(e){await session.detach();throw e;}
}
async function restoreMicPermission(page,permission){
 if(!permission?.session)return;
 try{await permission.session.send('Browser.setPermission',{permission:{name:'microphone'},setting:permission.previous,origin:'https://web.whatsapp.com'});}
 finally{await permission.session.detach();}
}
module.exports={connect,prepare,close,permitSyntheticMic,restoreMicPermission};
