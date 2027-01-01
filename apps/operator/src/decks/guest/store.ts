import { CacheApiStore, JsonStore } from '@ordo/cache';
import {
  DEFAULT_AUDIO,
  DEFAULT_GENERAL,
  DEFAULT_GUESTS,
  DEFAULT_NEW_ITEMS,
  DEFAULT_KEYMAP,
  DEFAULT_LOOKS,
  DEFAULT_MOTION,
  DEFAULT_PHONES,
  DEFAULT_SURFACES,
  DEFAULT_THEME,
  type Font,
  type Media,
  type Presentation,
  sha256Bytes,
} from '@ordo/domain';
import type { Folder, LibrarySnapshot } from '@ordo/protocol';
import { clearDocumentFonts } from '../../services/fonts.ts';
import { thumbs } from '../../services/thumbs.ts';
import { tellShows } from '../../state/copies.ts';
import { forgetLastWords } from '../../state/draftJournal.ts';
import { GUEST_SCOPE } from '../../state/session.ts';

/**
 * Isolated browser-local storage for Guest Decks:
 * - IndexedDB: 'ordo-guest-decks' (library state) + 'ordo-guest-core' (core worker state)
 * - Cache API: 'ordo-guest-files' (media and font blobs keyed by SHA-256)
 * Never touches 'ordo-operator', 'ordo-files', or any signed-in person's scoped stores.
 */
export const GUEST_DECKS_DB = 'ordo-guest-decks';
export const GUEST_CORE_DB = 'ordo-guest-core';
export const GUEST_FILES_CACHE = 'ordo-guest-files';
const SNAPSHOT_KEY = 'guest-library-v1';

export const GUEST_MAX_FILE_BYTES = 100 * 1024 * 1024;
export const GUEST_MAX_TOTAL_BYTES = 500 * 1024 * 1024;

/** Active web content types that must NEVER be served from a same-origin blob: URL. */
const ACTIVE_MIME =
  /^(?:image\/svg\+xml|text\/html|application\/xhtml\+xml|application\/xml|text\/xml|text\/javascript|application\/javascript)$/i;

/** Strict MIME allowlist for blob: URLs — never allow SVG, HTML, or active scripts same-origin. */
const SAFE_BLOB_MIME =
  /^(?:image\/(?:png|jpeg|webp|gif|bmp|avif)|video\/[\w.+-]+|audio\/[\w.+-]+|font\/[\w.+-]+|application\/(?:font-woff|font-woff2|vnd\.ms-fontobject|x-font-ttf|x-font-opentype|octet-stream))$/i;

export function isSafeGuestMime(mime: string): boolean {
  const base = mime.split(';')[0]!.trim().toLowerCase();
  if (!base || ACTIVE_MIME.test(base)) return false;
  return SAFE_BLOB_MIME.test(base);
}

export type GuestLibraryDoc = {
  seq: number;
  presentations: Presentation[];
  media: Media[];
  fonts: Font[];
  folders: Folder[];
};

const EMPTY_DOC = (): GuestLibraryDoc => ({
  seq: 1,
  presentations: [],
  media: [],
  fonts: [],
  folders: [],
});

const docStore = new JsonStore(GUEST_DECKS_DB);
const fileStore = new CacheApiStore(GUEST_FILES_CACHE);
const blobUrls = new Map<string, string>();
let cachedDoc: GuestLibraryDoc | undefined;

export function guestSnapshotFromDoc(doc: GuestLibraryDoc): LibrarySnapshot {
  return {
    seq: doc.seq,
    presentations: doc.presentations,
    playlists: [],
    media: doc.media,
    fonts: doc.fonts,
    themes: [DEFAULT_THEME],
    folders: doc.folders,
    settings: {
      general: { ...DEFAULT_GENERAL, defaultThemeId: DEFAULT_THEME.id },
      looks: DEFAULT_LOOKS,
      outputs: [],
      audio: DEFAULT_AUDIO,
      keymap: DEFAULT_KEYMAP,
      surfaces: DEFAULT_SURFACES,
      phones: DEFAULT_PHONES,
      motion: DEFAULT_MOTION,
      guests: DEFAULT_GUESTS,
      newItems: DEFAULT_NEW_ITEMS,
    },
  };
}

