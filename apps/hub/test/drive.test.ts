/** Google Drive's picker on the hub (design/48): its settings, the policy it needs, and large decks on their way through. */
import { afterEach, describe, expect, it } from 'vitest';
import { accountsConfig, driveConfig, type FetchLike } from '../src/config.ts';
import { DriveSlides, SLIDES_MAX_BYTES } from '../src/drive.ts';
import { securityHeaders } from '../src/static.ts';
import { client, EDIT_PIN, login, startHub, type TestHub } from './helpers.ts';

const ID = '123456789012-abc_def.apps.googleusercontent.com';
const KEY = 'AIzaSyPretendKeyPretendKeyPretendKey000';
const DRIVE = { clientId: ID, key: KEY, appId: '123456789012' };
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const EXPORT = 'https://docs.google.com/presentation/export?id=deck&exportFormat=pptx';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

describe('settings', () => {
  const read = (key?: string, id?: string) =>
    driveConfig({ ORDO_GOOGLE_PICKER_KEY: key, ORDO_GOOGLE_CLIENT_ID: id });

  it('is on with a key and a client ID, whose first digits are the project’s number', () => {
    expect(read(` ${KEY} `, ` ${ID} `)).toEqual({ drive: DRIVE });
  });
  it('is off without a key, and says what is wrong with a setting that does not fit', () => {
    expect(read(undefined, ID)).toEqual({});
    expect(read(KEY).driveWarning).toMatch(/needs ORDO_GOOGLE_CLIENT_ID/);
    expect(read(KEY, 'abc.apps.example.org').driveWarning).toMatch(/needs ORDO_GOOGLE_CLIENT_ID/);
    expect(read("x'; script-src *", ID).driveWarning).toMatch(/is not an API key/);
  });
  it('needs no client secret: the ID alone is no mistake then, and signs nobody in', () => {
    const env = { ORDO_GOOGLE_CLIENT_ID: ID };
    expect(accountsConfig(env).warning).toMatch(/go together/);
    const a = accountsConfig({ ...env, ORDO_GOOGLE_PICKER_KEY: KEY });
    expect([a.on, a.google, a.warning]).toEqual([false, undefined, undefined]);
  });
});

describe('what the pages may load', () => {
  const of = (app: 'decks' | 'operator' | 'output' | 'stage' | 'band' | 'cast', drive?: boolean) =>
    securityHeaders(app, { https: true, host: 'h', drive });

  it('changes nothing on a hub without it, and nothing for the screens ever', () => {
    for (const app of ['decks', 'operator', 'output', 'stage', 'band', 'cast'] as const) {
      const { 'Content-Security-Policy': csp, 'Referrer-Policy': ref } = of(app);
      expect(csp).not.toMatch(/apis\.google|accounts\.google|docs\.google|googleapis/);
      expect(ref).toBe('same-origin');
      if (app !== 'decks' && app !== 'operator') expect(of(app, true)).toEqual(of(app));
    }
  });
  it('lets in the picker, by its folders and not by its hosts, and tells Google the site’s address', () => {
    for (const app of ['decks', 'operator'] as const) {
      const h = of(app, true);
      const csp = Object.fromEntries(
        h['Content-Security-Policy']!.split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1)]),
      );
      expect(csp['script-src']).toEqual([
        "'self'",
        'https://apis.google.com/js/',
        'https://apis.google.com/_/scs/',
        'https://accounts.google.com/gsi/client',
        "'wasm-unsafe-eval'",
      ]);
      expect(csp['connect-src']).toContain('https://www.googleapis.com/drive/v3/files/');
      expect(csp['frame-src']).toEqual(["'self'", 'https://docs.google.com']);
      expect(csp['frame-ancestors']).toEqual(["'none'"]);
      expect(h['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    }
    // Beside Google Cast, both are let in.
    const both = securityHeaders('decks', { https: true, host: 'h', drive: true, cast: true });
    expect(both['Content-Security-Policy']).toMatch(/script-src 'self'[^;]*gstatic[^;]*apis\.google/);
  });
});

/** A pretend Google: what it is asked, and what it answers by address. */
function google(answers: Record<string, () => Response>) {
  const asked: { url: string; token: string | null; key: string | null }[] = [];
  const fetch: FetchLike = async (url, init) => {
    const h = new Headers(init?.headers);
    asked.push({ url, token: h.get('authorization'), key: h.get('x-goog-drive-resource-keys') });
    init?.signal?.throwIfAborted();
    const at = Object.keys(answers).find((a) => url.startsWith(a));
    return at ? answers[at]!() : new Response('', { status: 404 });
  };
  return { asked, fetch };
}
const links = (address: unknown) => () => Response.json({ exportLinks: { [PPTX]: address } });
const FILES = 'https://www.googleapis.com/drive/v3/files/';
const text = async (s: AsyncIterable<Buffer>) => {
  const all: Buffer[] = [];
  for await (const c of s) all.push(c);
  return Buffer.concat(all).toString();
};

