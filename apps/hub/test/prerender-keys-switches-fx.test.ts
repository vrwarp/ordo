/**
 * 0.16.0 F0 (tracks BT1, BT2): WARP_SPACING_ON (`warpSpacing: 1`) and WARP_BOX_ON (`warpBox: 1`) in the key row's
 * sig and the pool's key task. Both ship on in 0.16.0 (owner 2026-12-21T08:40Z), so each joins as GLOW_AROUND_OUTLINE_ON
 * does: a slide whose drawn part they mark carries the mark in its sig, and a hub with one turned off (injected) tells
 * the pool so and computes the key of the drawing without it instead of reusing the row computed with it on. Rows: on/off x spaced/unspaced x boxed/unboxed x warped/flat. The
 * switches are injected (`KeysOptions`), never edited.
 */
import type { Presentation, Slide } from '@ordo/domain';
import { pictureSource, prerenderKey } from '@ordo/domain/prerender.ts';
import { afterEach, describe, expect, it } from 'vitest';
import { cpuPool } from '../src/pool.ts';
import { PrerenderKeys, sigMarks } from '../src/prerenderkeys.ts';
import { prerenderKeysTask } from '../src/slidetasks.ts';
import { startHub, type TestHub } from './helpers.ts';
import { bigSlide, presentationOf, textObject } from './prerender-helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, rotation: 0 });
const withObject = (id: string, o: unknown): Slide => {
  const s = bigSlide(id, 4, id);
  return {
    ...s,
    objects: [...s.objects, o as never],
    prerender: { why: ['chosen'], live: ['lyric'] },
    draw: 'picture',
  };
};
const art = (id: string, warp: boolean, style: Record<string, unknown>) => {
  const o = textObject(
    'art',
    'Bent',
    box(600, 300, 600, 200),
    warp ? ({ warp: { preset: 'textArchUp' } } as never) : {},
  );
  return withObject(id, { ...o, style: { ...o.style, ...style } });
};
const fill = { fill: { color: { r: 0, g: 0, b: 0, a: 1 }, radius: 0 } };
const spaced = () => art('sp', true, { letterSpacing: 12 });
const flatSpaced = () => art('fs', false, { letterSpacing: 12 });
const boxed = () => art('bx', true, fill);
const flatBoxed = () => art('fb', false, fill);
const bare = () => art('ba', true, {});

type Sw = {
  warpSpacing?: boolean;
  warpBox?: boolean;
  glowOutline?: boolean;
  glowBlur?: boolean;
  chartLook?: boolean;
  chartPpt?: boolean;
  textPpt?: boolean;
};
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
const make = (o: Sw) =>
  new PrerenderKeys(hub!.lib, hub!.store, () => cpuPool(), {
    live: () => 'idle',
    log: hub!.log,
    startDelayMs: 60_000,
    ...o,
  });

describe('the keys task and the 0.16.0 bent-text switches (on in 0.16.0)', () => {
  it('computes the key of the switches it is given, changing only the slides they mark; off is a key of its own', () => {
    const run = (s: Slide, o: { warpSpacing?: false; warpBox?: false }) =>
      prerenderKeysTask({ slides: [{ slideId: s.id, standIn: s, media: {} }], fonts: [], ...o }).keys[0];
    // The build's (WARP_SPACING_ON, WARP_BOX_ON on): the keys of the switches on.
    expect(run(spaced(), {})).toMatchObject({ key: keyOf(spaced(), { warpSpacing: true }) });
    expect(run(boxed(), {})).toMatchObject({ key: keyOf(boxed(), { warpBox: true }) });
    // Off (injected): the keys of 0.15.0's drawing.
    expect(run(spaced(), { warpSpacing: false })).toMatchObject({
      key: keyOf(spaced(), { warpSpacing: false }),
    });
    expect(run(boxed(), { warpBox: false })).toMatchObject({ key: keyOf(boxed(), { warpBox: false }) });
    expect(keyOf(spaced(), { warpSpacing: true })).not.toBe(keyOf(spaced(), { warpSpacing: false }));
    expect(keyOf(boxed(), { warpBox: true })).not.toBe(keyOf(boxed(), { warpBox: false }));
    for (const s of [flatSpaced(), flatBoxed(), bare()]) {
      expect(keyOf(s, { warpSpacing: true, warpBox: true })).toBe(
        keyOf(s, { warpSpacing: false, warpBox: false }),
      );
    }
  });
});

