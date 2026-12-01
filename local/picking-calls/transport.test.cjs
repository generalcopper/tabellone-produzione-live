'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const t=require('./transport.cjs');
function audio(){const n=24000,b=Buffer.alloc(44+n*2);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(24000,24);b.writeUInt32LE(48000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*2,40);for(let i=0;i<n;i++)b.writeInt16LE(Math.round(Math.sin(i/15)*8000),44+i*2);return b;}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.TEST_CHROME});try{
  const page=await browser.newPage();await page.route('http://127.0.0.1:8799/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Call fixture</title>'}));await page.goto('http://127.0.0.1:8799');
  await page.setContent('<title>Call transport unit fixture</title>');
  await page.evaluate(()=>{
   window.testResult={calls:0,ends:0,physicalMicrophone:0,syntheticTracks:0};
   const collection={lastActiveCall:null,lastEndedCall:null,isInConnectedCall:false};
   const media={getUserMedia:()=>{window.testResult.physicalMicrophone++;throw Error('Physical microphone forbidden');}};
   window.originalMedia=media.getUserMedia;window.originalAudioContext=window.AudioContext;
   const discovery={findMicrophone:async()=>({missingReason:'no-device',selectedDeviceId:null})},bridge={frontendSendAndReceive:()=>{throw Error('Physical capture forbidden');}};
   window.originalDiscovery=discovery.findMicrophone;window.originalCapture=bridge.frontendSendAndReceive;
   const modules={
    WAWebCallCollection:collection,WAGetUserMedia:media,WAWebVoipSilentCapture:discovery,WAWebBackendApi:bridge,
    WAWebVoipMicrophoneInputState:{getMicrophoneInputHasCredibleSignal:()=>window.testCredible!==false},
    WAWebVoipAudioCaptureAndPlayback:{isCurrentAudioInputTrackLive:()=>collection.isInConnectedCall&&window.testResult.syntheticTracks===1},
    WAWebQueryExistsJob:{queryPhoneExists:async phone=>({wid:{_serialized:phone+'@c.us',user:phone}})},
    WAWebVoipStackInterface:{getVoipStackInterface:async()=>({endCall:async id=>{if(collection.lastActiveCall?.id!==id)throw Error('Wrong call ended');window.testResult.ends++;collection.lastEndedCall=collection.lastActiveCall;collection.lastActiveCall=null;collection.isInConnectedCall=false;}})},
    WAWebWamEnumCallTermReason:{CALL_TERM_REASON:{ENDED_BY_USER:1}},
    WAWebWamEnumCallFromUi:{CALL_FROM_UI:{CONVERSATION:1}},WAWebWamEnumLobbyEntryPointType:{LOBBY_ENTRY_POINT_TYPE:{NOT_OPENED:0}},
    WAWebVoipStartCall:{startWAWebVoipCall:async wid=>{
     window.testResult.calls++;
     const permit=await media.getUserMedia({audio:true});permit.getTracks().forEach(t=>t.stop());
     const device=await discovery.findMicrophone();if(device.missingReason)throw Error('Silent fallback selected');
     const stream=await bridge.frontendSendAndReceive('voipAcquireMediaStream',{type:'microphone',selectedDeviceId:device.selectedDeviceId});window.testResult.syntheticTracks=stream.getAudioTracks().length;
     collection.lastActiveCall={id:'owned',outgoing:true,peerJid:wid,getState:()=>window.testOutcome?.accepted?5:3};
     if(window.testOutcome){
      setTimeout(()=>{collection.lastEndedCall={...collection.lastActiveCall,callLogResult:window.testOutcome.result};collection.lastActiveCall=null;},120);
      return;
     }
     setTimeout(()=>{collection.isInConnectedCall=true;},50);
    }}
   };
   window.require=n=>modules[n];
  });
  const states=[],prepared=await t.prepare(page,audio(),'+393331234567',async s=>states.push(s));
  assert.equal(await page.evaluate(async()=>{const c=new AudioContext();await c.setSinkId('');const silent=c.sinkId?.type==='none';await c.close();return silent;}),true);
  await assert.rejects(page.evaluate(g=>window.__lgPickingCall.start(g),{expiresAt:Date.now()-1,kind:'TEST'}),/EXPIRED/);
  assert.equal((await page.evaluate(()=>window.testResult)).calls,0);
  const result=await page.evaluate(g=>window.__lgPickingCall.start(g),{expiresAt:Date.now()+5000,kind:'TEST'});
  assert.equal(result.status,'ANSWERED');assert.equal(result.playback,'COMPLETE');assert.equal(result.nativeMicrophone.nativeStreamRequests,1);
  assert.deepEqual(await page.evaluate(()=>window.testResult),{calls:1,ends:1,physicalMicrophone:0,syntheticTracks:1});
  assert.equal(await page.evaluate(()=>window.require('WAGetUserMedia').getUserMedia===window.originalMedia),true);
  assert.ok(states.some(x=>x.status==='ANSWERED'&&x.ended&&x.playback==='COMPLETE'));
  await t.close(page,prepared);
  assert.equal(await page.evaluate(()=>window.AudioContext===window.originalAudioContext&&!window.__lgPickingAudioClock&&!window.__lgPickingMicrophone&&window.require('WAWebVoipSilentCapture').findMicrophone===window.originalDiscovery&&window.require('WAWebBackendApi').frontendSendAndReceive===window.originalCapture),true);
  for(const [result,accepted,status] of [[2,false,'NO_ANSWER'],[4,false,'REJECTED'],[2,true,'FAILED'],[7,false,'FAILED']]){
   await page.evaluate(o=>{window.testOutcome=o;},{result,accepted});
   const next=await t.prepare(page,audio(),'+393331234567',async()=>{});
   const outcome=await page.evaluate(g=>window.__lgPickingCall.start(g),{expiresAt:Date.now()+5000,kind:'TEST'});
   assert.equal(outcome.status,status);await t.close(page,next);
  }
  await page.evaluate(()=>{window.testOutcome=null;window.testCredible=false;});
  const silent=await t.prepare(page,audio(),'+393331234567',async()=>{});
  const failure=await page.evaluate(g=>window.__lgPickingCall.start(g),{expiresAt:Date.now()+5000,kind:'TEST'});
  assert.equal(failure.playback,'FAILED');await t.close(page,silent);
  await page.evaluate(()=>{window.require('WAWebCallCollection').lastActiveCall={id:'someone-else',getState:()=>3};});
  await assert.rejects(t.prepare(page,audio(),'+393331234567',async()=>{}),/BUSY/);
  assert.equal((await page.evaluate(()=>window.testResult)).ends,2);
  console.log('PASS: preload before dial, expired grant blocked, synthetic-only microphone, confirmed answer and native signal, silent sink and cleanup, native outcomes, unrelated call protected');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
