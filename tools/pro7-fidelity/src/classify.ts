/**
 * What of a reference picture says something about the importer, and what does not. The corpus has no media files, its timers
 * show made-up values, and ProPresenter's export draws an outline around every element with a data link and hatching in place of
 * a background blur; each of these is
 * masked in both pictures, or the slide is excluded, for a named reason that the report counts.
 */
import { pro7UrlPath } from '@ordo/importers';
import type { RgbaImage, SlideDiagnosticSource } from './types.ts';

const W = 1920;
const H = 1080;

/** Why a slide has no score. */
export type ExclusionReason =
  /** Missing media covers most of it and cannot be replaced by ProPresenter's placeholder. */
  | 'missing-media'
  /** ProPresenter's picture of a live input (a camera) it was not connected to, which no import can have. */
  | 'live-input'
  /** Nothing is left once the live text (timers, clocks) is masked. */
  | 'live-text-only'
  /** The reference is only the placeholder of a missing picture or video, and so is the candidate. */
  | 'placeholder-only'
  /** The reference is empty, and so is the candidate: they agree, which says nothing about drawing. */
  | 'blank';

/** Why part of a slide does not count. */
export type MaskReason = 'missing-media' | 'live-text' | 'link-frame' | 'effect-hatch';

export const EXCLUSION_REASONS: readonly ExclusionReason[] = [
  'missing-media',
  'live-input',
  'live-text-only',
  'placeholder-only',
  'blank',
];
export const MASK_REASONS: readonly MaskReason[] = [
  'missing-media',
  'live-text',
  'link-frame',
  'effect-hatch',
];

/** An element's box in slide px, turned `rotation` degrees about its centre. */
export type Quad = { x: number; y: number; w: number; h: number; rotation: number };

export type SlideFacts = {
  /** The cue shows a picture or video behind the slide. */
  backgroundMedia: boolean;
  /** Media that fills the slide names no file at all, so no placeholder can be put in its place. */
  namelessMedia: boolean;
  /** A camera or another live input shows behind the slide. */
  liveInput: boolean;
  /** Elements filled with media that covers the whole slide upright, drawn as the placeholder whatever its fit. */
  fullMedia: Quad[];
  /** The other elements filled with media: their placeholder depends on crops and fits the corpus does not test. */
  partMedia: Quad[];
  /** Elements whose text is a timer, a clock or other live data. */
  live: Quad[];
  /** Elements with any data link: the export outlines them. */
  linked: Quad[];
  /** Elements filled with a background effect (blur): the export draws olive hatching instead. */
  effects: Quad[];
  /** The slide paints its own colour, which PNG exports leave out. */
  drawsBackgroundColor: boolean;
};

type Msg = Record<string, unknown>;

const obj = (v: unknown): Msg | undefined => (v && typeof v === 'object' ? (v as Msg) : undefined);

function quadOf(el: Msg): Quad {
  const b = obj(el.bounds);
  const o = obj(b?.origin);
  const s = obj(b?.size);
  return {
    x: Number(o?.x ?? 0),
    y: Number(o?.y ?? 0),
    w: Number(s?.width ?? 0),
    h: Number(s?.height ?? 0),
    rotation: Number(el.rotation ?? 0),
  };
}

/** Data links whose text or presence the document itself settles: another element's words, a visibility rule. */
const SETTLED_LINKS: ReadonlySet<string> = new Set(['alternateText', 'visibilityLink']);

const hasPath = (url: unknown) => !!pro7UrlPath(url as Parameters<typeof pro7UrlPath>[0]);

