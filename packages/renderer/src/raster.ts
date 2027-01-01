import { releaseCanvas } from './canvas-release.ts';
import {
  type Box,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  LOOK_LOWER_THIRD,
  type Look,
  type Rgba,
  type Slide,
  type TextStyle,
  extraFontFamilies,
  isSymbolFont,
  rgbaCss,
} from '@ordo/domain';
import { clampLook } from './clamp.ts';
import { drawableContent } from './content.ts';
import type { AssetJob } from './messages.ts';
import type { PictureSource } from './picture.ts';
import type { PropsModel } from './props.ts';
import {
  type Ctx2D,
  type ImageLookup,
  drawBandText,
  drawImageFit,
  drawSlide2D,
  drawText,
  fillColor,
  type UnderFrame,
} from './text2d.ts';

/**
 * Full-frame rasterization used by the output's asset worker and by thumbnails. Every function draws
 * onto a transparent canvas of the output's device size; `scale` is device px per logical px.
 */

export const FULL_FRAME: Box = { x: 0, y: 0, w: LOGICAL_WIDTH, h: LOGICAL_HEIGHT, rotation: 0 };

/** Style and band of the lower-third layer: the look's lyric-only style, else the default lobby band. */
export function lowerThirdStyle(look: Look): { style: TextStyle; band: Box } {
  const rule = look.layers.slide;
  if (rule.mode === 'lyricOnly') return { style: rule.style, band: rule.band };
  const d = LOOK_LOWER_THIRD.layers.slide;
  if (d.mode === 'lyricOnly') return { style: d.style, band: d.band };
  throw new Error('default lower-third look is not lyric-only');
}

export function rasterSlide(
  ctx: Ctx2D,
  slide: Slide,
  look: Look,
  scale: number,
  images: ImageLookup,
  opts: {
    nextSlide?: Slide;
    isSong?: boolean;
    presentationKind?: 'song' | 'slides' | 'loop';
    /** An output raster's report of a part left out until its unit is made (`SlideDrawOptions.late`, C2b). */
    late?: (key: string) => void;
    /** The slide's underlay frame (`SlideDrawOptions.under`): `slide` is then its direct part. */
    under?: UnderFrame;
  } = {},
): void {
  drawSlide2D(ctx, slide, {
    scale,
    look,
    images,
    nextSlide: opts.nextSlide,
    isSong: opts.isSong ?? true,
    presentationKind: opts.presentationKind,
    ...(opts.late ? { late: opts.late } : {}),
    ...(opts.under ? { under: opts.under } : {}),
  });
}

/** The banner, in its usual place or where `bannerPlace` (banner.ts) put it. */
export function rasterLowerThird(
  ctx: Ctx2D,
  text: string,
  look: Look,
  scale: number,
  { style, band }: { style: TextStyle; band: Box } = lowerThirdStyle(look),
): void {
  drawBandText(ctx, text, style, band, scale);
}

export function rasterImage(
  ctx: Ctx2D,
  img: PictureSource,
  fit: 'contain' | 'cover' | 'stretch',
  scale: number,
): void {
  drawImageFit(ctx, img, FULL_FRAME, scale, fit);
}

/**
 * The props layer. The logo covers the frame with the clear colour and the logo image centred in its box
 * (the Logo action replaces what is on screen); text props draw on top.
 */
export function rasterProps(
  ctx: Ctx2D,
  model: PropsModel,
  scale: number,
  images: ImageLookup,
  clearColor: Rgba,
): void {
  if (model.logo) {
    fillColor(ctx, clearColor, LOGICAL_WIDTH * scale, LOGICAL_HEIGHT * scale);
    const img = images(model.logo.mediaId);
    if (img) drawImageFit(ctx, img, model.logo.box, scale, 'contain');
  }
  if (model.ring) {
    const { box: b, progress, fillColor, trackColor, strokeColor } = model.ring;
    const cx = (b.x + b.w / 2) * scale;
    const cy = (b.y + b.h / 2) * scale;
    const outerR = (Math.min(b.w, b.h) / 2) * scale;
    const lineW = Math.max(1, 8 * scale);
    const ringR = Math.max(1, outerR - lineW);
    ctx.save();
    ctx.fillStyle = rgbaCss(fillColor);
    ctx.beginPath();
    ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
    ctx.fill();

    ctx.lineWidth = lineW;
    ctx.strokeStyle = rgbaCss(trackColor);
    ctx.beginPath();
    ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
    ctx.stroke();

    if (progress > 0) {
      const start = -Math.PI / 2;
      const end = start + Math.PI * 2 * Math.max(0, Math.min(1, progress));
      ctx.strokeStyle = rgbaCss(strokeColor);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, start, end);
      ctx.stroke();
    }
    ctx.restore();
  }
  for (const it of model.items) drawText(ctx, it.text, it.style, it.box, scale, { fit: true });
}

export type ThumbnailOptions = {
  /** Whether the slide belongs to a song (lyric-only looks apply their non-song rule otherwise). */
  isSong?: boolean;
  /** Background image or video frame to draw under the slide (cover). */
  background?: PictureSource;
  /** Fill under everything: true (default) uses the look's clear colour, false leaves it transparent. */
  clear?: boolean | Rgba;
  /** Reuse a canvas (it is resized to width x height). */
  canvas?: OffscreenCanvas;
};

