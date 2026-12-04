/****************************************************************
     * Firebase (Auth + Firestore + Storage) — Realtime sync
     * - Google login persistente tra pagine (stesso progetto Firebase)
     * - Fornitori + Prodotti + Movimenti inventario in tempo reale
     ****************************************************************/
    import { initializeApp } from "https://www.gstatic.com/firebasejs/12.7.0/firebase-app.js";
    import { initializeAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, signOut, onAuthStateChanged, indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence, browserPopupRedirectResolver } from "https://www.gstatic.com/firebasejs/12.7.0/firebase-auth.js";
    import {initializeFirestore, collection, doc, setDoc, addDoc, deleteDoc, onSnapshot, query, orderBy, serverTimestamp, deleteField, getDocs, runTransaction, updateDoc, getDoc} from "https://www.gstatic.com/firebasejs/12.7.0/firebase-firestore.js";
    import { getStorage, ref as sRef, uploadBytes, getDownloadURL, deleteObject } from "https://www.gstatic.com/firebasejs/12.7.0/firebase-storage.js";

/* START inventory startup helpers */
function inventoryDeadline(promise, ms, message) {
  let timer;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })
  ]).finally(() => clearTimeout(timer));
}

// Module listeners can be registered before Auth restores the session. Start
// their network requests only after verification; discard callbacks from old sessions.
function createInventoryStreams(listen, changed = () => {}) {
  const records = new Set();
  let session = "";
  function stop(record) {
    record.version += 1;
    clearTimeout(record.timer);
    record.timer = null;
    try { record.unsubscribe?.(); } catch (_) {}
    record.unsubscribe = null;
  }
  function start(record) {
    if (!session || record.closed || record.unsubscribe) return;
    const version = ++record.version;
    record.failed = false;
    const current = () => !record.closed && !!session && version === record.version;
    const fail = error => {
      if (!current()) return;
      stop(record);
      record.failed = true;
      record.errorCode = String(error?.code || "unknown").replace(/^firestore\//, "");
      try { record.error?.(error); } finally {
        changed();
        // Firebase already retries temporary network failures. A terminal listener
        // gets only two retries here, e.g. while a restored token propagates.
        if (record.attempts < 2 && !["permission-denied", "failed-precondition", "unauthenticated"].includes(record.errorCode)) {
          const delay = [1500, 4000][record.attempts++];
          record.timer = setTimeout(() => { record.timer = null; start(record); }, delay);
        }
      }
    };
    try {
      const unsubscribe = listen(record.ref, record.options, snapshot => {
        if (!current()) return;
        record.failed = false;
        record.errorCode = "";
        record.next(snapshot);
        changed();
      }, fail);
      if (current()) record.unsubscribe = unsubscribe;
      else unsubscribe?.();
    } catch (error) { fail(error); }
  }
  return {
    subscribe(ref, next, error, options = {}, metadata = {}) {
      const record = { ref, next, error, options, metadata, errorCode: "", version: 0, attempts: 0, closed: false, failed: false };
      records.add(record);
      start(record);
      return () => { record.closed = true; stop(record); records.delete(record); };
    },
    setSession(uid) {
      const next = String(uid || "");
      if (next === session) return;
      session = next;
      records.forEach(record => { stop(record); record.attempts = 0; record.failed = false; record.errorCode = ""; });
      window.dispatchEvent(new CustomEvent("HubInventorySession", { detail: { uid: session } }));
      records.forEach(start);
    },
    retry(restart = false) {
      records.forEach(record => {
        if (!restart && !record.failed) return;
        stop(record);
        record.attempts = 0;
        start(record);
      });
    },
    hasErrors: () => [...records].some(record => !!record.errorCode),
    errors: () => [...records].filter(record => record.errorCode).map(record => ({
      code: record.errorCode, label: record.metadata.label || "Sezioni aggiuntive", scope: record.metadata.scope || "inventory"
    }))
  };
}

function createInventoryRenderQueue(render, renderAnag) {
  let timer = null, all = false, anag = false;
  return (options = {}) => {
    all = all || !!options.all;
    anag = anag || !!options.anag;
    if (timer !== null) return;
    timer = setTimeout(() => {
      const drawAll = all, drawAnag = anag;
      timer = null; all = false; anag = false;
      if (drawAll) render();
      if (drawAnag) renderAnag();
    }, 40);
  };
}
/* END inventory startup helpers */

const inventoryStreams = createInventoryStreams(onSnapshot, () => {
  window.dispatchEvent(new Event("HubInventorySync"));
});

/* ============================================================
   MERGED FILE: mainModule.js + hub_bundle.js
   - hub_bundle.js viene eseguito prima del core, così le view
     (OCR, Inventario, ecc.) sono già presenti quando il core
     prende i riferimenti al DOM.
   ============================================================ */

