import { EVEN_BENT_OUTLINE_ON, WARP_BOX_ON, WARP_SPACING_ON } from '@ordo/domain/fx016.ts';
import { WARP_OUTLINE_ON } from '@ordo/domain/warpOutline.ts';
import { WORDART_ON } from '@ordo/domain/wordart.ts';
import { clampWarp } from '../clamp/warp.ts';
import { buildGeom } from '../geom/path.ts';
import { useGeomBuilder } from '../geom/textwarp-core.ts';
import { useOutlineReader } from './fonts.ts';
import { type GlyphPainter, PLAIN_PAINTER, paintPlan, registerGlyphPainter } from './paint.ts';
import { makeWarpPainter as makeCorePainter } from './warp-core.ts';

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
// The glyph outline reader (C3 X2b) is the warp painter's alone: installed with it, so a build without the painter
// (the phone's thumbnail worker) never holds it (deepen 1, H; pageSets.ts WARP_CODE).
useOutlineReader(() => import('./sfnt/glyf.ts'));

/**
 * A warp glyph painter (kind 'warp') on this chunk's plain painter, plan and clamp. `outline` (C3 X2, default
 * `WARP_OUTLINE_ON`; tests inject both ways): glyphs drawn from their mapped outlines where the font environment has
 * them. Off: exactly 0.14.0's sliced painter. `spacing` (0.16.0 BT1, default `WARP_SPACING_ON`): letter spacing on
 * bent text, each run measured at its own spacing. `box` (0.16.0 BT2, default `WARP_BOX_ON`): the Boxed look's box
 * bounds the warped text. `evenOutline` (judge-40 D, default `EVEN_BENT_OUTLINE_ON`): the outline of an affine or
 * envelope text stroked from its glyph outlines at an even width.
 */
export function makeWarpPainter(
  opts: {
    outline?: boolean;
    spacing?: boolean;
    box?: boolean;
    evenOutline?: boolean;
    lineBox?: 'exact' | 'raster' | 'half' | 'inner';
  } = {},
): GlyphPainter {
  return makeCorePainter(
    { paintPlan, PLAIN_PAINTER, clampWarp },
    {
      outline: opts.outline ?? WARP_OUTLINE_ON,
      spacing: opts.spacing ?? WARP_SPACING_ON,
      box: opts.box ?? WARP_BOX_ON,
      evenOutline: opts.evenOutline ?? EVEN_BENT_OUTLINE_ON,
      ...(opts.lineBox ? { lineBox: opts.lineBox } : {}),
    },
  );
}

/** The warp glyph painter (kind 'warp'), outlines as `WARP_OUTLINE_ON`. */
export const WARP_PAINTER: GlyphPainter = makeWarpPainter();

/**
 * Register the warp painter for the text objects with a warp, while `on` (default `WORDART_ON`): with it off a warp
 * draws flat. Returns its unregistration. Called once when this module is imported; tests pass `on` both ways, and
 * `painter` (C3 X2: `makeWarpPainter({ outline })`) to inject the outline switch.
 */
export function registerWarpPainter(
  on: boolean = WORDART_ON,
  painter: GlyphPainter = WARP_PAINTER,
): () => void {
  return registerGlyphPainter('warp', (o) => on && o.warp !== undefined, painter);
}

registerWarpPainter();