describe('a Google Slides deck over Google’s limit', () => {
  it('comes from the address Drive names, and only Google Docs is shown the token', async () => {
    const g = google({
      [FILES]: links(EXPORT),
      [EXPORT]: () =>
        new Response(null, { status: 307, headers: { location: 'https://doc-1.googleusercontent.com/f' } }),
      'https://doc-1.googleusercontent.com/': () =>
        new Response('the deck', { headers: { 'content-type': PPTX } }),
    });
    const s = await new DriveSlides(g.fetch).open({ id: 'deck', token: 'tok', resourceKey: 'rk' });
    expect(await text(s)).toBe('the deck');
    expect(g.asked).toEqual([
      { url: `${FILES}deck?fields=exportLinks&supportsAllDrives=true`, token: 'Bearer tok', key: 'deck/rk' },
      { url: EXPORT, token: 'Bearer tok', key: null },
      { url: 'https://doc-1.googleusercontent.com/f', token: null, key: null },
    ]);
  });

  it('is asked for nowhere but at Google', async () => {
    const elsewhere = [
      'http://docs.google.com/x',
      'https://docs.google.com.example.org/x',
      'https://docs.google.com:8443/x',
      'https://u:p@docs.google.com/x',
      'https://192.168.1.1/',
      'https://x.googleusercontent.com/', // a file's own host, before Google Docs named it
      'file:///etc/passwd',
      7,
    ];
    for (const to of elsewhere) {
      const g = google({ [FILES]: links(to) });
      await expect(new DriveSlides(g.fetch).open({ id: 'deck', token: 't' })).rejects.toMatchObject({
        code: 'drive_refused',
      });
      expect(g.asked).toHaveLength(1);
    }
    const g = google({
      [FILES]: links(EXPORT),
      [EXPORT]: () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:8080/' } }),
    });
    await expect(new DriveSlides(g.fetch).open({ id: 'deck', token: 't' })).rejects.toMatchObject({
      code: 'drive_refused',
    });
    expect(g.asked).toHaveLength(2);
  });

  it('is refused when Google answers with a page, a refusal, turns in a circle, or not at all', async () => {
    const sends = async (answer: () => Response) => {
      const slides = new DriveSlides(google({ [FILES]: links(EXPORT), [EXPORT]: answer }).fetch);
      return slides.open({ id: 'deck', token: 't' }).then(
        () => 'sent',
        (e: { code?: string }) => e.code,
      );
    };
    expect(
      await sends(() => new Response('<html>', { headers: { 'content-type': 'text/html; charset=utf-8' } })),
    ).toBe('drive_refused');
    expect(await sends(() => new Response('', { status: 403 }))).toBe('drive_refused');
    expect(await sends(() => new Response(null, { status: 302, headers: { location: EXPORT } }))).toBe(
      'drive_refused',
    );
    expect(
      await sends(() => {
        throw new TypeError('fetch failed');
      }),
    ).toBe('drive_away');
  });

  it('two at a time, and the place of one that ended or was given up is free again', async () => {
    const open = () =>
      new Response(new ReadableStream({ start: () => undefined }), { headers: { 'content-type': PPTX } });
    const slides = new DriveSlides(google({ [FILES]: links(EXPORT), [EXPORT]: open }).fetch);
    const ask = () => slides.open({ id: 'deck', token: 't' });
    const [one] = [await ask(), await ask()];
    await expect(ask()).rejects.toMatchObject({ status: 503, code: 'busy' });
    one!.destroy();
    await new Promise((r) => one!.once('close', r));
    await expect(ask()).resolves.toBeTruthy();
    expect(SLIDES_MAX_BYTES).toBe(1024 ** 3);
  });
});

describe('the hub’s answers', () => {
  it('names the picker’s settings to who is signed in, and to nobody else', async () => {
    hub = await startHub({ drive: DRIVE });
    expect(await client(hub.url).json('/auth/me')).not.toHaveProperty('drive');
    const edit = await login(hub.url, EDIT_PIN);
    expect(await edit.json('/auth/me')).toMatchObject({ drive: DRIVE });
  });

  it('passes a large deck on; needs a sign-in, a set-up hub, and a request that fits', async () => {
    const g = google({
      [FILES]: links(EXPORT),
      [EXPORT]: () => new Response('the deck', { headers: { 'content-type': PPTX } }),
    });
    hub = await startHub({ drive: DRIVE, fetch: g.fetch });
    const send = (c: Awaited<ReturnType<typeof login>>, json: unknown) =>
      c.fetch('/drive/slides', { method: 'POST', json });
    const edit = await login(hub.url, EDIT_PIN);
    expect((await send(client(hub.url), { id: 'deck', token: 't' })).status).toBe(401);
    for (const bad of [
      { id: '../x', token: 't' },
      { id: 'deck' },
      { id: 'deck', token: 'a\nb' },
      { id: 'deck', token: 't', url: 'x' },
    ])
      expect((await send(edit, bad)).status).toBe(400);
    expect(g.asked).toHaveLength(0);
    const res = await send(edit, { id: 'deck', token: 't' });
    expect([res.status, res.headers.get('content-type'), res.headers.get('cache-control')]).toEqual([
      200,
      PPTX,
      'no-store',
    ]);
    expect(await res.text()).toBe('the deck');
    await hub.cleanup();
    hub = await startHub({ fetch: g.fetch });
    expect((await send(await login(hub.url, EDIT_PIN), { id: 'deck', token: 't' })).status).toBe(404);
  });
});
