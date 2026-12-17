/**
 * Where the encrypted local copies of drafts live (ticket fiabilidad/01). The vault
 * (`local-draft-vault.ts`) encrypts before anything reaches a backend, and validates what it reads
 * back: values come out as `unknown`.
 *
 * In the browser it is IndexedDB, the only browser storage that keeps a `CryptoKey` as a
 * non-extractable key. Where IndexedDB is missing (jsdom, a locked-down browser) the copies live
 * in this tab's memory only, and die with it.
 */
export interface LocalDraftBackend {
  /** The stored key of `owner`, or `undefined`. */
  readKey(owner: string): Promise<unknown>;
  /** Stores `candidate` unless `owner` already has a key, atomically; resolves the stored key. */
  keepKey(owner: string, candidate: CryptoKey): Promise<unknown>;
  deleteKey(owner: string): Promise<void>;
  keyOwners(): Promise<readonly string[]>;
  get(id: string): Promise<unknown>;
  put(id: string, value: unknown): Promise<void>;
  delete(id: string): Promise<void>;
  entries(): Promise<readonly (readonly [string, unknown])[]>;
  /** Deletes every key and every copy, of every user. */
  wipe(): Promise<void>;
}

/** A backend in this tab's memory. */
export function createMemoryBackend(): LocalDraftBackend {
  const keys = new Map<string, CryptoKey>();
  const drafts = new Map<string, unknown>();
  return {
    readKey: async (owner) => keys.get(owner),
    keepKey: async (owner, candidate) => {
      const stored = keys.get(owner) ?? candidate;
      keys.set(owner, stored);
      return stored;
    },
    deleteKey: async (owner) => {
      keys.delete(owner);
    },
    keyOwners: async () => [...keys.keys()],
    get: async (id) => drafts.get(id),
    put: async (id, value) => {
      drafts.set(id, value);
    },
    delete: async (id) => {
      drafts.delete(id);
    },
    entries: async () => [...drafts.entries()],
    wipe: async () => {
      keys.clear();
      drafts.clear();
    },
  };
}

const DATABASE_NAME = "curadesk-local-drafts";
const KEYS = "keys";
const DRAFTS = "drafts";

function settle<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function completion(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB aborted"));
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB failed"));
  });
}

/** The IndexedDB backend; one connection per tab, closed when another tab deletes the database. */
export function createIndexedDbBackend(factory: IDBFactory): LocalDraftBackend {
  let connection: Promise<IDBDatabase> | null = null;

  function open(): Promise<IDBDatabase> {
    connection ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(DATABASE_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(KEYS);
        request.result.createObjectStore(DRAFTS);
      };
      request.onsuccess = () => {
        const db = request.result;
        // Another tab signing out deletes the database: let it.
        db.onversionchange = () => {
          db.close();
          connection = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        connection = null;
        reject(request.error ?? new Error("IndexedDB open failed"));
      };
    });
    return connection;
  }

  async function run<T>(
    store: string,
    mode: IDBTransactionMode,
    operation: (objects: IDBObjectStore) => Promise<T>,
  ): Promise<T> {
    const db = await open();
    const transaction = db.transaction(store, mode);
    const done = completion(transaction);
    const result = await operation(transaction.objectStore(store));
    await done;
    return result;
  }

  return {
    readKey: (owner) => run(KEYS, "readonly", (keys) => settle(keys.get(owner))),
    // One transaction reads and writes, so two tabs creating a first key keep the same one.
    keepKey: (owner, candidate) =>
      run(KEYS, "readwrite", async (keys) => {
        const stored: unknown = await settle(keys.get(owner));
        if (stored !== undefined) {
          return stored;
        }
        await settle(keys.put(candidate, owner));
        return candidate;
      }),
    deleteKey: (owner) =>
      run(KEYS, "readwrite", async (keys) => void (await settle(keys.delete(owner)))),
    keyOwners: (): Promise<readonly string[]> =>
      run(KEYS, "readonly", async (keys) =>
        (await settle(keys.getAllKeys())).filter((key) => typeof key === "string"),
      ),
    get: (id) => run(DRAFTS, "readonly", (drafts) => settle(drafts.get(id))),
    put: (id, value) =>
      run(DRAFTS, "readwrite", async (drafts) => void (await settle(drafts.put(value, id)))),
    delete: (id) =>
      run(DRAFTS, "readwrite", async (drafts) => void (await settle(drafts.delete(id)))),
    entries: () =>
      run(DRAFTS, "readonly", async (drafts) => {
        const [ids, values] = [await settle(drafts.getAllKeys()), await settle(drafts.getAll())];
        return ids.flatMap((id, index): (readonly [string, unknown])[] =>
          typeof id === "string" ? [[id, values[index]]] : [],
        );
      }),
    wipe: async () => {
      const db = await connection?.catch(() => null);
      db?.close();
      connection = null;
      await new Promise<void>((resolve, reject) => {
        const request = factory.deleteDatabase(DATABASE_NAME);
        request.onsuccess = () => resolve();
        // Another tab still holds a connection: the deletion completes once it closes it.
        request.onblocked = () => resolve();
        request.onerror = () => reject(request.error ?? new Error("IndexedDB delete failed"));
      });
    },
  };
}
