import type { SlideObject } from '@ordo/domain';
import { drawObject } from '@ordo/renderer';
import { type PointerEvent, useEffect, useRef } from 'react';
import { useEditor } from '../editorStore.ts';
import { type Guides, snapPoint } from '../snapping.ts';
import { guideBoxes } from './overlays.tsx';
import { snapPoints, snapTo } from '../lineSnap.ts';
import { DRAW_MIN_PX, drawn, drawsLine, stopDraw, useDraw } from '../drawTool.ts';
import type { Pt } from '../lineCurve.ts';
import { onLockEngage } from '../lockedWrite.ts';

/**
 * Over the canvas while a shape or a line is being drawn (`drawTool.ts`): takes the pointer with a crosshair, shows
 * the shape as it is dragged out, and hands it over at the release. Escape puts the tool down, and so does the lock; Enter
 * puts the object in the middle of what is seen (a tool picked with the keyboard).
 */
export function DrawLayer(props: {
  /** The slide on screen and the work area round it, CSS px. */
  size: { w: number; h: number };
  around: { x: number; y: number };
  scale: number;
  /** What is on the slide: a line's ends take hold of it. */
  objects: readonly SlideObject[];
  /** The deck's own guide lines. */
  guides?: Guides;
  /** The objects drawn, or where a click wants them (`at`), and whether their words are typed into at once. */
  onDraw: (objects: SlideObject[], edit: boolean, at?: Pt | 'middle') => void;
}) {
  const { size, around, scale } = props;
  const tool = useDraw((s) => s.tool);
  const canvas = useRef<HTMLCanvasElement>(null);
  const put = useRef(props.onDraw);
  put.current = props.onDraw;
  const from = useRef<{ id: number; p: Pt }>(undefined);
  const w = size.w + 2 * around.x;
  const h = size.h + 2 * around.y;

  useEffect(() => {
    if (!tool) return;
    const onKey = (e: KeyboardEvent) => {
      const typing =
        e.target instanceof HTMLElement && !!e.target.closest('input, textarea, [contenteditable]');
      if (e.key !== 'Escape' && (e.key !== 'Enter' || e.repeat || typing)) return;
      e.preventDefault();
      e.stopPropagation();
      stopDraw();
      if (e.key === 'Enter') put.current([...tool.objects], tool.edit, 'middle');
    };
    window.addEventListener('keydown', onKey, true);
    const off = onLockEngage(stopDraw);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      off();
      if (from.current) useEditor.setState({ guides: { x: [], y: [] } });
      from.current = undefined;
    };
  }, [tool]);
  // The canvas going (another page, a read-only deck) puts the tool down.
  useEffect(() => stopDraw, []);

  if (!tool) return null;
  const at = (e: PointerEvent): Pt => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - r.left - around.x) / scale, y: (e.clientY - r.top - around.y) / scale };
  };
  const points = drawsLine(tool) ? snapPoints(props.objects) : [];
  /** Where an end goes: to what it is near, unless Shift keeps its direction. */
  const hold = (p: Pt, free = false): Pt => {
    if (free) {
      if (!drawsLine(tool)) unguide();
      return p;
    }
    if (drawsLine(tool)) return snapTo(points, p, scale) ?? p;
    // A corner of a box: in line with the edges and middles around it.
    const rest = [...props.objects.map((o) => o.box), ...guideBoxes(props.guides)];
    const { guides, ...at } = snapPoint(p, rest, { x: true, y: true }, 10);
    useEditor.setState({ guides });
    return at;
  };
  const unguide = () => useEditor.setState({ guides: { x: [], y: [] } });
  const far = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y) * scale >= DRAW_MIN_PX;
  const paint = (objects: readonly SlideObject[], held: readonly Pt[] = []) => {
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.setTransform(dpr, 0, 0, dpr, around.x * dpr, around.y * dpr);
    for (const o of objects) {
      if (o.type === 'shape') drawObject(ctx, o, scale);
      else if (objects.length === 1) {
        // A text box is its frame until it has words.
        ctx.strokeStyle = '#3b82f6';
        ctx.lineWidth = 1;
        ctx.strokeRect(o.box.x * scale, o.box.y * scale, o.box.w * scale, o.box.h * scale);
      }
    }
    for (const q of held) {
      ctx.beginPath();
      ctx.arc(q.x * scale, q.y * scale, 7, 0, Math.PI * 2);
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  };
  return (
    <div
      data-draw-layer=""
      style={{
        position: 'absolute',
        left: -around.x,
        top: -around.y,
        width: w,
        height: h,
        zIndex: 5,
        cursor: 'crosshair',
        touchAction: 'none',
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.button !== 0) return stopDraw();
        if (from.current) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        from.current = { id: e.pointerId, p: hold(at(e)) };
      }}
      onPointerMove={(e) => {
        const f = from.current;
        if (f?.id !== e.pointerId) {
          // Before the press: where the line would begin.
          const s = points.length ? snapTo(points, at(e), scale) : undefined;
          if (points.length) paint([], s && [s]);
          return;
        }
        const p = hold(at(e), e.shiftKey);
        paint(far(f.p, p) ? drawn(tool, f.p, p, e.shiftKey) : [], points.includes(p) ? [p] : []);
      }}
      onPointerUp={(e) => {
        const f = from.current;
        if (f?.id !== e.pointerId) return;
        from.current = undefined;
        const p = hold(at(e), e.shiftKey);
        stopDraw();
        unguide();
        if (far(f.p, p)) props.onDraw(drawn(tool, f.p, p, e.shiftKey), tool.edit);
        else props.onDraw([...tool.objects], tool.edit, f.p);
      }}
      onPointerCancel={() => {
        from.current = undefined;
        unguide();
        paint([]);
      }}
    >
      <canvas ref={canvas} style={{ width: '100%', height: '100%', display: 'block' }} />
    </div>
  );
}
