import type { Section, Slide } from '@ordo/domain';
import { capOf, useSession } from '../../../state/session.ts';
import { toast } from '../../../state/toasts.ts';
import { duplicateSlides } from '../slidePicks.ts';

/*
 * What a phone may do with a slide as a whole. The hub takes no change to the lighting, the sound, the timing or the
 * PowerPoint data of a slide from a phone (apps/hub/src/capfields.ts), so nothing here may make one: Done would be refused.
 */

export const SENDS_LIGHTING = 'This slide sends lighting cues. Change it on a computer.';
export const SECTION_LIGHTING = 'This section sends lighting cues. Change it on a computer.';

const capped = () => capOf(useSession.getState().me) !== 'full';
export const lit = (s: Slide): boolean => !!s.midi || !!s.midiCues?.length;

/** Why a slide is not copied, joined with another or deleted here. */
export const slideStays = (s: Slide): string | undefined => (capped() && lit(s) ? SENDS_LIGHTING : undefined);

export const sectionStays = (sec: Section): string | undefined =>
  capped() && (sec.midi || sec.slides.some(lit)) ? SECTION_LIGHTING : undefined;

/** A copy as a phone may make it: its words, pictures and look; what plays or runs by itself stays with the first. */
export function plainCopy(s: Slide): Slide {
  const {
    midi: _m,
    midiCues: _c,
    onShow: _o,
    audio: _a,
    durationMs: _d,
    pptx: _p,
    prerender: _r,
    draw: _w,
    ...rest
  } = s;
  return rest;
}

const PICTURE = 'This slide shows a picture of its PowerPoint slide. Duplicate it on a computer.';

/** Duplicate from a phone: refused with a word where the copy would not be the slide. */
export function duplicateOnPhone(s: Slide): void {
  const phone = capped();
  const picture = s.pptx?.show === 'picture' || s.pptx?.class === 'picture';
  const why = slideStays(s) ?? (phone && picture ? PICTURE : undefined);
  if (why) toast(why, 'warn');
  else duplicateSlides([s.id], phone ? plainCopy : undefined);
}
