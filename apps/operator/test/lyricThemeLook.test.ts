/**
 * Deepen round 1 (W, design-editor-tools §3.1 "Themed lyric box", §4.5): a Text look on a themed lyric box follows
 * the theme rules. W writes `paint` (Gold, Sky, Fill) and `glow` (Glow row, Halo) on the lyric box and marks them
 * as overrides; the theme re-applies every field it owns, and removes `outline`, `shadow` and `fill` it does not
 * set unless overridden, but it left `paint` and `glow` alone. So "Reset slide to theme" put the theme's colour
 * back and kept a Gold gradient and a glow on screen (the canvas paints the gradient over the colour; stage and
 * lower thirds drew the theme's colour): the slide did not look reset. With WORDART_EDIT_ON on the theme now
 * removes `paint` and `glow` too unless overridden; off (injected) the theme behaves as 0.14.0. Red first.
 */
import { DEFAULT_THEME, Slide as SlideSchema, type Slide, type TextObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { applyThemeToSlide, resetSlideToTheme } from '../src/views/editor/ops.ts';
import { applyLook } from '../src/views/editor/textLooks.ts';

const lyric = (over: Partial<TextObject['style']>): Slide =>
  SlideSchema.parse({
    id: 's1',
    lyricObjectId: 'l',
    overrides: ['style.paint', 'style.color', 'style.glow', 'style.outline', 'style.shadow', 'style.fill'],
    objects: [
      {
        id: 'l',
        type: 'text',
        box: DEFAULT_THEME.lyricBox,
        text: 'Amazing grace',
        style: { ...DEFAULT_THEME.text, ...over },
        opacity: 1,
      },
    ],
  });
const styleOf = (s: Slide) => (s.objects[0] as TextObject).style;

describe('a Text look on a themed lyric box', () => {
  const gold = applyLook(
    { ...DEFAULT_THEME.text, glow: { radius: 18, color: { r: 0, g: 0, b: 0, a: 0.8 } } },
    'gold',
  );
  it('overridden: the theme keeps the look', () => {
    const s = applyThemeToSlide(lyric(gold), DEFAULT_THEME);
    expect(styleOf(s).paint).toEqual(gold.paint);
    expect(styleOf(s).glow).toEqual(gold.glow);
  });
  it('reset to theme: no gradient, no glow left behind the theme colour', () => {
    const s = resetSlideToTheme(lyric(gold), DEFAULT_THEME);
    expect(styleOf(s).color).toEqual(DEFAULT_THEME.text.color);
    expect('paint' in styleOf(s)).toBe(false);
    expect('glow' in styleOf(s)).toBe(false);
  });
  it('with W off (injected) the theme is 0.14.0: paint and glow untouched', () => {
    const s = resetSlideToTheme(lyric(gold), DEFAULT_THEME, { wordart: false });
    expect(styleOf(s).paint).toEqual(gold.paint);
    expect(styleOf(s).glow).toEqual(gold.glow);
  });
});
