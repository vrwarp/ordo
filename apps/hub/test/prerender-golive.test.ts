/**
 * The goLive bundle, the in-process source and the live process serving slide files and pictures (design/29 §1.3,
 * §1.7): GL1-GL5. A bundle names a pre-rendered slide's head, pages, shape files and pictures, and the keys and
 * picture rows of each presentation; a bundle without them still prepares.
 */
import { type Presentation, type ResolvedPlaylist, degradedKind, newId } from '@ordo/domain';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cpuPool } from '../src/pool.ts';
import { prepareGoLive } from '../src/golive-worker.ts';
import { HEADER_INTERNAL } from '../src/http.ts';
import { EDIT_PIN, login, OPERATE_PIN, startHub, type TestHub } from './helpers.ts';
import { twoProcesses, type TwoProcesses } from './phones-helpers.ts';
import { bigSlide, fullOf, makePng, presentationOf, rect, uploadSlideFile } from './prerender-helpers.ts';

const enc = new TextEncoder();
const dec = new TextDecoder();
const SHAPE_FILE = 'e'.repeat(64);

let hub: TestHub | undefined;
let tp: TwoProcesses | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  await hub?.cleanup();
  await tp?.close();
  hub = tp = undefined;
});

type Bundle = {
  files?: Record<string, { hash: string; bytes: number; mime: string; path: string }>;
  slideHeads?: Record<string, { pages: string[] }>;
  prerenderKeys?: Record<string, string[]>;
  prerenders?: Record<
    string,
    { slideId: string; key: string; size: number; file: { hash: string }; standby?: boolean }[]
  >;
  [k: string]: unknown;
};

/** A slide with a shape that names a geometry file, so the head's `uses.files` is not empty. */
function slideWithShapeFile() {
  const s = bigSlide('geo', 260, 'geo');
  s.objects.push(
    rect('outline', { x: 0, y: 0, w: 50, h: 50, rotation: 0 }, { geom: { ref: SHAPE_FILE } } as never),
  );
  return s;
}

type Api = Awaited<ReturnType<typeof login>>;
type Seeded = {
  ed: Api;
  p: Presentation;
  f: ReturnType<typeof fullOf>;
  key: string;
  playlistId: string;
  pictures: { 3840: string; 1920: string; 640: string };
};

/** A presentation with a pre-rendered slide, its shape file, three pictures and a playlist, through any base. */
async function seed(base: string, addFile: (hash: string) => void): Promise<Seeded> {
  const ed = await login(base, EDIT_PIN);
  addFile(SHAPE_FILE);
  const f = fullOf(slideWithShapeFile());
  await uploadSlideFile(ed, f.pages);
  const p = await ed.json<Presentation>('/presentations', {
    method: 'POST',
    json: presentationOf([f.standIn]),
  });
  const put = async (size: 3840 | 1920 | 640, w: number, h: number) => {
    const body = makePng(w, h, { seed: size });
    const r = await ed.fetch(`/presentations/${p.id}/prerenders/${f.key}?size=${size}`, {
      method: 'PUT',
      headers: { 'content-type': 'image/png' },
      body: new Uint8Array(body),
    });
    if (r.status !== 201) throw new Error(`picture ${size}: ${r.status} ${await r.text()}`);
    return ((await r.json()) as { hash: string }).hash;
  };
  const pictures = {
    3840: await put(3840, 3840, 2160),
    1920: await put(1920, 1920, 1080),
    640: await put(640, 640, 360),
  };
  const pl = await ed.json<{ id: string }>('/playlists', {
    method: 'POST',
    json: { name: 'Sunday', items: [{ id: newId(), kind: 'presentation', presentationId: p.id }] },
  });
  return { ed, p, f, key: f.key, playlistId: pl.id, pictures };
}

async function bundleOf(t: TwoProcesses, playlistId: string): Promise<Bundle> {
  const r = await fetch(`${t.lib.url}/internal/golive/${playlistId}`, {
    headers: { [HEADER_INTERNAL]: 'test-secret' },
  });
  expect(r.status).toBe(200);
  return (await r.json()) as Bundle;
}

