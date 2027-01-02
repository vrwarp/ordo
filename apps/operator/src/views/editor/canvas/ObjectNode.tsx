/** One object of the slide on the canvas. */
import { type Box, type Media, type SlideObject, isPictureFrame } from '@ordo/domain';
import { drawImageFit, drawObject, objectReach } from '@ordo/renderer';
import { STACK_BLUR_SIGMA } from '@ordo/renderer/effects.ts';
import type Konva from 'konva';
import { useLayoutEffect, useRef, useState } from 'react';
import { Shape } from '../konva.ts';
import { stillHash } from '../../../services/thumbs.ts';
import { hasOwnPoints, lineHit, traceLine } from '../lineCurve.ts';
import { inNodeFrame } from '../effects.ts';
import { EFFECTS_EDIT_ON, useEditorTools } from '../editorTools.ts';
import { type CanvasTextSelection, openChartGrid, selectCell } from '../editorStore.ts';
import { editQr, qrEditable } from '../qrEdit.ts';
import { isLocked } from '../ops/group.ts';
import { flatWhileEditing } from '../textRaster.ts';
import { alignCacheRect } from '../wholeDraw.ts';
import { noteWholeDraw } from '../wholeState.ts';
import { drawLockBadge, drawPlayBadge } from './badges.tsx';
import { imageFor, loadDrawerOf, readGeomOf } from './images.ts';
import { canvasPresses, cellAt, editTargetOf, isTable } from './tables.ts';
import { getMeasureCtx, hitTestObjectOffset, resizedText, textCanvas, unstretch } from './text.ts';
import { local, turnedContext } from './turn.ts';

/**
 * Live slide-space bounding box of a single Konva node during an in-progress drag or transform (before
 * `dragEnd` / `transformEnd` commits to the store), used so DOM overlays (table rails, floating bar, touch
 * tools) move and resize in lockstep with the Konva node.
 */
export function liveNodeBox(
  o: SlideObject,
  drawnH: number,
  node: { x: number; y: number; scaleX: number; scaleY: number; rotation: number },
): Box {
  const b = o.box;
  const sx = node.scaleX;
  const sy = node.scaleY;
  const x0 = node.x - (b.w / 2) * sx;
  const x1 = node.x + (b.w / 2) * sx;
  const y0 = node.y - (b.h / 2) * sy;
  const y1 = node.y + (drawnH - b.h / 2) * sy;
  return {
    x: Math.min(x0, x1),
    y: Math.min(y0, y1),
    w: Math.max(8, b.w * Math.abs(sx)),
    h: Math.max(8, drawnH * Math.abs(sy)),
    rotation: isTable(o) ? (b.rotation ?? 0) : node.rotation,
  };
}

/** A press this long (ms) on a group member under a finger selects that member alone (Alt-click by touch). */
export const LONG_PRESS_MS = 500;

/**
 * A picture without its inner shadow and reflection, for `objectReach` (which does not know these two B5 fields and
 * answers "unknown" for them): the inner shadow lies inside the box, and the reflection is added by `withReflection`
 * (deepen E: such a picture is cached, and drawn whole when the slide's budget draws its copy).
 */
function withoutPictureFx(o: SlideObject): SlideObject {
  if (o.type !== 'image' || (!('innerShadow' in o) && !('reflection' in o))) return o;
  const { innerShadow: _i, reflection: _r, ...rest } = o;
  return rest as SlideObject;
}

/**
 * `r` (box space, unturned) united with what a picture's reflection draws: the box mirrored about its bottom edge
 * (its top edge when flipped upside down), `dist` past it, `endPos` of its height, grown by the blur's reach, as
 * geom/cost.ts `effectArea` sizes the reflection's layer.
 */
function withReflection<R extends { x: number; y: number; w: number; h: number }>(r: R, o: SlideObject): R {
  if (o.type !== 'image' || !o.reflection) return r;
  const f = (v: unknown, hi: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.abs(v)) : 0;
  const w = Math.abs(o.box.w);
  const h = Math.abs(o.box.h);
  const reach = 3 * f(o.reflection.blur, 500) * STACK_BLUR_SIGMA + 4;
  const len = f(o.reflection.dist, 500) + f(o.reflection.endPos, 1) * h + reach;
  const [y0, y1] = o.flipV ? [-len, 0] : [h, h + len];
  const x0 = Math.min(r.x, -reach);
  const x1 = Math.max(r.x + r.w, w + reach);
  const top = Math.min(r.y, y0);
  const bottom = Math.max(r.y + r.h, y1);
  return { ...r, x: x0, y: top, w: x1 - x0, h: bottom - top };
}

