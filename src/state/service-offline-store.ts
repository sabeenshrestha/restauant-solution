import type { OfflineState } from './service-offline-types';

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
    const tx = db.transaction(table, change ? 'readwrite' : 'readonly');
    const store = tx.objectStore(table);
    const request = store.get(key);
    let out: OfflineState;
    let failed: unknown;
    request.onsuccess = () => {
      try {
        const initial = request.result as OfflineState | undefined ?? {
          key, deviceId: crypto.randomUUID(), snapshot: null, edits: [], limited: false,
        };
        out = change ? change(initial) : initial;
        if (change) store.put(out);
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
