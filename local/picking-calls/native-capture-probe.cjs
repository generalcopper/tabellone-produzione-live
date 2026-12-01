'use strict';
const fs=require('node:fs'),t=require('./transport.cjs');
(async()=>{let b,p,ready,permission;try{const x=await t.connect();b=x.browser;p=x.page;
 ready=await t.prepare(p,fs.readFileSync(__dirname+'/data/test.wav'),null,async()=>{});permission=await t.permitSyntheticMic(p);
 console.log(JSON.stringify(await p.evaluate(async()=>{
  const audio=window.__lgPickingAudio;let capture,url;
  try{
   const Capture=window.require('WAWebVoipAudioCaptureBase').WAWebVoipAudioCaptureBase;capture=new Capture(()=>{});
   await capture.initCaptureDriver({auto_gain_control:false,bits_per_sample:16,channels:1,frames_per_chunk:320,sample_rate:16000});
   if(!capture.mediaStreamSource||!capture.hasLiveAudioTrack())throw Error('Native microphone did not acquire synthetic stream');
   const ctx=capture.audioContext;
   url=URL.createObjectURL(new Blob([`class P extends AudioWorkletProcessor{process(inputs){const a=inputs[0]?.[0];if(a){let p=0;for(const x of a)p=Math.max(p,Math.abs(x));if(p>0.001)this.port.postMessage({peak:p,frames:a.length});}return true;}}registerProcessor('lg-native-capture-probe',P);`],{type:'text/javascript'}));
   await ctx.audioWorklet.addModule(url);let frames=0,peak=0;const node=new AudioWorkletNode(ctx,'lg-native-capture-probe'),gain=ctx.createGain();gain.gain.value=0;
   node.port.onmessage=e=>{frames+=e.data.frames;peak=Math.max(peak,e.data.peak);};capture.mediaStreamSource.connect(node);node.connect(gain);gain.connect(ctx.destination);
   await ctx.resume();const start=ctx.currentTime;audio.play();await new Promise(r=>setTimeout(r,2200));
   return {callsPlaced:0,...window.__lgPickingMicrophone.stats(),nativeCaptureHasStream:!!capture.mediaStreamSource,nativeCaptureSilentFallback:!!capture.silentSource,audioClockProgress:ctx.currentTime-start,capturedVoiceFrames:frames,peak};
  }finally{if(capture)await capture.stopCapture(true);if(url)URL.revokeObjectURL(url);}
 })));
}finally{if(p){await t.restoreMicPermission(p,permission);await t.close(p,ready);}if(b)await b.disconnect();}})().catch(e=>{console.error(e.message);process.exitCode=1;});
