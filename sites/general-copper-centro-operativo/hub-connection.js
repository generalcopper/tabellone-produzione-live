/* Existing Hub data, read only. One listener per source, including the actual Hub DDT queue; no polling of ledgers,
   no imports, no inventory writes, no persistent browser database. */
(function () {
  'use strict';
  if (location.protocol === 'file:' || !/^general-copper-centro-operativo\.(web\.app|firebaseapp\.com)$/.test(location.hostname)) return;
  const H = window.GCHub;
  if (!H) return;
  let current = null, serial = 0, documents = null;
  function emit(detail) { window.dispatchEvent(new CustomEvent('gc:hub', { detail })); }
  function stop() {
    serial++;
    if (current) { current.closed = true; clearTimeout(current.timer); clearTimeout(current.flushTimer); clearTimeout(current.retry); current.unsub.forEach(fn => fn()); current = null; }
    documents = null;
    emit({ model: null, state: 'signed-out', at: Date.now(), reason: 'clear' });
  }
  function start(app, userKey) {
    if (!app || app.options.projectId !== 'tabellone-produzione-liv-e313e' || !userKey) return;
    if (current && current.app === app && current.userKey === userKey) return;
    if (current) stop();
    const s = current = { app, userKey, serial: ++serial, closed: false, blocked: false, unsub: [], maps: {}, server: {}, model: null, verified: 0, heartbeatBusy: false, failures: 0 };
    const valid = () => current === s && !s.closed;
    const publish = (reason = 'hub') => {
      if (!valid()) return;
      const live = !s.blocked && navigator.onLine !== false && s.verified > Date.now() - 150000 && [...H.COLLECTIONS, 'automation'].every(k => s.server[k]);
      if (live) s.model = H.build({ ...s.maps, automation: s.automation }, documents, Date.now());
      emit({ model: s.model, state: s.blocked ? 'denied' : navigator.onLine === false ? 'offline' : live ? 'live' : s.model ? 'retrying' : 'loading', at: Date.now(), verifiedAt: s.verified || null, reason });
    };
    s.publish = publish;
    const flush = (reason = 'hub') => { clearTimeout(s.flushTimer); s.flushTimer = setTimeout(() => publish(reason), 150); };
    const failed = (error, restart = false) => {
      if (!valid()) return;
      if (['permission-denied', 'unauthenticated'].includes(String(error && error.code || '').replace(/^firestore\//, ''))) {
        s.blocked = true; s.model = null; s.maps = {}; s.unsub.forEach(fn => fn()); s.unsub = []; clearTimeout(s.timer); publish('clear'); return;
      }
      s.verified = 0; publish('connection');
      if (restart && !s.retry) s.retry = setTimeout(() => { s.retry=null;initialize(); }, 5000);
    };
    async function initialize() {
      try {
        const round = s.round = (s.round || 0) + 1;
        s.unsub.forEach(fn => fn());s.unsub=[];s.server={};clearTimeout(s.timer);
        const listening = () => valid() && s.round===round;
        const F = await import('https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js');
        if (!listening()) return;
        const db = F.getFirestore(app); // SDK default: memory cache only.
        const autoRef = F.doc(db, 'orgs', 'generalcopper', 'hubDdtAutomation', 'main');
        for (const name of H.COLLECTIONS) {
          s.maps[name] = new Map(); s.server[name] = false;
          s.unsub.push(F.onSnapshot(F.collection(db, 'orgs', 'generalcopper', name), { includeMetadataChanges: true }, snapshot => {
            if (!listening() || s.blocked) return;
            try {
              if (snapshot.size > 100000) throw Error('Hub source too large');
              for (const change of snapshot.docChanges()) {
                if (change.type === 'removed') s.maps[name].delete(change.doc.id);
                else s.maps[name].set(change.doc.id, H.project(name, change.doc.id, change.doc.data()));
              }
              s.server[name] = !snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites;
              if (!s.server[name]) flush('connection');
            } catch (error) { s.server[name] = false; failed(error,true); }
          }, error => { if(listening()){s.server[name] = false; failed(error,true);} }));
        }
        s.unsub.push(F.onSnapshot(autoRef, { includeMetadataChanges: true }, snapshot => {
          if (!listening() || s.blocked) return;
          s.automation = H.project('hubDdtAutomation', 'main', snapshot.exists() ? snapshot.data() : { exists: false });
          s.server.automation = !snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites;
          if (s.server.automation) s.verified = Date.now();
        }, error => { if(listening()){s.server.automation = false; failed(error,true);} }));
        s.unsub.push(F.onSnapshotsInSync(db, () => {if(listening())flush('hub');}));
        let heartbeatBusy = false;
        async function heartbeat() {
          if (!listening() || s.blocked || heartbeatBusy) return;
          heartbeatBusy = true; let timeout;
          try {
            const snapshot = await Promise.race([F.getDocFromServer(autoRef), new Promise((_, no) => { timeout = setTimeout(() => no(Error('Hub connection timeout')), 20000); })]);
            if (!listening() || s.blocked) return;
            s.automation = H.project('hubDdtAutomation', 'main', snapshot.exists() ? snapshot.data() : { exists: false });
            s.verified = Date.now(); s.server.automation = true; flush('heartbeat');
          } catch (error) { if(listening())failed(error); }
          finally { clearTimeout(timeout); heartbeatBusy = false; if (listening() && !s.blocked) s.timer = setTimeout(heartbeat, 60000); }
        }
        s.resume = () => { if (!heartbeatBusy) { clearTimeout(s.timer); heartbeat(); } };
        heartbeat();
      } catch (error) {
        if (!valid()) return;
        s.unsub.forEach(fn => fn()); s.unsub = []; s.server = {};
        failed(error); if (!s.blocked) s.retry = setTimeout(initialize, Math.min(60000, 5000 * 2 ** s.failures++));
      }
    }
    emit({ model: null, state: 'loading', at: Date.now(), reason: 'start' }); initialize();
  }
  window.addEventListener('gc:data', event => {
    const snapshot = event.detail && event.detail.snapshot;
    documents = snapshot ? { documents: (snapshot.documents || []).filter(d => d.type === 'D').map(d => ({ type: 'D', number: d.number, date: d.date })) } : null;
    if (current && current.publish) current.publish('documents');
  });
  window.addEventListener('offline', () => current && current.publish('connection'));
  window.addEventListener('online', () => current && current.resume && current.resume());
  document.addEventListener('visibilitychange', () => { if (!document.hidden && current && current.resume) current.resume(); });
  window.GCHubFeed = Object.freeze({ start, stop });
})();
