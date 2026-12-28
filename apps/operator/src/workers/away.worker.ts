/// <reference lib="webworker" />
/**
 * Booth's own hub while the real one is away (design/42 step 5): the hub's API, answered by `@ordo/local-hub` over the copy
 * of the library the page has. What a request saves goes back with the answer; the page gives it to the core, which keeps it
 * for the hub. Files go into this computer's file store, where the screens find them.
 */
import { CacheApiStore } from '@ordo/cache';
import type { Font, Media, Playlist, Presentation } from '@ordo/domain';
import { handle, setLocalHub } from '@ordo/local-hub';
import type { LibrarySnapshot } from '@ordo/protocol';
import type { LibPatch } from '../core/protocol.ts';
import { applyLibPatch, emptyLibrary } from '../core/libraryStore.ts';
import type { SavedHere } from '../core/waiting.ts';
import { keptBible } from '../lib/bibleCopy.ts';

export type AwayIn = {
  id: number;
  method: string;
  path: string;
  json?: string;
  form?: [string, FormDataEntryValue, string?][];
  /** What changed in the page's library since the last request. */
  lib?: LibPatch;
};
export type AwayOut = { id: number; status: number; body: string; saves: SavedHere[] };

const post = (m: AwayOut) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

let lib = emptyLibrary();
const files = new CacheApiStore('ordo-files');
const docs = new Map<string, unknown>();

const KEYS = [
  ['presentations', 'presentation'],
  ['playlists', 'playlist'],
  ['media', 'media'],
  ['fonts', 'font'],
] as const;
/** Every deck, playlist, media item and font the library has held: anything else in a save is new. */
const seen = new WeakSet<object>();
const see = () => {
  for (const [k] of KEYS) for (const x of lib[k]) seen.add(x);
};

let saves: SavedHere[] = [];
setLocalHub({
  away: true,
  library: async () => lib as unknown as LibrarySnapshot,
  // Another request may have saved something while this one worked, so only what is new in `next` is taken from it.
  save: async (next) => {
    for (const [k, what] of KEYS) {
      const fresh = (next[k] as (Presentation | Playlist | Media | Font)[]).filter((x) => !seen.has(x));
      if (!fresh.length) continue;
      const by = new Map(fresh.map((x) => [x.id, x]));
      const list = lib[k] as (Presentation | Playlist | Media | Font)[];
      const had = new Set(list.map((x) => x.id));
      lib = {
        ...lib,
        [k]: [...list.map((x) => by.get(x.id) ?? x), ...fresh.filter((x) => !had.has(x.id))],
      };
      for (const entity of fresh) saves.push({ what, entity } as SavedHere);
    }
    see();
  },
  getDoc: async <T>(key: string) => docs.get(key) as T | undefined,
  putDoc: async (key, value) => void docs.set(key, value),
  getFile: (hash) => files.get(hash),
  putFile: (hash, blob) => files.put(hash, blob),
  // Kept: something else here may use it, and room is made when files are downloaded.
  deleteFile: async () => undefined,
  isSeed: () => true,
  bible: async () => (await keptBible()) ?? Response.error(),
  site: (path) => new URL(`/${path}`, self.location.origin),
});

let queue: Promise<void> = Promise.resolve();

self.onmessage = (ev: MessageEvent<AwayIn>) => {
  const m = ev.data;
  if (m.lib) {
    lib = applyLibPatch(lib, m.lib);
    see();
  }
  // An import may take minutes and is on its own; the rest is quick and one after the other.
  if (m.path.startsWith('/import/')) void run(m);
  else queue = queue.then(() => run(m));
};

async function run(m: AwayIn): Promise<void> {
  let body: BodyInit | undefined = m.json;
  if (m.form) {
    const fd = new FormData();
    for (const [k, v, name] of m.form)
      if (typeof v === 'string') fd.append(k, v);
      else fd.append(k, v, name);
    body = fd;
  }
  const res = await handle(
    new Request(new URL(`/api/v1${m.path}`, self.location.origin), {
      method: m.method,
      ...(body !== undefined ? { body } : {}),
      ...(m.json !== undefined ? { headers: { 'content-type': 'application/json' } } : {}),
    }),
  );
  const [, kind, id] = m.path.replace(/\?.*$/, '').split('/');
  if (m.method === 'DELETE' && res.ok && KEYS.some(([k]) => k === kind))
    lib = { ...lib, [kind!]: (lib[kind as 'media'] as { id: string }[]).filter((x) => x.id !== id) };
  const out = saves;
  saves = [];
  post({ id: m.id, status: res.status, body: await res.text(), saves: out });
}
