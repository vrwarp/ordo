import { DEFAULT_MOTION, DEFAULT_PHONES, DEFAULT_SERVICE_PARTS } from '@ordo/domain';
import { setLocalHub } from '@ordo/local-hub';
import type { LibrarySnapshot } from '@ordo/protocol';
import { clearAll, deleteFile, getDoc, getFile, putDoc, putFile } from './store.ts';

/**
 * The demo hub (apps/demo, GitHub Pages): the hub's REST API answered inside the visitor's browser
 * (`@ordo/local-hub`). The library starts as the sample service bundled with the site (`demo/seed.json`) and every
 * change is kept in IndexedDB. There is no WebSocket: the apps run with `ORDO_DEMO=1` and go live in the browser
 * (design/17 "Going live without the hub").
 */
export { demoParse, demoUsesScene, handle } from '@ordo/local-hub';

let scope = '/';
let lib: LibrarySnapshot | undefined;
let loading: Promise<LibrarySnapshot> | undefined;
const seedFiles = new Set<string>();

export function setScope(s: string): void {
  scope = s;
}

async function seed(): Promise<{ snapshot: LibrarySnapshot; files: string[] }> {
  const r = await fetch(new URL('demo/seed.json', scope));
  if (!r.ok) throw new Error(`seed: HTTP ${r.status}`);
  return (await r.json()) as { snapshot: LibrarySnapshot; files: string[] };
}

async function library(): Promise<LibrarySnapshot> {
  if (lib) return lib;
  loading ??= (async () => {
    const s = await seed();
    for (const f of s.files) seedFiles.add(f);
    const saved = await getDoc<LibrarySnapshot>('lib');
    const l = saved ?? s.snapshot;
    // Phones and generated backgrounds are off in the demo, as on a new hub; a seed or a saved library from before a
    // setting has none.
    lib = {
      ...l,
      settings: {
        ...l.settings,
        phones: l.settings.phones ?? { ...DEFAULT_PHONES },
        motion: l.settings.motion ?? { ...DEFAULT_MOTION },
        music: l.settings.music ?? [],
        serviceParts: l.settings.serviceParts ?? [...DEFAULT_SERVICE_PARTS],
      },
    };
    if (!saved) await putDoc('lib', lib);
    return lib;
  })().finally(() => {
    loading = undefined;
  });
  return loading;
}

setLocalHub({
  library,
  async save(next) {
    next.seq = (next.seq ?? 0) + 1;
    lib = next;
    await putDoc('lib', next);
  },
  getDoc,
  putDoc,
  getFile,
  putFile,
  deleteFile,
  isSeed: (hash) => seedFiles.has(hash),
  site: (path) => new URL(path, scope),
  async clear() {
    // Forget the in-memory library first: if the stores cannot be cleared, the next request must not
    // keep serving the stale one.
    lib = undefined;
    loading = undefined;
    await clearAll();
  },
});
