import type { Box, SlideObject } from '@ordo/domain';
import { drawObject } from '@ordo/renderer';
import type Konva from 'konva';
import { type RefObject, useLayoutEffect, useRef } from 'react';
import { followLines } from '../lineSnap.ts';

/**
 * The lines that go with what is dragged, resized or turned (`followLines`), while it is: each is drawn on a canvas over
 * the slide, its own node hidden, until the edit is made at the release.
 */
export function useLineFollow(
  nodes: RefObject<Map<string, Konva.Shape>>,
  objects: readonly SlideObject[],
  size: { w: number; h: number },
  around: { x: number; y: number },
  scale: number,
) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const hidden = useRef(new Set<string>());
  const show = (ids: ReadonlySet<string>) => {
    for (const id of [...hidden.current]) {
      if (ids.has(id)) continue;
      hidden.current.delete(id);
      nodes.current.get(id)?.visible(true);
    }
    for (const id of ids) {
      if (hidden.current.has(id)) continue;
      hidden.current.add(id);
      nodes.current.get(id)?.visible(false);
    }
  };
  /** Draws the lines as they will be with the boxes of `live`. */
  const follow = (live: ReadonlyMap<string, Box>) => {
    const after = objects.map((o) => {
      const box = live.get(o.id);
      return box ? ({ ...o, box } as SlideObject) : o;
    });
    const next = followLines(objects, after);
    const lines = next === after ? [] : next.filter((o, i) => o !== after[i]);
    if (!lines.length && !hidden.current.size) return;
    show(new Set(lines.map((o) => o.id)));
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round((size.w + 2 * around.x) * dpr);
    const h = Math.round((size.h + 2 * around.y) * dpr);
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    c.style.display = lines.length ? 'block' : 'none';
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.setTransform(dpr, 0, 0, dpr, around.x * dpr, around.y * dpr);
    for (const o of lines) drawObject(ctx, o, scale);
  };
  /** The edit is made, or given up: the lines are their own nodes again. */
  const settle = () => {
    show(new Set());
    if (canvas.current) canvas.current.style.display = 'none';
  };
  // Whatever ended it (an edit, Undo, another slide), what is stored is what shows.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on new objects only
  useLayoutEffect(settle, [objects]);
  const layer = (
    <canvas
      ref={canvas}
      data-line-follow=""
      aria-hidden="true"
      width={0}
      height={0}
      style={{
        display: 'none',
        position: 'absolute',
        left: -around.x,
        top: -around.y,
        width: size.w + 2 * around.x,
        height: size.h + 2 * around.y,
        pointerEvents: 'none',
      }}
    />
  );
  return { follow, settle, layer };
}
