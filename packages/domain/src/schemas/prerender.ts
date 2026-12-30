/** Pictures made ahead of heavy slides. */
import { z } from 'zod';
import { Id } from './primitives.ts';

/** A name in the hub's content store: a SHA-256 in hex (slide files' heads and pages, pictures; design/29 §1.2). */
export const ContentHash = z.string().regex(/^[0-9a-f]{64}$/);
export type ContentHash = z.infer<typeof ContentHash>;

/**
 * Why a slide is pre-rendered (design/29 §1.1): `bytes` stored over 64 KiB, `tail` moved out of line for the
 * presentation's inline budget, `count` past a live-raster bound, `chosen` set to Pre-rendered by hand.
 */
export const PRERENDER_WHY = ['bytes', 'tail', 'count', 'chosen'] as const;
export type PrerenderWhy = (typeof PRERENDER_WHY)[number];
const isPrerenderWhy = (w: string): w is PrerenderWhy => (PRERENDER_WHY as readonly string[]).includes(w);

/** Bounds of a stand-in's pre-render record (design/29 §1.2). */
export const PRERENDER_LIMITS = {
  /** Ids of the live set: as many as a slide's inline objects. */
  live: 1000,
  /** What the slide file draws: media, shape files, font families. */
  media: 1000,
  files: 1000,
  fonts: 64,
  /** `Slide.cut`: lines, and characters a line. */
  cut: 16,
  cutChars: 200,
} as const;

/**
 * A pre-rendered slide's record on its stand-in (design/29 §1.2): why it is pre-rendered (a reason this build
 * does not know is dropped), its slide file (the head's hash and the file's bytes; absent for `chosen`, or when
 * the hub refused the full form), the live set drawn above the picture (bottom first, §1.5), and what the file
 * draws (`uses`: the hub rewrites it from its own record at save). Written by importers and the editor through
 * `withFullSlide` (`prerender.ts`); older builds strip it and draw the stand-in.
 */
export const SlidePrerender = z.object({
  why: z
    .array(z.string().max(40))
    .max(8)
    .transform((a) => [...new Set(a.filter(isPrerenderWhy))]),
  file: z
    .object({
      ref: ContentHash,
      bytes: z.number().int().min(0).max(33_554_432),
    })
    .optional(),
  // The bounds of PRERENDER_LIMITS, written out: the schema is in every bundle, the object need not be.
  live: z.array(Id).max(1000),
  uses: z
    .object({
      media: z.array(Id).max(1000),
      files: z.array(ContentHash).max(1000),
      fonts: z.array(z.string().max(300)).max(64),
    })
    .optional(),
});
export type SlidePrerender = z.infer<typeof SlidePrerender>;