/** The canvas's handlers for one object node: selection, drags and transforms of the whole selection. */
export type NodeHandlers = {
  press: (o: SlideObject, e: Konva.KonvaEventObject<Event>, kind: 'pointer' | 'mouse' | 'tap') => void;
  pressMove: (e: Konva.KonvaEventObject<Event>) => void;
  pressEnd: (e?: Konva.KonvaEventObject<Event>) => void;
  dragStart: (o: SlideObject, e: Konva.KonvaEventObject<DragEvent>) => void;
  dragMove: (o: SlideObject, e: Konva.KonvaEventObject<DragEvent>, others: Box[]) => void;
  dragEnd: (o: SlideObject, e: Konva.KonvaEventObject<DragEvent>) => void;
  transformEnd: (o: SlideObject, e: Konva.KonvaEventObject<Event>) => void;
};

/**
 * Device px a cached node may hold (its scene canvas): a node larger than this at the canvas's density is
 * drawn live instead (a full-slide shape at a large zoom on a 2x screen).
 */
export const NODE_CACHE_MAX_PX = 8_000_000;

/**
 * The rectangle a non-text object's node is cached over (Konva `cache()`, node-local logical px: the box at
 * the origin, unrotated, as its `sceneFunc` draws it): what its drawer can reach (`objectReach`: effects,
 * strokes, arrowheads, a geometry past its box) united with its hit area, a little margin for antialiasing.
 * Undefined when it is not to be cached: text (its raster is cached already, `textCanvas`), an object whose
 * reach the renderer does not know (fields it does not bound: it is drawn live, never clipped), or one past
 * `NODE_CACHE_MAX_PX` at `density`. `hitHeight` is the hit area's (a table's drawn height, `drawnHeight`).
 */
export function nodeCacheRect(
  o: SlideObject,
  drawAs: SlideObject | undefined,
  density: number,
  ctx?: Parameters<typeof objectReach>[0],
  hitHeight: number = o.box.h,
  effects: boolean = EFFECTS_EDIT_ON,
): { x: number; y: number; width: number; height: number } | undefined {
  if (o.type === 'text' || !(density > 0)) return undefined;
  const measure = ctx ?? (typeof document === 'undefined' ? undefined : getMeasureCtx());
  if (!measure) return undefined;
  const d = drawAs ?? o;
  const local = { ...d, box: { ...d.box, x: 0, y: 0, rotation: 0 } } as SlideObject;
  let r: ReturnType<typeof objectReach>;
  try {
    r = objectReach(measure, effects ? withoutPictureFx(local) : local, density);
  } catch {
    return undefined;
  }
  if (!r) return undefined;
  if (effects) r = withReflection(r, local);
  const w = o.box.w;
  const h = Math.max(hitHeight, 12);
  const x0 = Math.floor(Math.min(r.x, 0) - 2);
  const y0 = Math.floor(Math.min(r.y, 0) - 2);
  const x1 = Math.ceil(Math.max(r.x + r.w, w) + 2);
  const y1 = Math.ceil(Math.max(r.y + r.h, h) + 2);
  const width = x1 - x0;
  const height = y1 - y0;
  if (!(width > 0 && height > 0) || !Number.isFinite(width + height + x0 + y0)) return undefined;
  if (width * height * density * density > NODE_CACHE_MAX_PX) return undefined;
  return { x: x0, y: y0, width, height };
}

/** How long a node rests after its last change before it is cached again (a burst of changes draws it live). */
export const CACHE_SETTLE_MS = 250;

/**
 * Whether a node changed at `now` is in a burst of changes (the one before less than `CACHE_SETTLE_MS` ago): it is then
 * drawn live instead of cached again (ObjectNode). The first change after a rest caches it as before.
 */
export function nodeInBurst(lastChange: number, now: number): boolean {
  return lastChange > 0 && now - lastChange < CACHE_SETTLE_MS;
}

/**
 * The pointer from the slide's top left corner, in screen px over `scale`. The Stage is larger than the slide (the
 * work area around it) and offset by it; Konva's own pointer position is from the Stage's corner.
 */
