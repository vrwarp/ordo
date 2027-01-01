import { dressedSlide, drawnMediaIds, type Media, type Presentation, type Slide } from '@ordo/domain';
import { shownBackground } from '@ordo/domain';
import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import { stillHash } from '../../services/thumbs.ts';
import { imageFor, pictureSettled } from './canvas/images.ts';

/**
 * What keeps a slide change on the editor's canvas free of flicker: a picture takes at least a few frames to arrive,
 * and the canvas drew the slide without it meanwhile (a gray box, or black for a background). The slides around the
 * open one are read ahead (`useReadAhead`); for one that is not there yet the slide before stays on the screen until
 * it is (`usePictureHold`).
 */

type MediaOf = (id: string) => Media | undefined;

/** Whether nothing `slide` draws over `backgroundMediaId` is still to arrive. */
export function picturesSettled(
  slide: Pick<Slide, 'objects' | 'imported' | 'pptx'>,
  backgroundMediaId: string | undefined,
  media: MediaOf,
): boolean {
  return pictureHashes(slide, backgroundMediaId, media).every(pictureSettled);
}

/** The files `slide` draws over `backgroundMediaId`: those of media the library does not have are left out. */
export function pictureHashes(
  slide: Pick<Slide, 'objects' | 'imported' | 'pptx'>,
  backgroundMediaId: string | undefined,
  media: MediaOf,
): string[] {
  const ids = drawnMediaIds(slide);
  if (backgroundMediaId) ids.unshift(backgroundMediaId);
  return ids.map((id) => stillHash(media(id))).filter((h) => h !== undefined);
}

/** The slides read ahead of `slideId`: the next two, then the one before (most go forward). */
export function slidesNear(p: Pick<Presentation, 'sections'>, slideId: string): Slide[] {
  const all = p.sections.flatMap((s) => s.slides);
  const at = all.findIndex((s) => s.id === slideId);
  return at < 0 ? [] : [all[at + 1], all[at + 2], all[at - 1]].filter((s) => s !== undefined);
}

/** How long a slide is open before those around it are read: not for each one passed by. */
const READ_AHEAD_MS = 50;

/** Reads the pictures of the slides around the open one. */
export function useReadAhead(p: Presentation | undefined, slideId: string | undefined, media: MediaOf): void {
  useEffect(() => {
    if (!p || !slideId) return;
    const t = setTimeout(() => {
      for (const s of slidesNear(p, slideId)) {
        const bg = shownBackground(p, s);
        for (const h of pictureHashes(dressedSlide(p, s), bg, media)) imageFor(h);
      }
    }, READ_AHEAD_MS);
    return () => clearTimeout(t);
  }, [p, slideId, media]);
}

/** The longest the slide before is kept: past this the new one shows, with a gray box for what is still to come. */
const HOLD_MAX_MS = 500;

/**
 * Keeps what the stage shows on `cover`, a canvas over it, from a slide change until the new slide's pictures are
 * `ready`. `layers`: the stage's canvases, bottom first.
 */
export function usePictureHold(
  cover: RefObject<HTMLCanvasElement | null>,
  slideId: string,
  ready: boolean,
  layers: () => readonly HTMLCanvasElement[],
): void {
  const shown = useRef<string | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef(layers);
  latest.current = layers;
  // A layout effect: Konva draws in the next animation frame, so its canvases still have the slide before.
  useLayoutEffect(() => {
    const changed = shown.current !== undefined && shown.current !== slideId;
    shown.current = slideId;
    const el = cover.current;
    if (!el) return;
    const release = () => {
      clearTimeout(timer.current);
      timer.current = undefined;
      el.style.display = 'none';
      // Its memory is given back.
      el.width = el.height = 0;
    };
    if (ready) {
      if (timer.current === undefined) return;
      // Asked for after Konva's own frame of this commit, so the pictures are drawn when it goes.
      const frame = requestAnimationFrame(release);
      return () => cancelAnimationFrame(frame);
    }
    // Slide after slide passed by: the first one's hold and its time go on.
    if (!changed || timer.current !== undefined) return;
    const from = latest.current();
    const ctx = from[0]?.width ? el.getContext('2d') : null;
    if (!ctx) return;
    el.width = from[0]!.width;
    el.height = from[0]!.height;
    for (const c of from) if (c.width && c.height) ctx.drawImage(c, 0, 0);
    el.style.display = 'block';
    timer.current = setTimeout(release, HOLD_MAX_MS);
  }, [cover, slideId, ready]);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      timer.current = undefined;
    },
    [],
  );
}
