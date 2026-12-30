/**
 * Font matches on the hub: the routes, the download job against a fake Google Fonts, the table `stand_in_fonts` beside
 * the library's own faces, and what a real face, a service and a rollback do to a match.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_FONT,
  FONT_MATCHES,
  type Font,
  newId,
  type Playlist,
  type Presentation,
  type TextObject,
} from '@ordo/domain';
import {
  FONT_MATCH_JOB,
  FONTS_LIVE_MESSAGE,
  type FontMatchesRes,
  type HubCapabilities,
  type Job,
  type LibrarySnapshotDelta,
  type OutputConfigRes,
} from '@ordo/protocol';
import { body, buildDeck, para, run as textRun, sp } from '@ordo/pptx-scene/test-util.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HubConfig } from '../src/config.ts';
import { cssUrl } from '../src/fonts/google.ts';
import { includedFontsDir } from '../src/fonts/included.ts';
import { MATCH_RELEASE_MS } from '../src/fonts/service.ts';
import { isVariableFont } from '../src/fonts/sfnt.ts';
import type { Change } from '../src/library.ts';
import { Store } from '../src/store.ts';
import { PREPARED_TTL_MS } from '../src/goliveprep.ts';
import { RECORD_KEPT_MS } from '../src/services.ts';
import { cpuPool } from '../src/pool.ts';
import type { SceneFontFile } from '../src/pptx/faces.ts';
import { css, FakeGoogle, woff2 } from './font-match.test-util.ts';
import {
  type Client,
  EDIT_PIN,
  login,
  OPERATE_PIN,
  song,
  startHub,
  type TestHub,
  tempDir,
} from './helpers.ts';
import { refusal, type TwoProcesses, twoProcesses } from './phones-helpers.ts';
import { storeDeck, waitJob, zipDeck } from './pptx-helpers.ts';
import { bigSlide, fullOf, presentationOf, uploadSlideFile } from './prerender-helpers.ts';

let hub: TestHub;
let two: TwoProcesses | undefined;
let google: FakeGoogle;
let op: Client;
afterEach(async () => {
  await hub?.cleanup();
  await two?.close();
  two = undefined;
});

async function start(over: Partial<HubConfig> = {}): Promise<void> {
  google = new FakeGoogle();
  hub = await startHub({ fetch: google.fetch, ...over });
  op = await login(hub.url, OPERATE_PIN);
}

const ask = (...families: string[]) =>
  op.json<FontMatchesRes>('/fonts/matches', { method: 'POST', json: { families } });
/** Ask for one family's match and let its job end. */
async function add(family: string) {
  const [a] = await ask(family);
  await hub.jobs.idle();
  return hub.jobs.get(a!.job!.id);
}
const drop = (family: string) =>
  op.fetch(`/fonts/matches/${encodeURIComponent(family)}`, { method: 'DELETE' });
const fonts = () => op.json<Font[]>('/fonts');
const named = async (family: string) => (await fonts()).filter((f) => f.family === family);

async function upload(family: string, bytes = `real ${family}`, weight = 400): Promise<Font> {
  const fd = new FormData();
  fd.append('family', family);
  fd.append('weight', String(weight));
  fd.append('file', new Blob([new Uint8Array(woff2(bytes))]), 'font.woff2');
  return (await op.json<Font[]>('/fonts/upload', { method: 'POST', body: fd }))[0]!;
}
const onDisk = (f: Font) => existsSync(hub.store.abs(f.file.path));

/** A song whose text is in `family`, and a plan of it. */
async function plan(family: string): Promise<Playlist> {
  const s = song();
  for (const sl of s.sections[0]!.slides)
    for (const o of sl.objects) if (o.type === 'text') (o as TextObject).style.fontFamily = family;
  const p = await op.json<Presentation>('/presentations', { method: 'POST', json: s });
  return op.json<Playlist>('/playlists', {
    method: 'POST',
    json: { name: 'Sunday', items: [{ id: newId(), kind: 'presentation', presentationId: p.id }] },
  });
}
const goLive = (pl: Playlist) =>
  op.json('/live/events', { method: 'POST', json: { k: 'goLive', playlistId: pl.id } });
const endService = () =>
  op.json('/live/events', { method: 'POST', json: { k: 'endService', at: Date.now() } });

