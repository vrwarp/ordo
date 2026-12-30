/** What of the objects lies off the slide, faded, on the work area around it. */
import { LOGICAL_HEIGHT, LOGICAL_WIDTH, type SlideObject } from '@ordo/domain';
import type Konva from 'konva';
import { Shape } from '../konva.ts';
import { textCache } from './text.ts';

/** How much of an object is taken away where it lies off the slide (the outputs do not show it there). */
const OFF_SLIDE_FADE = 0.5;
/** The glow around what lies off the slide (a shadow on a light page): how far it reaches (CSS px). */
const OFF_SLIDE_GLOW = 4;
/** Its colour, how far down it falls (CSS px), and the strength of each copy of its outer and inner ring (before the fade). */
const GLOW_ON_DARK = { color: 'rgb(226, 232, 240)', down: 0, outer: 0.08, inner: 0.28 };
const SHADOW_ON_LIGHT = { color: 'rgb(15, 23, 42)', down: 2, outer: 0.07, inner: 0.15 };

/** Whether the page behind `el` is light: the first background under it that is not clear. */
export function onLightPage(el: Element | null): boolean {
  for (let e = el; e; e = e.parentElement) {
    const [r, g, b, a = 1] = (getComputedStyle(e).backgroundColor.match(/[\d.]+/g) ?? []).map(Number);
    if (r === undefined || a === 0) continue;
    return 0.299 * r + 0.587 * g! + 0.114 * b! > 128;
  }
  return false;
}

/**
 * Fades what the objects layer has drawn off the slide, so the page behind shows through, and draws a glow (on
 * a light page a shadow) around its very shape (its letters, a cut-out picture's edge), so dark words are read on the dark page and light ones
 * on a light page. The layer holds the objects alone, on nothing: its own alpha is their shape. The slide itself is
 * untouched, and with nothing off it no glow is made. It reads the nodes as it draws, so it follows a drag.
 */
export function OffSlide(props: {
  around: { x: number; y: number };
  scale: number;
  objects: readonly SlideObject[];
  nodes: Map<string, Konva.Shape>;
}) {
  const { scale, objects, nodes } = props;
  const [x, y] = [props.around.x / scale, props.around.y / scale];
  if (!(x > 0 || y > 0)) return null;
  /** The part of the slide's plane the objects off it reach (their words past the box too); undefined: none is off. */
  const reach = () => {
    let r: { x0: number; y0: number; x1: number; y1: number } | undefined;
    for (const o of objects) {
      const n = nodes.get(o.id);
      if (!n) continue;
      const t = n.getTransform();
      const at = (l: number, up: number, right: number, down: number) => {
        const ps = [
          t.point({ x: -l, y: -up }),
          t.point({ x: n.width() + right, y: -up }),
          t.point({ x: n.width() + right, y: n.height() + down }),
          t.point({ x: -l, y: n.height() + down }),
        ];
        const [xs, ys] = [ps.map((p) => p.x), ps.map((p) => p.y)];
        return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
      };
      const b = at(0, 0, 0, 0);
      // A box on the slide's very edge (a full-slide picture) is not off it.
      if (b.x0 >= -1 && b.y0 >= -1 && b.x1 <= LOGICAL_WIDTH + 1 && b.y1 <= LOGICAL_HEIGHT + 1) continue;
      const m = o.type === 'text' ? textCache.get(o)?.margins : undefined;
      const c = m ? at(m.l, m.t, m.r, m.b) : at(40, 40, 40, 40);
      r = r
        ? {
            x0: Math.min(r.x0, c.x0),
            y0: Math.min(r.y0, c.y0),
            x1: Math.max(r.x1, c.x1),
            y1: Math.max(r.y1, c.y1),
          }
        : c;
    }
    return r;
  };
  return (
    <Shape
      name="off-slide"
      listening={false}
      sceneFunc={(context, shape) => {
        const ctx = context._context as CanvasRenderingContext2D;
        // The pane, not the slide's own element: that one is black behind the slide.
        const page = shape.getStage()?.container().closest('.canvasbox') ?? null;
        const off = reach();
        const glow = off && glowOf(ctx, scale, off, onLightPage(page));
        ctx.save();
        if (glow) {
          // Behind the shapes, before the fade: they cover it at their own sharpness (painted over them, the coarser
          // glow lay on thin letters).
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.globalCompositeOperation = 'destination-over';
          ctx.drawImage(glow.canvas, 0, 0, glow.sw, glow.sh, glow.x, glow.y, glow.w, glow.h);
          ctx.restore();
        }
        ctx.globalCompositeOperation = 'destination-out';
        ctx.globalAlpha = OFF_SLIDE_FADE;
        // Four plain strips around the slide: a clip to them took several times as long without a GPU.
        ctx.fillRect(-x, -y, LOGICAL_WIDTH + 2 * x, y);
        ctx.fillRect(-x, LOGICAL_HEIGHT, LOGICAL_WIDTH + 2 * x, y);
        ctx.fillRect(-x, 0, x, LOGICAL_HEIGHT);
        ctx.fillRect(LOGICAL_WIDTH, 0, x, LOGICAL_HEIGHT);
        ctx.restore();
      }}
    />
  );
}

