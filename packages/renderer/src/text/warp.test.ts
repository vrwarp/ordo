import { DEFAULT_LYRIC_STYLE, type TextObject, type TextWarpPreset, TEXT_WARPS } from '@ordo/domain';
import { afterEach, describe, expect, it } from 'vitest';
import { traceCtx } from '../trace.test-util.ts';
import { arcAt, warpArcs, warpAreaArcs } from '../geom/textwarp.ts';
import { LEGACY_FONT_ENV } from './fonts.ts';
import { glyphPainterFor, PLAIN_PAINTER, paintRich } from './paint.ts';
import { clampTextObject, layoutRich } from './rich.ts';
import { testMeasurer } from './test-util.ts';
import {
  dealAreas,
  envelopePoint,
  registerWarpPainter,
  sliceAffine,
  WARP_LIMITS,
  WARP_PAINTER,
} from './warp.ts';

/*
 * The WordArt warp painter (B3, spec-b3-wordart §2, §6, §7 test 6), in node with a recording context: the area
 * dealing, the envelope and slice maths, an affine warp drawn one matrix a run with the plain painter's strings, a
 * path warp's glyphs on its arc, the bounds, the rectangles as polygons, the switch both ways (injected), and
 * hostile values that never throw.
 */

const offs: (() => void)[] = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
});

const BOX = { x: 200, y: 100, w: 1200, h: 450, rotation: 0 };
function obj(text: string, preset: TextWarpPreset, extra: Partial<TextObject> = {}, box = BOX): TextObject {
  return clampTextObject({
    id: 't',
    type: 'text',
    box,
    text,
    style: {
      ...DEFAULT_LYRIC_STYLE,
      fontFamily: 'Golden',
      fontSizePx: 120,
      shadow: undefined,
      outline: undefined,
    },
    opacity: 1,
    warp: { preset },
    ...extra,
  });
}

type Hit = { kind: string; text: string; x: number; y: number; m: number[] };
/** A recording context that also logs where each fillText and strokeText lands (its transform at the call). */
function recorder() {
  const ctx = traceCtx();
  const hits: Hit[] = [];
  const at = (kind: string) => (text: string, x: number, y: number) => {
    const t = ctx.getTransform();
    hits.push({ kind, text, x, y, m: [t.a, t.b, t.c, t.d, t.e, t.f] });
    (ctx as unknown as Record<string, (...a: unknown[]) => void>)[kind]!(text, x, y);
  };
  const proxy = new Proxy(ctx, {
    get(t, k) {
      if (k === 'fillText' || k === 'strokeText') return at(k);
      return (t as unknown as Record<string | symbol, unknown>)[k];
    },
    set(t, k, v) {
      (t as unknown as Record<string | symbol, unknown>)[k] = v;
      return true;
    },
  });
  return { ctx: proxy, trace: ctx.trace, hits };
}
function paint(o: TextObject, scale = 1) {
  const r = recorder();
  const l = layoutRich(testMeasurer(), o, LEGACY_FONT_ENV);
  paintRich(r.ctx, o, l, scale, LEGACY_FONT_ENV, { painter: WARP_PAINTER });
  return r;
}
const apply = (m: number[], x: number, y: number) => ({
  x: m[0]! * x + m[2]! * y + m[4]!,
  y: m[1]! * x + m[3]! * y + m[5]!,
});

