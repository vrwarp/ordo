import { LOGICAL_HEIGHT, LOGICAL_WIDTH } from '@ordo/domain';

/** The deck's area in the 1920x1080 frame (`Presentation.source.native.slideRect`). */
export type SlideRect = { x: number; y: number; w: number; h: number };

/** Logical px within which a slide rect counts as the whole frame. */
export const FULL_TOLERANCE = 0.5;

/**
 * The deck's area kept inside the frame, or undefined when there is none to show: no rect, a degenerate
 * or non-finite one, or one that covers the whole 1920x1080 frame (a 16:9 deck).
 */
export function deckArea(r: SlideRect | undefined): SlideRect | undefined {
  if (!r) return undefined;
  const ok = [r.x, r.y, r.w, r.h].every((v) => typeof v === 'number' && Number.isFinite(v));
  if (!ok) return undefined;
  const x = Math.max(0, Math.min(LOGICAL_WIDTH, r.x));
  const y = Math.max(0, Math.min(LOGICAL_HEIGHT, r.y));
  const w = Math.max(0, Math.min(LOGICAL_WIDTH, r.x + r.w) - x);
  const h = Math.max(0, Math.min(LOGICAL_HEIGHT, r.y + r.h) - y);
  if (w < 1 || h < 1) return undefined;
  const full =
    x <= FULL_TOLERANCE &&
    y <= FULL_TOLERANCE &&
    w >= LOGICAL_WIDTH - FULL_TOLERANCE * 2 &&
    h >= LOGICAL_HEIGHT - FULL_TOLERANCE * 2;
  return full ? undefined : { x, y, w, h };
}
