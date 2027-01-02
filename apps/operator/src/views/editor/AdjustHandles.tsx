import type { ShapeObject, SlideObject } from '@ordo/domain';
import type Konva from 'konva';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Group, Line, Shape } from './konva.ts';
import { useCoarsePointer } from '../../components/pointer.ts';
import { change, useEditor } from './editorStore.ts';
import { useEditorTools } from './editorTools.ts';
import {
  addCurvePoint,
  fromSlide,
  toSlide,
  curvePoints,
  lineEnds,
  MAX_PIECES,
  moveCurvePoint,
  moveLineEnd,
  pieceMiddles,
  type Pt,
  removeCurvePoint,
  withCurve,
} from './lineCurve.ts';
import { snapPoints, snapTo } from './lineSnap.ts';
import { dragLineHandle, LINE_HANDLE_TITLE, type LineHandle, lineHandles } from './lineHandles.ts';
import { createFrameWriter, onLockEngage } from './lockedWrite.ts';
import { hasOpenOutline } from './ObjectShapeFields.tsx';
import { updateObject } from './ops.ts';
import { isLocked } from './ops/group.ts';
import { pairSelected } from './ops/shapeText.ts';
import { withAdjPairs } from './ops/shapes.ts';
import { handleTitle } from './shapeAdjLabels.ts';
import {
  canvasHandles,
  dragHandle,
  effectiveAdj,
  HANDLE_DRAWN_PX,
  handleFrame,
  handleSizes,
} from './shapeHandles.ts';

/*
 * Track S (design-editor-tools §3.2 "Canvas adjust handles"): yellow diamonds on a single selected, unlocked
 * preset shape, never while live. Drawn 14 px; the hit area is 44 px under a finger and 20 px with a mouse.
 * Hidden when the box is too small on screen to hold one (the panel's sliders cover those), and moved aside where a handle
 * would meet a resize anchor. A line, arrow or connector also has handles for its width and its arrowheads'
 * sizes (`lineHandles.ts`), at any box size, and its own points in place of a resize box (`EndHandles`, `CurveHandles`). A drag solves the adjust values (`dragHandle`) and writes them once per frame with one undo key
 * (`geom:${id}:adj`), through the lock read at write time; the lock engaging ends the drag without a write.
 * Inside the canvas's scaled object layer, in the shape's own frame (its rotation and flips), so a handle's
 * position is box-local.
 */

export function AdjustHandles(props: { objects: readonly SlideObject[]; scale: number; readOnly: boolean }) {
  const tools = useEditorTools();
  const ids = useEditor((s) => s.objectIds);
  const id = useEditor((s) => s.objectId);
  const editing = useEditor((s) => s.inlineEditingId);
  // A shape with its words is adjusted as the shape alone is.
  const pair = pairSelected(props.objects, ids);
  const o = props.objects.find(
    (x): x is ShapeObject => x.id === (pair?.shape.id ?? id) && x.type === 'shape',
  );
  const on =
    tools.shapes &&
    !props.readOnly &&
    (ids.length === 1 || !!pair) &&
    !editing &&
    !!o &&
    // Nothing is mounted for a shape without handles: the edit layer's snapshots are of the layer's very children.
    (!!o.geom?.preset || (!!o.stroke && hasOpenOutline(o))) &&
    !o.table &&
    !o.chart &&
    !o.decor &&
    !isLocked(o);
  if (!on || !o) return null;
  return <HandleFrame o={o} scale={props.scale} objects={props.objects} />;
}

