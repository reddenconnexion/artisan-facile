// Base IndexedDB commune aux files d'attente « zone blanche » (photos, devis).
// Une seule base, une seule version : chaque nouveau magasin s'ajoute ici,
// sinon deux modules ouvrant la base à des versions différentes se bloquent
// mutuellement (VersionError).

const DB_NAME = 'artisan-facile-outbox';
const DB_VERSION = 2;
export const PHOTO_STORE = 'photos';
export const QUOTE_STORE = 'quotes';

const openDb = () => new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
        const db = req.result;
        for (const store of [PHOTO_STORE, QUOTE_STORE]) {
            if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: 'id' });
        }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
});

const withStore = async (storeName, mode, fn) => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const req = fn(tx.objectStore(storeName));
        tx.oncomplete = () => { db.close(); resolve(req?.result); };
        tx.onerror = () => { db.close(); reject(tx.error); };
    });
};

/** Magasin clé/valeur minimal (put / all / remove) sur un object store. */
export const createIndexedDbStore = (storeName) => ({
    put: (item) => withStore(storeName, 'readwrite', s => s.put(item)),
    all: () => withStore(storeName, 'readonly', s => s.getAll()),
    remove: (id) => withStore(storeName, 'readwrite', s => s.delete(id)),
});
