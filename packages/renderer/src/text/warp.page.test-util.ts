import { DEFAULT_LYRIC_STYLE, type TextObject, type TextWarpPreset } from '@ordo/domain';
import { LEGACY_FONT_ENV } from './fonts.ts';
import { drawRichText } from './rich.ts';
import { outlineFace } from './sfnt/glyf.ts';
import type { FontEnv } from './types.ts';
import { makeWarpPainter, registerWarpPainter } from './warp.ts';

/**
 * Browser side of warp.browser.test.ts: the painter leg of the warp probe golden. Each case draws a text object with
 * a warp through the renderer's own rich-text path (the warp painter registered by importing `warp.ts`), in the probe's
 * face (Liberation Sans, loaded from the bytes the test passes as the family 'Liberation Sans') on an OffscreenCanvas
 * with `MARGIN` px around the box, and reports its ink relative to the box: the bounding box, each row's leftmost and
 * rightmost ink and each column's highest and lowest (so the test can read a line's or an area's ink). Ink is any pixel of alpha above 5, the probe's
 * `INK_BELOW` (grey 250 of 255).
 */

export type ProbeCase = {
  readonly preset: TextWarpPreset;
  readonly w: number;
  readonly h: number;
  /** The text, lines separated by '\n'. */
  readonly text: string;
  readonly sizePx: number;
  /** Optional adjust values. */
  readonly adj?: [string, number][];
  /** C3 X2: an outline of this width (px, red) and the fill's alpha (default 1). */
  readonly outlinePx?: number;
  readonly fillAlpha?: number;
  /** C3 X2: report every row's ink runs too (`ProbeResult.runs`). */
  readonly runs?: boolean;
  /** 0.16.0 BT1: the text's letter spacing, px. */
  readonly spacing?: number;
};

/** x0, y0, x1, y1 relative to the box (x1, y1 exclusive), or null when nothing was drawn. */
export type InkBox = [number, number, number, number] | null;

export type ProbeResult = {
  readonly ink: InkBox;
  /** Per canvas row from the box's top − MARGIN: [left, right) of its ink relative to the box, or null. */
  readonly rows: ([number, number] | null)[];
  /** Per canvas column from the box's left − MARGIN: [top, bottom) of its ink relative to the box, or null. */
  readonly cols: ([number, number] | null)[];
  /** Per canvas row (as `rows`): its ink runs [from, to) relative to the box, when the case asked (`ProbeCase.runs`). */
  readonly runs?: [number, number][][];
};

export const MARGIN = 120;
const INK_ALPHA = 5;

function textObject(c: ProbeCase): TextObject {
  return {
    id: 'warp-probe',
    type: 'text',
    box: { x: MARGIN, y: MARGIN, w: c.w, h: c.h, rotation: 0 },
    text: c.text,
    style: {
      ...DEFAULT_LYRIC_STYLE,
      fontFamily: 'Liberation Sans',
      fontWeight: 400,
      fontSizePx: c.sizePx,
      color: { r: 0, g: 0, b: 0, a: c.fillAlpha ?? 1 },
      align: 'center',
      valign: 'middle',
      lineHeight: 1,
      padding: 0,
      insets: { l: 0, t: 0, r: 0, b: 0 },
      wrap: false,
      ...(c.spacing ? { letterSpacing: c.spacing } : {}),
      outline: c.outlinePx ? { width: c.outlinePx, color: { r: 255, g: 0, b: 0, a: 1 } } : undefined,
      shadow: undefined,
    },
    opacity: 1,
    warp: { preset: c.preset, ...(c.adj ? { adj: c.adj } : {}) },
  } as TextObject;
}

function draw(c: ProbeCase, env: FontEnv = LEGACY_FONT_ENV): ProbeResult {
  const W = c.w + 2 * MARGIN;
  const H = c.h + 2 * MARGIN;
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d')!;
  drawRichText(ctx, textObject(c), 1, env);
  const px = ctx.getImageData(0, 0, W, H).data;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const rows: ([number, number] | null)[] = [];
  for (let y = 0; y < H; y++) {
    let l = Infinity;
    let r = -Infinity;
    for (let x = 0; x < W; x++) {
      if (px[(y * W + x) * 4 + 3]! <= INK_ALPHA) continue;
      if (x < l) l = x;
      r = x;
    }
    if (r < l) {
      rows.push(null);
      continue;
    }
    rows.push([l - MARGIN, r + 1 - MARGIN]);
    x0 = Math.min(x0, l);
    x1 = Math.max(x1, r + 1);
    y0 = Math.min(y0, y);
    y1 = y + 1;
  }
  const cols: ([number, number] | null)[] = [];
  for (let x = 0; x < W; x++) {
    let t = Infinity;
    let b = -Infinity;
    for (let y = 0; y < H; y++) {
      if (px[(y * W + x) * 4 + 3]! <= INK_ALPHA) continue;
      if (y < t) t = y;
      b = y;
    }
    cols.push(b < t ? null : [t - MARGIN, b + 1 - MARGIN]);
  }
  const ink: InkBox = x1 < x0 ? null : [x0 - MARGIN, y0 - MARGIN, x1 - MARGIN, y1 - MARGIN];
  if (!c.runs) return { ink, rows, cols };
  const runs: [number, number][][] = [];
  for (let y = 0; y < H; y++) {
    const row: [number, number][] = [];
    let from = -1;
    for (let x = 0; x <= W; x++) {
      const on = x < W && px[(y * W + x) * 4 + 3]! > INK_ALPHA;
      if (on && from < 0) from = x;
      if (!on && from >= 0) {
        row.push([from - MARGIN, x - MARGIN]);
        from = -1;
      }
    }
    runs.push(row);
  }
  return { ink, rows, cols, runs };
}

/**
 * The probe: `outline` (C3 X2) draws with the warp painter's outline path on (`makeWarpPainter({ outline: true })`),
 * the glyph outlines read from the same bytes (every font string draws Liberation Sans here); else the painter as
 * shipped (`WARP_OUTLINE_ON`). `lineBox` (0.16.0 BT3 experiments): the outline path's line-box rule, injected.
 * `spacing` (0.16.0 BT1): the sliced painter with `WARP_SPACING_ON` injected so (`makeWarpPainter({ spacing })`).
 */
async function probe(
  fontBase64: string,
  cases: ProbeCase[],
  outline = false,
  lineBox?: 'exact' | 'raster' | 'half' | 'inner',
  spacing?: boolean,
): Promise<ProbeResult[]> {
  const bytes = Uint8Array.from(atob(fontBase64), (ch) => ch.charCodeAt(0));
  const face = new FontFace('Liberation Sans', bytes.buffer);
  await face.load();
  document.fonts.add(face);
  if (!outline) {
    const off =
      spacing === undefined ? registerWarpPainter() : registerWarpPainter(true, makeWarpPainter({ spacing }));
    try {
      return cases.map((c) => draw(c));
    } finally {
      off();
    }
  }
  const glyphs = outlineFace(bytes)!;
  const env: FontEnv = {
    ...LEGACY_FONT_ENV,
    outlines: () => Promise.resolve(),
    outlinesSettled: () => true,
    outlineFor: (font, cp) => {
      const gid = font.includes('"Liberation Sans"') ? glyphs.glyphId(cp) : 0;
      return gid ? { face: glyphs, gid } : undefined;
    },
  };
  const off = registerWarpPainter(true, makeWarpPainter({ outline: true, ...(lineBox ? { lineBox } : {}) }));
  try {
    return cases.map((c) => draw(c, env));
  } finally {
    off();
  }
}

(window as unknown as { __warpProbe: typeof probe }).__warpProbe = probe;
