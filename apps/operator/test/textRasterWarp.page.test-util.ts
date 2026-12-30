import { DEFAULT_LYRIC_STYLE, type TextObject, type TextWarpPreset } from '@ordo/domain';
import { drawTextObject } from '../../../packages/renderer/src/text2d.ts';
import { makeWarpPainter, registerWarpPainter } from '../../../packages/renderer/src/text/warp.ts';
import { paintTextRaster, textRasterFrame } from '../src/views/editor/textRaster.ts';

/**
 * Browser side of textRasterWarp.browser.test.ts (0.16.0 BT2 in the editor, and text that overflows its box): a text object drawn once by the renderer
 * on a canvas far larger than anything it reaches (the reference), and once through the editor's text raster
 * (textRaster.ts `textRasterFrame` + `paintTextRaster`, what SlideCanvas.tsx `textCanvas` draws, placed where the node
 * draws it), both at the screen density. Reports the reference's ink pixels the raster lost (cut by its margins).
 */

export type RasterCase = {
  readonly preset?: TextWarpPreset;
  readonly boxed?: number;
  readonly sizePx: number;
  readonly w: number;
  readonly h: number;
  readonly screen: number;
  /** Lines of text (default 1). */
  readonly lines?: number;
  /** Drawn by `drawText` (no runs) in place of the rich engine. */
  readonly legacy?: boolean;
  /** 'Clip to box'. */
  readonly clip?: boolean;
  /** While its words are edited: a clipped box is drawn whole. */
  readonly editing?: boolean;
  readonly sw: { box?: boolean; spacing?: boolean };
};

export type RasterResult = {
  /** Reference pixels with alpha > 128. */
  readonly ink: number;
  /** Of those, the ones the raster leaves empty (alpha 0). */
  readonly lost: number;
  /** The raster's margins (logical px). */
  readonly margins: { l: number; t: number; r: number; b: number };
};

/** Logical px around the box the reference canvas reaches. */
const PAD = 600;

function objectOf(c: RasterCase): TextObject {
  return {
    id: 'raster',
    type: 'text',
    box: { x: 160, y: 1080 / 2 - c.h / 2, w: c.w, h: c.h, rotation: 0 },
    text: Array.from({ length: c.lines ?? 1 }, () => 'WordArt Ag').join('\n'),
    style: {
      ...DEFAULT_LYRIC_STYLE,
      fontFamily: 'Liberation Sans',
      fontWeight: 400,
      fontSizePx: c.sizePx,
      color: { r: 250, g: 250, b: 250, a: 1 },
      align: 'center',
      valign: 'middle',
      lineHeight: 1.2,
      // `wrap` takes the rich engine.
      ...(c.legacy ? {} : { wrap: false }),
      ...(c.clip ? { overflow: 'clip' } : {}),
      outline: undefined,
      shadow: undefined,
      ...(c.boxed !== undefined ? { fill: { color: { r: 30, g: 70, b: 170, a: 1 }, radius: c.boxed } } : {}),
    },
    opacity: 1,
    // Rich text (the editor rasterizes it at the screen density): one run.
    ...(c.legacy ? {} : { runs: [] }),
    ...(c.preset ? { warp: { preset: c.preset } } : {}),
  } as TextObject;
}

function draw(c: RasterCase): RasterResult {
  const off = registerWarpPainter(true, makeWarpPainter({ ...c.sw }));
  try {
    const o = objectOf(c);
    const d = c.screen;
    const W = Math.ceil((o.box.w + 2 * PAD) * d);
    const H = Math.ceil((o.box.h + 2 * PAD) * d);
    const ref = new OffscreenCanvas(W, H);
    const rc = ref.getContext('2d', { willReadFrequently: true })!;
    // Slide px (x, y) at ((x - box.x + PAD) d, (y - box.y + PAD) d).
    rc.translate((PAD - o.box.x) * d, (PAD - o.box.y) * d);
    drawTextObject(rc, o, d, { clip: !c.editing });
    // A bent text's raster grows past 80 px only under the box switch (`WARP_BOX_ON`), injected as the case's.
    const f = textRasterFrame(o, d, c.editing, c.sw.box ?? false);
    const raster = new OffscreenCanvas(f.width, f.height);
    paintTextRaster(raster.getContext('2d')!, o, f, c.editing);
    const got = new OffscreenCanvas(W, H);
    const gc = got.getContext('2d', { willReadFrequently: true })!;
    // Where the node draws it: the box's corner, less the margins, at the raster's density.
    gc.drawImage(raster, (PAD - f.margins.l) * d, (PAD - f.margins.t) * d, f.width, f.height);
    const a = rc.getImageData(0, 0, W, H).data;
    const b = gc.getImageData(0, 0, W, H).data;
    let ink = 0;
    let lost = 0;
    for (let i = 3; i < a.length; i += 4)
      if (a[i]! > 128) {
        ink++;
        if (b[i] === 0) lost++;
      }
    return { ink, lost, margins: { ...f.margins } };
  } finally {
    off();
  }
}

async function run(fontBase64: string, cases: RasterCase[]): Promise<RasterResult[]> {
  const bytes = Uint8Array.from(atob(fontBase64), (ch) => ch.charCodeAt(0));
  const face = new FontFace('Liberation Sans', bytes.buffer);
  await face.load();
  document.fonts.add(face);
  return cases.map(draw);
}

(window as unknown as { __raster: typeof run }).__raster = run;
