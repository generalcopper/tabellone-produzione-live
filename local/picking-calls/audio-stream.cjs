'use strict';
// A preloaded WebAudio buffer keeps playback on the audio thread, avoiding
// timing gaps from JavaScript timers. The call clock uses a silent output sink.
async function installAudioStream(base64){
 if(window.__lgPickingAudio)throw Error('Synthetic audio already owned');
 const bytes=Uint8Array.from(atob(base64),x=>x.charCodeAt(0)),v=new DataView(bytes.buffer);
 const ascii=(offset,n)=>String.fromCharCode(...bytes.subarray(offset,offset+n));
 if(bytes.length<44||ascii(0,4)!=='RIFF'||ascii(8,4)!=='WAVE'||ascii(36,4)!=='data'||
  v.getUint16(20,true)!==1||v.getUint16(22,true)!==1||v.getUint32(24,true)!==24000||v.getUint16(34,true)!==16||
  v.getUint32(40,true)!==bytes.length-44)throw Error('PCM_WAV_REQUIRED');
 const input=new Float32Array((bytes.length-44)/2);let peak=0;
 for(let i=0;i<input.length;i++){input[i]=v.getInt16(44+2*i,true)/32768;peak=Math.max(peak,Math.abs(input[i]));}
 if(input.length<24000||input.length>24000*35||peak<0.02)throw Error('PCM_DURATION_OR_LEVEL_INVALID');
 const context=new AudioContext({sampleRate:48000,sinkId:{type:'none'},latencyHint:'interactive'});
 const buffer=context.createBuffer(1,input.length,24000);buffer.copyToChannel(input,0);
 const master=context.createGain();master.gain.value=1;
 const player=context.createBufferSource();player.buffer=buffer;player.connect(master);
 const destinations=[],stats={streamRequests:0,audioStartedAt:0,completedAt:0};
 let stopped=false,playing=false,startedClock=0;
 player.onended=()=>{if(!stopped)stats.completedAt=Date.now();};
 const source={
  stream(){if(stopped)throw Error('Synthetic audio closed');stats.streamRequests++;const dest=context.createMediaStreamDestination();master.connect(dest);destinations.push(dest);return dest.stream;},
  play(){if(stopped||playing||context.state!=='running')throw Error('Invalid synthetic playback');playing=true;startedClock=context.currentTime;stats.audioStartedAt=Date.now();player.start();},
  stats(){const rendered=playing?Math.max(0,Math.min(buffer.duration,context.currentTime-startedClock)):0;return {...stats,
   frames:Math.floor(context.currentTime*50),voiceFrames:Math.floor(rendered*50),peak:rendered>0?peak:0,writeErrors:0,
   renderedSeconds:rendered,durationSeconds:buffer.duration,ready:!stopped&&context.state==='running'};},
  async close(){if(stopped)return;stopped=true;if(playing)try{player.stop();}catch{}player.disconnect();master.disconnect();
   for(const dest of destinations)dest.stream.getTracks().forEach(t=>t.stop());await context.close();if(window.__lgPickingAudio===source)delete window.__lgPickingAudio;
  }
 };
 window.__lgPickingAudio=source;
 try{await context.resume();const start=context.currentTime;await new Promise(r=>setTimeout(r,150));if(context.currentTime-start<0.05)throw Error('Synthetic audio clock did not start');}
 catch(e){await source.close();throw e;}
 return source.stats();
}
module.exports={installAudioStream};
