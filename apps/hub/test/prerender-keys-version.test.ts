/**
 * A raised PRERENDER_VERSION (design/29 §1.2, owner 2026-12-24 "Raise it to 2"): every picture a hub stored under an
 * older version is stale once after the update. The key rows a released build wrote (version 1) are kept by the
 * library, and a row is reused while its `sig` matches (`keysFor` copies the previous revision's row, the jobs skip a
 * slide whose newest row has the sig), so the version must be in the sig: otherwise an updated hub keeps serving the
 * version-1 picture as the slide's own and refuses the new bake's key. Here the rows of a version-1 build are written by
 * a `PrerenderKeys` with `version: 1` injected (its sig is the one 0.16.x computes), and the hub's own, at
 * PRERENDER_VERSION, must give the slide the new key: the old picture is then a stand-by (W39) until it is remade.
 * The expected keys are computed IN THE TEST with the domain's own functions.
 */
import { newId, type Presentation, stillFile } from '@ordo/domain';
import { PRERENDER_VERSION, pictureSource, prerenderKey, standbyId } from '@ordo/domain/prerender.ts';
import { afterEach, describe, expect, it } from 'vitest';
import { PrerenderKeys } from '../src/prerenderkeys.ts';
import { cpuPool } from '../src/pool.ts';
import { EDIT_PIN, login, OPERATE_PIN, startHub, type TestHub } from './helpers.ts';
import { bigSlide, fullOf, makePng, presentationOf, uploadSlideFile } from './prerender-helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

type Row = { rev: number; slide_id: string; key: string; sig: string };
const rows = (id: string): Row[] =>
  hub!.db
    .prepare(`SELECT rev, slide_id, key, sig FROM prerender_keys WHERE presentation_id = ? ORDER BY rowid`)
    .all(id) as Row[];

function inputs() {
  const fonts = hub!.lib.fonts.listFonts().map((f) => ({ family: f.family, file: { hash: f.file.hash } }));
  return {
    fonts,
    mediaFile: (id: string) => {
      const m = hub!.lib.media.get(id);
      return m ? stillFile(m)?.hash : undefined;
    },
  };
}

/** A library as a version-1 build left it: the presentation's key rows at version 1, and its 1920 picture stored. */
async function storedByVersion1() {
  hub = await startHub();
  const ed = await login(hub.url, EDIT_PIN);
  const f = fullOf(bigSlide());
  await uploadSlideFile(ed, f.pages);
  const p = await ed.json<Presentation>('/presentations', {
    method: 'POST',
    json: presentationOf([f.standIn]),
  });
  const src = pictureSource(f.full, f.standIn.prerender!.live, inputs());
  const v1 = prerenderKey(src, 1);
  hub.db.prepare(`DELETE FROM prerender_keys`).run();
  const old = new PrerenderKeys(hub.lib, hub.store, () => cpuPool(), {
    live: () => 'idle',
    log: hub.log,
    startDelayMs: 60_000,
    version: 1,
  });
  old.start();
  expect(await old.fillNow([p.id])).toEqual([]);
  old.stop();
  expect(hub.lib.prerenderIndex.keySet(p.id)).toEqual([v1]);
  const pic = await ed.fetch(`/presentations/${p.id}/prerenders/${v1}?size=1920`, {
    method: 'PUT',
    headers: { 'content-type': 'image/png' },
    body: new Uint8Array(makePng(1920, 1080)),
  });
  expect(pic.status).toBe(201);
  return { ed, p, src, v1, now: prerenderKey(src) };
}

describe('a picture stored under PRERENDER_VERSION 1 is stale under the raised version', () => {
  it('the version is raised past 1, so the key of the same slide is another', async () => {
    expect(PRERENDER_VERSION).toBeGreaterThan(1);
    const { v1, now } = await storedByVersion1();
    expect(now).not.toBe(v1);
  });

  it("the updated hub's start-up fill gives the slide the new key; the version-1 picture is only its stand-by", async () => {
    const { p, src, v1, now } = await storedByVersion1();
    const sigsBefore = rows(p.id).map((r) => r.sig);
    const pk = new PrerenderKeys(hub!.lib, hub!.store, () => cpuPool(), {
      live: () => 'idle',
      log: hub!.log,
      startDelayMs: 60_000,
    });
    pk.start();
    expect(pk.dirty(p.id)).toBe(true);
    expect(await pk.fillNow([p.id])).toEqual([]);
    pk.stop();
    // the new row is the slide's newest; the version-1 row stays beside it (rows are additive per revision)
    expect(hub!.lib.prerenderIndex.keySet(p.id)).toEqual([now]);
    expect(rows(p.id).map((r) => r.key)).toEqual([v1, now]);
    expect(rows(p.id)[1]!.sig).not.toBe(sigsBefore[0]);
    const g = hub!.lib.prerenderIndex.goLive(p.id, (h) => hub!.lib.files.getFile(h));
    expect(g.keys).toEqual([now]);
    expect(g.rows).toHaveLength(1);
    expect(g.rows[0]).toMatchObject({ key: v1, size: 1920, standby: true });
    // the stand-by id holds no version: the version-1 picture is the same slide's
    expect(rows(p.id).length).toBe(2);
    expect(standbyId(src)).toBe(hub!.lib.prerenderIndex.keysAt(p.id, p.rev)[0]!.standbyId);
  });

  it('a save after the update does not copy the version-1 row: the saved revision has the new key', async () => {
    const { ed, p, now } = await storedByVersion1();
    const cur = hub!.lib.presentations.get(p.id) as Presentation;
    const saved = await ed.json<Presentation>(`/presentations/${p.id}`, {
      method: 'PUT',
      json: { ...cur, title: 'Renamed' },
    });
    expect(saved.rev).toBeGreaterThan(cur.rev);
    expect(
      rows(p.id)
        .filter((r) => r.rev === saved.rev)
        .map((r) => r.key),
    ).toEqual([now]);
  });

  it('the new key takes the remade picture; a Go live then serves it as the own picture', async () => {
    const { ed, p, now } = await storedByVersion1();
    // the updated hub's start-up fill, as in the case above
    const pk = new PrerenderKeys(hub!.lib, hub!.store, () => cpuPool(), {
      live: () => 'idle',
      log: hub!.log,
      startDelayMs: 60_000,
    });
    pk.start();
    await pk.fillNow([p.id]);
    pk.stop();
    const put = await ed.fetch(`/presentations/${p.id}/prerenders/${now}?size=1920`, {
      method: 'PUT',
      headers: { 'content-type': 'image/png' },
      body: new Uint8Array(makePng(1920, 1080, { seed: 7 })),
    });
    expect(put.status).toBe(201);
    const op = await login(hub!.url, OPERATE_PIN);
    const pl = await ed.json<{ id: string }>('/playlists', {
      method: 'POST',
      json: { name: 'S', items: [{ id: newId(), kind: 'presentation', presentationId: p.id }] },
    });
    await op.json('/live/events', { method: 'POST', json: { k: 'goLive', playlistId: pl.id } });
    const st = await op.json<{
      state: { resolved: { prerenderKeys?: string[]; prerenders?: { key: string; standby?: boolean }[] } };
    }>('/live');
    expect(st.state.resolved.prerenderKeys).toEqual([now]);
    const listed = st.state.resolved.prerenders ?? [];
    expect(listed.map((r) => r.key)).toEqual([now]);
    expect(listed[0]!.standby).toBeUndefined();
  });
});
