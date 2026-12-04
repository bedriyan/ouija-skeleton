/**
 * IndexedDB session store. Records stay on the device: nothing here
 * touches the network.
 */

import { isSessionRecord, type SessionRecord, type SessionStore } from "./session-record.js";

const DB_NAME = "ouija-sessions";
const STORE = "sessions";

function open(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = factory.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE, { keyPath: "id", autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB could not be opened"));
    req.onblocked = () => reject(new Error("IndexedDB is blocked"));
  });
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

export class IndexedDbSessionStore implements SessionStore {
  constructor(private readonly factory: IDBFactory | undefined = typeof indexedDB === "undefined" ? undefined : indexedDB) {}

  private async db(): Promise<IDBDatabase> {
    if (!this.factory) throw new Error("IndexedDB is not available");
    return open(this.factory);
  }

  async save(record: SessionRecord): Promise<void> {
    const db = await this.db();
    try {
      const tx = db.transaction(STORE, "readwrite");
      await wrap(tx.objectStore(STORE).add(record));
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("IndexedDB save failed"));
        tx.onabort = () => reject(tx.error ?? new Error("IndexedDB save aborted"));
      });
    } finally {
      db.close();
    }
  }

  async list(gameId?: string): Promise<SessionRecord[]> {
    const db = await this.db();
    try {
      const all = await wrap(db.transaction(STORE, "readonly").objectStore(STORE).getAll());
      return (all as unknown[])
        .filter(isSessionRecord)
        .filter((r) => gameId === undefined || r.gameId === gameId)
        .sort((a, b) => a.date.localeCompare(b.date));
    } finally {
      db.close();
    }
  }
}