function HandleFrame({
  o,
  scale,
  objects,
}: {
  o: ShapeObject;
  scale: number;
  objects: readonly SlideObject[];
}) {
  const coarse = useCoarsePointer();
  const slideId = useEditor((s) => s.slideId) ?? '';
  const group = useRef<Konva.Group>(null);
  const w = Math.abs(o.box.w);
  const h = Math.abs(o.box.h);
  const preset = o.geom?.preset;
  const pairs = effectiveAdj(o.geom);
  const sizes = handleSizes(coarse);
  // A curve is bent by its points, not by its preset's one adjust value.
  const curve = curvePoints(o);
  const ends = lineEnds(o);
  const own = curve ?? ends;
  /** Where the ends of a line take hold (`lineSnap.ts`). */
  const isLine = !!own;
  const points = useMemo(() => (isLine ? snapPoints(objects, o.id) : []), [isLine, objects, o.id]);
  const hold = (p: Pt): Pt | undefined => {
    const q = snapTo(points, toSlide(o, p), scale);
    return q && fromSlide(o, q);
  };
  const shown = curve ? [] : canvasHandles(o, scale, coarse, !own);
  const lines = lineHandles(o, scale, sizes, own ? [...own, ...shown] : shown, !own);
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
  // A line handle's drag: the shape and the handle as they were when it began (each move is counted from there).
  const from = useRef<{ o: ShapeObject; hd: LineHandle }>(undefined);
  const lineWriter = useMemo(
    () =>
      createFrameWriter<{ kind: LineHandle['kind']; next: ShapeObject }>(({ kind, next }) =>
        change(
          (p) =>
            updateObject(p, slideId, o.id, (x) =>
              x.type !== 'shape' || isLocked(x)
                ? x
                : kind === 'width'
                  ? { ...x, stroke: next.stroke }
                  : { ...x, ends: next.ends },
            ),
          kind === 'width' ? `shape:${o.id}:strokeWidth` : `shape:${o.id}:${kind}Size`,
        ),
      ),
    [slideId, o.id],
  );
  useEffect(() => () => lineWriter.dispose(), [lineWriter]);
  // How far the dragged handle stood from its own place when the drag began.
  const aside = useRef({ dx: 0, dy: 0 });
  // The lock engaging ends a drag where it is: no write (the writer drops what is pending).
  useEffect(
    () =>
      onLockEngage(() => {
        for (const n of group.current?.find('.adjust-handle') ?? []) if (n.isDragging()) n.stopDrag();
      }),
    [],
  );
  const setTitle = (t: string) => {
    const c = group.current?.getStage()?.container();
    if (c) c.title = t;
  };
  return (
    <Group ref={group} name="adjust-handles" {...handleFrame(o)}>
      {preset !== undefined &&
        shown.map((hd) => (
          <Diamond
            key={hd.index}
            x={hd.x}
            y={hd.y}
            scale={scale}
            hit={sizes.hit}
            title={handleTitle(
              preset,
              hd.refs.map((r) => r.name),
            )}
            setTitle={setTitle}
            onStart={() => {
              aside.current = { dx: hd.dx, dy: hd.dy };
            }}
            onMove={(x, y) => {
              const at = { x: x - aside.current.dx, y: y - aside.current.dy };
              writer.push(dragHandle(preset, w, h, latest.current, hd.index, at));
            }}
            onEnd={() => writer.flush()}
          />
        ))}
      {ends && <EndHandles o={o} ends={ends} scale={scale} coarse={coarse} setTitle={setTitle} hold={hold} />}
      {curve && (
        <CurveHandles
          hold={hold}
          o={o}
          pts={curve}
          scale={scale}
          coarse={coarse}
          others={lines}
          setTitle={setTitle}
        />
      )}
      {lines.map((hd) => (
        <Diamond
          key={hd.kind}
          kind={hd.kind}
          x={hd.x}
          y={hd.y}
          scale={scale}
          hit={sizes.hit}
          title={LINE_HANDLE_TITLE[hd.kind]}
          setTitle={setTitle}
          onStart={() => {
            from.current = { o, hd };
          }}
          onMove={(x, y) => {
            const f = from.current;
            if (!f) return;
            const next = dragLineHandle(f.o, f.hd, x - f.hd.x, y - f.hd.y, scale);
            lineWriter.push({ kind: f.hd.kind, next });
          }}
          onEnd={() => lineWriter.flush()}
        />
      ))}
    </Group>
  );
}

/** One yellow diamond at (x, y) in the shape's frame; its drag is told where it is. */
function Diamond(props: {
  x: number;
  y: number;
  scale: number;
  /** Its hit area's side, screen px. */
  hit: number;
  title: string;
  /** The line handle it is (the tests find it by this). */
  kind?: LineHandle['kind'];
  setTitle: (t: string) => void;
  onStart: () => void;
  onMove: (x: number, y: number) => void;
  onEnd: () => void;
}) {
  const { x, y, title, setTitle } = props;
  const d = HANDLE_DRAWN_PX / 2 / props.scale;
  const hr = props.hit / 2 / props.scale;
  // Where the last render put it: a drag's end takes it back there (not to where the drag's own render had it).
  const home = useRef({ x, y });
  home.current = { x, y };
  return (
    <Shape
      name="adjust-handle"
      x={x}
      y={y}
      draggable
      data-title={title}
      data-line-handle={props.kind}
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
      strokeWidth={1.2 / props.scale}
      onMouseEnter={() => setTitle(title)}
      onMouseLeave={() => setTitle('')}
      onDragStart={(e) => {
        e.cancelBubble = true;
        props.onStart();
      }}
      onDragMove={(e) => {
        e.cancelBubble = true;
        props.onMove(e.target.x(), e.target.y());
      }}
      onDragEnd={(e) => {
        e.cancelBubble = true;
        props.onEnd();
        // Back where the solved values put it (the next render moves it there).
        e.target.position(home.current);
      }}
      onMouseDown={(e) => {
        e.cancelBubble = true;
      }}
      onTouchStart={(e) => {
        e.cancelBubble = true;
      }}
    />
  );
}

