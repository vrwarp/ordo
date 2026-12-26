/**
 * The pictures of slides copied in Google Slides, in the demo (docs/design/31 §4.6). The hub fetches them; the demo's has
 * no network, so its service worker does it instead of either hub. Google lets any site read them, without a sign-in.
 */
const TIMEOUT_MS = 20_000;
const KINDS = ['image/png', 'image/jpeg', 'image/gif'];

/** The places the hub asks too (`atGoogle`, apps/hub/src/googlePicture.ts). */
function atGoogle(address: unknown): string | undefined {
  try {
    const u = new URL(String(address));
    if (u.protocol !== 'https:' || u.port || u.username || u.password) return undefined;
    const ok =
      (u.hostname === 'docs.google.com' && u.pathname.startsWith('/slides-images-rt/')) ||
      (u.hostname === 'i.ytimg.com' && u.pathname.startsWith('/vi/')) ||
      /^[a-z0-9-]+\.googleusercontent\.com$/.test(u.hostname);
    return ok ? u.href : undefined;
  } catch {
    return undefined;
  }
}

export async function googlePicture(request: Request): Promise<Response> {
  const no = (status: number, code: string, message: string) =>
    new Response(JSON.stringify({ error: { code, message } }), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  const body = (await request.json().catch(() => undefined)) as { url?: unknown } | undefined;
  const url = atGoogle(body?.url);
  if (!url) return no(400, 'bad_request', 'That is not a picture of Google Slides.');
  try {
    const res = await fetch(url, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return no(502, 'google_picture', `Google did not give the picture (${res.status}).`);
    const picture = await res.blob();
    if (!KINDS.includes(picture.type))
      return no(502, 'google_picture', 'That is not a picture ordo can show.');
    return new Response(picture, { headers: { 'content-type': picture.type, 'cache-control': 'no-store' } });
  } catch {
    return no(502, 'google_picture', 'Google could not be reached.');
  }
}
