/**
 * 0.16.0 N2 (`BG_FILL_WINDOW_ON`): a shape with `useBgFill="1"` filled with the slide's gradient or picture
 * background, as a window onto it. PowerPoint draws such a shape with the background as it lies on the slide: a
 * Designer full-slide rectangle hides the layout's decorations behind the slide's own background (church#17,
 * church#18), and a smaller one shows the part of the background under it, not the whole background squeezed into
 * its box.
 *
 * The fill is the background's, re-expressed in the shape's own box so that the converter's ordinary fills draw it:
 * - a shape the size of the slide (every case in the corpus) takes the background's fill as it is;
 * - a picture: its stretch rectangle (`a:fillRect`) is moved into the box the shape's picture fill is drawn in
 *   (`pictureFillPlacement`), reaching past the box where the background does (the box clips it);
 * - a linear gradient: the background's direction on the slide (a `scaled` angle taken at the slide's aspect), its
 *   stops moved to where they fall on the box's gradient line and cut to it (the colours at the box's ends
 *   interpolated);
 * - a path (radial) gradient: its centre moved to where it lies in the box, its stops scaled by the ratio of the
 *   slide's radius to the box's.
 * Gradient stops are laid on white, as the slide background is (`emit.ts` `emitBackground`).
 *
 * Exact for a box that is not turned, mirrored or sheared; a radial one also needs the box at the slide's aspect (within
 * `ASPECT_TOLERANCE`)
 * with its centre within the drawer's bounds. Otherwise the fill is still drawn as the background under the box's
 * unturned bounds, and `exact` is false (the caller logs it). A tiled picture background is drawn as the shape's own
 * tile from its corner when the box is not the slide: inexact.
 */
import { decompose } from './frame.ts';
import { pictureFillPlacement } from './geom.ts';
import type { Affine, Fill, GradientStop, Insets, Rgba } from './ir.ts';

/** How far a box's aspect may be from the slide's for a radial window to count as exact (a share of it). */
export const ASPECT_TOLERANCE = 1e-3;

/** The fill of a `useBgFill` shape at `xf` on a `cx` x `cy` slide, from the slide's gradient or picture background. */
export function bgWindow(
  bg: Fill,
  xf: Affine,
  slide: { cx: number; cy: number },
): { fill: Fill; exact: boolean } | undefined {
  if (bg.kind !== 'gradient' && bg.kind !== 'picture') return undefined;
  const W = slide.cx;
  const H = slide.cy;
  if (wholeSlide(xf, W, H)) {
    if (bg.kind === 'picture') return { fill: bg, exact: true };
    return {
      fill: { ...bg, stops: bg.stops.map((s) => ({ at: s.at, color: overWhite(s.color) })) },
      exact: true,
    };
  }
  if (bg.kind === 'picture') return pictureWindow(bg, xf, W, H);
  const p = decompose(xf);
  const square = Math.abs(p.rot) < 1e-6 && !p.flipH && !p.sheared;
  const box = { x: p.cx - p.w / 2, y: p.cy - p.h / 2, w: p.w, h: p.h };
  if (!(box.w > 0 && box.h > 0)) return undefined;
  const stops = [...bg.stops]
    .sort((a, b) => a.at - b.at)
    .map((s) => ({ at: s.at, color: overWhite(s.color) }));
  if (bg.path !== undefined) {
    const f = bg.focus ?? { l: 0.5, t: 0.5, r: 0.5, b: 0.5 };
    const px = ((1 + f.l - f.r) / 2) * W;
    const py = ((1 + f.t - f.b) / 2) * H;
    const u = (px - box.x) / box.w;
    const v = (py - box.y) / box.h;
    // The drawer's radius: to the farthest corner, on an ellipse of the box's aspect (renderer `gradientStyle`).
    const radius = (cx: number, cy: number, w: number, h: number) => {
      const k = w / h;
      return Math.max(
        Math.hypot(cx, cy * k),
        Math.hypot(w - cx, cy * k),
        Math.hypot(cx, (h - cy) * k),
        Math.hypot(w - cx, (h - cy) * k),
      );
    };
    const rs = radius(px, py, W, H);
    const rw = radius(u * box.w, v * box.h, box.w, box.h);
    const k = rw > 0 ? rs / rw : 1;
    // Within 0.1 %: the radius then differs by at most that (under 2 px across 1920), so a Designer rectangle a few
    // thousand EMU short of the slide (church#18) is not called approximate.
    const sameAspect = Math.abs(box.w / box.h - W / H) <= ASPECT_TOLERANCE * (W / H);
    const inBounds = u >= -1 && u <= 1 && v >= -1 && v <= 1;
    return {
      fill: {
        kind: 'gradient',
        stops: cut(stops, (at) => at * k),
        path: bg.path,
        focus: { l: u, t: v, r: 1 - u, b: 1 - v },
      },
      exact: square && sameAspect && inBounds,
    };
  }
  const th = ((bg.angle ?? 0) * Math.PI) / 180;
  let nx = bg.scaled ? H * Math.cos(th) : Math.cos(th);
  let ny = bg.scaled ? W * Math.sin(th) : Math.sin(th);
  const len = Math.hypot(nx, ny) || 1;
  nx /= len;
  ny /= len;
  // Each box's gradient line: through its centre along n, over its projection on n (renderer `gradientStyle`).
  const line = (b: { x: number; y: number; w: number; h: number }) => {
    const half = (Math.abs(b.w * nx) + Math.abs(b.h * ny)) / 2 || 0.5;
    return { from: (b.x + b.w / 2) * nx + (b.y + b.h / 2) * ny - half, len: 2 * half };
  };
  const s = line({ x: 0, y: 0, w: W, h: H });
  const b = line(box);
  const angle = ((((Math.atan2(ny, nx) * 180) / Math.PI) % 360) + 360) % 360;
  return {
    fill: {
      kind: 'gradient',
      stops: cut(stops, (at) => (s.from + at * s.len - b.from) / b.len),
      angle: Math.round(angle * 1e6) / 1e6,
    },
    exact: square,
  };
}