describe('PrerenderKeys: letter-spaced and boxed bent text in the sig', () => {
  it('a save after a switch is turned off does not reuse the rows computed while on', async () => {
    hub = await startHub();
    const p = hub.lib.savePresentation(
      { ...presentationOf([spaced(), boxed(), flatSpaced(), bare()]), rev: 1 },
      { create: true },
    );
    const on = await keys(make({}), p);
    expect(on).toEqual({
      sp: keyOf(spaced(), { warpSpacing: true }),
      bx: keyOf(boxed(), { warpBox: true }),
      fs: keyOf(flatSpaced(), {}),
      ba: keyOf(bare(), {}),
    });
    hub.lib.prerenderIndex.addKeys(p.id, p.rev, await make({}).keysFor(p));
    expect(await keys(make({ warpSpacing: false }), p)).toEqual({
      ...on,
      sp: keyOf(spaced(), { warpSpacing: false }),
    });
    expect(await keys(make({ warpBox: false }), p)).toEqual({
      ...on,
      bx: keyOf(boxed(), { warpBox: false }),
    });
  });

  it('sig marks: while on (the default), only for the slides drawn differently; none while off', () => {
    // Judge-40 D's mark (the fixtures are outlined bent text, the lyric style's outline) is off here: its own test below.
    expect(sigMarks(spaced(), { charts: false, adjWide: false, evenOutline: false })).toEqual({
      drawn: ['warpSpacing'],
    });
    expect(
      sigMarks(spaced(), { charts: false, adjWide: false, evenOutline: false, warpSpacing: false }),
    ).toEqual({});
    expect(sigMarks(boxed(), { charts: false, adjWide: false, evenOutline: false })).toEqual({
      drawn: ['warpBox'],
    });
    expect(sigMarks(boxed(), { charts: false, adjWide: false, evenOutline: false, warpBox: false })).toEqual(
      {},
    );
    expect(
      sigMarks(flatSpaced(), {
        charts: false,
        adjWide: false,
        evenOutline: false,
        warpSpacing: true,
        warpBox: true,
      }),
    ).toEqual({});
    expect(
      sigMarks(bare(), {
        charts: false,
        adjWide: false,
        evenOutline: false,
        warpSpacing: true,
        warpBox: true,
      }),
    ).toEqual({});
  });
});

