/**
 * The miter limit of a text outline with `join: 'miter'` (ProPresenter's): a corner's tip reaches at most this × the
 * outline's width. CoreGraphics' own limit is 10, which grows long spikes on the sharp corners of M, W, w and 4
 * ("horns", a known complaint about ProPresenter). At 2 every corner of 60° or more stays pointed and a sharper one
 * is cut flat. The renderer strokes with it, and the bounds and the pre-render plan reach by it.
 */
export const TEXT_MITER_LIMIT = 2;

const mitred = (style: unknown): boolean =>
  (style as { outline?: { join?: unknown } | null } | null | undefined)?.outline?.join === 'miter';
const anyMitred = (runs: unknown): boolean => Array.isArray(runs) && runs.some(mitred);

/**
 * Whether object `o` draws text with a mitred outline: a text's style or one of its runs, or a table's base or one of
 * its run styles. The picture key (`prerender.ts` `drawnPart`) carries `textMiter` for it, so a picture drawn at
 * another limit never matches.
 */
export function mitredText(o: Record<string, unknown>): boolean {
  if (o.type === 'text') return mitred(o.style) || anyMitred(o.runs);
  const t = o.type === 'shape' ? (o.table as { base?: unknown; runStyles?: unknown } | undefined) : undefined;
  return !!t && (mitred(t.base) || anyMitred(t.runStyles));
}
