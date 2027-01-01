import { type Box, LOGICAL_HEIGHT, type Look, type TextStyle } from '@ordo/domain';
import { clampLook } from './clamp.ts';
import type { BannerWords } from './plan.ts';
import { lowerThirdStyle } from './raster.ts';
import { rotatedBounds } from './scene.ts';
import { bandReach, effectReach, OVERHANG_EM, slideReach } from './sprite.ts';
import type { Ctx2D } from './text2d.ts';

/** Logical px between the banner and the words' band. */
const GAP = 12;

/**
 * Where the name banner (the lower-third layer) is drawn. With no `words` up, its usual place, the look's band.
 * With words up, just above that band, so it stays still while slides of one or two lines change; above the words
 * themselves where they run out of the band's top, or where the band is so tall that no banner fits over it. It
 * never leaves the picture: only where the words leave it no room at all does it still cover their top.
 */
export function bannerPlace(
  ctx: Ctx2D,
  text: string,
  rawLook: Look,
  scale: number,
  words?: BannerWords,
): { style: TextStyle; band: Box } {
  const look = clampLook(rawLook);
  const usual = lowerThirdStyle(look);
  const rule = look.layers.slide;
  if (!words || rule.mode !== 'lyricOnly') return usual;
  const style: TextStyle = { ...usual.style, valign: 'bottom' };
  // What a reach (sprite.ts) adds round the text it measures.
  const over = (s: TextStyle) => OVERHANG_EM * s.fontSizePx + effectReach(s);
  const top = Math.min(
    rotatedBounds(rule.band).y,
    rule.nextSlide ? rotatedBounds(rule.nextSlide.band).y : LOGICAL_HEIGHT,
  );
  const up = slideReach(ctx, words.slide, { ...words, scale, look });
  let bottom = top - GAP;
  if (up && up.h > 0) {
    const margin = Math.max(over(rule.style), rule.nextSlide ? over(rule.nextSlide.style) : 0);
    if (up.y < top - margin) bottom = up.y;
    else {
      const need = bandReach(ctx, text, style, { ...usual.band, y: 0, rotation: 0 }, scale);
      if (need && need.h - 2 * over(style) > bottom) bottom = Math.max(bottom, up.y);
    }
  }
  // One line of the smallest size a band shrinks its text to.
  const least = style.fontSizePx * 0.5 * style.lineHeight + 2 * style.padding;
  bottom = Math.min(Math.max(bottom, least), LOGICAL_HEIGHT);
  const h = Math.min(usual.band.h, bottom);
  const band: Box = { ...usual.band, y: bottom - h, h, rotation: 0 };
  // A banner too long for the room it has, even at its smallest: down until its first line is on the picture.
  const drawn = bandReach(ctx, text, style, band, scale);
  const past = drawn ? -(drawn.y + over(style)) : 0;
  if (past > 0) band.y += Math.min(past, LOGICAL_HEIGHT - bottom);
  return { style, band };
}
