import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { Profile } from './lib/capabilities.ts';
import type { Layout } from './lib/layout.ts';

/**
 * The page registry (design/28 §3.1 "Code split", design/24 "Bundle budget"): the pages and services the
 * entry does not import statically, each loaded once and then rendered synchronously. Not React.lazy: a
 * Suspense fallback is held at least 300 ms before React reveals the content, even from a warm cache, which
 * made the venue PC's first editor open and its live view after sign-in about 0.3 s slower. A regular device
 * preloads what its capability profile can open at startup (preloadFor, from main.tsx); a phone or the
 * compact layout preloads nothing of the regular set, so it never downloads the editor, the live view, Setup
 * or the settings pages.
 */
export type ChunkState<T> = {
  readonly status: 'idle' | 'loading' | 'loaded' | 'failed';
  readonly value?: T;
  readonly error?: unknown;
};

export type Chunk<T> = {
  /** The module the loader imports (its import() literal; pages.test.ts checks they agree). */
  readonly module: string;
  /** Start (or join) the load. One memoized promise; a rejection clears it, so the next load retries. */
  load(): Promise<T>;
  /** The loaded value, or undefined. */
  get(): T | undefined;
  /** The last load's error until the next load starts. */
  error(): unknown;
  /** The current state (a new object on every change: a useSyncExternalStore snapshot). */
  state(): ChunkState<T>;
  subscribe(fn: () => void): () => void;
};