describe('adding a match', () => {
  it('asks Google for each weight alone, stores every slice under the missing family, in one library change', async () => {
    await start();
    const batches: Change[][] = [];
    hub.lib.onChange((c) => batches.push(c));
    // trimmed and case-insensitive; the answer repeats the name as it was asked
    const [a, unknown] = await ask(' avenir ', 'Papyrus');
    expect(a).toMatchObject({ family: ' avenir ', state: 'queued', job: { kind: FONT_MATCH_JOB } });
    expect(unknown).toEqual({ family: 'Papyrus', state: 'unknown' });
    await hub.jobs.idle();
    expect(hub.jobs.get(a!.job!.id)).toMatchObject({ state: 'done', result: { family: 'Avenir', faces: 4 } });

    expect(google.asked.filter((u) => u.includes('googleapis'))).toEqual([
      'https://fonts.googleapis.com/css2?family=Geom:wght@300&display=swap',
      'https://fonts.googleapis.com/css2?family=Nunito+Sans:wght@800&display=swap',
    ]);
    const rows = await named('Avenir');
    expect(rows.map((f) => [f.weight, f.style, f.source, f.standIn, f.unicodeRange])).toEqual([
      [400, 'normal', 'google', { family: 'Geom', weight: 300 }, 'U+100-2BA'],
      [400, 'normal', 'google', { family: 'Geom', weight: 300 }, 'U+0-FF,U+131'],
      [900, 'normal', 'google', { family: 'Nunito Sans', weight: 800 }, 'U+100-2BA'],
      [900, 'normal', 'google', { family: 'Nunito Sans', weight: 800 }, 'U+0-FF,U+131'],
    ]);
    expect(rows.every((f) => f.file.mime === 'font/woff2' && onDisk(f))).toBe(true);
    const changes = batches.filter((b) => b.some((c) => c.kind === 'font'));
    expect(changes).toHaveLength(1);
    expect(changes[0]!.map((c) => c.entity)).toEqual(rows);
    // the library still has no Avenir of its own
    expect(hub.lib.fonts.libraryFonts()).toEqual([]);
    expect((await op.json<HubCapabilities>('/capabilities')).fontMatches).toBe(true);
    // health's size of the snapshot counts the match
    const exact = () => Buffer.byteLength(JSON.stringify(hub.lib.snapshot({ withTokens: true })));
    const off = () => exact() - hub.lib.snapshotStats().snapshotBytes;
    const withMatch = off();
    await drop('Avenir');
    expect(Math.abs(withMatch - off())).toBeLessThan(10);
  });

  it('has a request of its own for every face of the table that Google has', async () => {
    await start();
    await ask(...Object.keys(FONT_MATCHES));
    await hub.jobs.idle();
    const all = Object.values(FONT_MATCHES).flat();
    const faces = all.filter((f) => !f.included);
    expect(google.asked.filter((u) => u.includes('googleapis')).sort()).toEqual(
      faces.map((f) => cssUrl(f.family, f.faceWeight, f.style)).sort(),
    );
    expect(hub.lib.fonts.standInFonts()).toHaveLength(faces.length * 2 + (all.length - faces.length));
  });

  it("stores a match's italics and the size it is drawn at, and is then ready", async () => {
    await start();
    await ask('Aptos');
    await hub.jobs.idle();
    const geist = (weight: number, scale: number) => ({ family: 'Geist', weight, scale });
    const rows = new Map((await named('Aptos')).map((f) => [`${f.weight} ${f.style}`, f.standIn]));
    expect(Object.fromEntries(rows)).toEqual({
      '400 normal': geist(400, 0.94),
      '400 italic': geist(400, 0.94),
      '700 normal': geist(700, 0.92),
      '700 italic': geist(700, 0.92),
    });
    expect(await ask('Aptos')).toEqual([{ family: 'Aptos', state: 'ready' }]);
  });

  it('is idempotent, and a second click joins the job', async () => {
    await start();
    let open = () => {};
    google.gate = new Promise((r) => {
      open = r;
    });
    const [[a], [b, c]] = await Promise.all([ask('Avenir'), ask('AVENIR', 'avenir')]);
    expect(b!.job!.id).toBe(a!.job!.id);
    expect(c!.job!.id).toBe(a!.job!.id);
    await expect.poll(() => google.asked.length).toBe(1);
    expect((await ask('Avenir'))[0]!.job).toMatchObject({ id: a!.job!.id, state: 'running' });
    open();
    await hub.jobs.idle();
    const asked = google.asked.length;
    const seq = hub.lib.seq();
    expect(await ask('Avenir')).toEqual([{ family: 'Avenir', state: 'ready' }]);
    await hub.jobs.idle();
    expect(google.asked).toHaveLength(asked);
    expect(hub.lib.seq()).toBe(seq);
  });

  it('replaces the rows of an older table whole and releases their files', async () => {
    await start();
    await add('Avenir');
    const old = await named('Avenir');
    // what a build with another face for 900 would have stored
    const row = { ...old[2]!, standIn: { family: 'Nunito Sans', weight: 900 } };
    hub.db.prepare(`UPDATE stand_in_fonts SET json = ? WHERE id = ?`).run(JSON.stringify(row), row.id);
    hub.db.prepare(`DELETE FROM stand_in_fonts WHERE id = ?`).run(old[3]!.id);
    google.override = (url) => (url.includes('300-latin.woff2') ? { body: woff2('newer') } : undefined);
    expect((await add('Avenir')).state).toBe('done');
    const now = await named('Avenir');
    // the same slot keeps its id
    expect(now.slice(0, 3).map((f) => f.id)).toEqual(old.slice(0, 3).map((f) => f.id));
    expect(now.map((f) => f.standIn!.weight)).toEqual([300, 300, 800, 800]);
    expect(now[1]!.file.hash).not.toBe(old[1]!.file.hash);
    expect(onDisk(old[1]!)).toBe(false);
    expect(now.every(onDisk)).toBe(true);
  });

  it('refuses a bad request and a session without full access', async () => {
    await start();
    for (const json of [
      {},
      { families: [] },
      { families: Array(51).fill('Avenir') },
      { families: ['Avenir'], url: 'x' },
    ])
      expect((await op.fetch('/fonts/matches', { method: 'POST', json })).status).toBe(400);
    const light = await login(hub.url, EDIT_PIN, { cap: 'light' });
    const r = await light.fetch('/fonts/matches', { method: 'POST', json: { families: ['Avenir'] } });
    expect(r.status).toBe(403);
    expect(google.asked).toEqual([]);
  });
});

