/**
 * Source of the operator's service worker (design/17, ADR 0013 "Service worker caching"): precache the
 * app shell on install. Navigations to the app root are network-first with a timeout (so a new deploy is
 * picked up on the next reload) and fall back to the cached shell, so a reload with the hub down still
 * loads the app. Hashed assets are cache-first. Only the precached files and a navigation to the app root
 * are handled; /api, /ws and every other path (including /output/ and /stage/ in path mode) pass straight
 * to the network.
 *
 * What it precaches depends on the device class it was registered for, decided once at startup (main.tsx):
 * `./sw.js` precaches every built file Booth opens (FILES_BOOTH: the venue PC, iPads, Android tablets);
 * `./sw.js?set=decks` (Decks, design/31) every built file (FILES); `./sw.js?set=compact`
 * (a phone) only FILES_COMPACT, what a phone can open (src/sw/sets.ts), so it never downloads the editor, the
 * live view, Setup, the settings pages or the import worker (design/28 §3.1). Either way every app file is
 * handled cache-first when fetched, and the cache's name is the same.
 * `laterFiles` are in no set and kept from their first use on (sets.ts AT_FIRST_USE).
 */
export const SW_NAV_TIMEOUT_MS = 4000;

const clean = (files: string[]) => JSON.stringify(files.map((f) => f.replace(/^\.?\//, '')));

export function swSource(
  files: string[],
  version: string,
  navTimeoutMs = SW_NAV_TIMEOUT_MS,
  compactFiles: string[] = files,
  boothFiles: string[] = files,
  laterFiles: string[] = [],
): string {
  return `/* ordo operator service worker ${version} (generated) */
const VERSION = ${JSON.stringify(version)};
const CACHE = 'ordo-shell-' + VERSION;
const FILES = ${clean(files)};
const FILES_COMPACT = ${clean(compactFiles)};
const FILES_BOOTH = ${clean(boothFiles)};
const FILES_LATER = ${clean(laterFiles)};
const NAV_TIMEOUT_MS = ${navTimeoutMs};
const scopeUrl = new URL(self.registration ? self.registration.scope : './', self.location.href);
const KNOWN = [...FILES, ...FILES_LATER].map((f) => new URL(f, scopeUrl).href);
const COMPACT = new URL(self.location.href).searchParams.get('set') === 'compact';
const DECKS = new URL(self.location.href).searchParams.get('set') === 'decks';
const PRECACHE = (COMPACT ? FILES_COMPACT : DECKS ? FILES : FILES_BOOTH).map((f) => new URL(f, scopeUrl).href);
const SHELL = new URL(DECKS ? 'decks.html' : 'index.html', scopeUrl).href;

function isNeverCached(url) {
  return url.pathname.includes('/api/') || url.pathname === '/ws' || url.pathname.startsWith('/ws/');
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('ordo-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/**
 * Fetch from the network and refresh the cache entry. For a navigation a 5xx (the reverse proxy while the
 * hub restarts) counts as a failure so the cached shell is served instead.
 */
function fromNetwork(cache, req, key, strict) {
  return fetch(req).then((res) => {
    if (res.ok && res.type === 'basic') cache.put(key, res.clone());
    if (strict && res.status >= 500) throw new Error('HTTP ' + res.status);
    return res;
  });
}

/** Network-first with a timeout, then the cached shell; with nothing cached, whatever the network says. */
function navigationResponse(cache, req, key) {
  let timer;
  const network = fromNetwork(cache, req, key, true);
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), NAV_TIMEOUT_MS);
  });
  return Promise.race([network, timeout])
    .then((res) => {
      clearTimeout(timer);
      return res;
    })
    .catch(() =>
      cache.match(key).then((hit) => {
        clearTimeout(timer);
        if (hit) return hit;
        return network;
      }),
    );
}

/** Cache-first: hashed assets never change under the same name. */
function assetResponse(cache, req, key) {
  return cache.match(key).then((hit) => hit || fromNetwork(cache, req, key, false));
}

/**
 * A file of the library: this computer's copy ("ordo-files", packages/cache) when it has one, whether the hub is there, silent
 * or has not got it yet. Its name is its content. Never for a page: the hub's headers keep a drawing from running scripts.
 * With neither, the page is told of a network error, as without this worker.
 */
function libraryFile(req, hash) {
  return caches
    .open('ordo-files')
    .then((c) => c.match('/__ordo_cache/' + hash))
    .catch(() => undefined)
    .then((hit) => hit || fetch(req))
    .catch(() => Response.error());
}
const DRAWN = ['', 'image', 'video', 'audio', 'font'];

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const file = !COMPACT && DRAWN.includes(req.destination || '') && url.origin === self.location.origin && /\\/api\\/v1\\/files\\/([0-9a-f]{64})$/.exec(url.pathname);
  if (file) return event.respondWith(libraryFile(req, file[1]));
  if (url.origin !== self.location.origin || isNeverCached(url)) return;
  const isRootNav = req.mode === 'navigate' && (url.pathname === scopeUrl.pathname || url.href.split('?')[0].split('#')[0] === SHELL);
  const clean = url.origin + url.pathname;
  if (!isRootNav && !KNOWN.includes(clean)) return;
  const key = isRootNav ? SHELL : clean;
  event.respondWith(
    caches.open(CACHE).then((c) => (isRootNav ? navigationResponse(c, req, key) : assetResponse(c, req, key))),
  );
});
`;
}
