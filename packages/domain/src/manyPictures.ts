import { animates } from './build.ts';
import { slideContent } from './content.ts';
import { drawsOver } from './dressed.ts';
import { type EasyOptions, easyPlan, PICTURE_COUNTS, planRecord } from './prerender.ts';
import type { Presentation, Slide } from './schemas.ts';

/*
 * Slides with more pictures than a screen draws at once (`PICTURE_COUNTS.pictures`, design/29 §1.14): which of them
 * the editor lets a person make, and which get a pre-render record at a save. The live clamp stays as it is. Such a
 * slide is drawn from its picture, and until there is one (or when there never is) in two parts: the topmost
 * pictures at once, those below them as one underlay frame that fades in (`splitFrame`, design/14). What can be
 * neither is refused here. Pure; the editor and the hub share it.
 */

/** The switch: off, the editor stops at `PICTURE_COUNTS.pictures` and a save gives no slide a first record. */
export const MANY_PICTURES_ON = true;

/**
 * The most different pictures the editor puts on a slide. Not a memory bound: past the live count pictures are
 * decoded one at a time (the underlay frame, the bake) or 16 at a time (thumbnails). It bounds the time a screen
 * takes to make the part below when it has no picture of the slide, and the files it must have for it.
 */
export const SLIDE_PICTURES_MAX = 50;

/** Distinct pictures the slide draws as objects, the live clamp's count. */
export function pictureCount(slide: Pick<Slide, 'objects'> & Partial<Slide>): number {
  const ids = new Set<string>();
  for (const o of slideContent(slide as Slide).objects) if (o.type === 'image') ids.add(o.mediaId);
  return ids.size;
}

/**
 * Why a slide may not hold the pictures it has:
 * - `pictures`: the switch is off; `many`: more than `SLIDE_PICTURES_MAX`;
 * - `effects`: something on it comes, goes or moves. Past the live count a screen shows such a slide complete at
 *   once (`planFrame`), so its effects would not play;
 * - `video`: more than a live draw holds lie on or over a video that plays in the slide. The underlay frame is only
 *   what lies below the video, so a screen without the slide's picture would leave the topmost out;
 * - `plan`: `easyPlan` gives it no picture (its live part would not fit one live draw).
 */
export type PicturesRefusal = 'pictures' | 'many' | 'effects' | 'video' | 'plan';

/** Whether every screen shows all of `slide` (as it is drawn, `dressedSlide`), with its picture or without: else why not. */
export function picturesRefusal(
  slide: Slide,
  opts: EasyOptions = {},
  on: boolean = MANY_PICTURES_ON,
): PicturesRefusal | undefined {
  const count = pictureCount(slide);
  if (count <= PICTURE_COUNTS.pictures) return undefined;
  if (!on) return 'pictures';
  if (count > SLIDE_PICTURES_MAX) return 'many';
  if (animates(slide)) return 'effects';
  const { objects } = slideContent(slide);
  const playing = objects.findIndex((o) => o.type === 'image' && !!o.play);
  if (playing >= 0 && pictureCount({ objects: objects.slice(playing) }) > PICTURE_COUNTS.pictures)
    return 'video';
  return easyPlan(slide, opts).eligible ? undefined : 'plan';
}

/**
 * The deck with a pre-render record on each slide past the live count of pictures that has none (the editor plans no
 * records: before this only an import gave one), so that a desktop makes its picture. Not one the deck draws more on
 * (a layout's objects, a slide number): a picture is made of the slide as it is stored, and `dressing` leaves such a
 * slide as it is, so it would lose them. One that has a record of this kind and is drawn on since loses the record.
 * Those are drawn by the screens themselves. The same deck when nothing changes; never throws.
 */
export function planPictures(
  p: Presentation,
  opts: EasyOptions,
  on: boolean = MANY_PICTURES_ON,
): Presentation {
  if (!on) return p;
  try {
    let changed = false;
    const sections = p.sections.map((sec) => {
      let mine = false;
      const slides = sec.slides.map((s) => {
        if (pictureCount(s) <= PICTURE_COUNTS.pictures) return s;
        const pre = s.prerender;
        const over = drawsOver(p, s);
        let next = s;
        if (!pre) next = over ? s : planRecord(s, opts);
        else if (over === 'more' && !pre.file && !pre.uses && pre.why.every((w) => w === 'count')) {
          const { prerender: _, ...rest } = s;
          next = rest;
        }
        if (next !== s) mine = true;
        return next;
      });
      if (!mine) return sec;
      changed = true;
      return { ...sec, slides };
    });
    return changed ? { ...p, sections } : p;
  } catch {
    return p;
  }
}
