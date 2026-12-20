import { DEFAULT_LYRIC_STYLE, type TextObject, type TextWarpPreset } from '@ordo/domain';
import { clearWarpMemo } from '../geom/textwarp.ts';
import { LEGACY_FONT_ENV } from './fonts.ts';
import { outlineFace } from './sfnt/glyf.ts';
import type { FontEnv } from './types.ts';
import { measurerFor } from './measure.ts';
import { type GlyphPainter, paintRich } from './paint.ts';
import { clampTextObject, drawRichText, layoutRich } from './rich.ts';
import { makeWarpPainter, registerWarpPainter } from './warp.ts';

/**
 * Browser side of warp.fx016.browser.test.ts (0.16.0 BT1 letter spacing and BT2 Boxed look on bent text): each case
 * drawn through the renderer's rich-text path with a warp painter made with the injected switches
 * (`makeWarpPainter({ spacing, box })`), in Liberation Sans on an OffscreenCanvas with `MARGIN` px around the box. It
 * reports the ink box, the count of empty columns inside the ink's span (the gaps between letters), a digest of the
 * pixels, and for a boxed case the masks the test compares: the text alone (no box), the box alone (text transparent)
 * and the colour at each text pixel of the whole drawing.
 */

export type Fx016Case = {
  readonly preset: TextWarpPreset;
  readonly w: number;
  readonly h: number;
  readonly text: string;
  readonly sizePx: number;
  readonly spacing?: number;
  /** A run [start, end) with its own spacing. */
  readonly run?: [number, number, number];
  /** The Boxed look: a box of this radius (blue) behind red text. */
  readonly boxed?: number;
  /**
   * The injected switches; `outline` (C3 X2, `WARP_OUTLINE_ON`): glyphs drawn from their outlines, in a font environment
   * whose Liberation Sans outlines are in (`outlineEnv`).
   */
  readonly sw: { spacing?: boolean; box?: boolean; outline?: boolean };
  /** No warp: flat text. */
  readonly flat?: boolean;
  /**
   * Review editor-6: report `memo` instead: the object drawn at 1:1 by one painter (pictures off, so nothing but the
   * painter's own memo is shared) after a draw at this scale (a thumbnail's), and by a fresh painter at 1:1 alone.
   */
  readonly firstAt?: number;
};

export type Fx016Result = {
  readonly ink: [number, number, number, number] | null;
  /** Columns without ink between the ink's left and right edge. */
  readonly gaps: number;
  /** FNV-1a of the RGBA bytes. */
  readonly digest: string;
  /** Boxed cases: text pixels (alpha > 128 drawn without the box) outside the box's pixels (alpha > 0). */
  readonly textOutsideBox?: number;
  /** Boxed cases: the box's pixel extent, relative to the box. */
  readonly boxInk?: [number, number, number, number] | null;
  /** Boxed cases: opaque text pixels whose colour in the whole drawing is not the text's (red over blue). */
  readonly textNotOnTop?: number;
  /**
   * `firstAt` cases (all canvases one size): digests of the shared painter's draw at that scale (`first`) and its 1:1
   * draw after it (`after`), of fresh painters' 1:1 (`fresh`) and that scale's (`freshFirst`) draws, and of that scale's
   * draw by a painter without the box hook (`flatFirst`, the flat ink's box); and the boxes the `box` hook returned in
   * each draw (JSON, null when the hook returned none).
   */
  readonly memo?: {
    after: string;
    fresh: string;
    first: string;
    freshFirst: string;
    flatFirst: string;
    boxes: { first: string | null; after: string | null; fresh: string | null; freshFirst: string | null };
  };
};

export const MARGIN = 120;

function textObject(c: Fx016Case, part: 'all' | 'text' | 'box'): TextObject {
  const color = { r: 255, g: 0, b: 0, a: part === 'box' ? 0 : 1 };
  return {
    id: 'fx016',
    type: 'text',
    box: { x: MARGIN, y: MARGIN, w: c.w, h: c.h, rotation: 0 },
    text: c.text,
    style: {
      ...DEFAULT_LYRIC_STYLE,
      fontFamily: 'Liberation Sans',
      fontWeight: 400,
      fontSizePx: c.sizePx,
      color,
      align: 'center',
      valign: 'middle',
      lineHeight: 1,
      padding: 0,
      insets: { l: 10, t: 10, r: 10, b: 10 },
      wrap: false,
      letterSpacing: c.spacing ?? 0,
      outline: undefined,
      shadow: undefined,
      ...(c.boxed !== undefined && part !== 'text'
        ? { fill: { color: { r: 0, g: 0, b: 255, a: 1 }, radius: c.boxed } }
        : {}),
    },
    opacity: 1,
    ...(c.run ? { runs: [{ start: c.run[0], end: c.run[1], letterSpacing: c.run[2] }] } : {}),
    ...(c.flat ? {} : { warp: { preset: c.preset } }),
  } as TextObject;
}

/** Judge-pilot fix 2: the font environment with Liberation Sans's glyph outlines in (set by `run`). */
let outlineEnv: FontEnv = LEGACY_FONT_ENV;

function pixels(c: Fx016Case, part: 'all' | 'text' | 'box') {
  const W = c.w + 2 * MARGIN;
  const H = c.h + 2 * MARGIN;
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  drawRichText(ctx, textObject(c, part), 1, c.sw.outline ? outlineEnv : LEGACY_FONT_ENV);
  return { W, H, px: ctx.getImageData(0, 0, W, H).data };
}

