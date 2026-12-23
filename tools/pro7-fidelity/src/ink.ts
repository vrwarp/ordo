/**
 * The ink metric of the reference mode. Most of a lyric slide is empty, and whole-slide SSIM pays for every empty block:
 * a slide whose text is missing altogether still scores 0.95. Everything here looks only at what is drawn.
 *
 * Both pictures are reduced to 960×540 premultiplied RGBA. Ink is what differs from the ground: anything not transparent on a
 * slide exported without a background, or what differs from a given ground picture on an opaque one. Four measures, each 0 to 1:
 * - `ssim`: SSIM over the 8×8 blocks that show structure in either picture or differ between them, on the black and the white
 *   plate, the lower of the two per block. Sees glyph shapes, edges, text over panels.
 * - `iou`: intersection over union of the ink, each pixel weighted by how much of it is covered: counted as whole pixels, the
 *   1.5 px outline of hollow text would pass for most of a solid letter. Sees highlight bands, solid against hollow, rotation.
 * - `tone`: 1 less the difference of the mean colour and alpha of every 32 px cell, as a share of the ink there. Sees colour and
 *   weight, and forgives glyphs a few pixels off, which `ssim` and `iou` do not.
 * - `box`: intersection over union of the two ink bounding boxes. Sees moved, scaled and wrapped text.
 *
 * `score` is their weighted geometric mean, so a slide that fails one measure completely fails, and none can be bought with
 * another. The weights lean on `iou` and `tone`: two faces of the same widths already halve `ssim`, and `box` is right for many a
 * wrong slide. No ink in either picture: no score (`undefined`), never a free 1.
 */
import type { RgbaImage } from './types.ts';

export const INK_W = 960;
export const INK_H = 540;

const BLOCK = 8;
const CELL = 16;
/** Alpha on a transparent slide, or colour distance from the ground on an opaque one, from which a pixel is ink (of 255). */
const INK_MIN = 24;
/** The least of it, for text hardly darker than an opaque ground: a tenth of the usual contrast is still text. */
const INK_FAINT = 6;
/** Pixels at least as far from the ground as the reference's strongest colour is taken to be. */
const PEAK_PIXELS = 40;
/** Range of a plate within a block, or mean difference, from which the block counts. */
const STRUCTURE = 12;
const DIFFERENCE = 6;

export const INK_WEIGHTS = { ssim: 0.15, iou: 0.35, tone: 0.45, box: 0.05 } as const;

const C1 = (0.01 * 255) ** 2;
const C2 = (0.03 * 255) ** 2;

export type InkBox = { x0: number; y0: number; x1: number; y1: number };

export type InkScore = {
  score: number;
  ssim: number;
  iou: number;
  tone: number;
  box: number;
  /** Ink bounding boxes at 1920×1080 (x1, y1 exclusive); null without ink. */
  refBox: InkBox | null;
  candBox: InkBox | null;
  /** candBox − refBox in slide px: left, top, right, bottom. */
  offset: [number, number, number, number] | null;
  /** Share of the slide's blocks that count. */
  active: number;
};

/** Premultiplied RGBA, 960×540, 0 to 255. */
export type Plate = Float32Array;

/** The 2×2 mean of a 1920×1080 picture, premultiplied. */
export function reduce(img: RgbaImage): Plate {
  if (img.width !== INK_W * 2 || img.height !== INK_H * 2)
    throw new Error(`the ink metric takes 1920×1080 pictures, not ${img.width}×${img.height}`);
  const out = new Float32Array(INK_W * INK_H * 4);
  const d = img.data;
  const stride = img.width * 4;
  for (let y = 0; y < INK_H; y++) {
    let a = y * 2 * stride;
    let o = y * INK_W * 4;
    for (let x = 0; x < INK_W; x++, a += 8, o += 4) {
      for (const p of [a, a + 4, a + stride, a + stride + 4]) {
        const al = d[p + 3]!;
        if (al === 0) continue;
        const k = al / 1020;
        out[o]! += d[p]! * k;
        out[o + 1]! += d[p + 1]! * k;
        out[o + 2]! += d[p + 2]! * k;
        out[o + 3]! += al * 0.25;
      }
    }
  }
  return out;
}

