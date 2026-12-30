/**
 * B2-B5 plan §4.2 fix 6, in the hub's key set: a key row is reused only while its sig matches, so the sig carries the
 * drawn-part switches (`WORDART_ON`, `PICTURE_FX_ON`) whenever one is off. A build that turns either switch off then
 * computes the keys `drawnPart` now gives (warp drawn flat, picture drawn plain) instead of keeping the rows baked
 * with the switch on; a slide without a warp or picture effects keeps its key either way. The switches are injected
 * (`KeysOptions.wordart`, `.pictureFx`), never edited.
 */
import type { Presentation, Slide } from '@ordo/domain';
import { pictureSource, prerenderKey } from '@ordo/domain/prerender.ts';
import { afterEach, describe, expect, it } from 'vitest';
import { cpuPool } from '../src/pool.ts';
import { PrerenderKeys } from '../src/prerenderkeys.ts';
import { prerenderKeysTask } from '../src/slidetasks.ts';
import { sleep, startHub, type TestHub } from './helpers.ts';
import { bigSlide, presentationOf, textObject } from './prerender-helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, rotation: 0 });
const warped = (): Slide => {
  const s = bigSlide('w', 4, 'w');
  return {
    ...s,
    objects: [
      ...s.objects,
      textObject('art', 'Bent', box(600, 300, 600, 200), { warp: { preset: 'textArchUp' } } as never),
    ],
    prerender: { why: ['chosen'], live: ['lyric'] },
    draw: 'picture',
  };
};
const reflected = (): Slide => {
  const s = bigSlide('f', 4, 'f');
  const img = {
    id: 'pic',
    type: 'image',
    box: box(100, 300, 400, 300),
    mediaId: 'nomedia',
    fit: 'cover',
    opacity: 1,
    reflection: { dist: 0, blur: 0, stA: 0.5, stPos: 0, endA: 0, endPos: 0.5 },
  };
  return {
    ...s,
    objects: [...s.objects, img as never],
    prerender: { why: ['chosen'], live: ['lyric'] },
    draw: 'picture',
  };
};
const plain = (): Slide => ({
  ...bigSlide('p', 4, 'p'),
  prerender: { why: ['chosen'], live: ['lyric'] },
  draw: 'picture',
});

/** The key the domain gives `s` (the stored slide of that id when the hub has saved it) with these switches. */
const keyOf = (s: Slide, o: { wordart?: boolean; pictureFx?: boolean } = {}) => {
  const stored = hub?.lib.presentations
    .list()
    .flatMap((p) => (p.sections ?? []).flatMap((sec) => sec.slides))
    .find((x) => x.id === s.id);
  const fonts = (hub?.lib.fonts.listFonts() ?? []).map((f) => ({
    family: f.family,
    file: { hash: f.file.hash },
  }));
  return prerenderKey(pictureSource(stored ?? s, ['lyric'], { mediaFile: () => undefined, fonts, ...o }));
};

const keys = (pk: PrerenderKeys, p: Presentation) =>
  pk.keysFor(p).then((rs) => Object.fromEntries(rs.map((r) => [r.slideId, r.key])));

const make = (o: { wordart?: boolean; pictureFx?: boolean }) =>
  new PrerenderKeys(hub!.lib, hub!.store, () => cpuPool(), {
    live: () => 'idle',
    log: hub!.log,
    startDelayMs: 60_000,
    ...o,
  });

describe('the keys task and the drawn-part switches', () => {
  it('computes the key of the switches it is given', () => {
    const run = (s: Slide, o: { wordart?: false; pictureFx?: false }) =>
      prerenderKeysTask({ slides: [{ slideId: s.id, standIn: s, media: {} }], fonts: [], ...o }).keys[0];
    expect(run(warped(), {})).toMatchObject({ key: keyOf(warped()) });
    expect(run(warped(), { wordart: false })).toMatchObject({ key: keyOf(warped(), { wordart: false }) });
    expect(run(reflected(), { pictureFx: false })).toMatchObject({
      key: keyOf(reflected(), { pictureFx: false }),
    });
  });
});

describe('PrerenderKeys: a build with a switch turned off recomputes the rows', () => {
  it('a save after WordArt or picture effects are turned off does not reuse the rows computed with them on', async () => {
    hub = await startHub();
    const p = hub.lib.savePresentation(
      { ...presentationOf([warped(), reflected(), plain()]), rev: 1 },
      { create: true },
    );
    const on = await keys(make({}), p);
    expect(on).toEqual({ w: keyOf(warped()), f: keyOf(reflected()), p: keyOf(plain()) });
    hub.lib.prerenderIndex.addKeys(p.id, p.rev, await make({}).keysFor(p));
    // the on keys differ from the off keys for the warped and the reflected slide only
    expect(keyOf(warped(), { wordart: false })).not.toBe(on.w);
    expect(keyOf(reflected(), { pictureFx: false })).not.toBe(on.f);

    expect(await keys(make({ wordart: false }), p)).toEqual({
      w: keyOf(warped(), { wordart: false }),
      f: keyOf(reflected()),
      p: keyOf(plain()),
    });
    expect(await keys(make({ pictureFx: false }), p)).toEqual({
      w: keyOf(warped()),
      f: keyOf(reflected(), { pictureFx: false }),
      p: keyOf(plain()),
    });
  });

  it("the job's fill computes the off key although the newest row's slide is unchanged", async () => {
    hub = await startHub();
    const p = hub.lib.savePresentation({ ...presentationOf([warped()]), rev: 1 }, { create: true });
    hub.lib.prerenderIndex.addKeys(p.id, p.rev, await make({}).keysFor(p));
    expect(hub.lib.prerenderIndex.newestKeyRow(p.id, p.rev, 'w')?.key).toBe(keyOf(warped()));
    const off = make({ wordart: false });
    expect(await off.fillNow([p.id])).toEqual([]);
    expect(hub.lib.prerenderIndex.newestKeyRow(p.id, p.rev, 'w')?.key).toBe(
      keyOf(warped(), { wordart: false }),
    );
    // and back on: the on key is the newest again
    const back = make({});
    await back.fillNow([p.id]);
    await sleep(0);
    expect(hub.lib.prerenderIndex.newestKeyRow(p.id, p.rev, 'w')?.key).toBe(keyOf(warped()));
    off.stop();
    back.stop();
  });
});
