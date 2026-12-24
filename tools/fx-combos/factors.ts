/**
 * The text-effects combination harness's factors (spec-fx H1): every level is a real stored value (`TextStyle`,
 * packages/domain/src/schemas.ts). Text has no reflection field in 0.15.0, so `reflection` has the one level 'none'
 * and run.json records it as not drawable for text (no field is invented).
 */
export const FACTORS = {
  bend: ['none', 'envelope', 'wave', 'path', 'circle', 'affine'],
  spacing: ['0', '+12', '-6', 'mixed'],
  fill: ['none', 'boxed', 'rounded'],
  outline: ['none', '2', '8'],
  glow: ['none', '10'],
  shadow: ['none', 'hard', 'soft'],
  reflection: ['none'],
  look: ['plain', 'boxed', 'outlined', 'glow'],
  vertical: ['horizontal', 'vertical'],
  size: ['24', '96', '200'],
  lines: ['1', '3'],
  font: ['sans', 'serif', 'cjk'],
} as const;

export type Factor = keyof typeof FACTORS;
export type Levels = { [K in Factor]: (typeof FACTORS)[K][number] };
export const FACTOR_NAMES = Object.keys(FACTORS) as Factor[];

/** Factors that are not drawable in 0.15.0 (and 0.16.0) and why (run.json). */
export const NOT_DRAWABLE = {
  reflection: 'not drawable for text: TextStyle has no reflection field',
  vertical:
    'not drawable: no upright painter is registered (the writing engine is M9), so text/paint.ts glyphPainterFor ' +
    'gives an object with `writing` the plain painter and its text is drawn horizontally in every host. The cases keep ' +
    'the stored field (what a hand-made object holds) and their ids; their expectation is horizontal text',
  'vertical x bend':
    'excluded: the product does not draw vertical text bent. The glyph painters are exclusive and the warp painter ' +
    'wins (text/paint.ts glyphPainterFor), so a warped object with upright writing is drawn bent and horizontal: ' +
    'its vertical setting is ignored, not combined',
} as const;

/**
 * Whether two factor levels may appear in one case (the constraints are all pairwise):
 * - a look that owns a field needs that field present (look boxed: a box; outlined: an outline; glow: a glow), so the
 *   case is what a click on the look then a change of the field produces;
 * - vertical text is never bent: the glyph painters are exclusive and the warp painter wins (`glyphPainterFor`,
 *   text/paint.ts), so vertical x bend is not a drawable pair.
 */
export function allowedPair(a: Factor, av: string, b: Factor, bv: string): boolean {
  const [f1, v1, f2, v2] = a < b ? [a, av, b, bv] : [b, bv, a, av];
  if (f1 === 'fill' && f2 === 'look') return !(v2 === 'boxed' && v1 === 'none');
  if (f1 === 'look' && f2 === 'outline') return !(v1 === 'outlined' && v2 === 'none');
  if (f1 === 'glow' && f2 === 'look') return !(v2 === 'glow' && v1 === 'none');
  if (f1 === 'bend' && f2 === 'vertical') return !(v2 === 'vertical' && v1 !== 'none');
  return true;
}