/**
 * The least difference that is ink on `ground`: a quarter of the reference's strongest, from `INK_FAINT` to `INK_MIN`. A slide
 * of dark blue text on a dark picture has no ink at all by `INK_MIN`, and would pass for one without text.
 */
export function inkThreshold(ref: Plate, ground?: Plate): number {
  if (!ground) return INK_MIN;
  const count = new Uint32Array(256);
  for (let o = 0; o < ref.length; o += 4) {
    let d = 0;
    for (let c = 0; c < 4; c++) d = Math.max(d, Math.abs(ref[o + c]! - ground[o + c]!));
    count[Math.min(255, Math.floor(d))]!++;
  }
  let peak = 255;
  for (let n = 0; peak > 0; peak--) {
    n += count[peak]!;
    if (n >= PEAK_PIXELS) break;
  }
  return Math.max(INK_FAINT, Math.min(INK_MIN, peak / 4));
}

/** Whether the pixel at `i` of `p` is, but for less than `min`, among the colours of the ground at it and around it. */
function onEdgeOf(ground: Plate, p: Plate, i: number, min: number): boolean {
  const x = i % INK_W;
  const y = (i - x) / INK_W;
  for (let c = 0; c < 4; c++) {
    let lo = 255;
    let hi = 0;
    for (let v = Math.max(0, y - 1); v <= Math.min(INK_H - 1, y + 1); v++)
      for (let u = Math.max(0, x - 1); u <= Math.min(INK_W - 1, x + 1); u++) {
        const g = ground[(v * INK_W + u) * 4 + c]!;
        lo = Math.min(lo, g);
        hi = Math.max(hi, g);
      }
    const at = p[i * 4 + c]!;
    if (at <= lo - min || at >= hi + min) return false;
  }
  return true;
}

/**
 * How much ink each pixel has, 0 to 255: its alpha, or its distance from the ground. Less than `min` is none. Nor, where
 * faint differences count, is an edge of the ground (a placeholder's icon) that sits a fraction of a pixel elsewhere.
 */
export function inkOf(p: Plate, ground?: Plate, min = INK_MIN): Float32Array {
  const n = INK_W * INK_H;
  const out = new Float32Array(n);
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const d = ground
      ? Math.max(
          Math.abs(p[o]! - ground[o]!),
          Math.abs(p[o + 1]! - ground[o + 1]!),
          Math.abs(p[o + 2]! - ground[o + 2]!),
          Math.abs(p[o + 3]! - ground[o + 3]!),
        )
      : p[o + 3]!;
    if (d < min || (ground && min < INK_MIN && onEdgeOf(ground, p, i, min))) continue;
    out[i] = d;
  }
  return out;
}

/** The bounding box of the ink, at slide size. Rows and columns with a single pixel are noise, not ink. */
export function inkBox(ink: Float32Array): InkBox | null {
  const rows = new Uint32Array(INK_H);
  const cols = new Uint32Array(INK_W);
  for (let y = 0, i = 0; y < INK_H; y++)
    for (let x = 0; x < INK_W; x++, i++)
      if (ink[i]) {
        rows[y]!++;
        cols[x]!++;
      }
  const first = (a: Uint32Array) => a.findIndex((c) => c > 1);
  const last = (a: Uint32Array) => a.findLastIndex((c) => c > 1);
  const y0 = first(rows);
  const x0 = first(cols);
  if (y0 < 0 || x0 < 0) return null;
  return { x0: x0 * 2, y0: y0 * 2, x1: (last(cols) + 1) * 2, y1: (last(rows) + 1) * 2 };
}

function boxIou(a: InkBox | null, b: InkBox | null): number {
  if (!a || !b) return a === b ? 1 : 0;
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  const both = w > 0 && h > 0 ? w * h : 0;
  const area = (q: InkBox) => (q.x1 - q.x0) * (q.y1 - q.y0);
  return both / (area(a) + area(b) - both);
}

