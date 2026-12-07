import json,urllib.request
import google.auth
from google.auth.transport.requests import Request
p='tabellone-produzione-liv-e313e';c,_=google.auth.default(scopes=['https://www.googleapis.com/auth/cloud-platform']);c.refresh(Request())
def call(url,permissions):
 return json.load(urllib.request.urlopen(urllib.request.Request(url,data=json.dumps({'permissions':permissions}).encode(),headers={'Authorization':'Bearer '+c.token,'Content-Type':'application/json'}),timeout=30)).get('permissions',[])
print(json.dumps({'project':call('https://cloudresourcemanager.googleapis.com/v1/projects/'+p+':testIamPermissions',['cloudbuild.builds.create','run.services.update','storage.objects.create']), 'workerIdentity':call('https://iam.googleapis.com/v1/projects/'+p+'/serviceAccounts/hub-ddt-automation@'+p+'.iam.gserviceaccount.com:testIamPermissions',['iam.serviceAccounts.actAs'])}))
