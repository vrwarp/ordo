import {
  firstText,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  type Presentation,
  type Slide,
  type SlideObject,
  strapText,
} from '@ordo/domain';
import type { InsertAt } from './ops/insert.ts';

/*
 * Where an insert lands and what it does to a slide's stage text (design-editor-tools §2.5, §4.5). Pure.
 */

/** A rectangle on screen (a DOMRect's fields). */
export interface ScreenRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** The nudge off an equal object, and how many nudges at most. */
export const INSERT_NUDGE = 24;
const MAX_NUDGES = 40;

const fin = (v: number, d: number) => (Number.isFinite(v) ? v : d);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const SLIDE_CENTRE: InsertAt = { cx: LOGICAL_WIDTH / 2, cy: LOGICAL_HEIGHT / 2 };

/**
 * The centre, in slide units, of the part of the slide in view: `slide` is the slide's rectangle on screen
 * (zoomed: larger than the pane; scrolled: moved), `pane` the visible pane. No overlap, or a degenerate
 * rectangle: the slide's centre.
 */
export function visibleCentre(slide: ScreenRect, pane: ScreenRect): InsertAt {
  const sw = fin(slide.width, 0);
  const sh = fin(slide.height, 0);
  if (sw <= 0 || sh <= 0) return SLIDE_CENTRE;
  const l = Math.max(fin(slide.left, 0), fin(pane.left, 0));
  const t = Math.max(fin(slide.top, 0), fin(pane.top, 0));
  const r = Math.min(fin(slide.left, 0) + sw, fin(pane.left, 0) + fin(pane.width, 0));
  const b = Math.min(fin(slide.top, 0) + sh, fin(pane.top, 0) + fin(pane.height, 0));
  if (r <= l || b <= t) return SLIDE_CENTRE;
  const scale = sw / LOGICAL_WIDTH;
  return {
    cx: Math.round(clamp(((l + r) / 2 - slide.left) / scale, 0, LOGICAL_WIDTH)),
    cy: Math.round(clamp(((t + b) / 2 - slide.top) * (LOGICAL_HEIGHT / sh), 0, LOGICAL_HEIGHT)),
  };
}

/** Two objects are of one kind for the nudge: same type and, for shapes, same legacy shape and table. */
const kindOf = (o: SlideObject) =>
  o.type === 'shape' ? `shape:${o.shape}:${o.table ? 't' : ''}${o.chart ? 'c' : ''}` : o.type;

/**
 * `o` with its box centred on `at` (kept on the slide when it fits), nudged 24 px down-right while an object of
 * its kind already sits exactly there (bounded).
 */
export function placeAtCentre<T extends SlideObject>(
  o: T,
  at: InsertAt,
  existing: readonly SlideObject[],
): T {
  const w = clamp(fin(o.box.w, 1), 1, LOGICAL_WIDTH);
  const h = clamp(fin(o.box.h, 1), 1, LOGICAL_HEIGHT);
  const cx = fin(at.cx, SLIDE_CENTRE.cx);
  const cy = fin(at.cy, SLIDE_CENTRE.cy);
  const fit = (x: number, y: number) => ({
    x: Math.round(clamp(x, 0, LOGICAL_WIDTH - w)),
    y: Math.round(clamp(y, 0, LOGICAL_HEIGHT - h)),
  });
  let { x, y } = fit(cx - w / 2, cy - h / 2);
  const kind = kindOf(o);
  const same = existing.filter((e) => e && e.id !== o.id && kindOf(e) === kind);
  for (let i = 0; i < MAX_NUDGES && same.some((e) => e.box.x === x && e.box.y === y); i++) {
    const next = fit(x + INSERT_NUDGE, y + INSERT_NUDGE);
    if (next.x === x && next.y === y) break;
    x = next.x;
    y = next.y;
  }
  return { ...o, box: { ...o.box, x, y, w, h } };
}

/**
 * A song slide whose lyric box is the fallback (no `lyricObjectId`: the first text box) gets that box pinned,
 * so that an inserted text box never becomes the lyric box, the stage text or the strap (§4.5, Q14). Any other
 * slide is returned as is.
 */
export function pinLyricBox(p: Pick<Presentation, 'kind'>, slide: Slide): Slide {
  if (p.kind !== 'song' || slide.lyricObjectId) return slide;
  const first = slide.objects.find((o) => o.type === 'text');
  return first ? { ...slide, lyricObjectId: first.id } : slide;
}

/** Whether adding text changes what stage or the lower third shows (`firstText`, `strapText`). */
export function stageTextChanges(before: Slide, after: Slide): boolean {
  return firstText(before) !== firstText(after) || strapText(before) !== strapText(after);
}
