"""Publish three verified worker modules from the exact live image. No product policies or inventory writes."""
import copy,datetime,hashlib,json,os,pathlib,subprocess,tempfile,time,urllib.request,urllib.error
import google.auth
from google.auth.transport.requests import Request
PROJECT='tabellone-produzione-liv-e313e';REGION='europe-west8';SERVICE='hub-ddt-automation'
BASE_IMAGE='europe-west8-docker.pkg.dev/'+PROJECT+'/cloud-run-source-deploy/'+SERVICE+'@sha256:d999892cf346cf9b27b4b69e42ce675f641eeb7ce62b2f774d10f31db43dd367'
BASE_REV='hub-ddt-automation-00003-q7v';NAME=f'projects/{PROJECT}/locations/{REGION}/services/{SERVICE}'
API='https://run.googleapis.com/v2/';OUT=pathlib.Path('ddt-live-proof');OUT.mkdir(exist_ok=True)
c,_=google.auth.default(scopes=['https://www.googleapis.com/auth/cloud-platform'])
def call(path,method='GET',data=None):
 c.refresh(Request());headers={'Authorization':'Bearer '+c.token};body=None
 if data is not None:headers['Content-Type']='application/json';body=json.dumps(data).encode()
 try:
  with urllib.request.urlopen(urllib.request.Request(API+path,method=method,data=body,headers=headers),timeout=45) as r:return json.load(r)
 except urllib.error.HTTPError as e:raise RuntimeError('Cloud Run HTTP '+str(e.code))from None

def same_config(a,b):
 x=copy.deepcopy(a['template']);y=copy.deepcopy(b['template']);
 for z in [x,y]:z.pop('revision',None);z['containers'][0].pop('image',None)
 return x==y

def run(cmd):
 p=subprocess.run(cmd,capture_output=True,text=True)
 if p.returncode:raise RuntimeError('Command failed: '+cmd[0]+' '+cmd[1]+' '+p.stderr[-1500:])
 return p.stdout.strip()

def wait_op(op):
 for _ in range(90):
  x=call(op['name'])
  if x.get('done'):
   if 'error'in x:raise RuntimeError('Cloud operation failed: '+str(x['error'].get('message')))
   return x
  time.sleep(2)
 raise RuntimeError('Cloud operation did not complete in 3 minutes')

before=call(NAME);assert before['latestReadyRevision'].endswith('/'+BASE_REV),'Live revision changed'
r=call(before['latestReadyRevision']);assert r['containers'][0]['image']==BASE_IMAGE
assert len(before['template']['containers'])==1
baseline_traffic=before.get('trafficStatuses',[]);assert sum(t.get('percent',0)for t in baseline_traffic if t.get('revision')==BASE_REV)==100
sha=os.environ['GITHUB_SHA'];suffix='recover-'+sha[:10];revision=SERVICE+'-'+suffix
repo=BASE_IMAGE.split('@')[0];tag=repo+':'+suffix
run(['gcloud','auth','configure-docker','europe-west8-docker.pkg.dev','--quiet'])
with tempfile.TemporaryDirectory() as tmp:
 root=pathlib.Path(tmp)
 for name in ['planner.mjs','store.mjs','consumption-policy.mjs']:(root/name).write_bytes((pathlib.Path('services/hub-ddt-automation')/name).read_bytes())
 (root/'Dockerfile').write_text('FROM '+BASE_IMAGE+'\nCOPY planner.mjs store.mjs consumption-policy.mjs /app/\n')
 run(['docker','build','--quiet','--tag',tag,tmp]);run(['docker','push',tag])
image=json.loads(run(['docker','inspect','--format','{{json .RepoDigests}}',tag]))[0]
latest=call(NAME);assert latest['etag']==before['etag'],'Concurrent service change; activation stopped'
containers=copy.deepcopy(before['template']['containers']);containers[0]['image']=image
oldtraffic=[{'type':'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION','revision':BASE_REV,'percent':100}]
traffic=oldtraffic+[{'type':'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION','revision':revision,'tag':'ddt-recovery-check','percent':0}]
op=call(NAME+'?updateMask=template.containers,template.revision,traffic','PATCH',{'name':NAME,'etag':before['etag'],'template':{'containers':containers,'revision':revision},'traffic':traffic});wait_op(op)
candidate=call(NAME);assert same_config(before,candidate),'Unrelated service settings changed'
assert sum(t.get('percent',0)for t in candidate['trafficStatuses'] if t.get('revision')==BASE_REV)==100
url=next(t['uri']for t in candidate['trafficStatuses']if t.get('tag')=='ddt-recovery-check')
checks={}
for path,expected in [('/health',200),('/status',401),('/internal/control-center',403)]:
 try:
  with urllib.request.urlopen(url+path,timeout=45)as response:status=response.status
 except urllib.error.HTTPError as error:status=error.code
 checks[path]=status;assert status==expected,(path,status)
latest=call(NAME);assert latest['etag']==candidate['etag'],'Concurrent deployment before activation'
op=call(NAME+'?updateMask=traffic','PATCH',{'name':NAME,'etag':latest['etag'],'traffic':[{'type':'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION','revision':revision,'percent':100}]});wait_op(op)
after=call(NAME);assert same_config(before,after);assert sum(t.get('percent',0)for t in after['trafficStatuses']if t.get('revision')==revision)==100
proof={'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'baseline':BASE_REV,'baselineImage':BASE_IMAGE,'revision':revision,'image':image,'environmentAndSettingsPreserved':True,'changedFiles':['planner.mjs','store.mjs','consumption-policy.mjs'],'businessConfigurationWrites':0,'inventoryWritesFromDeployment':0,'policyActivation':'none: waiting for confirmed physical consumption','checks':checks,'traffic':after['trafficStatuses']}
(OUT/'deployment.json').write_text(json.dumps(proof,indent=2));print(json.dumps(proof))
