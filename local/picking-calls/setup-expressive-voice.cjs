'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),{spawnSync}=require('node:child_process');
const root=path.join(__dirname,'voice-runtime');fs.mkdirSync(root,{recursive:true});
const env={...process.env,UV_PYTHON_INSTALL_DIR:path.join(root,'python'),UV_CACHE_DIR:path.join(root,'cache'),UV_NO_PROGRESS:'1',UV_HTTP_TIMEOUT:'60',UV_NO_MODIFY_PATH:'1'};
function run(file,args){const r=spawnSync(file,args,{stdio:'inherit',env,windowsHide:true});if(r.error)throw r.error;if(r.status!==0)throw Error('Local voice setup failed: '+path.basename(file));}
(async()=>{
 const zip=path.join(root,'uv.zip'),uv=path.join(root,'uv.exe');
 if(!fs.existsSync(uv)){
  const r=await fetch('https://github.com/astral-sh/uv/releases/download/0.13.10/uv-x86_64-pc-windows-msvc.zip',{signal:AbortSignal.timeout(120000)});
  if(!r.ok)throw Error('uv download '+r.status);const data=Buffer.from(await r.arrayBuffer());
  if(createHash('sha256').update(data).digest('hex')!=='297b3881fe1adfb922becc2c1613202abb41dc83ea5ff43d472aa087ca1f8683')throw Error('uv integrity check failed');
  fs.writeFileSync(zip,data);run('powershell.exe',['-NoProfile','-Command',"Expand-Archive -LiteralPath '"+zip+"' -DestinationPath '"+root+"' -Force"]);fs.unlinkSync(zip);
 }
 const venv=path.join(root,'venv'),python=path.join(venv,'Scripts','python.exe');
 if(!fs.existsSync(python))run(uv,['venv','--python','3.12.16',venv]);
 run(uv,['pip','install','--python',python,'torch==2.9.1','torchaudio==2.9.1','--index-url','https://download.pytorch.org/whl/cpu']);
 run(uv,['pip','install','--python',python,'-r',path.join(__dirname,'requirements-voice.lock.txt')]);
 console.log('Isolated local speech runtime installed; no system PATH or service modified.');
})().catch(e=>{console.error(e.message);process.exitCode=1;});
