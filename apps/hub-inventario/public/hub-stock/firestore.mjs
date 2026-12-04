// Preserve the installed Firebase API; guard only General Copper stock writes.
export * from 'https://www.gstatic.com/firebasejs/12.7.0/firebase-firestore.js';
import * as native from 'https://www.gstatic.com/firebasejs/12.7.0/firebase-firestore.js';
import { createGuardedFirestore } from './stock-adapter.mjs?v=20261204-guard1';
export const { writeBatch, setDoc, addDoc, updateDoc, deleteDoc, runTransaction } = createGuardedFirestore(native);