export function chunk<T>(module: string, load: () => Promise<T>): Chunk<T> {
  let current: ChunkState<T> = { status: 'idle' };
  let pending: Promise<T> | undefined;
  const subs = new Set<() => void>();
  const set = (s: ChunkState<T>) => {
    current = s;
    for (const fn of [...subs]) fn();
  };
  return {
    module,
    load() {
      if (current.status === 'loaded') return Promise.resolve(current.value as T);
      if (pending) return pending;
      set({ status: 'loading' });
      const p = Promise.resolve()
        .then(load)
        .then(
          (value) => {
            pending = undefined;
            set({ status: 'loaded', value });
            return value;
          },
          (error: unknown) => {
            pending = undefined;
            set({ status: 'failed', error });
            throw error;
          },
        );
      pending = p;
      return p;
    },
    get: () => current.value,
    error: () => current.error,
    state: () => current,
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}

/**
 * A chunk's state, loading it (once, in an effect) only while `enabled`: a hook that loaded unconditionally
 * would make a phone fetch regular chunks (the planner's prototype fetched the operate services there).
 */
export function useChunk<T>(c: Chunk<T>, enabled = true): ChunkState<T> {
  const s = useSyncExternalStore(c.subscribe, c.state, c.state);
  useEffect(() => loadIfEnabled(c, enabled), [c, enabled]);
  return s;
}

const noSubscribe = () => () => undefined;

/**
 * A chunk's status, loading it if idle ('loaded' for none): the regular layout's "Getting the library…" gate waits
 * on the page's module, so the page itself must be what starts it when no preload did.
 */
export function useChunkStatus(c: Chunk<unknown> | undefined): ChunkState<unknown>['status'] {
  const status = useSyncExternalStore(
    c?.subscribe ?? noSubscribe,
    () => c?.state().status ?? 'loaded',
    () => c?.state().status ?? 'loaded',
  );
  useEffect(() => {
    if (c) loadIfEnabled(c, true);
  }, [c]);
  return status;
}

/** useChunk's effect: start the load of an idle chunk, only while enabled (a failed one waits for Try again). */
export function loadIfEnabled(c: Chunk<unknown>, enabled: boolean): void {
  if (enabled && c.state().status === 'idle') void c.load().catch(() => undefined);
}

/** The lazily loaded pages: the registry keys App and LibraryView render through PageHost. */
export const PAGES = {
  live: chunk('./views/live/LiveView.tsx', () => import('./views/live/LiveView.tsx').then((m) => m.LiveView)),
  edit: chunk('./views/editor/EditorView.tsx', () =>
    import('./views/editor/EditorView.tsx').then((m) => m.EditorView),
  ),
  plans: chunk('./views/plans/PlansView.tsx', () =>
    import('./views/plans/PlansView.tsx').then((m) => m.PlansView),
  ),
  previews: chunk('./views/editor/PreviewsView.tsx', () =>
    import('./views/editor/PreviewsView.tsx').then((m) => m.PreviewsView),
  ),
  settings: chunk('./views/settings/SettingsView.tsx', () =>
    import('./views/settings/SettingsView.tsx').then((m) => m.SettingsView),
  ),
  setup: chunk('./views/setup/DeviceSetupView.tsx', () =>
    import('./views/setup/DeviceSetupView.tsx').then((m) => m.DeviceSetupView),
  ),
  themes: chunk('./views/library/ThemesTab.tsx', () =>
    import('./views/library/ThemesTab.tsx').then((m) => m.ThemesTab),
  ),
  fonts: chunk('./views/library/FontsTab.tsx', () =>
    import('./views/library/FontsTab.tsx').then((m) => m.FontsTab),
  ),
  import: chunk('./views/library/ImportTab.tsx', () =>
    import('./views/library/ImportTab.tsx').then((m) => m.ImportTab),
  ),
  trash: chunk('./views/library/TrashTab.tsx', () =>
    import('./views/library/TrashTab.tsx').then((m) => m.TrashTab),
  ),
  /** The library's Media tab (B2 Q99.a: out of the first load; its shared parts are views/library/mediaShared.tsx). */
  media: chunk('./views/library/MediaTab.tsx', () =>
    import('./views/library/MediaTab.tsx').then((m) => m.MediaTab),
  ),
  /** The Bible passage over what is live (design/49). */
  bible: chunk('./views/live/BibleDialog.tsx', () =>
    import('./views/live/BibleDialog.tsx').then((m) => m.BibleDialog),
  ),
  /** "Find a song" on the Live page (design/42 step 8). */
  find: chunk('./views/live/FindDialog.tsx', () =>
    import('./views/live/FindDialog.tsx').then((m) => m.FindDialog),
  ),
  /** "What was different", over any page once a service or a rehearsal has ended (services/afterEnd.ts). */
  after: chunk('./views/band/After.tsx', () => import('./views/band/After.tsx').then((m) => m.AfterDialog)),
  /** The library's music playlists (design/41). */
  music: chunk('./views/library/MusicTab.tsx', () =>
    import('./views/library/MusicTab.tsx').then((m) => m.MusicTab),
  ),
  /** The New song dialog, opened from the Presentations tab (B2 Q99.a). */
  newSong: chunk('./views/library/NewSongDialog.tsx', () =>
    import('./views/library/NewSongDialog.tsx').then((m) => m.NewSongDialog),
  ),
  /** "From a template…" on the Presentations tab (design/50). */
  fromTemplate: chunk('./views/library/FromTemplateDialog.tsx', () =>
    import('./views/library/FromTemplateDialog.tsx').then((m) => m.FromTemplateDialog),
  ),
  /** The first-run hub setup (the hub's first account), shown before any sign-in (B2 Q99.a). */
  hubSetup: chunk('./views/auth/SetupView.tsx', () =>
    import('./views/auth/SetupView.tsx').then((m) => m.SetupView),
  ),
  /** A song's words on a phone, in the place of the canvas editor. */
  words: chunk('./views/words/WordsPage.tsx', () =>
    import('./views/words/WordsPage.tsx').then((m) => m.WordsPage),
  ),
  /** The compact layout's frame and P0 views (a phone's shell; never on the venue PC). */
  compact: chunk('./views/compact/index.ts', () => import('./views/compact/index.ts')),
};

export type PageName = keyof typeof PAGES;

/** The operate services: output windows, program views, Stream Deck, MIDI, keys, the cache check. */
export const OPERATE = chunk('./services/operateServices.ts', () => import('./services/operateServices.ts'));

/** The regular pages a device of this capability profile can open (allowedForRole's widest role, operate). */
export const REGULAR_PAGES: Record<Profile, readonly PageName[]> = {
  full: [
    'live',
    'edit',
    'plans',
    'previews',
    'settings',
    'setup',
    'themes',
    'fonts',
    'import',
    'trash',
    'bible',
    'find',
    'after',
    'media',
    'music',
    'newSong',
    'fromTemplate',
    'hubSetup',
  ],
  edit: [
    'edit',
    'plans',
    'previews',
    'settings',
    'themes',
    'fonts',
    'import',
    'trash',
    'media',
    'newSong',
    'fromTemplate',
    'hubSetup',
  ],
};

/** The compact layout's own pages: the compact chunk (its frame and P0 views). */
export const COMPACT_PAGES: readonly PageName[] = ['compact'];

/**
 * What a device loads at startup, beside the session request: a phone (on either layout) or the compact
 * layout loads the compact set; a regular device every regular page its capability profile can open, and the
 * operate services on the full profile. Names only (pages.test.ts); preloadFor starts the loads.
 */
export function preloadSet(
  layout: Layout,
  capabilityProfile: Profile,
  phone: boolean,
): { pages: readonly PageName[]; operate: boolean } {
  if (phone || layout === 'compact') return { pages: COMPACT_PAGES, operate: false };
  return { pages: REGULAR_PAGES[capabilityProfile], operate: capabilityProfile === 'full' };
}

export function preloadFor(layout: Layout, capabilityProfile: Profile, phone: boolean): Chunk<unknown>[] {
  const set = preloadSet(layout, capabilityProfile, phone);
  const chunks: Chunk<unknown>[] = set.pages.map((k) => PAGES[k] as Chunk<unknown>);
  if (set.operate) chunks.push(OPERATE as Chunk<unknown>);
  for (const c of chunks) void c.load().catch(() => undefined);
  return chunks;
}

/** What the venue PC (the full profile, operate role) waits for before its Shell mounts: every regular page and
 * the operate services (App's gate; preloaded from main.tsx in parallel with the session request). */
export const REGULAR_FULL: readonly Chunk<unknown>[] = [
  ...REGULAR_PAGES.full.map((k) => PAGES[k] as Chunk<unknown>),
  OPERATE as Chunk<unknown>,
];

/**
 * What the venue PC's live view and keys cannot run without: the live view and the operate services. Only their
 * failure holds the Shell back (the error card); any other regular page that fails to load is the error of its
 * own page (PageHost), so a library tab that did not load never keeps the venue PC from its live view (review
 * of P0: one failed Import tab fetch stopped the service from starting).
 */
export const VENUE_CRITICAL: readonly Chunk<unknown>[] = [
  PAGES.live as Chunk<unknown>,
  OPERATE as Chunk<unknown>,
];

/**
 * The venue PC's gate over time (App's OperateGate): shut until `gateState` first opens it, then open for good. It
 * exists only so the Shell's first paint finds every regular page loaded; afterwards a page that failed and is
 * loaded again (its Try again: failed -> loading) must not shut it, or the Shell would unmount, stopping its
 * controller and the keys during a service and closing what was open (B2 Q99.a deepen). A critical chunk that has
 * loaded never goes back, so nothing the open gate stands for can change.
 */
export function nextGate(
  open: boolean,
  all: readonly Chunk<unknown>[],
  critical: readonly Chunk<unknown>[],
): { ready: boolean; error?: unknown } {
  return open ? { ready: true } : gateState(all, critical);
}

/** Every chunk a set needs, loaded (true), with the first error if one failed. */
export function setState(chunks: readonly Chunk<unknown>[]): { ready: boolean; error?: unknown } {
  let ready = true;
  for (const c of chunks) {
    const s = c.state();
    if (s.status === 'failed') return { ready: false, error: s.error };
    if (s.status !== 'loaded') ready = false;
  }
  return { ready };
}

/**
 * The venue PC's gate: ready once every chunk has settled (so a page opens with no "Loading…", as before) and the
 * critical ones loaded; the error is a critical chunk's. A failed page that is not critical settles too.
 */
export function gateState(
  all: readonly Chunk<unknown>[],
  critical: readonly Chunk<unknown>[],
): { ready: boolean; error?: unknown } {
  for (const c of critical) {
    const s = c.state();
    if (s.status === 'failed') return { ready: false, error: s.error };
  }
  for (const c of [...all, ...critical]) {
    const st = c.state().status;
    if (st === 'failed' && !critical.includes(c)) continue;
    if (st !== 'loaded') return { ready: false };
  }
  return { ready: true };
}

/**
 * Load the failed chunks again; if one still fails and reloading is safe, reload the page. Chromium (the venue
 * PC's browser) up to at least 153 keeps a failed dynamic import for the life of the document and never fetches it
 * again, so a Try again that only imports again can never succeed there (review of P0, measured; WebKit and Chromium 158
 * fetch again, and the import itself then succeeds: e2e/split-full.spec.ts (g)). The
 * reload happens only when the hub answers (`reachable`: a reload while it is down would leave the browser's
 * own error page) and `safe` says so (no service runs from this page). 'held': a chunk still fails and a
 * service runs from this page, so it did not reload (the page's error says so: PageHost); 'failed': the hub
 * does not answer.
 */
export async function retryOrReload(
  chunks: readonly Chunk<unknown>[],
  deps: { reachable: () => Promise<boolean>; reload: () => void; safe?: () => boolean },
): Promise<'loaded' | 'reloading' | 'held' | 'failed'> {
  const failed = chunks.filter((c) => c.state().status === 'failed');
  const results = await Promise.allSettled(failed.map((c) => c.load()));
  if (results.every((r) => r.status === 'fulfilled')) return 'loaded';
  if (deps.safe && !deps.safe()) return 'held';
  if (!(await deps.reachable().catch(() => false))) return 'failed';
  await forgetFailures();
  deps.reload();
  return 'reloading';
}

/**
 * Ask for the page's preloaded modules again before a reload. Vite loads a chunk by `<link rel="modulepreload">` first, and WebKit
 * (an iPhone, an iPad; measured on 2.52) keeps one that failed in memory: the reloaded page is given the failure and never asks the
 * hub. A plain fetch of the file puts that right. Those that are there come from the browser's cache. 5 s at most.
 */
async function forgetFailures(): Promise<void> {
  if (typeof document === 'undefined') return;
  const links = document.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"]');
  const signal = AbortSignal.timeout(5000);
  await Promise.allSettled(
    [...new Set([...links].map((l) => l.href))].map(async (url) =>
      (await fetch(url, { signal })).arrayBuffer(),
    ),
  );
}

/** Whether the hub answers now (GET /api/v1/health, no cache, 5 s at most). */
export async function hubAnswers(): Promise<boolean> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 5000);
  try {
    const r = await fetch('/api/v1/health', { cache: 'no-store', signal: ctrl.signal });
    return r.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(t);
  }
}

