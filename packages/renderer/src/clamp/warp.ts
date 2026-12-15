import { TEXT_WARPS, TextWarp } from '@ordo/domain';

/**
 * The presets with two adjust values (`adj1`, `adj2`); every other of the 40 has one (`adj`). The geometry table
 * (`geom/textwarps.gen.ts`, 17 kB) says the same (`warpAdjustNames`, pinned by `warp.test.ts`), but it loads only
 * with the warp painter (`text/warp.ts`); the clamp runs on every draw, so it keeps its own eight names.
 */
const TWO_ADJ: ReadonlySet<string> = new Set([
  'textArchDownPour',
  'textArchUpPour',
  'textButtonPour',
  'textCirclePour',
  'textDoubleWave1',
  'textWave1',
  'textWave2',
  'textWave4',
]);
const ONE: readonly string[] = ['adj'];
const TWO: readonly string[] = ['adj1', 'adj2'];

/** A preset's own adjust value names; undefined for a name that is not one of the 40. */
export function warpAdjNames(preset: string): readonly string[] | undefined {
  if (!(TEXT_WARPS as readonly string[]).includes(preset)) return undefined;
  return TWO_ADJ.has(preset) ? TWO : ONE;
}

/**
 * `TextObject.warp` for drawing (design/27 M9, B3 WordArt): re-validated against the schema (an unknown preset is
 * textPlain, a value past ±21,600,000 or more than 4 pairs is no warp), then only the preset's own adjust names
 * (`warpAdjNames`), the first of each; an empty list is dropped. Undefined for anything else: the text draws
 * unwarped. Never throws.
 */
export function clampWarp(v: unknown): TextWarp | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  // zod can throw on a hostile value (an object whose `length` has no usable valueOf): the legacy drawing.
  try {
    const r = TextWarp.safeParse(v);
    if (!r.success) return undefined;
    const { preset, adj } = r.data;
    const names = warpAdjNames(preset) ?? [];
    const kept: [string, number][] = [];
    for (const [n, value] of adj ?? [])
      if (names.includes(n) && Number.isFinite(value) && !kept.some(([k]) => k === n)) kept.push([n, value]);
    return kept.length ? { preset, adj: kept } : { preset };
  } catch {
    return undefined;
  }
}
