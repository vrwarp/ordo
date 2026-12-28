/**
 * Whether this page is saved in this browser (`public/sw.js` writes `precache.json` last), so it opens again without the
 * hub. Booth says so before a computer leaves (design/42 step 3). Asked again until it is.
 */
let saved = false;
let asking = false;
export function pageSaved(): boolean {
  if (!saved && !asking && typeof caches !== 'undefined') {
    asking = true;
    void caches
      .open('ordo-output-shell-v1')
      .then((c) => c.keys())
      .then((keys) => {
        saved = keys.some((r) => r.url.endsWith('/precache.json'));
      })
      .catch(() => undefined)
      .finally(() => {
        asking = false;
      });
  }
  return saved;
}
