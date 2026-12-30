import { maxModelBytes, modelKey } from './modelDownload';

// One atomic record, with no independent "downloaded" flag or user images.
// IndexedDB returns a lazy Blob handle when the studio checks availability.
export async function modelCache(write?: Blob | null): Promise<Blob | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('anypet-cutout', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('models');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  try {
    return await new Promise<Blob | undefined>((resolve, reject) => {
      const tx = db.transaction('models', write === undefined ? 'readonly' : 'readwrite');
      const store = tx.objectStore('models');
      let model: Blob | undefined;
      if (write === undefined) {
        const request = store.get(modelKey);
        request.onsuccess = () => {
          const row = request.result;
          if (row?.model instanceof Blob && row.model.size === row.size &&
              row.size > 0 && row.size <= maxModelBytes) model = row.model;
        };
      } else {
        // A single model slot. Clear and put are one transaction, so a quota
        // failure cannot leave a partially written record behind.
        store.clear();
        if (write) {
          try { store.put({ size: write.size, model: write }, modelKey); }
          catch (error) { tx.abort(); reject(error); }
        }
      }
      tx.oncomplete = () => resolve(model);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