describe('the warp maths', () => {
  it('deals the lines to the areas: one line to area 0, Button’s three lines one an area', () => {
    expect(dealAreas(1, 3)).toEqual([0]);
    expect(dealAreas(3, 3)).toEqual([0, 1, 2]);
    expect(dealAreas(2, 1)).toEqual([0, 0]);
    expect(dealAreas(4, 2)).toEqual([0, 0, 1, 1]);
    expect(dealAreas(0, 2)).toEqual([]);
    expect(dealAreas(Number.NaN, Number.NaN)).toEqual([]);
  });

  it('the envelope point at u, v in {0, 1} is an arc end', () => {
    const a = warpArcs('textTriangle', 1200, 450)!;
    const [top, bottom] = warpAreaArcs(a.arcs, 0);
    for (const [u, v, arc] of [
      [0, 0, top],
      [1, 0, top],
      [0, 1, bottom],
      [1, 1, bottom],
    ] as const) {
      const want = arcAt(arc!, u);
      const got = envelopePoint(top!, bottom!, u, v, 10, 20);
      expect(got.x).toBeCloseTo(want.x + 10, 6);
      expect(got.y).toBeCloseTo(want.y + 20, 6);
    }
  });

  it('a slice affine maps its three corners; a degenerate one is none', () => {
    const t0 = { x: 5, y: 7 };
    const t1 = { x: 25, y: 3 };
    const t2 = { x: 9, y: 47 };
    const m = sliceAffine(10, 20, 100, 140, t0, t1, t2)!;
    for (const [x, y, t] of [
      [10, 100, t0],
      [20, 100, t1],
      [10, 140, t2],
    ] as const) {
      const p = apply(m, x, y);
      expect(p.x).toBeCloseTo(t.x, 9);
      expect(p.y).toBeCloseTo(t.y, 9);
    }
    expect(sliceAffine(10, 10, 0, 1, t0, t1, t2)).toBeUndefined();
    expect(sliceAffine(0, 1, 0, 1, t0, t0, t0)).toBeUndefined();
    expect(sliceAffine(0, 1, 0, 1, t0, { x: Number.NaN, y: 0 }, t2)).toBeUndefined();
  });
});

describe('drawing a warp', () => {
  it('textPlain (affine) draws one matrix a run and exactly the plain painter’s strings', () => {
    const o = obj('Amazing grace\nhow sweet', 'textPlain');
    const warped = paint(o)
      .hits.filter((h) => h.kind === 'fillText')
      .map((h) => h.text);
    const r = recorder();
    paintRich(r.ctx, o, layoutRich(testMeasurer(), o, LEGACY_FONT_ENV), 1, LEGACY_FONT_ENV, {
      painter: PLAIN_PAINTER,
    });
    const plain = r.hits.filter((h) => h.kind === 'fillText').map((h) => h.text);
    expect(warped).toEqual(plain);
    expect(paint(o).trace.filter((e) => e[1] === 'transform')).toHaveLength(plain.length);
  });

  it('textPlain stretches the text block over the whole box', () => {
    const o = obj('HHHH', 'textPlain');
    const { hits } = paint(o);
    const h = hits.find((x) => x.kind === 'fillText')!;
    // The run's ink (0.8 em above the baseline, 0.2 em below, in the recording context) fills the box: its left top
    // lands on the box's top left, its left bottom on the bottom left.
    const top = apply(h.m, h.x, h.y - 0.8 * 120);
    const bottom = apply(h.m, h.x, h.y + 0.2 * 120);
    expect([top.x, top.y]).toEqual([expect.closeTo(BOX.x, 3), expect.closeTo(BOX.y, 3)]);
    expect([bottom.x, bottom.y]).toEqual([expect.closeTo(BOX.x, 3), expect.closeTo(BOX.y + BOX.h, 3)]);
  });

  it('textArchUp (path) puts every glyph centre on its arc within 0.5 px', () => {
    const o = obj('Rejoice', 'textArchUp');
    const { hits } = paint(o);
    const glyphs = hits.filter((h) => h.kind === 'fillText');
    expect(glyphs.map((g) => g.text).join('')).toBe('Rejoice');
    const arc = warpAreaArcs(warpArcs('textArchUp', BOX.w, BOX.h)!.arcs, 0)[0]!;
    const near = (x: number, y: number) => {
      let best = Infinity;
      for (let i = 0; i + 3 < arc.xy.length; i += 2) {
        const ax = arc.xy[i]! + BOX.x;
        const ay = arc.xy[i + 1]! + BOX.y;
        const bx = arc.xy[i + 2]! + BOX.x;
        const by = arc.xy[i + 3]! + BOX.y;
        const dx = bx - ax;
        const dy = by - ay;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
        best = Math.min(best, Math.hypot(ax + t * dx - x, ay + t * dy - y));
      }
      return best;
    };
    const em = 0.5 * 120;
    for (const g of glyphs) {
      const c = apply(g.m, g.x + em / 2, g.y);
      expect(near(c.x, c.y), g.text).toBeLessThan(0.5);
    }
  });

  it('textTriangle (envelope) slices each glyph and maps the block top onto the triangle', () => {
    const o = obj('HHHHHH', 'textTriangle');
    const { hits, trace } = paint(o, 2);
    const fills = hits.filter((h) => h.kind === 'fillText');
    expect(fills.length).toBeGreaterThan(6);
    expect(trace.filter((e) => e[1] === 'clip').length).toBe(fills.length);
    const a = warpArcs('textTriangle', BOX.w, BOX.h)!;
    const [top, bottom] = warpAreaArcs(a.arcs, 0);
    // The first slice of the first glyph: the block's top left goes to the triangle's left end, well below the top.
    const first = fills[0]!;
    const unscaled = (m: number[]) => m.map((v) => v / 2);
    const p = apply(unscaled(first.m), first.x, first.y - 0.8 * 120);
    const want = envelopePoint(top!, bottom!, 0, 0, BOX.x, BOX.y);
    expect(p.x).toBeCloseTo(want.x, 3);
    expect(p.y).toBeCloseTo(want.y, 3);
    expect(want.y - BOX.y).toBeGreaterThan(BOX.h / 4);
  });

  it('keeps within WARP_LIMITS: a long text draws coarser, never past the slice bound', () => {
    const o = obj('Alleluia '.repeat(400), 'textWave1', {
      style: { ...DEFAULT_LYRIC_STYLE, fontSizePx: 10 },
    });
    const { hits } = paint(o, 4);
    expect(hits.filter((h) => h.kind === 'fillText').length).toBeLessThanOrEqual(WARP_LIMITS.slices);
    const short = obj('Alleluia '.repeat(30), 'textWave1', {
      style: { ...DEFAULT_LYRIC_STYLE, fontSizePx: 40 },
    });
    expect(paint(short, 4).hits.filter((h) => h.kind === 'fillText').length).toBeLessThanOrEqual(
      WARP_LIMITS.slices,
    );
  });

  it('draws highlights, underlines and strikes as warped polygons, never as rectangles', () => {
    const o = obj('Grace and peace', 'textWave1', {
      runs: [{ start: 0, end: 5, highlight: { r: 255, g: 255, b: 0, a: 1 }, underline: true }],
    });
    const { trace } = paint(o);
    expect(trace.filter((e) => e[1] === 'fillRect')).toEqual([]);
    expect(trace.filter((e) => e[1] === 'lineTo').length).toBeGreaterThan(4);
  });
});

