/** What lies on this iPad: IndexedDB, three stores. */
type Store = 'kv' | 'songs' | 'files';
let open: Promise<IDBDatabase> | undefined;

function db(): Promise<IDBDatabase> {
  open ??= new Promise<IDBDatabase>((ok, no) => {
    const r = indexedDB.open('ordo-band', 1);
    r.onupgradeneeded = () => {
      for (const s of ['kv', 'songs', 'files']) r.result.createObjectStore(s);
    };
    r.onsuccess = () => {
      // Safari can end a connection by itself: the next question opens another.
      r.result.onclose = () => {
        open = undefined;
      };
      ok(r.result);
    };
    r.onerror = () => no(r.error);
  }).catch((e) => {
    open = undefined;
    throw e;
  });
  return open;
}

async function run<T>(
  store: Store,
  mode: IDBTransactionMode,
  f: (s: IDBObjectStore) => IDBRequest<T> | undefined,
): Promise<T> {
  const t = (await db()).transaction(store, mode);
  const r = f(t.objectStore(store));
  return new Promise<T>((ok, no) => {
    t.oncomplete = () => ok(r?.result as T);
    t.onerror = () => no(t.error);
    t.onabort = () => no(t.error);
  });
}

export const get = <T>(store: Store, key: string): Promise<T | undefined> =>
  run(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
export const all = <T>(store: Store): Promise<T[]> =>
  run(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
export const keys = (store: Store): Promise<string[]> =>
  run(store, 'readonly', (s) => s.getAllKeys() as IDBRequest<string[]>);
export const put = (store: Store, entries: readonly (readonly [string, unknown])[]): Promise<unknown> =>
  run(store, 'readwrite', (s) => {
    for (const [k, v] of entries) s.put(v, k);
    return undefined;
  });
export const del = (store: Store, ks: readonly string[]): Promise<unknown> =>
  run(store, 'readwrite', (s) => {
    for (const k of ks) s.delete(k);
    return undefined;
  });
export async function wipe(): Promise<void> {
  for (const s of ['kv', 'songs', 'files'] as const) await run(s, 'readwrite', (x) => x.clear());
}
