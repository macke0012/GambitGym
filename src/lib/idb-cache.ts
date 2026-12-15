// Tiny persistent key/value cache on IndexedDB with per-entry expiry. Every call is best effort: when IndexedDB is
// missing (tests, some private modes) or fails, reads miss and writes are dropped — callers never see an error.

const DB_NAME = 'opening-trainer-cache';
const DB_VERSION = 1;
const STORE = 'explorer';

interface Entry<T> {
  value: T;
  /** Epoch ms after which the entry is stale. */
  expires: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

export function idbAvailable(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openDb(): Promise<IDBDatabase | null> {
  if (!idbAvailable()) return Promise.resolve(null);
  dbPromise ??= new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
        purgeExpired(db);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

/** Drop stale entries once per session, in the background. */
function purgeExpired(db: IDBDatabase) {
  try {
    const now = Date.now();
    const req = db.transaction(STORE, 'readwrite').objectStore(STORE).openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      const entry = cursor.value as Partial<Entry<unknown>> | undefined;
      if (!entry || typeof entry.expires !== 'number' || entry.expires <= now) cursor.delete();
      cursor.continue();
    };
  } catch {
    // ignore
  }
}

/** The cached value for `key`, or undefined (missing, expired, or no IndexedDB). */
export async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  return new Promise<T | undefined>((resolve) => {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => {
        const entry = req.result as Entry<T> | undefined;
        resolve(entry && typeof entry.expires === 'number' && entry.expires > Date.now() ? entry.value : undefined);
      };
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

/** Store `value` under `key` for `ttlMs`. Fire and forget. */
export async function idbSet<T>(key: string, value: T, ttlMs: number): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put({ value, expires: Date.now() + ttlMs } satisfies Entry<T>, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Remove everything (e.g. from a "clear cache" button). */
export async function idbClear(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