export type PlateSsim = {
  /** Over the blocks that count, and their share of all. */
  ssim: number;
  active: number;
  /** Over every block, on each plate: `computeSsim`'s number without compositing the pictures at full size. */
  black: number;
  white: number;
};

/** SSIM of two pictures over 8×8 blocks on the black and the white plate. */
export function plateSsim(ref: Plate, cand: Plate): PlateSsim {
  let sum = 0;
  let count = 0;
  const whole = [0, 0];
  const bx = INK_W / BLOCK;
  const by = Math.floor(INK_H / BLOCK);
  // Luminance of each picture on the black and on the white plate.
  const lum = [ref, cand].flatMap((p) => {
    const black = new Float32Array(INK_W * INK_H);
    const white = new Float32Array(INK_W * INK_H);
    for (let i = 0, o = 0; i < black.length; i++, o += 4) {
      const l = 0.299 * p[o]! + 0.587 * p[o + 1]! + 0.114 * p[o + 2]!;
      black[i] = l;
      white[i] = l + 255 - p[o + 3]!;
    }
    return [black, white];
  });
  for (let j = 0; j < by; j++)
    for (let i = 0; i < bx; i++) {
      let counts = false;
      let worst = 1;
      for (let plate = 0; plate < 2; plate++) {
        const a = lum[plate]!;
        const b = lum[plate + 2]!;
        let sa = 0;
        let sb = 0;
        let saa = 0;
        let sbb = 0;
        let sab = 0;
        let aMin = 1e9;
        let aMax = -1e9;
        let bMin = 1e9;
        let bMax = -1e9;
        let diff = 0;
        for (let y = 0; y < BLOCK; y++) {
          let k = (j * BLOCK + y) * INK_W + i * BLOCK;
          for (let x = 0; x < BLOCK; x++, k++) {
            const va = a[k]!;
            const vb = b[k]!;
            sa += va;
            sb += vb;
            saa += va * va;
            sbb += vb * vb;
            sab += va * vb;
            if (va < aMin) aMin = va;
            if (va > aMax) aMax = va;
            if (vb < bMin) bMin = vb;
            if (vb > bMax) bMax = vb;
            diff += Math.abs(va - vb);
          }
        }
        if (aMax - aMin > STRUCTURE || bMax - bMin > STRUCTURE || diff / 64 > DIFFERENCE) counts = true;
        const ma = sa / 64;
        const mb = sb / 64;
        const va = Math.max(0, (saa - sa * ma) / 63);
        const vb = Math.max(0, (sbb - sb * mb) / 63);
        const cov = (sab - sa * mb) / 63;
        const s = ((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2));
        whole[plate]! += s;
        if (s < worst) worst = s;
      }
      if (!counts) continue;
      sum += Math.max(0, worst);
      count++;
    }
  const [black, white] = whole.map((v) => Math.max(0, Math.min(1, v / (bx * by)))) as [number, number];
  return { ssim: count ? sum / count : 1, active: count / (bx * by), black, white };
}

/** 1 less the cells' colour and alpha difference as a share of the ink in them (0 at worst). */
function toneOf(ref: Plate, cand: Plate, ground: Plate | undefined): number {
  let diff = 0;
  let size = 0;
  for (let y = 0; y < INK_H; y += CELL)
    for (let x = 0; x < INK_W; x += CELL) {
      const yEnd = Math.min(INK_H, y + CELL);
      const r = [0, 0, 0, 0];
      const c = [0, 0, 0, 0];
      for (let v = y; v < yEnd; v++) {
        let o = (v * INK_W + x) * 4;
        for (let u = 0; u < CELL; u++, o += 4)
          for (let ch = 0; ch < 4; ch++) {
            const g = ground ? ground[o + ch]! : 0;
            r[ch]! += ref[o + ch]! - g;
            c[ch]! += cand[o + ch]! - g;
          }
      }
      for (let ch = 0; ch < 4; ch++) {
        diff += Math.abs(r[ch]! - c[ch]!);
        size += Math.max(Math.abs(r[ch]!), Math.abs(c[ch]!));
      }
    }
  return size > 0 ? Math.max(0, 1 - diff / size) : 1;
}

