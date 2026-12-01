'use strict';
// Supply the synthetic source at WhatsApp's current native capture entry point,
// including the device-discovery step that can otherwise choose silent capture.
function installCallMicrophone(){
 if(window.__lgPickingMicrophone)throw Error('Synthetic native microphone already owned');
 const audio=window.__lgPickingAudio,discovery=window.require('WAWebVoipSilentCapture'),bridge=window.require('WAWebBackendApi');
 if(!audio||typeof discovery?.findMicrophone!=='function'||typeof bridge?.frontendSendAndReceive!=='function')throw Error('NATIVE_MICROPHONE_ENTRY_UNAVAILABLE');
 const find=discovery.findMicrophone,send=bridge.frontendSendAndReceive;
 let requests=0,discoveries=0,restored=false;
 function foreignCall(){const c=window.require('WAWebCallCollection').lastActiveCall;return c&&c.getState?.()!==0&&window.__lgPickingCall?.owns?.(c)!==true;}
 const replacementFind=function(...args){if(restored||foreignCall())return find.apply(this,args);discoveries++;return Promise.resolve({missingReason:null,selectedDeviceId:'lg-picking-virtual'});};
 const replacementSend=function(action,args,...rest){
  if(restored||foreignCall()||action!=='voipAcquireMediaStream')return send.call(this,action,args,...rest);
  if(args?.type!=='microphone')throw Error('Picking voice calls cannot access camera');
  requests++;return Promise.resolve(audio.stream());
 };
 const handle={stats:()=>({nativeStreamRequests:requests,discoveries}),restore(){
  if(restored)return;restored=true;
  if(discovery.findMicrophone===replacementFind)discovery.findMicrophone=find;
  if(bridge.frontendSendAndReceive===replacementSend)bridge.frontendSendAndReceive=send;
  if(window.__lgPickingMicrophone===handle)delete window.__lgPickingMicrophone;
 }};
 discovery.findMicrophone=replacementFind;bridge.frontendSendAndReceive=replacementSend;window.__lgPickingMicrophone=handle;
 return {ready:true};
}
module.exports={installCallMicrophone};
