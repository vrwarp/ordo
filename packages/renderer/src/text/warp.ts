import { WORDART_ON } from '@ordo/domain/wordart.ts';
import { clampWarp } from '../clamp/warp.ts';
import { buildGeom } from '../geom/path.ts';
import { useGeomBuilder } from '../geom/textwarp-core.ts';
import { type GlyphPainter, PLAIN_PAINTER, paintPlan, registerGlyphPainter } from './paint.ts';
import { makeWarpPainter } from './warp-core.ts';

/*
 * The WordArt warp painter's glue (B3, spec-b3-wordart §2; track H, C1 headroom): the painter's body is
 * `warp-core.ts`, in the operator's one shared `warpcore` chunk with the warp geometry and the preset table; this
 * module binds it to the plain painter, plan and warp clamp of the chunk that loads it, installs `buildGeom` in the
 * geometry core and registers the painter when imported (lazily, `warpLoader.ts`, while `WORDART_ON`). Same exports
 * as before the split.
 */

export {
  type Affine,
  arcAtBeyond,
  dealAreas,
  envelopePoint,
  type Pt,
  sliceAffine,
  WARP_AFFINE_TOL_PX,
  WARP_LIMITS,
  WARP_SLICE_PX,
  WARP_SLICES_PER_GLYPH,
} from './warp-core.ts';

useGeomBuilder(buildGeom);

/** The warp glyph painter (kind 'warp'). */
export const WARP_PAINTER: GlyphPainter = makeWarpPainter({ paintPlan, PLAIN_PAINTER, clampWarp });

/**
 * Register the warp painter for the text objects with a warp, while `on` (default `WORDART_ON`): with it off a warp
 * draws flat. Returns its unregistration. Called once when this module is imported; tests pass `on` both ways.
 */
export function registerWarpPainter(on: boolean = WORDART_ON): () => void {
  return registerGlyphPainter('warp', (o) => on && o.warp !== undefined, WARP_PAINTER);
}

registerWarpPainter();
