"""Release scoped DDT packaging recognition. Rule configuration and stock are separate operations."""
import base64,copy,datetime,hashlib,json,os,pathlib,subprocess,tempfile,time,urllib.request,urllib.error,ssl
PROJECT='tabellone-produzione-liv-e313e';REGION='europe-west8';SERVICE='hub-ddt-automation'
BASE_IMAGE='europe-west8-docker.pkg.dev/'+PROJECT+'/cloud-run-source-deploy/'+SERVICE+'@sha256:0069062c6a777d12134bfd79d877f1c9721b083ed03c57083e89c4f45c907bda'
BASE_REV='hub-ddt-automation-catalogue-328723999b';NAME=f'projects/{PROJECT}/locations/{REGION}/services/{SERVICE}'
API='https://run.googleapis.com/v2/';OUT=pathlib.Path('docs/releases/hub-ddt-packaging-2026-12-14');OUT.mkdir(parents=True,exist_ok=True)
ROOT=pathlib.Path(__file__).resolve().parent
GCLOUD=['gcloud','--account='+os.environ['GC_DDT_GCLOUD_ACCOUNT'],'--project='+PROJECT]
_token=None;_token_time=0
def call(path,method='GET',data=None):
 global _token,_token_time
 if not _token or time.monotonic()-_token_time>120:
  _token=subprocess.check_output(GCLOUD+['auth','print-access-token'],text=True).strip();_token_time=time.monotonic()
 headers={'Authorization':'Bearer '+_token};body=None
 if data is not None:headers['Content-Type']='application/json';body=json.dumps(data).encode()
 try:
  with urllib.request.urlopen(urllib.request.Request(path if path.startswith('https://')else API+path,method=method,data=body,headers=headers),timeout=45,context=ssl.create_default_context(cafile='/etc/ssl/cert.pem')) as r:return json.load(r)
 except urllib.error.HTTPError as e:
  detail=json.loads(e.read()).get('error',{}).get('message','')
  raise RuntimeError('Cloud API HTTP '+str(e.code)+': '+str(detail)[:1500])from None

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

if not __debug__:raise RuntimeError('Assertions required')
before=call(NAME);assert before['latestReadyRevision'].endswith('/'+BASE_REV),'Live revision changed'
r=call(before['latestReadyRevision']);assert r['containers'][0]['image']==BASE_IMAGE
assert len(before['template']['containers'])==1
baseline_traffic=before.get('trafficStatuses',[]);assert sum(t.get('percent',0)for t in baseline_traffic if t.get('revision')==BASE_REV)==100
sha=os.environ['DDT_SOURCE_SHA'];suffix='packaging-'+sha[:10];revision=SERVICE+'-'+suffix
repo=BASE_IMAGE.split('@')[0];tag=repo+':'+suffix
SOURCE=pathlib.Path(os.environ.get('DDT_SOURCE_DIR',ROOT.parent/'services'/'hub-ddt-automation'))
runtime=['store.mjs','synchronize.mjs','uncoded-packaging.mjs']
tests=['consumption-policy.test.mjs','historical-policy.test.mjs','shared-alias.test.mjs','catalog-match.test.mjs','missing-catalogue.test.mjs','dual-catalogue.test.mjs','uncoded-packaging.test.mjs']
files={name:(SOURCE/name).read_bytes() for name in runtime+tests}
source_hashes={name:hashlib.sha256(subprocess.check_output(['git','show',sha+':services/hub-ddt-automation/'+name])).hexdigest()for name in files}
assert {name:hashlib.sha256(body).hexdigest()for name,body in files.items()}==source_hashes,'Source differs from committed and tested candidate'
baseline_commit='328723999ba11bd235186e19690d5b353878c1ec'
bound=['store.mjs','synchronize.mjs','planner.mjs','catalog-match.mjs','consumption-policy.mjs','shared-alias.mjs']
baseline={name:hashlib.sha256(subprocess.check_output(['git','show',baseline_commit+':services/hub-ddt-automation/'+name])).hexdigest() for name in bound}
checks=' '.join("'"+value+'  /app/'+name+"'"for name,value in baseline.items())
docker='FROM '+BASE_IMAGE+' AS verified\nRUN printf \'%s\\n\' '+checks+' | sha256sum -c -\nCOPY '+' '.join(files)+' /app/\nRUN cd /app && node --test '+' '.join(tests)+'\nFROM '+BASE_IMAGE+'\n'
for name in runtime:docker+='COPY --from=verified /app/'+name+' /app/'+name+'\n'
files['Dockerfile']=docker.encode()
steps=[]
for name,body in files.items():
 encoded=base64.b64encode(body).decode()
 for offset in range(0,len(encoded),7500):
  command="set -euo pipefail\nprintf '%s' '"+encoded[offset:offset+7500]+"' | base64 -d "+('>'if offset==0 else '>>')+' '+name
  steps.append({'name':'gcr.io/cloud-builders/docker','entrypoint':'bash','args':['-c',command]})
