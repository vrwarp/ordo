import type { ShapeObject } from '@ordo/domain';
import { PROGRESS_LOOK_ON } from '@ordo/domain/progressLook.ts';
import type { Ctx2D } from '../ctx.ts';
import { chartLive } from './live.ts';

/**
 * Where a chart draws (logical px, slide space): its box turned by its rotation, grown by a tenth of its shorter side
 * for labels the data puts past the plot (an outside pie label, a value over the tallest bar); undefined when the
 * drawer does not draw it (the legacy rect reaches as it does).
 */
export function chartReach(
  _ctx: Ctx2D,
  o: ShapeObject,
  shadow = PROGRESS_LOOK_ON,
): { x: number; y: number; w: number; h: number } | undefined {
  if (!o.chart || !chartLive(o.chart)) return undefined;
  const b = o.box;
  // 0.18 ET6: a chart drawn with its own shadow reaches past it by the offset and 1.5 x the blur.
  const sh = shadow ? o.shadow : undefined;
  const shadowGrow = sh ? Math.max(Math.abs(sh.dx), Math.abs(sh.dy)) + sh.blur * 1.5 : 0;
  const grow = Math.min(b.w, b.h) * 0.1 + 8 + shadowGrow;
  const a = (b.rotation * Math.PI) / 180;
  const c = Math.abs(Math.cos(a));
  const s = Math.abs(Math.sin(a));
  const w = b.w * c + b.h * s + grow * 2;
  const h = b.w * s + b.h * c + grow * 2;
  return { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h };
}