describe('the switch (WORDART_ON, injected)', () => {
  const warped = obj('Arch', 'textArchUp');
  it('applies the painter to a warped text only while on', () => {
    offs.push(registerWarpPainter(false));
    expect(glyphPainterFor(warped)).toBe(PLAIN_PAINTER);
    offs.push(registerWarpPainter(true));
    expect(glyphPainterFor(warped)).toBe(WARP_PAINTER);
    expect(glyphPainterFor({ ...warped, warp: undefined })).toBe(PLAIN_PAINTER);
  });
});

describe('hostile values never throw and draw only finite numbers', () => {
  it('every preset, odd boxes and texts', () => {
    const boxes = [
      { x: 0, y: 0, w: 0, h: 0, rotation: 0 },
      { x: 0, y: 0, w: 1, h: 1, rotation: 0 },
      { x: -5000, y: 3000, w: 1e9, h: 1e9, rotation: 45 },
      { x: 0, y: 0, w: Number.NaN, h: 300, rotation: 0 },
      { x: 10, y: 10, w: 800, h: 0.001, rotation: 0 },
    ];
    const texts = ['', ' ', 'שלום עולם', 'مرحبا', '👩‍👩‍👧 é', 'a\n\n\nb\nc\nd'];
    for (const preset of TEXT_WARPS)
      for (const box of boxes)
        for (const text of texts) {
          const o = obj(text, preset, { warp: { preset, adj: [['adj', 1e7]] } }, box);
          let r: ReturnType<typeof paint> | undefined;
          expect(
            () => {
              r = paint(o);
            },
            `${preset} ${JSON.stringify(box)} ${text}`,
          ).not.toThrow();
          for (const e of r!.trace)
            if (e[1] === 'transform' || e[1] === 'fillText' || e[1] === 'lineTo')
              for (const v of e.slice(2)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
        }
  });
});