steps.append({'name':'gcr.io/cloud-builders/docker','args':['build','--tag',tag,'.']})
build_api=f'https://cloudbuild.googleapis.com/v1/projects/{PROJECT}/locations/{REGION}/builds'
config={'steps':steps,'images':[tag],'serviceAccount':f'projects/{PROJECT}/serviceAccounts/537555699968-compute@developer.gserviceaccount.com','options':{'logging':'CLOUD_LOGGING_ONLY'},'timeout':'600s'}
if os.environ.get('DDT_APPLY')!='publish-tested-candidate':
 print(json.dumps({'preflight':True,'baseline':BASE_REV,'verifiedImage':BASE_IMAGE,'source':sha,'candidate':revision,'steps':len(steps),'files':runtime}))
 raise SystemExit(0)
build_op=call(build_api,'POST',config);build_id=build_op['metadata']['build']['id'];print(json.dumps({'buildId':build_id,'status':'submitted'}),flush=True)
(OUT/'build.json').write_text(json.dumps({'buildId':build_id,'sha':sha}))
for _ in range(100):
 build=call(build_api+'/'+build_id)
 if build['status']=='SUCCESS':break
 if build['status'] in ['FAILURE','INTERNAL_ERROR','TIMEOUT','CANCELLED','EXPIRED']:raise RuntimeError('Cloud Build '+build['status'])
 time.sleep(6)
else:raise RuntimeError('Cloud Build is still running; inspect before retrying')
image=repo+'@'+build['results']['images'][0]['digest'];print(json.dumps({'builtImage':image}),flush=True)
latest=call(NAME);assert latest['etag']==before['etag'],'Concurrent service change; activation stopped'
containers=copy.deepcopy(before['template']['containers']);containers[0]['image']=image
oldtraffic=[{'type':'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION','revision':BASE_REV,'percent':100}]
traffic=oldtraffic+[{'type':'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION','revision':revision,'tag':'ddt-packaging-check','percent':0}]
op=call(NAME+'?updateMask=template.containers,template.revision,traffic','PATCH',{'name':NAME,'etag':before['etag'],'template':{'containers':containers,'revision':revision},'traffic':traffic});wait_op(op)
candidate=call(NAME);assert same_config(before,candidate),'Unrelated service settings changed'
assert sum(t.get('percent',0)for t in candidate['trafficStatuses'] if t.get('revision')==BASE_REV)==100
url=next(t['uri']for t in candidate['trafficStatuses']if t.get('tag')=='ddt-packaging-check')
checks={}
for path,expected in [('/health',200),('/status',401),('/internal/control-center',403)]:
 try:
  with urllib.request.urlopen(url+path,timeout=45,context=ssl.create_default_context(cafile='/etc/ssl/cert.pem'))as response:status=response.status
 except urllib.error.HTTPError as error:status=error.code
 checks[path]=status;assert status==expected,(path,status)
latest=call(NAME);assert latest['etag']==candidate['etag'],'Concurrent deployment before activation'
op=call(NAME+'?updateMask=traffic','PATCH',{'name':NAME,'etag':latest['etag'],'traffic':[{'type':'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION','revision':revision,'percent':100}]});wait_op(op)
after=call(NAME);assert same_config(before,after);assert sum(t.get('percent',0)for t in after['trafficStatuses']if t.get('revision')==revision)==100
proof={'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'baseline':BASE_REV,'baselineImage':BASE_IMAGE,'revision':revision,'image':image,'environmentAndSettingsPreserved':True,'changedFiles':runtime,'sourceSha':sha,'candidateHashes':source_hashes,'businessConfigurationWrites':0,'inventoryWritesFromDeployment':0,'ruleActivation':'Disabled unless configured with a verified packaging rule' ,'checks':checks,'traffic':after['trafficStatuses']}
(OUT/'runtime-deployment.json').write_text(json.dumps(proof,indent=2));print(json.dumps(proof))
