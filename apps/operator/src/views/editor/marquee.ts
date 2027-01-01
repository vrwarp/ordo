import { type Box, isBackdrop, type SlideObject } from '@ordo/domain';
import type { EditorTools018 } from './editorTools018.ts';
import { marqueeSelection, type Selection, type SlideRect } from './ops/group.ts';
import { fixedBackground, userLockOf } from './ops/userLock.ts';

/*
 * Box select on the canvas (0.18 ES1, `MARQUEE_ON`): a press on empty space (the Stage or its `bg` rect) starts
 * a drag; past the threshold it draws a dashed box; the release selects what lies wholly inside
 * (`marqueeSelection`). A press and release without moving clears the selection, as 0.15.0's press does. A second
 * finger (pinch) or Escape cancels. The canvas never scrolls (`.canvasbox` is `overflow: hidden; touch-action:
 * none`), so a one-finger drag from empty space has nothing to clash with on an iPad.
 */

/** How far a mouse drag goes before it is a box select (stage px). */
export const MARQUEE_MOUSE_PX = 4;
/** Under a finger: the same as a long press's move tolerance (`pressMove`). */
export const MARQUEE_TOUCH_PX = 10;

/** A box select in progress: where it started and where the pointer is, in stage px. */
export type MarqueeDrag = {
  start: { x: number; y: number };
  now: { x: number; y: number };
  touch: boolean;
  shift: boolean;
};

/**
 * What the canvas does with an object under the pointer:
 * - `'empty'`: a fixed background (follow-up 0.17.0 item 1, `BG_FIXED_ON`, `fixedBackground`) is no hit target: its
 *   node does not listen, so a press on it is a press on empty space (`pressEmpty`: a click clears, a drag box-selects,
 *   a long press or Alt-click selects nothing) and the cursor stays the arrow;
 * - `'backdrop'`: with `MARQUEE_ON`, any other slide backdrop shape (`isBackdrop`: 0.16.1, or one unlocked with
 *   OBJECT_LOCK_ON) starts a box select and, without a drag, selects itself;
 * - `'locked'`: with `MARQUEE_ON` and `OBJECT_LOCK_ON`, a Lock (`'all'`; not Lock position only) cannot be dragged, so a
 *   drag from it starts a box select as from empty space; a press without a drag selects it, so it can be unlocked;
 * - `'object'`: everything else, pressed, dragged and selected as an object.
 */
export function objectHit(
  o: SlideObject,
  tools: Pick<EditorTools018, 'marquee' | 'bgFixed' | 'objectLock'>,
): 'empty' | 'backdrop' | 'locked' | 'object' {
  if (fixedBackground(o, tools)) return 'empty';
  if (tools.marquee && userLockOf(o, tools) === 'all') return 'locked';
  return tools.marquee && isBackdrop(o) ? 'backdrop' : 'object';
}

/** What a press on the canvas's empty space does. */
export function backgroundPress(
  marquee: boolean,
  st: { inlineEditing: boolean; touches: number },
): 'marquee' | 'clear' {
  if (!marquee || st.inlineEditing || st.touches > 1) return 'clear';
  return 'marquee';
}

/** The box in slide units once the drag passed its threshold; `undefined` before. */
export function marqueeBox(d: MarqueeDrag, scale: number): SlideRect | undefined {
  const moved = Math.hypot(d.now.x - d.start.x, d.now.y - d.start.y);
  if (moved <= (d.touch ? MARQUEE_TOUCH_PX : MARQUEE_MOUSE_PX)) return undefined;
  const s = scale > 0 ? scale : 1;
  return { x0: d.start.x / s, y0: d.start.y / s, x1: d.now.x / s, y1: d.now.y / s };
}

/** The dashed box drawn while dragging, as a Konva Rect's attributes in slide units. */
export function marqueeRectAttrs(r: SlideRect): { x: number; y: number; width: number; height: number } {
  return {
    x: Math.min(r.x0, r.x1),
    y: Math.min(r.y0, r.y1),
    width: Math.abs(r.x1 - r.x0),
    height: Math.abs(r.y1 - r.y0),
  };
}

/**
 * The release: `{ select }` with the new selection (`undefined` clears it) when the drag was a box select, or
 * `'clear'` for a press without a drag (0.15.0's press on empty space), or `'keep'` for a Shift press without a
 * drag (nothing is taken away by a Shift click on empty space).
 */
export function marqueeRelease(
  objects: readonly SlideObject[],
  d: MarqueeDrag,
  scale: number,
  current: { ids: readonly string[]; primary?: string },
  boxOf?: (o: SlideObject) => Box,
  touching = false,
): { select: Selection | undefined } | 'clear' | 'keep' {
  const r = marqueeBox(d, scale);
  if (!r) return d.shift ? 'keep' : 'clear';
  return { select: marqueeSelection(objects, r, current, { add: d.shift, boxOf, touching }) };
}