describe('the library process bundle (GL1, GL2, GL3)', () => {
  it('lists the head, its pages, the shape file and the pictures, and the keys and rows of each presentation (GL1)', async () => {
    tp = await twoProcesses();
    const s = await seed(tp.base, (h) =>
      tp!.lib.lib.files.addFile({
        hash: h,
        bytes: 40,
        mime: 'application/json',
        path: `media/${h.slice(0, 2)}/${h}.json`,
      }),
    );
    const b = await bundleOf(tp, s.playlistId);
    const files = Object.keys(b.files ?? {});
    // CHANGED EXPECTATION (store-2 step 3b, SU6): the pages of the slide file are not listed while GOLIVE_SLIDE_PAGES is off
    // (no screen reads one); `slideHeads` below still names them. Before: the pages were in `files`.
    for (const h of [s.f.name, SHAPE_FILE, s.pictures[1920]]) expect(files, h).toContain(h);
    // CHANGED EXPECTATION (owner, 4K uploads a): the hub lists only 1920 rows to screens; a stored 3840 picture is not listed.
    expect(files).not.toContain(s.pictures[3840]);
    for (const page of s.f.pages.head.pages) expect(files, page).not.toContain(page);
    expect(files).not.toContain(s.pictures[640]);
    expect(b.files![s.f.name]).toMatchObject({ hash: s.f.name, mime: 'application/json' });
    expect(b.slideHeads).toEqual({ [s.f.name]: { pages: s.f.pages.head.pages } });
    expect(b.prerenderKeys).toEqual({ [s.p.id]: [s.key] });
    expect(b.prerenders![s.p.id]!.map((r) => [r.slideId, r.key, r.size, r.file.hash])).toEqual([
      ['geo', s.key, 1920, s.pictures[1920]],
    ]);
    // a presentation with no record adds nothing: the bundle has none of the new fields
    const ed = await login(tp.base, EDIT_PIN);
    const plain = await ed.json<Presentation>('/presentations', {
      method: 'POST',
      json: presentationOf([bigSlide('p', 5)], 'Plain'),
    });
    const pl = await ed.json<{ id: string }>('/playlists', {
      method: 'POST',
      json: { name: 'Plain', items: [{ id: newId(), kind: 'presentation', presentationId: plain.id }] },
    });
    const none = await bundleOf(tp, pl.id);
    for (const k of ['slideHeads', 'prerenders', 'prerenderKeys'])
      expect(Object.keys(none), k).not.toContain(k);
  });

  it('prepares into a copy whose geoms list the head, pages and pictures, and says a missing page (GL2)', async () => {
    tp = await twoProcesses();
    const s = await seed(tp.base, (h) =>
      tp!.lib.lib.files.addFile({
        hash: h,
        bytes: 40,
        mime: 'application/json',
        path: `media/${h.slice(0, 2)}/${h}.json`,
      }),
    );
    const b = await bundleOf(tp, s.playlistId);
    const out = prepareGoLive({
      playlistId: s.playlistId,
      bundle: enc.encode(JSON.stringify(b)),
      takenAt: 1,
    });
    if (!out.ok) throw new Error(out.reason);
    const r = JSON.parse(dec.decode(out.buffer)) as ResolvedPlaylist;
    const listed = (r.geoms ?? []).map((g) => g.hash);
    // CHANGED EXPECTATION (SU6): no pages in the copy's geoms while GOLIVE_SLIDE_PAGES is off (they were listed before).
    for (const h of [s.f.name, s.pictures[1920]]) expect(listed, h).toContain(h);
    // CHANGED EXPECTATION (owner, 4K uploads a): the hub lists only 1920 rows to screens; a stored 3840 picture is not listed.
    expect(listed).not.toContain(s.pictures[3840]);
    for (const page of s.f.pages.head.pages) expect(listed, page).not.toContain(page);
    expect(r.prerenderKeys).toEqual([s.key]);
    expect(r.prerenders?.map((p) => [p.slideId, p.key, p.size, p.file])).toEqual([
      ['geo', s.key, 1920, s.pictures[1920]],
    ]);
    expect((r.degraded ?? []).filter((d) => degradedKind(d.reason) === 'slideFile')).toEqual([]);
    // the head the hub does not list: the slide's full copy is missing (the list, never the words). CHANGED EXPECTATION (SU6): a
    // missing PAGE is no longer noticed here while GOLIVE_SLIDE_PAGES is off (no screen reads a page); before, it said W40.
    const damaged: Bundle = { ...b, files: { ...b.files } };
    delete damaged.files![s.f.name];
    const bad = prepareGoLive({
      playlistId: s.playlistId,
      bundle: enc.encode(JSON.stringify(damaged)),
      takenAt: 1,
    });
    if (!bad.ok) throw new Error(bad.reason);
    const br = JSON.parse(dec.decode(bad.buffer)) as ResolvedPlaylist;
    expect((br.degraded ?? []).some((d) => degradedKind(d.reason) === 'slideFile')).toBe(true);
  });

  it('marks a stand-by picture standby, lists none of an unrelated key, and keeps the newest per slide and size (GL3)', async () => {
    tp = await twoProcesses();
    const s = await seed(tp.base, (h) =>
      tp!.lib.lib.files.addFile({
        hash: h,
        bytes: 40,
        mime: 'application/json',
        path: `media/${h.slice(0, 2)}/${h}.json`,
      }),
    );
    const db = tp.lib.db;
    const cur = db.prepare(`SELECT standby_id FROM prerender_keys WHERE presentation_id = ?`).get(s.p.id) as {
      standby_id: string;
    };
    // the current key's pictures are removed, so the slide has none of its own: a stand-by serves
    db.prepare(`DELETE FROM prerenders WHERE presentation_id = ?`).run(s.p.id);
    const file = (n: string) => {
      const hash = n.repeat(64);
      tp!.lib.lib.files.addFile({ hash, bytes: 9, mime: 'image/png', path: `media/${n}${n}/${hash}.png` });
      return hash;
    };
    const ins = db.prepare(
      `INSERT INTO prerenders (presentation_id, key, size, slide_id, standby_id, version, kind, hash, mime, bytes, w, h, opaque, made_by, made_role, last_rev, created_at)
       VALUES (?, ?, ?, 'geo', ?, 1, 'slide', ?, 'image/png', 9, 1920, 1080, 1, NULL, 'edit', 1, ?)`,
    );
    ins.run(s.p.id, '1'.repeat(64), 1920, cur.standby_id, file('1'), 100);
    ins.run(s.p.id, '2'.repeat(64), 1920, cur.standby_id, file('2'), 200); // newer stand-by of the same slide and size
    ins.run(s.p.id, '3'.repeat(64), 1920, 'f'.repeat(64), file('3'), 300); // neither current nor a stand-by
    const b = await bundleOf(tp, s.playlistId);
    expect(b.prerenders![s.p.id]).toMatchObject([
      { slideId: 'geo', key: '2'.repeat(64), size: 1920, standby: true },
    ]);
    expect(Object.keys(b.files!)).toContain(file('2'));
    expect(Object.keys(b.files!)).not.toContain(file('3'));
    // the current key's own picture beats any stand-by
    ins.run(s.p.id, s.key, 1920, cur.standby_id, file('4'), 50);
    const c = await bundleOf(tp, s.playlistId);
    expect(c.prerenders![s.p.id]).toMatchObject([{ key: s.key, size: 1920 }]);
    expect(c.prerenders![s.p.id]![0]!.standby).toBeUndefined();
  });
});

