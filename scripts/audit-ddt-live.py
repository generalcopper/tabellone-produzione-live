"""Read deployed DDT worker metadata and recover its exact application source; no business writes."""
import json, pathlib, subprocess, urllib.request
import google.auth
from google.auth.transport.requests import Request
P='tabellone-produzione-liv-e313e'; R='europe-west8'; S='hub-ddt-automation'
out=pathlib.Path('ddt-live-proof');out.mkdir(exist_ok=True)
c,_=google.auth.default(scopes=['https://www.googleapis.com/auth/cloud-platform']);c.refresh(Request())
def get(url):
 return json.load(urllib.request.urlopen(urllib.request.Request(url,headers={'Authorization':'Bearer '+c.token}),timeout=40))
s=get(f'https://run.googleapis.com/v2/projects/{P}/locations/{R}/services/{S}')
r=get('https://run.googleapis.com/v2/'+s['latestReadyRevision'])
proof={k:s.get(k) for k in ['name','uid','generation','updateTime','latestReadyRevision','latestCreatedRevision','traffic','trafficStatuses','uri','etag','buildConfig']}
proof['containers']=[{'image':x['image'],'envNames':[v['name'] for v in x.get('env',[])],'command':x.get('command'),'args':x.get('args'),'resources':x.get('resources')}for x in r['containers']]
proof['serviceAccount']=r.get('serviceAccount');proof['annotations']=s.get('annotations',{})
(out/'metadata.json').write_text(json.dumps(proof,indent=2)); print(json.dumps(proof))
image=r['containers'][0]['image'];host=image.split('/')[0]
assert host.endswith('.pkg.dev') or host.endswith('gcr.io')
subprocess.run(['gcloud','auth','configure-docker',host,'--quiet'],check=True,capture_output=True)
subprocess.run(['docker','pull',image],check=True,capture_output=True)
id=subprocess.check_output(['docker','create',image],text=True).strip()
try:
 wd=subprocess.check_output(['docker','inspect','--format','{{.Config.WorkingDir}}',id],text=True).strip()
 assert wd.startswith('/') and wd!='/'
 import tempfile,shutil,hashlib
 with tempfile.TemporaryDirectory() as temp:
  subprocess.run(['docker','cp',id+':'+wd+'/.',temp],check=True,capture_output=True)
  dest=out/'source';dest.mkdir(exist_ok=True)
  hashes={}
  for p in pathlib.Path(temp).iterdir():
   if p.is_file() and (p.suffix in {'.mjs','.js','.py'} or p.name in {'package.json','package-lock.json','Dockerfile','requirements.txt'}):
    shutil.copyfile(p,dest/p.name);hashes[p.name]=hashlib.sha256(p.read_bytes()).hexdigest()
  (out/'source-hashes.json').write_text(json.dumps(hashes,indent=2));print(json.dumps({'workingDirectory':wd,'files':hashes}))
finally:subprocess.run(['docker','rm',id],check=True,capture_output=True)