describe('judge-40 B: GLOW_AROUND_OUTLINE_ON (default on) in the sig and the keys task', () => {
  const glowStyle = {
    glow: { radius: 10, color: { r: 255, g: 210, b: 0, a: 0.8 } },
    outline: { width: 8, color: { r: 200, g: 30, b: 30, a: 1 } },
  };
  const glowing = () => art('gl', false, glowStyle);
  const glowOnly = () => art('go', false, { glow: glowStyle.glow, outline: undefined });
  type G = { glowOutline?: boolean };
  const gKeyOf = (s: Slide, o: G) => keyOf(s, o);

  it('sig marks: a glowing outlined text while on (the default), none while off', () => {
    expect(sigMarks(glowing(), { charts: false, adjWide: false, glowBlur: false })).toEqual({
      drawn: ['glowOutline'],
    });
    expect(sigMarks(glowing(), { charts: false, adjWide: false, glowOutline: false })).toEqual({});
    expect(sigMarks(glowOnly(), { charts: false, adjWide: false })).toEqual({});
  });

  it('the keys task computes the key of the switch it is given; off is a key of its own', () => {
    const run = (s: Slide, o: { glowOutline?: false }) =>
      prerenderKeysTask({ slides: [{ slideId: s.id, standIn: s, media: {} }], fonts: [], ...o }).keys[0];
    expect(run(glowing(), { glowOutline: false })).toMatchObject({
      key: gKeyOf(glowing(), { glowOutline: false }),
    });
    expect(run(glowing(), {})).toMatchObject({ key: gKeyOf(glowing(), { glowOutline: true }) });
    expect(gKeyOf(glowing(), { glowOutline: false })).not.toBe(gKeyOf(glowing(), { glowOutline: true }));
    expect(gKeyOf(glowOnly(), { glowOutline: false })).toBe(gKeyOf(glowOnly(), { glowOutline: true }));
  });

  it('a save after the switch is turned off does not reuse the rows computed while on', async () => {
    hub = await startHub();
    const p = hub.lib.savePresentation(
      { ...presentationOf([glowing(), glowOnly()]), rev: 1 },
      { create: true },
    );
    const on = await keys(make({}), p);
    expect(on).toEqual({
      gl: gKeyOf(glowing(), { glowOutline: true }),
      go: gKeyOf(glowOnly(), {}),
    });
    hub.lib.prerenderIndex.addKeys(p.id, p.rev, await make({}).keysFor(p));
    expect(await keys(make({ glowOutline: false }), p)).toEqual({
      ...on,
      gl: gKeyOf(glowing(), { glowOutline: false }),
    });
  });
});

describe('judge-40 check gochk-2: GLOW_REDUCED_BLUR_ON (default on) in the sig and the keys task', () => {
  const glowStyle = {
    glow: { radius: 10, color: { r: 255, g: 210, b: 0, a: 0.8 } },
    outline: { width: 8, color: { r: 200, g: 30, b: 30, a: 1 } },
  };
  const glowing = () => art('rg', false, glowStyle);
  const glowOnly = () => art('ro', false, { glow: glowStyle.glow, outline: undefined });

  it('sig marks: a glowing outlined text carries glowBlur while on (the default), not while off', () => {
    expect(sigMarks(glowing(), { charts: false, adjWide: false })).toEqual({
      drawn: ['glowBlur', 'glowOutline'],
    });
    expect(sigMarks(glowing(), { charts: false, adjWide: false, glowBlur: false })).toEqual({
      drawn: ['glowOutline'],
    });
    expect(sigMarks(glowing(), { charts: false, adjWide: false, glowOutline: false })).toEqual({});
    expect(sigMarks(glowOnly(), { charts: false, adjWide: false })).toEqual({});
  });

  it('the keys task computes the key of the switch it is given; off is a key of its own', () => {
    const run = (s: Slide, o: { glowBlur?: false }) =>
      prerenderKeysTask({ slides: [{ slideId: s.id, standIn: s, media: {} }], fonts: [], ...o } as never)
        .keys[0];
    expect(run(glowing(), { glowBlur: false })).toMatchObject({ key: keyOf(glowing(), { glowBlur: false }) });
    expect(run(glowing(), {})).toMatchObject({ key: keyOf(glowing(), { glowBlur: true }) });
    expect(keyOf(glowing(), { glowBlur: false })).not.toBe(keyOf(glowing(), { glowBlur: true }));
    expect(keyOf(glowOnly(), { glowBlur: false })).toBe(keyOf(glowOnly(), { glowBlur: true }));
  });

  it('a save after the switch is turned off does not reuse the rows computed while on', async () => {
    hub = await startHub();
    const p = hub.lib.savePresentation(
      { ...presentationOf([glowing(), glowOnly()]), rev: 1 },
      { create: true },
    );
    const on = await keys(make({}), p);
    expect(on).toEqual({ rg: keyOf(glowing(), { glowBlur: true }), ro: keyOf(glowOnly(), {}) });
    hub.lib.prerenderIndex.addKeys(p.id, p.rev, await make({}).keysFor(p));
    expect(await keys(make({ glowBlur: false }), p)).toEqual({
      ...on,
      rg: keyOf(glowing(), { glowBlur: false }),
    });
  });
});

