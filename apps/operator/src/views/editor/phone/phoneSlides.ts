import type { Slide } from '@ordo/domain';
import { capOf, useSession } from '../../../state/session.ts';
import { toast } from '../../../state/toasts.ts';
import { duplicateSlides } from '../slidePicks.ts';

/*
 * What a phone may do with a slide as a whole. The hub takes no change to the sound, the timing or the
 * PowerPoint data of a slide from a phone (apps/hub/src/capfields.ts), so nothing here may make one: Done would be refused.
 */

/** A copy as a phone may make it: its words, pictures and look; what plays or runs by itself stays with the first. */
export function plainCopy(s: Slide): Slide {
  const { audio: _a, durationMs: _d, pptx: _p, prerender: _r, draw: _w, ...rest } = s;
  return rest;
}

const PICTURE = 'This slide shows a picture of its PowerPoint slide. Duplicate it on a computer.';

/** Duplicate from a phone: refused with a word where the copy would not be the slide. */
export function duplicateOnPhone(s: Slide): void {
  const phone = capOf(useSession.getState().me) !== 'full';
  const picture = s.pptx?.show === 'picture' || s.pptx?.class === 'picture';
  if (phone && picture) toast(PICTURE, 'warn');
  else duplicateSlides([s.id], phone ? plainCopy : undefined);
}
