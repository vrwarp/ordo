import type { Slide, TextObject } from '../../packages/domain/src/index.ts';
import { paintTextRaster, textRasterFrame } from '../../apps/operator/src/views/editor/textRaster.ts';
import { BAKE_FRAME, bakeSlide, createBakeEnv, encodePicture } from '../../packages/renderer/src/bake.ts';
import type { FramePictures } from '../../packages/renderer/src/frame.ts';
import { drawSlide2D } from '../../packages/renderer/src/text2d.ts';
import {
  type FontFile,
  FontResolver,
  installFontEnv,
  LEGACY_FONT_ENV,
} from '../../packages/renderer/src/text/fonts.ts';
import { setGlowReducedBlur } from '../../packages/renderer/src/text/glowBlur.ts';
import { setGlowAroundOutline } from '../../packages/renderer/src/text/glowOutline.ts';
import { makeWarpPainter, registerWarpPainter } from '../../packages/renderer/src/text/warp.ts';
import type { Host } from './cases.ts';
import { scaleAware } from './metrics.ts';

/**
 * Browser side of the combination harness (spec-fx H1; runner run.ts). Each case's text object is drawn on a 1920x1080
 * slide by the code each host runs, never a reimplementation:
 * - output: `drawSlide2D` at scale 1 (the pictured bent-text path through `paintRich`'s `drawPictured`);
 * - editor / editor-2x: the editor's own text raster (textRaster.ts `textRasterFrame` and `paintTextRaster`, which
 *   SlideCanvas.tsx `textCanvas` calls) at screen density 1 and 2 (a HiDPI screen at 100 % zoom), placed on a slide-sized
 *   canvas at that density;
 * - thumbnail: `drawSlide2D` at 320/1920 (the thumb worker's call);
 * - prepared: `bakeSlide` at `BAKE_FRAME` (3840x2160, scale 2) in the bake's own font environment, then `encodePicture`
 *   (the bake worker's encoder, with its own decode-and-compare check) and its 1920 PNG, the file a 1080p screen shows,
 *   decoded back (`createImageBitmap`) onto a 1920x1080 canvas.
 * Fonts: every host draws the same three font files through a `FontResolver`, as the products do (operator page,
 * output asset worker, thumb worker: `FontResolver` over their face set). The one intended difference is the prepared
 * host's: the bake's resolver is in the 'bake' profile (`createBakeEnv`), whose font strings end in a blank face, so a
 * glyph none of the faces has is drawn blank (and reported) instead of by a system font; every case's text is covered
 * by its faces, so that difference draws nothing here.
 * The switches are injected by registering a warp painter made with them (`makeWarpPainter(opts)`) and, for the glow
 * around an outline (judge-40 B), through paint's setter (`setGlowAroundOutline`), never edited.
 * Cross-host diff: each host's picture box-filtered to the thumbnail's size, compared per pixel (the flag), and the
 * scale-aware columns beside it (metrics.ts).
 */

export type PageCase = { id: string; object: TextObject; hosts: Host[] };
export type PageFont = { family: string; b64: string };
export type PageOut = {
  id: string;
  images: Partial<Record<Host, string>>;
  /**
   * Every pair of hosts: the flag metric (`differingPx` of `total` at 320 x 180, `maxLevel`) and, beside it, the
   * scale-aware columns (metrics.ts `scaleAware`: at 160 x 90, and the ink box's largest edge move at 320 x 180).
   */
  diffs: {
    hosts: [Host, Host];
    differingPx: number;
    total: number;
    maxLevel: number;
    coarseDifferingPx: number;
    coarseTotal: number;
    coarseMaxLevel: number;
    inkBoxDeltaPx: number | null;
    png?: string;
  }[];
  errors: string[];
};

