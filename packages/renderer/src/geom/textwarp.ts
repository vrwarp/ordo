import type { AdjustPairs } from './eval.ts';
import { type BuiltGeom, buildGeom } from './path.ts';
import {
  textWarpGeometry as coreGeometry,
  warpArcs as coreArcs,
  useGeomBuilder,
  type WarpArcs,
} from './textwarp-core.ts';

/*
 * WordArt text warps, the geometry (r2b sub-wave 2, warp-geom; design/27 §15 M9 scope, the M9 warps design): the
 * facade of `textwarp-core.ts`, with the same exports and signatures as before the core was split out (track H, C1
 * headroom); tools and tests import this file. The two functions that build a warp install `path.ts`'s `buildGeom` in
 * the core first (the painter's glue, `text/warp.ts`, installs it when imported). No module-level call: a bundle that
 * reaches this file only through the geometry barrel still drops it, the core and the preset table.
 */

/**
 * A warp built at a w x h box (the caller's units), with the shape's adjust values by name (`buildGeom`'s rules:
 * unknown names are ignored, every value is pinned by the preset's own guides); undefined for a name that is not a warp.
 */
export function textWarpGeometry(
  name: string,
  w: number,
  h: number,
  adj?: AdjustPairs,
): BuiltGeom | undefined {
  useGeomBuilder(buildGeom);
  return coreGeometry(name, w, h, adj);
}

/** `textwarp-core.ts`'s `warpArcs` (the memoised arcs of a warp at a box), with `buildGeom` installed. */
export function warpArcs(name: string, w: number, h: number, adj?: AdjustPairs): WarpArcs | undefined {
  useGeomBuilder(buildGeom);
  return coreArcs(name, w, h, adj);
}

export {
  arcAt,
  clearWarpMemo,
  flattenWarpPath,
  hasTextWarp,
  memoPut,
  TEXT_WARP_NAMES,
  WARP_FLATNESS_PX,
  WARP_MAX_POINTS,
  WARP_MEMO_MAX,
  WARP_MEMO_POINTS,
  WARP_PARALLEL_EPS,
  warpAdjustNames,
  type WarpArc,
  type WarpArcs,
  warpAreaArcs,
  warpAreas,
  warpFollowsPath,
  warpMemoStats,
  type WarpMode,
  warpMode,
  type WarpPoint,
} from './textwarp-core.ts';
