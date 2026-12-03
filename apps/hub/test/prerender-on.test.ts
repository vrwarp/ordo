/**
 * A hub with pictures ON (`prerenderConfig('on')`, what every hub is after the release's switch commit, Q120 "one switch
 * for all"), end to end through its routes (B1 Track D step 1): what it tells, the pictures of both sizes in a goLive and
 * the files a screen fetches of them, a stand-by after a font upload, the no-picture line (W33), and the picture route
 * during a service. The cases that exist for the other settings stay in prerender-switch.test.ts (PR1-PR3, PS1-PS7), the
 * import plan on hubs with and without LibreOffice in pptx-whole-import.test.ts (T4: on and no LibreOffice keeps heavy
 * slides whole; on with LibreOffice keeps today's plan, Q27.b), and the bundle rules in prerender-golive.test.ts (GL1-GL3).
 */
import { degradedKind, newId, type Presentation, type ResolvedPlaylist, screenFiles } from '@ordo/domain';
import type { HubCapabilities } from '@ordo/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { prerenderConfig } from '../src/config.ts';
import { type Client, EDIT_PIN, login, OPERATE_PIN, sleep, startHub, type TestHub } from './helpers.ts';
import { refusal } from './phones-helpers.ts';
import { bigSlide, fullOf, makePng, presentationOf, uploadSlideFile } from './prerender-helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

const keysOf = (h: TestHub, id: string) =>
  (
    h.db
      .prepare(
        `SELECT key, standby_id FROM prerender_keys WHERE presentation_id = ? ORDER BY created_at, key`,
      )
      .all(id) as { key: string; standby_id: string }[]
  ).map((r) => r.key);

const put = (c: Client, id: string, key: string, size: 1920 | 3840) =>
  c.fetch(`/presentations/${id}/prerenders/${key}?size=${size}`, {
    method: 'PUT',
    headers: { 'content-type': 'image/png' },
    body: new Uint8Array(makePng(size, (size * 9) / 16, { seed: size })),
  });

/** An on hub with one presentation of one pre-rendered slide, its key (the hub's own row) and a playlist of it. */
async function onHub(title = 'Pre-rendered') {
  hub = await startHub({ prerender: prerenderConfig('on') });
  const ed = await login(hub.url, EDIT_PIN);
  const op = await login(hub.url, OPERATE_PIN);
  const p = await addPresentation(ed, bigSlide('big', 300, title), title);
  const [key] = keysOf(hub, p.id);
  if (!key) throw new Error('no key row');
  const pl = await playlistOf(ed, [p.id]);
  return { h: hub, ed, op, p, key, pl };
}

async function addPresentation(ed: Client, slide = bigSlide(), title = 'Pre-rendered') {
  const f = fullOf(slide);
  await uploadSlideFile(ed, f.pages);
  return await ed.json<Presentation>('/presentations', {
    method: 'POST',
    json: presentationOf([f.standIn], title),
  });
}

const playlistOf = (ed: Client, ids: string[]) =>
  ed.json<{ id: string }>('/playlists', {
    method: 'POST',
    json: {
      name: 'Sunday',
      items: ids.map((presentationId) => ({ id: newId(), kind: 'presentation', presentationId })),
    },
  });

const goLive = (op: Client, playlistId: string) =>
  op.json('/live/events', { method: 'POST', json: { k: 'goLive', playlistId } });
const endService = (op: Client) =>
  op.json('/live/events', { method: 'POST', json: { k: 'endService', at: Date.now() } });
const liveState = async (op: Client) =>
  (
    await op.json<{
      seq: number;
      state: {
        mode: string;
        resolved?: ResolvedPlaylist;
        prerendered?: { key: string; size: number; file: string }[];
      };
    }>('/live')
  ).state;
const pictureLines = (r: ResolvedPlaylist) =>
  (r.degraded ?? []).filter((d) => degradedKind(d.reason) === 'picture');

describe('an on hub tells it (ON1)', () => {
  it('GET /capabilities says prerender on (setting on), and the public /health says on', async () => {
    const { h, ed } = await onHub();
    expect((await ed.json<HubCapabilities>('/capabilities')).prerender).toEqual({
      state: 'on',
      setting: 'on',
    });
    const health = (await (await fetch(`${h.url}/api/v1/health`)).json()) as Record<string, unknown>;
    expect(health.prerender).toBe('on');
  });
});

