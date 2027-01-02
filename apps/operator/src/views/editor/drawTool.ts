import type { ShapeObject, SlideObject } from '@ordo/domain';
import { create } from 'zustand';
import { drawnLine, hasOwnPoints, type Pt } from './lineCurve.ts';

/*
 * Drawing a text box, a shape or a line onto the slide, as Google Slides does: the Text or Line button, or a tile of
 * the Shape or Line gallery, pressed with a mouse arms this tool, and a drag on the canvas (`DrawLayer`) says where it goes. A line, arrow or connector runs
 * from the press to the release; any other shape fills the box between them. A click without a drag puts the shape
 * there at its usual size. Shift: an equal-sided box, or a line in steps of 45 degrees. One drawing a pick: the
 * selector is what the toolbar goes back to.
 */

export interface DrawTool {
  /** What the tile inserts: one shape, or a callout and its words. */
  readonly objects: readonly SlideObject[];
  readonly edit: boolean;
}

/** The toolbar's button a tool is (text box, shape or line). */
export function toolKind(tool: DrawTool | undefined): 'text' | 'shape' | 'line' | undefined {
  const o = tool?.objects[0];
  if (!o) return undefined;
  if (o.type === 'text') return 'text';
  return o.type === 'shape' && hasOwnPoints(o) ? 'line' : 'shape';
}

export const useDraw = create<{ tool?: DrawTool }>(() => ({}));
export const startDraw = (tool: DrawTool): void => useDraw.setState({ tool });
export const stopDraw = (): void => {
  if (useDraw.getState().tool) useDraw.setState({ tool: undefined });
};

/** A drag shorter than this on screen is a click. */
export const DRAW_MIN_PX = 4;

/** `to`, held to the nearest 45 degrees from `from` at the same distance. */
function held(from: Pt, to: Pt): Pt {
  const n = Math.hypot(to.x - from.x, to.y - from.y);
  const a = Math.round(Math.atan2(to.y - from.y, to.x - from.x) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: from.x + n * Math.cos(a), y: from.y + n * Math.sin(a) };
}

/** The tool's objects drawn from `from` to `to` (slide px). */
export function drawn(tool: DrawTool, from: Pt, to: Pt, shift = false): SlideObject[] {
  const first = tool.objects[0];
  if (!first) return [];
  if (tool.objects.length === 1 && first.type === 'shape') {
    const line: ShapeObject | undefined = drawnLine(first, from, shift ? held(from, to) : to);
    if (line) return [line];
  }
  let w = Math.abs(to.x - from.x);
  let h = Math.abs(to.y - from.y);
  if (shift) w = h = Math.max(w, h);
  const x = Math.round(to.x < from.x ? from.x - w : from.x);
  const y = Math.round(to.y < from.y ? from.y - h : from.y);
  w = Math.max(1, Math.round(w));
  h = Math.max(1, Math.round(h));
  // The words of a callout keep their part of its box.
  const b = first.box;
  const kx = w / b.w;
  const ky = h / b.h;
  return tool.objects.map((o) => ({
    ...o,
    box: {
      ...o.box,
      x: x + (o.box.x - b.x) * kx,
      y: y + (o.box.y - b.y) * ky,
      w: Math.max(1, o.box.w * kx),
      h: Math.max(1, o.box.h * ky),
    },
  }));
}
