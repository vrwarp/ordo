import { DEFAULT_LYRIC_STYLE, type TextObject, type TextWarpPreset, TEXT_WARPS } from '@ordo/domain';
import { afterEach, describe, expect, it } from 'vitest';
import { effectWork } from '../effects.ts';
import { effectsMade, heavySlide } from '../health.ts';
import { traceCtx } from '../trace.test-util.ts';
import { arcAt, clearWarpMemo, warpArcs, warpAreaArcs, warpMemoStats } from '../geom/textwarp.ts';
import { LEGACY_FONT_ENV } from './fonts.ts';
import { glyphPainterFor, PLAIN_PAINTER, paintRich } from './paint.ts';
import { clampTextObject, layoutRich } from './rich.ts';
import { testMeasurer } from './test-util.ts';
import {
  arcAtBeyond,
  dealAreas,
  envelopePoint,
  registerWarpPainter,
  sliceAffine,
  WARP_AFFINE_TOL_PX,
  WARP_LIMITS,
  WARP_PAINTER,
  WARP_SLICE_PX,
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
    // Each slice of the first glyph is mapped by the affine that fits its four mapped corners (least squares): its
    // centre and the midpoints of its sides go exactly to the means of the mapped corners, and each corner misses its
    // mapped point by exactly a quarter of the envelope's twist across the slice (p00 - p10 - p01 + p11), signed by
    // the corner. So neighbouring slices meet exactly at the middle of their shared edge, on the envelope's mid line,
    // and part at its ends by exactly the sum of their quarter twists, never more. The recording context has no ink
    // metrics: the block is 0.8 em above the baseline and 0.2 below, the line's ink its advance.
    const first = fills[0]!;
    const unscaled = (m: number[]) => m.map((v) => v / 2);
    const slices = fills.filter((f) => f.x === first.x && f.y === first.y);
    const n = slices.length;
    expect(n).toBeGreaterThan(1);
    const ctx = recorder().ctx;
    ctx.font = '120px Golden';
    const gw = ctx.measureText('H').width;
    const lineW = ctx.measureText('HHHHHH').width;
    const yTop = first.y - 0.8 * 120;
    const yBottom = first.y + 0.2 * 120;
    const P = (x: number, v: number) => envelopePoint(top!, bottom!, (x - first.x) / lineW, v, BOX.x, BOX.y);
    const sub = (a: { x: number; y: number }, b: { x: number; y: number }) => ({
      x: a.x - b.x,
      y: a.y - b.y,
    });
    const expectAt = (got: { x: number; y: number }, want: { x: number; y: number }) => {
      expect(got.x).toBeCloseTo(want.x, 3);
      expect(got.y).toBeCloseTo(want.y, 3);
    };
    const edge = (s: number) => first.x + (gw * s) / n;
    const twist = (s: number) => {
      const [a, b] = [edge(s), edge(s + 1)];
      const t = sub(sub(P(a, 0), P(b, 0)), sub(P(a, 1), P(b, 1)));
      return { x: t.x / 4, y: t.y / 4 };
    };
    for (let s = 0; s < n; s++) {
      const m = unscaled(slices[s]!.m);
      const [a, b] = [edge(s), edge(s + 1)];
      const q = twist(s);
      // Corners: p00 and p11 miss by -q, p10 and p01 by +q.
      expectAt(sub(apply(m, a, yTop), P(a, 0)), { x: -q.x, y: -q.y });
      expectAt(sub(apply(m, b, yTop), P(b, 0)), q);
      expectAt(sub(apply(m, a, yBottom), P(a, 1)), q);
      expectAt(sub(apply(m, b, yBottom), P(b, 1)), { x: -q.x, y: -q.y });
      // The centre and the sides' midpoints are exact.
      const mid = (yTop + yBottom) / 2;
      expectAt(apply(m, a, mid), P(a, 0.5));
      expectAt(apply(m, b, mid), P(b, 0.5));
      expectAt(apply(m, (a + b) / 2, mid), P((a + b) / 2, 0.5));
      if (s + 1 < n) {
        // The seam with the next slice: one point at its middle, and a gap at its ends of exactly the two quarter
        // twists (the slice's +q at its top right, the next one's -q' at its top left).
        const m2 = unscaled(slices[s + 1]!.m);
        const q2 = twist(s + 1);
        expectAt(apply(m, b, mid), apply(m2, b, mid));
        expectAt(sub(apply(m, b, yTop), apply(m2, b, yTop)), { x: q.x + q2.x, y: q.y + q2.y });
        expectAt(sub(apply(m, b, yBottom), apply(m2, b, yBottom)), { x: -q.x - q2.x, y: -q.y - q2.y });
      }
    }
    expect(P(first.x, 0).y - BOX.y).toBeGreaterThan(BOX.h / 4);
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

describe('the arc continued past its ends', () => {
  it('is the arc inside [0, 1], and straight on along its end segments outside', () => {
    const a = warpArcs('textWave1', 600, 240)!.arcs[0]!;
    for (const u of [0, 0.3, 0.5, 1]) {
      const p = arcAtBeyond(a, u);
      const q = arcAt(a, u);
      expect(p.x).toBe(q.x);
      expect(p.y).toBe(q.y);
    }
    const n = a.len.length;
    const end = { x: a.xy[2 * n - 2]!, y: a.xy[2 * n - 1]! };
    const prev = { x: a.xy[2 * n - 4]!, y: a.xy[2 * n - 3]! };
    const seg = Math.hypot(end.x - prev.x, end.y - prev.y);
    const past = arcAtBeyond(a, 1.05);
    // 5 % of the arc's length beyond its end, along its last segment.
    expect(past.x).toBeCloseTo(end.x + ((end.x - prev.x) / seg) * 0.05 * a.total, 6);
    expect(past.y).toBeCloseTo(end.y + ((end.y - prev.y) / seg) * 0.05 * a.total, 6);
    const start = { x: a.xy[0]!, y: a.xy[1]! };
    const next = { x: a.xy[2]!, y: a.xy[3]! };
    const s0 = Math.hypot(next.x - start.x, next.y - start.y);
    const before = arcAtBeyond(a, -0.1);
    expect(before.x).toBeCloseTo(start.x - ((next.x - start.x) / s0) * 0.1 * a.total, 6);
    expect(before.y).toBeCloseTo(start.y - ((next.y - start.y) / s0) * 0.1 * a.total, 6);
    // Hostile u: what arcAt gives, never NaN from the continuation.
    for (const u of [Number.NaN, Infinity, -Infinity]) {
      const p = arcAtBeyond(a, u);
      expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    }
  });
});

describe('right-to-left and joining scripts drawn one affine a word', () => {
  // A no-break space keeps the line one run: the painter, not the layout, must part its words.
  const ARABIC = 'سلام\u00a0عليكم\u00a0يا\u00a0أصدقاء';
  const words = ARABIC.split('\u00a0');
  const WIDE = { ...BOX, x: 40, w: 1840 };
  const fillsOf = (o: TextObject) => paint(o).hits.filter((h) => h.kind === 'fillText');
  const trimmed = (fills: Hit[]) => fills.map((f) => f.text.replace(/[\s\u00a0]+$/u, ''));

  it('an Arabic line on a wave: each word whole (never cut into letters), each under its own affine', () => {
    for (const text of [ARABIC, words.join(' ')]) {
      const fills = fillsOf(obj(text, 'textWave1', {}, WIDE));
      expect(trimmed(fills).sort(), text).toEqual([...words].sort());
      expect(new Set(fills.map((f) => f.m.join(','))).size, text).toBe(words.length);
    }
  });

  it('places the words right to left: the first word of a right-to-left run at its right end', () => {
    for (const preset of ['textWave1', 'textArchUpPour'] as const) {
      const fills = fillsOf(obj(ARABIC, preset, {}, WIDE));
      const centre = (w: string) => {
        const f = fills.find((h) => h.text.startsWith(w))!;
        return apply(f.m, f.x + ctxWidth(f.text) / 2, f.y).x;
      };
      for (let i = 1; i < words.length; i++)
        expect(centre(words[i - 1]!), `${preset} ${i}`).toBeGreaterThan(centre(words[i]!));
    }
  });

  it('a joining script left to right (Devanagari) is drawn by word too, in order', () => {
    const text = 'नमस्ते\u00a0दुनिया';
    const fills = fillsOf(obj(text, 'textArchUpPour', {}, WIDE));
    expect(trimmed(fills)).toEqual(text.split('\u00a0'));
    const xs = fills.map((f) => apply(f.m, f.x, f.y).x);
    expect(xs[0]!).toBeLessThan(xs[1]!);
  });

  it('a path warp turns each word with the arc', () => {
    const fills = fillsOf(obj(ARABIC, 'textArchUp', {}, WIDE));
    expect(trimmed(fills).sort()).toEqual([...words].sort());
    expect(new Set(fills.map((f) => Math.atan2(f.m[1]!, f.m[0]!).toFixed(3))).size).toBe(words.length);
  });

  it('a Latin run is still cut into graphemes and slices', () => {
    const fills = fillsOf(obj('Grace\u00a0Amen', 'textWave1', {}, WIDE));
    expect(fills.length).toBeGreaterThan(9);
    expect(fills.every((f) => [...f.text].length === 1)).toBe(true);
  });
});

/** The recording context's width of a string at the test's 120 px (0.5 em a code point). */
function ctxWidth(text: string): number {
  return [...text].length * 60;
}

describe('the slice economy (deepen round 2, performance)', () => {
  const TITLES = ['Amazing Grace', 'How Great Thou Art', 'Alleluia, Alleluia'];
  const title = (text: string, preset: TextWarpPreset) =>
    obj(
      text,
      preset,
      { style: { ...DEFAULT_LYRIC_STYLE, fontFamily: 'Golden', fontSizePx: 96, shadow: undefined } },
      {
        x: 160,
        y: 100,
        w: 1600,
        h: 300,
        rotation: 0,
      },
    );

  it('three titles on each of the 40 warps cut at most the measured slices at 1920 and 3840 (was 53,216 and 175,344)', () => {
    // Clips drawn (one a slice of a grapheme cut in more than one), with the recording context's metrics: the draft's
    // width rule (one slice every WARP_SLICE_PX drawn) cut 53,216 and 175,344; each grapheme now takes as few slices as
    // hold within WARP_AFFINE_TOL_PX (`sliceAffines`). A change that cuts more fails here.
    const clips: Record<number, number> = { 1: 0, 2: 0 };
    for (const scale of [1, 2])
      for (const preset of TEXT_WARPS)
        for (const t of TITLES) {
          const { trace } = paint(title(t, preset), scale);
          clips[scale]! += trace.filter((e) => e[1] === 'clip').length;
        }
    expect(clips[1]).toBeLessThanOrEqual(33_056);
    expect(clips[2]).toBeLessThanOrEqual(107_998);
  });

  it.each([
    ['textWave1', 'Amazing Grace', 96, 2],
    ['textInflate', 'How Great Thou Art', 96, 1],
    ['textDeflate', 'HH\nHH', 120, 2],
  ] as const)(
    '%s: every slice drawn holds the warp within WARP_AFFINE_TOL_PX, or its grapheme takes the width rule’s slices',
    (preset, text, px, scale) => {
      // Each grapheme's slices (grouped by the grapheme's x and y: every slice draws it there) are checked where they
      // meet, at the top and bottom of the line's ink (the recording context's: 0.8 em above the baseline, 0.2 below; a
      // glyph 0.5 em wide).
      const o = obj(text, preset, {
        style: {
          ...DEFAULT_LYRIC_STYLE,
          fontSizePx: px,
          lineHeight: 1,
          outline: undefined,
          shadow: undefined,
        },
      });
      const gw = 0.5 * px;
      const { hits } = paint(o, scale);
      const groups = new Map<string, Hit[]>();
      for (const f of hits.filter((h) => h.kind === 'fillText'))
        groups.set(`${f.x},${f.y}`, [...(groups.get(`${f.x},${f.y}`) ?? []), f]);
      let fewer = 0;
      for (const g of groups.values()) {
        const n = g.length;
        // At most the width rule's count: one slice every WARP_SLICE_PX of the glyph as drawn (its top and bottom edges'
        // chords, from its first slice's left end to its last one's right end; a slice's ends miss by a little, hence
        // the one slice of slack).
        const yT = g[0]!.y - 0.8 * px;
        const yB = g[0]!.y + 0.2 * px;
        const chord = (y: number) => {
          const a = apply(g[0]!.m, g[0]!.x, y);
          const b = apply(g[n - 1]!.m, g[0]!.x + gw, y);
          return Math.hypot(b.x - a.x, b.y - a.y);
        };
        const rule = Math.ceil(Math.max(chord(yT), chord(yB)) / WARP_SLICE_PX);
        expect(n).toBeLessThanOrEqual(rule + 1);
        // A grapheme the economy cut (fewer slices than the width rule's): neighbouring slices meet within
        // twice the tolerance (each misses by at most it, in device px). One it could not cut so takes the width rule's
        // slices, as the draft did (their seams are the draft's).
        const economised = n < rule - 1;
        if (!economised) {
          expect(n).toBeGreaterThanOrEqual(rule - 1);
          continue;
        }
        fewer++;
        const bound = 2 * WARP_AFFINE_TOL_PX;
        for (const y of [yT, yB])
          for (let s = 0; s + 1 < n; s++) {
            const xb = g[s]!.x + (gw * (s + 1)) / n;
            const a = apply(g[s]!.m, xb, y);
            const b = apply(g[s + 1]!.m, xb, y);
            expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThanOrEqual(bound + 1e-6);
          }
      }
      // The economy cut fewer than the width rule's slices on the wave and Inflate (Deflate's stretched pair keeps them).
      if (preset !== 'textDeflate') expect(fewer).toBeGreaterThan(0);
    },
  );
});

describe('the warm-up (a prepare step builds the geometry, the draw finds it)', () => {
  it('warm builds the warp of the object as the draw will key it, and never throws', () => {
    clearWarpMemo();
    const o = obj('Warm', 'textWave2', { warp: { preset: 'textWave2', adj: [['adj1', 9000]] } });
    WARP_PAINTER.warm!(o);
    expect(warpMemoStats().entries).toBe(1);
    paint(o, 2);
    // The draw found it built: no second entry.
    expect(warpMemoStats().entries).toBe(1);
    for (const bad of [
      { ...o, warp: { preset: 'nope' } },
      { ...o, warp: 7 },
      { ...o, box: undefined },
      { ...o, box: { x: 0, y: 0, w: Number.NaN, h: 1e12, rotation: 0 } },
    ])
      expect(() => WARP_PAINTER.warm!(bad as unknown as TextObject)).not.toThrow();
  });
});

describe('the slices of a line meet: no step at a seam', () => {
  it('two lines on Deflate: neighbouring slices of a glyph map their shared edge within a device px, at the line’s top and bottom', () => {
    const scale = 2;
    const o = obj('HH\nHH', 'textDeflate', {
      style: {
        ...DEFAULT_LYRIC_STYLE,
        fontSizePx: 120,
        lineHeight: 1,
        outline: undefined,
        shadow: undefined,
      },
    });
    const { hits } = paint(o, scale);
    const fills = hits.filter((h) => h.kind === 'fillText');
    const ctx = recorder().ctx;
    ctx.font = '120px Golden';
    const gw = ctx.measureText('H').width;
    // Group the slices by glyph (each slice of a glyph is drawn at the glyph's own x, y).
    const groups = new Map<string, Hit[]>();
    for (const f of fills) groups.set(`${f.x},${f.y}`, [...(groups.get(`${f.x},${f.y}`) ?? []), f]);
    let worst = 0;
    for (const g of groups.values()) {
      const n = g.length;
      if (n < 2) continue;
      // The recording context's ink: 0.8 em above the baseline, 0.2 below.
      for (const y of [g[0]!.y - 0.8 * 120, g[0]!.y + 0.2 * 120])
        for (let s = 0; s + 1 < n; s++) {
          const xb = g[s]!.x + (gw * (s + 1)) / n;
          const a = apply(g[s]!.m, xb, y);
          const b = apply(g[s + 1]!.m, xb, y);
          worst = Math.max(worst, Math.hypot(a.x - b.x, a.y - b.y));
        }
    }
    expect(groups.size).toBe(4);
    expect(worst).toBeLessThanOrEqual(1);
  });
});

describe('health: a bent text drawn directly is heavy by its content (deepen round 2, design/27 §13)', () => {
  it('the draw that draws three bent titles directly is heavy at 1920 and 3840; the same titles flat are not', () => {
    const titles = (warp: boolean) =>
      [0, 1, 2].map((i) =>
        obj('Amazing grace, how sweet the sound it is', 'textWave1', warp ? {} : { warp: undefined }, {
          x: 160,
          y: 60 + i * 330,
          w: 1600,
          h: 280,
          rotation: 0,
        }),
      );
    for (const [w, h] of [
      [1920, 1080],
      [3840, 2160],
    ] as const) {
      const scale = w / 1920;
      for (const warp of [true, false]) {
        const before = effectWork();
        for (const o of titles(warp)) {
          const l = layoutRich(testMeasurer(), o, LEGACY_FONT_ENV);
          // In node there is no offscreen canvas: the painter draws the text directly (as a GO's draw does).
          paintRich(recorder().ctx, o, l, scale, LEGACY_FONT_ENV, warp ? { painter: WARP_PAINTER } : {});
        }
        const made = effectsMade(before, effectWork(), scale);
        const heavy = heavySlide({ units: 0, chars: 120, effectsMade: made }, w, h);
        expect(heavy, `${w} ${warp ? 'bent' : 'flat'}`).toBe(warp);
      }
    }
  });
});
