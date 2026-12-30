/** Where a slide came from: a Bible passage, or a song. */
import { z } from 'zod';
import { Id, MAX } from './primitives.ts';

export const ScriptureRef = z.object({
  translation: z.string().max(200),
  book: z.string().max(200),
  chapter: z.number().int().min(0).max(10_000),
  verseFrom: z.number().int().min(0).max(10_000),
  verseTo: z.number().int().min(0).max(10_000).optional(),
});
export type ScriptureRef = z.infer<typeof ScriptureRef>;

export const ScriptureSlideSource = z.object({
  ref: ScriptureRef,
  text: z.string().max(MAX.text),
  fetchedAt: z.string().max(100),
  provider: z.string().max(200),
  /**
   * The words are those of the box with a `passage` on this slide (`scriptureOf`), as they are now; `ref` and `text`
   * are what they were, for builds that do not know this.
   */
  follows: z.boolean().optional().catch(undefined),
});
export type ScriptureSlideSource = z.infer<typeof ScriptureSlideSource>;

/**
 * A slide of a song put into a deck (design/31 W14): a copy that knows what it is a copy of. Nothing is drawn from it.
 * The slides of one `part` are one singing of a section; parts with the same `code` in the same `use` are its repeats,
 * and their slides with the same `key` show the same.
 */
export const SongSlide = z.object({
  /** The library's song and its revision then. */
  of: Id,
  rev: z.number().int().min(0),
  title: z.string().max(1000),
  /** Which adding of the song: it may be in a deck twice. */
  use: Id,
  part: Id,
  key: Id,
  /** What the order is typed with: "C", "V1". Unlike in one use whenever the words may differ. */
  code: z.string().min(1).max(100),
  label: z.string().max(200),
  /** The section's place in the song itself: where one the order leaves out is kept. */
  n: z.number().int().min(0).max(2000),
  /** The code it had before it was made different from its repeats. */
  was: z.string().max(100).optional(),
});
export type SongSlide = z.infer<typeof SongSlide>;
