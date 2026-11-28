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

/**
 * Saves application state asynchronously to IndexedDB (supporting 100k+ serials
 * on iPhone, Android, and Desktop without localStorage's 5 MB quota limit),
 * with best-effort mirror to localStorage for tiny states.
 */
export function savePersistedState(stateObj) {
  const snapshot = JSON.parse(JSON.stringify(stateObj));
  writeQueue = writeQueue
    .then(async () => {
      const db = await getDb();
      if (db) {
        await db.put(STORE_NAME, snapshot, STATE_KEY);
      } else {
        localStorage.setItem(STATE_KEY, JSON.stringify(snapshot));
      }
    })
    .catch(() => {
      try { localStorage.setItem(STATE_KEY, JSON.stringify(snapshot)); } catch {}
    });
  return writeQueue;
}