export async function loadGuestDoc(): Promise<GuestLibraryDoc> {
  if (cachedDoc) return cachedDoc;
  const saved = await docStore.get<GuestLibraryDoc>(SNAPSHOT_KEY).catch(() => undefined);
  cachedDoc = saved && Array.isArray(saved.presentations) ? saved : EMPTY_DOC();
  return cachedDoc;
}

export async function saveGuestDoc(next: GuestLibraryDoc): Promise<GuestLibraryDoc> {
  const updated: GuestLibraryDoc = { ...next, seq: (next.seq ?? 0) + 1 };
  cachedDoc = updated;
  await docStore.set(SNAPSHOT_KEY, updated);
  return updated;
}

/** List guest decks saved in this browser (safe to call from trusted Decks for ClaimDialog). */
export async function listGuestDecks(): Promise<Presentation[]> {
  const doc = await loadGuestDoc();
  return doc.presentations.filter((p) => !p.archived);
}

export async function hasGuestDecks(): Promise<boolean> {
  return (await listGuestDecks()).length > 0;
}

/** Pure-JS SHA-256 hex digest (works on plain HTTP LANs where crypto.subtle is unavailable). */
export async function hashBlob(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  return sha256Bytes(buf);
}

/** Store a verified safe blob in ordo-guest-files and register its in-memory blob: URL. */
export async function putGuestFile(blob: Blob, mime: string): Promise<{ hash: string; bytes: number }> {
  if (!isSafeGuestMime(mime)) {
    throw new Error(`Unsupported or unsafe file type for Guest Mode: ${mime || 'unknown'}`);
  }
  if (blob.size > GUEST_MAX_FILE_BYTES) {
    throw new Error('File is larger than the 100 MB Guest Mode limit.');
  }
  const doc = await loadGuestDoc();
  const currentTotal =
    doc.media.reduce((n, m) => n + (m.original?.bytes ?? 0) + (m.delivery?.bytes ?? 0), 0) +
    doc.fonts.reduce((n, f) => n + (f.file?.bytes ?? 0), 0);
  if (currentTotal + blob.size > GUEST_MAX_TOTAL_BYTES) {
    throw new Error('Guest Mode storage is full (500 MB limit). Export or delete older decks first.');
  }
  const hash = await hashBlob(blob);
  const typed = blob.type === mime ? blob : new Blob([blob], { type: mime });
  await fileStore.put(hash, typed);
  registerBlobUrl(hash, typed);
  return { hash, bytes: typed.size };
}

function registerBlobUrl(hash: string, blob: Blob): string {
  const existing = blobUrls.get(hash);
  if (existing) return existing;
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return '';
  const url = URL.createObjectURL(blob);
  blobUrls.set(hash, url);
  return url;
}

export function guestFileUrl(hash: string): string {
  return blobUrls.get(hash) ?? '';
}

/** Read a guest file directly from ordo-guest-files (used by ClaimDialog & deckFile.ts). */
export async function readGuestFile(hash: string): Promise<Blob> {
  const blob = await fileStore.get(hash);
  if (!blob) throw new Error(`Guest file ${hash.slice(0, 8)} is missing from browser storage.`);
  return blob;
}

/** Hydrate blob: URLs for every media/font hash currently referenced in ordo-guest-decks. */
export async function hydrateGuestBlobUrls(): Promise<void> {
  const doc = await loadGuestDoc();
  const hashes = new Set<string>();
  for (const m of doc.media) {
    if (m.original?.hash) hashes.add(m.original.hash);
    if (m.delivery?.hash) hashes.add(m.delivery.hash);
    if (m.poster?.hash) hashes.add(m.poster.hash);
  }
  for (const f of doc.fonts) {
    if (f.file?.hash) hashes.add(f.file.hash);
  }
  await Promise.all(
    [...hashes].map(async (h) => {
      if (blobUrls.has(h)) return;
      const b = await fileStore.get(h).catch(() => undefined);
      if (b && isSafeGuestMime(b.type || 'application/octet-stream')) registerBlobUrl(h, b);
    }),
  );
}

