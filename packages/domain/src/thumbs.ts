import { canonicalJson } from './palette.ts';
import { fontFaces, PRERENDER_VERSION, slideFamilies } from './prerender.ts';
import type { Slide } from './schemas.ts';
import { sha256Text } from './sha256.ts';

/** Part of every key: raise it when a thumbnail's size, quality or what is drawn on it changes. */
export const THUMB_VERSION = 1;

/** What a slide over a background is drawn from. */
export type ThumbSource = {
  /** As it is shown (`dressedSlide`). */
  slide: Slide;
  isSong: boolean;
  /** The file behind the slide. */
  bg?: string;
  /** The file of each picture on it, by media id. */
  images: Readonly<Record<string, string>>;
  fonts: Parameters<typeof fontFaces>[1];
  /** The presentation, when it has fonts of its own. */
  scope?: string;
};

/**
 * A thumbnail's name: a hash of all that decides its pixels, so that it is never out of date, only not there. All of the
 * slide is in it but what is not drawn: more than needed costs a picture, less would show a wrong one.
 */
export function thumbKey(s: ThumbSource): string {
  const { id: _i, notes: _n, hidden: _h, ...drawn } = s.slide as Slide & Record<string, unknown>;
  return sha256Text(
    canonicalJson({
      v: [THUMB_VERSION, PRERENDER_VERSION],
      slide: drawn,
      song: s.isSong,
      bg: s.bg ?? null,
      images: s.images,
      fonts: fontFaces(slideFamilies(s.slide), s.fonts, s.scope),
    }),
  );
}
