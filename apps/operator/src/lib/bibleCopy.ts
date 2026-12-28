import { APP_VERSION } from '@ordo/protocol';

/** The World English Bible on this computer (design/40 step 8), 4 MB in a store of its own: each version of ordo brings its text. */
const STORE = 'ordo-bible';
const AT = `/bible-text?v=${APP_VERSION}`;

export const keptBible = async (): Promise<Response | undefined> => {
  const store = await caches.open(STORE);
  // One of an earlier version is as good when there is no hub to ask.
  return (await store.match(AT)) ?? (await store.match('/bible-text', { ignoreSearch: true }));
};

/** Whether the text of this version is there. */
export const hasBible = async (): Promise<boolean> => !!(await (await caches.open(STORE)).match(AT));

export async function putBible(text: Blob): Promise<void> {
  const store = await caches.open(STORE);
  await store.put(AT, new Response(text, { headers: { 'content-type': 'application/json' } }));
  for (const r of await store.keys()) if (!r.url.endsWith(AT)) await store.delete(r);
}
