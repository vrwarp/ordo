import type { Rgba, Shadow, TextStyle } from '@ordo/domain';

/*
 * The values the slide editor, the theme editor and the text style editor share, so the same word means the same
 * outline, shadow or box in each of them.
 */

/** The shadow of "Soft shadow" (and of "Outline + shadow"), in every place that offers it. */
export const CARD_SHADOW: Shadow = { dx: 0, dy: 4, blur: 12, color: { r: 0, g: 0, b: 0, a: 0.7 } };
/** The outline of "Outline" (and of "Outline + shadow"), in every place that offers it. */
export const CARD_OUTLINE: { width: number; color: Rgba } = { width: 4, color: { r: 0, g: 0, b: 0, a: 1 } };
/** The box of "Boxed", and the one a text box or a theme gets when its box colour is first set. */
export const CARD_BOX: { color: Rgba; radius: number } = { color: { r: 0, g: 0, b: 0, a: 0.55 }, radius: 12 };

/*
 * The range of each text property, one for the slide editor, the theme editor and the text style editor: a value
 * set in one fits the control of the other. A stored value outside its range (an import) is shown as it is.
 */
export const TEXT_SIZE = { min: 8, max: 400, step: 4 } as const;
export const LINE_HEIGHT = { min: 0.8, max: 2.5, step: 0.05, default: 1.2 } as const;
export const LETTER_SPACING = { min: -2, max: 12, step: 0.5 } as const;
export const OUTLINE_WIDTH = { min: 0, max: 40, step: 0.5 } as const;
/** From this weight on a text counts as bold (a semi-bold face included). */
export const BOLD_FROM = 600;
export const isBold = (s: Pick<TextStyle, 'fontWeight'>): boolean => s.fontWeight >= BOLD_FROM;