export function pointerOnSlide(
  stage: Konva.Stage | null | undefined,
  scale: number,
): { x: number; y: number } | undefined {
  const p = stage?.getPointerPosition();
  return p ? { x: (p.x - stage!.x()) / scale, y: (p.y - stage!.y()) / scale } : undefined;
}

export function ObjectNode(props: {
  o: SlideObject;
  media: (id: string) => Media | undefined;
  others: Box[];
  tick: number;
  /** Device px per logical px on screen: the stage scale × devicePixelRatio. */
  density: number;
  /** Logical-to-screen scale (size.w / 1920), for converting stage pointer coordinates. */
  scale: number;
  /**
   * What the slide's drawing budget draws instead (`slideBudget`), as the outputs draw it; undefined where the
   * object is drawn whole (`useWholeDraw`, wholeDraw.ts).
   */
  drawAs?: SlideObject;
  /**
   * Device px per logical px the node is cached at: the canvas's `density`, but for a node drawn whole the
   * one it was drawn at, until its turn comes to draw it again at a new zoom (W8), so a resize does not draw
   * every whole object in one commit.
   */
  cacheDensity: number;
  /** The node is drawn whole: its cache is timed (`noteWholeDraw`). */
  whole: boolean;
  /** The height it is drawn at (`drawnHeight`: a table's grown rows): its hit area and Transformer frame. */
  height: number;
  readOnly: boolean;
  selected?: boolean;
  coarse?: boolean;
  /** The lock badge's size in slide px (constant on screen). */
  badge: number;
  on: NodeHandlers;
  onEditText?: () => void;
  onPickPicture?: (objectId: string) => void;
  /** Two presses on a shape or on its words: whether it is typed in now. */
  onTypeIn?: (o: SlideObject, e: Konva.KonvaEventObject<Event>, touch: boolean) => boolean;
  onStartInlineEdit?: (id: string, range?: CanvasTextSelection, cell?: number) => void;
  isEditingInline?: boolean;
  /** The slide's plain background: a press on it is a press beside everything. */
  still?: boolean;
  /** 0.18 ES1: the slide's backdrop while a press on it starts a box select: not dragged itself. */
  marqueeFrom?: boolean;
  /**
   * Follow-up 0.17.0 item 1 (`BG_FIXED_ON`): a fixed background (`objectHit` 'empty'), no hit target: the node does
   * not listen (Konva runs none of its handlers and it is not in the hit graph) and is not draggable, so a press on it
   * reaches the `bg` rect under it (`pressEmpty`), and the cursor stays the arrow.
   */
  fixed?: boolean;
  /**
   * Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`): a user-locked object, or a member of a group with one (`heldIds`):
   * selectable, but not dragged.
   */
  held?: boolean;
  /** A resize scales its words with its box (a whole group's), instead of wrapping them again in it. */
  scalesText?: boolean;
  registerNode: (id: string, n: Konva.Shape | null) => void;
  /**
   * close-016 ed2-rebuild (`EDIT_LAYER_ON` only): told after a commit that changed what the node draws (its object,
   * what it draws instead, its cache or its density), so a snapshot of it is not used (editLayerDraw.ts).
   */
  onDrawn?: (id: string) => void;
}) {
  const { o, tick, on } = props;
  const b = o.box;
  const node = useRef<Konva.Shape | null>(null);
  // A turned object's shadow as its node's cache draws it (`inNodeFrame`; with E's switch off, 0.14.0's drawing).
  const fx = useEditorTools().effects;
  const fo = fx ? inNodeFrame(o) : o;
  const fd = fx && props.drawAs ? inNodeFrame(props.drawAs) : props.drawAs;
  // A non-text object is drawn once into a cached bitmap at the canvas's density, so a redraw of the objects
  // layer (a keystroke in a text box, a drag) copies it instead of drawing it again (a gradient, a blurred
  // shadow, a table, a decoration); it is drawn again only when it, its picture or geometry file, the fonts
  // or the density change (design/15 "Canvas drawing"). The density is `cacheDensity` (the scale and the badge's
  // size are read when it is drawn: both follow the density, so one dependency stands for the three).
  // While the object changes frame after frame (typing in a chart's grid, a slider dragged), each new cache
  // allocated its canvases again and drew its hit canvas again (§4.10, d2-UX: about 4 ms a frame for a chart): in such
  // a burst the node is drawn live, and cached again once it has rested `CACHE_SETTLE_MS` (the `settled` turn).
  const line = o.type === 'shape' && hasOwnPoints(o) ? o : undefined;
  const changedAt = useRef(0);
  const [settled, setSettled] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: tick and media change what sceneFunc draws; `settled` caches after a burst
  useLayoutEffect(() => {
    const n = node.current;
    if (!n) return;
    const reach = nodeCacheRect(fo, fd, props.cacheDensity, undefined, props.height, fx);
    // A line is pressed further out than it is drawn.
    const out = reach && line ? Math.ceil(lineHit(line, props.scale, !!props.coarse) / 2) : 0;
    const rect = reach && {
      x: reach.x - out,
      y: reach.y - out,
      width: reach.width + 2 * out,
      height: reach.height + 2 * out,
    };
    if (!rect) {
      if (n.isCached()) n.clearCache();
      return;
    }
    const now = performance.now();
    const hot = !props.whole && nodeInBurst(changedAt.current, now);
    changedAt.current = now;
    if (hot) {
      if (n.isCached()) n.clearCache();
      const t = setTimeout(() => setSettled((k) => k + 1), CACHE_SETTLE_MS);
      return () => clearTimeout(t);
    }
    const from = props.whole ? performance.now() : 0;
    // Over the rectangle with its corner on the device pixel grid, so the copy onto the layer is not resampled.
    n.cache({
      ...alignCacheRect(rect, b, props.cacheDensity),
      pixelRatio: props.cacheDensity,
      hitCanvasPixelRatio: Math.min(1, props.scale),
    });
    if (props.whole) noteWholeDraw(o.id, performance.now() - from);
  }, [fo, fd, props.cacheDensity, props.media, props.height, tick, settled]);
  const { onDrawn } = props;
  // biome-ignore lint/correctness/useExhaustiveDependencies: every input sceneFunc and the cache above read
  useLayoutEffect(() => {
    onDrawn?.(o.id);
  }, [
    o,
    props.drawAs,
    props.density,
    props.cacheDensity,
    props.badge,
    props.isEditingInline,
    props.media,
    props.height,
    tick,
    settled,
    onDrawn,
  ]);
  return (
    <Shape
      ref={(n) => {
        node.current = n;
        props.registerNode(o.id, n);
      }}
      x={b.x + b.w / 2}
      y={b.y + b.h / 2}
      width={b.w}
      // The drawn height (a table's rows grow with their text): the Transformer's frame. The pivot stays the
      // box's centre, where every drawer turns the object.
      height={props.height}
      offsetX={b.w / 2}
      offsetY={b.h / 2}
      rotation={b.rotation ?? 0}
      draggable={
        !props.readOnly && !props.isEditingInline && !props.marqueeFrom && !props.fixed && !props.held
      }
      listening={!props.fixed && !props.still}
      perfectDrawEnabled={false}
      sceneFunc={(context, shape) => {
        const ctx = context._context as CanvasRenderingContext2D;
        readGeomOf(o);
        loadDrawerOf(o);
        // Into the node's cache (unturned: the canvas turns the bitmap) the shadow is turned back; drawn live (no
        // cache rect: an effect whose reach the renderer does not bound) the context is turned already and the
        // drawers cast it on the slide's axes themselves.
        const cached = !turnedContext(ctx, b.rotation ?? 0);
        const so = cached ? fo : o;
        const d = (cached ? fd : props.drawAs) ?? so;
        if (o.type === 'text') {
          // B3 WordArt: a warped text is drawn flat while its words are edited (the caret follows the flat layout).
          const flat = flatWhileEditing(o, !!props.isEditingInline);
          const [sx, sy] = props.scalesText ? [1, 1] : [shape.scaleX(), shape.scaleY()];
          const t = textCanvas(resizedText(flat, sx, sy), tick, props.density, !!props.isEditingInline);
          ctx.save();
          unstretch(ctx, sx, sy);
          ctx.drawImage(
            t.canvas,
            -t.margins.l,
            -t.margins.t,
            t.canvas.width / t.density,
            t.canvas.height / t.density,
          );
          ctx.restore();
        } else if (o.type === 'image') {
          const img = imageFor(stillHash(props.media(o.mediaId)));
          // Flips and the mask as every drawer applies them (design/27 §3.1); what the slide's drawing budget
          // draws instead when it is past the budget (`drawAs`).
          if (img)
            drawImageFit(
              ctx,
              img,
              local(b),
              1,
              o.fit,
              o.opacity,
              o.radius,
              o.crop,
              undefined,
              d.type === 'image' ? d : so.type === 'image' ? so : o,
            );
          else {
            ctx.fillStyle = '#333';
            ctx.fillRect(0, 0, b.w, b.h);
          }
          if (o.play) drawPlayBadge(ctx, b.w, b.h);
        } else drawObject(ctx, { ...d, box: local(b) }, 1);
        if (o.locked) drawLockBadge(ctx, b.w, Math.min(props.badge, Math.abs(b.w) / 2, Math.abs(b.h) / 2));
      }}
      hitFunc={(context, shape) => {
        const ctx = context._context as CanvasRenderingContext2D;
        ctx.beginPath();
        // A line where it runs, and what its box lies over is under the pointer beside it.
        if (line && traceLine(ctx, line)) {
          ctx.lineWidth = lineHit(line, props.scale, !!props.coarse);
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.strokeStyle = shape.colorKey;
          ctx.stroke();
          return;
        }
        context.beginPath();
        context.rect(0, 0, b.w, Math.max(props.height, 12));
        context.closePath();
        context.fillStrokeShape(shape);
      }}
      onMouseDown={(e) => on.press(o, e, 'mouse')}
      onPointerDown={(e) => on.press(o, e, 'pointer')}
      onTap={(e) => on.press(o, e, 'tap')}
      onPointerMove={on.pressMove}
      onPointerUp={on.pressEnd}
      onPointerCancel={on.pressEnd}
      onDblClick={(e) => {
        e.cancelBubble = true;
        // Two clicks on the canvas, not one on each side of a press on the panel (doublePress.ts).
        if (!canvasPresses.isDouble()) return;
        if (!props.readOnly && isPictureFrame(o)) props.onPickPicture?.(o.id);
        if (props.onTypeIn?.(o, e, !!props.coarse)) return;
        if (!props.readOnly && o.type === 'text' && !props.coarse && props.selected) {
          const pos = pointerOnSlide(e.target.getStage(), props.scale);
          const idx = pos ? hitTestObjectOffset(o, pos.x, pos.y) : o.text.length;
          props.onStartInlineEdit?.(o.id, { start: idx, end: idx, caret: idx });
        }
        // A chart's data, the one thing there is to type into it.
        if (!props.readOnly && isEditableChart(o) && !props.coarse && props.selected) openChartGrid(o.id);
        if (!props.readOnly && qrEditable(o) && props.selected) editQr(o.id);
        // A table's cell: double-click edits it, the caret where the click landed (design/15 "Table editing").
        if (!props.readOnly && isTable(o) && !isLocked(o) && !props.coarse && props.selected) {
          const pos = pointerOnSlide(e.target.getStage(), props.scale);
          const x = pos ? pos.x : Number.NaN;
          const y = pos ? pos.y : Number.NaN;
          const cell = cellAt(o, x, y);
          const t = cell >= 0 ? editTargetOf([o], o.id, cell) : undefined;
          if (t) {
            const idx = hitTestObjectOffset(t.view, x, y);
            props.onStartInlineEdit?.(o.id, { start: idx, end: idx, caret: idx }, cell);
          }
        }
      }}
      onDblTap={(e) => {
        e.cancelBubble = true;
        if (!canvasPresses.isDouble()) return;
        if (props.onTypeIn?.(o, e, true)) return;
        // A table: the cell under the finger is the one its panel edits.
        if (isTable(o)) {
          const pos = pointerOnSlide(e.target.getStage(), props.scale);
          const cell = pos ? cellAt(o, pos.x, pos.y) : -1;
          if (cell >= 0) selectCell(o.id, cell);
        }
        if (!props.readOnly && isEditableChart(o)) openChartGrid(o.id);
        else if (!props.readOnly && qrEditable(o)) editQr(o.id);
        else props.onEditText?.();
      }}
      onDragStart={(e) => on.dragStart(o, e)}
      onDragMove={(e) => on.dragMove(o, e, props.others)}
      onDragEnd={(e) => on.dragEnd(o, e)}
      onTransformEnd={(e) => on.transformEnd(o, e)}
    />
  );
}

const isEditableChart = (o: SlideObject): boolean => o.type === 'shape' && !!o.chart && !isLocked(o);
