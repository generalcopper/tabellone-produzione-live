import os,json,hashlib
from pathlib import Path
ROOT=Path(__file__).resolve().parent
RUNTIME=ROOT/'voice-runtime'
os.environ['HF_HOME']=str(RUNTIME/'hf-cache')
os.environ['HF_HUB_DISABLE_TELEMETRY']='1'
os.environ['HF_HUB_DISABLE_PROGRESS_BARS']='1'
from huggingface_hub import snapshot_download,model_info
REPO='Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice'
REVISION='85e237c12c027371202489a0ec509ded67b5e4b5'
DEST=RUNTIME/'models'/'qwen3-tts'
print('Downloading pinned Qwen speech model for local inference',flush=True)
info=model_info(REPO,revision=REVISION,files_metadata=True)
snapshot_download(REPO,revision=REVISION,local_dir=str(DEST),allow_patterns=['*.json','*.txt','*.safetensors'],max_workers=2)
verified=[]
for item in info.siblings:
 p=DEST/item.rfilename
 if not p.is_file():continue
 h=hashlib.sha256()
 with p.open('rb') as f:
  for data in iter(lambda:f.read(8*1024*1024),b''):h.update(data)
 digest=h.hexdigest()
 if item.lfs and digest!=item.lfs.sha256:raise RuntimeError('Model checksum mismatch')
 verified.append({'path':item.rfilename,'sha256':digest,'size':p.stat().st_size})
(RUNTIME/'model-lock.json').write_text(json.dumps({'repo':REPO,'revision':REVISION,'files':verified},indent=2),encoding='utf-8')
print(json.dumps({'modelReady':True,'revision':REVISION,'filesVerified':len(verified)}),flush=True)
