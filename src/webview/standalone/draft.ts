// The same standalone HTML also runs directly from disk, without site storage.
export const hosted =
  location.protocol === 'https:' || location.protocol === 'http:';

const store = 'drafts';
const key = 'current';

export function openDraft(): Promise<{ db: IDBDatabase; text: unknown }> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('bordje', 1);
    // A blocked upgrade or stalled browser storage must not lock the editor.
    let stopped = false;
    const timeout = setTimeout(fail, 5000);
    function fail() {
      clearTimeout(timeout);
      stopped = true;
      reject(new Error('Draft unavailable'));
    }
    request.onblocked = request.onerror = fail;
    request.onupgradeneeded = () => request.result.createObjectStore(store);
    request.onsuccess = () => {
      const db = request.result;
      if (stopped) return db.close();
      db.onversionchange = () => db.close();
      try {
        const tx = db.transaction(store);
        const read = tx.objectStore(store).get(key);
        tx.onabort = () => {
          db.close();
          fail();
        };
        tx.oncomplete = () => {
          clearTimeout(timeout);
          if (stopped) db.close();
          else resolve({ db, text: read.result });
        };
      } catch {
        db.close();
        fail();
      }
    };
  });
}

// IndexedDB orders read/write transactions on this store. Issue each one
// immediately and only report success once the transaction commits.
export function writeDraft(
  db: IDBDatabase,
  text: string | null,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    const drafts = tx.objectStore(store);
    if (text === null) drafts.delete(key);
    else drafts.put(text, key);
  });
}
