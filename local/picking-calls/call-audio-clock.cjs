'use strict';
// A LocalService browser has no usable physical output. Keep only the owned
// call's WebAudio contexts on Chromium's silent sink so capture clocks advance.
async function installCallAudioClock(){
 if(window.__lgPickingAudioClock)throw Error('Call audio clock already owned');
 const original=window.AudioContext,originalWebkit=window.webkitAudioContext;
 if(typeof original!=='function'||typeof original.prototype.setSinkId!=='function')throw Error('SILENT_AUDIO_SINK_UNAVAILABLE');
 const contexts=[];let restored=false;
 const replacement=new Proxy(original,{construct(target,args,newTarget){
  const context=Reflect.construct(target,[{...(args[0]||{}),sinkId:{type:'none'}}],newTarget);
  const own=Object.getOwnPropertyDescriptor(context,'setSinkId'),set=context.setSinkId;
  const forceSilent=function(){return set.call(context,{type:'none'});};
  Object.defineProperty(context,'setSinkId',{configurable:true,writable:true,value:forceSilent});
  contexts.push({context,own,forceSilent});
  return context;
 }});
 const clock={
  stats:()=>contexts.map(({context})=>({state:context.state,time:context.currentTime,sampleRate:context.sampleRate,silent:context.sinkId?.type==='none'})),
  restore(){if(restored)return;restored=true;
   if(window.AudioContext===replacement)window.AudioContext=original;
   if(originalWebkit&&window.webkitAudioContext===replacement)window.webkitAudioContext=originalWebkit;
   for(const {context,own,forceSilent} of contexts)if(context.setSinkId===forceSilent){
    if(own)Object.defineProperty(context,'setSinkId',own);else delete context.setSinkId;
   }
   if(window.__lgPickingAudioClock===clock)delete window.__lgPickingAudioClock;
  }
 };
 window.AudioContext=replacement;if(originalWebkit)window.webkitAudioContext=replacement;window.__lgPickingAudioClock=clock;
 let probe;try{
  probe=new AudioContext();await probe.resume();const start=probe.currentTime;
  await new Promise(resolve=>setTimeout(resolve,200));
  if(probe.currentTime-start<0.05)throw Error('CALL_AUDIO_CLOCK_STALLED');
 }catch(e){clock.restore();throw e;}finally{if(probe)await probe.close();}
 return {ready:true};
}
module.exports={installCallAudioClock};