describe('judge-40 D: EVEN_BENT_OUTLINE_ON (default on) in the sig and the keys task', () => {
  const outline = { outline: { width: 2, color: { r: 200, g: 30, b: 30, a: 1 } } };
  const bentOutlined = () => art('bo', true, outline);
  const flatOutlined = () => art('fo', false, outline);
  const bentBare = () => art('bb', true, { outline: undefined });
  type E = { evenOutline?: boolean };
  const eKeyOf = (s: Slide, o: E) => keyOf(s, o as Sw);

  it('sig marks: a bent outlined text while on (the default), none while off', () => {
    expect(sigMarks(bentOutlined(), { charts: false, adjWide: false } as never)).toEqual({
      drawn: ['warpStroke'],
    });
    expect(sigMarks(bentOutlined(), { charts: false, adjWide: false, evenOutline: false } as never)).toEqual(
      {},
    );
    expect(sigMarks(flatOutlined(), { charts: false, adjWide: false } as never)).toEqual({});
    expect(sigMarks(bentBare(), { charts: false, adjWide: false } as never)).toEqual({});
  });

  it('the keys task computes the key of the switch it is given; off is a key of its own', () => {
    const run = (s: Slide, o: E) =>
      prerenderKeysTask({ slides: [{ slideId: s.id, standIn: s, media: {} }], fonts: [], ...o } as never)
        .keys[0];
    expect(run(bentOutlined(), { evenOutline: false })).toMatchObject({
      key: eKeyOf(bentOutlined(), { evenOutline: false }),
    });
    expect(run(bentOutlined(), {})).toMatchObject({ key: eKeyOf(bentOutlined(), { evenOutline: true }) });
    expect(eKeyOf(bentOutlined(), { evenOutline: false })).not.toBe(
      eKeyOf(bentOutlined(), { evenOutline: true }),
    );
    expect(eKeyOf(flatOutlined(), { evenOutline: false })).toBe(
      eKeyOf(flatOutlined(), { evenOutline: true }),
    );
  });
});