const W = 1920;
const H = 1080;
const TW = 320;
const TH = 180;

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/** The PNG of `c` over a dark grey (light text on a transparent canvas reads on it), base64. */
async function pngOf(c: OffscreenCanvas, backdrop = true): Promise<string> {
  let out = c;
  if (backdrop) {
    out = new OffscreenCanvas(c.width, c.height);
    const x = out.getContext('2d')!;
    x.fillStyle = '#202020';
    x.fillRect(0, 0, c.width, c.height);
    x.drawImage(c, 0, 0);
  }
  const b = new Uint8Array(await (await out.convertToBlob({ type: 'image/png' })).arrayBuffer());
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** A slide holding the one object, on black (a host's own backdrop is not part of the case). */
const slideOf = (o: TextObject): Slide => ({ id: 'combo', objects: [o] }) as Slide;

function drawOutput(o: TextObject, w: number): OffscreenCanvas {
  const c = new OffscreenCanvas(w, Math.round((w * H) / W));
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  drawSlide2D(ctx, slideOf(o), { scale: w / W });
  return c;
}

function drawEditor(o: TextObject, screen: number, grow: boolean): OffscreenCanvas {
  // The raster's grown margins are behind the box switch (`WARP_BOX_ON`), injected as the run's.
  const f = textRasterFrame(o, screen, false, grow);
  const raster = new OffscreenCanvas(f.width, f.height);
  paintTextRaster(raster.getContext('2d')!, o, f);
  const d = f.density;
  const c = new OffscreenCanvas(Math.round(W * d), Math.round(H * d));
  c.getContext('2d')!.drawImage(raster, (o.box.x - f.margins.l) * d, (o.box.y - f.margins.t) * d);
  return c;
}

/** RGBA box-filtered to TW x TH (each output pixel the mean of the source pixels it covers). */
function reduce(c: OffscreenCanvas): Float32Array {
  const d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data;
  const out = new Float32Array(TW * TH * 4);
  const n = new Float32Array(TW * TH);
  const fx = TW / c.width;
  const fy = TH / c.height;
  for (let y = 0; y < c.height; y++) {
    const ty = Math.min(TH - 1, Math.floor(y * fy));
    for (let x = 0; x < c.width; x++) {
      const t = ty * TW + Math.min(TW - 1, Math.floor(x * fx));
      const i = (y * c.width + x) * 4;
      // Over black, as every host draws on a transparent canvas.
      const a = d[i + 3]! / 255;
      out[t * 4] = out[t * 4]! + d[i]! * a;
      out[t * 4 + 1] = out[t * 4 + 1]! + d[i + 1]! * a;
      out[t * 4 + 2] = out[t * 4 + 2]! + d[i + 2]! * a;
      out[t * 4 + 3] = out[t * 4 + 3]! + d[i + 3]!;
      n[t] = n[t]! + 1;
    }
  }
  for (let t = 0; t < TW * TH; t++)
    for (let k = 0; k < 4; k++) out[t * 4 + k] = out[t * 4 + k]! / (n[t] || 1);
  return out;
}

async function diffOf(a: Float32Array, b: Float32Array, level: number) {
  const img = new OffscreenCanvas(TW, TH);
  const ctx = img.getContext('2d')!;
  const id = ctx.createImageData(TW, TH);
  let differing = 0;
  let max = 0;
  for (let t = 0; t < TW * TH; t++) {
    let m = 0;
    for (let k = 0; k < 4; k++) m = Math.max(m, Math.abs(a[t * 4 + k]! - b[t * 4 + k]!));
    max = Math.max(max, m);
    if (m > level) differing++;
    id.data[t * 4] = m > level ? 255 : Math.min(255, m * 4);
    id.data[t * 4 + 1] = Math.min(255, m * 4);
    id.data[t * 4 + 2] = 0;
    id.data[t * 4 + 3] = 255;
  }
  ctx.putImageData(id, 0, 0);
  return { differing, max: Math.round(max), img };
}

const noPictures: FramePictures = {
  async acquire() {
    return { lookup: () => undefined, release: () => undefined } as never;
  },
};

async function run(
  fonts: PageFont[],
  cases: PageCase[],
  hosts: Host[],
  switches: Record<string, boolean>,
  thresholds: { level: number; share: number },
): Promise<PageOut[]> {
  const files: FontFile[] = fonts.map((f) => ({
    family: f.family,
    weight: 400,
    style: 'normal',
    hash: `h-${f.family}`,
  }));
  // The live hosts' font environment: a resolver over the page's face set, fed the same bytes the bake gets.
  const data = async (f: FontFile) => {
    const hit = fonts.find((x) => `h-${x.family}` === f.hash);
    if (!hit) throw new Error('no such face');
    return bytes(hit.b64).buffer as ArrayBuffer;
  };
  const live = new FontResolver({ set: document.fonts, data });
  await live.sync(files);
  const off = registerWarpPainter(true, makeWarpPainter(switches as never));
  // Judge-40 B: the glow switch is the paint pass's, injected for the run (restored after).
  const offGlow = setGlowAroundOutline(switches.glowOutline === true);
  // Judge-40 check gochk-2: the reduced glow blur likewise.
  const offBlur = setGlowReducedBlur(switches.glowBlur === true);
  const outs = new Map<string, PageOut>(
    cases.map((c) => [c.id, { id: c.id, images: {}, diffs: [], errors: [] }]),
  );
  const reduced = new Map<string, Partial<Record<Host, Float32Array>>>();
  const keep = async (id: string, host: Host, c: OffscreenCanvas) => {
    outs.get(id)!.images[host] = await pngOf(c);
    const r = reduced.get(id) ?? {};
    r[host] = reduce(c);
    reduced.set(id, r);
  };
  try {
    installFontEnv(live);
    if (switches.outline || switches.evenOutline) {
      // WARP_OUTLINE_ON: a bent text's plan starts reading its faces' outlines and draws slices until they are in (as
      // the product's first draw does); draw every case once and wait for the reads, so each host draws outlines.
      // EVEN_BENT_OUTLINE_ON (judge-40 D): an outlined bent text's plan reads them too, for its even outline.
      for (const c of cases) drawOutput(c.object, TW);
      await live.outlinesRead();
    }
    for (const c of cases) {
      const want = c.hosts.filter((h) => hosts.includes(h));
      try {
        if (want.includes('output')) await keep(c.id, 'output', drawOutput(c.object, W));
        if (want.includes('editor'))
          await keep(c.id, 'editor', drawEditor(c.object, 1, switches.box === true));
        if (want.includes('editor-2x'))
          await keep(c.id, 'editor-2x', drawEditor(c.object, 2, switches.box === true));
        if (want.includes('thumbnail')) await keep(c.id, 'thumbnail', drawOutput(c.object, TW));
      } catch (e) {
        outs.get(c.id)!.errors.push(String(e));
      }
    }
    if (hosts.includes('prepared')) {
      const env = createBakeEnv({
        set: document.fonts,
        data,
        retry: { firstMs: 3_600_000, maxMs: 3_600_000 },
        timeoutMs: 20_000,
      });
      try {
        await env.fonts.sync(files);
        await env.ready();
        for (const c of cases) {
          if (!c.hosts.includes('prepared')) continue;
          try {
            const r = await bakeSlide(slideOf(c.object), {
              env,
              pictures: noPictures,
              live: [],
              scale: BAKE_FRAME.scale,
            });
            if (!r.ok) {
              outs.get(c.id)!.errors.push(`bake: ${r.reason} ${r.detail}`);
              continue;
            }
            // Encoded as the bake worker encodes it (takes the canvas over), then the 1920 file decoded back.
            const e = await encodePicture(r);
            if (!e.ok) {
              outs.get(c.id)!.errors.push(`encode: ${e.reason} ${e.detail}`);
              continue;
            }
            const file = e.pictures.find((p) => p.size === W)!;
            const bmp = await createImageBitmap(file.blob);
            const back = new OffscreenCanvas(bmp.width, bmp.height);
            back.getContext('2d')!.drawImage(bmp, 0, 0);
            bmp.close();
            await keep(c.id, 'prepared', back);
          } catch (e) {
            outs.get(c.id)!.errors.push(`bake: ${String(e)}`);
          }
        }
      } finally {
        env.dispose();
      }
    }
  } finally {
    installFontEnv(LEGACY_FONT_ENV);
    live.dispose();
    off();
    offGlow();
    offBlur();
  }
  for (const c of cases) {
    const r = reduced.get(c.id) ?? {};
    const have = hosts.filter((h) => r[h]);
    for (let i = 0; i < have.length; i++)
      for (let j = i + 1; j < have.length; j++) {
        const d = await diffOf(r[have[i]!]!, r[have[j]!]!, thresholds.level);
        const flagged = d.differing / (TW * TH) > thresholds.share;
        outs.get(c.id)!.diffs.push({
          hosts: [have[i]!, have[j]!],
          differingPx: d.differing,
          total: TW * TH,
          maxLevel: d.max,
          ...scaleAware(r[have[i]!]!, r[have[j]!]!, TW, TH, thresholds.level),
          ...(flagged ? { png: await pngOf(d.img, false) } : {}),
        });
      }
  }
  return [...outs.values()];
}

(window as unknown as { __fxCombos: typeof run }).__fxCombos = run;