/** Hook form of a set's state, loading each chunk while `enabled` (the full profile's gate in App). */
export function useChunks(
  chunks: readonly Chunk<unknown>[],
  enabled: boolean,
  critical: readonly Chunk<unknown>[] = chunks,
): { ready: boolean; error?: unknown } {
  const key = useSyncExternalStore(
    (fn) => {
      const offs = chunks.map((c) => c.subscribe(fn));
      return () => {
        for (const off of offs) off();
      };
    },
    () => chunks.map((c) => c.state().status).join(),
    () => '',
  );
  useEffect(() => {
    for (const c of chunks) loadIfEnabled(c, enabled);
  }, [chunks, enabled]);
  void key;
  return critical === chunks ? setState(chunks) : gateState(chunks, critical);
}

/**
 * Hook form of the venue PC's gate (`nextGate`): loads each chunk while `enabled`, and once the gate has opened it
 * stays open for this component's life.
 */
export function useGate(
  chunks: readonly Chunk<unknown>[],
  enabled: boolean,
  critical: readonly Chunk<unknown>[],
): { ready: boolean; error?: unknown } {
  const opened = useRef(false);
  useChunks(chunks, enabled, critical);
  const g = nextGate(opened.current, chunks, critical);
  if (g.ready) opened.current = true;
  return g;
}

/** The registry's state for the end-to-end specs: `window.__ordo.pages()`. */
export function pagesState(): { name: string; module: string; status: ChunkState<unknown>['status'] }[] {
  const all: [string, Chunk<unknown>][] = [
    ...(Object.entries(PAGES) as [string, Chunk<unknown>][]),
    ['operate', OPERATE as Chunk<unknown>],
  ];
  return all.map(([name, c]) => ({ name, module: c.module, status: c.state().status }));
}

if (typeof window !== 'undefined') {
  // Added to the object that is there, never spread into a new one (lib/layout.ts does the same).
  const w = window as unknown as { __ordo?: Record<string, unknown> };
  w.__ordo ??= {};
  Object.defineProperty(w.__ordo, 'pages', { configurable: true, enumerable: true, value: pagesState });
}