const POINT_INK = '#2563eb';

/**
 * A drag of one of a line's points. The line's box follows its points, so the frame they are in moves under the
 * drag: a position is read back into the frame the drag began in. One undo step a drag.
 */
function usePointDrag(o: ShapeObject) {
  const slideId = useEditor((s) => s.slideId) ?? '';
  const drag = useRef<{ at: (to: Pt, shift: boolean) => ShapeObject; back: Konva.Transform }>(undefined);
  const gesture = useRef(0);
  const writer = useMemo(
    () =>
      createFrameWriter<ShapeObject>((next) =>
        change(
          (p) =>
            updateObject(p, slideId, o.id, (x) => {
              if (x.type !== 'shape' || isLocked(x)) return x;
              const { geom: _g, flipH: _h, flipV: _v, ...rest } = x;
              return {
                ...rest,
                box: next.box,
                ...(next.geom ? { geom: next.geom } : {}),
                ...(next.flipH ? { flipH: true } : {}),
                ...(next.flipV ? { flipV: true } : {}),
              };
            }),
          `line:${o.id}:${gesture.current}`,
        ),
      ),
    [slideId, o.id],
  );
  useEffect(() => () => writer.dispose(), [writer]);
  return {
    /** A drag of node `n` begins: `at` is the object with the point at a place in the frame as it is now. */
    start(n: Konva.Node, at: (to: Pt, shift: boolean) => ShapeObject) {
      gesture.current++;
      drag.current = { at, back: n.getParent()!.getTransform().copy().invert() };
    },
    move(n: Konva.Node, shift = false) {
      const d = drag.current;
      if (d) writer.push(d.at(d.back.point(n.getParent()!.getTransform().point(n.position())), shift));
    },
    end() {
      writer.flush();
      drag.current = undefined;
    },
    /** One change that is no drag. */
    once(next: ShapeObject) {
      gesture.current++;
      writer.push(next);
      writer.flush();
    },
  };
}

/** The two ends of a straight line, an arrow or an elbow connector: all it takes to place, turn and stretch it. */
function EndHandles(props: {
  o: ShapeObject;
  ends: readonly [Pt, Pt];
  scale: number;
  coarse: boolean;
  setTitle: (t: string) => void;
  /** Where an end near `p` takes hold of something. */
  hold: (p: Pt) => Pt | undefined;
}) {
  const { o, scale, hold } = props;
  const d = usePointDrag(o);
  return (
    <>
      {([0, 1] as const).map((i) => (
        <Dot
          key={i}
          name="curve-point"
          x={props.ends[i].x}
          y={props.ends[i].y}
          r={6}
          hit={props.coarse ? 36 : 18}
          scale={scale}
          title="Drag to move this end"
          setTitle={props.setTitle}
          onStart={(n) =>
            d.start(n, (to, shift) => {
              const at = shift ? undefined : hold(to);
              return moveLineEnd(o, i, at ?? to, scale, shift ? 'steps' : at && 'exact');
            })
          }
          onMove={d.move}
          onEnd={d.end}
        />
      ))}
    </>
  );
}

/**
 * A curve's points (`lineCurve.ts`): a round one at each point of the line, a smaller one on a stem for each
 * control, and a faint one in the middle of each piece, which becomes a point of the line when it is dragged. A
 * double click takes a point off.
 */
