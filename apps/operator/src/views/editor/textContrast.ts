import {
  type ImageObject,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  type Presentation,
  type Rgba,
  type Slide,
  type TextStyle,
} from '@ordo/domain';
import { contrastNeeded, inks, worstOver } from '../../lib/contrast.ts';
import { CARD_OUTLINE } from '../../lib/textValues.ts';
import type { InsertBackground } from './ops/insert.ts';
import { slideBackground } from './ops/slides.ts';
import { insertBackground } from './ops/insertBackground.ts';

export { contrastNeeded, type ContrastVerdict, textContrast } from '../../lib/contrast.ts';

/**
 * The outline that "Fix" gives hard-to-read text: the black one where the text reads against it, else (dark text) a
 * white one. Text of both kinds gets the one its worst colour reads better against.
 */
export function readableOutline(
  s: TextStyle,
  runColors: readonly (Rgba | null | undefined)[] = [],
): NonNullable<TextStyle['outline']> {
  const fg = inks(s, runColors);
  const white = { r: 255, g: 255, b: 255, a: 1 };
  const onBlack = fg.length ? worstOver(fg, [CARD_OUTLINE.color]) : Infinity;
  return onBlack >= contrastNeeded(s) || onBlack >= worstOver(fg, [white])
    ? CARD_OUTLINE
    : { ...CARD_OUTLINE, color: white };
}

/** A picture under the text, as the contrast hint samples it: its media, where it is drawn and how it fits. */
export interface MediaUnder {
  readonly id: string;
  readonly fit: 'contain' | 'cover' | 'stretch';
  readonly box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

const FULL = { x: 0, y: 0, w: LOGICAL_WIDTH, h: LOGICAL_HEIGHT };
const boxOf = (o: ImageObject) => ({ x: o.box.x, y: o.box.y, w: o.box.w, h: o.box.h });
const coversSlide = (o: ImageObject) =>
  o.box.x <= 0 && o.box.y <= 0 && o.box.x + o.box.w >= LOGICAL_WIDTH && o.box.y + o.box.h >= LOGICAL_HEIGHT;

/**
 * The slide's background as the contrast hint reads it (the same rule as the inserts, `insertBackground`), and for
 * a picture or video the media to sample: an imported slide picture (stretched over the slide), else the topmost
 * picture covering the slide, else the background picture object (in its box), else the slide's or the
 * presentation's background media (cover).
 */
export function contrastBackground(p: Presentation, s: Slide): { bg: InsertBackground; media?: MediaUnder } {
  const bg = insertBackground(p, s);
  if (bg.kind !== 'media') return { bg };
  if (s.imported?.imageMediaId)
    return { bg, media: { id: s.imported.imageMediaId, fit: 'stretch', box: FULL } };
  const objects = Array.isArray(s.objects) ? s.objects.slice(0, 1000) : [];
  const cover = [...objects]
    .reverse()
    .find((o): o is ImageObject => o.type === 'image' && o.origin?.role !== 'bg' && coversSlide(o));
  if (cover) return { bg, media: { id: cover.mediaId, fit: cover.fit, box: boxOf(cover) } };
  const sb = slideBackground(p, s);
  if (sb?.from === 'object') {
    const o = objects.find((x): x is ImageObject => x.id === sb.objectId && x.type === 'image');
    if (o) return { bg, media: { id: o.mediaId, fit: o.fit, box: boxOf(o) } };
  }
  if (sb) return { bg, media: { id: sb.mediaId, fit: 'cover', box: FULL } };
  return { bg };
}
