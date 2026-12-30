/** The Transformer's handles, for a mouse and for a finger. */
import type Konva from 'konva';
import { shiftsIntoView } from '../touchGeometry.ts';

export const CORNER_ANCHORS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
export const ALL_ANCHORS = [...CORNER_ANCHORS, 'top-center', 'middle-left', 'middle-right', 'bottom-center'];

/** Transformer anchors under a finger: what can be touched, px on screen (the stroke's reach comes on top). */
export const TOUCH_ANCHOR = 30;
/** What is drawn of them: a dot, so the handles do not hide the words of a small box. */
const TOUCH_DOT = 12;
/** The rotate handle sits further out under a finger so it is not confused with the top-centre anchor. */
export const TOUCH_ROTATE_OFFSET = 64;
export const ROTATE_OFFSET = 50;
/**
 * Draws a resize anchor that the canvas's edge would clip inside it (`shiftsIntoView`). Only its offset
 * changes: Konva resizes from the anchor's position, which stays on the box's own corner or side.
 */
export function anchorInView(anchor: Konva.Rect): void {
  const t = anchor.getParent() as Konva.Transformer | null;
  const stage = t?.getStage();
  const at = ALL_ANCHORS.findIndex((name) => anchor.hasName(name));
  if (!t || !stage || at < 0) return;
  // With nothing selected Konva parks the frame far off the canvas: its handles stay there.
  if (!t.nodes().length) return;
  const shown = t.enabledAnchors();
  if (!shown.includes(ALL_ANCHORS[at]!)) return;
  const [w, h] = [t.width(), t.height()];
  const rad = (t.rotation() * Math.PI) / 180;
  const [cos, sin] = [Math.cos(rad), Math.sin(rad)];
  const points = shown.map((name) => {
    const x = name.includes('left') ? 0 : name.includes('right') ? w : w / 2;
    const y = name.includes('top') ? 0 : name.includes('bottom') ? h : h / 2;
    return { x: t.x() + x * cos - y * sin, y: t.y() + x * sin + y * cos };
  });
  const half = t.anchorSize() / 2;
  const shifts = shiftsIntoView(points, { w: stage.width(), h: stage.height() }, half + 1, 10);
  const { x, y } = shifts[shown.indexOf(ALL_ANCHORS[at]!)]!;
  // The shift is on screen; the offset is in the anchor's own frame, turned with the box.
  anchor.offset({ x: half - (x * cos + y * sin), y: half - (y * cos - x * sin) });
}
export function touchAnchor(anchor: Konva.Rect): void {
  anchorInView(anchor);
  anchor.hitStrokeWidth(18);
  anchor.hitFunc((ctx, shape) => {
    ctx.beginPath();
    // Round: a square's corner would reach over the first cell of a small table.
    ctx.arc(shape.width() / 2, shape.height() / 2, shape.width() / 2, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fillStrokeShape(shape);
  });
  anchor.sceneFunc((ctx, shape) => {
    ctx.beginPath();
    ctx.arc(shape.width() / 2, shape.height() / 2, TOUCH_DOT / 2, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fillStrokeShape(shape);
  });
}