/** What the document says about a slide (its picture is not looked at). */
export function slideFacts(source: SlideDiagnosticSource): SlideFacts {
  const base = obj(source.pro7SlideJson.baseSlide);
  const actions = (source.pro7SlideJson.mediaActions as Msg[] | undefined) ?? [];
  const facts: SlideFacts = {
    backgroundMedia: actions.length > 0,
    namelessMedia: actions.some((a) => !hasPath(obj(obj(a.media)?.element)?.url)),
    liveInput: !!source.liveInput,
    fullMedia: [],
    partMedia: [],
    live: [],
    linked: [],
    effects: [],
    drawsBackgroundColor: !!base?.drawsBackgroundColor,
  };
  for (const se of (base?.elements as Msg[] | undefined) ?? []) {
    const el = obj(se.element);
    if (!el || el.hidden) continue;
    const q = quadOf(el);
    const media = obj(obj(el.fill)?.media);
    if (media && obj(el.fill)?.enable) {
      const drawing = obj((obj(media.image) ?? obj(media.video))?.drawing);
      const insets = obj(drawing?.cropInsets);
      const cropped =
        !!insets && ['left', 'top', 'right', 'bottom'].some((k) => Number(insets[k] ?? 0) !== 0);
      const shape = obj(obj(el.path)?.shape)?.type;
      const full =
        q.x <= 2 && q.y <= 2 && q.x + q.w >= W - 2 && q.y + q.h >= H - 2 && q.w <= W + 4 && q.h <= H + 4;
      const plain = q.rotation === 0 && !cropped && (!shape || shape === 'TYPE_RECTANGLE') && !el.flipMode;
      if (full && plain && hasPath(media.url)) facts.fullMedia.push(q);
      else facts.partMedia.push(q);
    }
    if (obj(el.fill)?.enable && obj(el.fill)?.backgroundEffect) facts.effects.push(q);
    const links = ((se.dataLinks as Msg[] | undefined) ?? []).map((l) => String(l.PropertyType ?? ''));
    if (links.length) facts.linked.push(q);
    if (links.some((l) => !SETTLED_LINKS.has(l))) facts.live.push(q);
  }
  return facts;
}

/** Whether (px, py) lies in the box grown by `pad`. */
export function insideQuad(q: Quad, px: number, py: number, pad = 0): boolean {
  const cx = q.x + q.w / 2;
  const cy = q.y + q.h / 2;
  const t = (q.rotation * Math.PI) / 180;
  const cos = Math.cos(t);
  const sin = Math.sin(t);
  const dx = px - cx;
  const dy = py - cy;
  // Turned back into the box's own axes: ProPresenter turns counter-clockwise, and y points down here.
  const u = Math.abs(dx * cos - dy * sin);
  const v = Math.abs(dx * sin + dy * cos);
  return u <= q.w / 2 + pad && v <= q.h / 2 + pad;
}

function eachPixel(q: Quad, pad: number, f: (i: number, px: number, py: number) => void): void {
  const r = Math.hypot(q.w, q.h) / 2 + pad + 1;
  const quarter = q.rotation % 90 === 0;
  const turned = quarter && Math.abs(q.rotation % 180) === 90;
  const hw = quarter ? (turned ? q.h : q.w) / 2 + pad + 1 : r;
  const hh = quarter ? (turned ? q.w : q.h) / 2 + pad + 1 : r;
  const cx = q.x + q.w / 2;
  const cy = q.y + q.h / 2;
  for (let y = Math.max(0, Math.floor(cy - hh)); y < Math.min(H, Math.ceil(cy + hh)); y++)
    for (let x = Math.max(0, Math.floor(cx - hw)); x < Math.min(W, Math.ceil(cx + hw)); x++)
      if (insideQuad(q, x + 0.5, y + 0.5, pad)) f(y * W + x, x, y);
}

/** The colour of the outline the export draws on elements with a data link, and of the hatching in place of a blur. */
export const LINK_COLOUR = [131, 132, 37] as const;

export function isLinkColour(d: Uint8Array, o: number, tolerance = 10): boolean {
  return (
    d[o + 3]! >= 128 &&
    Math.abs(d[o]! - LINK_COLOUR[0]) <= tolerance &&
    Math.abs(d[o + 1]! - LINK_COLOUR[1]) <= tolerance &&
    Math.abs(d[o + 2]! - LINK_COLOUR[2]) <= tolerance
  );
}

export type SlideMask = {
  /** 1 where neither picture counts. */
  mask: Uint8Array;
  pixels: Record<MaskReason, number>;
};

