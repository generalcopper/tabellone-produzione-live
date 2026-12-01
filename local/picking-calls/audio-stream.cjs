'use strict';
// Browser-side PCM source, independent of sound cards and AudioContext clocks.
async function installAudioStream(base64){
 if(window.__lgPickingAudio)throw Error('Synthetic audio already owned');
 if(typeof MediaStreamTrackGenerator!=='function'||typeof AudioData!=='function')throw Error('PCM_STREAM_UNAVAILABLE');
 const bytes=Uint8Array.from(atob(base64),x=>x.charCodeAt(0)),v=new DataView(bytes.buffer);
 const ascii=(offset,n)=>String.fromCharCode(...bytes.subarray(offset,offset+n));
 if(bytes.length<44||ascii(0,4)!=='RIFF'||ascii(8,4)!=='WAVE'||ascii(36,4)!=='data'||
  v.getUint16(20,true)!==1||v.getUint16(22,true)!==1||v.getUint32(24,true)!==24000||v.getUint16(34,true)!==16||
  v.getUint32(40,true)!==bytes.length-44)throw Error('PCM_WAV_REQUIRED');
 const input=new Float32Array((bytes.length-44)/2);
 for(let i=0;i<input.length;i++)input[i]=v.getInt16(44+2*i,true)/32768;
 if(input.length<24000||input.length>24000*35)throw Error('PCM_DURATION_INVALID');
 const pcm=new Float32Array(input.length*2);
 for(let i=0;i<input.length;i++){pcm[2*i]=input[i];pcm[2*i+1]=(input[i]+input[Math.min(i+1,input.length-1)])/2;}
 const generator=new MediaStreamTrackGenerator({kind:'audio'}),writer=generator.writable.getWriter();
 const consumers=[],stats={frames:0,voiceFrames:0,streamRequests:0,peak:0,writeErrors:0,audioStartedAt:0,completedAt:0};
 let stopped=false,playing=false,cursor=0,deadline=performance.now(),frame=0;
 const pumping=(async()=>{
  while(!stopped){
   const data=new Float32Array(960);
   if(playing&&cursor<pcm.length){
    const part=pcm.subarray(cursor,cursor+960);data.set(part);cursor+=part.length;stats.voiceFrames++;
    for(const s of part)stats.peak=Math.max(stats.peak,Math.abs(s));
   }
   const audio=new AudioData({format:'f32',sampleRate:48000,numberOfFrames:960,numberOfChannels:1,timestamp:frame*20000,data});
   try{await writer.ready;await writer.write(audio);stats.frames++;frame++;}
   catch(e){if(!stopped)stats.writeErrors++;break;}
   finally{audio.close();}
   if(playing&&cursor>=pcm.length&&!stats.completedAt)stats.completedAt=Date.now();
   deadline+=20;if(performance.now()-deadline>100)deadline=performance.now();
   await new Promise(resolve=>setTimeout(resolve,Math.max(1,deadline-performance.now())));
  }
 })();
 const source={
  stream(){if(stopped)throw Error('Synthetic audio closed');stats.streamRequests++;const clone=generator.clone();consumers.push(clone);return new MediaStream([clone]);},
  play(){if(stopped||playing)throw Error('Invalid synthetic playback');playing=true;stats.audioStartedAt=Date.now();},
  stats(){return {...stats,durationSeconds:pcm.length/48000,ready:generator.readyState==='live'&&stats.writeErrors===0};},
  async close(){if(stopped)return;stopped=true;consumers.forEach(t=>t.stop());generator.stop();await writer.abort().catch(()=>{});await pumping;writer.releaseLock();if(window.__lgPickingAudio===source)delete window.__lgPickingAudio;}
 };
 window.__lgPickingAudio=source;
 const expires=Date.now()+1500;
 while(stats.frames<3&&Date.now()<expires)await new Promise(r=>setTimeout(r,20));
 if(stats.frames<3){await source.close();throw Error('Synthetic clock did not start');}
 return source.stats();
}
module.exports={installAudioStream};
