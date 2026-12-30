/** Transitions and builds. */
import { z } from 'zod';
import { Id } from './primitives.ts';

export const TRANSITION_STYLES = [
  'black',
  'wipe',
  'split',
  'circle',
  'diamond',
  'wedge',
  'wheel',
  'blinds',
  'strips',
  'dissolve',
  'push',
  'cover',
  'uncover',
  'cube',
  'gallery',
  'flip',
] as const;
export type TransitionStyleName = (typeof TRANSITION_STYLES)[number];

/**
 * `dir`: the side the new slide comes from (for `uncover`, the side the old one leaves by; for the turns, the side
 * the new slide turns in from); `out` or `in` for the ones that open or close about a centre (`split` sideways, or up
 * and down with `u`); for `blinds`, `l` upright strips, `u` level ones.
 */
export const TransitionStyle = z.object({
  name: z.enum(TRANSITION_STYLES),
  dir: z.enum(['l', 'r', 'u', 'd', 'in', 'out']).optional().catch(undefined),
});
export type TransitionStyle = z.infer<typeof TransitionStyle>;

export const Transition = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('cut') }),
  z.object({
    kind: z.literal('crossfade'),
    ms: z.number().min(0).max(10000),
    /** How one slide gives way to the next (design/36); absent: a crossfade. A build without it crossfades. */
    style: TransitionStyle.optional().catch(undefined),
  }),
]);
export type Transition = z.infer<typeof Transition>;

/** What an effect of a slide's build does to its target (design/36). Unknown: a fade. */
export const BUILD_EFFECTS = [
  'appear',
  'fade',
  'wipe',
  'split',
  'circle',
  'blinds',
  'dissolve',
  'float',
  'fly',
  'zoom',
  'peek',
  'spin',
] as const;
export type BuildEffectName = (typeof BUILD_EFFECTS)[number];

/** One thing that comes, goes or turns while a slide is up (design/36), in playing order. */
export const BuildEffect = z.object({
  start: z.enum(['click', 'with', 'after']).catch('click'),
  delayMs: z.number().min(0).max(600_000).optional().catch(undefined),
  ms: z.number().min(0).max(600_000).catch(500),
  /** Absent: a click that shows nothing (a file's effect ordo cannot draw keeps its click). */
  target: z
    .object({
      objectId: Id,
      /** First and last line of a text (`TextObject.paras`), when not the whole of it. */
      paras: z.tuple([z.number().int().min(0), z.number().int().min(0)]).optional(),
    })
    .optional(),
  effect: z.enum(BUILD_EFFECTS).catch('fade'),
  /** Where it comes from, or goes to; `in` and `out` for the ones about a centre. */
  dir: z.enum(['l', 'r', 'u', 'd', 'in', 'out']).optional().catch(undefined),
  /** The target leaves. */
  out: z.boolean().optional().catch(undefined),
  /** `spin`: how far, clockwise; negative the other way. */
  turnDeg: z.number().min(-36_000).max(36_000).optional().catch(undefined),
});
export type BuildEffect = z.infer<typeof BuildEffect>;
