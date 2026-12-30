import type { Presentation } from '@ordo/domain';
import type { FlatEntry } from '../../components/sortableMath.ts';
import { slideUnits } from './ops/deckSongs.ts';

/** The presentation's sections, each header followed by its slides: what a slide moves through. */
export function flatSlides(p: Presentation): FlatEntry[] {
  return p.sections.flatMap((sec): FlatEntry[] => [
    { kind: 'section', id: sec.id },
    ...sec.slides.map((s) => ({ kind: 'slide', id: s.id }) as const),
  ]);
}

export type FlatUnit =
  | { kind: 'section'; id: string }
  | { kind: 'slide'; id: string; slideIds: readonly string[]; part?: string };

/**
 * The presentation's sections, each header followed by its movable slide units: a single slide, or every slide of
 * one song stanza (`song.part`) locked together.
 */
export function flatSlideUnits(p: Presentation): FlatUnit[] {
  return p.sections.flatMap((sec): FlatUnit[] => [
    { kind: 'section', id: sec.id },
    ...slideUnits(sec.slides).map((u) => ({
      kind: 'slide' as const,
      id: u.id,
      slideIds: u.slides.map((s) => s.id),
      ...(u.part ? { part: u.part } : {}),
    })),
  ]);
}
