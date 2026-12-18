import type { ShapeObject } from '@ordo/domain';
import type { Ctx2D } from '../ctx.ts';
import { chartDrawable } from './layout.ts';

/**
 * Where a chart draws (logical px, slide space): its box turned by its rotation, grown by a tenth of its shorter side
 * for labels the data puts past the plot (an outside pie label, a value over the tallest bar); undefined when the
 * drawer does not draw it (the legacy rect reaches as it does).
 */
export function chartReach(
  _ctx: Ctx2D,
  o: ShapeObject,
): { x: number; y: number; w: number; h: number } | undefined {
  if (!o.chart || !chartDrawable(o.chart)) return undefined;
  const b = o.box;
  const grow = Math.min(b.w, b.h) * 0.1 + 8;
  const a = (b.rotation * Math.PI) / 180;
  const c = Math.abs(Math.cos(a));
  const s = Math.abs(Math.sin(a));
  const w = b.w * c + b.h * s + grow * 2;
  const h = b.w * s + b.h * c + grow * 2;
  return { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h };
}
