/*
 * The page an assistant's previews are drawn in (design/52 §5.2): built by apps/hub/build.mjs as a browser iife and loaded from a file
 * by the hub's own headless Chromium (../../pptx/rasterPage.ts), with no network. It draws a whole slide with the drawing code of the
 * screens, and says what it measured on the way: words that leave their box, letters too small, words hard to see.
 *
 * It answers to the same `window.__raster` as the picture page, so the one driver starts both.
 */
import type { SlideObject, TextObject } from '@ordo/domain';
import { pictureKey } from '@ordo/renderer/bitmap-cache.ts';
import { registerChartLoader } from '@ordo/renderer/chart/loader.ts';
import { type PictureTarget, pictureTarget, preparePicture } from '@ordo/renderer/picture.ts';
import { loadShapeDrawers, registerShapeDrawerLoader } from '@ordo/renderer/shape.ts';
import { type FontHost, FontResolver, installFontEnv } from '@ordo/renderer/text/fonts.ts';
import { registerWordArtLoader } from '@ordo/renderer/text/warpLoader.ts';
import {
  drawImageFit,
  drawObject,
  fontString,
  type ImageLookup,
  slidePictures,
} from '@ordo/renderer/text2d.ts';
import type { RasterFont } from '../../pptx/raster-recipe.ts';
import { type Finding, PREVIEW, type SlideJob } from './preview-job.ts';

registerShapeDrawerLoader('table', () => import('@ordo/renderer/table/index.ts'));
registerShapeDrawerLoader('decor', () => import('@ordo/renderer/decor/index.ts'));
registerChartLoader();
registerWordArtLoader();

/** What is measured is measured at this share of the real slide, apart from the small picture that leaves the page. */
const MEASURE = 0.5;
const CHUNK_BYTES = 2 * 1024 * 1024;
const FULL = { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 };

function readBytes(url: string): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('GET', url);
    x.responseType = 'arraybuffer';
    x.onload = () => (x.response ? resolve(x.response as ArrayBuffer) : reject(new Error('no data')));
    x.onerror = () => reject(new Error('could not read a file'));
    x.send();
  });
}

const fontUrls = new Map<string, string>();
const host: FontHost = {
  set: document.fonts as unknown as FontHost['set'],
  data: async (f) => await readBytes(fontUrls.get(f.hash)!),
};
const resolver = new FontResolver(host);
installFontEnv(resolver);

const canvasOf = (w: number, h: number) => {
  const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D context unavailable');
  return ctx;
};
type Ctx = ReturnType<typeof canvasOf>;

async function picturesOf(job: SlideJob, scales: readonly number[]): Promise<ImageLookup> {
  const made = new Map<string, ImageBitmap>();
  const wants = new Map<string, (PictureTarget | undefined)[]>();
  const want = (id: string, t?: PictureTarget) => wants.set(id, [...(wants.get(id) ?? []), t]);
  for (const scale of scales) {
    if (job.background) want(job.background, pictureTarget({ box: FULL, fit: 'cover' }, scale));
    for (const u of slidePictures(job.slide, { scale })) want(u.mediaId, u.target);
  }
  for (const [id, targets] of wants) {
    const file = job.pictures[id];
    if (!file) continue;
    try {
      const full = await createImageBitmap(new Blob([await readBytes(file.url)], { type: file.mime }));
      made.set(id, full);
      for (const t of targets) {
        const ready = t && preparePicture(full, t);
        if (t && ready) made.set(pictureKey(id, t), ready);
      }
    } catch {
      // Left out, as on a screen; the caller says which.
    }
  }
  return (id, t) => (t && made.get(pictureKey(id, t))) || made.get(id);
}

/** Where anything was drawn, in logical px. */
function inkOf(ctx: Ctx): { l: number; t: number; r: number; b: number } | undefined {
  const { width: w, height: h } = ctx.canvas;
  const d = ctx.getImageData(0, 0, w, h).data;
  let [l, t, r, b] = [w, h, -1, -1];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (d[(y * w + x) * 4 + 3]! > 24) {
        if (x < l) l = x;
        if (x > r) r = x;
        if (y < t) t = y;
        b = y;
      }
  return r < 0 ? undefined : { l: l / MEASURE, t: t / MEASURE, r: (r + 1) / MEASURE, b: (b + 1) / MEASURE };
}

const light = (r: number, g: number, b: number) => {
  const c = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
};
const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** How the letters of `o` stand out from what is under them: what three quarters of them have at least. */
function contrastOf(o: TextObject, under: Ctx, alone: Ctx): number | undefined {
  const { width: w, height: h } = under.canvas;
  const bg = under.getImageData(0, 0, w, h).data;
  const fg = alone.getImageData(0, 0, w, h).data;
  const all: number[] = [];
  for (let i = 0; i < bg.length; i += 4 * 3)
    if (fg[i + 3]! > 140)
      all.push(ratio(light(fg[i]!, fg[i + 1]!, fg[i + 2]!), light(bg[i]!, bg[i + 1]!, bg[i + 2]!)));
  if (all.length < 12 || o.style.fill) return undefined;
  return all.sort((a, b) => a - b)[all.length >> 2];
}

const words = (o: TextObject) => o.text.replace(/\s+/g, ' ').trim().slice(0, 40);

