/* Private cloud access. Refreshes validated copies; never drives Danea. */
(function(){
  'use strict';
  if(location.protocol==='file:')return;
  const knownHost=location.hostname==='general-copper-centro-operativo.web.app'||location.hostname==='general-copper-centro-operativo.firebaseapp.com';
  if(!knownHost)return;
  const panel=document.createElement('section');panel.className='auth-panel';panel.setAttribute('aria-label','Accesso General Copper');
  panel.innerHTML='<div class="auth-card"><img src="assets/logo general copper.png" alt="General Copper" width="66" height="66"><p class="eyebrow">CENTRO OPERATIVO</p><h1>La tua azienda,<br>in un unico spazio.</h1><p id="auth-message">Connessione all’area aziendale…</p><button id="auth-login" class="button primary" type="button" hidden>Accedi con Google</button><button id="auth-retry" class="button" type="button" hidden>Riprova</button></div>';
  document.body.append(panel);
  const msg=panel.querySelector('#auth-message'),login=panel.querySelector('#auth-login'),retry=panel.querySelector('#auth-retry');
  const controls=document.createElement('div');controls.className='cloud-controls';controls.hidden=true;
  controls.innerHTML='<span id="cloud-account"></span><button type="button" id="cloud-refresh" class="button small">Aggiorna copia</button><button type="button" id="cloud-logout" class="button small">Esci</button><span id="cloud-status" role="status"></span>';
  document.querySelector('.topbar-tools').prepend(controls);
  let auth,api,firebaseApp,user=null,generation=null,sequence=0,job=null,initializing=null,hubReady=false;
  let initialized=false,failures=0,timer=null,authBlocked=false;
  const POLL_MS=60000,REQUEST_MS=30000,INITIAL_MS=45000;
  // The kiosk observes this validated read; it never starts a Danea export.
  function pulse(detail){window.dispatchEvent(new CustomEvent('gc:pulse',{detail:Object.assign({at:Date.now()},detail)}));}
  function report(text,state){
    controls.querySelector('#cloud-status').textContent=text;
    document.documentElement.dataset.connection=state;
    window.dispatchEvent(new CustomEvent('gc:connection',{detail:{state,text,hasCopy:generation!==null}}));
  }
  function schedule(delay){
    clearTimeout(timer);
    timer=setTimeout(()=>{timer=null;if(initialized)check();else initialize();},delay);
  }
  function retryLater(){failures=Math.min(failures+1,5);schedule(Math.min(5000*Math.pow(2,failures-1),POLL_MS));}
  function timeout(promise,ms){
    let t;
    const deadline=new Promise((_,reject)=>{t=setTimeout(()=>reject(new Error('Connessione lenta. Nuovo tentativo automatico…')),ms);});
    return Promise.race([promise,deadline]).finally(()=>clearTimeout(t));
  }
  function cancelJob(){if(job){job.controller.abort();job=null;}}
  function clear(){
    sequence++;cancelJob();generation=null;
    hubReady=false;if(window.GCHubFeed)window.GCHubFeed.stop();
    window.dispatchEvent(new Event('gc:logout'));controls.hidden=true;panel.hidden=false;
  }
  async function fetchBody(url,headers,asText,controller,ms=REQUEST_MS){
    const t=setTimeout(()=>controller.abort(),ms);
    try{
      const response=await fetch(url,{headers,cache:'no-store',signal:controller.signal});
      if(!response.ok){const e=new Error('Connessione temporaneamente non disponibile.');e.status=response.status;throw e;}
      return await(asText?response.text():response.json());
    }finally{clearTimeout(t);}
  }
  async function check(){
    if(!initialized){initialize();return;}
    if(!user||authBlocked||job)return;
    if(navigator.onLine===false){
      report('Connessione assente. Ripresa automatica al ritorno della rete.','offline');
      pulse({ok:false,message:'Connessione assente. Ripresa automatica al ritorno della rete.'});
      if(generation===null){msg.textContent='Connessione assente. Attendo il ritorno della rete…';retry.hidden=false;}
      schedule(POLL_MS);return;
    }
    const current={sequence,user,controller:new AbortController()};job=current;
    const valid=()=>job===current&&sequence===current.sequence&&user===current.user;
    try{
      let token=await timeout(current.user.getIdToken(),REQUEST_MS);
      if(!valid())return;
      let info,changed=false;
      try{info=await fetchBody('/api/status',{Authorization:'Bearer '+token},false,current.controller);}
      catch(e){
        if(e.status!==401||!valid())throw e;
        token=await timeout(current.user.getIdToken(true),REQUEST_MS);
        if(!valid())return;
        info=await fetchBody('/api/status',{Authorization:'Bearer '+token},false,current.controller);
      }
      if(!valid())return;
      if(window.GCHubFeed)window.GCHubFeed.start(firebaseApp,current.user.uid||current.user.email);
      if(!info.available){
        failures=0;schedule(POLL_MS);msg.textContent='Collegamento al registro Hub…';
        if(hubReady){panel.hidden=true;controls.hidden=false;login.hidden=true;retry.hidden=true;controls.querySelector('#cloud-account').textContent=current.user.email;}
        report('Lettura Danea in preparazione','online');pulse({ok:true,changed:false,security:info.security});return;
      }
      if(!info.generation)throw new Error('Lettura priva di versione. Nuovo tentativo automatico…');
      if(generation!==info.generation){
        report('Caricamento della lettura…','loading');
        const text=await fetchBody('/api/snapshot',{Authorization:'Bearer '+token},true,current.controller,90000);
        if(!valid())return;
        window.GCData.parseSnapshot(text);
        window.dispatchEvent(new CustomEvent('gc:snapshot',{detail:{text,name:'Lettura aziendale riservata'}}));
        generation=info.generation;
        changed=true;
      }
      panel.hidden=true;controls.hidden=false;login.hidden=true;retry.hidden=true;
      controls.querySelector('#cloud-account').textContent=current.user.email;
      failures=0;report('Copia verificata','online');schedule(POLL_MS);
      pulse({ok:true,changed,generation:info.generation,security:info.security&&typeof info.security==='object'?info.security:undefined});
    }catch(e){
      if(!valid())return;
      if(e.status===401||e.status===403||['auth/user-disabled','auth/user-token-expired','auth/invalid-user-token'].includes(e.code)){
        authBlocked=true;clear();login.hidden=false;retry.hidden=true;
        msg.textContent='Accesso da rinnovare con l’account Google autorizzato.';
        report('Accesso da rinnovare','auth-required');return;
      }
      const text=navigator.onLine===false?'Connessione assente. Ripresa automatica al ritorno della rete.':
        e.name==='AbortError'?'Connessione lenta. Nuovo tentativo automatico…':(e.message||'Connessione non disponibile. Nuovo tentativo automatico…');
      report(text,navigator.onLine===false?'offline':'retrying');
      pulse({ok:false,message:text});
      if(generation===null&&!hubReady){panel.hidden=false;msg.textContent=text;retry.hidden=false;}
      retryLater();
    }finally{if(job===current)job=null;}
  }
  async function initialize(){
    if(initialized||initializing)return;
    if(navigator.onLine===false){msg.textContent='Connessione assente. Attendo il ritorno della rete…';retry.hidden=false;report(msg.textContent,'offline');schedule(POLL_MS);return;}
    const current={controller:new AbortController()};initializing=current;
    try{
      const config=await fetchBody('/api/config',undefined,false,current.controller);
      const [appModule,authModule]=await timeout(Promise.all([
        import('https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js'),
        import('https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js')
      ]),INITIAL_MS);
      api=authModule;
      const name='general-copper-centro-operativo';
      const app=appModule.getApps().find(a=>a.name===name)||appModule.initializeApp(config.firebase,name);
      firebaseApp=app;
      auth=api.getAuth(app);
      await timeout(api.setPersistence(auth,api.browserLocalPersistence),INITIAL_MS);
      initialized=true;failures=0;
      api.onAuthStateChanged(auth,currentUser=>{
        user=currentUser;authBlocked=false;clear();
        if(currentUser){msg.textContent='Verifica accesso e lettura aziendale…';login.hidden=true;check();}
        else{clearTimeout(timer);msg.textContent='Accedi con il tuo account Google autorizzato.';login.hidden=false;retry.hidden=true;report('Accesso richiesto','auth-required');}
      });
    }catch(e){
      msg.textContent=navigator.onLine===false?'Connessione assente. Attendo il ritorno della rete…':'Collegamento aziendale non disponibile. Nuovo tentativo automatico…';
      retry.hidden=false;report(msg.textContent,'retrying');retryLater();
    }finally{if(initializing===current)initializing=null;}
  }
  function resume(){
    failures=0;clearTimeout(timer);
    if(!initialized){initialize();return;}
    cancelJob();check();
  }
  window.addEventListener('gc:hub',event=>{
    if(!user||authBlocked)return;
    hubReady=!!(event.detail&&event.detail.model);
    if(hubReady){panel.hidden=true;controls.hidden=false;login.hidden=true;retry.hidden=true;controls.querySelector('#cloud-account').textContent=user.email;}
  });
  login.addEventListener('click',async()=>{
    if(!api||!auth){initialize();return;}
    login.disabled=true;
    try{
      const provider=new api.GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});
      const result=await api.signInWithPopup(auth,provider);
      if(authBlocked){user=result.user;authBlocked=false;clear();check();}
    }catch(e){msg.textContent=e.code==='auth/popup-closed-by-user'?'Accesso annullato.':'Accesso non riuscito. Riprova con l’account aziendale.';}
    finally{login.disabled=false;}
  });
  controls.querySelector('#cloud-refresh').addEventListener('click',resume);
  controls.querySelector('#cloud-logout').addEventListener('click',()=>api&&auth&&api.signOut(auth));
  retry.addEventListener('click',resume);
  window.addEventListener('online',resume);
  window.addEventListener('offline',()=>{cancelJob();const text='Connessione assente. Ripresa automatica al ritorno della rete.';report(text,'offline');pulse({ok:false,message:text});schedule(POLL_MS);});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)resume();});
  window.addEventListener('pageshow',e=>{if(e.persisted)resume();});
  initialize();
})();
