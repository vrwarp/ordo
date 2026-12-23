import { type Box, LOGICAL_HEIGHT, LOGICAL_WIDTH, type ShapeGeom } from '@ordo/domain';
import type { Msg } from './proto.ts';

export type SlideSize = { width: number; height: number };

/**
 * A slide of another size (4:3 documents are 1024x768) is scaled uniformly to fit the 1920x1080 canvas
 * and centred, so text keeps its proportions; 16:9 documents of any size scale exactly.
 */
export function slideScale(size: SlideSize): { s: number; ox: number; oy: number } {
  const s = Math.min(LOGICAL_WIDTH / size.width, LOGICAL_HEIGHT / size.height);
  return { s, ox: (LOGICAL_WIDTH - size.width * s) / 2, oy: (LOGICAL_HEIGHT - size.height * s) / 2 };
}

/** ProPresenter turns counter-clockwise (its y axis points up), ordo clockwise. */
function clockwise(rotation: unknown): number {
  const r = typeof rotation === 'number' && Number.isFinite(rotation) ? (360 - (rotation % 360)) % 360 : 0;
  return Math.round(r * 100) / 100 || 0;
}

export function scaleBox(bounds: Msg | undefined, size: SlideSize, rotation: number): Box {
  const { s: k, ox, oy } = slideScale(size);
  const o = bounds?.origin ?? {};
  const s = bounds?.size ?? {};
  const r = (v: number) => Math.round(v * 100) / 100 || 0;
  return {
    x: r((o.x ?? 0) * k + ox),
    y: r((o.y ?? 0) * k + oy),
    w: r((s.width ?? size.width) * k),
    h: r((s.height ?? size.height) * k),
    rotation: clockwise(rotation),
  };
}

function toSvgCoord(val: unknown): number {
  const n = typeof val === 'number' ? val : 0;
  return Math.round(n * 1000 * 100) / 100;
}

function isUnitSquarePoints(pts: Msg[]): boolean {
  if (pts.length !== 4) return false;
  const corners = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ];
  for (let i = 0; i < 4; i++) {
    const pt = pts[i] as Msg;
    if (pt.curved) return false;
    const p = (pt.point ?? {}) as Msg;
    const exp = corners[i]!;
    const px = typeof p.x === 'number' ? p.x : 0;
    const py = typeof p.y === 'number' ? p.y : 0;
    if (Math.abs(px - exp.x) > 1e-4 || Math.abs(py - exp.y) > 1e-4) return false;

    const q0 = pt.q0 as Msg | undefined;
    if (q0) {
      const q0x = typeof q0.x === 'number' ? q0.x : 0;
      const q0y = typeof q0.y === 'number' ? q0.y : 0;
      if (Math.abs(q0x - px) > 1e-4 || Math.abs(q0y - py) > 1e-4) return false;
    }
    const q1 = pt.q1 as Msg | undefined;
    if (q1) {
      const q1x = typeof q1.x === 'number' ? q1.x : 0;
      const q1y = typeof q1.y === 'number' ? q1.y : 0;
      if (Math.abs(q1x - px) > 1e-4 || Math.abs(q1y - py) > 1e-4) return false;
    }
  }
  return true;
}

const POLYGON_PRESETS: Record<number, string> = {
  3: 'triangle',
  5: 'pentagon',
  6: 'hexagon',
  7: 'heptagon',
  8: 'octagon',
  10: 'decagon',
  12: 'dodecagon',
};

const STAR_POINTS = [4, 5, 6, 7, 8, 10, 12, 16];
function nearestStarPreset(pts: number): string {
  let best = STAR_POINTS[0]!;
  let bestDiff = Math.abs(pts - best);
  for (const sp of STAR_POINTS) {
    const diff = Math.abs(pts - sp);
    if (diff < bestDiff) {
      best = sp;
      bestDiff = diff;
    }
  }
  return `star${best}`;
}

/** Points of a whole arrow outline. */
const RIGHT_ARROW_POINTS = 7;
const DOUBLE_ARROW_POINTS = 10;