describe('N7: CHART_LOOK_ON (default on) in the sig and the keys task', () => {
  const chartData = {
    unit: 2,
    categories: ['A', 'B'],
    groups: [{ kind: 'bar', dir: 'bar', series: [{ name: 'S', values: [3, 5], fill: 0 }] }],
    fills: [{ color: { r: 200, g: 0, b: 0, a: 1 } }],
    lines: [],
    texts: [{ fontFamily: 'Inter', fontSizePx: 36, color: { r: 255, g: 255, b: 255, a: 1 } }],
  };
  const chartShape = (groups: unknown) => ({
    id: 'ch',
    type: 'shape',
    shape: 'rect',
    box: box(300, 200, 1200, 700),
    opacity: 1,
    radius: 0,
    chart: { ...chartData, groups },
  });
  const barChart = () => withObject('bc', chartShape(chartData.groups));
  const pieChart = () => withObject('pc', chartShape([{ kind: 'pie', series: [{ values: [3, 5] }] }]));
  type L = { chartLook?: boolean };
  const lKeyOf = (s: Slide, o: L) => keyOf(s, o);

  it('sig marks: a chart with axes carries chartLook while on (the default), not while off', () => {
    const off = { adjWide: false, chartPpt: false };
    expect(sigMarks(barChart(), off)).toEqual({ drawn: ['chartDraw', 'chartLook'] });
    expect(sigMarks(barChart(), { ...off, chartLook: false })).toEqual({ drawn: ['chartDraw'] });
    expect(sigMarks(pieChart(), off)).toEqual({ drawn: ['chartDraw'] });
  });

  it('CHART_PPT_ON (default on) marks every chart, and off is a key of its own', async () => {
    expect(sigMarks(pieChart(), { adjWide: false })).toEqual({
      drawn: ['chartDraw', 'chartFit', 'chartPpt'],
    });
    const run = (o: { chartPpt?: false }) => {
      const s = pieChart();
      return prerenderKeysTask({ slides: [{ slideId: s.id, standIn: s, media: {} }], fonts: [], ...o })
        .keys[0] as { key: string };
    };
    expect(run({ chartPpt: false }).key).not.toBe(run({}).key);
    hub = await startHub();
    const p = hub.lib.savePresentation({ ...presentationOf([pieChart()]), rev: 1 }, { create: true });
    const on = await keys(make({}), p);
    expect(on.pc).toBe(run({}).key);
    hub.lib.prerenderIndex.addKeys(p.id, p.rev, await make({}).keysFor(p));
    expect((await keys(make({ chartPpt: false }), p)).pc).toBe(run({ chartPpt: false }).key);
  });

  it('TEXT_PPT_ON (default on) marks an imported text with raised letters, and off is a key of its own', async () => {
    const o = textObject('art', '17 For', box(600, 300, 600, 200), {
      runs: [{ start: 0, end: 2, baseline: 0.3 }],
    } as never);
    const verse = () => withObject('vs', { ...o, style: { ...o.style, lineModel: 'office', pptText: true } });
    expect(sigMarks(verse(), {})).toEqual({ drawn: ['textPpt'] });
    expect(sigMarks(verse(), { textPpt: false })).toEqual({});
    const run = (sw: { textPpt?: false }) => {
      const s = verse();
      return prerenderKeysTask({ slides: [{ slideId: s.id, standIn: s, media: {} }], fonts: [], ...sw })
        .keys[0] as { key: string };
    };
    expect(run({ textPpt: false }).key).not.toBe(run({}).key);
    hub = await startHub();
    const p = hub.lib.savePresentation({ ...presentationOf([verse()]), rev: 1 }, { create: true });
    expect((await keys(make({}), p)).vs).toBe(run({}).key);
    hub.lib.prerenderIndex.addKeys(p.id, p.rev, await make({}).keysFor(p));
    expect((await keys(make({ textPpt: false }), p)).vs).toBe(run({ textPpt: false }).key);
  });

  it('the keys task computes the key of the switch it is given; off is a key of its own', () => {
    const run = (s: Slide, o: { chartLook?: false }) =>
      prerenderKeysTask({ slides: [{ slideId: s.id, standIn: s, media: {} }], fonts: [], ...o }).keys[0];
    expect(run(barChart(), { chartLook: false })).toMatchObject({
      key: lKeyOf(barChart(), { chartLook: false }),
    });
    expect(run(barChart(), {})).toMatchObject({ key: lKeyOf(barChart(), { chartLook: true }) });
    expect(lKeyOf(barChart(), { chartLook: false })).not.toBe(lKeyOf(barChart(), { chartLook: true }));
    expect(lKeyOf(pieChart(), { chartLook: false })).toBe(lKeyOf(pieChart(), { chartLook: true }));
  });

  it('a save after the switch is turned off does not reuse the rows computed while on', async () => {
    hub = await startHub();
    const p = hub.lib.savePresentation(
      { ...presentationOf([barChart(), pieChart()]), rev: 1 },
      { create: true },
    );
    const on = await keys(make({}), p);
    expect(on).toEqual({ bc: lKeyOf(barChart(), { chartLook: true }), pc: lKeyOf(pieChart(), {}) });
    hub.lib.prerenderIndex.addKeys(p.id, p.rev, await make({}).keysFor(p));
    expect(await keys(make({ chartLook: false }), p)).toEqual({
      ...on,
      bc: lKeyOf(barChart(), { chartLook: false }),
    });
  });
});
