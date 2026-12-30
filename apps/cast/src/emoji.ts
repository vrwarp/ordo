import type { Slide } from '@ordo/domain';

/**
 * A keycap, what is an emoji by itself, and what is one by what follows it or comes before it. A plain ✝ or © is text, and
 * stays with the fonts.
 */
const EMOJI =
  /[0-9#*]\ufe0f?\u20e3|\p{Emoji_Presentation}|\p{Extended_Pictographic}\ufe0f|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier})|\u200d\p{Extended_Pictographic}|[\u{e0020}-\u{e007f}]/gu;

/** The characters a font needs for the emoji on a slide, each once. */
export function emojiOf(slide: Slide): string {
  const found = JSON.stringify(slide).match(EMOJI);
  return found ? [...new Set(`${found.join('')}\u200d\ufe0f`)].sort().join('') : '';
}