/**
 * Draw a slide as an output with `look` would show it, into any 2D context of size width x height.
 * Text uses the same rasterizer as the outputs, so thumbnails match.
 */
export function drawSlideThumbnail(
  ctx: Ctx2D,
  slide: Slide,
  look: Look | undefined,
  images: ImageLookup | Map<string, PictureSource>,
  width: number,
  height: number,
  nextSlide?: Slide,
  opts: ThumbnailOptions = {},
): void {
  const lookup: ImageLookup = typeof images === 'function' ? images : (id) => images.get(id);
  const scale = Math.min(width / LOGICAL_WIDTH, height / LOGICAL_HEIGHT);
  ctx.save();
  ctx.clearRect(0, 0, width, height);
  const clear = opts.clear ?? true;
  if (clear)
    fillColor(ctx, clear === true ? (look?.clearColor ?? { r: 0, g: 0, b: 0, a: 1 }) : clear, width, height);
  // Centre a 16:9 frame in non-16:9 canvases.
  ctx.translate((width - LOGICAL_WIDTH * scale) / 2, (height - LOGICAL_HEIGHT * scale) / 2);
  if (opts.background && (look?.layers.background.visible ?? true))
    drawImageFit(ctx, opts.background, FULL_FRAME, scale, 'cover');
  drawSlide2D(ctx, slide, { scale, look, images: lookup, nextSlide, isSong: opts.isSong ?? true });
  ctx.restore();
}

/**
 * Render a slide thumbnail on an OffscreenCanvas (works in workers) and return it as an ImageBitmap.
 * `images` maps media ids to decoded images (ImageBitmap etc.).
 */
export function renderSlideThumbnail(
  slide: Slide,
  look: Look | undefined,
  images: ImageLookup | Map<string, PictureSource>,
  width: number,
  height: number,
  nextSlide?: Slide,
  opts: ThumbnailOptions = {},
): ImageBitmap {
  const canvas = opts.canvas ?? new OffscreenCanvas(width, height);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context unavailable');
  drawSlideThumbnail(ctx, slide, look, images, width, height, nextSlide, opts);
  const bitmap = canvas.transferToImageBitmap();
  // ed1 EP-4: a canvas made here is let go of at once (a caller's is the caller's).
  if (!opts.canvas) releaseCanvas(canvas);
  return bitmap;
}

/**
 * Families every output can draw without a loaded font file: system and generic families of the fallback
 * chain. Inter is not one of them (design/27 §10): it is ordo's default font but ships like any other face
 * (uploaded to the library, or bundled with the hub), so an output without it reports the fallback.
 */
export const FALLBACK_FAMILIES: ReadonlySet<string> = new Set([
  'segoe ui',
  'arial',
  'helvetica',
  'sans-serif',
  'serif',
  'monospace',
  'system-ui',
]);

/**
 * Every font family a raster job draws text with (clamped, deduplicated, lower-cased): each text style's
 * family and `fallbackFonts`, and for the text objects the slide draws (`slideContent`) also their runs'
 * and bullets' families (not a symbol font's: its bullet is drawn mapped, in the run's family), and the
 * families the M9 objects draw their text with (`extraFontFamilies`: a table's, a chart's, a vector
 * picture's), so the asset worker waits for those faces as for any text. With `fallbacks: false`, only the
 * families text asks for (what the asset worker reports when not loaded: a missing fallback face matters only
 * through them).
 */
export function jobFontFamilies(job: AssetJob, opts: { fallbacks?: boolean } = {}): string[] {
  const withFallbacks = opts.fallbacks ?? true;
  const out = new Set<string>();
  const add = (family: unknown) => {
    if (typeof family === 'string' && family.trim()) out.add(family.trim().toLowerCase().slice(0, 200));
  };
  const addStyle = (s: { fontFamily?: unknown; fallbackFonts?: unknown } | undefined) => {
    if (!s) return;
    add(s.fontFamily);
    if (withFallbacks && Array.isArray(s.fallbackFonts)) for (const f of s.fallbackFonts) add(f);
  };
  const look = clampLook(job.kind === 'image' ? undefined : job.look);
  const rule = look.layers.slide;
  if (job.kind === 'slide') {
    if (rule.mode === 'authored')
      for (const o of drawableContent(job.slide).objects) {
        if (o.type !== 'text') for (const f of extraFontFamilies(o)) add(f);
        if (o.type !== 'text' || !o.text.trim()) continue;
        addStyle(o.style);
        for (const r of o.runs ?? []) add(r.fontFamily);
        // A symbol-font bullet (Wingdings, Symbol) is drawn mapped, in its run's family (bullets.ts).
        for (const p of o.paras ?? []) {
          const f = p?.bullet?.fontFamily;
          if (f && !isSymbolFont(f)) add(f);
        }
      }
    if (rule.mode === 'lyricOnly') {
      addStyle(rule.style);
      if (rule.nextSlide && job.nextSlide) addStyle(rule.nextSlide.style);
    }
  } else if (job.kind === 'lowerThird') {
    addStyle(lowerThirdStyle(look).style);
    // Measured, to stay above it.
    if (job.words?.nextSlide && rule.mode === 'lyricOnly') addStyle(rule.nextSlide?.style);
  } else if (job.kind === 'props') for (const it of job.model.items ?? []) addStyle(it.style);
  return [...out];
}