/**
 * The ink score of a candidate against its reference, both 1920×1080. `ground`: what both would show without their ink, for
 * opaque slides. Undefined when neither has any ink.
 */
export function scoreInk(ref: RgbaImage, cand: RgbaImage, ground?: RgbaImage): InkScore | undefined {
  const r = reduce(ref);
  const c = reduce(cand);
  return scorePlates(r, c, plateSsim(r, c), ground && reduce(ground));
}

/** `scoreInk` of pictures already reduced and compared. */
export function scorePlates(r: Plate, c: Plate, blocks: PlateSsim, g?: Plate): InkScore | undefined {
  const min = inkThreshold(r, g);
  const rm = inkOf(r, g, min);
  const cm = inkOf(c, g, min);
  let both = 0;
  let either = 0;
  for (let i = 0; i < rm.length; i++) {
    both += Math.min(rm[i]!, cm[i]!);
    either += Math.max(rm[i]!, cm[i]!);
  }
  const refBox = inkBox(rm);
  const candBox = inkBox(cm);
  if (!refBox && !candBox) return undefined;
  const { ssim, active } = blocks;
  const parts = {
    ssim,
    iou: either ? both / either : 1,
    tone: toneOf(r, c, g),
    box: boxIou(refBox, candBox),
  };
  let log = 0;
  for (const k of Object.keys(INK_WEIGHTS) as (keyof typeof INK_WEIGHTS)[])
    log += INK_WEIGHTS[k] * Math.log(Math.max(1e-4, parts[k]));
  // A picture with no ink at all against one with some has nothing right, however the blocks fall.
  const score = !refBox || !candBox ? 0 : Math.min(1, Math.exp(log));
  return {
    score,
    ...parts,
    refBox,
    candBox,
    offset:
      refBox && candBox
        ? [candBox.x0 - refBox.x0, candBox.y0 - refBox.y0, candBox.x1 - refBox.x1, candBox.y1 - refBox.y1]
        : null,
    active,
  };
}

/** Mean absolute differences of two reduced pictures (of 1): all four channels, alpha alone, and within boxes in slide px. */
export function plateMae(
  r: Plate,
  c: Plate,
  boxes: readonly { x: number; y: number; w: number; h: number }[],
): { all: number; alpha: number; outside: number; boxes: number[] } {
  const n = INK_W * INK_H;
  const diff = new Float32Array(n);
  const covered = new Uint8Array(n);
  let all = 0;
  let alpha = 0;
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const a = Math.abs(r[o + 3]! - c[o + 3]!);
    const d = Math.abs(r[o]! - c[o]!) + Math.abs(r[o + 1]! - c[o + 1]!) + Math.abs(r[o + 2]! - c[o + 2]!) + a;
    diff[i] = d;
    all += d;
    alpha += a;
  }
  const clip = (v: number, max: number) => Math.max(0, Math.min(max, Math.round(v / 2)));
  const inBoxes = boxes.map((b) => {
    const x0 = clip(b.x, INK_W);
    const x1 = clip(b.x + b.w, INK_W);
    const y0 = clip(b.y, INK_H);
    const y1 = clip(b.y + b.h, INK_H);
    let s = 0;
    for (let y = y0; y < y1; y++)
      for (let i = y * INK_W + x0; i < y * INK_W + x1; i++) {
        s += diff[i]!;
        covered[i] = 1;
      }
    const size = (x1 - x0) * (y1 - y0);
    return size > 0 ? s / (size * 1020) : 0;
  });
  let out = 0;
  let count = 0;
  for (let i = 0; i < n; i++)
    if (!covered[i]) {
      out += diff[i]!;
      count++;
    }
  return {
    all: all / (n * 1020),
    alpha: alpha / (n * 255),
    outside: count ? out / (count * 1020) : 0,
    boxes: inBoxes,
  };
}
