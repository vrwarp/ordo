// A preload for specs that use font matches (NODE_OPTIONS=--import): the hub's requests to Google Fonts are answered
// here, so no spec needs the internet or the real Google. Any family at one weight is one face, whose file is
// ORDO_E2E_GOOGLE_FONT; a family asked for without a weight is its regular face. While the file ORDO_E2E_GOOGLE_DOWN
// exists, Google cannot be reached; while ORDO_E2E_GOOGLE_HOLD exists, it does not answer yet. Every request is a
// line of ORDO_E2E_GOOGLE_LOG, so a spec can say that there was none. Every other request is untouched.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

const font = process.env.ORDO_E2E_GOOGLE_FONT;
const down = process.env.ORDO_E2E_GOOGLE_DOWN;
const hold = process.env.ORDO_E2E_GOOGLE_HOLD;
const log = process.env.ORDO_E2E_GOOGLE_LOG;

if (font) {
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const css = url.hostname === 'fonts.googleapis.com';
    if (!css && url.hostname !== 'fonts.gstatic.com') return real(input, init);
    if (log) appendFileSync(log, `${url}\n`);
    if (down && existsSync(down)) throw new TypeError('fetch failed');
    while (hold && existsSync(hold)) {
      init?.signal?.throwIfAborted();
      await new Promise((r) => setTimeout(r, 50));
    }
    if (!css) return new Response(readFileSync(font));
    const [, family, weight = '400'] =
      /^([^:]+)(?::wght@(\d+))?$/.exec(url.searchParams.get('family') ?? '') ?? [];
    if (!family) return new Response('', { status: 400 });
    return new Response(
      `@font-face { font-family: '${family}'; font-style: normal; font-weight: ${weight}; ` +
        `src: url(https://fonts.gstatic.com/s/${encodeURIComponent(family)}/v1/${weight}.ttf) format('truetype'); }`,
    );
  };
}
