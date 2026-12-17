import type { ShapeObject, SlideObject } from '@ordo/domain';
import type Konva from 'konva';
import { useEffect, useMemo, useRef } from 'react';
import { Group, Shape } from 'react-konva';
import { useCoarsePointer } from '../../components/pointer.ts';
import { change, useEditor } from './editorStore.ts';
import { useEditorTools } from './editorTools.ts';
import { createFrameWriter, onLockEngage } from './lockedWrite.ts';
import { updateObject } from './ops.ts';
import { isLocked } from './ops/group.ts';
import { withAdjPairs } from './ops/shapes.ts';
import { handleTitle } from './shapeAdjLabels.ts';
import { dragHandle, effectiveAdj, type ShapeHandle, shapeHandles, shownHandles } from './shapeHandles.ts';

/*
 * Track S (design-editor-tools §3.2 "Canvas adjust handles"): yellow diamonds on a single selected, unlocked
 * preset shape, never while live. Drawn 14 px; the hit area is 44 px under a finger and 20 px with a mouse.
 * Hidden when the box is under 120 px on screen or a handle meets a resize anchor (the panel's sliders cover
 * those). A drag solves the adjust values (`dragHandle`) and writes them once per frame with one undo key
 * (`geom:${id}:adj`), through the lock read at write time; the lock engaging ends the drag without a write.
 * Inside the canvas's scaled object layer, in the shape's own frame (its rotation and flips), so a handle's
 * position is box-local.
 */

const DRAWN_PX = 14;
const HIT_FINE_PX = 20;
const HIT_COARSE_PX = 44;
/** The Transformer's anchors: about 10 px with a mouse, 30 px under a finger (SlideCanvas `touchAnchor`). */
const ANCHOR_FINE_PX = 10;
const ANCHOR_COARSE_PX = 30;

export function AdjustHandles(props: { objects: readonly SlideObject[]; scale: number; readOnly: boolean }) {
  const tools = useEditorTools();
  const ids = useEditor((s) => s.objectIds);
  const id = useEditor((s) => s.objectId);
  const editing = useEditor((s) => s.inlineEditingId);
  const o = props.objects.find((x): x is ShapeObject => x.id === id && x.type === 'shape');
  const on =
    tools.shapes &&
    !props.readOnly &&
    ids.length === 1 &&
    !editing &&
    !!o?.geom?.preset &&
    !o.table &&
    !o.chart &&
    !o.decor &&
    !isLocked(o);
  if (!on || !o) return null;
  return <HandleFrame o={o} scale={props.scale} />;
}

function HandleFrame({ o, scale }: { o: ShapeObject; scale: number }) {
  const coarse = useCoarsePointer();
  const slideId = useEditor((s) => s.slideId) ?? '';
  const group = useRef<Konva.Group>(null);
  const b = o.box;
  const w = Math.abs(b.w);
  const h = Math.abs(b.h);
  const preset = o.geom!.preset!;
  const pairs = effectiveAdj(o.geom);
  const hit = coarse ? HIT_COARSE_PX : HIT_FINE_PX;
  const shown = shownHandles(
    shapeHandles(preset, w, h, pairs),
    w,
    h,
    scale,
    hit,
    coarse ? ANCHOR_COARSE_PX : ANCHOR_FINE_PX,
  );
  // The pairs a drag starts from (a drag's writes do not move its start).
  const latest = useRef(pairs);
  latest.current = pairs;
  const writer = useMemo(
    () =>
      createFrameWriter<[string, number][]>((next) =>
        change(
          (p) => updateObject(p, slideId, o.id, (x) => (x.type === 'shape' ? withAdjPairs(x, next) : x)),
          `geom:${o.id}:adj`,
        ),
      ),
    [slideId, o.id],
  );
  useEffect(() => () => writer.dispose(), [writer]);
  // The lock engaging ends a drag where it is: no write (the writer drops what is pending).
  useEffect(
    () =>
      onLockEngage(() => {
        for (const n of group.current?.find('.adjust-handle') ?? []) if (n.isDragging()) n.stopDrag();
      }),
    [],
  );
  const title = (hd: ShapeHandle) =>
    handleTitle(
      preset,
      hd.refs.map((r) => r.name),
    );
  const setTitle = (t: string) => {
    const c = group.current?.getStage()?.container();
    if (c) c.title = t;
  };
  const d = DRAWN_PX / 2 / scale;
  const hr = hit / 2 / scale;
  return (
    <Group
      ref={group}
      name="adjust-handles"
      x={b.x + b.w / 2}
      y={b.y + b.h / 2}
      offsetX={b.w / 2}
      offsetY={b.h / 2}
      rotation={b.rotation ?? 0}
      scaleX={o.flipH ? -1 : 1}
      scaleY={o.flipV ? -1 : 1}
    >
      {shown.map((hd) => (
        <Shape
          key={hd.index}
          name="adjust-handle"
          x={hd.x}
          y={hd.y}
          draggable
          data-title={title(hd)}
          sceneFunc={(ctx, shape) => {
            ctx.beginPath();
            ctx.moveTo(0, -d);
            ctx.lineTo(d, 0);
            ctx.lineTo(0, d);
            ctx.lineTo(-d, 0);
            ctx.closePath();
            ctx.fillStrokeShape(shape);
          }}
          hitFunc={(ctx, shape) => {
            ctx.beginPath();
            ctx.rect(-hr, -hr, hr * 2, hr * 2);
            ctx.closePath();
            ctx.fillStrokeShape(shape);
          }}
          fill="#facc15"
          stroke="#1f2937"
          strokeWidth={1.2 / scale}
          onMouseEnter={() => setTitle(title(hd))}
          onMouseLeave={() => setTitle('')}
          onDragMove={(e) => {
            e.cancelBubble = true;
            const n = e.target;
            const next = dragHandle(preset, w, h, latest.current, hd.index, { x: n.x(), y: n.y() });
            writer.push(next);
          }}
          onDragEnd={(e) => {
            e.cancelBubble = true;
            writer.flush();
            // Back where the solved values put it (the next render moves it there).
            e.target.position({ x: hd.x, y: hd.y });
          }}
          onDragStart={(e) => {
            e.cancelBubble = true;
          }}
          onMouseDown={(e) => {
            e.cancelBubble = true;
          }}
          onTouchStart={(e) => {
            e.cancelBubble = true;
          }}
        />
      ))}
    </Group>
  );
}
