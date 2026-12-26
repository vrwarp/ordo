/**
 * Measures of PowerPoint's in an imported text (`TextStyle.pptText`), read off PowerPoint for the web's pictures
 * (docs/design/27 §6). While on:
 * - a raised or lowered run is drawn at two thirds of its size (ordo's other texts, as LibreOffice: 0.58), so a verse
 *   number is as wide as PowerPoint's and the lines break where PowerPoint's do;
 * - a bullet that is a blank (Office's Retrospect theme) keeps its room: the words start after it when it is wider than
 *   the hanging indent;
 * - a small capital is a capital at 80 % of the size (the browser's own: about 70 %, or the font's drawn small capitals);
 * - in a box that shrinks its text, a line is as tall as its own largest letters, not as the paragraph's;
 * - the picture key (`prerender.ts` `drawnPart`) adds `textPpt: 1` to a text with any of them.
 * Off: the drawing and the keys of before.
 */
export const TEXT_PPT_ON = true;

/** The drawn size of a raised or lowered run of an imported text, as a share of the run's. */
export const PPT_RAISED_SCALE = 2 / 3;

/** The size of a small capital of an imported text (a lower-case letter under `caps: 'small'`), as a share of the run's. */
export const PPT_SMALL_CAP_SCALE = 0.8;

/** Whether a bullet is a blank: a space, which draws nothing but takes room. */
export function blankBullet(b: unknown): boolean {
  const char = (b as { char?: unknown } | null | undefined)?.char;
  return typeof char === 'string' && /^[ \u00a0]$/.test(char);
}

type TextLike = {
  style?: unknown;
  runs?: unknown;
  paras?: unknown;
};

/** Whether text object `o` is drawn otherwise with `TEXT_PPT_ON`: an imported one with a shifted run, small capitals, a blank bullet, or sizes that differ in a box that shrinks. */
export function pptMeasured(o: TextLike): boolean {
  if ((o.style as { pptText?: unknown } | undefined)?.pptText !== true) return false;
  const shrinks = (o.style as { autofit?: unknown }).autofit === 'shrink';
  const list = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
  return (
    list(o.runs).some(
      (r) => !!r?.baseline || r?.caps === 'small' || (shrinks && r?.sizeScale !== undefined),
    ) || list(o.paras).some((p) => blankBullet(p?.bullet))
  );
}
