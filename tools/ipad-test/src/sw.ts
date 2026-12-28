/**
 * The page's service worker. It answers from its copy first. A newer one waits until the page was closed: a test that runs
 * for 90 minutes must not change under the person who runs it. `probe.txt` always goes to the network, to tell whether
 * there is one.
 */
export function swSource(files: string[], version: string): string {
  return `/* ordo iPad test ${version} (generated) */
const CACHE = 'ipad-test-shell-${version}';
const FILES = ${JSON.stringify(files)}.map((f) => new URL(f, self.registration.scope).href);
const SHELL = new URL('index.html', self.registration.scope).href;
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))));
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((all) => Promise.all(all.filter((k) => k.startsWith('ipad-test-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  ),
);
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  const key = e.request.mode === 'navigate' ? SHELL : url.origin + url.pathname;
  if (!FILES.includes(key)) return;
  e.respondWith(caches.open(CACHE).then((c) => c.match(key)).then((hit) => hit || fetch(e.request)));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (all) => {
      const page = all.find((c) => c.url.startsWith(self.registration.scope));
      if (!page) return self.clients.openWindow('./?from=notification');
      page.postMessage('notification');
      return page.focus();
    }),
  );
});
`;
}
