/* Use an existing explicit gcloud login in memory, or the CI's application credentials. */
import {execFileSync} from 'node:child_process';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {GoogleAuth,OAuth2Client} from 'google-auth-library';
export function openDdtAdminSession(){
  const app=initializeApp({projectId:'tabellone-produzione-liv-e313e'}),db=getFirestore(app);
  const account=process.env.GC_DDT_GCLOUD_ACCOUNT;
  if(account){
    let token;
    try{token=execFileSync('gcloud',['auth','print-access-token','--account='+account],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();}
    catch{throw Error('The explicitly selected gcloud session could not be refreshed');}
    const client=new OAuth2Client();
    client.setCredentials({access_token:token,expiry_date:Date.now()+45*60*1000});
    db.settings({auth:new GoogleAuth({authClient:client}),preferRest:true});
  }
  return {app,db};
}
