"""Request a scoped queue retry after confirmed configuration, then verify the existing worker twice."""
import datetime,json,pathlib,subprocess,time,urllib.request,urllib.error,urllib.parse
P='tabellone-produzione-liv-e313e';R='europe-west8';KEY='1576__2026-12-07';ROOT=pathlib.Path(__file__).resolve().parent
BASE=f'https://firestore.googleapis.com/v1/projects/{P}/databases/(default)/documents/'
token=subprocess.check_output(['/opt/homebrew/bin/gcloud','--account=ludovicogiarola@gmail.com','--project='+P,'auth','print-access-token'],text=True).strip()
def call(url,method='GET',data=None,missing=False):
 h={'Authorization':'Bearer '+token};body=None
 if data is not None:h['Content-Type']='application/json';body=json.dumps(data).encode()
 try:
  with urllib.request.urlopen(urllib.request.Request(url,method=method,data=body,headers=h),timeout=45)as r:return json.load(r)
 except urllib.error.HTTPError as e:
  if missing and e.code==404:return None
  raise RuntimeError('API HTTP '+str(e.code)+': '+json.loads(e.read()).get('error',{}).get('message','')[:500])from None

def unpack(v):
 if 'mapValue'in v:return {k:unpack(x)for k,x in v['mapValue'].get('fields',{}).items()}
 if 'arrayValue'in v:return [unpack(x)for x in v['arrayValue'].get('values',[])]
 for k in ['stringValue','booleanValue','integerValue','doubleValue','timestampValue','nullValue']:
  if k in v:return int(v[k])if k=='integerValue'else v[k]
 return None

def fields(doc):return {k:unpack(v)for k,v in doc.get('fields',{}).items()}
def doc(path,raw=False):
 d=call(BASE+'orgs/generalcopper/'+path,missing=True);return d if raw or d is None else fields(d)
def query(collection,select,where=None):
 q={'from':[{'collectionId':collection}],'select':{'fields':[{'fieldPath':x}for x in select]}}
 if where:q['where']={'fieldFilter':{'field':{'fieldPath':where[0]},'op':'EQUAL','value':{'stringValue':where[1]}}}
 return [fields(x['document'])for x in call(BASE+'orgs/generalcopper:runQuery','POST',{'structuredQuery':q})if 'document'in x]
p=doc('finishedProducts/90FqjqpliYrqPfkRD8Uv');assert p['ddtConsumption']['approved']is True and p['ddtConsumption']['sourceBomHash']=='de01a06e0740e74749ba6a24667239b08538aeb690efbc08162c4847799ab253'
ddt=doc('daneaDdts/'+KEY);assert ddt['xmlHash']=='2113796030'
stateRaw=doc('hubDdtState/'+KEY,True);state=fields(stateRaw)
if not doc('daneaDdtCompleted/'+KEY):
 assert state['status']=='blocked' and state['code']=='S63570017'
 update={'fields':{'status':{'stringValue':'pending'},'reason':{'stringValue':'Regola di consumo confermata; nuovo tentativo richiesto'},'retryRequestedAt':{'timestampValue':datetime.datetime.now(datetime.timezone.utc).isoformat()}}}
 url=BASE+'orgs/generalcopper/hubDdtState/'+KEY+'?'+urllib.parse.urlencode([('updateMask.fieldPaths',x)for x in update['fields']]+[('currentDocument.updateTime',stateRaw['updateTime'])])
 call(url,'PATCH',update)
service=call(f'https://run.googleapis.com/v2/projects/{P}/locations/{R}/services/hub-ddt-automation');origins=set(service.get('urls',[])+[service['uri']])
jobs=call(f'https://cloudscheduler.googleapis.com/v1/projects/{P}/locations/{R}/jobs?pageSize=500').get('jobs',[])
known=[j for j in jobs if any(j.get('httpTarget',{}).get('uri','').startswith(origin+'/')for origin in origins)and j['httpTarget']['uri'].endswith('/scheduled')];assert len(known)==1 and known[0]['state']=='ENABLED'
joburl='https://cloudscheduler.googleapis.com/v1/'+known[0]['name']+':run'
call(joburl,'POST',{});print(json.dumps({'requestedNormalCycle':True}),flush=True)
for _ in range(60):
 done=doc('daneaDdtCompleted/'+KEY)
 if done:break
 state=doc('hubDdtState/'+KEY)
 if state['status'] in ['blocked','review']:raise RuntimeError('Worker kept document in review: '+state.get('reason',''))
 time.sleep(2)
else:raise RuntimeError('Normal cycle not completed; inspect before retry')
expected={'S63570017':8,'05020067':30,'61210068':30}
assert done['xmlHash']=='2113796030' and done['autoDischarge'] and len(done['movementIds'])==3 and not done.get('finishedMovementIds') and len(done['consumptionPolicies'])==1
movs=[doc('inventoryMovements/'+x)for x in done['movementIds']]
assert {m['code']:m['qty']for m in movs}==expected
assert all(m['daneaDdtKey']==KEY and m['type']=='OUT' and m['source']=='DaneaXML' and m['operationId']==done['operationId']for m in movs)
assert len(query('inventoryMovements',['qty','code'],('daneaDdtKey',KEY)))==3
assert len(query('hubDdtOperations',['key','action'],('key',KEY)))==1
first=doc('hubDdtAutomation/main');call(joburl,'POST',{})
for _ in range(45):
 control=doc('hubDdtAutomation/main')
 if control.get('lastCheckedAt')!=first.get('lastCheckedAt'):break
 time.sleep(2)
else:raise RuntimeError('Second normal cycle not observed')
again=doc('daneaDdtCompleted/'+KEY);assert again['operationId']==done['operationId'] and again['movementIds']==done['movementIds']
assert len(query('inventoryMovements',['qty','code'],('daneaDdtKey',KEY)))==3 and len(query('hubDdtOperations',['key','action'],('key',KEY)))==1
state=doc('hubDdtState/'+KEY);assert state['status']=='completed' and not state.get('reason') and state.get('diagnostic')is None
cached={x['key']for x in query('daneaDdts',['key'])};complete={x['key']for x in query('daneaDdtCompleted',['key'])};pending=sorted(cached-complete)
proof={'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'key':KEY,'status':state['status'],'consumption':expected,'movements':len(done['movementIds']),'operationId':done['operationId'],'completedAt':done.get('createdAt'),'policyId':done['consumptionPolicies'][0]['policyId'],'repeatedNormalCycleNoDuplicates':True,'pendingCount':len(pending),'pending':pending,'lastCheckedAt':control.get('lastCheckedAt'),'lastError':control.get('lastError'),'source':control.get('source')}
(ROOT/'ddt-live-proof'/'recovered.json').write_text(json.dumps(proof,indent=2));print(json.dumps(proof))