function inkOf(W: number, H: number, px: Uint8ClampedArray, min: number) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const cols = new Uint8Array(W);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (px[(y * W + x) * 4 + 3]! > min) {
        cols[x] = 1;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x + 1);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y + 1);
      }
  const ink: [number, number, number, number] | null =
    x1 < x0 ? null : [x0 - MARGIN, y0 - MARGIN, x1 - MARGIN, y1 - MARGIN];
  let gaps = 0;
  for (let x = x0; x < x1; x++) if (!cols[x]) gaps++;
  return { ink, gaps };
}

function fnv(px: Uint8ClampedArray): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < px.length; i++) h = Math.imul(h ^ px[i]!, 0x01000193) >>> 0;
  return h.toString(16);
}

/**
 * Review editor-6 (`firstAt`): one painter draws at `firstAt` then at 1:1; a fresh one at 1:1 alone, and at `firstAt`
 * alone; a painter without the box hook (`box: false`, the flat ink's box) at `firstAt`. Each painter is wrapped so the
 * boxes its `box` hook returns are recorded per draw. The `firstAt` draws are made on a canvas of the same size as the
 * 1:1 ones (drawn in its top-left corner), so their digests compare like with like.
 */
function memoCase(c: Fx016Case): NonNullable<Fx016Result['memo']> & { digest: string } {
  const W = c.w + 2 * MARGIN;
  const H = c.h + 2 * MARGIN;
  const o = clampTextObject(textObject(c, 'all'));
  type Box = ReturnType<NonNullable<GlyphPainter['box']>>;
  const at = (painter: GlyphPainter, s: number) => {
    const seen: Box[] = [];
    const hook = painter.box;
    const recorded: GlyphPainter = hook
      ? {
          ...painter,
          box: (...a) => {
            const b = hook.apply(painter, a);
            if (b) seen.push(b);
            return b;
          },
        }
      : painter;
    const canvas = new OffscreenCanvas(W, H);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const l = layoutRich(measurerFor(ctx), o, LEGACY_FONT_ENV);
    paintRich(ctx, o, l, s, LEGACY_FONT_ENV, { painter: recorded, pictures: false });
    return { digest: fnv(ctx.getImageData(0, 0, W, H).data), box: seen.length ? JSON.stringify(seen) : null };
  };
  clearWarpMemo();
  const shared = makeWarpPainter({ ...c.sw });
  const first = at(shared, c.firstAt!);
  const after = at(shared, 1);
  clearWarpMemo();
  const fresh = at(makeWarpPainter({ ...c.sw }), 1);
  clearWarpMemo();
  const freshFirst = at(makeWarpPainter({ ...c.sw }), c.firstAt!);
  clearWarpMemo();
  const flatFirst = at(makeWarpPainter({ ...c.sw, box: false }), c.firstAt!);
  return {
    digest: after.digest,
    after: after.digest,
    fresh: fresh.digest,
    first: first.digest,
    freshFirst: freshFirst.digest,
    flatFirst: flatFirst.digest,
    boxes: { first: first.box, after: after.box, fresh: fresh.box, freshFirst: freshFirst.box },
  };
}

function draw(c: Fx016Case): Fx016Result {
  if (c.firstAt) {
    const memo = memoCase(c);
    return { ink: null, gaps: 0, digest: memo.digest, memo };
  }
  const off = registerWarpPainter(true, makeWarpPainter({ ...c.sw }));
  try {
    const all = pixels(c, 'all');
    let h = 0x811c9dc5;
    for (let i = 0; i < all.px.length; i++) h = Math.imul(h ^ all.px[i]!, 0x01000193) >>> 0;
    if (c.boxed === undefined) return { ...inkOf(all.W, all.H, all.px, 5), digest: h.toString(16) };
    const text = pixels(c, 'text');
    const box = pixels(c, 'box');
    let outside = 0;
    let notOnTop = 0;
    for (let i = 0; i < text.px.length; i += 4) {
      if (text.px[i + 3]! > 128 && box.px[i + 3]! === 0) outside++;
      if (text.px[i + 3]! === 255 && !(all.px[i]! > 200 && all.px[i + 2]! < 60)) notOnTop++;
    }
    return {
      ...inkOf(text.W, text.H, text.px, 5),
      digest: h.toString(16),
      textOutsideBox: outside,
      boxInk: inkOf(box.W, box.H, box.px, 0).ink,
      textNotOnTop: notOnTop,
    };
  } finally {
    off();
  }
}

async function run(fontBase64: string, cases: Fx016Case[]): Promise<Fx016Result[]> {
  const bytes = Uint8Array.from(atob(fontBase64), (ch) => ch.charCodeAt(0));
  const face = new FontFace('Liberation Sans', bytes.buffer);
  await face.load();
  document.fonts.add(face);
  const glyphs = outlineFace(bytes)!;
  outlineEnv = {
    ...LEGACY_FONT_ENV,
    outlines: () => Promise.resolve(),
    outlinesSettled: () => true,
    outlineFor: (font, cp) => {
      const gid = font.includes('"Liberation Sans"') ? glyphs.glyphId(cp) : 0;
      return gid ? { face: glyphs, gid } : undefined;
    },
  };
  return cases.map(draw);
}

(window as unknown as { __fx016: typeof run }).__fx016 = run;
