/**
 * Browser-only IndexedDB store for the offline receipt queue.
 * Holds photos the person took while offline, and nothing else.
 */

import { createMemoryStore, type QueueItem, type QueueStore } from "@/lib/mobile/receiptQueue";

const DB_NAME = "akunta-mobile";
const DB_VERSION = 1;
const STORE = "receiptQueue";

let dbPromise: Promise<IDBDatabase> | null = null;
let fallback: QueueStore | null = null;

const promisify = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });

const openDb = () => {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("Could not open IndexedDB"));
      request.onblocked = () => reject(new Error("IndexedDB is blocked"));
    });
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
};

const withStore = async <T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) => {
  const db = await openDb();
  const transaction = db.transaction(STORE, mode);
  // Listen for completion before the request runs, so the event cannot be missed.
  const done = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed"));
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
  });
  const [result] = await Promise.all([promisify(run(transaction.objectStore(STORE))), done]);
  return result;
};

const idbStore: QueueStore = {
  async list() {
    return (await withStore("readonly", (store) => store.getAll())) as QueueItem[];
  },
  async put(item) {
    await withStore("readwrite", (store) => store.put(item));
  },
  async remove(id) {
    await withStore("readwrite", (store) => store.delete(id));
  }
};

/** IndexedDB when the browser has it (private modes may not), memory otherwise. */
export function getQueueStore(): QueueStore {
  if (typeof indexedDB !== "undefined") return idbStore;
  fallback ??= createMemoryStore();
  return fallback;
}

/** True when photos survive a reload, so the UI can say so honestly. */
export function queueIsPersistent(): boolean {
  return typeof indexedDB !== "undefined";
}
