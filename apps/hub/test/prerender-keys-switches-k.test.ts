/**
 * Close fix round 1 (review finding compat-compat-keyrow-sig-misses-chart-adjwide-switches): 0.15.0's drawn-part
 * switches CHART_ON (`chartDraw: 1`), ADJ_WIDE_ON (`adjDraw: 1`) and WARP_OUTLINE_ON (`warpDraw: 2`) are in the key
 * row's sig and the pool's key task as WORDART_ON and PICTURE_FX_ON are (15d18d6): a build that turns one off computes
 * the key `drawnPart` now gives instead of reusing the row computed with it on. A slide that holds a chart or an
 * `adjWide` geometry also carries that in its sig while the switch is on, so a build without these switches (0.14.0,
 * whose sig has no such term) never takes a 0.15.0 row for one: it computes its own key (the legacy rect, the clamped
 * angle). A slide without them keeps 0.14.0's sig. The switches are injected (`KeysOptions`), never edited.
 */
import type { Presentation, Slide } from '@ordo/domain';
import { pictureSource, prerenderKey } from '@ordo/domain/prerender.ts';
import { afterEach, describe, expect, it } from 'vitest';
import { cpuPool } from '../src/pool.ts';
import { PrerenderKeys, sigMarks } from '../src/prerenderkeys.ts';
import { prerenderKeysTask } from '../src/slidetasks.ts';
import { startHub, type TestHub } from './helpers.ts';
import { bigSlide, presentationOf, rect, textObject } from './prerender-helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, rotation: 0 });
const ink = { r: 0, g: 0, b: 0, a: 1 };
const withObject = (id: string, o: unknown): Slide => {
  const s = bigSlide(id, 4, id);
  return {
    ...s,
    objects: [...s.objects, o as never],
    prerender: { why: ['chosen'], live: ['lyric'] },
    draw: 'picture',
  };
};
const charted = () =>
  withObject(
    'c',
    rect('chart', box(300, 200, 800, 500), {
      chart: {
        unit: 2,
        categories: ['A'],
        groups: [{ kind: 'bar', dir: 'col', series: [{ values: [1], fill: 0 }] }],
        fills: [{ color: ink }],
        lines: [],
        texts: [{ fontFamily: 'Inter', fontSizePx: 36, color: ink }],
      },
    } as never),
  );
const wide = () =>
  withObject(
    'a',
    rect('arc', box(300, 200, 400, 400), {
      geom: {
        preset: 'pie',
        adj: [
          ['adj1', 0],
          ['adj2', 10_000_000],
        ],
        adjWide: [['adj2', 18_000_000]],
      },
    } as never),
  );
const warped = () =>
  withObject(
    'w',
    textObject('art', 'Bent', box(600, 300, 600, 200), { warp: { preset: 'textArchUp' } } as never),
  );
const plain = (): Slide => ({
  ...bigSlide('p', 4, 'p'),
  prerender: { why: ['chosen'], live: ['lyric'] },
  draw: 'picture',
});