/** The first word that has no room on a line of its own. */
function brokenWord(o: TextObject, ctx: Ctx): string | undefined {
  if (o.style.wrap === false || o.style.autofit === 'shrink' || o.warp) return undefined;
  const s = o.style;
  const room = o.box.w - (s.insets ? s.insets.l + s.insets.r : 2 * s.padding);
  for (const m of o.text.matchAll(/[^\s\u3000-\u9fff-]+/g)) {
    const run = o.runs?.find((r) => r.start <= m.index && r.end > m.index);
    ctx.font = fontString(
      { ...s, fontWeight: run?.fontWeight ?? s.fontWeight, fontFamily: run?.fontFamily ?? s.fontFamily },
      1,
      s.fontSizePx * (run?.sizeScale ?? 1),
    );
    const word = s.transform === 'uppercase' ? m[0].toUpperCase() : m[0];
    if (ctx.measureText(word).width + word.length * s.letterSpacing > room + 2) return m[0].slice(0, 40);
  }
  return undefined;
}

/** Draws `slide` object by object onto `under`, and says of each text what somebody in the room would notice. */
function measure(job: SlideJob, under: Ctx, images: ImageLookup): Finding[] {
  const out: Finding[] = [];
  const boxes: { o: TextObject; ink: NonNullable<ReturnType<typeof inkOf>> }[] = [];
  const own = new Set(job.own);
  for (const o of job.slide.objects) {
    if (o.type === 'text' && o.text.trim() && own.has(o.id)) {
      const { shadow: _s, glow: _g, outline: _o, fill: _f, ...style } = o.style;
      const plain: SlideObject = {
        ...o,
        opacity: 1,
        box: { ...o.box, rotation: 0 },
        // What lies in a box that cuts its words off is measured as if it did not.
        style: { ...style, overflow: 'visible' },
      };
      const word = brokenWord(o, canvasOf(1, 1));
      if (word) out.push({ id: o.id, what: 'broken', words: words(o), word });
      const alone = canvasOf(under.canvas.width, under.canvas.height);
      drawObject(alone, plain, MEASURE);
      const ink = inkOf(alone);
      const b = o.box;
      if (ink) {
        const past = Math.round(Math.max(b.x - ink.l, b.y - ink.t, ink.r - b.x - b.w, ink.b - b.y - b.h));
        if (past > 8) out.push({ id: o.id, what: 'overflow', words: words(o), px: past });
        // The edge of the slide is where the canvas ends: ink that reaches it goes on past it.
        if (!o.box.rotation && (ink.l <= 0 || ink.t <= 0 || ink.r >= 1920 || ink.b >= 1080))
          out.push({ id: o.id, what: 'off_slide', words: words(o) });
        if (!o.box.rotation) {
          for (const x of boxes) {
            const w = Math.min(x.ink.r, ink.r) - Math.max(x.ink.l, ink.l);
            const h = Math.min(x.ink.b, ink.b) - Math.max(x.ink.t, ink.t);
            if (w > 12 && h > 12) out.push({ id: o.id, what: 'overlap', words: words(o), other: x.o.id });
          }
          boxes.push({ o, ink });
        }
      }
      const turned = canvasOf(under.canvas.width, under.canvas.height);
      drawObject(turned, { ...plain, box: o.box }, MEASURE);
      const c = contrastOf(o, under, turned);
      if (c !== undefined && c < 3)
        out.push({ id: o.id, what: 'contrast', words: words(o), ratio: Math.round(c * 10) / 10 });
      const px = Math.round(o.style.fontSizePx * (o.style.fitScale?.font ?? 1));
      if (px < PREVIEW.smallest) out.push({ id: o.id, what: 'small', words: words(o), px });
    }
    drawObject(under, o, MEASURE, images);
  }
  return out;
}

let bytes: Uint8Array | undefined;
let findings: Finding[] = [];

async function draw(job: SlideJob) {
  const t0 = performance.now();
  await loadShapeDrawers(job.slide.objects);
  const images = await picturesOf(job, [MEASURE]);
  const ctx = canvasOf(1920 * MEASURE, 1080 * MEASURE);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  if (job.background) {
    const t = pictureTarget({ box: FULL, fit: 'cover' }, MEASURE);
    const bg = images(job.background, t);
    if (bg) drawImageFit(ctx, bg, FULL, MEASURE, 'cover', 1, 0, undefined, t);
  }
  findings = measure(job, ctx, images);
  // Only this leaves the page, and it is never larger (the owner: what cannot be read here is too small).
  const small = canvasOf(PREVIEW.width, PREVIEW.height);
  small.imageSmoothingQuality = 'high';
  small.drawImage(ctx.canvas, 0, 0, PREVIEW.width, PREVIEW.height);
  const blob = await small.canvas.convertToBlob({ type: 'image/jpeg', quality: 0.86 });
  bytes = new Uint8Array(await blob.arrayBuffer());
  return {
    ok: true as const,
    w: PREVIEW.width,
    h: PREVIEW.height,
    bytes: bytes.length,
    chunks: Math.ceil(bytes.length / CHUNK_BYTES),
    ms: Math.round(performance.now() - t0),
  };
}

const api = {
  async setFonts(list: RasterFont[]) {
    for (const f of list) fontUrls.set(f.hash, f.url);
    const r = await resolver.sync(list.map(({ url: _url, ...f }) => f));
    return { loaded: r.loaded, failed: r.failed };
  },
  async draw(url: string) {
    bytes = undefined;
    findings = [];
    try {
      return await draw(JSON.parse(new TextDecoder().decode(await readBytes(url))) as SlideJob);
    } catch (e) {
      return {
        ok: false as const,
        reason: 'page',
        detail: String(e instanceof Error ? e.message : e).slice(0, 200),
      };
    }
  },
  take(i: number): string {
    const part = bytes?.subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES);
    let s = '';
    for (let k = 0; part && k < part.length; k += 0x8000)
      s += String.fromCharCode(...part.subarray(k, k + 0x8000));
    return btoa(s);
  },
  release() {
    bytes = undefined;
  },
  info: () => findings,
};
(window as unknown as { __raster: typeof api }).__raster = api;
