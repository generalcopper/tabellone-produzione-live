"""Apply the owner's confirmed per-product rule with preconditions and a durable backup. Never writes stock directly."""
import datetime,hashlib,json,pathlib,subprocess,time,urllib.request,urllib.error,urllib.parse
P='tabellone-produzione-liv-e313e';KEY='1576__2026-12-07';FP='90FqjqpliYrqPfkRD8Uv';ROOT=pathlib.Path(__file__).resolve().parent
EXPECTED_BOM='de01a06e0740e74749ba6a24667239b08538aeb690efbc08162c4847799ab253'
BASE=f'https://firestore.googleapis.com/v1/projects/{P}/databases/(default)/documents/'
token=subprocess.check_output(['/opt/homebrew/bin/gcloud','--account=ludovicogiarola@gmail.com','--project='+P,'auth','print-access-token'],text=True).strip()
def call(url,method='GET',data=None,missing=False,raw=False):
 h={'Authorization':'Bearer '+token};body=None
 if data is not None:h['Content-Type']='application/json';body=data if isinstance(data,bytes)else json.dumps(data).encode()
 try:
  with urllib.request.urlopen(urllib.request.Request(url,method=method,data=body,headers=h),timeout=45)as r:return r.read()if raw else json.load(r)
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
def value(v):
 if isinstance(v,bool):return {'booleanValue':v}
 if isinstance(v,str):return {'stringValue':v}
 if isinstance(v,int):return {'integerValue':str(v)}
 if isinstance(v,float):return {'doubleValue':v}
 if isinstance(v,list):return {'arrayValue':{'values':[value(x)for x in v]}}
 if isinstance(v,dict):return {'mapValue':{'fields':{k:value(x)for k,x in v.items()}}}
 raise TypeError(type(v))
paths={'product':'finishedProducts/'+FP,'category':'finishedProductCategories/tanica_5_kg','ddt':'daneaDdts/'+KEY,'state':'hubDdtState/'+KEY,'control':'hubDdtAutomation/main'}
docs={k:call(BASE+'orgs/generalcopper/'+path)for k,path in paths.items()}
p,c,d,s,control=(fields(docs[k])for k in ['product','category','ddt','state','control'])
assert p['code']=='Z0-TTHP-C66I' and p['categoryKey']=='tanica_5_kg' and p['uom']=='pz' and not p.get('ddtConsumption')
assert d['key']==KEY and d['xmlHash']=='2113796030' and d['warehouse']=='Primo Piano' and len(d['rows'])==1
assert [(r['code'],r['qty'],r['uom'])for r in d['rows']]==[('Z0-TTHP-C66I',30,'pz')]
assert s['status']=='blocked' and s['code']=='S63570017'
assert call(BASE+'orgs/generalcopper/daneaDdtCompleted/'+KEY,missing=True)is None
assert control['autoEnabled'] and control['importEnabled'] and control['workerOwnsDdt']
# Match the exact canonical signature function used by the tested JavaScript planner.
bom=[{'code':x['code'].strip().lower(),'productId':str(x.get('productId','')),'qty':x.get('qty'),'qtyRaw':str(x.get('qtyRaw','')),'uom':x.get('uom','').strip().lower().removesuffix('.')}for x in c['bom']]
assert hashlib.sha256(json.dumps(bom,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()==EXPECTED_BOM
now=datetime.datetime.now(datetime.timezone.utc).isoformat();policy={'version':1,'approved':True,'approvedBy':'ludovico-owner-confirmation','approvedAt':now,'approvalReference':'DDT 1576: 30 taniche, 30 tappi, 8 scatole; conferma esplicita 2026-12-07','inputUom':'pz','categoryKey':'tanica_5_kg','sourceBomHash':EXPECTED_BOM,'components':[{'code':'S63570017','qty':.25,'uom':'pz','rounding':'ceil'},{'code':'05020067','qty':1,'uom':'pz','rounding':'exact'},{'code':'61210068','qty':1,'uom':'pz','rounding':'exact'}]}
backup=json.dumps({'at':now,'purpose':'before approved DDT consumption policy','documents':docs,'proposedPolicy':policy},ensure_ascii=False).encode()
sha=hashlib.sha256(backup).hexdigest();obj='recovery/2026-12-07-ddt-1576/'+sha+'.json';bucket='hub-inventario-backups-537555699968'
receipt=call('https://storage.googleapis.com/upload/storage/v1/b/'+bucket+'/o?uploadType=media&ifGenerationMatch=0&name='+urllib.parse.quote(obj,safe=''),'POST',backup)
assert int(receipt['size'])==len(backup)
verified=call('https://storage.googleapis.com/storage/v1/b/'+bucket+'/o/'+urllib.parse.quote(obj,safe='')+'?alt=media&generation='+receipt['generation'],raw=True)
assert hashlib.sha256(verified).hexdigest()==sha,'Backup verification failed'
# Single-document field patch with update-time guard; all original category and PF fields stay intact.
# Recheck dependencies after backup; do not activate against a modified DDT or category.
for name in ['category','ddt']:
 fresh=call(BASE+'orgs/generalcopper/'+paths[name]);assert fresh['updateTime']==docs[name]['updateTime'],name+' changed'
policy['backup']={'bucket':bucket,'object':obj,'generation':receipt['generation'],'sha256':sha}
url=BASE+'orgs/generalcopper/'+paths['product']+'?'+urllib.parse.urlencode({'updateMask.fieldPaths':'ddtConsumption','currentDocument.updateTime':docs['product']['updateTime']})
updated=call(url,'PATCH',{'fields':{'ddtConsumption':value(policy)}})
actual=fields(updated);assert actual['ddtConsumption']==policy
assert {k:v for k,v in actual.items()if k!='ddtConsumption'}==p
proof={'at':now,'productCode':p['code'],'productId':FP,'categoryUnchanged':True,'sourceBomHash':EXPECTED_BOM,'confirmedConsumption':{'S63570017':8,'05020067':30,'61210068':30},'backup':policy['backup'],'configurationFieldsChanged':['ddtConsumption'],'inventoryWrites':0,'nextAction':'normal existing scheduler cycle'}
(ROOT/'ddt-live-proof'/'activation.json').write_text(json.dumps(proof,indent=2));print(json.dumps(proof))
