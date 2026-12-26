import type { Presentation } from '@ordo/domain';
import type { FlatEntry } from '../../components/sortableMath.ts';

/** The presentation's sections, each header followed by its slides: what a slide moves through. */
export function flatSlides(p: Presentation): FlatEntry[] {
  return p.sections.flatMap((sec): FlatEntry[] => [
    { kind: 'section', id: sec.id },
    ...sec.slides.map((s) => ({ kind: 'slide', id: s.id }) as const),
  ]);
}
