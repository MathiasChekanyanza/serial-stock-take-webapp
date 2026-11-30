import { openDB } from 'idb';

const DB_NAME = 'serial-stocktake-db';
const STORE_NAME = 'app_state';
const STATE_KEY = 'serial-stocktake-v1';

let dbPromise = null;

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      }
    }).catch(() => null);
  }
  return dbPromise;
}

/**
 * Requests persistent browser storage so iOS Safari and Android Chrome
 * do not evict offline count sheets or large serial lists.
 */
export async function requestPersistentStorage() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      await navigator.storage.persist();
    }
  } catch {}
}

/**
 * Loads application state from IndexedDB, seamlessly migrating from legacy
 * localStorage('serial-stocktake-v1') if present.
 */
export async function loadPersistedState() {
  try {
    const db = await getDb();
    if (db) {
      const stored = await db.get(STORE_NAME, STATE_KEY);
      if (stored && typeof stored === 'object') {
        return stored;
      }
    }
  } catch {}

  // Fallback / migration from legacy localStorage
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const db = await getDb();
      if (db && parsed) {
        try { await db.put(STORE_NAME, parsed, STATE_KEY); } catch {}
      }
      return parsed;
    }
  } catch {}

  return null;
}

let writeQueue = Promise.resolve();
let saveDebounceTimer = null;
let latestStateToSave = null;

/**
 * Saves application state asynchronously to IndexedDB (supporting 100k+ serials
 * on iPhone, Android, and Desktop without localStorage's 5 MB quota limit),
 * debounced slightly so rapid scanner keystrokes never stall the UI thread.
 */
export function savePersistedState(stateObj) {
  latestStateToSave = stateObj;
  clearTimeout(saveDebounceTimer);
  saveDebounceTimer = setTimeout(() => {
    const toWrite = latestStateToSave;
    if (!toWrite) return;
    writeQueue = writeQueue
      .then(async () => {
        const db = await getDb();
        if (db) {
          await db.put(STORE_NAME, toWrite, STATE_KEY);
        } else {
          localStorage.setItem(STATE_KEY, JSON.stringify(toWrite));
        }
      })
      .catch(() => {
        try { localStorage.setItem(STATE_KEY, JSON.stringify(toWrite)); } catch {}
      });
  }, 150);
  return writeQueue;
}