/** A scratch canvas of its own per use, at least `w` x `h` and clear there. */
const glowScratch: Partial<Record<'shape' | 'glow', HTMLCanvasElement>> = {};
function scratchOf(use: 'shape' | 'glow', w: number, h: number): CanvasRenderingContext2D | null {
  glowScratch[use] ??= document.createElement('canvas');
  const c = glowScratch[use];
  // Only ever grown: a drag changes the size on every frame.
  if (c.width < w) c.width = w;
  if (c.height < h) c.height = h;
  const g = c.getContext('2d');
  g?.setTransform(1, 0, 0, 1, 0, 0);
  if (g) g.globalCompositeOperation = 'source-over';
  g?.clearRect(0, 0, w, h);
  return g;
}

/**
 * The glow around what is drawn off the slide on `ctx`'s canvas, a pixel of it to a CSS px. Copies of the shapes set
 * around them, not a canvas shadow: that took over a second a draw without a GPU, and this is drawn on each frame
 * of a drag.
 */
function glowOf(
  ctx: CanvasRenderingContext2D,
  scale: number,
  off: { x0: number; y0: number; x1: number; y1: number },
  light: boolean,
):
  | { canvas: HTMLCanvasElement; sw: number; sh: number; x: number; y: number; w: number; h: number }
  | undefined {
  const m = ctx.getTransform();
  // Device px to a CSS px, and the part of the canvas to do, in device px (whole CSS px wide and high).
  const d = m.a / scale;
  const pad = OFF_SLIDE_GLOW + SHADOW_ON_LIGHT.down + 2;
  const x = Math.max(0, Math.floor(off.x0 * m.a + m.e - pad * d));
  const y = Math.max(0, Math.floor(off.y0 * m.d + m.f - pad * d));
  const sw = Math.ceil((Math.min(ctx.canvas.width, off.x1 * m.a + m.e + pad * d) - x) / d);
  const sh = Math.ceil((Math.min(ctx.canvas.height, off.y1 * m.d + m.f + pad * d) - y) / d);
  if (!(sw > 0 && sh > 0)) return undefined;
  const [w, h] = [sw * d, sh * d];
  const shape = scratchOf('shape', sw, sh);
  const glow = scratchOf('glow', sw, sh);
  if (!shape || !glow) return undefined;
  shape.drawImage(ctx.canvas, x, y, w, h, 0, 0, sw, sh);
  // Off the slide only: a full-slide picture's edge does not glow, and no glow falls on the slide.
  // Whole pixels, one past its edge: a pixel half on the slide holds what is on it.
  const [left, top] = [Math.floor((m.e - x) / d) - 1, Math.floor((m.f - y) / d) - 1];
  const clearSlide = (g: CanvasRenderingContext2D) =>
    g.clearRect(left, top, Math.ceil(LOGICAL_WIDTH * scale) + 3, Math.ceil(LOGICAL_HEIGHT * scale) + 3);
  clearSlide(shape);
  const look = light ? SHADOW_ON_LIGHT : GLOW_ON_DARK;
  for (const [r, alpha] of [
    [OFF_SLIDE_GLOW, look.outer],
    [OFF_SLIDE_GLOW / 2, look.inner],
  ] as const) {
    glow.globalAlpha = alpha;
    // Whole pixels: a copy between them is much slower without a GPU.
    const q = Math.round(r * 0.7);
    for (const [dx, dy] of [
      [r, 0],
      [q, q],
      [0, r],
      [-q, q],
      [-r, 0],
      [-q, -q],
      [0, -r],
      [q, -q],
    ] as const)
      glow.drawImage(shape.canvas, 0, 0, sw, sh, dx, dy + look.down, sw, sh);
  }
  glow.globalAlpha = 1;
  glow.globalCompositeOperation = 'source-in';
  glow.fillStyle = look.color;
  glow.fillRect(0, 0, sw, sh);
  clearSlide(glow);
  return { canvas: glow.canvas, sw, sh, x, y, w, h };
}
