import { HttpError } from './errors.ts';
import { sniff } from './store.ts';

/**
 * The pictures of slides copied in Google Slides (design/31 §4.6). The clipboard has only their addresses at Google,
 * and a page of ordo may ask nobody but the hub, so the hub gets them: from these places at Google and no others,
 * wherever an answer points, and only pictures.
 */
const MAX_BYTES = 50 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const REDIRECTS = 3;
type Fetch = (url: string, init: { signal: AbortSignal; redirect: 'manual' }) => Promise<Response>;

export function atGoogle(address: string): URL | undefined {
  let u: URL;
  try {
    u = new URL(address);
  } catch {
    return undefined;
  }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return undefined;
  const ok =
    (u.hostname === 'docs.google.com' && u.pathname.startsWith('/slides-images-rt/')) ||
    (u.hostname === 'i.ytimg.com' && u.pathname.startsWith('/vi/')) ||
    /^[a-z0-9-]+\.googleusercontent\.com$/.test(u.hostname);
  return ok ? u : undefined;
}

export async function googlePicture(
  address: string,
  get: Fetch = (u, i) => fetch(u, i),
): Promise<{ mime: string; bytes: Buffer }> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const none = (why: string) => new HttpError(502, 'google_picture', why);
  let url = atGoogle(address);
  if (!url) throw new HttpError(400, 'bad_request', 'That is not an image from Google Slides.');
  try {
    for (let hop = 0; hop <= REDIRECTS; hop++) {
      const res = await get(url.href, { signal, redirect: 'manual' });
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel();
        const next = res.headers.get('location');
        url = next ? atGoogle(new URL(next, url).href) : undefined;
        if (!url) break;
        continue;
      }
      if (!res.ok || !res.body) {
        await res.body?.cancel();
        throw none(`Google did not return the image (HTTP ${res.status}).`);
      }
      const parts: Uint8Array[] = [];
      let size = 0;
      // Leaving the loop early cancels the rest.
      for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
        size += part.length;
        if (size > MAX_BYTES) throw none('The image is too large.');
        parts.push(part);
      }
      const bytes = Buffer.concat(parts);
      const is = sniff(bytes.subarray(0, 64));
      if (!is || !['jpg', 'png', 'gif'].includes(is.ext)) throw none('That is not an image ordo can show.');
      return { mime: is.mime, bytes };
    }
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw none('Google could not be reached from the hub.');
  }
  throw none('Google did not return the image.');
}