export function revokeAllGuestBlobUrls(): void {
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    for (const u of blobUrls.values()) URL.revokeObjectURL(u);
  }
  blobUrls.clear();
}

function referencedHashes(doc: GuestLibraryDoc): Set<string> {
  const out = new Set<string>();
  for (const m of doc.media) {
    if (m.original?.hash) out.add(m.original.hash);
    if (m.delivery?.hash) out.add(m.delivery.hash);
    if (m.poster?.hash) out.add(m.poster.hash);
  }
  for (const f of doc.fonts) {
    if (f.file?.hash) out.add(f.file.hash);
  }
  return out;
}

/** Remove specific guest decks (after ClaimDialog imports them) and prune unreferenced blobs. */
export async function removeGuestDecks(ids: readonly string[]): Promise<void> {
  if (!ids.length) return;
  const drop = new Set(ids);
  const doc = await loadGuestDoc();
  const remaining = doc.presentations.filter((p) => !drop.has(p.id));
  const usedMedia = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === 'string') usedMedia.add(v);
    else if (Array.isArray(v)) for (const x of v) walk(x);
    else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x);
  };
  walk(remaining);
  const media = doc.media.filter((m) => usedMedia.has(m.id));
  const nextDoc = await saveGuestDoc({
    ...doc,
    presentations: remaining,
    media,
    fonts: remaining.length ? doc.fonts : [],
  });
  const keepHashes = referencedHashes(nextDoc);
  if (typeof caches !== 'undefined') {
    try {
      const c = await caches.open(GUEST_FILES_CACHE);
      const reqs = await c.keys();
      for (const req of reqs) {
        const m = /\/__ordo_cache\/([^/?#]+)$/.exec(req.url);
        const h = m?.[1];
        if (!h || keepHashes.has(h)) continue;
        await c.delete(req);
        const u = blobUrls.get(h);
        if (u && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function')
          URL.revokeObjectURL(u);
        blobUrls.delete(h);
      }
    } catch {
      /* ignore */
    }
  }
}

function deleteIdb(name: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return Promise.resolve();
  return new Promise((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Completely wipe all Guest Mode data across IDB, Cache API, drafts, fonts, thumbs, and show output caches. */
export async function clearGuestData(): Promise<void> {
  try {
    tellShows({ who: GUEST_SCOPE });
  } catch {
    /* ignore */
  }
  revokeAllGuestBlobUrls();
  clearDocumentFonts();
  thumbs.configure({ cacheName: 'ordo-files', guest: false });
  cachedDoc = undefined;
  await Promise.all([
    deleteIdb(GUEST_DECKS_DB),
    deleteIdb(GUEST_CORE_DB),
    deleteIdb(`ordo-drafts:${GUEST_SCOPE}`),
    typeof caches !== 'undefined' ? caches.delete(GUEST_FILES_CACHE).catch(() => false) : Promise.resolve(),
  ]);
  try {
    localStorage.removeItem(`ordo-drafts-removed:${GUEST_SCOPE}`);
    forgetLastWords(GUEST_SCOPE);
  } catch {
    /* ignore */
  }
  // Clean output show caches: full wipe on dedicated decks.* host, show-* keys only on shared bare-domain origin.
  const dedicatedDecks = typeof location !== 'undefined' && location.hostname.startsWith('decks.');
  if (dedicatedDecks) {
    await deleteIdb('ordo-output');
    try {
      const root = await navigator.storage?.getDirectory?.();
      await root?.removeEntry('ordo-cache', { recursive: true }).catch(() => undefined);
    } catch {
      /* ignore */
    }
  } else if (typeof indexedDB !== 'undefined') {
    await new Promise<void>((resolve) => {
      try {
        const req = indexedDB.open('ordo-output');
        req.onerror = () => resolve();
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('kv')) {
            db.close();
            resolve();
            return;
          }
          const tx = db.transaction('kv', 'readwrite');
          const store = tx.objectStore('kv');
          const cur = store.openKeyCursor();
          cur.onsuccess = () => {
            const c = cur.result;
            if (!c) return;
            if (typeof c.key === 'string' && /(^|:)show-/.test(c.key)) store.delete(c.key);
            c.continue();
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
        };
      } catch {
        resolve();
      }
    });
  }
}
