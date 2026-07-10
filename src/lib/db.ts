import type { Collection, IndexedItem } from "./types";

const DB_NAME = "bookmark-brain";
const DB_VERSION = 2;

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("items")) {
        const s = db.createObjectStore("items", { keyPath: "id" });
        s.createIndex("type", "type");
        s.createIndex("category", "category");
      }
      if (!db.objectStoreNames.contains("collections")) {
        db.createObjectStore("collections", { keyPath: "id" });
      }
    };
    req.onsuccess = () => {
      req.result.onclose = () => { dbPromise = null; };
      resolve(req.result);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

function reqAsPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name: string, mode: IDBTransactionMode): Promise<IDBObjectStore> {
  const db = await open();
  return db.transaction(name, mode).objectStore(name);
}

export async function getAllItems(): Promise<IndexedItem[]> {
  return reqAsPromise((await store("items", "readonly")).getAll());
}

export async function getItem(id: string): Promise<IndexedItem | undefined> {
  return reqAsPromise((await store("items", "readonly")).get(id));
}

export async function putItem(item: IndexedItem): Promise<void> {
  await reqAsPromise((await store("items", "readwrite")).put(item));
}

/** Single transaction for the whole batch. */
export async function putItems(items: IndexedItem[]): Promise<void> {
  if (items.length === 0) return;
  const s = await store("items", "readwrite");
  return new Promise((resolve, reject) => {
    const tx = s.transaction;
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    for (const item of items) s.put(item);
  });
}

export async function deleteItem(id: string): Promise<void> {
  await reqAsPromise((await store("items", "readwrite")).delete(id));
}

export async function countItems(): Promise<number> {
  return reqAsPromise((await store("items", "readonly")).count());
}

export async function getAllCollections(): Promise<Collection[]> {
  return reqAsPromise((await store("collections", "readonly")).getAll());
}

export async function putCollection(col: Collection): Promise<void> {
  await reqAsPromise((await store("collections", "readwrite")).put(col));
}

export async function deleteCollection(id: string): Promise<void> {
  await reqAsPromise((await store("collections", "readwrite")).delete(id));
}

// DECISION: not in the spec's method list, but Settings "Wipe local index" needs it.
export async function clearAll(): Promise<void> {
  const db = await open();
  const tx = db.transaction(["items", "collections"], "readwrite");
  tx.objectStore("items").clear();
  tx.objectStore("collections").clear();
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
