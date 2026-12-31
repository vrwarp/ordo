/**
 * The slide's own background colour. ProPresenter's PNG export leaves it out, so the PNG is scored without ordo's backdrop
 * object (`origin.role` 'bg'), and the colour is checked here against the JPEG export, which has it baked in: where the PNG
 * shows nothing at all, the JPEG shows the backdrop alone.
 */
import type { Slide, SlideObject } from '@ordo/domain';
import type { RgbaImage } from './types.ts';

/** Squares the slide is compared in; one clear of any ink is compared by the pixel in its middle. */
export const BACKDROP_STEP = 16;
/** Difference per channel JPEG coding explains. */
export const BACKDROP_TOLERANCE = 6;
/** Fewer clear squares than this prove nothing. */
const MIN_SQUARES = 20;

export type BackdropCheck = {
  /**
   * covered: nothing of the backdrop shows in the reference, so it cannot be checked. seeThrough: a colour stored without
   * an alpha, which the JPEG has solid and ordo leaves see-through on purpose (`acceptSeeThrough`).
   */
  verdict: 'match' | 'mismatch' | 'covered' | 'seeThrough';
  /** Largest channel difference of the mean colours, 0 to 255. */
  delta: number;
  ref?: [number, number, number];
  cand?: [number, number, number];
};

export const isBackdrop = (o: SlideObject): boolean => o.origin?.role === 'bg';

/** The slide without its backdrop, and its backdrop alone. */
export function splitBackdrop(slide: Slide): { content: Slide; backdrop: Slide | undefined } {
  const back = slide.objects.filter(isBackdrop);
  if (!back.length) return { content: slide, backdrop: undefined };
  return {
    content: { ...slide, objects: slide.objects.filter((o) => !isBackdrop(o)) },
    backdrop: { ...slide, objects: back, backgroundMediaId: undefined, clearBackground: true },
  };
}

/** A backdrop that is one plain colour, over black; undefined when it must be drawn to be known. */
export function plainColour(backdrop: Slide | undefined): [number, number, number] | undefined {
  if (!backdrop) return [0, 0, 0];
  const o = backdrop.objects[0]!;
  if (backdrop.objects.length !== 1 || o.type !== 'shape' || o.gradient || !o.fill) return undefined;
  const a = o.fill.a * o.opacity;
  return [Math.round(o.fill.r * a), Math.round(o.fill.g * a), Math.round(o.fill.b * a)];
}

/**
 * The squares where the PNG has only what stands for the background: nothing, or the placeholder of a missing background
 * picture (`placeholder`), which the slide's own colour hides in the JPEG.
 */
export function clearSquares(png: RgbaImage, placeholder?: RgbaImage): number[] {
  const { width, height, data } = png;
  const out: number[] = [];
  let k = 0;
  for (let y = 0; y < height; y += BACKDROP_STEP)
    for (let x = 0; x < width; x += BACKDROP_STEP, k++) {
      if (y + BACKDROP_STEP > height || x + BACKDROP_STEP > width) continue;
      let clear = true;
      for (let v = y; v < y + BACKDROP_STEP && clear; v++)
        for (let u = x; u < x + BACKDROP_STEP; u++) {
          const o = (v * width + u) * 4;
          if (data[o + 3] === 0) continue;
          const p = placeholder?.data;
          if (p && [0, 1, 2, 3].every((c) => Math.abs(data[o + c]! - p[o + c]!) <= 3)) continue;
          clear = false;
          break;
        }
      if (clear) out.push(k);
    }
  return out;
}

/**
 * The JPEG's colour against ordo's in the clear squares. `jpeg` is sampled at `BACKDROP_STEP`; `cand` is one colour or a
 * picture of the backdrop at slide size.
 */
export function checkBackdrop(
  squares: readonly number[],
  jpeg: Uint8Array,
  cand: readonly [number, number, number] | RgbaImage,
): BackdropCheck {
  if (squares.length < MIN_SQUARES) return { verdict: 'covered', delta: 0 };
  const cols = Math.ceil(1920 / BACKDROP_STEP);
  const ref = [0, 0, 0];
  const own = [0, 0, 0];
  let worst = 0;
  let off = 0;
  for (const k of squares) {
    let far = 0;
    for (let c = 0; c < 3; c++) {
      const r = jpeg[k * 3 + c]!;
      let v: number;
      if ('data' in cand) {
        const x = (k % cols) * BACKDROP_STEP + BACKDROP_STEP / 2;
        const y = Math.floor(k / cols) * BACKDROP_STEP + BACKDROP_STEP / 2;
        const o = (y * cand.width + x) * 4;
        v = (cand.data[o + c]! * cand.data[o + 3]!) / 255;
      } else v = cand[c]!;
      ref[c]! += r;
      own[c]! += v;
      far = Math.max(far, Math.abs(r - v));
    }
    if (far > BACKDROP_TOLERANCE) off++;
    worst = Math.max(worst, far);
  }
  const mean = (a: number[]) => a.map((v) => Math.round(v / squares.length)) as [number, number, number];
  // JPEG ringing next to bright text may push a few squares over; a wrong colour or gradient moves most of them.
  const bad = off / squares.length > 0.02;
  const delta = Math.round(
    bad ? worst : Math.max(...ref.map((v, c) => Math.abs(v - own[c]!) / squares.length)),
  );
  return { verdict: bad ? 'mismatch' : 'match', delta, ref: mean(ref), cand: mean(own) };
}

/** The slide's own colour as a solid one, when the document stores it without an alpha; undefined for any other. */
export function colourWithoutAlpha(
  base: Record<string, unknown> | undefined,
): [number, number, number] | undefined {
  const c = base?.drawsBackgroundColor ? (base.backgroundColor as Record<string, unknown>) : undefined;
  if (!c || typeof c.alpha === 'number') return undefined;
  const ch = (v: unknown) => Math.round((typeof v === 'number' ? v : 0) * 255);
  return [ch(c.red), ch(c.green), ch(c.blue)];
}

/**
 * The one accepted difference of a backdrop (design/20 "Missing values"): ordo draws none, and the JPEG is the stored
 * colour as if it were solid. Whatever else is wrong with the backdrop stays a mismatch.
 */
export function acceptSeeThrough(
  check: BackdropCheck,
  backdrop: Slide | undefined,
  solid: readonly [number, number, number] | undefined,
  squares: readonly number[],
  jpeg: Uint8Array,
): BackdropCheck {
  if (check.verdict !== 'mismatch' || backdrop || !solid) return check;
  return checkBackdrop(squares, jpeg, solid).verdict === 'match'
    ? { ...check, verdict: 'seeThrough' }
    : check;
}