/** Width of the rim of a slide-filling placeholder that does not count, in px. */
const SEAM = 3;

/**
 * The pixels of a slide that do not count. A link's outline is masked only where the reference really has its colour, on the
 * element's edge; one with a background effect is masked whole.
 */
export function buildMask(ref: RgbaImage, facts: SlideFacts): SlideMask {
  if (ref.width !== W || ref.height !== H) throw new Error(`reference is ${ref.width}×${ref.height}`);
  const mask = new Uint8Array(W * H);
  const pixels: Record<MaskReason, number> = {
    'missing-media': 0,
    'live-text': 0,
    'link-frame': 0,
    'effect-hatch': 0,
  };
  const cover = (reason: MaskReason, i: number) => {
    if (mask[i]) return;
    mask[i] = 1;
    pixels[reason]++;
  };
  for (const q of facts.partMedia) eachPixel(q, 2, (i) => cover('missing-media', i));
  for (const q of facts.live) eachPixel(q, 3, (i) => cover('live-text', i));
  for (const q of facts.effects) eachPixel(q, 3, (i) => cover('effect-hatch', i));
  // A picture 1919 px wide leaves a seam that antialiases differently, and nothing else of a placeholder can differ.
  for (const q of facts.fullMedia)
    for (let i = 0; i < mask.length; i++) {
      const x = i % W;
      const y = (i - x) / W;
      if (!insideQuad(q, x + 0.5, y + 0.5, -SEAM)) cover('missing-media', i);
    }
  for (const q of facts.linked) {
    const edge: number[] = [];
    eachPixel(q, 4, (i, x, y) => {
      if (!insideQuad(q, x + 0.5, y + 0.5, -4) && isLinkColour(ref.data, i * 4)) edge.push(i);
    });
    // With a pixel around it: the outline's antialiased edge on a turned element.
    for (const i of edge) {
      const x = i % W;
      const y = (i - x) / W;
      for (let v = Math.max(0, y - 1); v <= Math.min(H - 1, y + 1); v++)
        for (let u = Math.max(0, x - 1); u <= Math.min(W - 1, x + 1); u++) cover('link-frame', v * W + u);
    }
  }
  return { mask, pixels };
}

/** The picture with the masked pixels cleared; the same one when there are none. */
export function applyMask(img: RgbaImage, m: SlideMask): RgbaImage {
  if (MASK_REASONS.every((r) => m.pixels[r] === 0)) return img;
  const data = new Uint8Array(img.data);
  for (let i = 0; i < m.mask.length; i++) if (m.mask[i]) data.fill(0, i * 4, i * 4 + 4);
  return { width: img.width, height: img.height, data };
}

/** Pixels of the link colour left outside the mask in long straight runs: an outline the document did not explain. */
export function strayLinkPixels(ref: RgbaImage, m: SlideMask): number {
  let n = 0;
  for (let y = 0; y < H; y++) {
    let run = 0;
    for (let x = 0; x <= W; x++) {
      const i = y * W + x;
      if (x < W && !m.mask[i] && isLinkColour(ref.data, i * 4, 4)) run++;
      else {
        if (run >= 40) n += run;
        run = 0;
      }
    }
  }
  return n;
}

/** Part of the slide a reason may mask before what is left is too little to score. */
export const MAX_MASKED_MEDIA = 0.5;

/** Whether the document alone rules the slide out, before any picture is read. `placeholder`: one is at hand. */
export function staticExclusion(facts: SlideFacts, placeholder: boolean): ExclusionReason | undefined {
  if (facts.liveInput) return 'live-input';
  if (facts.namelessMedia) return 'missing-media';
  if (!placeholder && (facts.backgroundMedia || facts.fullMedia.length)) return 'missing-media';
  let area = 0;
  for (const q of facts.partMedia) {
    const w = Math.min(W, q.x + q.w) - Math.max(0, q.x);
    const h = Math.min(H, q.y + q.h) - Math.max(0, q.y);
    if (w > 0 && h > 0) area += w * h;
  }
  return area / (W * H) > MAX_MASKED_MEDIA ? 'missing-media' : undefined;
}
