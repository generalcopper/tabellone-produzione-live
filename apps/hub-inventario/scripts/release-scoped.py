"""Repository operator only: clone LIVE hosting and overlay the Hub files."""
import gzip
import hashlib
import importlib.util
import json
from pathlib import Path
import time
import requests

def download(url):
    r=requests.get(url,timeout=60);r.raise_for_status();return r.content


REPO=Path(__file__).resolve().parents[3]
APP=REPO/'apps/hub-inventario'
spec=importlib.util.spec_from_file_location('hub_gcp',REPO/'local/picking-whatsapp/gcp-api.py')
helper=importlib.util.module_from_spec(spec);spec.loader.exec_module(helper)
PROJECT=helper.PROJECT
BASE='https://firebasehosting.googleapis.com/v1beta1/'
PRIVATE=Path.home()/'Library/Application Support/GeneralCopper/state/hub-inventario-migration'
digest=lambda b:hashlib.sha256(b).hexdigest()

def files(api,version):
    result={};token=''
    while True:
        page=api.call('GET',BASE+version+'/files?pageSize=1000'+('&pageToken='+token if token else ''))
        result.update({x['path']:x['hash'] for x in page.get('files',[])})
        token=page.get('nextPageToken')
        if not token:return result

def release():
    targets={str(p.relative_to(APP/'public')):p.read_bytes() for p in (APP/'public').rglob('*') if p.is_file() and 'public1' not in p.parts}
    theme='templatemo_607_glass_admin/hub_app.js';targets[theme]=(REPO/'public'/theme).read_bytes()
    baseline={'hub_inventario.html':'650ead401cc13efcbb862d1d4924eaca2abf543af92b9dddf3f03f7d104b6f82','hub_app.js':'c951a140555bfa5b54b60a49b1f1156d1382ae95a238ac7674ff821c9a7fe599',theme:digest((PRIVATE/'theme-before.js').read_bytes())}
    api=helper.API();live=api.call('GET',BASE+'sites/'+PROJECT+'/releases?pageSize=1')['releases'][0]['version']['name']
    before=files(api,live);config=api.call('GET',BASE+live).get('config',{})
    for name in targets:
        if name in baseline:
            raw=download('https://'+PROJECT+'.firebaseapp.com/'+name)
            if digest(raw)!=baseline[name]:raise RuntimeError('Live source changed: '+name)
        elif '/'+name in before:raise RuntimeError('New asset already exists live: '+name)
    private={'version':live,'files':before,'config':config};(PRIVATE/'hosting-baseline.json').write_text(json.dumps(private))
    op=api.call('POST',BASE+'sites/'+PROJECT+'/versions:clone',{'sourceVersion':live,'finalize':False})
    for _ in range(45):
        if op.get('done'):break
        time.sleep(1);op=api.call('GET',BASE+op['name'])
    if not op.get('done')or op.get('error'):raise RuntimeError('Clone failed')
    version=op['response']['name']
    if api.call('GET',BASE+version).get('config',{})!=config:raise RuntimeError('Configuration changed')
    compressed={name:gzip.compress(raw,mtime=0) for name,raw in targets.items()}
    hashes={'/'+name:digest(raw)for name,raw in compressed.items()}
    upload=api.call('POST',BASE+version+':populateFiles',{'files':hashes});byhash={digest(raw):raw for raw in compressed.values()}
    for value in upload.get('uploadRequiredHashes',[]):api.call('POST',upload['uploadUrl']+'/'+value,binary=byhash[value])
    if files(api,version)!={**before,**hashes}:raise RuntimeError('Unexpected file changes')
    api.call('PATCH',BASE+version+'?updateMask=status',{'status':'FINALIZED'})
    current=api.call('GET',BASE+'sites/'+PROJECT+'/releases?pageSize=1')['releases'][0]['version']['name']
    if current!=live:raise RuntimeError('Live release changed during preparation')
    result=api.call('POST',BASE+'sites/'+PROJECT+'/releases?versionName='+version,{'message':'Hub Inventario: DDT Danea autenticati, sorgenti separati; altre app preservate'})
    report={'previousVersion':live,'version':version,'changedFiles':list(targets),'preservedFileCount':len(before)-sum('/'+n in before for n in targets),'release':result}
    (PRIVATE/'hosting-release.json').write_text(json.dumps(report,indent=2));print(json.dumps({k:report[k]for k in ['previousVersion','version','preservedFileCount']}))
    for name,raw in targets.items():
        served=download('https://'+PROJECT+'.firebaseapp.com/'+name)
        if served!=raw:raise RuntimeError('Post-release mismatch: '+name)
        target=REPO/'public'/name;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(raw)
    print('All',len(targets),'published files verified')

if __name__=='__main__':release()
