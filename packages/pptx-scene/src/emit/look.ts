import type { CustomPaths, Line, ReflectionIR, Shadow } from '../ir.ts';
import type { ImageObject, ShapeGeom, ShapeObject } from '@ordo/domain';
import { adjPairs, knownPreset, lineWidthPx } from '../geom.ts';
import { bound, type Box, type EmitCtx, MAX_COORD, ordo } from '../emit-ctx.ts';
import { lenPx } from '../frame.ts';

/*
 * The outline, corners and effects that shapes and pictures share.
 */

/** A roundRect's default corner (`adj` 16,667 of the shorter side, /100,000). */
const ROUND_RECT_ADJ = 16_667;

/**
 * The `ShapeGeom` of an element's geometry (M6): a custom geometry's paths, else the preset with its adjust
 * values. None for a rect, an ellipse (today's fields draw them exactly), a preset the table does not know
 * (drawn as its rect) or a custom geometry past the bounds.
 */
export function geomOf(e: {
  geom: string;
  adj?: [string, number][];
  custom?: CustomPaths;
}): ShapeGeom | undefined {
  if (e.custom) return e.custom.over ? undefined : { paths: e.custom.paths.map((p) => ({ ...p })) };
  if (e.geom === 'rect' || e.geom === 'ellipse' || e.geom === 'custom' || !knownPreset(e.geom))
    return undefined;
  const adj = adjPairs(e.adj);
  return { preset: e.geom, ...(adj ? { adj } : {}) };
}

/** A shadow in logical px (`Shadow`: offset from distance and direction, blur radius). */
export function shadowPx(ctx: EmitCtx, shadow: Shadow): NonNullable<ShapeObject['shadow']> {
  const dir = (shadow.dir * Math.PI) / 180;
  const dist = lenPx(ctx.frame, shadow.dist);
  return {
    dx: bound(dist * Math.cos(dir), -500, 500),
    dy: bound(dist * Math.sin(dir), -500, 500),
    blur: bound(lenPx(ctx.frame, shadow.blur), 0, 500),
    color: ordo(shadow.color),
  };
}

/** A reflection in logical px and shares (B5 Part B, `ImageObject.reflection`). */
export function reflectionPx(ctx: EmitCtx, r: ReflectionIR): NonNullable<ImageObject['reflection']> {
  return {
    dist: bound(lenPx(ctx.frame, r.dist), 0, 500),
    blur: bound(lenPx(ctx.frame, r.blur), 0, 500),
    stA: bound(r.stA, 0, 1),
    stPos: bound(r.stPos, 0, 1),
    endA: bound(r.endA, 0, 1),
    endPos: bound(r.endPos, 0, 1),
  };
}

/**
 * A line's joins and caps (`a:round`/`a:bevel`/`a:miter`, `cap`) on a stroked shape object, when they are
 * not the defaults (miter, flat), as LibreOffice draws them (M6 repair).
 */
export function joinsOf(o: ShapeObject, line: Line): void {
  if (line.join === 'round' || line.join === 'bevel') o.lineJoin = line.join;
  if (line.cap === 'round' || line.cap === 'square') o.lineCap = line.cap;
}

/** A line width in logical px: PowerPoint draws a zero-width line one device pixel wide (`lineWidthPx`). */
export function strokeWidth(ctx: EmitCtx, w: number): number {
  return lineWidthPx(ctx.frame, w);
}

function adjOf(adj: [string, number][] | undefined, name: string, dflt: number): number {
  for (const [k, v] of adj ?? []) if (k === name) return v;
  return dflt;
}

/** A roundRect's corner radius: `adj` (0-50,000) of the shorter side. */
export function cornerRadius(box: Box, adj: [string, number][] | undefined): number {
  const a = Math.min(50_000, Math.max(0, adjOf(adj, 'adj', ROUND_RECT_ADJ)));
  return bound((Math.min(box.w, box.h) * a) / 100_000, 0, MAX_COORD);
}
