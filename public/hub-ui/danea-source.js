(() => {
  let last=null;
  function render(){
    const title=document.getElementById('daneaSourceTitle'),description=document.getElementById('daneaSourceDescription'),time=document.getElementById('daneaSourceTime');
    if(!title||!last)return;
    const date=new Date(last.sourceAt||''),valid=Number.isFinite(date.getTime()),stale=!valid||Date.now()-date.getTime()>90*60000;
    title.textContent=last.ok&&!stale?'Lettura Danea attiva':'Lettura da verificare';
    description.textContent=last.ok&&!stale?'DDT acquisiti automaticamente, senza caricamento su Drive. Lettura ogni 30 minuti.':'Lo storico resta disponibile. La nuova lettura verrà riprovata automaticamente.';
    time.textContent=valid?'Ultima lettura · '+date.toLocaleString('it-IT',{timeZone:'Europe/Rome',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'In attesa della lettura';
    title.closest('.daneaSourcePanel').classList.toggle('is-warning',!last.ok||stale);
  }
  window.addEventListener('HubDaneaSourceUpdated',event=>{last=event.detail;render();});
  window.addEventListener('HubInventorySession',()=>{last=null;const title=document.getElementById('daneaSourceTitle');if(title)title.textContent='Verifica della lettura…';const time=document.getElementById('daneaSourceTime');if(time)time.textContent='—';});
  document.addEventListener('visibilitychange',render);
})();