describe('the pictures of a service on an on hub (ON2-ON4)', () => {
  it('ON2: both sizes of the current key are listed in the goLive, with their files, no W33 line, and a screen fetches only the 1920 copy', async () => {
    const { ed, op, p, key, pl } = await onHub();
    const r4k = await put(ed, p.id, key, 3840);
    const r1080 = await put(ed, p.id, key, 1920);
    expect([r4k.status, r1080.status]).toEqual([201, 201]);
    const f4k = ((await r4k.json()) as { hash: string }).hash;
    const f1080 = ((await r1080.json()) as { hash: string }).hash;
    await goLive(op, pl.id);
    const s = await liveState(op);
    expect(s.mode).toBe('live');
    const r = s.resolved!;
    expect(r.prerenderKeys).toEqual([key]);
    expect(
      (r.prerenders ?? []).map(({ slideId, size, file, key: k, standby }) => ({
        slideId,
        size,
        file,
        k,
        standby,
      })),
    ).toEqual([
      { slideId: 'big', size: 3840, file: f4k, k: key, standby: undefined },
      { slideId: 'big', size: 1920, file: f1080, k: key, standby: undefined },
    ]);
    const hashes = r.files.map((f) => f.hash);
    expect(hashes).toEqual(expect.arrayContaining([f4k, f1080]));
    expect(pictureLines(r)).toEqual([]);
    // design/29 §1.6, Q110.c: the screen's fill leaves the 3840 copy out; the manifest itself keeps it.
    const screen = screenFiles(r, 1920).map((f) => f.hash);
    expect(screen).toContain(f1080);
    expect(screen).not.toContain(f4k);
    expect(screen).toHaveLength(hashes.length - 1);
  });

  it('ON3: a slide without its picture gets the W33 line in the goLive, and none once its picture exists', async () => {
    const { ed, op, p, key, pl } = await onHub();
    await goLive(op, pl.id);
    const without = (await liveState(op)).resolved!;
    expect(without.prerenders).toBeUndefined();
    expect(pictureLines(without)).toHaveLength(1);
    expect(pictureLines(without)[0]).toMatchObject({ presentationId: p.id });
    await endService(op);
    expect((await put(ed, p.id, key, 1920)).status).toBe(201);
    await goLive(op, pl.id);
    expect(pictureLines((await liveState(op)).resolved!)).toEqual([]);
  });

  /** A new face of the slide's family (no save): the keys job adds the new key beside the old one at the same revision. */
  async function fontUpload(h: TestHub, id: string, old: string): Promise<string> {
    const f = h.lib.upsertFont({
      family: 'Inter',
      weight: 700,
      style: 'normal',
      file: { hash: 'b'.repeat(64), bytes: 10, mime: 'font/ttf', path: `fonts/${'b'.repeat(64)}.ttf` },
      source: 'upload',
    });
    h.lib.emit([{ kind: 'font', id: f.id, entity: f }]);
    let fresh: string | undefined;
    for (let i = 0; i < 100 && !fresh; i++) {
      fresh = keysOf(h, id).find((k) => k !== old);
      if (!fresh) await sleep(50);
    }
    if (!fresh) throw new Error('the keys job wrote no new key');
    return fresh;
  }

  it('ON4: after a font upload of a family the picture draws, the old picture serves as a stand-by (W39), never as the current one', async () => {
    const { h, ed, op, p, key, pl } = await onHub();
    expect((await put(ed, p.id, key, 1920)).status).toBe(201);
    const fresh = await fontUpload(h, p.id, key);
    // both rows are kept at the revision, so a bake that started before the upload still lands (prerenderkeys.ts)
    expect(keysOf(h, p.id)).toEqual([key, fresh]);
    expect((await put(ed, p.id, key, 3840)).status).toBe(201);
    await goLive(op, pl.id);
    const r = (await liveState(op)).resolved!;
    // the slide's key is the newest one: the old key is no key of the service (prerender.add refuses it while live)
    expect(r.prerenderKeys).toEqual([fresh]);
    expect(r.prerenders).toMatchObject([
      { slideId: 'big', key, size: 3840, standby: true },
      { slideId: 'big', key, size: 1920, standby: true },
    ]);
    // a stand-by is a picture: no W33 line
    expect(pictureLines(r)).toEqual([]);
    await endService(op);
    // the new key's own picture replaces the stand-by
    expect((await put(ed, p.id, fresh, 1920)).status).toBe(201);
    await goLive(op, pl.id);
    const again = (await liveState(op)).resolved!;
    expect(again.prerenders?.find((x) => x.size === 1920)).toMatchObject({ key: fresh });
    expect(again.prerenders?.find((x) => x.size === 1920)?.standby).toBeUndefined();
  });

  it('ON4b: a key that replaced the old one with another stand-by id (a picture file replaced) leaves the old picture unlisted: drawn live, W33', async () => {
    const { h, ed, op, p, key, pl } = await onHub();
    expect((await put(ed, p.id, key, 1920)).status).toBe(201);
    const idx = h.lib.prerenderIndex;
    const rev = (h.lib.presentations.get(p.id) as Presentation).rev;
    const [row] = idx.keysAt(p.id, rev);
    await sleep(5);
    // what the keys job writes after a slide's picture file is replaced: a new key AND a new stand-by id, beside the old
    idx.addKeys(p.id, rev, [
      { slideId: row!.slideId, key: 'c'.repeat(64), standbyId: 'd'.repeat(64), sig: 'replaced' },
    ]);
    await goLive(op, pl.id);
    const r = (await liveState(op)).resolved!;
    expect(r.prerenderKeys).toEqual(['c'.repeat(64)]);
    expect(r.prerenders).toBeUndefined();
    expect(pictureLines(r)).toHaveLength(1);
  });
});

describe('the picture route during a service on an on hub (ON5)', () => {
  it("accepts the live key and announces it (prerender.add), pauses another presentation's key until End service", async () => {
    const { ed, op, p, key, pl } = await onHub();
    const other = await addPresentation(ed, bigSlide('other', 310, 'Other'), 'Other');
    const [otherKey] = keysOf(hub!, other.id);
    await goLive(op, pl.id);
    const before = await op.json<{ seq: number }>('/live');
    const ok = await put(ed, p.id, key, 1920);
    expect(ok.status).toBe(201);
    const file = ((await ok.json()) as { hash: string }).hash;
    const after = await op.json<{ seq: number; state: { prerendered?: unknown[] } }>('/live');
    expect(after.seq).toBe(before.seq + 1);
    expect(after.state.prerendered).toEqual([
      { presentationId: p.id, slideId: 'big', key, size: 1920, file },
    ]);
    const paused = await put(ed, other.id, otherKey!, 1920);
    expect(paused.status).toBe(503);
    expect((await refusal(paused)).code).toBe('paused_during_service');
    await endService(op);
    expect((await put(ed, other.id, otherKey!, 1920)).status).toBe(201);
  });
});
