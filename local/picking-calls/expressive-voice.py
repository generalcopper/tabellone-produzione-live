import os,json,time,wave,hashlib,threading,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parent
RUNTIME=ROOT/'voice-runtime'
os.environ.update(HF_HOME=str(RUNTIME/'hf-cache'),HF_HUB_OFFLINE='1',TRANSFORMERS_OFFLINE='1',HF_HUB_DISABLE_TELEMETRY='1',TOKENIZERS_PARALLELISM='false',OMP_NUM_THREADS='2',MKL_NUM_THREADS='2')
import psutil
if psutil.virtual_memory().available<4.5*1024**3:raise RuntimeError('Not enough available memory for offline speech preparation')
process=psutil.Process()
if os.name=='nt':process.nice(psutil.BELOW_NORMAL_PRIORITY_CLASS)
started=time.monotonic();done=threading.Event()
def watch():
 while not done.wait(20):
  free=psutil.virtual_memory().available
  print(json.dumps({'preparingLocalVoice':True,'elapsedSeconds':round(time.monotonic()-started),'memoryMB':round(process.memory_info().rss/1024**2),'availableMB':round(free/1024**2)}),flush=True)
  if free<1.5*1024**3:print('Stopping voice preparation to preserve system memory',flush=True);os._exit(3)
threading.Thread(target=watch,daemon=True).start()
try:
 import numpy as np
 import torch
 from qwen_tts import Qwen3TTSModel
 torch.set_num_threads(2);torch.set_num_interop_threads(1);torch.manual_seed(42)
 model=Qwen3TTSModel.from_pretrained(str(RUNTIME/'models'/'qwen3-tts'),device_map='cpu',dtype=torch.bfloat16,attn_implementation='sdpa',local_files_only=True,low_cpu_mem_usage=True)
 if 'italian' not in model.get_supported_languages() or 'ryan' not in model.get_supported_speakers():raise RuntimeError('Required local voice unavailable')
 print(json.dumps({'loadedLocally':True,'speaker':'Ryan','language':'Italian','threads':2}),flush=True)
 phrases={
  'test':"Ciao Ludovico, sono l'assistente di elle gi Trading. Sto provando una voce piu naturale. Mi senti bene?",
  'fba':"Ciao! Ti chiamo da elle gi Trading. Sono le due, e ci sono ancora ordini Amazon effe bi a da completare. Dai un'occhiata a Picking appena riesci. Grazie, e buon lavoro!"
 }
 out=ROOT/'data'/'voice-candidate';out.mkdir(parents=True,exist_ok=True)
 for name,text in phrases.items():
  if len(sys.argv)>1 and name!=sys.argv[1]:continue
  begin=time.monotonic()
  with torch.inference_mode():
   wavs,rate=model.generate_custom_voice(text=text,language='Italian',speaker='Ryan',non_streaming_mode=True,max_new_tokens=360)
  pcm=np.asarray(wavs[0],dtype=np.float32).reshape(-1)
  if rate!=24000 or not np.isfinite(pcm).all() or not 2*rate<len(pcm)<35*rate:raise RuntimeError('Invalid generated speech')
  peak=float(np.max(np.abs(pcm)))
  if peak<0.02:raise RuntimeError('Silent generated speech')
  audible=np.flatnonzero(np.abs(pcm)>0.004)
  pcm=pcm[max(0,int(audible[0])-1200):min(len(pcm),int(audible[-1])+4800)]
  pcm=pcm*min(1.5,0.9/peak)
  fade=min(120,len(pcm)//2);pcm[:fade]*=np.linspace(0,1,fade);pcm[-fade:]*=np.linspace(1,0,fade)
  file=out/(name+'.wav')
  with wave.open(str(file),'wb') as f:f.setnchannels(1);f.setsampwidth(2);f.setframerate(rate);f.writeframes(np.rint(np.clip(pcm,-1,1)*32767).astype('<i2').tobytes())
  meta={'voice':'qwen3_ryan','engine':'qwen3-tts','local':True,'model':'Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice','revision':'85e237c12c027371202489a0ec509ded67b5e4b5','text':text,'sha256':hashlib.sha256(file.read_bytes()).hexdigest(),'durationSeconds':len(pcm)/rate,'generationSeconds':round(time.monotonic()-begin,2),'createdAt':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime())}
  (out/(name+'.json')).write_text(json.dumps(meta,ensure_ascii=False),encoding='utf-8')
  print(json.dumps({k:meta[k] for k in ['voice','durationSeconds','generationSeconds','sha256']}),flush=True)
finally:done.set()