describe('a match whose files come with ordo', () => {
  it('gives way to an upload under its family, also of a file that calls itself another one', async () => {
    await start();
    await add('Bebas Neue Book');
    const [copy] = await named('Bebas Neue Book');
    const file = readFileSync(join(includedFontsDir(), 'bebas-neue-book/BebasNeue-Book.otf'));
    const send = async (fields: Record<string, string>) => {
      const fd = new FormData();
      for (const [k, v] of Object.entries(fields)) fd.append(k, v);
      fd.append('file', new Blob([new Uint8Array(file)]), 'BebasNeue-Book.otf');
      return (await op.json<Font[]>('/fonts/upload', { method: 'POST', body: fd }))[0]!;
    };
    // by its own tables it is the family Bebas Neue: ordo's copy goes on drawing
    const plain = await send({});
    expect(plain).toMatchObject({ family: 'Bebas Neue', weight: 400, source: 'upload' });
    expect((await named('Bebas Neue Book')).map((f) => f.standIn?.family)).toEqual(
      Array(2).fill('Bebas Neue Book'),
    );
    // sent from the row of the match, with its family
    const own = await send({ family: 'Bebas Neue Book' });
    expect(own).toMatchObject({ family: 'Bebas Neue Book', weight: 400, style: 'normal', source: 'upload' });
    expect(await named('Bebas Neue Book')).toEqual([own]);
    // the same bytes, one file: deleting the upload brings ordo's copy back, whole
    expect(own.file.hash).toBe(copy!.file.hash);
    for (const f of [plain, own])
      expect((await op.fetch(`/fonts/${f.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await named('Bebas Neue Book')).map((f) => [f.weight, f.standIn?.family])).toEqual([
      [400, 'Bebas Neue Book'],
      [700, 'Bebas Neue Book'],
    ]);
    expect(onDisk(copy!)).toBe(true);
  });

  it('is added without any network, under the missing name, one file under two labels where it has no bold', async () => {
    await start();
    await ask('century gothic', 'TeX Gyre Adventor', 'Yu Gothic UI', 'Bebas Neue Book');
    await hub.jobs.idle();
    expect(google.asked).toEqual([]);
    const rows = await fonts();
    expect(rows.map((f) => [f.family, f.weight, f.standIn, f.file.mime])).toEqual([
      ['Bebas Neue Book', 400, { family: 'Bebas Neue Book', weight: 400 }, 'font/otf'],
      ['Bebas Neue Book', 700, { family: 'Bebas Neue Book', weight: 400 }, 'font/otf'],
      ['Century Gothic', 400, { family: 'TeX Gyre Adventor', weight: 400 }, 'font/otf'],
      ['Century Gothic', 700, { family: 'TeX Gyre Adventor', weight: 700 }, 'font/otf'],
      ['TeX Gyre Adventor', 400, { family: 'TeX Gyre Adventor', weight: 400 }, 'font/otf'],
      ['TeX Gyre Adventor', 700, { family: 'TeX Gyre Adventor', weight: 700 }, 'font/otf'],
      ['Yu Gothic UI', 400, { family: 'Selawik', weight: 400 }, 'font/ttf'],
      ['Yu Gothic UI', 700, { family: 'Selawik', weight: 600 }, 'font/ttf'],
    ]);
    expect(rows.every((f) => f.source === 'bundled' && !f.unicodeRange && onDisk(f))).toBe(true);
    expect(new Set(rows.map((f) => f.file.hash)).size).toBe(5);
    // what a screen fetches is the file itself
    const book = Buffer.from(await (await op.fetch(`/files/${rows[0]!.file.hash}`)).arrayBuffer());
    expect(book.equals(readFileSync(join(includedFontsDir(), 'bebas-neue-book/BebasNeue-Book.otf')))).toBe(
      true,
    );
    expect((await ask('Century Gothic'))[0]!.state).toBe('ready');

    // removed like any match, whole, never as a bundled font; a file another family draws with stays
    const one = await op.fetch(`/fonts/${rows[2]!.id}`, { method: 'DELETE' });
    expect(await refusal(one)).toMatchObject({ code: 'font_match' });
    expect((await drop('TeX Gyre Adventor')).status).toBe(204);
    expect((await named('Century Gothic')).every(onDisk)).toBe(true);
    for (const f of ['Century Gothic', 'Yu Gothic UI', 'Bebas Neue Book'])
      expect((await drop(f)).status).toBe(204);
    expect(hub.lib.files.allFiles()).toEqual([]);
  });

  it('is never added by itself, and the registration of the bundled fonts leaves it alone', async () => {
    const dataDir = tempDir();
    const fontsDir = tempDir();
    await start({ dataDir, fontsDir });
    await hub.fonts.bundled;
    expect(await fonts()).toEqual([]);
    await add('Yu Gothic UI');
    const rows = await fonts();
    await hub.cleanup();
    await start({ dataDir, fontsDir });
    expect(await hub.fonts.bundled).toMatchObject({ removed: 0 });
    expect(await fonts()).toEqual(rows);
  });

  it('a file that is missing or is no fixed font ends the job in plain words and stores nothing', async () => {
    const matchFontsDir = tempDir();
    await start({ matchFontsDir });
    const fails = async (message: string) => {
      const job = await add('Yu Gothic UI');
      expect(job).toMatchObject({ state: 'failed', error: message });
      expect(hub.lib.fonts.standInRows()).toEqual([]);
      expect(hub.lib.files.allFiles()).toEqual([]);
    };
    mkdirSync(join(matchFontsDir, 'selawik'));
    writeFileSync(join(matchFontsDir, 'selawik/selawk.ttf'), woff2('regular'));
    await fails('The font file of Selawik 600 is missing from this installation of ordo. Reinstall ordo.');
    writeFileSync(join(matchFontsDir, 'selawik/selawksb.ttf'), '<html>');
    await fails('This installation of ordo has a file for Selawik 600 that is not a font');
    writeFileSync(join(matchFontsDir, 'selawik/selawksb.ttf'), woff2('v', ['name', 'fvar']));
    await fails('This installation of ordo has a variable font for Selawik 600, not a fixed weight');
  });

  it('waits for the end of a service, and gives way to an uploaded font', async () => {
    await start();
    await add('Century Gothic');
    const real = await upload('Century Gothic');
    expect(await fonts()).toEqual([real]);
    await goLive(await plan('Inter'));
    const job = hub.jobs.enqueue(FONT_MATCH_JOB, { family: 'Bebas Neue Book' }, 'light');
    await hub.jobs.idle();
    expect(hub.jobs.get(job.id).state).toBe('queued');
    expect(await named('Bebas Neue Book')).toEqual([]);
    await endService();
    await expect.poll(() => hub.jobs.get(job.id).state, { timeout: 5000 }).toBe('done');
    expect(await named('Bebas Neue Book')).toHaveLength(2);
  });
});

describe('a download that goes wrong leaves nothing', () => {
  async function fails(message: RegExp): Promise<string> {
    const job = await add('Avenir');
    expect(job.state).toBe('failed');
    expect(job.error).toMatch(message);
    expect(hub.lib.fonts.standInRows()).toEqual([]);
    expect(hub.lib.files.allFiles()).toEqual([]);
    return job.error!;
  }

  it('one file of the last face missing', async () => {
    await start();
    google.override = (url) => (url.includes('800-latin-ext') ? { status: 404 } : undefined);
    await fails(/^Google Fonts does not have Nunito Sans 800 \(HTTP 404\)$/);
  });

  it('a variable font, whatever the css says', async () => {
    await start();
    google.override = (url) =>
      url.includes('300-latin.woff2') ? { body: woff2('variable', ['name', 'fvar']) } : undefined;
    await fails(/^Google Fonts sent a variable font for Geom 300, not a fixed weight$/);
    expect(google.asked.filter((u) => u.includes('300-latin.woff2'))).toHaveLength(1);
  });

  it('css of another weight, of a weight range, of another family or host', async () => {
    await start();
    for (const [body, message] of [
      [css('Geom', 400), /sent Geom 400 normal instead of Geom 300/],
      [css('Geom', '300 900'), /instead of Geom 300/],
      [css('Roboto', 300), /sent Roboto 300 normal instead of Geom 300/],
      [css('Geom', 300).replaceAll('fonts.gstatic.com', 'example.com'), /Refusing font URL example.com/],
      [css('Geom', 300).replaceAll('https:', 'http:'), /Refusing font URL/],
      ['', /sent no font files for Geom 300/],
    ] as const) {
      google.override = (url) => (url.includes('googleapis') ? { body } : undefined);
      await fails(message);
    }
    // no other weight and no other query is tried in its place, and no file was asked for
    expect(new Set(google.asked)).toEqual(new Set([cssUrl('Geom', 300)]));
  });

  it('a file cut short, and a file that is no font', async () => {
    await start();
    google.override = (url) =>
      url.includes('300-latin.woff2') ? { body: woff2('long text').subarray(0, 60) } : undefined;
    await fails(/^Google Fonts sent a damaged file for Geom 300/);
    google.override = (url) => (url.includes('300-latin.woff2') ? { body: '<html>' } : undefined);
    await fails(/for Geom 300 that is not a font$/);
  });

  it('no network: three tries, then the reason in plain words', async () => {
    await start();
    google.override = () => ({ error: 'fetch failed' });
    expect(await fails(/./)).toBe('The hub could not reach Google Fonts. Check its internet connection.');
    expect(google.asked).toHaveLength(3);
    google.override = () => ({ status: 503 });
    await fails(/^Google Fonts could not answer \(HTTP 503\)/);
    // it can be asked for again
    google.override = () => undefined;
    expect((await add('Avenir')).state).toBe('done');
  });

  it('a request the network, a 429 or a 5xx failed is tried again; a 400 is not', async () => {
    await start();
    google.override = (url, nth) => {
      if (url.includes('googleapis') && nth === 1) return { error: 'socket hang up' };
      if (url.includes('300-latin.woff2')) return nth < 3 ? { status: nth === 1 ? 429 : 502 } : undefined;
      return undefined;
    };
    expect((await add('Avenir')).state).toBe('done');
    expect(await named('Avenir')).toHaveLength(4);
    const before = google.asked.length;
    google.override = () => ({ status: 400 });
    expect((await add('Futura')).error).toMatch(/does not have Jost 500/);
    expect(google.asked).toHaveLength(before + 1);
  });
});

describe('a real face and a match of one family', () => {
  it('an upload hides the match at once, on every weight; deleting the last real face brings it back', async () => {
    await start();
    await add('Avenir');
    const match = await named('Avenir');
    const batches: Change[][] = [];
    hub.lib.onChange((c) => batches.push(c));
    const seq = hub.lib.seq();
    const light = await upload('avenir', 'light', 300);
    const bold = await upload('avenir', 'bold', 700);
    expect(await fonts()).toEqual([light, bold]);
    const gone = match.map((f) => ({ kind: 'font', id: f.id, deleted: true }));
    expect(batches).toEqual([
      [{ kind: 'font', id: light.id, entity: light }, ...gone],
      [{ kind: 'font', id: bold.id, entity: bold }],
    ]);
    // a client that was away hears the same
    const delta = hub.lib.changesSince(seq, { withTokens: false }) as LibrarySnapshotDelta;
    expect(delta.changes.filter((c) => c.deleted).map((c) => c.id)).toEqual(match.map((f) => f.id));
    // hidden, still whole: its files stay
    expect(match.every(onDisk)).toBe(true);
    expect((await ask('Avenir'))[0]!.state).toBe('ready');

    batches.length = 0;
    expect((await op.fetch(`/fonts/${light.id}`, { method: 'DELETE' })).status).toBe(204);
    expect(await fonts()).toEqual([bold]);
    expect((await op.fetch(`/fonts/${bold.id}`, { method: 'DELETE' })).status).toBe(204);
    expect(await fonts()).toEqual(match);
    expect(batches[1]).toEqual([
      { kind: 'font', id: bold.id, deleted: true },
      ...match.map((f) => ({ kind: 'font', id: f.id, entity: f })),
    ]);
  });

  it('an upload while the match downloads wins; the match arrives hidden', async () => {
    await start();
    let open = () => {};
    google.gate = new Promise((r) => {
      open = r;
    });
    const [a] = await ask('Avenir');
    await expect.poll(() => google.asked.length).toBe(1);
    const real = await upload('Avenir');
    const seq = hub.lib.seq();
    open();
    await hub.jobs.idle();
    expect(hub.jobs.get(a!.job!.id).state).toBe('done');
    expect(await fonts()).toEqual([real]);
    expect(hub.lib.fonts.standInFonts()).toHaveLength(4);
    // nothing a client draws with changed
    expect(
      hub.lib.changesSince(seq, { withTokens: false })!.changes.filter((c) => c.kind === 'font'),
    ).toEqual([]);
    await op.fetch(`/fonts/${real.id}`, { method: 'DELETE' });
    expect(await named('Avenir')).toHaveLength(4);
  });

  it('a file shared with the real Google family stays until its last row goes', async () => {
    await start();
    // the real Poppins 800 (latin) on the very bytes Futura's match uses
    const url = 'https://fonts.gstatic.com/s/poppins/v1/800-latin.woff2';
    const real = await upload('Poppins', url, 800);
    await add('Futura');
    const shared = (await named('Futura')).find((f) => f.file.hash === real.file.hash)!;
    expect(shared.weight).toBe(700);
    expect((await op.fetch(`/fonts/${real.id}`, { method: 'DELETE' })).status).toBe(204);
    expect(onDisk(shared)).toBe(true);
    expect((await op.fetch(`/files/${shared.file.hash}`)).status).toBe(200);
    // and the other way round
    const again = await upload('Poppins', url, 800);
    expect((await drop('Futura')).status).toBe(204);
    expect(onDisk(again)).toBe(true);
    expect(hub.lib.files.allFiles().map((f) => f.hash)).toEqual([again.file.hash]);
    await op.fetch(`/fonts/${again.id}`, { method: 'DELETE' });
    expect(hub.lib.files.allFiles()).toEqual([]);
  });

  it('a delete of the shared file at the moment the match is stored never leaves a row without its file', async () => {
    await start();
    for (let i = 0; i < 10; i++) {
      const real = await upload('Poppins', 'https://fonts.gstatic.com/s/poppins/v1/800-latin.woff2', 800);
      const put = hub.store.putBytes.bind(hub.store);
      let gone: Promise<Response> | undefined;
      hub.store.putBytes = async (...a) => {
        const ref = await put(...a);
        if (ref.hash === real.file.hash) gone = op.fetch(`/fonts/${real.id}`, { method: 'DELETE' });
        return ref;
      };
      expect((await add('Futura')).state).toBe('done');
      hub.store.putBytes = put;
      expect((await gone!).status).toBe(204);
      expect((await named('Futura')).every((f) => onDisk(f) && hub.lib.files.getFile(f.file.hash))).toBe(
        true,
      );
      expect((await drop('Futura')).status).toBe(204);
      expect(hub.lib.files.allFiles()).toEqual([]);
    }
  });
});

describe('removing a match', () => {
  it('goes whole by its family (any case), never slice by slice', async () => {
    await start();
    await add('Comic Sans MS');
    const rows = await named('Comic Sans MS');
    const one = await op.fetch(`/fonts/${rows[0]!.id}`, { method: 'DELETE' });
    expect(one.status).toBe(409);
    expect(await refusal(one)).toMatchObject({ code: 'font_match' });
    const batches: Change[][] = [];
    hub.lib.onChange((c) => batches.push(c));
    expect((await drop('comic sans ms')).status).toBe(204);
    expect(batches).toEqual([rows.map((f) => ({ kind: 'font', id: f.id, deleted: true }))]);
    expect(await fonts()).toEqual([]);
    expect(hub.lib.files.allFiles()).toEqual([]);
    expect(rows.some(onDisk)).toBe(false);
    const seq = hub.lib.seq();
    expect((await drop('Comic Sans MS')).status).toBe(404);
    expect((await drop('Helvetica Neue')).status).toBe(404);
    expect(hub.lib.seq()).toBe(seq);
  });

  it('reads the presentations once for all its files, and keeps one a presentation names', async () => {
    await start();
    await add('Avenir');
    const rows = await named('Avenir');
    const kept = rows[1]!;
    const p = await op.json<Presentation>('/presentations', { method: 'POST', json: song() });
    hub.db
      .prepare(`UPDATE presentations SET json = json_set(json, '$.notes', json_object('f', ?)) WHERE id = ?`)
      .run(kept.file.hash, p.id);
    const pages = vi.spyOn(hub.lib.files, 'sourcePage');
    const asked = vi.spyOn(hub.lib.files, 'fileReferenced');
    expect((await drop('Avenir')).status).toBe(204);
    // the one page there is, then the empty one
    expect(pages.mock.calls.map(([source]) => source)).toEqual(['presentations', 'presentations']);
    expect(asked.mock.calls).toEqual(
      rows.filter((f) => f !== kept).map((f) => [f.file.hash, { presentations: false }]),
    );
    expect(rows.map(onDisk)).toEqual([false, true, false, false]);
  });
});

describe('a match removed while its job is under way', () => {
  const removed = { state: 'done', result: { family: 'Avenir', faces: 0, removed: true } };
  function held(): () => void {
    let open = () => {};
    google.gate = new Promise((r) => {
      open = r;
    });
    return open;
  }

  it('does not come back: a running download is withdrawn, and a new request starts a new one', async () => {
    await start();
    const open = held();
    const [a] = await ask('Avenir');
    await expect.poll(() => google.asked.length).toBe(1);
    expect((await drop('avenir')).status).toBe(204);
    expect(hub.jobs.get(a!.job!.id)).toMatchObject(removed);
    expect((await drop('Avenir')).status).toBe(404);
    open();
    await hub.jobs.idle();
    expect(hub.jobs.get(a!.job!.id)).toMatchObject(removed);
    expect(hub.lib.fonts.standInRows()).toEqual([]);
    expect(hub.lib.files.allFiles()).toEqual([]);

    const again = held();
    const [b] = await ask('Avenir');
    await drop('Avenir');
    const [c] = await ask('Avenir');
    expect(c!.job!.id).not.toBe(b!.job!.id);
    again();
    await hub.jobs.idle();
    expect(hub.jobs.get(b!.job!.id)).toMatchObject(removed);
    expect(hub.jobs.get(c!.job!.id)).toMatchObject({ state: 'done', result: { faces: 4 } });
    expect(await named('Avenir')).toHaveLength(4);
  });

  it('a queued one never starts, also when the family has rows of an older table', async () => {
    await start();
    await add('Avenir');
    hub.db.prepare(`DELETE FROM stand_in_fonts WHERE weight = 900`).run();
    const open = held();
    // light jobs run two at a time
    await ask('Futura', 'Georgia');
    const [a] = await ask('Avenir');
    expect(hub.jobs.get(a!.job!.id).state).toBe('queued');
    const asked = google.asked.length;
    expect((await drop('Avenir')).status).toBe(204);
    open();
    await hub.jobs.idle();
    expect(hub.jobs.get(a!.job!.id)).toMatchObject(removed);
    expect(google.asked.slice(asked).some((u) => u.includes('Geom'))).toBe(false);
    expect(await named('Avenir')).toEqual([]);
    expect(await named('Futura')).toHaveLength(4);
  });
});

describe('two processes: a Go live prepared before the match was removed', () => {
  const KEEP_MS = 400;
  let rows: Font[];
  async function open(dataDir: string, fontReleaseMs = KEEP_MS): Promise<void> {
    google = new FakeGoogle();
    two = await twoProcesses(0, { fetch: google.fetch, dataDir }, { fontReleaseMs });
    op = await login(two.base, OPERATE_PIN);
  }
  /** Avenir's match, in use by a plan. */
  async function ready(dataDir = tempDir(), fontReleaseMs?: number): Promise<Playlist> {
    await open(dataDir, fontReleaseMs);
    await ask('Avenir');
    await two!.lib.jobs.idle();
    rows = await named('Avenir');
    expect(rows).toHaveLength(4);
    return plan('Avenir');
  }
  /** Prepared as the operator does it: an answer that is still 'preparing' is only progress, asked again. */
  const prepare = async (pl: Playlist, saved = false) => {
    const ask = () =>
      op.json<{ state: string }>('/live/prepare', {
        method: 'POST',
        json: { playlistId: pl.id, ...(saved ? { saved } : {}) },
      });
    let s = await ask();
    for (const t0 = Date.now(); s.state === 'preparing' && Date.now() - t0 < 10_000; ) s = await ask();
    expect(s.state).toBe('ready');
  };
  const there = () => rows.map((f) => existsSync(join(two!.lib.cfg.dataDir, f.file.path)));
  const all = (v: boolean) => rows.map(() => v);
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /** A year passes: the records of ended services go, and with them their hold on the files. */
  const forget = async () => {
    const { lib, cfg } = two!.lib;
    const store = new Store(cfg.dataDir, lib);
    await expect.poll(() => lib.services.list().every((s) => s.endedAt !== undefined)).toBe(true);
    for (const h of await lib.services.expire(cfg.dataDir, Date.now() + 2 * RECORD_KEPT_MS))
      await store.release(h);
  };

  it('keeps the files longer than a prepared copy lives', () => {
    expect(MATCH_RELEASE_MS).toBeGreaterThanOrEqual(PREPARED_TTL_MS + 30_000);
  });

  it('the service it starts still gets every file it names; they go with its record', async () => {
    const pl = await ready();
    await prepare(pl);
    expect((await drop('Avenir')).status).toBe(204);
    expect(await named('Avenir')).toEqual([]);
    await goLive(pl);
    expect(two!.live.live.state.resolved!.fonts.filter((f) => f.standIn)).toEqual(rows);
    await sleep(KEEP_MS * 2.5);
    for (const f of rows) expect((await op.fetch(`/files/${f.file.hash}`)).status).toBe(200);
    await endService();
    await sleep(KEEP_MS * 2);
    expect(there()).toEqual(all(true));
    await forget();
    await expect.poll(there, { timeout: 5000 }).toEqual(all(false));
    expect(two!.lib.lib.files.allFiles().filter((f) => f.mime === 'font/woff2')).toEqual([]);
  });

  it('a service from the saved copy leaves out a match whose files are gone since, and keeps one that is there', async () => {
    const pl = await ready();
    await ask('Century Gothic');
    await two!.lib.jobs.idle();
    // the text names both families
    const pid = (pl.items[0] as { presentationId: string }).presentationId;
    const p = await op.json<Presentation>(`/presentations/${pid}`);
    const text = p.sections[0]!.slides[0]!.objects.find((o) => o.type === 'text') as TextObject;
    text.style.fontFamily = 'Century Gothic';
    p.sections[0]!.slides.push({
      ...structuredClone(p.sections[0]!.slides[0]!),
      id: newId(),
      objects: [{ ...structuredClone(text), id: newId(), style: { ...text.style, fontFamily: 'Avenir' } }],
    });
    await op.json(`/presentations/${pid}`, {
      method: 'PUT',
      json: p,
      headers: { 'if-match': String(p.rev) },
    });
    await goLive(pl);
    const families = () => [
      ...new Set(two!.live.live.state.resolved!.fonts.flatMap((f) => (f.standIn ? [f.family] : []))),
    ];
    expect(families().sort()).toEqual(['Avenir', 'Century Gothic']);
    await endService();
    // the library hears of the end in its own time
    await expect.poll(async () => (await drop('Avenir')).status).toBe(204);
    await forget();
    await expect.poll(there, { timeout: 5000 }).toEqual(all(false));
    await prepare(pl, true);
    await goLive(pl);
    expect(two!.live.live.state.resolved!.degraded?.length).toBeGreaterThan(0);
    expect(families()).toEqual(['Century Gothic']);
  });

  it('files that go between the prepare of a saved copy and Go live: prepared again, without the match', async () => {
    const pl = await ready(tempDir(), 2000);
    const matches = () => two!.live.live.state.resolved!.fonts.filter((f) => f.standIn);
    await goLive(pl);
    expect(matches()).toEqual(rows);
    await endService();
    await forget();
    await expect.poll(async () => (await drop('Avenir')).status).toBe(204);
    await prepare(pl, true);
    // still there when it was prepared: the copy names them
    expect(there()).toEqual(all(true));
    await expect.poll(there, { timeout: 5000 }).toEqual(all(false));
    await goLive(pl);
    expect(two!.live.live.state.mode).toBe('live');
    expect(two!.live.live.state.resolved!.degraded?.length).toBeGreaterThan(0);
    expect(matches()).toEqual([]);
  });

  it('a match added again meanwhile keeps its files', async () => {
    await ready();
    await drop('Avenir');
    await ask('Avenir');
    await two!.lib.jobs.idle();
    await sleep(KEEP_MS * 2);
    expect(there()).toEqual(all(true));
    expect(await named('Avenir')).toHaveLength(4);
  });

  it('a release that fails is tried again by itself', async () => {
    await ready();
    // one file cannot be deleted at first: a folder stands in its place
    const at = rows[1]!.file.path;
    const abs = Store.prototype.abs;
    let failed = 0;
    const spy = vi.spyOn(Store.prototype, 'abs').mockImplementation(function (this: Store, p) {
      if (p !== at || failed >= 1) return abs.call(this, p);
      failed++;
      return two!.lib.cfg.dataDir;
    });
    await drop('Avenir');
    await expect.poll(() => failed, { timeout: 5000 }).toBe(1);
    expect(there()[1]).toBe(true);
    await expect.poll(there, { timeout: 5000 }).toEqual(all(false));
    spy.mockRestore();
    expect(two!.lib.lib.files.allFiles().filter((f) => f.mime === 'font/woff2')).toEqual([]);
  });

  it('a restart in between leaves no file behind', async () => {
    const dataDir = tempDir();
    await ready(dataDir);
    await drop('Avenir');
    await two!.close();
    await open(dataDir);
    expect(there()).toEqual(all(true));
    await expect.poll(there, { timeout: 5000 }).toEqual(all(false));
  });
});

describe('what a page that opens can learn', () => {
  it('GET /jobs names the family of every match under way, however many jobs are newer', async () => {
    await start();
    let open = () => {};
    google.gate = new Promise((r) => {
      open = r;
    });
    const asked = await ask('avenir', 'Futura', 'Georgia');
    expect(asked.map((a) => a.job!.family)).toEqual(['Avenir', 'Futura', 'Georgia']);
    const add = hub.db.prepare(
      `INSERT INTO jobs (id, kind, class, state, progress, payload, log, created_at, updated_at)
         VALUES (?, 'x', 'light', 'done', 1, '{"family":"Lato"}', '[]', '2999-01-01', '2999-01-01')`,
    );
    for (let i = 0; i < 120; i++) add.run(newId());
    const list = await op.json<Job[]>('/jobs');
    expect(
      list
        .filter((j) => j.kind === FONT_MATCH_JOB)
        .map((j) => j.family)
        .sort(),
    ).toEqual(['Avenir', 'Futura', 'Georgia']);
    expect(list.filter((j) => j.kind === 'x').every((j) => !('family' in j))).toBe(true);
    open();
    await hub.jobs.idle();
  });
});

describe('during a service', () => {
  async function refused(c: Client) {
    for (const res of [
      await c.fetch('/fonts/matches', { method: 'POST', json: { families: ['Avenir'] } }),
      await c.fetch('/fonts/matches/Avenir', { method: 'DELETE' }),
    ]) {
      expect(res.status).toBe(423);
      expect(await refusal(res)).toMatchObject({ code: 'locked', message: FONTS_LIVE_MESSAGE });
    }
  }

  it('Go live carries the match; adding and removing answer 423; the running copy never changes', async () => {
    await start();
    await add('Avenir');
    await add('Futura');
    const rows = await named('Avenir');
    await goLive(await plan('Avenir'));
    const frozen = hub.live.state.resolved!.fonts;
    expect(frozen.filter((f) => f.standIn)).toEqual(rows);
    await refused(op);
    // a real Avenir arrives: the frozen copy still names the match, so its files stay
    const real = await upload('Avenir');
    expect(await named('Avenir')).toEqual([real]);
    expect(hub.live.state.resolved!.fonts).toEqual(frozen);
    expect(rows.every(onDisk)).toBe(true);
    await endService();
    expect((await drop('Avenir')).status).toBe(204);
    // kept with the service's record
    expect(rows.every(onDisk)).toBe(true);
  });

  it('a match whose download ends after Go live waits for the end of the service', async () => {
    await start();
    let open = () => {};
    google.gate = new Promise((r) => {
      open = r;
    });
    const [a] = await ask('Avenir');
    await expect.poll(() => google.asked.length).toBe(1);
    await goLive(await plan('Avenir'));
    open();
    await hub.jobs.idle();
    const job = () => hub.jobs.get(a!.job!.id);
    expect(job()).toMatchObject({
      state: 'queued',
      log: [
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.stringContaining('a service is running'),
      ],
    });
    expect(hub.lib.fonts.standInRows()).toEqual([]);
    expect(hub.lib.files.allFiles().filter((f) => f.mime === 'font/woff2')).toEqual([]);
    // tried again during the service: no download
    const asked = google.asked.length;
    hub.jobs.undefer();
    await expect.poll(() => job().log.length).toBe(5);
    await hub.jobs.idle();
    expect(google.asked).toHaveLength(asked);
    await endService();
    hub.jobs.undefer();
    await expect.poll(() => job().state).toBe('done');
    expect(await named('Avenir')).toHaveLength(4);
  });

  it('a match that waits starts by itself when the service ends', async () => {
    await start();
    let open = () => {};
    google.gate = new Promise((r) => {
      open = r;
    });
    const [a] = await ask('Avenir');
    await expect.poll(() => google.asked.length).toBe(1);
    await goLive(await plan('Avenir'));
    open();
    await hub.jobs.idle();
    expect(hub.jobs.get(a!.job!.id)).toMatchObject({ state: 'queued', family: 'Avenir' });
    await endService();
    await expect.poll(() => hub.jobs.get(a!.job!.id).state, { timeout: 5000 }).toBe('done');
    expect(await named('Avenir')).toHaveLength(4);
  });

  it('is refused in the library process through what the live process reports (two processes)', async () => {
    two = await twoProcesses();
    op = await login(two.base, OPERATE_PIN);
    expect(await ask('Papyrus')).toEqual([{ family: 'Papyrus', state: 'unknown' }]);
    await goLive(await plan('Avenir'));
    await expect
      .poll(async () => (await op.fetch('/fonts/matches/Avenir', { method: 'DELETE' })).status)
      .toBe(423);
    await refused(op);
  });
});

describe('what a match reaches', () => {
  it('an output’s config lists it only when a look, a theme or a stored presentation names the family', async () => {
    await start();
    await add('Avenir');
    await add('Futura');
    await upload('Venue Sans');
    const out = hub.lib.getSetting('outputs')[0]!;
    const families = async () => {
      const r = await fetch(`${hub.url}/api/v1/output/config`, {
        headers: { 'x-ordo-token': out.token! },
      });
      return [...new Set(((await r.json()) as OutputConfigRes).fonts.map((f) => f.family))];
    };
    expect(await families()).toEqual(['Venue Sans']);
    // "Send to preview" of this song on an idle screen draws with it
    await plan('Futura');
    expect(await families()).toEqual(['Venue Sans', 'Futura']);
    const looks = structuredClone(hub.lib.getSetting('looks'));
    for (const look of looks)
      if (look.layers.slide.mode === 'lyricOnly') look.layers.slide.style.fontFamily = 'Avenir';
    hub.lib.putSetting('looks', looks);
    expect(await families()).toEqual(['Venue Sans', 'Avenir', 'Futura']);
  });

  it('a running output hears of a match when the first stored presentation names it, and only then', async () => {
    google = new FakeGoogle();
    two = await twoProcesses(0, { fetch: google.fetch });
    op = await login(two.base, OPERATE_PIN);
    await ask('Avenir', 'Futura');
    await two.lib.jobs.idle();
    const out = two.lib.lib.getSetting('outputs')[0]!;
    const families = async () => {
      const r = await fetch(`${two!.base}/api/v1/output/config`, { headers: { 'x-ordo-token': out.token! } });
      return [...new Set(((await r.json()) as OutputConfigRes).fonts.map((f) => f.family))];
    };
    // a write is answered once the live process has the library's changes up to it: its copy names no match
    await plan('Inter');
    const batches: Change[][] = [];
    two.lib.lib.onChange((c) => batches.push(c));
    const fontChanges = () => batches.map((b) => b.filter((c) => c.kind === 'font'));
    const scans = vi.spyOn(two.lib.lib.fonts, 'namesFontFamily');
    // a save that names neither changes nothing for the outputs and scans nothing
    await plan('Inter');
    expect(scans).not.toHaveBeenCalled();
    expect(fontChanges().flat()).toEqual([]);
    // the first that names one brings one of its rows along, which makes the outputs ask for their fonts again
    await plan('avenir');
    const [first] = await named('Avenir');
    expect(fontChanges().flat()).toEqual([{ kind: 'font', id: first!.id, entity: first }]);
    await expect.poll(families).toEqual(['Avenir']);
    // the next ones do not
    const asked = scans.mock.calls.length;
    await plan('Avenir');
    expect(fontChanges().flat()).toHaveLength(1);
    expect(scans).toHaveBeenCalledTimes(asked);
  });

  it('keys: a slide without the family keeps its own, a slide with it gets one', async () => {
    await start();
    // every key the presentation has had at its revision, oldest first
    const keysOf = (id: string) =>
      (
        hub.db.prepare(`SELECT key FROM prerender_keys WHERE presentation_id = ? ORDER BY rowid`).all(id) as {
          key: string;
        }[]
      ).map((r) => r.key);
    await upload(DEFAULT_FONT);
    const save = async (family?: string) => {
      const big = bigSlide();
      if (family) for (const o of big.objects) if (o.type === 'text') o.style.fontFamily = family;
      const full = fullOf(big);
      await uploadSlideFile(op, full.pages);
      return op.json<Presentation>('/presentations', {
        method: 'POST',
        json: presentationOf([full.standIn]),
      });
    };
    const plain = await save();
    const avenir = await save('Avenir');
    const before = [keysOf(plain.id), keysOf(avenir.id)];
    expect(before.map((k) => k.length)).toEqual([1, 1]);
    await add('Avenir');
    await hub.prerenderKeys.fillNow([plain.id, avenir.id]);
    expect(keysOf(plain.id)).toEqual(before[0]);
    const both = keysOf(avenir.id);
    expect(both).toHaveLength(2);
    expect(both).toContain(before[1]![0]);
    // removed: the key it had, no third one
    await drop('Avenir');
    await hub.prerenderKeys.fillNow([plain.id, avenir.id]);
    expect(keysOf(plain.id)).toEqual(before[0]);
    expect(new Set(keysOf(avenir.id))).toEqual(new Set(both));
  });

  it('table cells are measured with it after every real face; "has the library it" stays no', async () => {
    await start();
    await add('Avenir');
    const real = await upload('Zeta');
    expect(hub.lib.fonts.drawnFonts().map((f) => f.family)).toEqual(['Zeta', ...Array(4).fill('Avenir')]);
    expect(hub.lib.fonts.listFonts()).toEqual(hub.lib.fonts.drawnFonts());
    expect(hub.lib.fonts.libraryFonts()).toEqual([real]);
    // the import's own list: the faces, then the match, as the operator's browser reads them from the library
    const run = vi.spyOn(cpuPool(), 'run');
    try {
      const parts = buildDeck({ slides: [{ shapes: sp({ id: 2, txBody: body(para(textRun('Grace'))) }) }] });
      const hash = await storeDeck(hub, await zipDeck(parts, tempDir()));
      const job = await waitJob(hub, hub.imports.pptx.queueNative(hash, 'Deck.pptx').id);
      expect(job.state).toBe('done');
      const lists = run.mock.calls.flatMap(([kind, input]) =>
        // the calls that measure: the deck's first pass lists its slides only
        kind === 'pptx-scene'
          ? [(input as { fonts?: SceneFontFile[] }).fonts ?? []].filter((l) => l.length)
          : [],
      );
      expect(lists.length).toBeGreaterThan(0);
      for (const list of lists)
        expect(list).toEqual(
          hub.lib.fonts
            .listFonts()
            .map((f) => [
              f.family,
              f.weight,
              false,
              hub.store.abs(f.file.path),
              ...(f.standIn ? [f.unicodeRange] : []),
            ]),
        );
    } finally {
      run.mockRestore();
    }
  });
});

describe('a damaged or orphaned match', () => {
  it('a row whose standIn does not parse never reads as a real face, and its family is dropped at the next start', async () => {
    const dataDir = tempDir();
    await start({ dataDir });
    await add('Avenir');
    await add('Georgia');
    const [first] = await named('Avenir');
    const { standIn: _s, ...bare } = first!;
    hub.db.prepare(`UPDATE stand_in_fonts SET json = ? WHERE id = ?`).run(JSON.stringify(bare), first!.id);
    expect(await named('Avenir')).toHaveLength(3);
    expect(hub.lib.fonts.getFont(first!.id)).toBeUndefined();
    // asked for again, it is made whole
    expect((await ask('Avenir'))[0]!.state).toBe('ready');
    await hub.cleanup();
    await start({ dataDir });
    expect(hub.fonts.matchesDropped).toBe(1);
    expect([...new Set((await fonts()).map((f) => f.family))]).toEqual(['Georgia']);
    expect(google.asked).toEqual([]);
  });

  it('upsertFont refuses a match row', async () => {
    await start();
    await add('Avenir');
    const [f] = await named('Avenir');
    expect(() => hub.lib.fonts.upsertFont(f!)).toThrow(/replaceStandIns/);
  });
});

it('isVariableFont reads the table directory of a WOFF2, a WOFF and a TTF', () => {
  const plain = (first: number, size: number, sig: string, count: number, tables: string[]) => {
    const b = Buffer.alloc(first + size * tables.length);
    b.write(sig, 0, 'latin1');
    b.writeUInt16BE(tables.length, count);
    for (const [i, t] of tables.entries()) b.write(t, first + i * size, 'latin1');
    return b;
  };
  for (const [tables, variable] of [
    [['name', 'fvar'], true],
    [['name', 'head'], false],
  ] as const) {
    expect(isVariableFont(woff2('x', [...tables]))).toBe(variable);
    expect(isVariableFont(plain(44, 20, 'wOFF', 12, [...tables]))).toBe(variable);
    expect(isVariableFont(plain(12, 16, '\0\x01\0\0', 4, [...tables]))).toBe(variable);
  }
  expect(() => isVariableFont(plain(12, 16, 'OTTO', 4, ['name', 'fvar']).subarray(0, 30))).toThrow(
    /cut short/,
  );
});