export function shapeGeomFromPath(
  pathMsg: Msg | undefined,
  box: { w: number; h: number },
): { shape: 'rect' | 'ellipse'; radius: number; geom?: ShapeGeom; isNonRect: boolean } | null {
  const shapeMsg = pathMsg?.shape as Msg | undefined;
  const type = shapeMsg?.type as string | number | undefined;
  const points = (pathMsg?.points ?? []) as Msg[];

  if (!type || type === 'TYPE_RECTANGLE' || type === 1) {
    return { shape: 'rect', radius: 0, isNonRect: false };
  }
  if (type === 'TYPE_ELLIPSE' || type === 2) {
    return { shape: 'ellipse', radius: 0, isNonRect: true };
  }
  if (type === 'TYPE_ROUNDED_RECTANGLE' || type === 11) {
    const rr = (shapeMsg?.roundedRectangle ?? shapeMsg?.rounded_rectangle) as Msg | undefined;
    const roundness = typeof rr?.roundness === 'number' ? rr.roundness : 0.2;
    // A share of the shorter side, at most half of it (the stored path points say so).
    const radius = Math.round(Math.max(0, Math.min(0.5, roundness)) * Math.min(box.w, box.h) * 100) / 100;
    return { shape: 'rect', radius, isNonRect: radius > 0 };
  }
  if (type === 'TYPE_ISOSCELES_TRIANGLE' || type === 3) {
    return { shape: 'rect', radius: 0, geom: { preset: 'triangle' }, isNonRect: true };
  }
  if (type === 'TYPE_RIGHT_TRIANGLE' || type === 4) {
    return { shape: 'rect', radius: 0, geom: { preset: 'rtTriangle' }, isNonRect: true };
  }
  if (type === 'TYPE_RHOMBUS' || type === 5) {
    return { shape: 'rect', radius: 0, geom: { preset: 'diamond' }, isNonRect: true };
  }
  // An arrow's stored points carry the proportions it was given; the preset is for a file without them.
  if ((type === 'TYPE_RIGHT_ARROW' || type === 9) && points.length < RIGHT_ARROW_POINTS) {
    return { shape: 'rect', radius: 0, geom: { preset: 'rightArrow' }, isNonRect: true };
  }
  if ((type === 'TYPE_DOUBLE_ARROW' || type === 10) && points.length < DOUBLE_ARROW_POINTS) {
    return { shape: 'rect', radius: 0, geom: { preset: 'leftRightArrow' }, isNonRect: true };
  }

  // Arrows, TYPE_POLYGON (7), TYPE_STAR (6), TYPE_CUSTOM (8), or any other type:
  if (points.length >= 2) {
    if (isUnitSquarePoints(points) && pathMsg?.closed !== false) {
      return { shape: 'rect', radius: 0, isNonRect: false };
    }
    const pts = points.slice(0, 2048);
    const n = pts.length;
    const p0 = pts[0]!;
    const p0x = toSvgCoord((p0.point as Msg | undefined)?.x);
    const p0y = toSvgCoord((p0.point as Msg | undefined)?.y);
    let d = `M ${p0x} ${p0y}`;
    const isClosed = pathMsg?.closed !== false;
    const segCount = isClosed ? n : n - 1;
    for (let k = 0; k < segCount; k++) {
      const i = k;
      const j = (k + 1) % n;
      const ptI = pts[i]!;
      const ptJ = pts[j]!;

      const pi_x = toSvgCoord((ptI.point as Msg | undefined)?.x);
      const pi_y = toSvgCoord((ptI.point as Msg | undefined)?.y);
      const pj_x = toSvgCoord((ptJ.point as Msg | undefined)?.x);
      const pj_y = toSvgCoord((ptJ.point as Msg | undefined)?.y);

      const c1x = toSvgCoord((ptI.q1 as Msg | undefined)?.x ?? (ptI.point as Msg | undefined)?.x);
      const c1y = toSvgCoord((ptI.q1 as Msg | undefined)?.y ?? (ptI.point as Msg | undefined)?.y);
      const c2x = toSvgCoord((ptJ.q0 as Msg | undefined)?.x ?? (ptJ.point as Msg | undefined)?.x);
      const c2y = toSvgCoord((ptJ.q0 as Msg | undefined)?.y ?? (ptJ.point as Msg | undefined)?.y);

      if (
        Math.abs(c1x - pi_x) < 1e-3 &&
        Math.abs(c1y - pi_y) < 1e-3 &&
        Math.abs(c2x - pj_x) < 1e-3 &&
        Math.abs(c2y - pj_y) < 1e-3
      ) {
        d += ` L ${pj_x} ${pj_y}`;
      } else {
        d += ` C ${c1x} ${c1y} ${c2x} ${c2y} ${pj_x} ${pj_y}`;
      }
    }
    if (isClosed) {
      d += ' Z';
    }
    return {
      shape: 'rect',
      radius: 0,
      geom: {
        paths: [
          {
            w: 1000,
            h: 1000,
            d,
            ...(pathMsg?.closed === false ? { fill: 'none' as const } : {}),
          },
        ],
      },
      isNonRect: true,
    };
  }
  if (type === 'TYPE_POLYGON' || type === 7) {
    const poly = shapeMsg?.polygon as Msg | undefined;
    const sides =
      typeof poly?.numberSides === 'number'
        ? poly.numberSides
        : typeof poly?.number_sides === 'number'
          ? poly.number_sides
          : 6;
    const preset = POLYGON_PRESETS[sides] ?? 'hexagon';
    return { shape: 'rect', radius: 0, geom: { preset }, isNonRect: true };
  }
  if (type === 'TYPE_STAR' || type === 6) {
    const star = shapeMsg?.star as Msg | undefined;
    const pts =
      typeof star?.numberPoints === 'number'
        ? star.numberPoints
        : typeof star?.number_points === 'number'
          ? star.number_points
          : 5;
    const preset = nearestStarPreset(pts);
    return { shape: 'rect', radius: 0, geom: { preset }, isNonRect: true };
  }

  return null;
}