/** The shape is the slide: its unit square maps onto the slide's box, unturned and unmirrored. */
function wholeSlide(xf: Affine, W: number, H: number): boolean {
  const tol = 1e-6 * Math.max(W, H) + 1;
  return (
    Math.abs(xf[0] - W) <= tol &&
    Math.abs(xf[1]) <= tol &&
    Math.abs(xf[2]) <= tol &&
    Math.abs(xf[3] - H) <= tol &&
    Math.abs(xf[4]) <= tol &&
    Math.abs(xf[5]) <= tol
  );
}

/** A picture background through a smaller box: its stretch rectangle as insets of the box its fill is drawn in. */
function pictureWindow(
  bg: Extract<Fill, { kind: 'picture' }>,
  xf: Affine,
  W: number,
  H: number,
): { fill: Fill; exact: boolean } | undefined {
  const fit = pictureFillPlacement(xf).xf;
  const p = decompose(fit);
  if (!(p.w > 0 && p.h > 0)) return undefined;
  const turned = Math.abs(p.rot) >= 1e-6 || p.flipH || p.sheared;
  const x0 = p.cx - p.w / 2;
  const y0 = p.cy - p.h / 2;
  const f = bg.picture.fillRect ?? { l: 0, t: 0, r: 0, b: 0 };
  // Where the background's picture lies on the slide.
  const d = { x0: f.l * W, y0: f.t * H, x1: W - f.r * W, y1: H - f.b * H };
  const fillRect: Insets = {
    l: (d.x0 - x0) / p.w,
    t: (d.y0 - y0) / p.h,
    r: (x0 + p.w - d.x1) / p.w,
    b: (y0 + p.h - d.y1) / p.h,
  };
  return {
    fill: { kind: 'picture', picture: { ...bg.picture, fillRect } },
    exact: !turned && !bg.picture.tile,
  };
}

/**
 * Stops moved by `map` (increasing) and cut to 0..1: the colours at 0 and 1 as the moved gradient has them there
 * (padded past its outer stops, interpolated between two), the moved stops strictly inside kept; at most 16.
 */
function cut(stops: GradientStop[], map: (at: number) => number): GradientStop[] {
  const moved = stops.map((s) => ({ at: map(s.at), color: s.color }));
  const inner = moved.filter((s) => s.at > 0 && s.at < 1);
  const kept =
    inner.length > 14
      ? Array.from({ length: 14 }, (_, i) => inner[Math.round((i * (inner.length - 1)) / 13)]!)
      : inner;
  return [{ at: 0, color: colorAt(moved, 0) }, ...kept, { at: 1, color: colorAt(moved, 1) }];
}

/** The colour of sorted stops at `t`: padded past the ends, interpolated between two. */
function colorAt(stops: GradientStop[], t: number): Rgba {
  const first = stops[0]!;
  const last = stops[stops.length - 1]!;
  if (t <= first.at) return first.color;
  if (t >= last.at) return last.color;
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1]!;
    const b = stops[i]!;
    if (t <= b.at) {
      const k = b.at > a.at ? (t - a.at) / (b.at - a.at) : 1;
      const mix = (x: number, y: number) => x + (y - x) * k;
      return {
        r: mix(a.color.r, b.color.r),
        g: mix(a.color.g, b.color.g),
        b: mix(a.color.b, b.color.b),
        a: mix(a.color.a, b.color.a),
      };
    }
  }
  return last.color;
}

/** A colour laid on white, as the slide background is (`emit.ts` `overWhite`): opaque. */
function overWhite(c: Rgba): Rgba {
  const a = Number.isFinite(c.a) ? Math.min(1, Math.max(0, c.a)) : 1;
  if (a >= 1) return c;
  const mix = (v: number) => Math.round(v * a + 255 * (1 - a));
  return { r: mix(c.r), g: mix(c.g), b: mix(c.b), a: 1 };
}