type Sw = { charts?: boolean; adjWide?: boolean; warpOutline?: boolean };
const keyOf = (s: Slide, o: Sw = {}) => {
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
const make = (o: Sw & { wordart?: boolean; pictureFx?: boolean }) =>
  new PrerenderKeys(hub!.lib, hub!.store, () => cpuPool(), {
    live: () => 'idle',
    log: hub!.log,
    startDelayMs: 60_000,
    ...o,
  });

describe('the keys task and the 0.15.0 drawn-part switches', () => {
  it('computes the key of the switches it is given', () => {
    const run = (s: Slide, o: { charts?: false; adjWide?: false; warpOutline?: true }) =>
      prerenderKeysTask({ slides: [{ slideId: s.id, standIn: s, media: {} }], fonts: [], ...o }).keys[0];
    expect(run(charted(), { charts: false })).toMatchObject({ key: keyOf(charted(), { charts: false }) });
    expect(run(wide(), { adjWide: false })).toMatchObject({ key: keyOf(wide(), { adjWide: false }) });
    expect(run(warped(), { warpOutline: true })).toMatchObject({
      key: keyOf(warped(), { warpOutline: true }),
    });
    // the switches change only the slides that hold what they draw
    expect(keyOf(charted(), { charts: false })).not.toBe(keyOf(charted()));
    expect(keyOf(wide(), { adjWide: false })).not.toBe(keyOf(wide()));
    expect(keyOf(warped(), { warpOutline: true })).not.toBe(keyOf(warped()));
  });
});

describe('PrerenderKeys: charts, wide angles and outline warps in the sig', () => {
  it('a save after charts, adjWide or the outline warp are switched does not reuse the rows computed before', async () => {
    hub = await startHub();
    const p = hub.lib.savePresentation(
      { ...presentationOf([charted(), wide(), warped(), plain()]), rev: 1 },
      { create: true },
    );
    const on = await keys(make({}), p);
    expect(on).toEqual({ c: keyOf(charted()), a: keyOf(wide()), w: keyOf(warped()), p: keyOf(plain()) });
    hub.lib.prerenderIndex.addKeys(p.id, p.rev, await make({}).keysFor(p));

    expect(await keys(make({ charts: false }), p)).toEqual({ ...on, c: keyOf(charted(), { charts: false }) });
    expect(await keys(make({ adjWide: false }), p)).toEqual({ ...on, a: keyOf(wide(), { adjWide: false }) });
    expect(await keys(make({ warpOutline: true }), p)).toEqual({
      ...on,
      w: keyOf(warped(), { warpOutline: true }),
    });
  });

  it("a slide with a chart or a wide angle carries it in its sig while drawn; others keep 0.14.0's sig terms", () => {
    // 0.14.0's sig is the digest of { slide, media, faces, moving?, off? }: a term it never writes makes a 0.15.0 sig
    // one it never computes, so it never reuses that row (it keys the legacy rect, the clamped angle itself).
    // N7's chartLook (CHART_LOOK_ON, default on) marks this column chart too (prerender-keys-switches-fx.test.ts).
    // So does chartPpt (CHART_PPT_ON, default on): the chart laid out at PowerPoint's measures.
    expect(sigMarks(charted(), { chartLook: false, chartPpt: false })).toEqual({ drawn: ['chartDraw'] });
    expect(sigMarks(charted(), { chartPpt: false })).toEqual({ drawn: ['chartDraw', 'chartLook'] });
    expect(sigMarks(charted(), {})).toEqual({ drawn: ['chartDraw', 'chartFit', 'chartLook', 'chartPpt'] });
    expect(sigMarks(wide(), {})).toEqual({ drawn: ['adjDraw'] });
    // The warped fixture has the lyric style's outline: judge-40 D's mark (EVEN_BENT_OUTLINE_ON, default on) is off here.
    expect(sigMarks(warped(), { evenOutline: false })).toEqual({});
    expect(sigMarks(warped(), { warpOutline: true, evenOutline: false })).toEqual({ drawn: ['warpDraw'] });
    expect(sigMarks(warped(), {})).toEqual({ drawn: ['warpStroke'] });
    expect(sigMarks(plain(), {})).toEqual({});
    // Off, the slide is keyed as 0.14.0 keys it (the off term of the switch says so).
    expect(sigMarks(charted(), { charts: false })).toEqual({});
    expect(sigMarks(wide(), { adjWide: false })).toEqual({});
    // A live chart is not drawn by the picture: nothing to mark.
    const live = { ...charted(), prerender: { why: ['chosen'], live: ['lyric', 'chart'] } } as Slide;
    expect(sigMarks(live, {})).toEqual({});
    // A slide kept as a slide file: its objects are not read for the sig, so it is marked whenever a switch is on.
    const file = {
      ...plain(),
      prerender: { why: ['chosen'], live: [], file: { ref: 'f'.repeat(64) } },
    } as never;
    expect(sigMarks(file, {})).toEqual({ drawn: ['chartFit', 'chartGoal', 'file', 'textMiter'] });
    // Every drawn-part switch off (0.16.0 N4, N8 and the fit floor are on by default too, and BT1/BT2's letter spacing
    // and Boxed look on bent text since the 0.16.0 close).
    expect(
      sigMarks(file, {
        charts: false,
        adjWide: false,
        warpSpacing: false,
        warpBox: false,
        tableVert: false,
        glowOutline: false,
        evenOutline: false,
        fitHold: false,
        insetAnchor: false,
        fitFloor: false,
        textPpt: false,
      }),
    ).toEqual({});
  });
});
