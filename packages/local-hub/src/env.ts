/** What the API is answered from, and how it answers. */
import { newId } from '@ordo/domain';
import { sha256Blob } from '@ordo/importers/sha256.ts';
import type { Job, LibrarySnapshot } from '@ordo/protocol';

/**
 * The hub's REST API answered inside a browser (docs/design/42 step 5), over a library its `LocalHubEnv` keeps:
 *
 * - **the demo** (apps/demo, GitHub Pages; design/26): the sample service and the visitor's changes to it, in a service
 *   worker. What needs the real hub's server tools answers with a clear "not in the demo";
 * - **Booth while its hub is away** (`env.away`, apps/operator `workers/away.worker.ts`): the copy of the hub's library with
 *   the changes made here on top. Only decks, playlists, pictures and videos can be changed; `save` keeps what changed for
 *   the hub.
 *
 * One implementation for both, so what is imported without the hub is what the demo's tests import.
 */
export type LocalHubEnv = {
  library(): Promise<Lib>;
  save(next: Lib): Promise<void>;
  getDoc<T>(key: string): Promise<T | undefined>;
  putDoc(key: string, value: unknown): Promise<void>;
  getFile(hash: string): Promise<Blob | undefined>;
  putFile(hash: string, blob: Blob): Promise<void>;
  deleteFile(hash: string): Promise<void>;
  /** A file that came with the library: never deleted. */
  isSeed(hash: string): boolean;
  /** Where the site's own files are (`demo/files/`, `demo/web-protestant.json`). */
  site(path: string): URL;
  /** The Bible that comes with ordo, where this keeps its own copy. */
  bible?(): Promise<Response>;
  /** The demo's reset. */
  clear?(): Promise<void>;
  /** This is Booth, and its hub is away. */
  away?: boolean;
};

export type Lib = LibrarySnapshot;
export type Res = Response;
export let env: LocalHubEnv;
/** What the API is answered from: one for each worker. */
export function setLocalHub(e: LocalHubEnv): void {
  env = e;
}
export const library = () => env.library();
export const save = (next: Lib) => {
  if (noRoom) throw noRoom;
  return env.save(next);
};
export const getDoc: LocalHubEnv['getDoc'] = (key) => env.getDoc(key);
export const putDoc = (key: string, value: unknown) => env.putDoc(key, value);
/** The disk had no room for a file of this request, whoever made less of it: nothing that would name it is saved. */
let noRoom: Error | undefined;
export const putFile = (hash: string, blob: Blob) =>
  env.putFile(hash, blob).catch((e: Error) => {
    if (e?.name === 'QuotaExceededError') noRoom = e;
    throw e;
  });
/** A request starts: what the one before it had no room for is no matter of its. */
export function startRequest(): void {
  noRoom = undefined;
}
export const deleteFile = (hash: string) => env.deleteFile(hash);

export const json = (body: unknown, status = 200): Res =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
export const fail = (status: number, code: string, message: string): Res =>
  json({ error: { code, message } }, status);
export const noContent = (): Res => new Response(null, { status: 204 });
export const notInDemo = (what: string) =>
  env.away
    ? fail(
        503,
        'no_hub',
        `${what} needs the hub, which this computer cannot reach. Try again once it is back.`,
      )
    : fail(
        501,
        'not_in_demo',
        `${what} needs the ordo hub on a server; it is not available in the browser demo.`,
      );
export class NeedsHub extends Error {}
export const nowIso = () => new Date().toISOString();

/** An output token as the hub mints them (library.ts `newToken`): 32 random bytes, base64url. */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  const i = list.findIndex((x) => x.id === item.id);
  if (i < 0) return [...list, item];
  const out = list.slice();
  out[i] = item;
  return out;
}

export async function sha256(blob: Blob): Promise<string> {
  // A video is hashed as it is read: never held whole.
  if (blob.size > 32 * 1024 * 1024) return sha256Blob(blob);
  const d = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function job(kind: string, result: unknown, log: string[], error?: string): Job {
  const at = nowIso();
  return {
    id: newId(),
    kind,
    state: error ? 'failed' : 'done',
    progress: 1,
    log,
    result,
    error,
    createdAt: at,
    updatedAt: at,
  };
}

export async function saveJob(j: Job): Promise<Job> {
  const jobs = ((await getDoc<Job[]>('jobs')) ?? []).filter((x) => x.id !== j.id).slice(-49);
  await putDoc('jobs', [...jobs, j]);
  return j;
}

/** What a request asks: its method, its path after `/api/v1` and that path's parts. */
export type Ask = { m: string; path: string; seg: string[]; req: Request; url: URL };
/** With the library as it is. */
export type LibraryAsk = Ask & { l: Lib };
