import type { OfflineState } from './service-offline-types';
import { retainOfflineWork } from './service-offline-model';
import { currentStaffRevision } from './staff-session-revision';

const table = 'venueWork';
let connection: Promise<IDBDatabase> | undefined;

function database() {
  if (!connection) {
    connection = new Promise<IDBDatabase>((resolve, reject) => {
      if (!('indexedDB' in globalThis)) { reject(Error('Offline storage is unavailable.')); return; }
      const open = indexedDB.open('restaurant-staff-offline', 1);
      open.onupgradeneeded = () => { if (!open.result.objectStoreNames.contains(table)) open.result.createObjectStore(table, { keyPath: 'key' }); };
      open.onsuccess = () => {
        open.result.onversionchange = () => { open.result.close(); connection = undefined; };
        resolve(open.result);
      };
      open.onerror = () => reject(open.error);
      open.onblocked = () => reject(Error('Offline storage is busy.'));
    });
    connection.catch(() => { connection = undefined; });
  }
  return connection;
}

export async function offlineTransaction(key: string, change?: (value: OfflineState) => OfflineState): Promise<OfflineState> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(table, 'readwrite');
    const store = tx.objectStore(table);
    const request = store.get(key);
    let out: OfflineState;
    let failed: unknown;
    request.onsuccess = () => {
      try {
        const initial = request.result as OfflineState | undefined ?? {
          key, deviceId: crypto.randomUUID(), snapshot: null, edits: [], limited: false,
        };
        const retained = retainOfflineWork(initial, currentStaffRevision(document.cookie), Date.now());
        out = change ? change(retained) : retained;
        out = retainOfflineWork(out, currentStaffRevision(document.cookie), Date.now());
        if (out.snapshot || out.edits.length) store.put(out);
        else if (request.result) store.delete(key);
      } catch (error) {
        failed = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(out);
    tx.onabort = () => reject(failed ?? tx.error ?? Error('Offline storage could not be saved.'));
    tx.onerror = () => reject(failed ?? tx.error ?? Error('Offline storage is unavailable.'));
  });
}

// Sweep identities never opened again on this tablet. Readwrite transactions
// serialize across tabs, preserving queued actions during concurrent sweeps.
export async function pruneOfflineStorage(deniedKey?: string) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(table, 'readwrite');
    const request = tx.objectStore(table).openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const state = cursor.value as OfflineState;
      const actual = currentStaffRevision(document.cookie);
      const next = retainOfflineWork(state, actual, Date.now(), state.key === deniedKey);
      if (next !== state) {
        if (!next.snapshot && !next.edits.length) cursor.delete();
        else cursor.update(next);
      }
      cursor.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? Error('Offline retention failed.'));
    tx.onerror = () => reject(tx.error ?? Error('Offline retention failed.'));
  });
}
