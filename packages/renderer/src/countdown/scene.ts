import type { GeneratedSpec } from '@ordo/domain';
import type { Ctx, Glyph, GlyphSet, Slot } from './draw.ts';

/** One numeral's place in a picture: what stands in it, what stood there before, and how far the change is (0 to 1). */
export type FrameSlot = { ch: string; was: string; age: number; x: number; w: number };

/**
 * One moment of a countdown, all a scene draws from. The same moment of the same timer is the same picture on every
 * screen, so one that starts late, skips pictures or restarts is right at its next one.
 */
export type Frame = {
  /** The share of the time that is gone, 0 to 1. */
  p: number;
  /** The whole length, seconds. */
  total: number;
  /** Seconds left, rounded up, and how much of the last one is gone (0 to 1). */
  sec: number;
  part: number;
  /** Milliseconds since zero; 0 before. */
  since: number;
  /** Seconds, for what drifts by itself. */
  t: number;
  seed: number;
  /** One picture for a slide list or an export: nothing is remembered for the next. */
  still: boolean;
  /** The numerals: their size, the left edge and width of them all, and their foot. */
  px: number;
  x0: number;
  width: number;
  base: number;
  slots: FrameSlot[];
  /** Each numeral and the left edge it stands at. */
  placed: { glyph: Glyph; x0: number }[];
  /** How far the numerals have gone after zero, for the scenes that say so (`Scene.gone`). */
  gone: number;
  glyph(ch: string): Glyph;
};

/** Calls `draw` for each numeral, its box moved and scaled to its place; a changing one is drawn twice, each in part. */
export type PutNumerals = (g: Ctx, draw: (g: Ctx, glyph: Glyph, slot: Slot) => void) => void;

export type Scene = {
  /** The numerals: a face of `GLYPHS`, or drawn ones. */
  face?: string;
  glyphs?: GlyphSet;
  /** The width of a numeral's place and of a colon's, in numeral heights of 1 (a numeral is 0.71 high). */
  cell: number;
  colon: number;
  /** The most of the picture's height a numeral takes; `wide` the most of its width all of them take. */
  size?: number;
  wide?: number;
  /** An exact size, for numerals that must fit a grid. */
  px?: number;
  /** Where they stand: their middle, their foot (both shares of the height), or the foot in pixels. */
  cy?: number;
  foot?: number;
  base?: number;
  /** How long one numeral takes to become the next, ms. */
  change: number;
  /** A generated background (design/32) under the scene, and its light at a share of the time. */
  sky?: Omit<GeneratedSpec, 'v' | 'sun' | 'x'>;
  light?(p: number): { sun: number; level: number };
  back?(g: Ctx, f: Frame): void;
  /** Draws picture and numerals. A scene has this or `digit`. */
  front?(g: Ctx, f: Frame, put: PutNumerals): void;
  /** Draws one numeral once; the picture of it is kept while it stands. `draw` below 1: only so far (`drawn`). */
  digit?(g: Ctx, glyph: Glyph, ch: string, id: number, drawn: number): void;
  /** `digit` draws the numeral stroke by stroke in place of a fade. */
  drawn?: boolean;
  gone?(since: number): number;
  over?(g: Ctx, f: Frame): void;
};