function CurveHandles(props: {
  o: ShapeObject;
  pts: readonly Pt[];
  scale: number;
  coarse: boolean;
  /** The line's other handles: no faint point under them. */
  others: readonly Pt[];
  setTitle: (t: string) => void;
  /** Where an end near a place takes hold of something. */
  hold: (p: Pt) => Pt | undefined;
}) {
  const { o, pts, scale, coarse, hold } = props;
  const d = usePointDrag(o);
  // The faint point being dragged: its node goes on as the new point until the drag ends.
  const [adding, setAdding] = useState<{ piece: number; count: number }>();
  const start = (n: Konva.Node, from: readonly Pt[], i: number) =>
    d.start(n, (to) =>
      withCurve(o, moveCurvePoint(from, i, ((i === 0 || i === from.length - 1) && hold(to)) || to)),
    );
  const end = () => {
    d.end();
    setAdding(undefined);
  };
  const added = adding && pts.length > adding.count ? 3 * (adding.piece + 1) : undefined;
  const middles = (pts.length - 1) / 3 < MAX_PIECES || adding ? pieceMiddles(pts) : [];
  const room = (coarse ? 34 : 18) / scale;
  const taken = [...pts, ...props.others];
  const dot = { scale, hit: coarse ? 36 : 18, setTitle: props.setTitle, onMove: d.move, onEnd: end };
  return (
    <>
      {pts.map((p, i) => {
        if (i % 3 === 0) return null;
        const at = pts[i % 3 === 1 ? i - 1 : i + 1]!;
        return (
          <Line
            // biome-ignore lint/suspicious/noArrayIndexKey: a point is its place in the curve
            key={`stem${i}`}
            points={[at.x, at.y, p.x, p.y]}
            stroke={POINT_INK}
            strokeWidth={1 / scale}
            dash={[4 / scale, 3 / scale]}
            listening={false}
          />
        );
      })}
      {middles.map((p, k) => {
        const mine = adding?.piece === k;
        if (adding ? !mine : taken.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < room)) return null;
        const at = mine && added !== undefined ? pts[added]! : p;
        return (
          <Dot
            // biome-ignore lint/suspicious/noArrayIndexKey: a piece is its place in the curve
            key={`add${k}`}
            {...dot}
            name="curve-add"
            x={at.x}
            y={at.y}
            r={4}
            faint={!mine}
            title="Drag to add a point"
            onStart={(n) => {
              setAdding({ piece: k, count: pts.length });
              start(n, addCurvePoint(pts, k), 3 * (k + 1));
            }}
          />
        );
      })}
      {pts.map((p, i) => {
        if (i === added) return null;
        const on = i % 3 === 0;
        const inner = on && i > 0 && i < pts.length - 1;
        return (
          <Dot
            // biome-ignore lint/suspicious/noArrayIndexKey: a point is its place in the curve
            key={`p${i}`}
            {...dot}
            name={on ? 'curve-point' : 'curve-control'}
            x={p.x}
            y={p.y}
            r={on ? 6 : 4.5}
            solid={!on}
            title={
              inner
                ? 'Drag to move this point, double-click to remove it'
                : on
                  ? 'Drag to move this end'
                  : 'Drag to change how the line curves'
            }
            onStart={(n) => start(n, pts, i)}
            onRemove={inner ? () => d.once(withCurve(o, removeCurvePoint(pts, i))) : undefined}
          />
        );
      })}
    </>
  );
}

/** One round handle of a curve. */
function Dot(props: {
  name: string;
  x: number;
  y: number;
  /** Its radius and its hit area's side, screen px. */
  r: number;
  hit: number;
  scale: number;
  solid?: boolean;
  faint?: boolean;
  title: string;
  setTitle: (t: string) => void;
  onStart: (n: Konva.Node) => void;
  onMove: (n: Konva.Node, shift: boolean) => void;
  onEnd: () => void;
  onRemove?: () => void;
}) {
  const { x, y, scale, setTitle } = props;
  const home = useRef({ x, y });
  home.current = { x, y };
  const still = (e: Konva.KonvaEventObject<Event>) => {
    e.cancelBubble = true;
  };
  const remove = (e: Konva.KonvaEventObject<Event>) => {
    e.cancelBubble = true;
    props.onRemove?.();
  };
  return (
    <Shape
      // `adjust-handle`: the live lock ends its drag as it does a diamond's.
      name={`adjust-handle ${props.name}`}
      x={x}
      y={y}
      sceneFunc={(ctx, shape) => {
        ctx.beginPath();
        ctx.arc(0, 0, props.r / scale, 0, Math.PI * 2);
        ctx.closePath();
        ctx.fillStrokeShape(shape);
      }}
      hitFunc={(ctx, shape) => {
        ctx.beginPath();
        ctx.arc(0, 0, props.hit / 2 / scale, 0, Math.PI * 2);
        ctx.closePath();
        ctx.fillStrokeShape(shape);
      }}
      fill={props.solid ? POINT_INK : '#fff'}
      stroke={props.solid ? '#fff' : POINT_INK}
      strokeWidth={1.5 / scale}
      opacity={props.faint ? 0.55 : 1}
      draggable
      onMouseEnter={() => setTitle(props.title)}
      onMouseLeave={() => setTitle('')}
      onDragStart={(e) => {
        e.cancelBubble = true;
        props.onStart(e.target);
      }}
      onDragMove={(e) => {
        e.cancelBubble = true;
        props.onMove(e.target, !!e.evt.shiftKey);
      }}
      onDragEnd={(e) => {
        e.cancelBubble = true;
        props.onEnd();
        e.target.position(home.current);
      }}
      onMouseDown={still}
      onTouchStart={still}
      onClick={still}
      onTap={still}
      onDblClick={remove}
      onDblTap={remove}
    />
  );
}
