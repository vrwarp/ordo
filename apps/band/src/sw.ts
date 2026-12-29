/**
 * Source of the page's service worker (design/44 §5): the page itself is kept, so that it opens with no network. A new
 * version waits until the page says so (`take`): never on the day of a service and never under an open set (SET-7).
 */
export function swSource(files: string[], version: string): string {
  return `/* ordo band service worker ${version} (generated) */
const CACHE = 'ordo-band-shell-${version}';
const HEAD = 'ordo-band-shell-';
const FILES = ${JSON.stringify(files)};
const scope = self.registration.scope;
const KEPT = new Set(FILES.map((f) => new URL(f, scope).href));
const SHELL = new URL('index.html', scope).href;
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([...KEPT])));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k.startsWith(HEAD) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('message', (e) => {
  if (e.data === 'take') void self.skipWaiting();
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  const at = url.origin + url.pathname;
  const page = e.request.mode === 'navigate' && at.startsWith(scope);
  if (!page && !KEPT.has(at)) return;
  const key = page ? SHELL : at;
  e.respondWith(caches.open(CACHE).then((c) => c.match(key)).then((hit) => hit || fetch(e.request)));
});
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(m.title || 'ordo', { body: m.body || '', data: new URL(m.url || '', scope).href, tag: m.tag }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((ws) => {
    const w = ws.find((x) => x.url.startsWith(scope));
    if (!w) return self.clients.openWindow(e.notification.data);
    w.postMessage({ open: e.notification.data });
    return w.focus();
  }));
});
`;
}
