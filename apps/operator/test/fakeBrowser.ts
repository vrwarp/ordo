/** As much of a browser's storage and locks as state/copies.ts, state/draftJournal.ts and JsonStore use. */

/** `dbs`: the databases, by name. */
export function fakeIndexedDb(dbs: Map<string, Map<string, unknown>>) {
  const done = (r: object, result?: unknown) => {
    queueMicrotask(() => {
      Object.assign(r, { result });
      (r as { onsuccess?: () => void }).onsuccess?.();
    });
    return r;
  };
  return {
    databases: async () => [...dbs.keys()].map((name) => ({ name, version: 1 })),
    deleteDatabase: (name: string) => {
      dbs.delete(name);
      return done({});
    },
    open: (name: string) => {
      const m = dbs.get(name) ?? new Map<string, unknown>();
      dbs.set(name, m);
      const transaction = () => {
        const tx: { oncomplete?: () => void; objectStore: () => unknown } = {
          objectStore: () => ({
            put: (v: unknown, k: string) => void m.set(k, v),
            get: (k: string) => done({}, m.get(k)),
            delete: (k: string) => void m.delete(k),
            getAllKeys: () => done({}, [...m.keys()]),
          }),
        };
        setTimeout(() => tx.oncomplete?.(), 1);
        return tx;
      };
      return done({}, { objectStoreNames: { contains: () => true }, close: () => {}, transaction });
    },
  };
}
export const web = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
};
/** The browser's locks: `closed` takes those of every tab, as closing them does. */
export function fakeLocks() {
  const held = new Set<{ name: string }>();
  return {
    closed: () => held.clear(),
    request: async (name: string, _o: object, fn: () => Promise<void>) => {
      const lock = { name };
      held.add(lock);
      await fn();
      held.delete(lock);
    },
    query: async () => ({ held: [...held] }),
  };
}
/** The channels between tabs: what one says every other of its name hears, a moment later. */
export function fakeChannels() {
  const all = new Set<Channel>();
  class Channel extends EventTarget {
    onmessage?: (e: MessageEvent) => void;
    readonly name: string;
    constructor(name: string) {
      super();
      this.name = name;
      all.add(this);
      this.addEventListener('message', (e) => this.onmessage?.(e as MessageEvent));
    }
    postMessage(data: unknown): void {
      const to = [...all].filter((c) => c !== this && c.name === this.name);
      queueMicrotask(() => {
        for (const c of to) if (all.has(c)) c.dispatchEvent(new MessageEvent('message', { data }));
      });
    }
    close(): void {
      all.delete(this);
    }
  }
  return Channel;
}