describe('the bundle route and the picture keys (two processes)', () => {
  const inter = (t: TwoProcesses) => {
    const f = t.lib.lib.fonts.upsertFont({
      family: 'Inter',
      weight: 400,
      style: 'normal',
      file: { hash: 'e'.repeat(64), bytes: 10, mime: 'font/ttf', path: `fonts/${'e'.repeat(64)}.ttf` },
      source: 'upload',
    });
    t.lib.lib.emit([{ kind: 'font', id: f.id, entity: f }]);
  };
  const addFile = (h: string) =>
    tp!.lib.lib.files.addFile({
      hash: h,
      bytes: 40,
      mime: 'application/json',
      path: `media/${h.slice(0, 2)}/${h}.json`,
    });

  it('Go live right after a font upload serves the new key, not the old picture as the slide\u2019s own', async () => {
    tp = await twoProcesses();
    const s = await seed(tp.base, addFile);
    inter(tp);
    const b = await bundleOf(tp, s.playlistId);
    expect(b.prerenderKeys?.[s.p.id]).toHaveLength(1);
    expect(b.prerenderKeys?.[s.p.id]?.[0]).not.toBe(s.key);
    // the old key's picture is at most a stand-by
    expect((b.prerenders?.[s.p.id] ?? []).every((r) => r.standby === true)).toBe(true);
  });

  it('lists no key and no picture of a presentation it could not fill, and keeps its head', async () => {
    tp = await twoProcesses();
    const s = await seed(tp.base, addFile);
    vi.spyOn(cpuPool(), 'run').mockRejectedValue(new Error('pool down'));
    inter(tp);
    const b = await bundleOf(tp, s.playlistId);
    expect(b.prerenderKeys?.[s.p.id]).toBeUndefined();
    expect(b.prerenders?.[s.p.id]).toBeUndefined();
    expect(b.slideHeads?.[s.f.name]).toBeDefined();
  });
});

describe('the in-process source (GL5)', () => {
  it('supplies the same three inputs from the library, so a test hub and the live process agree', async () => {
    hub = await startHub();
    const s = await seed(hub.url, (h) =>
      hub!.lib.files.addFile({
        hash: h,
        bytes: 40,
        mime: 'application/json',
        path: `media/${h.slice(0, 2)}/${h}.json`,
      }),
    );
    const op = await login(hub.url, OPERATE_PIN);
    await op.json('/live/events', { method: 'POST', json: { k: 'goLive', playlistId: s.playlistId } });
    const st = await op.json<{ state: { resolved: ResolvedPlaylist } }>('/live');
    const r = st.state.resolved;
    const listed = (r.geoms ?? []).map((g) => g.hash);
    // CHANGED EXPECTATION (SU6): no pages while GOLIVE_SLIDE_PAGES is off (they were listed before).
    for (const h of [s.f.name, s.pictures[1920]]) expect(listed, h).toContain(h);
    // CHANGED EXPECTATION (owner, 4K uploads a): the hub lists only 1920 rows to screens; a stored 3840 picture is not listed.
    expect(listed).not.toContain(s.pictures[3840]);
    for (const page of s.f.pages.head.pages) expect(listed, page).not.toContain(page);
    expect(listed).not.toContain(s.pictures[640]);
    expect(r.prerenderKeys).toEqual([s.key]);
    expect(r.prerenders).toHaveLength(1);
  });
});
